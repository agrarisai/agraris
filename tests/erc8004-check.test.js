// Tes untuk scripts/erc8004-check.js (pengecekan pemilik ID ERC-8004).
// Jalankan dari root repo: node --test
// Tanpa jaringan: RPC Robinhood Chain dan database diganti tiruan.

const test = require("node:test");
const assert = require("node:assert/strict");

const check = require("../scripts/erc8004-check.js");
const { RetryableError } = require("../scripts/owner-proof.js");

const REGISTRY = check.DEFAULT_REGISTRY;
const OWNER_A = `0x${"ab".repeat(20)}`;
const OWNER_B = `0x${"cd".repeat(20)}`;
const LISTING = { id: "11111111-1111-4111-8111-111111111111", erc8004_agent_id: "20805" };
const NOW = new Date("2026-11-29T03:00:00Z");

const word = (address) => `0x${"0".repeat(24)}${address.slice(2)}`;

// RPC tiruan. owners: { "<id>": "0x..." }; ID lain → revert. mode "down" → gagal.
function fakeRpc({ owners = {}, chain = "0x1237", registryCode = "0x6080", mode = "up" } = {}) {
  const calls = [];
  return {
    calls,
    async chainId() {
      if (mode === "down") throw new RetryableError("RPC unreachable");
      return chain;
    },
    async getCode() {
      if (mode === "down") throw new RetryableError("RPC unreachable");
      return registryCode;
    },
    async ethCall(to, data) {
      calls.push({ to, data });
      if (mode === "down") throw new RetryableError("RPC unreachable");
      if (mode === "error") return { error: { code: -32000, message: "internal error" } };
      const id = BigInt(`0x${data.slice(10)}`).toString();
      if (owners[id]) return { result: word(owners[id]) };
      if (mode === "zero") return { result: word(`0x${"0".repeat(40)}`) };
      return { error: { code: 3, message: "execution reverted" } };
    },
  };
}

test("ownerOf selector is the well-known value", () => {
  assert.equal(check.OWNER_OF, "0x6352211e");
});

test("same owner and signer → same_wallet", async () => {
  const rpc = fakeRpc({ owners: { 20805: OWNER_A } });
  const d = await check.decideCheck({ listing: LISTING, proof: { signer: OWNER_A }, registry: REGISTRY, rpc, now: NOW });
  assert.equal(d.action, "save");
  assert.deepEqual(d.row, {
    agent_id: LISTING.id,
    erc8004_agent_id: "20805",
    checked_at: NOW.toISOString(),
    status: "same_wallet",
    id_owner: OWNER_A,
    signer: OWNER_A,
  });
  assert.equal(rpc.calls[0].to, REGISTRY);
  assert.equal(rpc.calls[0].data, `0x6352211e${"0".repeat(60)}5145`);
});

test("signer in upper case still matches", async () => {
  const rpc = fakeRpc({ owners: { 20805: OWNER_A } });
  const d = await check.decideCheck({ listing: LISTING, proof: { signer: `0x${"AB".repeat(20)}` }, registry: REGISTRY, rpc, now: NOW });
  assert.equal(d.row.status, "same_wallet");
});

test("different owner and signer → different_wallets", async () => {
  const rpc = fakeRpc({ owners: { 20805: OWNER_A } });
  const d = await check.decideCheck({ listing: LISTING, proof: { signer: OWNER_B }, registry: REGISTRY, rpc, now: NOW });
  assert.equal(d.action, "save");
  assert.equal(d.row.status, "different_wallets");
  assert.equal(d.row.id_owner, OWNER_A);
  assert.equal(d.row.signer, OWNER_B);
});

test("ID not in the registry → not_found, with or without an owner proof", async () => {
  const rpc = fakeRpc({ owners: {} });
  for (const proof of [null, { signer: OWNER_A }]) {
    const d = await check.decideCheck({ listing: LISTING, proof, registry: REGISTRY, rpc, now: NOW });
    assert.equal(d.action, "save");
    assert.equal(d.row.status, "not_found");
    assert.equal(d.row.id_owner, null);
    assert.equal(d.row.signer, null);
  }
});

test("zero-address owner counts as not_found", async () => {
  const rpc = fakeRpc({ mode: "zero" });
  const d = await check.decideCheck({ listing: LISTING, proof: null, registry: REGISTRY, rpc, now: NOW });
  assert.equal(d.row.status, "not_found");
});

