// ============================================
// Agraris — shared helpers
// ============================================

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// category column may be stored as text or as a Postgres text[] array.
// Normalize to a plain array of strings either way.
function normalizeCategories(raw) {
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === "string" && raw.trim() !== "") {
    // handle "{tag1,tag2}" postgres array literal just in case,
    // otherwise treat as a single comma-separated string
    const cleaned = raw.replace(/^{|}$/g, "");
    return cleaned
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function formatDate(isoString) {
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

// Renders one row for the ledger-style agent list used on
// index.html, search.html and category.html.
//
// The row itself is no longer an <a> — a tag needs to be a real,
// crawlable <a href="category.html?..."> too, and nesting an <a>
// inside an <a> gets silently un-nested by the HTML parser (the
// browser closes the outer anchor early, pulling everything after
// the nested one outside of it). Instead, an invisible full-cover
// "stretched link" (.agent-row-link) supplies the card-wide click
// target, while the tags sit above it (z-index) as their own real
// links — event.stopPropagation() on a tag click just keeps that
// click from also reaching the stretched link underneath it. The
// watchlist button sits above it the same way (z-index), but its
// click handling is delegated (see toggleWatchlist's listener below).
// `verified` is a Postgres `boolean` column, so Supabase's REST API
// should always hand back a real JS boolean — but this stays lenient
// about "true"/1-ish values too, since anything that fetches this
// column through a path other than straight select("*") (an RPC that
// casts to text, a manually-built row, a CSV import) could hand us a
// stringified/numeric truthy value instead, and a strict `!== true`
// check would silently swallow it.
function isVerified(agent) {
  const v = agent?.verified;
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v.trim().toLowerCase() === "true";
  if (typeof v === "number") return v === 1;
  return false;
}

function renderVerifiedBadge(agent, { lg = false, icon = false } = {}) {
  if (!isVerified(agent)) return "";
  if (icon) {
    // Seal with a check mark (detail page). Decorative; the text says it.
    return `<span class="verified-badge verified-badge-seal${lg ? " verified-badge-lg" : ""}" title="Verified by Agraris"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><path d="M12 2.5l2.4 1.7 2.9-.1 1 2.7 2.4 1.7-.9 2.8.9 2.8-2.4 1.7-1 2.7-2.9-.1L12 21.5l-2.4-1.7-2.9.1-1-2.7-2.4-1.7.9-2.8-.9-2.8 2.4-1.7 1-2.7 2.9.1L12 2.5z" fill="currentColor" opacity=".18" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8.2 12.2l2.7 2.7 5-5.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Verified</span>`;
  }
  return `<span class="verified-badge${lg ? " verified-badge-lg" : ""}">✓ Verified</span>`;
}

// A listing is either an agent or a tool / MCP server (agents.kind, see
// supabase/migration-listing-kind.sql). Anything that is not exactly
// 'tool' — including a missing value — is treated as an agent, so cards
// for agents never change.
function isTool(listing) {
  return listing?.kind === "tool";
}

// Small "Tool" label next to the name. Agents carry no label.
function renderKindBadge(listing, { lg = false } = {}) {
  if (!isTool(listing)) return "";
  return `<span class="kind-badge${lg ? " kind-badge-lg" : ""}">Tool</span>`;
}

// Blockscout link for a builder-provided contract address (Robinhood
// Chain, chain id 4663). Nothing at all when the address is empty or
// not a well-formed 0x address. Sits above the stretched row link
// (z-index), like the tags.
const EXPLORER_ADDRESS_BASE = "https://robinhoodchain.blockscout.com/address/";

function renderOnchainLink(agent) {
  const address =
    typeof agent.contract_address === "string" ? agent.contract_address.trim() : "";
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return "";
  return `<a class="agent-onchain-link" href="${EXPLORER_ADDRESS_BASE}${escapeHtml(address)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="${escapeHtml(address)}">On-chain ↗</a>`;
}

// ---------- listing logos ----------
// Project logos taken from each project's own public repository, resized to
// 160x160 and stored in logos/. A listing without an entry shows the default
// icon below. Keys are lowercase repo urls. To remove a logo, delete
// its line and the file; see "Logos" in docs.html.
// Listings without their own logo get the Agraris default: a robot head for
// agents, a robot holding a screwdriver for tools.
const DEFAULT_LOGO_AGENT = "logos/placeholder-agent.webp";
const DEFAULT_LOGO_TOOL = "logos/placeholder-tool.webp";
const AGENT_LOGOS = {
  "https://github.com/mikeypetrillo/agent402": "logos/agent402.webp",
  "https://github.com/millw14/merrymen": "logos/merrymen.webp",
  "https://github.com/memikko/rh-stockpair-oracle": "logos/rh-stockpair-oracle.webp",
  "https://github.com/noisyxl/brier": "logos/brier.webp",
  "https://github.com/factoragents/factor": "logos/factor.webp",
  "https://github.com/tracehood/robinhood-explorer": "logos/tracehood.webp",
  "https://github.com/a2i2-sandbox/a2i2-sandbox": "logos/a2i2.webp",
  "https://github.com/noctenna-lab/noctenna": "logos/noctenna.webp",
  "https://github.com/purseragents/purser": "logos/purser.webp",
  "https://github.com/valory-xyz/open-autonomy": "logos/olas-open-autonomy.webp",
  "https://github.com/proofofstock/proof-of-stock": "logos/proof-of-stock-shield.webp",
  "https://github.com/veyanet/veya-mcp": "logos/veya-mcp.webp",
  "https://github.com/agentcitylabs/gmgn-robinhood-mcp": "logos/agentcity-research.webp",
  "https://github.com/oakagentkit/oak": "logos/oak-agent-kit.webp",
  "https://github.com/priors-agents/priors": "logos/priors-mcp.webp",
  "https://github.com/strixagents/strix": "logos/strix.webp",
  "https://github.com/hooddomains/hoodmcp": "logos/hood-domains-mcp.webp",
  "https://github.com/quotumorg/rh-preflight": "logos/rh-preflight.webp",
  "https://github.com/siroagent/siro": "logos/siro.webp",
  "https://github.com/oculonlive/oculon": "logos/oculon.webp",
  "https://github.com/hey-research-lab/hey-research-open": "logos/hey-research-lab.webp",
  "https://github.com/usebrainchain/brainchain-mcp": "logos/brainchain-mcp.webp",
  "https://github.com/orrery-agent-tech/orrery-agent": "logos/orrery.webp",
  "https://github.com/halcorhq/halcor": "logos/halcor.webp",
  "https://github.com/actuaryai/mcp": "logos/actuary.webp",
  "https://github.com/rwa-id/x402fi": "logos/x402fi.webp",
  "https://github.com/agrarisai/agraris": "logos/agraris-mcp.webp",
  "https://github.com/blockvectra/mcp": "logos/blockvectra.webp",
};

function agentLogoPath(listing) {
  const key = String((listing && listing.repo_url) || "").trim().toLowerCase().replace(/\/+$/, "");
  if (Object.prototype.hasOwnProperty.call(AGENT_LOGOS, key)) return AGENT_LOGOS[key];
  // Opt-in GitHub avatars (avatar-logos.js, written by scripts/fetch-avatars.js).
  // A manual logo above always wins; missing file or script = Agraris default.
  if (typeof AVATAR_LOGOS !== "undefined" && Object.prototype.hasOwnProperty.call(AVATAR_LOGOS, key)) {
    return AVATAR_LOGOS[key];
  }
  return null;
}

// Wraps the title content (name + badges) with the logo, only when the
// listing has one. Without a logo the markup is unchanged.
// Just the <img> (own logo or Agraris default), for compact rows.
function agentLogoImg(listing, size = 32, cls = "agent-logo") {
  const src =
    agentLogoPath(listing) ||
    (listing && listing.kind === "tool" ? DEFAULT_LOGO_TOOL : DEFAULT_LOGO_AGENT);
  return `<img class="${cls}" src="${src}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`;
}

function renderTitleWithLogo(listing, titleHtml, { lg = false } = {}) {
  const src =
    agentLogoPath(listing) ||
    (listing && listing.kind === "tool" ? DEFAULT_LOGO_TOOL : DEFAULT_LOGO_AGENT);
  const size = lg ? 76 : 44;
  return {
    cls: lg ? " has-logo has-logo-lg" : " has-logo",
    html: `<img class="agent-logo" src="${src}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async" onerror="this.remove()"><span class="agent-row-title">${titleHtml}</span>`,
  };
}

function renderAgentRow(agent) {
  const categories = normalizeCategories(agent.category);
  const tags = categories
    .map(
      (c) =>
        `<a class="tag" href="category.html?slug=${encodeURIComponent(c)}" onclick="event.stopPropagation()">${escapeHtml(c)}</a>`
    )
    .join("");

  const compareSelected =
    compareState.enabled && compareState.selected.has(String(agent.id));

  const title = renderTitleWithLogo(
    agent,
    `<span class="agent-name">${escapeHtml(agent.name)}</span>
        ${renderKindBadge(agent)}
        ${renderVerifiedBadge(agent)}`
  );

  return `
    <div class="agent-row reveal${compareState.enabled ? " has-compare" : ""}${compareSelected ? " is-compare-selected" : ""}" data-reveal-stagger>
      <a class="agent-row-link" href="agent.html?id=${encodeURIComponent(agent.id)}" aria-label="${escapeHtml(agent.name)}"></a>
      ${renderWatchlistButton(agent.id)}
      ${renderCompareCheckbox(agent)}
      <div class="agent-row-top${title.cls}">
        ${title.html}
      </div>
      <div class="agent-meta-row">
        <span class="agent-version">v${escapeHtml(agent.version)}</span>
        ${renderGithubBadge(agent)}
        ${renderOnchainLink(agent)}
        ${renderLiveBadge(agent)}
        ${renderOwnerBadge(agent)}
      </div>
      <p class="agent-desc">${escapeHtml(agent.description)}</p>
      <div class="agent-meta">${tags}</div>
    </div>
  `;
}

function renderEmptyState(title, body, cta = null) {
  const ctaClass = cta?.variant === "outline" ? "btn" : "btn btn-solid";
  const ctaHtml = cta
    ? `<a class="${ctaClass} empty-state-cta" href="${escapeHtml(cta.href)}">${escapeHtml(cta.label)}</a>`
    : "";

  return `
    <div class="empty-state">
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(body)}</span>
      ${ctaHtml}
    </div>
  `;
}

// Columns the site reads from the agents table. Listed explicitly instead
// of select("*") so internal columns (status_token, approved, notified_at)
// never reach the browser. approved_at is not internal: it is readable for
// approved agents on purpose and is fetched by the stats page (stats.js),
// though this shared list doesn't include it. kind is public too: it says
// whether a listing is an agent or a tool. The column must exist before
// this code is deployed (supabase/migration-listing-kind.sql).
// live_status / live_checked_at are public too: whether the demo URL
// answered the last live check (supabase/migration-live-check.sql).
// live_fail_count stays out; the site has no use for it.
const AGENT_COLUMNS =
  "id, name, description, version, repo_url, category, demo_url, created_at, verified, github_stars, github_updated_at, contract_address, kind, live_status, live_checked_at";

// GitHub activity (commits in the last 7 days) lives in its own column,
// github_activity, filled daily by the "Generate feeds" workflow
// (scripts/update-github-stats.js). It is fetched separately from
// AGENT_COLUMNS on purpose: if the column does not exist yet, this fails
// quietly and every page works exactly as before, just without the
// activity label. Code activity only: not proof of usage, not an
// endorsement.
const activityById = {};
let activityPromise = null;

function normalizeActivity(value) {
  if (!value || typeof value !== "object") return null;
  const c7 = Number(value.c7);
  if (!Number.isFinite(c7) || c7 < 0) return null;
  const d = Array.isArray(value.d) ? value.d.slice(0, 7).map((n) => Math.max(0, Number(n) || 0)) : [];
  while (d.length < 7) d.unshift(0);
  const last = typeof value.last === "string" && !Number.isNaN(new Date(value.last).getTime()) ? value.last : null;
  const p = value.p7 === null || value.p7 === undefined ? NaN : Number(value.p7);
  const p7 = Number.isFinite(p) && p >= 0 ? Math.floor(p) : null;
  return { c7: Math.floor(c7), d, last, p7 };
}

// "Rising": at least 5 commits this week and at least double the previous
// 7 days (p7 known). Code activity only; not usage, not an endorsement.
function isRising(a) {
  if (!a || a.p7 === null || a.p7 === undefined) return false;
  return a.c7 >= 5 && a.c7 >= 2 * a.p7 && a.c7 > a.p7;
}

const RISING_TITLE = "Commits in the last 7 days are at least double the 7 days before. Code activity only.";

function loadActivity() {
  if (!activityPromise) {
    activityPromise = (async () => {
      try {
        const { data, error } = await supabaseClient.from("agents").select("id, github_activity");
        if (error || !Array.isArray(data)) return;
        for (const row of data) {
          const a = normalizeActivity(row.github_activity);
          if (a) activityById[row.id] = a;
        }
      } catch {
        /* activity is optional */
      }
    })();
  }
  return activityPromise;
}

function getActivity(agentOrId) {
  const id = typeof agentOrId === "string" ? agentOrId : agentOrId && agentOrId.id;
  return (id && activityById[id]) || null;
}

// Fetch agents from Supabase, newest first.
async function fetchAgents({ search = "", category = "", limit = null } = {}) {
  let query = supabaseClient
    .from("agents")
    .select(AGENT_COLUMNS)
    .order("created_at", { ascending: false });

  if (search) {
    // matches against name OR description
    query = query.or(
      `name.ilike.%${search}%,description.ilike.%${search}%`
    );
  }

  if (category) {
    query = query.ilike("category", `%${category}%`);
  }

  if (limit) {
    query = query.limit(limit);
  }

  const { data, error } = await query;

  if (error) {
    console.error("Gagal mengambil data agent:", error);
    throw error;
  }

  await loadActivity();
  return data || [];
}

// Fetch every agent whose category array contains an exact match for
// `category` (used by category.html?slug=...). Uses Postgres array
// containment instead of fetchAgents()'s ilike substring match, since
// a category page needs an exact tag match rather than a loose search.
async function fetchAgentsByCategory(category) {
  const { data, error } = await supabaseClient
    .from("agents")
    .select(AGENT_COLUMNS)
    .contains("category", [category])
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Gagal mengambil data agent berdasarkan kategori:", error);
    throw error;
  }

  await loadActivity();

  return data || [];
}

// Fetch up to `limit` other listings of the same kind ("agent" by
// default, or "tool") that share at least one category with `categories`
// (used for the "Similar agents" / "Similar tools" section on the detail
// page). Newest first — simpler than randomizing and good enough for a
// handful of suggestions.
async function fetchSimilarAgents(categories, excludeId, limit = 3, kind = "agent") {
  if (!categories || categories.length === 0) return [];

  const { data, error } = await supabaseClient
    .from("agents")
    .select(AGENT_COLUMNS)
    .eq("kind", kind)
    .overlaps("category", categories)
    .neq("id", excludeId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("Gagal mengambil agent serupa:", error);
    return [];
  }

  return data || [];
}

// Fetch the number of listings of one kind ("agent" by default, so the
// headline agent count never includes tools; pass "tool" for the tool
// count) without downloading any rows.
async function fetchAgentCount({ kind = "agent" } = {}) {
  const { count, error } = await supabaseClient
    .from("agents")
    .select("id", { count: "exact", head: true })
    .eq("kind", kind);

  if (error) {
    console.error("Gagal mengambil jumlah agent:", error);
    throw error;
  }

  return count || 0;
}

// Fetch just the columns needed for registry-wide stats (unique
// categories, total GitHub stars) — lighter than fetchAgents() since it
// skips description/version/etc for every row. Agents only by default,
// like fetchAgentCount(); pass { kind: null } for every listing (agents
// and tools), which is what the home page stats bar uses.
async function fetchAgentsLite({ kind = "agent" } = {}) {
  let query = supabaseClient.from("agents").select("id, category, github_stars");
  if (kind) query = query.eq("kind", kind);
  const { data, error } = await query;

  if (error) {
    console.error("Gagal mengambil data ringkas agent:", error);
    throw error;
  }

  return data || [];
}

async function fetchAgentById(id) {
  const { data, error } = await supabaseClient
    .from("agents")
    .select(AGENT_COLUMNS)
    .eq("id", id)
    .single();

  if (error) {
    console.error("Gagal mengambil detail agent:", error);
    throw error;
  }

  await loadActivity();
  return data;
}

// Listings their builders edited recently through "Edit listing", newest
// edit first: [{ id, name, kind, last_edited_at }]. Comes from the
// get_recently_updated RPC (supabase/migration-recently-updated.sql),
// which only returns approved listings edited in the last 30 days, one
// row per listing, at most 20. Edit contents are never returned.
// Any failure (function missing, network, bad data) quietly gives [] so
// callers simply hide what depends on it.
async function fetchRecentlyUpdated(limit = 5) {
  try {
    const { data, error } = await supabaseClient.rpc("get_recently_updated", { p_limit: limit });
    if (error || !Array.isArray(data)) return [];
    return data.filter(
      (row) =>
        row &&
        row.id &&
        typeof row.name === "string" &&
        !Number.isNaN(new Date(row.last_edited_at).getTime())
    );
  } catch {
    return [];
  }
}

// Fetch every agent whose id is in the given list, in one round trip
// (used by watchlist.html instead of calling fetchAgentById per id).
async function fetchAgentsByIds(ids) {
  if (!ids || ids.length === 0) return [];

  const { data, error } = await supabaseClient
    .from("agents")
    .select(AGENT_COLUMNS)
    .in("id", ids);

  if (error) {
    console.error("Gagal mengambil data watchlist:", error);
    throw error;
  }

  await loadActivity();

  return data || [];
}

// ============================================
// GitHub stats badge (stars + last updated)
// ============================================
//
// github_stars/github_updated_at are populated once a day by the
// GitHub Actions workflow (see scripts/update-github-stats.js), which
// writes them onto each agent row in Supabase. Rendering here is just
// reading those two columns off the agent object already returned by
// fetchAgents() — no GitHub API calls happen in the browser. A null
// github_stars (an agent the daily job hasn't processed yet) hides
// the badge instead of showing "0" or an error.

function formatRelativeTime(isoString) {
  const then = new Date(isoString).getTime();
  if (Number.isNaN(then)) return "";

  const diffSec = Math.round((Date.now() - then) / 1000);
  const units = [
    ["year", 60 * 60 * 24 * 365],
    ["month", 60 * 60 * 24 * 30],
    ["week", 60 * 60 * 24 * 7],
    ["day", 60 * 60 * 24],
    ["hour", 60 * 60],
    ["minute", 60],
  ];

  for (const [unit, secInUnit] of units) {
    const value = Math.floor(diffSec / secInUnit);
    if (value >= 1) {
      return `Updated ${value} ${unit}${value === 1 ? "" : "s"} ago`;
    }
  }
  return "Updated just now";
}

function formatGithubStars(stars) {
  return stars.toLocaleString("en-US");
}

function renderGithubBadge(agent) {
  if (typeof agent.github_stars !== "number") {
    return `<span class="github-badge" hidden></span>`;
  }

  const relative = agent.github_updated_at
    ? formatRelativeTime(agent.github_updated_at)
    : "";
  // A listing with commits in the last 7 days gets a plain "Active this
  // week" label instead of "Updated X ago". Quiet listings keep "Updated
  // X ago": no negative wording, and a listing is never an endorsement.
  const activity = getActivity(agent);
  const activeLabel =
    activity && activity.c7 > 0
      ? `<span class="act-on" title="${activity.c7}${activity.c7 >= 100 ? "+" : ""} commit${activity.c7 === 1 ? "" : "s"} in the last 7 days"><i aria-hidden="true"></i>Active this week</span>${isRising(activity) ? `<span class="act-rising" title="${RISING_TITLE}">Rising</span>` : ""}`
      : "";

  return `
    <span class="github-badge">
      <span class="github-stat" title="GitHub stars">
        <svg class="github-star-icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.75.75 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25z"/></svg>${formatGithubStars(agent.github_stars)}
      </span>${activeLabel || (relative ? `<span class="github-updated">${escapeHtml(relative)}</span>` : "")}
    </span>
  `;
}

// 7-day activity strip for the detail page: one bar per day (oldest first,
// today last) plus a plain sentence. Returns "" when there is no data.
function renderActivityStrip(agent) {
  const a = getActivity(agent);
  if (!a) return "";
  const max = Math.max(1, ...a.d);
  const bars = a.d
    .map((n) => `<i class="${n ? "on" : ""}" style="height:${3 + Math.round((11 * n) / max)}px" title="${n} commit${n === 1 ? "" : "s"}"></i>`)
    .join("");
  const text =
    a.c7 > 0
      ? `${a.c7}${a.c7 >= 100 ? "+" : ""} commit${a.c7 === 1 ? "" : "s"} this week${isRising(a) ? ` (up from ${a.p7})` : ""}${a.last ? ` · last commit ${escapeHtml(formatRelativeTime(a.last).replace(/^Updated /, ""))}` : ""}`
      : "No commits in the last 7 days";
  return `<div class="activity-strip${a.c7 > 0 ? "" : " quiet"}" aria-label="GitHub activity, last 7 days"><span class="activity-bars" aria-hidden="true">${bars}</span><span>${text}</span></div><p class="activity-note">Code activity only. It does not show usage, and a listing is not an endorsement.</p>`;
}

// ============================================
// Live check badge (does the demo URL respond?)
// ============================================
//
// live_status is written every 6 hours by the "Live check" GitHub Action
// (scripts/live-check.js): 'up' when demo_url answered with HTTP 2xx/3xx,
// 'down' only after 3 failed checks in a row. It says nothing about
// whether a listing is safe or trustworthy, so the wording stays plain and
// the "down" state is a muted amber, not red.
//
// Nothing is shown when there is no demo_url or no result yet (null):
// listings without a demo are never marked down.

const LIVE_CHECK_NOTE = "Only means the demo URL responded. Not an endorsement.";

// "checked 3h ago". Coarse on purpose: checks run every 6 hours.
function formatCheckedAgo(isoString) {
  const then = new Date(isoString).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60000));
  if (minutes < 60) return minutes < 1 ? "checked just now" : `checked ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `checked ${hours}h ago`;
  return `checked ${Math.floor(hours / 24)}d ago`;
}

// { state: "up" | "down", text } or null when nothing should be shown.
function liveCheckInfo(listing) {
  const demo = typeof listing?.demo_url === "string" ? listing.demo_url.trim() : "";
  const state = listing?.live_status;
  if (!demo || (state !== "up" && state !== "down")) return null;
  const label = state === "up" ? "Responding" : "Not responding";
  const ago = listing.live_checked_at ? formatCheckedAgo(listing.live_checked_at) : "";
  return { state, text: ago ? `${label} · ${ago}` : label };
}

function renderLiveBadge(listing) {
  const info = liveCheckInfo(listing);
  if (!info) return "";
  return `<span class="live-badge live-badge--${info.state}" title="${escapeHtml(LIVE_CHECK_NOTE)}"><span class="live-badge-dot" aria-hidden="true"></span>${escapeHtml(info.text)}<span class="sr-only"> (${escapeHtml(LIVE_CHECK_NOTE)})</span></span>`;
}

// ============================================
// Contract owner signature badge
// ============================================
//
// owner_proofs (supabase/migration-owner-proof.sql) holds one row per
// listing whose contract's owner() wallet signed a message. The signature
// and owner() are checked on the server by the "Owner signature" workflow
// (scripts/owner-proof.js) and re-checked every 6 hours; the row is
// removed when the owner changes. The public can only read agent_id,
// signer and signed_at, and only for approved listings.
//
// Pages that want the badge merge owner_signed_at onto the listing; a
// listing without it shows nothing.

const OWNER_SIGNED_NOTE = "Only means the owner wallet signed a message. Not an endorsement.";

function formatSignedDate(isoString) {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function ownerSignedText(listing) {
  const date = listing && listing.owner_signed_at ? formatSignedDate(listing.owner_signed_at) : "";
  return date ? `Contract owner signed a message · ${date}` : "";
}

function renderOwnerBadge(listing) {
  const text = ownerSignedText(listing);
  if (!text) return "";
  return `<span class="owner-badge" title="${escapeHtml(OWNER_SIGNED_NOTE)}">${escapeHtml(text)}<span class="sr-only"> (${escapeHtml(OWNER_SIGNED_NOTE)})</span></span>`;
}

// agent_id → { signer, signed_at } for every approved listing that has a
// valid owner signature. Any failure gives an empty map (no badges).
async function fetchOwnerProofs() {
  try {
    const { data, error } = await supabaseClient.from("owner_proofs").select("agent_id, signer, signed_at");
    if (error || !Array.isArray(data)) return new Map();
    return new Map(data.filter((r) => r && r.agent_id && r.signed_at).map((r) => [String(r.agent_id), r]));
  } catch {
    return new Map();
  }
}

// { signer, signed_at } for one listing, or null (none / failure).
async function fetchOwnerProof(agentId) {
  try {
    const { data, error } = await supabaseClient
      .from("owner_proofs")
      .select("signer, signed_at")
      .eq("agent_id", agentId)
      .maybeSingle();
    if (error || !data || !data.signed_at) return null;
    return data;
  } catch {
    return null;
  }
}

// ============================================
// Watchlist (local bookmarks, no login)
// ============================================
//
// Stored as a plain array of agent id strings in localStorage. Every
// access is wrapped in try/catch so a blocked/unavailable
// localStorage (private browsing, browser settings, etc.) just makes
// the watchlist a no-op instead of breaking the page.

const WATCHLIST_STORAGE_KEY = "agraris_watchlist";

function getWatchlist() {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isInWatchlist(agentId) {
  return getWatchlist().includes(String(agentId));
}

function toggleWatchlist(agentId) {
  const id = String(agentId);

  try {
    const list = getWatchlist();
    const idx = list.indexOf(id);

    if (idx === -1) {
      list.push(id);
    } else {
      list.splice(idx, 1);
    }

    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // localStorage unavailable/blocked — fail silently
  }
}

function renderWatchlistIcon(active) {
  return active
    ? `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v13.5a.5.5 0 0 1-.74.44L8 13.06l-5.26 2.88A.5.5 0 0 1 2 15.5V2z"/></svg>`
    : `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="M4 1a1 1 0 0 0-1 1v12.566l4.723-2.482a.5.5 0 0 1 .554 0L13 14.566V2a1 1 0 0 0-1-1H4z"/></svg>`;
}

