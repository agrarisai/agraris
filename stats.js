// ============================================
// Agraris — public registry stats (stats.html)
// ============================================
//
// One read-only query to `agents` with the publishable key (approved
// rows only, explicit column list), then every number is computed here
// in the browser. Growth over time uses coalesce(approved_at,
// created_at): when an agent became public, not when it was submitted.
// Nothing about pending submissions is fetched or shown.
//
// Every figure counts all approved listings (agents and tools together);
// only the "Agents · tools" tile splits them.
//
// Charts are inline SVG drawn in real pixels from the measured container
// width (and redrawn on resize), so SVG text never shrinks on phones and
// nothing overflows sideways. Every chart value is also printed as text
// (bar-end labels, list values, the weekly table), so nothing depends on
// color or on hovering.
//
// Uses escapeHtml / normalizeCategories / isVerified / formatGithubStars
// from app.js. Names and categories come from the database, so they go
// through escapeHtml (HTML strings) or textContent (tooltip).

const STATS_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const CATEGORY_PREVIEW_COUNT = 8;
const LIST_COUNT = 5;
const GROWTH_WEEKS = 12;
const SVG_NS = "http://www.w3.org/2000/svg";

// Only what this page uses. github_stars feeds the existing "Most
// starred" list; approved_at is only ever read for approved rows. kind
// splits agents from tools (supabase/migration-listing-kind.sql).
const STATS_COLUMNS =
  "id, name, category, contract_address, verified, github_stars, github_updated_at, created_at, approved_at, kind";

// ---------- formatting ----------

function fmtNumber(n) {
  return Number(n).toLocaleString("en-US");
}

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function fmtWeek(ts) {
  return new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function fmtWeekLong(ts) {
  return new Date(ts).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// Shown in place of a number that the data can't support.
const NO_DATA = "\u2013";

function fmtCount(n) {
  return n === null || n === undefined ? NO_DATA : fmtNumber(n);
}

// Parses a timestamp; null when missing or invalid.
function parseTime(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
}

// When the agent became public: coalesce(approved_at, created_at).
function growthTime(a) {
  const approved = parseTime(a.approved_at);
  return approved !== null ? approved : parseTime(a.created_at);
}

// Monday 00:00 UTC of the week containing `date`.
function weekStartUtc(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const offset = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  return d.getTime() - offset * DAY_MS;
}

// Round an axis max up to a clean number (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^n)
// so the plot uses most of its height (26 → 30, not 50).
function niceMax(value) {
  if (value <= 1) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(value)));
  for (const step of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (value <= step * pow) return step * pow;
  }
  return 10 * pow;
}

// ---------- computing ----------

// Categories shown in "Where builders are needed" when they have few listings.
const NEEDED_CATEGORIES = ["wallets", "oracles", "compliance", "notifications", "testing", "social", "identity", "monitoring"];
const NEEDED_MAX_COUNT = 2;

