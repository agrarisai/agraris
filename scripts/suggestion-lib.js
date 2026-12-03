// Pure helpers for scripts/fetch-agent-suggestions.js (no network, no
// database) so the selection rules can be tested.

const SEARCH_TOPIC = "robinhood-chain";
const SEARCH_TERMS = ["agent", "mcp"];
const ACTIVE_WITHIN_DAYS = 90;
const MAX_NEW_PER_RUN = 25;

const BLACKLIST_KEYWORDS = [
  "sniper",
  "bundler",
  "volume-bot",
  "volumebot",
  "pump",
  "honeypot",
  "memecoin sniper",
];

// One query per term and per kind of search. GitHub's search does not handle
// the old `"robinhood-chain" AND (...) in:...` form (it returned 0 results).
// The topic queries find repos that tagged themselves; the text queries find
// repos that only mention "Robinhood Chain" in their name, description or
// README.
function buildQueries(now = new Date()) {
  const since = new Date(now.getTime() - ACTIVE_WITHIN_DAYS * 86400000)
    .toISOString()
    .slice(0, 10);
  const filters = `fork:false archived:false pushed:>=${since}`;
  const byTopic = SEARCH_TERMS.map((term) => `topic:${SEARCH_TOPIC} ${term} ${filters}`);
  const byText = SEARCH_TERMS.map(
    (term) => `"robinhood chain" ${term} in:name,description,readme ${filters}`
  );
  return [...byTopic, ...byText];
}

function isBlacklisted(repo) {
  const haystack = `${repo.full_name} ${repo.description ?? ""}`.toLowerCase();
  return BLACKLIST_KEYWORDS.some((keyword) => haystack.includes(keyword));
}

function normalizeUrl(url) {
  return String(url || "").trim().toLowerCase().replace(/\.git$/, "").replace(/\/+$/, "");
}

// A project can be listed under another repo URL (it moved, or the listing
// uses a fork or an old owner). So also compare names: lowercase, letters and
// digits only. Very short names are ignored; they match too many things.
const MIN_NAME_LENGTH = 4;
function normalizeName(name) {
  const n = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return n.length >= MIN_NAME_LENGTH ? n : "";
}

function nameSet(names) {
  return new Set([...(names || [])].map(normalizeName).filter(Boolean));
}

// repos: search results (may repeat across queries); existingUrls: Set of
// urls already listed or suggested. Returns the rows to insert (most
// starred first, at most `cap`) and counts for the log.
function pickCandidates(repos, existingUrls, cap = MAX_NEW_PER_RUN, listedNames = []) {
  const seen = new Set([...existingUrls].map(normalizeUrl));
  const names = nameSet(listedNames);
  let skippedBlacklist = 0;
  let skippedDuplicate = 0;
  const fresh = [];
  for (const repo of repos) {
    const key = normalizeUrl(repo.html_url);
    if (seen.has(key) || names.has(normalizeName(repo.name))) {
      skippedDuplicate += 1;
      continue;
    }
    seen.add(key);
    if (isBlacklisted(repo)) {
      skippedBlacklist += 1;
      continue;
    }
    fresh.push(repo);
  }
  fresh.sort((a, b) => (b.stargazers_count ?? 0) - (a.stargazers_count ?? 0));
  const picked = fresh.slice(0, cap);
  return {
    toInsert: picked.map((repo) => ({
      name: repo.full_name,
      description: repo.description ?? null,
      repo_url: repo.html_url,
      stars: repo.stargazers_count ?? 0,
    })),
    skippedBlacklist,
    skippedDuplicate,
    leftOver: fresh.length - picked.length,
  };
}

// ---- review shortlist ----------------------------------------------------
// Signals taken from the search result itself (no extra API calls). They are
// hints for a human reviewer, not a verdict: a flag never removes a repo from
// the shortlist, it only moves it down or tells the reviewer what to check.

const TOKEN_HINT = /\$[a-z]{2,10}\b|token launch|launch(?:ing)? (?:a |the )?token|airdrop|presale|memecoin|meme coin|\bpons\b/i;
const TRADING_HINT = /\b(?:trading|trader|copy[- ]?trad\w*|arbitrage|bot)\b/i;
const CHAIN_MENTION = /robinhood[\s_-]?chain/i;
const DAY = 86400000;

function daysSince(iso, now) {
  const t = Date.parse(iso || "");
  if (Number.isNaN(t)) return Infinity;
  return Math.max(0, (now.getTime() - t) / DAY);
}