// Small icon-only button (used on agent-row cards) or a larger
// labeled button (used on the agent detail page). Either way it
// renders the current watchlist state for `agent.id` and is wired up
// by the delegated click handler below.
function renderWatchlistButton(agentId, { variant = "sm" } = {}) {
  const active = isInWatchlist(agentId);
  const label = active ? "In watchlist" : "Add to watchlist";

  if (variant === "lg") {
    return `
      <button type="button" class="btn watchlist-btn-lg${active ? " is-active" : ""}" data-watchlist-btn data-agent-id="${escapeHtml(agentId)}" aria-pressed="${active}">
        ${renderWatchlistIcon(active)}<span class="watchlist-btn-label">${label}</span>
      </button>
    `;
  }

  return `
    <button type="button" class="watchlist-btn${active ? " is-active" : ""}" data-watchlist-btn data-agent-id="${escapeHtml(agentId)}" aria-pressed="${active}" aria-label="${label}" title="${label}">
      ${renderWatchlistIcon(active)}
    </button>
  `;
}

// Delegated click handler so watchlist buttons keep working after any
// page re-renders its list (search filters, sort, etc.) without
// needing to rebind listeners every time.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-watchlist-btn]");
  if (!btn) return;

  e.preventDefault();
  e.stopPropagation();

  const agentId = btn.dataset.agentId;
  toggleWatchlist(agentId);
  const active = isInWatchlist(agentId);
  const label = active ? "In watchlist" : "Add to watchlist";

  btn.classList.toggle("is-active", active);
  btn.setAttribute("aria-pressed", String(active));

  const icon = btn.querySelector("svg");
  if (icon) icon.outerHTML = renderWatchlistIcon(active);

  const labelEl = btn.querySelector(".watchlist-btn-label");
  if (labelEl) {
    labelEl.textContent = label;
  } else {
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
  }
});