function computeStats(agents, now) {
  const nowMs = now.getTime();
  const weekAgo = nowMs - 7 * DAY_MS;
  const monthAgo = nowMs - 30 * DAY_MS;

  const withAddress = agents.filter(
    (a) => typeof a.contract_address === "string" && STATS_ADDRESS_PATTERN.test(a.contract_address.trim())
  ).length;

  // GitHub activity: "–" when no agent has GitHub data at all, so a
  // missing refresh never reads as "0 active".
  const githubTimes = agents.map((a) => parseTime(a.github_updated_at)).filter((t) => t !== null);
  const githubRecent = githubTimes.length === 0 ? null : githubTimes.filter((t) => t >= monthAgo).length;

  // A category is a text[]: one agent can count toward several.
  const catCounts = new Map();
  agents.forEach((a) => {
    new Set(normalizeCategories(a.category)).forEach((c) => {
      catCounts.set(c, (catCounts.get(c) || 0) + 1);
    });
  });
  const categories = [...catCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));

  // Categories we would like to see more of (edit NEEDED_CATEGORIES to change
  // the list). Counts are case-insensitive and come from builder-chosen tags.
  const lowerCounts = new Map();
  catCounts.forEach((n, name) => {
    const key = String(name).trim().toLowerCase();
    lowerCounts.set(key, (lowerCounts.get(key) || 0) + n);
  });
  const needed = NEEDED_CATEGORIES.map((name) => ({ name, count: lowerCounts.get(name) || 0 }))
    .filter((c) => c.count <= NEEDED_MAX_COUNT)
    .sort((x, y) => x.count - y.count || x.name.localeCompare(y.name));

  // Weekly additions, every week from the first agent to now (empty
  // weeks included so gaps aren't hidden), plus a running total.
  const dated = agents.map(growthTime).filter((t) => t !== null);
  const weeks = [];
  if (dated.length > 0) {
    const first = weekStartUtc(new Date(Math.min(...dated)));
    const last = weekStartUtc(now);
    const counts = new Map();
    // Anything dated after this week (clock skew) lands in this week.
    dated.forEach((t) => {
      const k = Math.min(weekStartUtc(new Date(t)), last);
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    let total = 0;
    for (let t = first; t <= last; t += 7 * DAY_MS) {
      const added = counts.get(t) || 0;
      total += added;
      weeks.push({ start: t, added, total });
    }
  }

  // With agents but no usable dates, "added in the last N days" has no
  // basis, so it shows "–" instead of 0.
  const hasDates = agents.length === 0 || dated.length > 0;

  const recent = agents
    .filter((a) => parseTime(a.approved_at) !== null)
    .sort((x, y) => parseTime(y.approved_at) - parseTime(x.approved_at))
    .slice(0, LIST_COUNT);

  const mostStarred = agents
    .filter((a) => typeof a.github_stars === "number")
    .sort((x, y) => y.github_stars - x.github_stars)
    .slice(0, LIST_COUNT);

  return {
    total: agents.length,
    verified: agents.filter(isVerified).length,
    lastWeek: hasDates ? dated.filter((t) => t >= weekAgo).length : null,
    lastMonth: hasDates ? dated.filter((t) => t >= monthAgo).length : null,
    withAddress,
    githubRecent,
    categories,
    needed,
    weeks,
    growth: weeks.slice(-GROWTH_WEEKS),
    recent,
    mostStarred,
  };
}

// ---------- HTML sections ----------

function renderTiles(s) {
  const tiles = [
    ["Total listings", fmtCount(s.total)],
    ["Added in the last 7 days", s.lastWeek === null ? NO_DATA : `+${fmtNumber(s.lastWeek)}`],
    ["Added in the last 30 days", s.lastMonth === null ? NO_DATA : `+${fmtNumber(s.lastMonth)}`],
    // The only place agents and tools are split.
    ["Agents · tools", `${fmtCount(s.agents)} · ${fmtCount(s.tools)}`],
  ];

  return `
    <section class="stats-section reveal" aria-label="Registry totals">
      <div class="stats-tiles">
        ${tiles
          .map(
            ([label, value]) => `
          <div class="stats-tile">
            <span class="stats-tile-value">${escapeHtml(value)}</span>
            <span class="stats-tile-label">${escapeHtml(label)}</span>
          </div>`
          )
          .join("")}
      </div>
    </section>`;
}

function renderGrowth(s) {
  const title = `<h3 id="stats-growth-title">Growth, last ${GROWTH_WEEKS} weeks</h3>`;
  const g = s.growth;

  if (g.length === 0) {
    return `
      <section class="stats-section stats-card reveal" aria-labelledby="stats-growth-title">
        ${title}
        <p class="stats-empty">No listings yet.</p>
      </section>`;
  }

  // One or two points make a line that looks like a trend but isn't:
  // say it in words instead.
  if (g.length <= 2) {
    return `
      <section class="stats-section stats-card reveal" aria-labelledby="stats-growth-title">
        ${title}
        <ul class="stats-list">
          ${g
            .map(
              (w) => `
            <li>
              <span>Week of ${escapeHtml(fmtWeekLong(w.start))}</span>
              <span class="stats-list-value">${fmtNumber(w.total)} total (+${fmtNumber(w.added)})</span>
            </li>`
            )
            .join("")}
        </ul>
        <p class="stats-note">Not enough weeks yet for a chart.</p>
      </section>`;
  }

  const rows = g
    .map(
      (w) => `<tr><th scope="row">${escapeHtml(fmtWeekLong(w.start))}</th><td>${fmtNumber(w.total)}</td><td>${fmtNumber(w.added)}</td></tr>`
    )
    .join("");

  return `
    <section class="stats-section stats-card reveal" aria-labelledby="stats-growth-title">
      ${title}
      <p class="stats-chart-caption">Total listings at the end of each week (weeks start Monday, UTC)</p>
      <div class="stats-chart" id="chart-growth" aria-hidden="true"></div>
      <table class="sr-only">
        <caption>Total listings per week, last ${g.length} weeks</caption>
        <thead><tr><th scope="col">Week of</th><th scope="col">Total</th><th scope="col">Added that week</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="stats-note">Counted from the date a listing was approved (or published, for older listings).</p>
    </section>`;
}

function renderSummary(s) {
  const items = [
    ["Verified listings", fmtCount(s.verified)],
    ["With an on-chain address", fmtCount(s.withAddress)],
    ["GitHub repo updated in the last 30 days", fmtCount(s.githubRecent)],
  ];
  return `
    <section class="stats-section stats-card reveal" aria-labelledby="stats-summary-title">
      <h3 id="stats-summary-title">At a glance</h3>
      <ul class="stats-list">
        ${items
          .map(
            ([label, value]) => `
          <li>
            <span>${escapeHtml(label)}</span>
            <span class="stats-list-value">${escapeHtml(value)}</span>
          </li>`
          )
          .join("")}
      </ul>
      <p class="stats-note">An on-chain address is listed by the builder; it does not measure usage.</p>
    </section>`;
}

function renderCategoryRow(c) {
  const label = `${c.name}: ${fmtNumber(c.count)} agent${c.count === 1 ? "" : "s"}`;
  return `
    <a class="cat-row" href="category.html?slug=${encodeURIComponent(c.name)}" aria-label="${escapeHtml(label)}" data-count="${c.count}">
      <span class="cat-label" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
      <svg class="cat-bar" aria-hidden="true" focusable="false"></svg>
      <span class="cat-value">${fmtNumber(c.count)}</span>
    </a>`;
}

function renderCategories(s) {
  const body =
    s.categories.length === 0
      ? `<p class="stats-empty">No categories yet.</p>`
      : `
        <div class="cat-chart" role="list" aria-label="Listings by category, most first">
          ${s.categories
            .map((c, i) => `<div class="cat-item" role="listitem"${i >= CATEGORY_PREVIEW_COUNT ? " hidden" : ""}>${renderCategoryRow(c)}</div>`)
            .join("")}
        </div>
        ${
          s.categories.length > CATEGORY_PREVIEW_COUNT
            ? `<button type="button" class="btn btn-sm stats-more" id="cat-more" aria-expanded="false">Show all ${fmtNumber(s.categories.length)} categories</button>`
            : ""
        }`;

  return `
    <section class="stats-section stats-card reveal" aria-labelledby="stats-cat-title">
      <h3 id="stats-cat-title">Listings by category</h3>
      ${body}
      <p class="stats-note">An agent can belong to more than one category.</p>
    </section>`;
}

function renderNeeded(s) {
  if (!s.needed || s.needed.length === 0) return "";
  const cards = s.needed
    .map((c) => {
      const name = escapeHtml(c.name);
      const title = c.count > 0 ? `<a href="category.html?slug=${encodeURIComponent(c.name)}">${name}</a>` : name;
      const filled = Math.min(c.count, 3);
      const dots = [0, 1, 2].map((i) => `<i class="needed-dot${i < filled ? " is-on" : ""}"></i>`).join("");
      const label = `${c.count === 0 ? "None" : fmtNumber(c.count)} listed`;
      return `
        <li class="needed-card">
          <span class="needed-num">${fmtNumber(c.count)}</span>
          <span class="needed-name">${title}</span>
          <span class="needed-dots" role="img" aria-label="${escapeHtml(label)}">${dots}</span>
          <a class="needed-build" href="publish.html">Build this &rarr;</a>
        </li>`;
    })
    .join("");
  return `
    <section class="stats-section stats-card reveal" aria-labelledby="stats-needed-title">
      <h3 id="stats-needed-title">Where builders are needed</h3>
      <p class="stats-note needed-lead">Not much is listed here yet. Three dots means well covered.</p>
      <ul class="needed-grid">${cards}</ul>
      <p class="needed-ask"><a href="wanted.html">Request one that is not here &rarr;</a></p>
      <p class="stats-note">Counts come from the tags builders choose, so they are a rough guide.</p>
    </section>`;
}

function renderWeekly(s) {
  if (s.weeks.length === 0) {
    return `
      <section class="stats-section stats-card reveal" aria-labelledby="stats-week-title">
        <h3 id="stats-week-title">Agents added per week</h3>
        <p class="stats-empty">No listings yet.</p>
      </section>`;
  }

  const rows = s.weeks
    .map(
      (w) => `<tr><td>${escapeHtml(fmtWeekLong(w.start))}</td><td>${fmtNumber(w.added)}</td><td>${fmtNumber(w.total)}</td></tr>`
    )
    .join("");

  return `
    <section class="stats-section stats-card reveal" aria-labelledby="stats-week-title">
      <h3 id="stats-week-title">Agents added per week</h3>
      <p class="stats-chart-caption">Added each week (weeks start Monday, UTC)</p>
      <div class="stats-chart" id="chart-weekly"></div>
      <details class="stats-table-toggle">
        <summary>Show as table</summary>
        <div class="docs-table-wrap">
          <table class="docs-table stats-table">
            <thead><tr><th>Week of</th><th>Added</th><th>Total</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>
      <p class="stats-note">Counted by approval date. Includes listings added by the Agraris team after review.</p>
    </section>`;
}

function renderList(title, id, items, valueFor, note, emptyText) {
  const body =
    items.length === 0
      ? `<p class="stats-empty">${escapeHtml(emptyText)}</p>`
      : `<ol class="stats-list">
          ${items
            .map(
              (a) => `
            <li>
              <a href="agent.html?id=${encodeURIComponent(a.id)}">${escapeHtml(a.name)}</a>
              <span class="stats-list-value">${valueFor(a)}</span>
            </li>`
            )
            .join("")}
        </ol>`;

  return `
    <section class="stats-section stats-card reveal" aria-labelledby="${id}">
      <h3 id="${id}">${escapeHtml(title)}</h3>
      ${body}
      ${note ? `<p class="stats-note">${escapeHtml(note)}</p>` : ""}
    </section>`;
}

function renderFooterNote(loadedAt, loadedWithTools) {
  const asOf = loadedAt.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return `
    <section class="stats-section stats-footnote reveal">
      <p>Agraris is a directory. These numbers describe the registry, not on-chain volume or traction.</p>
      <p class="stats-note">${
        "All numbers are computed from approved listings only, agents and tools together."
      }</p>
      <p class="stats-asof">Data as of <time datetime="${loadedAt.toISOString()}">${escapeHtml(asOf)}</time></p>
      <div class="stats-copy-row">
        <button type="button" class="btn btn-sm" id="copy-summary-btn">Copy weekly summary</button>
        <button type="button" class="btn btn-sm" id="copy-stats-link-btn">Copy link</button>
        <span class="stats-copy-status" id="copy-summary-status" role="status" aria-live="polite"></span>
      </div>
      <div class="stats-copy-fallback" id="copy-summary-fallback" hidden>
        <label for="copy-summary-text">Copying isn't available here. Select the text and copy it:</label>
        <textarea id="copy-summary-text" rows="3" readonly></textarea>
      </div>
    </section>`;
}

// ---------- SVG charts ----------

function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

// Horizontal bar with a square baseline and a rounded data end.
function hBarPath(w, h, r) {
  if (w <= 0) return "";
  const rr = Math.min(r, w / 2, h / 2);
  return `M0,0 H${w - rr} Q${w},0 ${w},${rr} V${h - rr} Q${w},${h} ${w - rr},${h} H0 Z`;
}

// Vertical column with a square baseline and a rounded top.
function vBarPath(x, yTop, w, h, r) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h / 2);
  const yb = yTop + h;
  return `M${x},${yb} V${yTop + rr} Q${x},${yTop} ${x + rr},${yTop} H${x + w - rr} Q${x + w},${yTop} ${x + w},${yTop + rr} V${yb} Z`;
}