function classify(repo, now = new Date()) {
  const text = `${repo.full_name} ${repo.description ?? ""} ${(repo.topics ?? []).join(" ")}`;
  const age = daysSince(repo.pushed_at, now);
  const flags = [];
  // The text search also matches the README, which catches generic
  // multi-chain tools that mention Robinhood Chain once. A repo that names the
  // chain in its name, description or topics is far more likely to be about it.
  const named = CHAIN_MENTION.test(text);
  if (!named) flags.push("readme-only");
  if (TOKEN_HINT.test(text)) flags.push("token");
  if (TRADING_HINT.test(text)) flags.push("trading");
  if (!repo.license) flags.push("no-license");
  if (!repo.homepage) flags.push("no-site");
  if (age > 45) flags.push("stale");

  let score = 0;
  if (age <= 14) score += 3;
  else if (age <= 45) score += 2;
  if (repo.license) score += 2;
  if (repo.homepage) score += 1;
  if ((repo.description ?? "").length >= 40) score += 1;
  score += Math.min(repo.stargazers_count ?? 0, 3);
  if (named) score += 3;
  else score -= 2;
  if (flags.includes("token")) score -= 3;
  if (flags.includes("trading")) score -= 1;
  return { flags, score, daysSincePush: Number.isFinite(age) ? Math.floor(age) : null };
}

// repos: all search results; listedUrls: repos already on Agraris;
// suggestedUrls: repos an earlier run already stored. Returns the repos that
// are not listed yet, best first, each marked new or already seen.
function rankForReview(repos, listedUrls, suggestedUrls, now = new Date(), listedNames = []) {
  const names = nameSet(listedNames);
  const listed = new Set([...listedUrls].map(normalizeUrl));
  const suggested = new Set([...suggestedUrls].map(normalizeUrl));
  const seen = new Set();
  const out = [];
  for (const repo of repos) {
    const key = normalizeUrl(repo.html_url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (listed.has(key) || isBlacklisted(repo)) continue;
    const info = classify(repo, now);
    // Same name as a listing under another URL: likely already listed, so a
    // person should check before adding it. Kept visible, ranked last.
    if (names.has(normalizeName(repo.name))) {
      info.flags = [...info.flags, "name-listed"];
      info.score -= 10;
    }
    out.push({ repo, ...info, isNew: !suggested.has(key) });
  }
  out.sort(
    (a, b) =>
      b.score - a.score ||
      (a.daysSincePush ?? 9999) - (b.daysSincePush ?? 9999) ||
      a.repo.full_name.localeCompare(b.repo.full_name)
  );
  return out;
}

function cell(text, max) {
  const clean = String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/[|<>`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function renderSummary(items, { searched = 0, limit = 20 } = {}) {
  const lines = ["## Agent candidates", ""];
  const named = items.filter((i) => !i.flags.includes("readme-only")).length;
  lines.push(
    `${items.length} repo(s) not listed on Agraris yet, from ${searched} search result(s). ` +
      `${named} name Robinhood Chain in their name, description or topics; ` +
      `${items.length - named} only mention it in the README. ` +
      "Flags are hints for a human review, not a verdict.",
    ""
  );
  if (items.length === 0) return `${lines.join("\n")}\nNothing new this week.\n`;
  items.slice(0, limit).forEach((item, i) => {
    const r = item.repo;
    const pushed = item.daysSincePush === null ? "?" : `${item.daysSincePush}d ago`;
    const license = r.license?.spdx_id && r.license.spdx_id !== "NOASSERTION" ? r.license.spdx_id : r.license ? "other license" : "no license";
    const flags = [item.isNew ? "new" : "seen", ...item.flags.filter((f) => f !== "no-license")].join(", ");
    lines.push(
      `${i + 1}. **[${cell(r.full_name, 60)}](${r.html_url})** (score ${item.score}) · pushed ${pushed} · ${r.stargazers_count ?? 0} stars · ${cell(license, 20)}`,
      `   - flags: ${flags}`,
      `   - ${cell(r.description, 160) || "(no description)"}`
    );
  });
  if (items.length > limit) lines.push("", `…and ${items.length - limit} more.`);
  return `${lines.join("\n")}\n`;
}

module.exports = {
  buildQueries,
  classify,
  rankForReview,
  renderSummary,
  isBlacklisted,
  pickCandidates,
  MAX_NEW_PER_RUN,
  ACTIVE_WITHIN_DAYS,
};
