// Tests for check-lib.js (check.html).
// Run from the repo root: node --test tests/check-lib.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const c = require("../check-lib.js");
const rules = require("../scripts/listing-file-lib.js");

const root = path.join(__dirname, "..");
const REPO = "https://github.com/you/your-repo";

test("the example file is accepted by the real rules", () => {
  const r = rules.parseListingFile(c.exampleText(), REPO);
  assert.equal(r.ok, true);
});

test("repo input: owner/repo, URL, .git and trailing parts", () => {
  assert.deepEqual(c.parseRepoInput("acme/agent"), { owner: "acme", repo: "agent" });
  assert.deepEqual(c.parseRepoInput(" https://github.com/acme/agent.git/ "), { owner: "acme", repo: "agent" });
  assert.deepEqual(c.parseRepoInput("github.com/acme/agent/tree/main?x=1"), { owner: "acme", repo: "agent" });
  assert.equal(c.parseRepoInput(""), null);
  assert.equal(c.parseRepoInput("acme"), null);
  assert.equal(c.parseRepoInput("https://example.com/a/b"), null);
  assert.equal(c.parseRepoInput("acme/.."), null);
  assert.equal(c.parseRepoInput("-bad/agent"), null);
});

test("every failure reason the rules can give has its own message", () => {
  const bad = {
    empty: "",
    too_large: "x".repeat(rules.MAX_FILE_CHARS + 1),
    invalid_json: "{nope",
    not_object: "[]",
    bad_name: JSON.stringify({}),
    bad_description: JSON.stringify({ name: "A" }),
    bad_version: JSON.stringify({ name: "A", description: "d" }),
    bad_kind: JSON.stringify({ name: "A", description: "d", version: "1", kind: "bot", category: ["a"] }),
    bad_category: JSON.stringify({ name: "A", description: "d", version: "1", category: [] }),
    bad_demo_url: JSON.stringify({ name: "A", description: "d", version: "1", category: ["a"], demo_url: "http://x.example" }),
  };
  for (const [reason, text] of Object.entries(bad)) {
    const r = rules.parseListingFile(text, REPO);
    assert.equal(r.ok, false);
    assert.equal(r.reason, reason, `text for ${reason} gave ${r.reason}`);
    const msg = c.explainFailure(reason, text);
    assert.ok(msg.length > 20 && msg !== c.explainFailure("nothing", text), `no message for ${reason}`);
  }
});

test("description message gives the length when it is too long", () => {
  const text = JSON.stringify({ name: "A", description: "x".repeat(rules.MAX_DESCRIPTION + 5), version: "1", category: ["a"] });
  assert.match(c.explainFailure("bad_description", text), new RegExp(String(rules.MAX_DESCRIPTION + 5)));
});

test("notes: ignored repo_url, lowercased tags, default kind, missing demo", () => {
  const text = JSON.stringify({ name: "A", description: "d", version: "1", category: ["Data"], repo_url: "https://github.com/x/y" });
  const parsed = rules.parseListingFile(text, REPO);
  assert.equal(parsed.ok, true);
  const notes = c.notesFor(text, parsed.listing).join(" | ");
  assert.match(notes, /repo_url/);
  assert.match(notes, /lowercased/i);
  assert.match(notes, /agent/);
  assert.match(notes, /demo_url/);
});

test("repo problems follow the daily check's skip reasons", () => {
  assert.equal(c.repoProblems({ private: false, fork: false, archived: false, disabled: false }).length, 0);
  assert.equal(c.repoProblems({ fork: true, archived: true }).length, 2);
  assert.equal(c.hasTopic({ topics: ["x", "Agraris"] }), true);
  assert.equal(c.hasTopic({ topics: [] }), false);
  assert.equal(c.hasTopic(null), false);
});

test("the page is wired: scripts in order, menu link everywhere, sitemap, guide", () => {
  const html = fs.readFileSync(path.join(root, "check.html"), "utf8");
  const order = ["scripts/listing-file-lib.js", "check-lib.js", "check.js"].map((s) => html.indexOf(`<script src="${s}">`));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2]);
  for (const f of fs.readdirSync(root).filter((n) => n.endsWith(".html"))) {
    const h = fs.readFileSync(path.join(root, f), "utf8");
    if (h.includes('id="menu-panel"') && h.includes('guide.html#list-by-file">List with a file</a>')) {
      assert.ok(h.includes('<a href="check.html">Check agraris.json</a>'), `${f} lacks the menu link`);
    }
  }
  assert.match(fs.readFileSync(path.join(root, "scripts", "generate-sitemap.js"), "utf8"), /check\.html/);
  assert.match(fs.readFileSync(path.join(root, "guide.html"), "utf8"), /href="check\.html"/);
});
