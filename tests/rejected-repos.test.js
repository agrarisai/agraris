"use strict";

// Repo yang ditolak lewat Review queue dicatat di rejected_repos, dan
// Listing file check membacanya. Fetch dipalsukan.

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
delete process.env.GITHUB_STEP_SUMMARY;

const { reject } = require("../scripts/review-action.js");
const { loadRejected } = require("../scripts/listing-file-check.js");

const ID = "3f0b6f0e-1c2d-4c1a-9a55-0d6a1c1f7a01";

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

const quiet = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
};

test("reject records the normalized repo_url before deleting the row", async () => {
  const row = { id: ID, name: "Test", repo_url: "https://github.com/Acme/Agent.git", kind: "agent" };
  const m = mockFetch((url, init) => {
    if (url.includes("/rejected_repos")) return { status: 201 };
    if (init.method === "DELETE") return { json: [row] };
    return { json: [row] };
  });
  try {
    await quiet(() => reject({ id: ID }));
  } finally { m.restore(); }
  const post = m.calls.findIndex((c) => c.method === "POST" && c.url.includes("/rejected_repos"));
  const del = m.calls.findIndex((c) => c.method === "DELETE");
  assert.ok(post >= 0, "rejected_repos was written");
  assert.deepEqual(m.calls[post].body, { repo_url: "https://github.com/acme/agent" });
  assert.ok(post < del, "recorded before the delete");
});

test("reject does not delete the row when recording fails", async () => {
  const row = { id: ID, name: "Test", repo_url: "https://github.com/acme/agent", kind: "agent" };
  const m = mockFetch((url) => (url.includes("/rejected_repos") ? { status: 404, json: { message: "relation does not exist" } } : { json: [row] }));
  try {
    await assert.rejects(() => quiet(() => reject({ id: ID })), /rejected_repos failed/);
  } finally { m.restore(); }
  assert.equal(m.calls.some((c) => c.method === "DELETE"), false);
});

test("loadRejected returns a normalized set and fails when the table cannot be read", async () => {
  let m = mockFetch(() => ({ json: [{ repo_url: "https://github.com/Acme/Agent" }, { repo_url: "https://github.com/x/y/" }] }));
  try {
    const set = await loadRejected();
    assert.ok(set.has("https://github.com/acme/agent"));
    assert.ok(set.has("https://github.com/x/y"));
  } finally { m.restore(); }
  m = mockFetch(() => ({ status: 500, json: { message: "boom" } }));
  try {
    await assert.rejects(() => loadRejected(), /failed/);
  } finally { m.restore(); }
});
