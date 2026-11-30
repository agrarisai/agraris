// Browser test: the step links at the top of guide.html land with the step
// title below the sticky header (not hidden under it).
//   NODE_PATH="$(npm root -g)" node tests/browser/guide-anchors.e2e.js
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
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
  for (const [w, h] of [[390, 800], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.route("**/*", (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
    await page.goto(base + "guide.html");
    for (let n = 1; n <= 5; n++) {
      await page.click(`a[href="#step-${n}"]`);
      await page.waitForTimeout(900);
      const r = await page.evaluate((n) => {
        const head = document.querySelector(`#step-${n} h3`).getBoundingClientRect();
        const bar = document.querySelector(".site-header").getBoundingClientRect();
        return { headTop: head.top, barBottom: bar.bottom, headBottom: head.bottom, vh: innerHeight };
      }, n);
      assert.ok(r.headTop >= r.barBottom - 1, `${w}px step ${n}: title hidden under the header (title top ${r.headTop}, header bottom ${r.barBottom})`);
      assert.ok(r.headBottom <= r.vh, `${w}px step ${n}: title below the viewport`);
    }
    await page.close();
  }
  await browser.close(); server.close();
  console.log("guide-anchors e2e: ok");
})().catch((e) => { console.error(e); process.exit(1); });