test("ID found but no owner proof → nothing to show", async () => {
  const rpc = fakeRpc({ owners: { 20805: OWNER_A } });
  const d = await check.decideCheck({ listing: LISTING, proof: null, registry: REGISTRY, rpc, now: NOW });
  assert.deepEqual(d, { action: "clear" });
});

test("malformed or missing ID → nothing to show, no RPC call", async () => {
  const rpc = fakeRpc({ owners: { 20805: OWNER_A } });
  for (const id of [null, undefined, "", "0123", "abc", "1".repeat(21), "<img src=x>"]) {
    const d = await check.decideCheck({ listing: { id: LISTING.id, erc8004_agent_id: id }, proof: { signer: OWNER_A }, registry: REGISTRY, rpc, now: NOW });
    assert.deepEqual(d, { action: "clear" });
  }
  assert.equal(rpc.calls.length, 0);
});

test("RPC down or erroring → retry, never not_found", async () => {
  for (const mode of ["down", "error"]) {
    const rpc = fakeRpc({ owners: { 20805: OWNER_A }, mode });
    const d = await check.decideCheck({ listing: LISTING, proof: { signer: OWNER_A }, registry: REGISTRY, rpc, now: NOW });
    assert.deepEqual(d, { action: "retry" }, mode);
  }
});

test("ensureRegistry rejects the wrong chain and an empty registry", async () => {
  await assert.rejects(check.ensureRegistry(fakeRpc({ chain: "0x1" }), REGISTRY), RetryableError);
  await assert.rejects(check.ensureRegistry(fakeRpc({ registryCode: "0x" }), REGISTRY), RetryableError);
  await assert.rejects(check.ensureRegistry(fakeRpc({ mode: "down" }), REGISTRY), RetryableError);
  await check.ensureRegistry(fakeRpc(), REGISTRY);
});

// ---------- runCheck con database tiruan ----------

function withFakeDb({ listings, proofs = [], checks = [] }) {
  const reviewLib = require("../scripts/review-lib.js");
  const original = reviewLib.rest;
  const writes = [];
  reviewLib.rest = async (method, table, query, opts = {}) => {
    if (method === "GET" && table === "agents") return { data: listings };
    if (method === "GET" && table === "owner_proofs") return { data: proofs };
    if (method === "GET" && table === "erc8004_checks") return { data: checks };
    writes.push({ method, table, query, body: opts.body });
    return { data: null };
  };
  return { writes, restore: () => (reviewLib.rest = original) };
}

test("runCheck saves results, clears stale rows and leaves rows alone when RPC is down", async () => {
  const other = "22222222-2222-4222-8222-222222222222";
  const stale = "33333333-3333-4333-8333-333333333333";
  const fake = withFakeDb({
    listings: [LISTING, { id: other, erc8004_agent_id: "7" }],
    proofs: [{ agent_id: LISTING.id, signer: OWNER_A }],
    checks: [{ agent_id: stale }],
  });
  try {
    const rpc = fakeRpc({ owners: { 20805: OWNER_A } });
    const counts = await check.runCheck(rpc, REGISTRY, NOW);
    assert.deepEqual(counts, { same_wallet: 1, different_wallets: 0, not_found: 1, cleared: 1, retry: 0 });
    const saved = fake.writes.filter((w) => w.method === "POST");
    assert.equal(saved.length, 2);
    assert.deepEqual(saved.map((w) => w.body.status).sort(), ["not_found", "same_wallet"]);
    const deleted = fake.writes.filter((w) => w.method === "DELETE");
    assert.equal(deleted.length, 1);
    assert.match(deleted[0].query, new RegExp(stale));
  } finally {
    fake.restore();
  }

  const down = withFakeDb({ listings: [LISTING], proofs: [{ agent_id: LISTING.id, signer: OWNER_A }], checks: [{ agent_id: LISTING.id }] });
  try {
    const counts = await check.runCheck(fakeRpc({ mode: "down" }), REGISTRY, NOW);
    assert.equal(counts.retry, 1);
    assert.deepEqual(down.writes, [], "nothing written or deleted while the RPC is down");
  } finally {
    down.restore();
  }
});
