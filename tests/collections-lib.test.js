// Tests for collections-lib.js (collections.html).
// Run from the repo root: node --test tests/collections-lib.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const c = require("../collections-lib.js");

const root = path.join(__dirname, "..");

test("every collection has a slug, title, blurb and tags, and slugs are unique", () => {
  const slugs = new Set();
  for (const col of c.COLLECTIONS) {
    assert.match(col.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(col.title && col.blurb && col.tags.length > 0);
    assert.ok(col.tags.every((t) => t === t.toLowerCase()));
    assert.ok(!slugs.has(col.slug), `duplicate slug ${col.slug}`);
    slugs.add(col.slug);
  }
});

test("matching ignores tag case and accepts arrays and Postgres array text", () => {
  const mcp = c.findCollection("mcp-servers");
  assert.equal(c.inCollection(mcp, { category: ["MCP-Server", "data"] }), true);
  assert.equal(c.inCollection(mcp, { category: "{mcp-client,data}" }), true);
  assert.equal(c.inCollection(mcp, { category: ["trading"] }), false);
  assert.equal(c.inCollection(mcp, { category: null }), false);
  assert.equal(c.inCollection(mcp, null), false);
});

test("a collection with a kind only takes that kind", () => {
  const col = { slug: "x", title: "X", blurb: "b", tags: ["data"], kind: "tool" };
  assert.equal(c.inCollection(col, { kind: "tool", category: ["data"] }), true);
  assert.equal(c.inCollection(col, { kind: "agent", category: ["data"] }), false);
});

test("findCollection and countAll", () => {
  assert.equal(c.findCollection("nope"), null);
  assert.equal(c.findCollection(" PAYMENTS ").slug, "payments");
  const counts = c.countAll([
    { kind: "tool", category: ["payments"] },
    { kind: "agent", category: ["x402"] },
    { kind: "agent", category: ["trading"] },
  ]);
  assert.equal(counts.find((r) => r.collection.slug === "payments").count, 2);
  assert.equal(counts.length, c.COLLECTIONS.length);
});

test("no collection is built around trading, tokens or launches", () => {
  const text = JSON.stringify(c.COLLECTIONS).toLowerCase();
  for (const word of ["trading", "token", "launch", "verified", "endorse"]) {
    assert.ok(!text.includes(word), `collections mention ${word}`);
  }
});

test("collections.html loads the lib before the page script, and the menu links to it", () => {
  const html = fs.readFileSync(path.join(root, "collections.html"), "utf8");
  assert.ok(html.indexOf("collections-lib.js") < html.indexOf("collections.js"));
  assert.match(fs.readFileSync(path.join(root, "index.html"), "utf8"), /href="collections\.html">Collections</);
});
