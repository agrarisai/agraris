// Tests for scripts/claim-check.js (claim a listing by a file in its repo).
// Run from the repo root: node --test tests/claim-check.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const cc = require("../scripts/claim-check.js");

const CODE = "7f3a-92bc-1d4e-0a8f";
const NOW = new Date("2026-12-04T10:00:00Z");
const future = "2026-12-05T10:00:00Z";
const listing = { id: "L1", approved: true, repo_url: "https://github.com/oculonlive/oculon" };

test("fileMatchesCode accepts the exact line, with or without the prefix", () => {
  assert.equal(cc.fileMatchesCode(`agraris-claim: ${CODE}\n`, CODE), true);
  assert.equal(cc.fileMatchesCode(`  AGRARIS-CLAIM: ${CODE.toUpperCase()}  \r\n`, CODE), true);
  assert.equal(cc.fileMatchesCode(CODE, CODE), true);
  assert.equal(cc.fileMatchesCode(`# note\nagraris-claim: ${CODE}\nmore`, CODE), true);
});

test("fileMatchesCode rejects near misses", () => {
  assert.equal(cc.fileMatchesCode(`agraris-claim: 7f3a-92bc-1d4e-0a8e`, CODE), false);
  assert.equal(cc.fileMatchesCode(`please use agraris-claim: ${CODE} somewhere`, CODE), false);
  assert.equal(cc.fileMatchesCode(`${CODE}-extra`, CODE), false);
  assert.equal(cc.fileMatchesCode("", CODE), false);
  assert.equal(cc.fileMatchesCode(null, CODE), false);
  assert.equal(cc.fileMatchesCode(`agraris-claim: ${CODE}`, "not-a-code"), false);
  assert.equal(cc.fileMatchesCode(`agraris-claim: ${CODE}\n` + "x".repeat(5000), CODE), false, "oversized file");
});

test("fetchClaimFile reads the default branch only, from api.github.com", async () => {
  let seen;
  const fetchImpl = async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, text: async () => `agraris-claim: ${CODE}` }; };
  const r = await cc.fetchClaimFile({ owner: "oculonlive", repo: "oculon" }, { fetchImpl, token: "t0k" });
  assert.equal(r.state, "ok");
  assert.equal(seen.url, "https://api.github.com/repos/oculonlive/oculon/contents/agraris-claim.txt");
  assert.doesNotMatch(seen.url, /ref=/);
  assert.equal(seen.opts.headers.Authorization, "Bearer t0k");
});

test("fetchClaimFile maps 404 to missing and everything else to error", async () => {
  const mk = (status) => async () => ({ ok: status >= 200 && status < 300, status, text: async () => "" });
  assert.equal((await cc.fetchClaimFile({ owner: "a", repo: "b" }, { fetchImpl: mk(404), token: "" })).state, "missing");
  for (const s of [403, 429, 500]) assert.equal((await cc.fetchClaimFile({ owner: "a", repo: "b" }, { fetchImpl: mk(s), token: "" })).state, "error", String(s));
  const boom = async () => { throw new Error("net"); };
  assert.equal((await cc.fetchClaimFile({ owner: "a", repo: "b" }, { fetchImpl: boom, token: "" })).state, "error");
});

const claim = { id: 1, agent_id: "L1", code: CODE, expires_at: future };
const decide = (over = {}, file = { state: "ok", text: `agraris-claim: ${CODE}` }) =>
  cc.decideClaim({ claim: { ...claim, ...over.claim }, listing: "listing" in over ? over.listing : listing, fetchFile: async () => file, now: NOW });

test("decideClaim: matching file accepts", async () => {
  assert.deepEqual(await decide(), { action: "accept" });
});

test("decideClaim: expired claim is expired without calling GitHub", async () => {
  let called = false;
  const d = await cc.decideClaim({ claim: { ...claim, expires_at: "2026-12-04T09:00:00Z" }, listing, fetchFile: async () => { called = true; return { state: "ok", text: "" }; }, now: NOW });
  assert.deepEqual(d, { action: "expire", reason: "expired" });
  assert.equal(called, false);
});

test("decideClaim: missing or unapproved listing and non-GitHub repo fail", async () => {
  assert.equal((await decide({ listing: null })).reason, "listing_unavailable");
  assert.equal((await decide({ listing: { ...listing, approved: false } })).reason, "listing_unavailable");
  assert.equal((await decide({ listing: { ...listing, repo_url: "https://gitlab.com/a/b" } })).reason, "not_github");
});

test("decideClaim: no file or wrong code keeps waiting; GitHub errors retry", async () => {
  assert.deepEqual(await decide({}, { state: "missing" }), { action: "note", reason: "no_file" });
  assert.deepEqual(await decide({}, { state: "ok", text: "agraris-claim: 0000-0000-0000-0000" }), { action: "note", reason: "wrong_code" });
  assert.deepEqual(await decide({}, { state: "error" }), { action: "retry" });
});

test("runClaimCheck applies each decision once and never claims on errors", async () => {
  const calls = [];
  const claims = [
    { id: 1, agent_id: "L1", code: CODE, expires_at: future },
    { id: 2, agent_id: "L2", code: "aaaa-bbbb-cccc-dddd", expires_at: future },
    { id: 3, agent_id: "L3", code: "1111-2222-3333-4444", expires_at: "2026-12-04T09:00:00Z" },
    { id: 4, agent_id: "L4", code: "5555-6666-7777-8888", expires_at: future },
  ];
  const listings = new Map([
    ["L1", { id: "L1", approved: true, repo_url: "https://github.com/a/one" }],
    ["L2", { id: "L2", approved: true, repo_url: "https://github.com/a/two" }],
    ["L3", { id: "L3", approved: true, repo_url: "https://github.com/a/three" }],
    ["L4", { id: "L4", approved: true, repo_url: "https://github.com/a/four" }],
  ]);
  const db = {
    listPending: async () => claims,
    listings: async () => listings,
    expire: async (id) => calls.push(["expire", id]),
    fail: async (id, r) => calls.push(["fail", id, r]),
    note: async (id, r) => calls.push(["note", id, r]),
    finish: async (id) => { calls.push(["finish", id]); return true; },
  };
  const files = { one: { state: "ok", text: `agraris-claim: ${CODE}` }, two: { state: "missing" }, four: { state: "error" } };
  const counts = await cc.runClaimCheck({ db, fetchFile: async ({ repo }) => files[repo], now: NOW });
  assert.deepEqual(calls, [["finish", 1], ["note", 2, "no_file"], ["expire", 3]]);
  assert.deepEqual(counts, { claimed: 1, pending: 1, failed: 0, expired: 1, retry: 1 });
});
