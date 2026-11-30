// Tes browser untuk "Recently updated": timeline "What's new" di home
// (menggabungkan listing baru + hasil edit builder) dan urutan di
// search.html.
//
// Tidak ikut `node --test` (butuh Playwright + Chromium). Jalankan dari
// root repo:
//   NODE_PATH="$(npm root -g)" node tests/browser/recently-updated.e2e.js
//
// Supabase diganti tiruan (skrip supabase-js dari CDN dicegat). RPC
// get_recently_updated mengembalikan baris yang ditentukan tiap skenario;
// aturan 30 hari / approved / satu baris per listing diuji di sisi SQL
// (tests/sql/run-recently-updated.sh).

const http = require("http");
const fs = require("fs");
const path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..", "..");
const FORBIDDEN = /\b(trending|hot|best|verified|undefined|null|NaN)\b/i;
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LISTINGS = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
  id: id(n), name: `Listing ${n}`, kind: n % 3 === 0 ? "tool" : "agent",
  description: "d", version: "1", repo_url: "https://github.com/x/y", category: ["t"],
  demo_url: null, created_at: hoursAgo(n * 24), verified: false, github_stars: null,
  github_updated_at: null, contract_address: null, live_status: null, live_checked_at: null,
}));

function mockSupabase(rpc) {
  return `(function () {
  const ROWS = ${JSON.stringify(LISTINGS)};
  const RPC = ${JSON.stringify(rpc)};
  function builder() {
    const f = []; let head = false, limit = null;
    const q = {
      select(c, o) { head = !!(o && o.head); return q; },
      eq(k, v) { f.push((r) => r[k] === v); return q; },
      neq() { return q; }, in() { return q; }, overlaps() { return q; }, contains() { return q; },
      ilike() { return q; }, or() { return q; }, order() { return q; }, not() { return q; },
      limit(n) { limit = n; return q; }, single() { return q; }, maybeSingle() { return q; },
      then(res, rej) {
        let d = ROWS.filter((r) => f.every((fn) => fn(r)));
        const count = d.length;
        if (limit) d = d.slice(0, limit);
        return Promise.resolve({ data: head ? null : d, count, error: null }).then(res, rej);
      },
    };
    return q;
  }
  window.__rpcCalls = [];
  window.supabase = { createClient() { return {
    from() { return builder(); },
    rpc(name, args) {
      window.__rpcCalls.push([name, args]);
      if (name !== "get_recently_updated") return Promise.resolve({ data: [], error: null });
      if (RPC.mode === "error") return Promise.resolve({ data: null, error: { message: "function not found", code: "PGRST202" } });
      if (RPC.mode === "throw") return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve({ data: RPC.rows, error: null });
    },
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

  async function open(file, rpc, width = 1100) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const problems = [];
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      // Requests to outside hosts are aborted on purpose; only console
      // output from our own code matters here.
      if (m.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(m.text())) {
        problems.push(`console: ${m.text()}`);
      }
    });
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(base)) return route.continue();
      if (url.includes("@supabase/supabase-js")) {
        return route.fulfill({ status: 200, contentType: "text/javascript", body: mockSupabase(rpc) });
      }
      return route.abort();
    });
    await page.goto(base + file);
    await page.waitForTimeout(700);
    return { page, problems };
  }

  // Homepage "What's new" timeline (home.js loadWhatsNew): newly published
  // listings and builder edits in one newest-first list. The edit rows come
  // from get_recently_updated; a listing that was edited after it was
  // published shows once, as "Updated".
  async function timeline(rpc, width) {
    const { page, problems } = await open("index.html", rpc, width);
    await page.waitForSelector("#wn-list .wn-item");
    const items = await page.$$eval("#wn-list .wn-item", (els) =>
      els.map((el) => ({
        name: el.querySelector(".wn-name").textContent,
        kind: (el.querySelector(".kind-badge") || {}).textContent || "",
        isNew: Boolean(el.querySelector(".wn-new")),
        updated: (el.querySelector(".wn-updated") || {}).textContent || "",
        time: el.querySelector(".wn-time").textContent,
        href: el.getAttribute("href"),
      }))
    );
    const days = await page.$$eval("#wn-list .wn-day", (els) => els.map((e) => e.textContent));
    const text = await page.$eval("#whats-new", (e) => e.textContent);
    const calls = await page.evaluate(() => window.__rpcCalls);
    return { page, problems, items, days, text, calls };
  }
  const itemNames = (r) => r.items.map((i) => i.name);

  // no edits: the newest listings, all NEW, grouped by age
  let r = await timeline({ rows: [] });
  assert.deepEqual(itemNames(r), ["Listing 1", "Listing 2", "Listing 3", "Listing 4", "Listing 5", "Listing 6", "Listing 7"]);
  assert.ok(r.items.every((i) => i.isNew && i.updated === ""), "all NEW, none updated");
  assert.deepEqual(r.items.map((i) => i.kind), ["", "", "Tool", "", "", "Tool", ""]);
  assert.deepEqual(r.days, ["This week", "Earlier"]);
  assert.equal(r.items[0].href, `agent.html?id=${id(1)}`);
  assert.deepEqual(r.calls.find((c) => c[0] === "get_recently_updated")[1], { p_limit: 8 });
  assert.deepEqual(r.problems, []);
  await r.page.close();

  // one edit after publishing: shown once, as Updated, on top
  r = await timeline({ rows: [{ id: id(3), name: "Listing 3", kind: "tool", last_edited_at: hoursAgo(3) }] });
  assert.deepEqual(itemNames(r), ["Listing 3", "Listing 1", "Listing 2", "Listing 4", "Listing 5", "Listing 6", "Listing 7"]);
  assert.equal(r.items[0].updated, "↻ Updated 3h ago");
  assert.equal(r.items[0].isNew, false);
  assert.equal(r.items[0].time, "3h ago");
  assert.equal(r.items[0].href, `agent.html?id=${id(3)}`);
  assert.deepEqual(r.days, ["Today", "This week", "Earlier"]);
  assert.deepEqual(r.problems, []);
  await r.page.close();

  // an edit older than the listing itself changes nothing
  r = await timeline({ rows: [{ id: id(1), name: "Listing 1", kind: "agent", last_edited_at: hoursAgo(200) }] });
  assert.equal(r.items[0].name, "Listing 1");
  assert.equal(r.items[0].isNew, true);
  assert.equal(r.items.filter((i) => i.name === "Listing 1").length, 1);
  await r.page.close();

  // at most 8 events, in time order, neutral words only, no rank numbers
  const many = [
    { id: id(99), name: "Edited Only", kind: "agent", last_edited_at: hoursAgo(1) },
    { id: id(98), name: "Edited Too", kind: "tool", last_edited_at: hoursAgo(2) },
    { id: id(5), name: "Listing 5", kind: "agent", last_edited_at: hoursAgo(30) },
  ];
  r = await timeline({ rows: many });
  assert.equal(r.items.length, 8, "WN_LIMIT items");
  // Listing 1 was published 24h ago: newer than the 30h-old edit of Listing 5
  assert.deepEqual(itemNames(r).slice(0, 4), ["Edited Only", "Edited Too", "Listing 1", "Listing 5"]);
  assert.deepEqual(r.items.slice(0, 4).map((i) => i.kind), ["", "Tool", "", ""]);
  assert.equal(r.items[3].updated, "↻ Updated 1d ago");
  assert.doesNotMatch(r.text, FORBIDDEN);
  assert.doesNotMatch(r.text, /#\d/, "no rank numbers");
  assert.deepEqual(r.problems, []);
  await r.page.close();

  // bad rows are dropped instead of printing "undefined"
  r = await timeline({ rows: [{ id: id(1), name: "Listing 1", kind: "agent", last_edited_at: "nope" }, { id: null, name: "x", last_edited_at: hoursAgo(1) }] });
  assert.ok(r.items.every((i) => i.isNew), "bad rows ignored");
  assert.equal(r.items.length, 7);
  assert.doesNotMatch(r.text, FORBIDDEN);
  assert.deepEqual(r.problems, []);
  await r.page.close();

  // RPC returns an error (e.g. migration not run) / network failure: the
  // timeline still shows published listings, quietly
  for (const mode of ["error", "throw"]) {
    r = await timeline({ mode });
    assert.equal(r.items.length, 7, `published listings still shown on ${mode}`);
    assert.ok(r.items.every((i) => i.isNew));
    assert.deepEqual(r.problems, [], `no console errors on ${mode}`);
    assert.doesNotMatch(await r.page.textContent("body"), /\bundefined\b/);
    await r.page.close();
  }

  // phone widths: no horizontal scroll, rows inside the viewport
  for (const width of [320, 375]) {
    r = await timeline({ rows: [{ id: id(1), name: "A rather long listing name that has to wrap on a phone", kind: "tool", last_edited_at: hoursAgo(2) }, ...many] }, width);
    const layout = await r.page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
      rights: [...document.querySelectorAll("#wn-list .wn-item, #wn-list .wn-item *")].map((e) => e.getBoundingClientRect().right),
    }));
    assert.ok(layout.sw <= layout.iw, `horizontal scroll at ${width}px`);
    assert.ok(layout.rights.every((x) => x <= width), `element outside viewport at ${width}px`);
    if (process.env.SHOT_DIR) {
      await r.page.locator("#whats-new").scrollIntoViewIfNeeded();
      await r.page.waitForTimeout(400);
      await r.page.screenshot({ path: path.join(process.env.SHOT_DIR, `whats-new-${width}.png`) });
    }
    await r.page.close();
  }

  // search.html: "Recently updated" sort
  const searchRpc = { rows: [
    { id: id(5), name: "Listing 5", kind: "agent", last_edited_at: hoursAgo(1) },
    { id: id(2), name: "Listing 2", kind: "agent", last_edited_at: hoursAgo(10) },
  ] };
  let { page, problems } = await open("search.html", searchRpc);
  await page.waitForSelector(".agent-row");
  let calls = await page.evaluate(() => window.__rpcCalls);
  assert.equal(calls.length, 0, "no RPC until the sort is picked");
  await page.selectOption("#sort-input", "updated");
  await page.waitForTimeout(300);
  let names = await page.$$eval(".agent-row .agent-name", (els) => els.map((e) => e.textContent));
  // edited first (latest edit on top), then the rest newest first
  assert.deepEqual(names, ["Listing 5", "Listing 2", "Listing 1", "Listing 3", "Listing 4", "Listing 6", "Listing 7"]);
  calls = await page.evaluate(() => window.__rpcCalls);
  assert.deepEqual(calls, [["get_recently_updated", { p_limit: 20 }]]);
  // switching away and back does not call again
  await page.selectOption("#sort-input", "newest");
  await page.selectOption("#sort-input", "updated");
  assert.equal((await page.evaluate(() => window.__rpcCalls)).length, 1);
  assert.deepEqual(problems, []);
  await page.close();

  // search sort when the RPC fails → plain newest order, no errors
  ({ page, problems } = await open("search.html", { mode: "error" }));
  await page.waitForSelector(".agent-row");
  await page.selectOption("#sort-input", "updated");
  await page.waitForTimeout(300);
  names = await page.$$eval(".agent-row .agent-name", (els) => els.map((e) => e.textContent));
  assert.deepEqual(names, LISTINGS.map((l) => l.name));
  assert.deepEqual(problems, []);
  await page.close();

  await browser.close();
  server.close();
  console.log("recently updated browser tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