function drawCategoryBars(root) {
  const rows = [...root.querySelectorAll(".cat-item:not([hidden]) .cat-row")];
  if (rows.length === 0) return;
  const max = Math.max(...[...root.querySelectorAll(".cat-row")].map((r) => Number(r.dataset.count)));
  const H = 14;

  rows.forEach((row) => {
    const svg = row.querySelector(".cat-bar");
    const W = Math.floor(svg.getBoundingClientRect().width);
    svg.setAttribute("viewBox", `0 0 ${Math.max(W, 1)} ${H}`);
    svg.setAttribute("height", H);
    svg.replaceChildren();
    if (W <= 0) return;
    const w = Math.max(2, Math.round((Number(row.dataset.count) / max) * W));
    svg.appendChild(svgEl("rect", { class: "bar-track", x: 0, y: 0, width: W, height: H, rx: 3 }));
    svg.appendChild(svgEl("path", { class: "bar-fill", d: hBarPath(w, H, 4) }));
    // Thin end line: same green as the bar in light mode (invisible),
    // #8cc29a in dark mode so the bar's end keeps contrast there.
    if (w > 8) svg.appendChild(svgEl("rect", { class: "bar-cap", x: w - 2, y: 4, width: 2, height: H - 8 }));
  });
}

// Shared tooltip for the weekly charts (text via textContent only).
let tooltipEl = null;
function showTooltip(container, text, x, y) {
  if (!tooltipEl) {
    tooltipEl = document.createElement("div");
    tooltipEl.className = "stats-tooltip";
    tooltipEl.setAttribute("role", "status");
  }
  if (tooltipEl.parentNode !== container) container.appendChild(tooltipEl);
  tooltipEl.textContent = text;
  tooltipEl.hidden = false;
  const cw = container.clientWidth;
  const tw = tooltipEl.offsetWidth;
  tooltipEl.style.left = `${Math.max(0, Math.min(cw - tw, x - tw / 2))}px`;
  tooltipEl.style.top = `${Math.max(0, y - tooltipEl.offsetHeight - 8)}px`;
}
function hideTooltip() {
  if (tooltipEl) tooltipEl.hidden = true;
}

