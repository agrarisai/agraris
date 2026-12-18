// Browser test: the optional X account field on publish.html.
//   NODE_PATH="$(npm root -g)" node tests/browser/publish-x-handle.e2e.js   (SHOT=<path>, W=<width>)
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
const mock = `window.__inserts=[];(function(){function q(t){const o={select(){return o},eq(){return o},order(){return o},limit(){return o},insert(rows){window.__inserts.push(rows[0]);return Promise.resolve({error:null})},then(r,j){return Promise.resolve({data:[],error:null}).then(r,j)}};return o}
window.supabase={createClient(){return{from:q,rpc(){return Promise.resolve({data:[],error:null})}}}}})();`;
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
  async function submit(xValue) {
    const page = await browser.newPage({ viewport: { width: +(process.env.W || 390), height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith(base)) return route.continue();
      if (u.includes("supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: mock });
      return route.abort();
    });
    await page.goto(base + "publish.html");
    await page.fill("#name", "X Handle Test");
    await page.fill("#description", "A listing used by the X handle e2e test.");
    await page.fill("#version", "1.0.0");
    await page.fill("#category", "testing");
    await page.fill("#repo_url", "https://github.com/someone/x-handle-test");
    if (xValue) await page.fill("#x_handle", xValue);
    if (process.env.SHOT && xValue === "@agrarisai") {
      await (await page.$("#x_handle")).scrollIntoViewIfNeeded();
      await page.screenshot({ path: process.env.SHOT });
    }
    await page.click("#submit-btn");
    await page.waitForTimeout(500);
    const inserts = await page.evaluate(() => window.__inserts);
    assert.deepEqual(errors, []);
    await page.close();
    return inserts;
  }
  const none = await submit("");
  assert.equal(none.length, 1);
  assert.equal("x_handle" in none[0], false, "empty: field must not be sent");
  // "@name", a bare name and a profile link are all stored as the bare name
  for (const good of ["@agrarisai", "agrarisai", "https://x.com/agrarisai", "twitter.com/agrarisai/"]) {
    const ok = await submit(good);
    assert.equal(ok.length, 1, good);
    assert.equal(ok[0].x_handle, "agrarisai", good);
    assert.equal(ok[0].approved, undefined);
  }
  for (const bad of ["bad handle", "abcdefghijklmnop", "https://x.com/home", "https://evil.example/agrarisai", "<b>x</b>"]) {
    const r = await submit(bad);
    assert.equal(r.length, 0, `invalid "${bad}" must not be sent`);
  }
  await browser.close(); server.close();
  console.log("publish-x-handle e2e: ok");

})().catch((e) => { console.error(e); process.exit(1); });
