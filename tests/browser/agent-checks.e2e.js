// Browser test: "Checks" panel on the listing page.
//   NODE_PATH="$(npm root -g)" node tests/browser/agent-checks.e2e.js   (SHOT=<path>, W=<width>)
// Supabase is replaced by a mock; other outside requests are blocked.
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
const AID = "00000000-0000-4000-8000-0000000000c1";
const agent = { id: AID, name: "x402Fi", kind: "tool", version: "0.1.0", repo_url: "https://github.com/RWA-ID/x402fi", demo_url: null, description: "A marketplace on Robinhood Chain.", category: ["payments"], created_at: "2026-12-22T04:11:00Z", verified: false, github_stars: 1, github_updated_at: new Date(Date.now() - 6 * 86400000).toISOString(), contract_address: null, live_status: null, live_checked_at: null, approved: true };
const mockFor = (checks, fail) => `(function(){const A=${JSON.stringify(agent)};const CK=${JSON.stringify(checks)};const FAIL=${fail};
function b(t){const o={_cols:"",select(c){o._cols=c;return o},eq(){return o},order(){return o},limit(){return o},in(){return o},neq(){return o},not(){return o},overlaps(){return o},ilike(){return o},or(){return o},gte(){return o},
 single(){o._1=1;return o},maybeSingle(){o._1=1;return o},
 then(r,j){let d,e=null;const c=o._cols.replace(/\\s/g,"");if(c==="repo_checks,github_activity"){if(FAIL){d=null;e={message:"column does not exist"}}else d={repo_checks:CK,github_activity:{c7:5}}}else if(c==="wanted_id")d={wanted_id:null};else if(c==="x_handle")d={x_handle:null};else d=o._1?A:[A];return Promise.resolve({data:d,error:e}).then(r,j)}};return o}
window.supabase={createClient(){return{from:b,rpc(){return Promise.resolve({data:[],error:null})}}}}})();`;
(async () => {
  const server = http.createServer((q, s) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); return s.end(); }
    const t = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png" };
    s.writeHead(200, { "Content-Type": t[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(s);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  async function open(checks, fail = false) {
    const page = await browser.newPage({ viewport: { width: +(process.env.W || 430), height: 1000 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith(base)) return r.continue();
      if (u.includes("supabase-js")) return r.fulfill({ status: 200, contentType: "text/javascript", body: mockFor(checks, fail) });
      return r.abort();
    });
    await page.goto(`${base}agent.html?id=${AID}`);
    await page.waitForSelector(".detail-card");
    await page.waitForTimeout(500);
    return { page, errors };
  }
  const hidden = (page) => page.$eval("#checks-card", (e) => e.hidden || getComputedStyle(e).display === "none");

  const good = { at: "2026-12-25T00:10:00Z", branch: "main", license: "Apache-2.0", readme: true, ci: "none" };
  let { page, errors } = await open(good);
  assert.equal(await hidden(page), false);
  const rows = await page.$$eval("#checks-card .checks-row", (els) => els.map((e) => [e.querySelector(".checks-label").textContent, e.querySelector(".checks-chip").textContent]));
  assert.deepEqual(rows, [["Repository", "Found"], ["License", "Found"], ["README", "Found"], ["Last push", "6 days ago"], ["Demo", "Not provided"], ["CI", "Not found"]]);
  const link = await page.$eval("#checks-card .checks-row a", (a) => ({ href: a.href, rel: a.rel, target: a.target }));
  assert.equal(link.href, "https://github.com/RWA-ID/x402fi");
  assert.match(link.rel, /noopener/); assert.equal(link.target, "_blank");
  assert.match(await page.$eval("#checks-card", (e) => e.textContent), /Not a score, and not an endorsement/);
  assert.equal(await page.$eval("#checks-card .checks-foot a", (a) => a.getAttribute("href")), "docs.html#checks");
  assert.doesNotMatch(await page.$eval("#checks-card", (e) => e.textContent), /verified/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll");
  assert.deepEqual(errors, []);
  if (process.env.SHOT) { await (await page.$("#checks-card")).scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOT }); }
  await page.close();

  // odd values: no markup is created from data
  ({ page, errors } = await open({ ...good, license: "<img src=x onerror=window.__pwn=1>", branch: "<b>x</b>" }));
  assert.equal(await page.$$eval("#checks-card img, #checks-card b", (e) => e.length), 0);
  assert.equal(await page.evaluate(() => window.__pwn === undefined), true);
  assert.match(await page.$eval("#checks-card .checks-row:nth-child(2)", (e) => e.textContent), /not recognised/);
  assert.deepEqual(errors, []);
  await page.close();

  // nothing stored, bad value, failing column: panel stays hidden
  for (const [label, checks, fail] of [["none", null, false], ["bad date", { at: "nope", license: "MIT" }, false], ["column missing", good, true]]) {
    ({ page, errors } = await open(checks, fail));
    assert.equal(await hidden(page), true, label);
    assert.equal(await page.$$eval("#checks-card .checks-row", (e) => e.length), 0, label);
    assert.deepEqual(errors, [], label);
    await page.close();
  }
  await browser.close();
  server.close();
  console.log("agent-checks e2e: ok");
})().catch((e) => { console.error(e); process.exit(1); });