function weekLabel(w) {
  return `Week of ${fmtWeekLong(w.start)}: ${fmtNumber(w.added)} added, ${fmtNumber(w.total)} total`;
}

// Column chart of listings added per week, full history. (The running
// total is drawn by drawGrowthChart.)
function drawWeekChart(container, weeks) {
  const W = Math.floor(container.clientWidth);
  if (W <= 0) return;
  const H = 150;
  const padL = 30;
  const padR = 34;
  const padT = 18;
  const axisH = 22;
  const plotW = Math.max(10, W - padL - padR);
  const plotH = H - padT - axisH;
  const n = weeks.length;
  const band = plotW / n;
  const values = weeks.map((w) => w.added);
  const yMax = niceMax(Math.max(...values, 1));
  const y = (v) => padT + plotH - (v / yMax) * plotH;
  const xCenter = (i) => padL + band * i + band / 2;

  const summary = `Column chart of listings added per week, ${n} week${n === 1 ? "" : "s"}, from the week of ${fmtWeekLong(weeks[0].start)}. Peak: ${fmtNumber(Math.max(...values))} in one week.`;

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    width: W,
    height: H,
    role: "img",
    "aria-label": summary,
  });

  // Gridlines + y ticks (0, half, max): hairline, solid, recessive.
  [0, yMax / 2, yMax].forEach((t) => {
    if (t !== 0 && !Number.isInteger(t)) return;
    svg.appendChild(svgEl("line", { class: "chart-grid", x1: padL, x2: padL + plotW, y1: y(t), y2: y(t) }));
    svg.appendChild(svgEl("text", { class: "chart-tick", x: padL - 6, y: y(t) + 4, "text-anchor": "end" }, fmtNumber(t)));
  });

  // X labels: first and last week only (the table has every week).
  const xLabels = n === 1 ? [0] : [0, n - 1];
  xLabels.forEach((i) => {
    const anchor = n === 1 ? "middle" : i === 0 ? "start" : "end";
    const x = n === 1 ? xCenter(0) : i === 0 ? padL : padL + plotW;
    svg.appendChild(svgEl("text", { class: "chart-tick", x, y: H - 6, "text-anchor": anchor }, fmtWeek(weeks[i].start)));
  });

  const barW = Math.max(2, Math.min(24, band - 2));
  weeks.forEach((w, i) => {
    if (w.added === 0) return;
    const top = y(w.added);
    svg.appendChild(svgEl("path", { class: "bar-fill", d: vBarPath(xCenter(i) - barW / 2, top, barW, padT + plotH - top, 4) }));
    if (barW > 6) {
      svg.appendChild(svgEl("rect", { class: "bar-cap", x: xCenter(i) - barW / 2 + 3, y: top, width: barW - 6, height: 2 }));
    }
  });
  // Direct labels, selectively: the peak week and the latest week.
  const peak = values.indexOf(Math.max(...values));
  [...new Set([peak, n - 1])].forEach((i) => {
    if (values[i] === 0 && i !== n - 1) return;
    svg.appendChild(svgEl("text", { class: "chart-value", x: xCenter(i), y: y(values[i]) - 5, "text-anchor": "middle" }, fmtNumber(values[i])));
  });

  // Hit targets: one full-height column per week, focusable, so hover
  // and keyboard focus show the same tooltip. Values stay in the table.
  weeks.forEach((w, i) => {
    const hit = svgEl("rect", {
      class: "chart-hit",
      x: padL + band * i,
      y: padT,
      width: Math.max(band, 1),
      height: plotH,
      tabindex: n <= 60 ? 0 : -1,
      "aria-label": weekLabel(w),
    });
    const show = () => {
      svg.querySelectorAll(".chart-hit.is-active").forEach((el) => el.classList.remove("is-active"));
      hit.classList.add("is-active");
      showTooltip(container, weekLabel(w), xCenter(i), y(w.added));
    };
    hit.addEventListener("pointerenter", show);
    hit.addEventListener("focus", show);
    hit.addEventListener("pointerleave", () => { hit.classList.remove("is-active"); hideTooltip(); });
    hit.addEventListener("blur", () => { hit.classList.remove("is-active"); hideTooltip(); });
    svg.appendChild(hit);
  });

  container.replaceChildren(svg);
}

