"use strict";

// Daftar lewat satu file: pembaca agraris.json dan pemeriksaan repo.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseListingFile, normalizeRepoUrl } = require("../scripts/listing-file-lib.js");
const { readRepoListing, findRepos } = require("../scripts/listing-file-check.js");

const REPO = "https://github.com/acme/agent";
const GOOD = {
  name: "Acme Agent",
  description: "Reads a wallet and explains each transaction in plain words.",
  version: "1.2.0",
  kind: "agent",
  category: ["analytics", "Data"],
  demo_url: "https://acme.example",
};

test("a valid file becomes a listing, with repo_url from the caller", () => {
  const r = parseListingFile(JSON.stringify({ ...GOOD, repo_url: "https://github.com/someone/else" }), REPO);
  assert.equal(r.ok, true);
  assert.equal(r.listing.repo_url, REPO);
  assert.deepEqual(r.listing.category, ["analytics", "data"]);
  assert.equal(r.listing.kind, "agent");
});

test("kind defaults to agent; numeric version is accepted", () => {
  const { kind, ...rest } = GOOD;
  const r = parseListingFile(JSON.stringify({ ...rest, version: 2 }), REPO);
  assert.equal(r.ok, true);
  assert.equal(r.listing.kind, "agent");
  assert.equal(r.listing.version, "2");
});

test("invalid files are refused with a reason", () => {
  const cases = [
    ["", "empty"],
    ["not json", "invalid_json"],
    ["[]", "not_object"],
    [JSON.stringify({ ...GOOD, name: "" }), "bad_name"],
    [JSON.stringify({ ...GOOD, name: "x".repeat(121) }), "bad_name"],
    [JSON.stringify({ ...GOOD, description: "x".repeat(601) }), "bad_description"],
    [JSON.stringify({ ...GOOD, version: "" }), "bad_version"],
    [JSON.stringify({ ...GOOD, kind: "token" }), "bad_kind"],
    [JSON.stringify({ ...GOOD, category: [] }), "bad_category"],
    [JSON.stringify({ ...GOOD, category: ["Not A Tag!"] }), "bad_category"],
    [JSON.stringify({ ...GOOD, category: ["a", "b", "c", "d", "e", "f"] }), "bad_category"],
    [JSON.stringify({ ...GOOD, demo_url: "http://insecure.example" }), "bad_demo_url"],
    [JSON.stringify({ ...GOOD, demo_url: "javascript:alert(1)" }), "bad_demo_url"],
    ["x".repeat(9000), "too_large"],
  ];
  for (const [text, reason] of cases) {
    const r = parseListingFile(text, REPO);
    assert.equal(r.ok, false, reason);
    assert.equal(r.reason, reason);
  }
});

test("control and invisible characters are stripped from text fields", () => {
  const r = parseListingFile(JSON.stringify({ ...GOOD, name: "Ac​me\u0007 Agent" }), REPO);
  assert.equal(r.ok, true);
  assert.equal(r.listing.name, "Ac me Agent");
});

test("normalizeRepoUrl ignores case, trailing slash and .git", () => {
  assert.equal(normalizeRepoUrl("https://GitHub.com/Acme/Agent.git/"), "https://github.com/acme/agent");
});

function mockFetch(routes) {
  return async (url) => {
    for (const [pattern, make] of routes) {
      if (url.includes(pattern)) return make();
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  };
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });

test("readRepoListing skips forks, archived and private repos", async () => {
  for (const meta of [{ fork: true }, { archived: true }, { private: true }]) {
    const fetchImpl = mockFetch([["/repos/acme/agent", () => ok({ full_name: "acme/agent", ...meta })]]);
    const r = await readRepoListing("acme/agent", { fetchImpl });
    assert.equal(r.state, "skip");
  }
});

test("readRepoListing reads the file and builds the repo_url from the API name", async () => {
  const fetchImpl = mockFetch([
    ["/contents/agraris.json", () => ok(JSON.stringify(GOOD))],
    ["/repos/acme/agent", () => ok({ full_name: "Acme/Agent" })],
  ]);
  const r = await readRepoListing("acme/agent", { fetchImpl });
  assert.equal(r.state, "ok");
  assert.equal(r.listing.repo_url, "https://github.com/Acme/Agent");
});

test("readRepoListing reports a missing file and a GitHub failure differently", async () => {
  const missing = mockFetch([
    ["/contents/agraris.json", () => ({ ok: false, status: 404 })],
    ["/repos/acme/agent", () => ok({ full_name: "acme/agent" })],
  ]);
  assert.deepEqual(await readRepoListing("acme/agent", { fetchImpl: missing }), { state: "skip", reason: "no_file" });
  const down = async () => {
    throw new Error("network");
  };
  assert.deepEqual(await readRepoListing("acme/agent", { fetchImpl: down }), { state: "error" });
});

test("findRepos combines code search hits with repo search results", async () => {
  const fetchImpl = mockFetch([
    [
      "/search/code",
      () =>
        ok({
          items: [
            { path: "agraris.json", repository: { full_name: "acme/agent" } },
            { path: "docs/agraris.json", repository: { full_name: "acme/docs" } },
            { path: "agraris.json", repository: { full_name: "bad name/../x" } },
          ],
        }),
    ],
    ["/search/repositories", () => ok({ items: [{ full_name: "zed/tool" }, { full_name: "acme/agent" }] })],
  ]);
  const repos = await findRepos({ fetchImpl, wait: async () => {} });
  assert.deepEqual(repos.sort(), ["acme/agent", "zed/tool"]);
});

test("findRepos still finds repos by search when code search is limited", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("/search/code")) return { ok: false, status: 429, headers: { get: () => null } };
    return ok({ items: [{ full_name: "zed/tool" }] });
  };
  const waits = [];
  const repos = await findRepos({ fetchImpl, wait: async (ms) => waits.push(ms) });
  assert.deepEqual(repos, ["zed/tool"]);
  assert.deepEqual(waits, []);
});

test("findRepos returns an empty list when every search fails", async () => {
  const fetchImpl = async () => ({ ok: false, status: 429, headers: { get: () => null } });
  assert.deepEqual(await findRepos({ fetchImpl, wait: async () => {} }), []);
});
