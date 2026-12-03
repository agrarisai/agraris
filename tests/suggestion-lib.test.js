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
  description: "A reasonably long description of what this project does on Robinhood Chain.",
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
  assert.deepStrictEqual(classify(mk("f", { description: "A multi-chain data API" }), NOW).flags, ["readme-only"]);
  assert.deepStrictEqual(classify(mk("g", { description: "x", topics: ["robinhood-chain"] }), NOW).flags, []);
  assert.deepStrictEqual(classify(mk("d"), NOW).flags, []);
  assert.ok(!classify(mk("e", { description: "Reads wallet balances" }), NOW).flags.includes("trading"));
});

test("a repo that names the chain outranks a generic one that only mentions it in the README", () => {
  const named = classify(mk("n"), NOW).score;
  const generic = classify(mk("g", { description: "A multi-chain market data API with SDKs for many exchanges" }), NOW).score;
  assert.ok(named >= generic + 5);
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

test("renderSummary makes a list, escapes untrusted text and says when empty", () => {
  const nasty = mk("x", { description: "Robinhood Chain | b <script>alert(1)</script>\nnew line `code`" });
  const items = rankForReview([nasty, mk("y", { description: "Generic multi-chain thing" })], new Set(), new Set(), NOW);
  const md = renderSummary(items, { searched: 7 });
  assert.match(md, /2 repo\(s\) not listed on Agraris yet, from 7 search result\(s\)\. 1 name Robinhood Chain .* 1 only mention it in the README/);
  assert.match(md, /1\. \*\*\[o\/x\]\(https:\/\/github\.com\/o\/x\)\*\*/);
  assert.match(md, /flags: new, readme-only/);
  assert.ok(!md.includes("<script>"));
  assert.ok(!md.includes("`code`"));
  assert.match(renderSummary([], { searched: 0 }), /Nothing new this week\./);
});

test("renderSummary caps the table and says how many more there are", () => {
  const repos = Array.from({ length: 25 }, (_, i) => mk(`r${i}`));
  const md = renderSummary(rankForReview(repos, new Set(), new Set(), NOW), { searched: 25, limit: 20 });
  assert.match(md, /…and 5 more\./);
});

test("a repo whose name matches a listing under another URL is skipped for insert and flagged last in the shortlist", () => {
  const repo = (owner, name) => ({
    name,
    full_name: `${owner}/${name}`,
    html_url: `https://github.com/${owner}/${name}`,
    description: "Does something on Robinhood Chain.",
    stargazers_count: 1,
    pushed_at: daysAgo(3),
    license: { spdx_id: "MIT" },
    homepage: "https://example.com",
  });
  const repos = [repo("Merrymen-Labs", "merrymen"), repo("x", "Hood-Oracle"), repo("y", "fresh-idea"), repo("z", "mcp")];
  // The listing is called "merrymen" (old URL) and "Hood Oracle" (spaces); "mcp" is too short to compare.
  const names = ["merrymen", "Hood Oracle", "MCP"];
  const picked = pickCandidates(repos, new Set(), 25, names);
  assert.deepStrictEqual(picked.toInsert.map((x) => x.name).sort(), ["y/fresh-idea", "z/mcp"]);
  assert.strictEqual(picked.skippedDuplicate, 2);

  const ranked = rankForReview(repos, new Set(), new Set(), NOW, names);
  assert.deepStrictEqual(ranked.slice(0, 2).map((x) => x.repo.name).sort(), ["fresh-idea", "mcp"]);
  const flagged = ranked.filter((x) => x.flags.includes("name-listed")).map((x) => x.repo.name).sort();
  assert.deepStrictEqual(flagged, ["Hood-Oracle", "merrymen"]);
  assert.ok(ranked.slice(-2).every((x) => x.flags.includes("name-listed")));
});

test("normalizeUrl-style matching ignores a trailing .git", () => {
  const repo = { name: "abcd", full_name: "o/abcd", html_url: "https://github.com/o/abcd", description: "x", stargazers_count: 0 };
  const r = pickCandidates([repo], new Set(["https://github.com/o/abcd.git"]), 25, []);
  assert.strictEqual(r.toInsert.length, 0);
});