// Cumulative total per week for the last GROWTH_WEEKS weeks: y axis
// with ticks, x axis with a tick per week and as many week labels as
// fit the measured width (always the last one). Only drawn for 3+
// weeks; renderGrowth() shows text below that. Screen readers get the
// sr-only table next to it, so the SVG itself is aria-hidden.
function drawGrowthChart(container, weeks) {
  const W = Math.floor(container.clientWidth);
  const n = weeks.length;
  if (W <= 0 || n < 3) return;

  const H = 190;
  const values = weeks.map((w) => w.total);
  const yMax = niceMax(Math.max(...values, 1));
  const padL = 12 + 7 * fmtNumber(yMax).length;
  const padR = 18 + 7 * fmtNumber(values[n - 1]).length;
  const padT = 14;
  const axisH = 26;
  const plotW = Math.max(10, W - padL - padR);
  const plotH = H - padT - axisH;
  const base = padT + plotH;
  const y = (v) => padT + plotH - (v / yMax) * plotH;
  const x = (i) => padL + (plotW * i) / (n - 1);

  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, focusable: "false" });

  // Gridlines + y ticks at 0, half and max (whole numbers only).
  [0, yMax / 2, yMax].forEach((t) => {
    if (!Number.isInteger(t)) return;
    if (t !== 0) svg.appendChild(svgEl("line", { class: "chart-grid", x1: padL, x2: padL + plotW, y1: y(t), y2: y(t) }));
    svg.appendChild(svgEl("text", { class: "chart-tick chart-tick--axis", x: padL - 7, y: y(t) + 4, "text-anchor": "end" }, fmtNumber(t)));
  });

  // Axes.
  svg.appendChild(svgEl("line", { class: "chart-axis", x1: padL, x2: padL, y1: padT, y2: base }));
  svg.appendChild(svgEl("line", { class: "chart-axis", x1: padL, x2: padL + plotW, y1: base, y2: base }));

  // Week ticks; labels every `step` weeks counted back from the latest,
  // so the newest week is always labeled and labels never collide.
  const labelW = 46;
  const step = Math.max(1, Math.ceil((labelW * n) / plotW));
  weeks.forEach((w, i) => {
    svg.appendChild(svgEl("line", { class: "chart-axis", x1: x(i), x2: x(i), y1: base, y2: base + 4 }));
    if ((n - 1 - i) % step !== 0) return;
    const anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
    const lx = i === 0 ? x(i) - 4 : i === n - 1 ? x(i) + 4 : x(i);
    svg.appendChild(svgEl("text", { class: "chart-tick chart-tick--axis", x: lx, y: H - 6, "text-anchor": anchor }, fmtWeek(w.start)));
  });

  const pts = values.map((v, i) => [x(i), y(v)]);
  const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
  svg.appendChild(svgEl("path", { class: "chart-area", d: `${line} L${pts[n - 1][0].toFixed(1)},${base} L${pts[0][0].toFixed(1)},${base} Z` }));
  svg.appendChild(svgEl("path", { class: "chart-line", d: line }));
  pts.forEach(([px, py], i) => {
    svg.appendChild(svgEl("circle", { class: "chart-dot", cx: px, cy: py, r: i === n - 1 ? 4 : 2.5 }));
  });
  const [ex, ey] = pts[n - 1];
  svg.appendChild(svgEl("text", { class: "chart-value", x: ex + 8, y: ey + 4, "text-anchor": "start" }, fmtNumber(values[n - 1])));

  // Hover only (keyboard and screen-reader users have the table).
  weeks.forEach((w, i) => {
    const left = i === 0 ? padL : (x(i - 1) + x(i)) / 2;
    const right = i === n - 1 ? padL + plotW : (x(i) + x(i + 1)) / 2;
    const hit = svgEl("rect", { class: "chart-hit", x: left, y: padT, width: Math.max(right - left, 1), height: plotH });
    hit.addEventListener("pointerenter", () => {
      hit.classList.add("is-active");
      showTooltip(container, weekLabel(w), x(i), y(w.total));
    });
    hit.addEventListener("pointerleave", () => {
      hit.classList.remove("is-active");
      hideTooltip();
    });
    svg.appendChild(hit);
  });

  container.replaceChildren(svg);
}

