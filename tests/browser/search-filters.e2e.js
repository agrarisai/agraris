// Tes browser untuk filter di search.html: empat filter ditampilkan sebagai
// tombol pilihan (kotak centang asli di baliknya) dan filter baru
// "Active this week".
//
// Tidak ikut `node --test` (butuh Playwright + Chromium). Jalankan dari
// root repo:
//   NODE_PATH="$(npm root -g)" node tests/browser/search-filters.e2e.js
//
// Supabase diganti tiruan. Aturan "Active this week" sama dengan label di
// kartu: github_activity.c7 > 0.

const http = require("http");
const fs = require("fs");
const path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..", "..");
const FORBIDDEN = /\b(trending|hot|best|top|verified by|undefined|NaN|null)\b/i;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();

function listing(n, extra = {}) {
  return {
    id: id(n), name: `Listing ${n}`, kind: "agent", description: "d", version: "1", repo_url: "https://github.com/x/y",
    category: ["data"], demo_url: null, created_at: hoursAgo(n * 24), verified: false, github_stars: null,
    github_updated_at: null, contract_address: null, live_status: null, live_checked_at: null, ...extra,
  };
}

// 1 active agent (data), 2 active tool (security), 3 quiet agent (data),
// 4 active agent with an owner signature, 5 quiet tool (security)
// (the label on a card needs github_stars, filled by the same daily job
// as github_activity)
const AGENTS = [
  listing(1, { github_stars: 3, github_updated_at: hoursAgo(3) }),
  listing(2, { kind: "tool", category: ["security"], github_stars: 1, github_updated_at: hoursAgo(20) }),
  listing(3, { github_stars: 0, github_updated_at: hoursAgo(900) }),
  listing(4, { category: ["data", "payments"], github_stars: 7, github_updated_at: hoursAgo(30) }),
  listing(5, { kind: "tool", category: ["security"] }),
];
const ACTIVITY = {
  [id(1)]: { c7: 12, d: [0, 1, 2, 3, 2, 2, 2], last: hoursAgo(3), p7: 4 },
  [id(2)]: { c7: 1, d: [0, 0, 0, 0, 0, 0, 1], last: hoursAgo(20), p7: 0 },
  [id(3)]: { c7: 0, d: [0, 0, 0, 0, 0, 0, 0], last: hoursAgo(900), p7: 0 },
  [id(4)]: { c7: 5, d: [1, 1, 1, 1, 1, 0, 0], last: hoursAgo(30), p7: 5 },
  // id(5) has no activity data at all
};
const PROOFS = [{ agent_id: id(4), signer: "0x2b5ad5c4795c026514f8317c7a215e218dccd6cf", signed_at: "2026-11-20T08:00:00Z" }];

function mockSupabase() {
  return `(function () {
  const TABLES = {
    agents: ${JSON.stringify(AGENTS)},
    owner_proofs: ${JSON.stringify(PROOFS)},
  };
  const ACTIVITY = ${JSON.stringify(ACTIVITY)};
  window.__rpcCalls = [];
  function builder(table) {
    const f = []; let cols = null, head = false, limit = null;
    const q = {
      select(c, o) { cols = c; head = !!(o && o.head); return q; },
      eq(k, v) { f.push((r) => r[k] === v); return q; },
      neq() { return q; }, in() { return q; }, overlaps() { return q; }, contains() { return q; },
      ilike() { return q; }, or() { return q; }, order() { return q; }, not() { return q; },
      limit(n) { limit = n; return q; }, single() { return q; }, maybeSingle() { return q; },
      then(res, rej) {
        let d = (TABLES[table] || []).filter((r) => f.every((fn) => fn(r)));
        if (table === "agents" && cols === "id, github_activity") d = d.map((r) => ({ id: r.id, github_activity: ACTIVITY[r.id] || null }));
        const count = d.length;
        if (limit) d = d.slice(0, limit);
        return Promise.resolve({ data: head ? null : d, count, error: null }).then(res, rej);
      },
    };
    return q;
  }
  window.supabase = { createClient() { return {
    from(t) { return builder(t); },
    rpc(name, args) { window.__rpcCalls.push([name, args]); return Promise.resolve({ data: [], error: null }); },
  }; } };
})();`;
}