// ============================================
// Compare agents (pick 2–3 cards, open compare.html)
// ============================================
//
// Opt-in per page: index/search/category call enableCompareSelection()
// before rendering their list, so renderAgentRow() only draws the
// checkbox there (watchlist.html and the "Similar agents" block on
// agent.html reuse renderAgentRow without it). The selection lives in
// this in-memory Map only — no localStorage — so it resets on every
// page load. Keeping the agent name alongside the id lets the floating
// bar list the picks even after a search filter re-renders the list
// and hides a selected card.

const COMPARE_MAX = 3;
const COMPARE_MIN = 2;

const compareState = {
  enabled: false,
  selected: new Map(), // agent id (string) -> agent name
};

function enableCompareSelection() {
  if (compareState.enabled) return;
  compareState.enabled = true;

  const bar = document.createElement("div");
  bar.className = "compare-bar";
  bar.id = "compare-bar";
  bar.setAttribute("aria-hidden", "true");
  bar.innerHTML = `
    <div class="compare-bar-inner">
      <div class="compare-bar-info">
        <span class="compare-bar-names" id="compare-bar-names"></span>
        <span class="compare-bar-msg" id="compare-bar-msg" role="status" aria-live="polite"></span>
      </div>
      <div class="compare-bar-actions">
        <button type="button" class="compare-bar-clear" id="compare-bar-clear">Clear</button>
        <a class="btn btn-solid btn-sm compare-bar-go" id="compare-bar-go" href="compare.html">Compare</a>
      </div>
    </div>
  `;
  document.body.appendChild(bar);

  bar.querySelector("#compare-bar-clear").addEventListener("click", () => {
    compareState.selected.clear();
    document.querySelectorAll("[data-compare-checkbox]").forEach((input) => {
      input.checked = false;
      input.closest(".agent-row")?.classList.remove("is-compare-selected");
    });
    updateCompareBar();
  });

  // Delegated so it keeps working after search/sort re-renders the list.
  document.addEventListener("change", (e) => {
    const input = e.target.closest("[data-compare-checkbox]");
    if (!input) return;

    const id = input.dataset.agentId;

    if (input.checked) {
      if (compareState.selected.size >= COMPARE_MAX) {
        input.checked = false;
        showCompareMessage(`You can compare up to ${COMPARE_MAX} agents`);
        return;
      }
      compareState.selected.set(id, input.dataset.agentName);
    } else {
      compareState.selected.delete(id);
    }

    input.closest(".agent-row")?.classList.toggle("is-compare-selected", input.checked);
    updateCompareBar();
  });
}