function drawCharts(root, stats) {
  hideTooltip();
  drawCategoryBars(root);
  const weekly = root.querySelector("#chart-weekly");
  const growth = root.querySelector("#chart-growth");
  if (weekly && stats.weeks.length) drawWeekChart(weekly, stats.weeks);
  if (growth) drawGrowthChart(growth, stats.growth);
}

// ---------- weekly summary (plain text) ----------

// Category names come from builders: flatten whitespace/control
// characters so a tag can't break the one-line summary.
function plainTag(name) {
  return String(name).replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, 40);
}

function buildWeeklySummary(s) {
  const plural = (n, word) => `${fmtNumber(n)} ${word}${n === 1 ? "" : "s"}`;
  const parts = [];
  if (s.lastWeek === null) {
    parts.push(`Agraris: ${plural(s.total, "listing")}.`);
  } else {
    parts.push(`Agraris this week: +${plural(s.lastWeek, "listing")} (${fmtNumber(s.total)} total).`);
  }
  // Agents and tools are split only when there are tools.
  if (s.tools > 0) parts.push(`${plural(s.agents, "agent")} and ${plural(s.tools, "tool")}.`);
  const top = [...new Set(s.categories.map((c) => plainTag(c.name)).filter(Boolean))].slice(0, 3);
  if (top.length) parts.push(`Top categories: ${top.join(", ")}.`);
  parts.push(`${plural(s.withAddress, "listing")} list an on-chain address.`);
  parts.push("agraris.xyz/stats");
  return parts.join(" ");
}

