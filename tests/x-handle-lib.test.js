// Tests for x-handle-lib.js and for how the X account field is wired into
// the pages and the API. Run from the repo root: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const X = require("../x-handle-lib.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("normalize: accepts a plain handle, @handle and profile links", () => {
  const same = ["agrarisai", "@agrarisai", " @agrarisai ", "https://x.com/agrarisai", "http://twitter.com/agrarisai/",
    "x.com/agrarisai?s=20", "https://www.x.com/agrarisai#top", "https://mobile.twitter.com/agrarisai"];
  for (const input of same) assert.deepEqual(X.normalize(input), { ok: true, handle: "agrarisai" }, input);
});

test("normalize: empty input means nothing to store", () => {
  for (const input of ["", "   ", null, undefined]) assert.deepEqual(X.normalize(input), { ok: true, handle: "" });
});

test("normalize: rejects what is not an account", () => {
  const bad = ["bad handle", "a_very_long_handle_over_15", "@@x", "https://x.com/a/status/1", "javascript:alert(1)",
    "https://x.com/home", "https://x.com/intent/tweet", "name!", "<b>x</b>", "https://evil.example/agrarisai", "@", "x.com/"];
  for (const input of bad) assert.equal(X.normalize(input).ok, false, input);
});

test("normalize: 15 characters is the limit and underscores are fine", () => {
  assert.equal(X.normalize("a".repeat(15)).ok, true);
  assert.equal(X.normalize("a".repeat(16)).ok, false);
  assert.equal(X.normalize("_under_score_1").ok, true);
});

test("profileUrl: only valid handles become links", () => {
  assert.equal(X.profileUrl("agrarisai"), "https://x.com/agrarisai");
  for (const v of ["", null, undefined, "a b", "@x", "javascript:1", "x/../y", 5]) assert.equal(X.profileUrl(v), "", String(v));
});

test("the page regex matches the database constraint", () => {
  const sql = read("supabase/migration-x-handle.sql");
  assert.ok(sql.includes("x_handle ~ '^[A-Za-z0-9_]{1,15}$'"), "constraint pattern");
  assert.ok(sql.includes("v_x !~ '^[A-Za-z0-9_]{1,15}$'"), "RPC pattern");
  assert.equal(X.HANDLE.source, "^[A-Za-z0-9_]{1,15}$");
});

test("migration: idempotent pieces and the new RPC signature are in place", () => {
  const sql = read("supabase/migration-x-handle.sql");
  assert.match(sql, /add column if not exists x_handle text/);
  assert.match(sql, /drop constraint if exists agents_x_handle_format/);
  assert.match(sql, /p_x_handle\s+text default null/);
  assert.match(sql, /grant execute on function public\.update_submission\(uuid, text, text, text, text, text\[\], text, text\)/);
  assert.match(sql, /grant execute on function public\.get_submission_editable\(uuid\)/);
});

test("page wiring: the library loads before the scripts that use it", () => {
  for (const [html, js] of [["publish.html", "publish.js"], ["status.html", "status.js"], ["agent.html", "agent.js"]]) {
    const page = read(html);
    const lib = page.indexOf('<script src="x-handle-lib.js"></script>');
    const user = page.indexOf(`<script src="${js}"></script>`);
    assert.ok(lib > 0, `${html} loads x-handle-lib.js`);
    assert.ok(user > lib, `${html}: library before ${js}`);
  }
});

test("page wiring: publish and status forms have the field; the listing page has the row", () => {
  assert.match(read("publish.html"), /id="x_handle" name="x_handle"/);
  assert.match(read("status.html"), /id="edit-x" name="x_handle"/);
  const agent = read("agent.js");
  assert.match(agent, /id="x-row" hidden/);
  assert.match(agent, /loadXAccount\(container, agent\)/);
  assert.match(agent, /rel="noopener noreferrer nofollow"/);
});

test("publish.js sends x_handle only when filled in, status.js only when changed", () => {
  const publish = read("publish.js");
  assert.match(publish, /if \(xHandle\) \{\s*payload\.x_handle = xHandle;/);
  const status = read("status.js");
  assert.match(status, /if \(xHandle !== \(loadedXHandle \|\| ""\)\) args\.p_x_handle = xHandle;/);
});

test("API: x_handle is read from the database and listed in the docs", () => {
  const gen = read("scripts/generate-api.js");
  assert.match(gen, /"x_handle",/);
  assert.match(gen, /x_handle: nullable\(row\.x_handle\)/);
  const docs = read("docs.html");
  assert.equal((docs.match(/<code>x_handle<\/code>/g) || []).length, 2, "API table and database table");
});
