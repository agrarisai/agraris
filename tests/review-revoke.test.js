"use strict";

// Aksi revoke-claim di scripts/review-action.js: mencocokkan satu listing lalu
// memanggil RPC revoke_listing_claims (service role). Fetch dipalsukan.

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
// Di CI ringkasan ditulis ke file ini; kosongkan agar teksnya tercetak ke log.
delete process.env.GITHUB_STEP_SUMMARY;

const { ACTIONS, UsageError, parseInput, revokeClaim } = require("../scripts/review-action.js");

const ID = "3f0b6f0e-1c2d-4c1a-9a55-0d6a1c1f7a01";
const OTHER = "9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";

function mockFetch(handler) {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined });
    const { status = 200, json } = handler(String(url), init) || {};
    return { ok: status < 400, status, headers: { get: () => null }, text: async () => (json === undefined ? "" : JSON.stringify(json)) };
  };
  return { calls, restore: () => { global.fetch = original; } };
}

function capture(fn) {
  const out = [];
  const log = console.log;
  console.log = (m) => out.push(String(m));
  return Promise.resolve(fn()).finally(() => { console.log = log; }).then(() => out.join("\n"));
}

test("revoke-claim is a valid action and needs an id or a name", () => {
  assert.ok(ACTIONS.includes("revoke-claim"));
  assert.throws(() => parseInput({ REVIEW_ACTION: "revoke-claim" }), UsageError);
  const input = parseInput({ REVIEW_ACTION: "revoke-claim", REVIEW_ID: ID });
  assert.equal(input.action, "revoke-claim");
  assert.equal(input.id, ID);
  assert.throws(() => parseInput({ REVIEW_ACTION: "revoke-claim", REVIEW_ID: "not-a-uuid" }), UsageError);
});

test("revokes an approved listing through the RPC and reports the closed claims", async () => {
  const m = mockFetch((url) => {
    if (url.includes("/rest/v1/agents?")) return { json: [{ id: ID, name: "Your Agent", approved: true }] };
    if (url.includes("/rest/v1/rpc/revoke_listing_claims")) return { json: 2 };
    return { status: 404 };
  });
  try {
    const text = await capture(() => revokeClaim({ id: ID, name: "" }));
    const rpc = m.calls.find((c) => c.url.includes("rpc/revoke_listing_claims"));
    assert.ok(rpc, "the RPC was called");
    assert.equal(rpc.method, "POST");
    assert.deepEqual(rpc.body, { p_agent_id: ID });
    assert.match(text, /Klaim yang ditutup: 2/);
    assert.match(text, /Your Agent/);
    assert.doesNotMatch(text, /test-service-key/);
  } finally {
    m.restore();
  }
});

test("a name used twice without an id is refused and nothing is revoked", async () => {
  const m = mockFetch((url) => {
    if (url.includes("/rest/v1/agents?")) {
      return { json: [{ id: ID, name: "Dup", approved: true }, { id: OTHER, name: "Dup", approved: false }] };
    }
    return { status: 500 };
  });
  try {
    await assert.rejects(() => revokeClaim({ id: "", name: "Dup" }), (err) => err instanceof UsageError && err.message.includes(ID));
    assert.equal(m.calls.filter((c) => c.url.includes("rpc/")).length, 0);
  } finally {
    m.restore();
  }
});

test("an unknown listing fails without calling the RPC", async () => {
  const m = mockFetch((url) => (url.includes("/rest/v1/agents?") ? { json: [] } : { status: 500 }));
  try {
    await assert.rejects(() => revokeClaim({ id: ID, name: "" }), UsageError);
    assert.equal(m.calls.filter((c) => c.url.includes("rpc/")).length, 0);
  } finally {
    m.restore();
  }
});

test("list-unclaimed is valid without id and lists approved listings with no edit link", async () => {
  const { listUnclaimed } = require("../scripts/review-action.js");
  assert.ok(ACTIONS.includes("list-unclaimed"));
  assert.equal(parseInput({ REVIEW_ACTION: "list-unclaimed" }).action, "list-unclaimed");
  const m = mockFetch((url) => {
    if (url.includes("/rest/v1/agents?")) return { json: [{ id: ID, name: "Open Agent", repo_url: "https://github.com/a/b", kind: "agent" }] };
    return { status: 404 };
  });
  try {
    const text = await capture(() => listUnclaimed());
    const call = m.calls[0];
    assert.match(call.url, /approved=eq\.true/);
    assert.match(call.url, /status_token=is\.null/);
    assert.match(text, /Open Agent/);
    assert.match(text, /claim\[\.\]html\?id=/);
    assert.doesNotMatch(text, /https:\/\/agraris/);
  } finally {
    m.restore();
  }
});