// Clipboard API first; the hidden-textarea + execCommand fallback covers
// older browsers and non-secure contexts. Resolves true when copied.
async function copyText(text) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      // fall through to the legacy path
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (e) {
    ok = false;
  }
  ta.remove();
  return ok;
}

function initCopySummary(root, stats) {
  const btn = root.querySelector("#copy-summary-btn");
  const status = root.querySelector("#copy-summary-status");
  const fallback = root.querySelector("#copy-summary-fallback");
  const fallbackText = root.querySelector("#copy-summary-text");
  if (!btn) return;
  let timer = null;
  btn.addEventListener("click", async () => {
    const text = buildWeeklySummary(stats);
    const ok = await copyText(text);
    clearTimeout(timer);
    if (ok) {
      fallback.hidden = true;
      status.textContent = "Copied";
      timer = setTimeout(() => {
        status.textContent = "";
      }, 2500);
    } else {
      // Nothing worked: show the text so it can be copied by hand.
      status.textContent = "";
      fallbackText.value = text;
      fallback.hidden = false;
      fallbackText.focus();
      fallbackText.select();
    }
  });
}

// Same copy-to-clipboard pattern as the agent page's "Copy link".
function initCopyStatsLink(root) {
  const btn = root.querySelector("#copy-stats-link-btn");
  if (!btn) return;
  const defaultLabel = btn.textContent;
  btn.addEventListener("click", () => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard
      .writeText(window.location.href)
      .then(() => {
        btn.textContent = "Copied!";
        setTimeout(() => {
          btn.textContent = defaultLabel;
        }, 2000);
      })
      .catch(() => {
        // clipboard write failed (permissions, insecure context, etc.) —
        // fail silently, no error shown to the user
      });
  });
}

