// Browser test: "Add the badge to your README" on publish.html (after
// submitting) and status.html (pending and approved listings).
//   NODE_PATH="$(npm root -g)" node tests/browser/readme-badge.e2e.js
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
const TOKEN = "11111111-1111-4111-8111-111111111111";
const ID = "a0000000-0000-4000-8000-000000000001";

const mock = (status) => `(function(){function q(){const o={select(){return o},eq(){return o},order(){return o},limit(){return o},maybeSingle(){return Promise.resolve({data:null,error:null})},insert(){return Promise.resolve({error:null})},then(r,j){return Promise.resolve({data:[],error:null}).then(r,j)}};return o}
window.supabase={createClient(){return{from:q,rpc(name){
 if(name==="get_submission_status")return Promise.resolve({data:[{status:${JSON.stringify(status)},name:"Badge Me",id:${JSON.stringify(ID)},kind:"agent"}],error:null});
 if(name==="get_submission_editable")return Promise.resolve({data:[{description:"d",demo_url:null,contract_address:null,version:"1",category:["x"],name:"Badge Me",status:${JSON.stringify(status)},kind:"agent",erc8004_agent_id:null}],error:null});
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

  async function open(url, status, width = 390) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith(base)) return route.continue();
      if (u.includes("supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: mock(status) });
      return route.abort();
    });
    await page.goto(base + url);
    return { page, context, errors };
  }
  const generic = "[![Listed on Agraris](https://agraris.xyz/badge.svg)](https://agraris.xyz/)";

  // publish: hidden until a submit succeeds, then the generic badge
  let { page, context, errors } = await open("publish.html", "pending");
  assert.equal(await page.isVisible("#publish-badge-root"), false, "hidden before submitting");
  await page.fill("#name", "Badge Me");
  await page.fill("#description", "A listing used by the badge e2e test.");
  await page.fill("#version", "1.0.0");
  await page.fill("#category", "testing");
  await page.fill("#repo_url", "https://github.com/someone/badge-me");
  await page.click("#submit-btn");
  await page.waitForSelector("#publish-badge-root:not([hidden])");
  assert.equal(await page.$eval("#publish-badge-root .share-badge-markdown", (e) => e.textContent), generic);
  await page.click("#publish-badge-root .share-badge-copy");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), generic, "copy puts the markdown on the clipboard");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll at 390px");
  assert.deepEqual(errors, []);
  await context.close();

  // status, pending: generic badge (the listing has no page yet)
  ({ page, context, errors } = await open(`status.html#t=${TOKEN}`, "pending"));
  await page.waitForSelector("#badge-share-root:not([hidden])");
  assert.equal(await page.$eval("#badge-share-root .share-badge-markdown", (e) => e.textContent), generic);
  assert.deepEqual(errors, []);
  await context.close();

  // status, approved: the listing's own badge and page; falls back to the
  // generic badge while badges/<id>.svg does not exist yet (404 here)
  for (const width of [320, 375]) {
    ({ page, context, errors } = await open(`status.html#t=${TOKEN}`, "approved", width));
    await page.waitForSelector("#badge-share-root:not([hidden])");
    await page.waitForFunction(() => /badge\.svg/.test(document.querySelector("#badge-share-root .share-badge-markdown").textContent) && !/badges\//.test(document.querySelector("#badge-share-root .share-badge-markdown").textContent));
    assert.equal(
      await page.$eval("#badge-share-root .share-badge-markdown", (e) => e.textContent),
      `[![Listed on Agraris](https://agraris.xyz/badge.svg)](https://agraris.xyz/agent.html?id=${ID})`,
      "falls back to the generic image, still linking to the listing, while the personal SVG is missing"
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no horizontal scroll at ${width}px`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // the personal badge is used once it exists
  fs.writeFileSync(path.join(ROOT, "badges", `${ID}.svg`), fs.readFileSync(path.join(ROOT, "badge.svg")));
  try {
    ({ page, context, errors } = await open(`status.html#t=${TOKEN}`, "approved"));
    await page.waitForSelector("#badge-share-root:not([hidden])");
    await page.waitForTimeout(300);
    assert.equal(
      await page.$eval("#badge-share-root .share-badge-markdown", (e) => e.textContent),
      `[![Listed on Agraris](https://agraris.xyz/badges/${ID}.svg)](https://agraris.xyz/agent.html?id=${ID})`
    );
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    fs.unlinkSync(path.join(ROOT, "badges", `${ID}.svg`));
  }

  await browser.close(); server.close();
  console.log("readme-badge e2e: ok");
})().catch((e) => { console.error(e); process.exit(1); });