function renderCompareCheckbox(agent) {
  if (!compareState.enabled) return "";

  const id = String(agent.id);
  const checked = compareState.selected.has(id);

  return `
    <label class="compare-check" title="Select to compare" onclick="event.stopPropagation()">
      <input type="checkbox" data-compare-checkbox data-agent-id="${escapeHtml(id)}" data-agent-name="${escapeHtml(agent.name)}"${checked ? " checked" : ""} />
      <span class="sr-only">Select ${escapeHtml(agent.name)} to compare</span>
    </label>
  `;
}

let compareMessageTimer = null;

function showCompareMessage(text) {
  const msgEl = document.getElementById("compare-bar-msg");
  if (!msgEl) return;

  msgEl.textContent = text;
  clearTimeout(compareMessageTimer);
  compareMessageTimer = setTimeout(() => {
    msgEl.textContent = "";
  }, 2500);
}

function updateCompareBar() {
  const bar = document.getElementById("compare-bar");
  if (!bar) return;

  const count = compareState.selected.size;
  const visible = count >= COMPARE_MIN;

  bar.classList.toggle("is-visible", visible);
  bar.setAttribute("aria-hidden", String(!visible));
  document.body.classList.toggle("has-compare-bar", visible);

  const ids = [...compareState.selected.keys()];
  const names = [...compareState.selected.values()];

  const namesEl = bar.querySelector("#compare-bar-names");
  namesEl.textContent = names.join(" · ");
  namesEl.title = names.join(", ");

  const go = bar.querySelector("#compare-bar-go");
  go.textContent = `Compare (${count})`;
  go.href = `compare.html?ids=${ids.map(encodeURIComponent).join(",")}`;
}