function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

  async function open(width = 430) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const problems = [];
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(m.text())) problems.push(`console: ${m.text()}`);
    });
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(base)) return route.continue();
      if (url.includes("@supabase/supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: mockSupabase() });
      return route.abort();
    });
    await page.goto(base + "search.html");
    await page.waitForSelector(".agent-row");
    return { page, problems };
  }
  const shown = (page) => page.$$eval(".agent-row .agent-name", (els) => els.map((e) => e.textContent));
  const count = (page) => page.$eval("#agent-count", (e) => e.textContent);

  let { page, problems } = await open();

  // four chips, in this order, each a real checkbox with the old ids
  assert.deepEqual(
    await page.$$eval("#verified-filter-input, #live-filter-input, #owner-filter-input, #active-filter-input", (els) => els.map((e) => e.id)),
    ["verified-filter-input", "live-filter-input", "owner-filter-input", "active-filter-input"]
  );
  assert.deepEqual(await page.$$eval(".filter-chips .filter-chip", (els) => els.map((e) => e.textContent.trim())), ["Verified only", "Demo responding", "Owner signed", "Active this week"]);
  assert.equal(await page.$eval(".filter-chips", (e) => e.getAttribute("role")), "group");
  const titles = await page.$$eval(".filter-chip", (els) => els.map((e) => e.title));
  assert.match(titles[3], /commits in the last 7 days.*Not an endorsement/);
  assert.doesNotMatch(titles.join(" "), FORBIDDEN);
  assert.deepEqual(await shown(page), ["Listing 1", "Listing 2", "Listing 3", "Listing 4", "Listing 5"]);

  // Active this week: only listings with commits in the last 7 days (same
  // rule as the label on the cards); a listing without any data is not active
  await page.click(".filter-chip:has(#active-filter-input)");
  assert.equal(await page.isChecked("#active-filter-input"), true);
  assert.deepEqual(await shown(page), ["Listing 1", "Listing 2", "Listing 4"]);
  assert.equal(await count(page), "3 results");
  assert.equal(await page.$eval(".filter-chip:has(#active-filter-input)", (e) => getComputedStyle(e).backgroundColor !== getComputedStyle(document.querySelector(".filter-chip:has(#live-filter-input)")).backgroundColor), true, "checked chip looks pressed");
  const labels = await page.$$eval(".agent-row", (rows) => rows.map((r) => /Active this week/.test(r.textContent)));
  assert.deepEqual(labels, [true, true, true], "every result carries the Active this week label");

  // together with the other filters (AND), the kind tabs and category chips
  await page.check("#owner-filter-input");
  assert.deepEqual(await shown(page), ["Listing 4"]);
  await page.uncheck("#owner-filter-input");
  await page.click('.kind-tab[data-kind="tool"]');
  assert.deepEqual(await shown(page), ["Listing 2"]);
  await page.click('.kind-tab[data-kind=""]');
  await page.click('.category-chip[data-category="data"]');
  assert.deepEqual(await shown(page), ["Listing 1", "Listing 4"]);
  await page.click('.category-chip[data-category="data"]');

  // off again: everything is back
  await page.uncheck("#active-filter-input");
  assert.equal((await shown(page)).length, 5);

  // the two chip groups are told apart: captions, and a check mark on the
  // filters that are on
  const caption = (sel) => page.evaluate((q) => getComputedStyle(document.querySelector(q), "::before").content, sel);
  assert.equal(await caption(".filter-chips"), '"Show only"');
  assert.equal(await caption(".category-chips"), '"Categories"');
  assert.equal(await page.$eval(".filter-chip", (e) => getComputedStyle(e).borderRadius !== getComputedStyle(document.querySelector(".category-chip")).borderRadius), true, "filters and categories have different shapes");
  await page.check("#active-filter-input");
  assert.equal(await page.$eval(".filter-chip:has(#active-filter-input) span", (e) => getComputedStyle(e, "::before").content), '"\u2713\u00a0"');
  await page.uncheck("#active-filter-input");

  // keyboard: focus the real checkbox and press Space
  await page.focus("#active-filter-input");
  await page.keyboard.press("Space");
  assert.equal(await page.isChecked("#active-filter-input"), true, "Space toggles the filter");
  await page.keyboard.press("Space");
  assert.equal(await page.isChecked("#active-filter-input"), false);

  // the old filters still work through the same ids
  await page.check("#owner-filter-input");
  assert.deepEqual(await shown(page), ["Listing 4"]);
  await page.uncheck("#owner-filter-input");

  // nothing found while a filter is on: no search miss is logged (a filter
  // could be hiding a match); with no filter on, it is logged
  await page.check("#active-filter-input");
  await page.fill("#search-input", "zzzqqq");
  await page.waitForTimeout(2600);
  assert.equal((await page.evaluate(() => window.__rpcCalls)).filter((c) => c[0] === "log_search_miss").length, 0, "no miss logged with a filter on");
  await page.uncheck("#active-filter-input");
  await page.waitForTimeout(2600);
  assert.equal((await page.evaluate(() => window.__rpcCalls)).filter((c) => c[0] === "log_search_miss").length, 1, "miss logged without filters");
  assert.deepEqual(problems, []);
  await page.close();

  // phone widths: chips wrap, nothing sticks out, no horizontal scroll
  for (const width of [320, 375, 430]) {
    ({ page, problems } = await open(width));
    await page.check("#active-filter-input");
    const layout = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
      rights: [...document.querySelectorAll(".filter-chips, .filter-chip")].map((e) => e.getBoundingClientRect().right),
      heights: [...document.querySelectorAll(".filter-chip")].map((e) => e.getBoundingClientRect().height),
    }));
    assert.ok(layout.sw <= layout.iw, `horizontal scroll at ${width}px`);
    assert.ok(layout.rights.every((x) => x <= width), `chip outside the viewport at ${width}px`);
    assert.ok(layout.heights.every((h) => h >= 30), `chip too small to tap at ${width}px`);
    if (process.env.SHOT_DIR) {
      await (await page.$(".search-bar")).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(process.env.SHOT_DIR, `search-filters-${width}.png`) });
    }
    assert.deepEqual(problems, []);
    await page.close();
  }

  await browser.close();
  server.close();
  console.log("search-filters e2e: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
