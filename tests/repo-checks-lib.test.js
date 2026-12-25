// Tests for repo-checks-lib.js (Checks panel) and how it is wired into the
// pages. Run from the repo root: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const L = require("../repo-checks-lib.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const NOW = new Date("2026-12-25T04:00:00Z").getTime();
const stored = (o) => ({ at: "2026-12-25T00:10:00Z", branch: "main", license: "Apache-2.0", readme: true, ci: "passing", ...o });
const listing = (o) => ({ repo_url: "https://github.com/a/b", demo_url: null, live_status: null, github_updated_at: "2026-12-18T10:00:00Z", ...o });
const row = (rows, key) => rows.find((r) => r.key === key);

test("cleanLicense: keeps ids, marks odd text, drops empty", () => {
  assert.equal(L.cleanLicense("Apache-2.0"), "Apache-2.0");
  assert.equal(L.cleanLicense("MIT"), "MIT");
  assert.equal(L.cleanLicense("NOASSERTION"), "NOASSERTION");
  assert.equal(L.cleanLicense("<script>"), "NOASSERTION");
  for (const v of [null, undefined, "", "  ", 5, "x".repeat(41)]) assert.equal(L.cleanLicense(v), null);
});

test("ciFromRuns: success, failure, none and unreadable", () => {
  assert.equal(L.ciFromRuns({ total_count: 3, workflow_runs: [{ conclusion: "success" }] }), "passing");
  for (const c of ["failure", "timed_out", "startup_failure"]) assert.equal(L.ciFromRuns({ total_count: 1, workflow_runs: [{ conclusion: c }] }), "failing");
  assert.equal(L.ciFromRuns({ total_count: 0, workflow_runs: [] }), "none");
  assert.equal(L.ciFromRuns({ total_count: 4, workflow_runs: [{ conclusion: "cancelled" }] }), null);
  assert.equal(L.ciFromRuns({ workflow_runs: [] }), null);
  assert.equal(L.ciFromRuns(null), null);
});

test("buildStored / normalizeStored: clean values, nothing extra, bad input is null", () => {
  const s = L.buildStored({ license: "MIT", readme: false, ci: "none", branch: "main" }, NOW);
  assert.deepEqual(s, { at: "2026-12-25T04:00:00.000Z", branch: "main", license: "MIT", readme: false, ci: "none" });
  assert.deepEqual(L.normalizeStored({ ...s, extra: "x" }), s);
  assert.deepEqual(L.normalizeStored({ at: s.at, readme: "yes", ci: "great", license: 7 }), { at: s.at, branch: null, license: null, readme: null, ci: null });
  for (const v of [null, undefined, "x", 4, {}, { at: "nope" }]) assert.equal(L.normalizeStored(v), null);
});

test("buildRows: nothing stored means no rows", () => {
  assert.deepEqual(L.buildRows(listing({}), null, null, NOW), []);
  assert.deepEqual(L.buildRows(null, stored({}), null, NOW), []);
});

test("buildRows: a normal repo", () => {
  const rows = L.buildRows(listing({}), stored({}), { c7: 5 }, NOW);
  assert.deepEqual(rows.map((r) => r.key), ["repository", "license", "readme", "last_commit", "demo", "ci"]);
  assert.equal(row(rows, "repository").href, "https://github.com/a/b");
  assert.equal(row(rows, "license").evidence, "Apache-2.0, from the repository");
  assert.equal(row(rows, "last_commit").chip, "6 days ago");
  assert.equal(row(rows, "last_commit").evidence, "18 Dec · 5 commits in the last 7 days");
  assert.equal(row(rows, "last_commit").state, "ok");
  assert.equal(row(rows, "demo").chip, "Not provided");
  assert.equal(row(rows, "ci").chip, "Passing");
});

test("buildRows: missing things are neutral facts, never a verdict", () => {
  const rows = L.buildRows(listing({ github_updated_at: "2026-10-01T00:00:00Z" }), stored({ license: null, readme: false, ci: "none" }), { c7: 0 }, NOW);
  assert.deepEqual([row(rows, "license"), row(rows, "readme"), row(rows, "ci")].map((r) => [r.chip, r.state]), [["Not found", "na"], ["Not found", "na"], ["Not found", "na"]]);
  assert.equal(row(rows, "last_commit").state, "na");
  assert.equal(row(rows, "last_commit").chip, "85 days ago");
  assert.match(row(rows, "last_commit").evidence, /0 commits/);
  const failing = L.buildRows(listing({}), stored({ ci: "failing" }), null, NOW);
  assert.deepEqual([row(failing, "ci").chip, row(failing, "ci").state], ["Failing", "na"]);
});

test("buildRows: unknown README and CI are left out, not guessed", () => {
  const rows = L.buildRows(listing({}), stored({ readme: null, ci: null }), null, NOW);
  assert.equal(row(rows, "readme"), undefined);
  assert.equal(row(rows, "ci"), undefined);
  assert.equal(row(rows, "last_commit").evidence, "18 Dec");
});

test("buildRows: demo follows the live check", () => {
  const up = L.buildRows(listing({ demo_url: "https://demo.example", live_status: "up" }), stored({}), null, NOW);
  assert.deepEqual([row(up, "demo").chip, row(up, "demo").state, row(up, "demo").href], ["Responding", "ok", "https://demo.example"]);
  const down = L.buildRows(listing({ demo_url: "https://demo.example", live_status: "down" }), stored({}), null, NOW);
  assert.deepEqual([row(down, "demo").chip, row(down, "demo").state], ["Not responding", "na"]);
  const none = L.buildRows(listing({ demo_url: "https://demo.example", live_status: null }), stored({}), null, NOW);
  assert.equal(row(none, "demo").chip, "Not checked yet");
});

test("buildRows: unrecognised license file", () => {
  const rows = L.buildRows(listing({}), stored({ license: "NOASSERTION" }), null, NOW);
  assert.equal(row(rows, "license").chip, "Found");
  assert.match(row(rows, "license").evidence, /not recognised/);
});

test("the panel never uses the word verified and never scores", () => {
  const rows = L.buildRows(listing({ demo_url: "https://d.example", live_status: "up" }), stored({}), { c7: 3 }, NOW);
  const text = JSON.stringify(rows) + read("repo-checks-lib.js").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(text, /verified/i);
  assert.doesNotMatch(text, /\bscore\b|\/100|\d+\s*\/\s*\d+/i);
});

test("wiring: page loads the library, has the panel and the docs section; the job stores the result", () => {
  const html = read("agent.html");
  assert.ok(html.indexOf("repo-checks-lib.js") > -1 && html.indexOf("repo-checks-lib.js") < html.indexOf("agent.js"));
  const js = read("agent.js");
  assert.match(js, /id="checks-card"[^>]*hidden/);
  assert.match(js, /loadChecks\(container, agent\)/);
  assert.match(js, /href="docs\.html#checks"/);
  assert.match(read("docs.html"), /id="checks"/);
  const job = read("scripts/update-github-stats.js");
  assert.match(job, /repo_checks: checks/);
  assert.match(job, /Checks skipped for/);
  assert.match(read("supabase/migration-repo-checks.sql"), /add column if not exists repo_checks jsonb/);
});