// ---------- main ----------

(async function () {
  const root = document.getElementById("stats-root");

  // Agents and tools come back in one query. Every figure counts both
  // (listings); the split is only kept for the "Agents · tools" tile. A
  // row without a kind counts as an agent, like isTool() in app.js.
  let agents;
  let rows;
  let toolCount;
  try {
    const { data, error } = await supabaseClient
      .from("agents")
      .select(STATS_COLUMNS)
      .eq("approved", true);
    if (error) throw error;
    rows = data || [];
    agents = rows.filter((row) => row.kind !== "tool");
    toolCount = rows.length - agents.length;
  } catch (err) {
    root.innerHTML = `
      <div class="stats-error" role="alert">
        <strong>Could not load stats. Try again later.</strong>
      </div>`;
    return;
  }

  const loadedAt = new Date();
  const stats = computeStats(rows, loadedAt);
  stats.tools = toolCount;
  stats.agents = agents.length;

  root.innerHTML = [
    renderTiles(stats),
    renderGrowth(stats),
    renderSummary(stats),
    renderCategories(stats),
    renderNeeded(stats),
    renderList(
      "Recently added",
      "stats-new-title",
      stats.recent,
      (a) => `Approved ${escapeHtml(fmtDate(a.approved_at))}`,
      "Newest approvals first.",
      "No listings yet."
    ),
    renderWeekly(stats),
    renderList(
      "Most starred",
      "stats-star-title",
      stats.mostStarred,
      (a) => `${formatGithubStars(a.github_stars)} stars`,
      "Stars come from public GitHub repositories and are not a measure of usage.",
      "No GitHub data yet."
    ),
    renderFooterNote(loadedAt, stats.tools > 0),
  ].join("");

  drawCharts(root, stats);
  observeReveal(root);
  initCopyStatsLink(root);
  initCopySummary(root, stats);

  const moreBtn = root.querySelector("#cat-more");
  moreBtn?.addEventListener("click", () => {
    root.querySelectorAll(".cat-item[hidden]").forEach((r) => (r.hidden = false));
    moreBtn.remove();
    drawCategoryBars(root);
  });

  let resizeTimer = null;
  let lastWidth = root.clientWidth;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (root.clientWidth === lastWidth) return;
      lastWidth = root.clientWidth;
      drawCharts(root, stats);
    }, 120);
  });
})();