// ============================================
// Theme toggle (light / dark)
// ============================================
//
// The inline script in every page's <head> already set
// <html data-theme> before first paint (saved choice, else the OS
// preference), so this only wires up the header button. An explicit
// choice is saved under "agraris-theme"; until the visitor makes one,
// the page keeps following OS-level light/dark changes.

const THEME_STORAGE_KEY = "agraris-theme";

(function initThemeToggle() {
  const root = document.documentElement;
  const btn = document.getElementById("theme-toggle");

  function currentTheme() {
    return root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function syncButton() {
    if (!btn) return;
    const dark = currentTheme() === "dark";
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    btn.setAttribute("aria-pressed", String(dark));
    btn.setAttribute("aria-label", label);
    btn.title = label;
  }

  function hasSavedTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === "light" || saved === "dark";
    } catch {
      return false;
    }
  }

  syncButton();

  btn?.addEventListener("click", () => {
    const next = currentTheme() === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // localStorage unavailable/blocked — the switch still applies
      // for this page view, it just won't be remembered.
    }
    syncButton();
  });

  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", (e) => {
    if (hasSavedTheme()) return;
    root.setAttribute("data-theme", e.matches ? "dark" : "light");
    syncButton();
  });
})();

// ============================================
// Search / Tools active state (shared header + menu)
// ============================================
// search.html serves both the agent registry and the tool list
// (?kind=tool), so the highlighted nav item depends on the query string:
// "Tools" for kind=tool, "Search" otherwise. Other pages keep the static
// markup. search.js calls this again when its Agents/Tools tabs change
// the URL without a reload.
function syncNavActive() {
  if (!/(^|\/)search(\.html)?$/.test(window.location.pathname)) return;
  const isToolList = new URLSearchParams(window.location.search).get("kind") === "tool";
  document.querySelectorAll('[data-nav="search"]').forEach((a) => {
    a.classList.toggle("active", !isToolList);
  });
  document.querySelectorAll('[data-nav="tools"]').forEach((a) => {
    a.classList.toggle("active", isToolList);
  });
}
syncNavActive();

