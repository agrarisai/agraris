// Browser test for the Stats block "Where builders are needed".
//   NODE_PATH="$(npm root -g)" node tests/browser/stats-needed.e2e.js   (SHOT=<path>, W=<width>)
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
const mk = (i, cat, extra = {}) => ({ id: "i" + i, name: "Agent " + i, category: cat, contract_address: null, verified: false, github_stars: 0, github_updated_at: day(2), created_at: day(i), approved_at: day(i), kind: "tool", ...extra });
const ROWS = [
  mk(1, ["mcp-server", "Monitoring"]), mk(2, ["identity"]), mk(3, ["identity"]), mk(4, ["identity"]),
  mk(5, ["Wallets"]), mk(6, ["payments", "testing"]), mk(7, ["payments"]),
  mk(8, ["social", "<b>x</b>"]), mk(9, ["social"]), mk(10, ["social"]), mk(11, ["oracles"], { kind: "agent" }),
];
const mock = (rows) => `(function(){const R=${JSON.stringify(rows)};
function b(){const q={select(){return q},eq(){return q},neq(){return q},in(){return q},order(){return q},limit(){return q},
then(r,j){return Promise.resolve({data:R,count:R.length,error:null}).then(r,j)}};return q}
window.supabase={createClient(){return{from:b,rpc(){return Promise.resolve({data:[],error:null})}};}};})();`;
(async () => {
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    const t = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".json": "application/json" };
    res.writeHead(200, { "Content-Type": t[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  async function run(rows, width = 1100) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const problems = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith(base)) return route.continue();
      if (u.includes("@supabase/supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: mock(rows) });
      return route.abort();
    });
    await page.goto(base + "stats.html");
    await page.waitForSelector("#stats-root section", { timeout: 5000 });
    await page.waitForTimeout(500);
    return { page, problems };
  }
  let { page, problems } = await run(ROWS);
  const rows = await page.$$eval(".needed-card", (li) => li.map((x) => [x.querySelector(".needed-name").textContent, x.querySelector(".needed-num").textContent, x.querySelectorAll(".needed-dot.is-on").length]));
  // identity and social have 3 listings (> 2), so they are not shown.
  assert.deepEqual(rows, [
    ["compliance", "0", 0], ["notifications", "0", 0],
    ["monitoring", "1", 1], ["oracles", "1", 1], ["testing", "1", 1], ["wallets", "1", 1],
  ]);
  assert.equal(await page.$eval(".needed-card .needed-build", (a) => a.getAttribute("href")), "publish.html");
  assert.equal(await page.$eval(".needed-ask a", (a) => a.getAttribute("href")), "wanted.html");
  assert.equal(await page.$eval(".needed-card:nth-child(3) .needed-name a", (a) => a.getAttribute("href")), "category.html?slug=monitoring");
  assert.equal(await page.$(".needed-card:nth-child(1) .needed-name a"), null, "no link when nothing is listed");
  assert.deepEqual(problems, []);
  if (process.env.SHOT) { await page.setViewportSize({ width: +(process.env.W || 1100), height: 900 }); await page.addStyleTag({ content: ".reveal{opacity:1!important;transform:none!important}" }); await page.waitForTimeout(300); await (await page.$("section[aria-labelledby=stats-needed-title]")).screenshot({ path: process.env.SHOT }); }
  // no block when every needed category is well covered
  const full = [];
  ["wallets", "oracles", "compliance", "notifications", "testing", "social", "identity", "monitoring"].forEach((c, i) => { for (let k = 0; k < 3; k++) full.push(mk(i * 3 + k, [c])); });
  ({ page, problems } = await run(full));
  assert.equal(await page.$("#stats-needed-title"), null);
  assert.deepEqual(problems, []);
  await browser.close(); server.close();
  console.log("stats-needed: ok");
})().catch((e) => { console.error(e); process.exit(1); });
