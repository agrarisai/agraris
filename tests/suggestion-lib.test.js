const test = require("node:test");
const assert = require("node:assert");
const { buildQueries, isBlacklisted, pickCandidates, classify, rankForReview, renderSummary } = require("../scripts/suggestion-lib.js");

test("queries cover topics and plain text, skip forks/archived, and use an activity cutoff", () => {
  const q = buildQueries(new Date("2026-11-12T00:00:00Z"));
  assert.deepStrictEqual(q, [
    "topic:robinhood-chain agent fork:false archived:false pushed:>=2026-08-14",
    "topic:robinhood-chain mcp fork:false archived:false pushed:>=2026-08-14",
    '"robinhood chain" agent in:name,description,readme fork:false archived:false pushed:>=2026-08-14',
    '"robinhood chain" mcp in:name,description,readme fork:false archived:false pushed:>=2026-08-14',
  ]);
});

test("blacklist matches name or description", () => {
  assert.ok(isBlacklisted({ full_name: "a/sniper-x", description: null }));
  assert.ok(isBlacklisted({ full_name: "a/b", description: "A Pump launcher" }));
  assert.ok(!isBlacklisted({ full_name: "a/b", description: "Reads the chain" }));
});

test("pickCandidates dedupes, filters, sorts by stars and caps", () => {
  const repo = (n, stars, d = "x") => ({ full_name: `o/${n}`, html_url: `https://github.com/o/${n}`, description: d, stargazers_count: stars });
  const repos = [repo("a", 1), repo("b", 9), repo("b", 9), repo("c", 5, "volume-bot"), repo("old", 3), repo("d", 4)];
  const r = pickCandidates(repos, new Set(["https://github.com/O/old/"]), 2);
  assert.deepStrictEqual(r.toInsert.map((x) => x.name), ["o/b", "o/d"]);
  assert.strictEqual(r.skippedDuplicate, 2);
  assert.strictEqual(r.skippedBlacklist, 1);
  assert.strictEqual(r.leftOver, 1);
});

const NOW = new Date("2026-12-02T00:00:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000).toISOString();
const mk = (name, extra = {}) => ({
  full_name: `o/${name}`,
  html_url: `https://github.com/o/${name}`,
  description: "A reasonably long description of what this project does.",
  stargazers_count: 0,
  pushed_at: daysAgo(3),
  license: { spdx_id: "MIT" },
  homepage: "https://example.com",
  topics: [],
  ...extra,
});

test("classify flags token promotion, trading, missing license/site and stale repos", () => {
  assert.ok(classify(mk("a", { description: "Launching $FOO token on Pons" }), NOW).flags.includes("token"));
  assert.ok(classify(mk("b", { description: "A copy trading bot" }), NOW).flags.includes("trading"));
  const bare = classify(mk("c", { license: null, homepage: "", pushed_at: daysAgo(80) }), NOW);
  assert.deepStrictEqual(bare.flags.sort(), ["no-license", "no-site", "stale"]);
  assert.deepStrictEqual(classify(mk("d"), NOW).flags, []);
  assert.ok(!classify(mk("e", { description: "Reads wallet balances" }), NOW).flags.includes("trading"));
});

test("a recent, licensed repo scores above a token promo and above a stale one", () => {
  const good = classify(mk("good"), NOW).score;
  const token = classify(mk("tok", { description: "Presale of our token, agent included" }), NOW).score;
  const stale = classify(mk("old", { pushed_at: daysAgo(80), license: null }), NOW).score;
  assert.ok(good > token);
  assert.ok(good > stale);
});

test("rankForReview drops listed and blacklisted repos, marks new vs seen, orders by score", () => {
  const repos = [
    mk("stale", { pushed_at: daysAgo(80), license: null }),
    mk("listed"),
    mk("good"),
    mk("good"),
    mk("seen"),
    mk("snipe", { description: "token sniper for everyone" }),
  ];
  const out = rankForReview(
    repos,
    new Set(["https://github.com/O/listed/"]),
    new Set(["https://github.com/o/seen", "https://github.com/o/stale"]),
    NOW
  );
  assert.deepStrictEqual(out.map((x) => x.repo.full_name), ["o/good", "o/seen", "o/stale"]);
  assert.deepStrictEqual(out.map((x) => x.isNew), [true, false, false]);
});

test("renderSummary makes a table, escapes untrusted text and says when empty", () => {
  const nasty = mk("x", { description: "a | b <script>alert(1)</script>\nnew line `code`" });
  const items = rankForReview([nasty], new Set(), new Set(), NOW);
  const md = renderSummary(items, { searched: 7 });
  assert.match(md, /1 repo\(s\) not listed on Agraris yet, from 7 search result\(s\)/);
  assert.match(md, /\[o\/x\]\(https:\/\/github\.com\/o\/x\)/);
  assert.ok(!md.includes("<script>"));
  assert.ok(!md.includes("`code`"));
  assert.strictEqual(md.split("\n").filter((l) => l.startsWith("| 1 |")).length, 1);
  assert.match(renderSummary([], { searched: 0 }), /Nothing new this week\./);
});

test("renderSummary caps the table and says how many more there are", () => {
  const repos = Array.from({ length: 25 }, (_, i) => mk(`r${i}`));
  const md = renderSummary(rankForReview(repos, new Set(), new Set(), NOW), { searched: 25, limit: 20 });
  assert.match(md, /…and 5 more\./);
});
