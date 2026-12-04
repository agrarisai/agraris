// Browser test: "Complete your listing" and "Your listing at a glance" on
// status.html (approved listings only; a checklist, not a score).
//   NODE_PATH="$(npm root -g)" node tests/browser/status-checklist.e2e.js
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
const ID = "a0000000-0000-4000-8000-000000000001";
const LISTING = {
  id: ID, name: "Check Me", kind: "tool",
  description: "A listing used by the checklist e2e test, with a real description.",
  repo_url: "https://github.com/someone/check-me", category: ["security", "research"],
  demo_url: "https://example.com", contract_address: null, erc8004_agent_id: null,
  github_stars: 7, github_updated_at: new Date(Date.now() - 3 * 864e5).toISOString(),
  live_status: "up", live_checked_at: new Date(Date.now() - 36e5).toISOString(),
};

const mock = (status, override = {}) => `(function(){
const L=${JSON.stringify({ ...LISTING, ...override })};
function q(){let cols="";const o={select(c){cols=c;return o},eq(){return o},order(){return o},limit(){return o},
 maybeSingle(){return Promise.resolve({data:/demo_url/.test(cols)?L:null,error:null})},
 insert(){return Promise.resolve({error:null})},
 then(r,j){return Promise.resolve({data:/github_activity/.test(cols)?[{id:L.id,github_activity:{c7:12,d:[1,2,3,0,2,2,2],last:new Date().toISOString(),p7:4}}]:[],error:null}).then(r,j)}};return o}
window.supabase={createClient(){return{from:q,rpc(name){
 if(name==="get_submission_status")return Promise.resolve({data:[{status:${JSON.stringify(status)},name:L.name,id:L.id,kind:"tool"}],error:null});
 if(name==="get_submission_editable")return Promise.resolve({data:[{description:L.description,demo_url:L.demo_url,contract_address:null,version:"1",category:L.category,name:L.name,status:${JSON.stringify(status)},kind:"tool",erc8004_agent_id:null}],error:null});
 if(name==="get_owner_proof_status")return Promise.resolve({data:[{contract_address:null,signer:null,signed_at:null,last_status:null,last_reason:null}],error:null});
 return Promise.resolve({data:[],error:null});}}}}})();`;

(async () => {
  const server = http.createServer((req, res) => {
    const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    const t = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".svg": "image/svg+xml" };
    res.writeHead(200, { "Content-Type": t[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();

  async function open(status, readme, override = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith(base)) return route.continue();
      if (u.includes("supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: mock(status, override) });
      if (u.startsWith("https://api.github.com/repos/someone/check-me/readme")) {
        if (readme === "fail") return route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" }, body: "rate limited" });
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "text/plain" }, body: readme });
      }
      return route.abort();
    });
    await page.goto(`${base}status.html#t=11111111-1111-4111-8111-111111111111`);
    return { page, context, errors };
  }

  // approved + README with the badge: 3 of 6 (description, demo, badge)
  let { page, context, errors } = await open("approved", "# x\n[![Listed on Agraris](https://agraris.xyz/badges/" + ID + ".svg)](https://agraris.xyz/)");
  await page.waitForSelector("#progress-root:not([hidden])");
  await page.waitForFunction(() => document.getElementById("progress-count").textContent === "3 of 6 done");
  const items = await page.$$eval("#progress-list .progress-item", (els) => els.map((e) => [e.className.split("--")[1], e.querySelector(".progress-label").textContent]));
  assert.deepEqual(items, [
    ["done", "Description and categories"], ["done", "Demo link"], ["todo", "Logo"],
    ["done", "README badge"], ["todo", "Owner proof"], ["todo", "ERC-8004 ID (optional)"],
  ]);
  assert.equal(await page.$eval("#progress-fill", (e) => e.style.width), "50%");
  assert.match(await page.textContent("#progress-root"), /A checklist, not a score/);
  await page.waitForSelector("#glance-root:not([hidden])");
  const tiles = await page.$$eval("#glance-grid .glance-tile", (els) => els.map((e) => e.textContent));
  assert.equal(tiles.length, 4);
  assert.match(tiles[0], /^7GitHub stars/);
  assert.match(tiles[1], /^12commits, 7 days/);
  assert.match(tiles[2], /^Updemo link check/);
  assert.match(tiles[3], /^3 days agorepo updated/);
  assert.doesNotMatch((await page.textContent("#progress-root")) + (await page.textContent("#glance-root")), /Verified|endorsed by|top ranked/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll at 390px");
  // "Edit" action opens the edit form
  await page.click("#progress-list .progress-item--todo:has-text('ERC-8004') .progress-action");
  await page.waitForSelector("#edit-root:not([hidden])");
  assert.deepEqual(errors, []);
  await context.close();

  // never fetched by the feed run yet: dash, not a false 0 stars
  ({ page, context, errors } = await open("approved", "x", { github_stars: 0, github_updated_at: null }));
  await page.waitForSelector("#glance-root:not([hidden])");
  assert.match(await page.$eval("#glance-grid .glance-tile", (e) => e.textContent), /^–GitHub stars/);
  assert.deepEqual(errors, []);
  await context.close();

  // README without the badge: 2 of 6, badge item todo
  ({ page, context, errors } = await open("approved", "# no badge here"));
  await page.waitForFunction(() => document.getElementById("progress-count").textContent === "2 of 6 done");
  assert.equal(await page.$eval("#progress-list .progress-item:nth-child(4)", (e) => e.className.includes("--todo")), true);
  assert.deepEqual(errors, []);
  await context.close();

  // README check fails: never counted as done, shows the fallback hint
  ({ page, context, errors } = await open("approved", "fail"));
  await page.waitForFunction(() => /could not check/i.test(document.getElementById("progress-root").textContent));
  assert.equal(await page.textContent("#progress-count"), "2 of 6 done");
  assert.deepEqual(errors, []);
  await context.close();

  // pending listing: neither block is shown
  ({ page, context, errors } = await open("pending", "x"));
  await page.waitForSelector("#status-root .status-label");
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible("#progress-root"), false);
  assert.equal(await page.isVisible("#glance-root"), false);
  assert.deepEqual(errors, []);
  await context.close();

  await browser.close();
  server.close();
  console.log("status-checklist e2e: ok");
})().catch((e) => { console.error(e); process.exit(1); });