// ============================================
// Hamburger menu (shared header, all pages)
// ============================================

(function initMenu() {
  const toggle = document.getElementById("menu-toggle");
  const panel = document.getElementById("menu-panel");
  const overlay = document.getElementById("menu-overlay");
  const closeBtn = document.getElementById("menu-close");

  if (!toggle || !panel || !overlay) return;

  function openMenu() {
    panel.classList.add("is-open");
    overlay.classList.add("is-open");
    document.body.classList.add("menu-open");
    toggle.setAttribute("aria-expanded", "true");
    panel.setAttribute("aria-hidden", "false");
  }

  function closeMenu() {
    panel.classList.remove("is-open");
    overlay.classList.remove("is-open");
    document.body.classList.remove("menu-open");
    toggle.setAttribute("aria-expanded", "false");
    panel.setAttribute("aria-hidden", "true");
  }

  toggle.addEventListener("click", () => {
    if (panel.classList.contains("is-open")) {
      closeMenu();
    } else {
      openMenu();
    }
  });

  closeBtn?.addEventListener("click", closeMenu);
  overlay.addEventListener("click", closeMenu);

  // Close the panel whenever a nav link inside it is clicked. This matters
  // most for same-page hash links (About/Privacy/Terms/FAQ/How It Works),
  // which scroll within the current page instead of triggering a full
  // navigation that would otherwise reset the menu state on its own.
  panel.querySelectorAll("a").forEach((a) => {
    a.addEventListener("click", closeMenu);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel.classList.contains("is-open")) {
      closeMenu();
    }
  });

  // About/Privacy/Terms links only carry a URL hash (they all point
  // at index.html), so highlight them by matching the current hash
  // instead of a static "active" class in the markup. When one of
  // them matches, it takes over from the page-level active link
  // (e.g. "Home") so only one item is ever highlighted at a time.
  const pageActiveLink = panel.querySelector("a.active");
  const hashLinks = panel.querySelectorAll("a[data-hash]");

  function highlightHashLinks() {
    const hash = window.location.hash;
    let matched = false;
    hashLinks.forEach((a) => {
      const isMatch = hash !== "" && hash === a.getAttribute("data-hash");
      a.classList.toggle("active", isMatch);
      if (isMatch) matched = true;
    });
    pageActiveLink?.classList.toggle("active", !matched);
  }

  highlightHashLinks();
  window.addEventListener("hashchange", highlightHashLinks);
})();

// ============================================
// Drop in-page section hashes from the URL
// ============================================
// Menu links like "How It Works" point at index.html#how-it-works. If
// that hash stays in the address bar, the browser keeps jumping to the
// section every time the URL is reopened (tab restore, address-bar
// autocomplete, bookmarks), so the home page seems to scroll down on
// its own. Once the browser has jumped to the section, swap the URL
// back to the bare page. replaceState doesn't fire "hashchange", so the
// menu highlight above keeps its state for this visit.

(function initSectionHashCleanup() {
  function clearSectionHash() {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id || !document.getElementById(id)) return;
    history.replaceState(
      history.state,
      "",
      window.location.pathname + window.location.search
    );
  }

  // Wait for "load" so the browser has already scrolled to the target.
  if (document.readyState === "complete") {
    setTimeout(clearSectionHash, 0);
  } else {
    window.addEventListener("load", () => setTimeout(clearSectionHash, 0));
  }
  window.addEventListener("hashchange", clearSectionHash);
})();
