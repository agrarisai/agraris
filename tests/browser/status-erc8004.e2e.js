// Tes browser: kolom "ERC-8004 agent ID" di formulir edit halaman status.
//
// Tidak ikut `node --test` (butuh Playwright + Chromium). Jalankan dari
// root repo:
//   NODE_PATH="$(npm root -g)" node tests/browser/status-erc8004.e2e.js
//
// Supabase diganti tiruan. Aturan database diuji di
// tests/sql/run-erc8004-edit.sh; di sini yang diuji halamannya: nilai awal,
// ID hanya dikirim bila diubah, kosong = hapus, nilai salah ditolak di sini.

const http = require("http");
const fs = require("fs");
const path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..", "..");
const TOKEN = "11111111-1111-4111-8111-111111111111";

function mockSupabase(initialId) {
  return `(function () {
  let current = ${JSON.stringify(initialId)};
  const base = () => ({ description: "Does a thing.", demo_url: null, contract_address: null, version: "1.0.0", category: ["data"], name: "Edit Me", status: "approved", kind: "agent" });
  window.__updates = [];
  window.supabase = { createClient() { return {
    from() { const q = { select() { return q; }, eq() { return q; }, then(res) { return Promise.resolve({ data: [], error: null }).then(res); } }; return q; },
    rpc(name, args) {
      if (name === "get_submission_status") return Promise.resolve({ data: [{ status: "approved", name: "Edit Me", id: "a0000000-0000-4000-8000-000000000001", kind: "agent" }], error: null });
      if (name === "get_submission_editable") return Promise.resolve({ data: [{ ...base(), erc8004_agent_id: current }], error: null });
      if (name === "update_submission") {
        window.__updates.push(args);
        if (Object.prototype.hasOwnProperty.call(args, "p_erc8004_agent_id")) current = args.p_erc8004_agent_id === "" ? null : args.p_erc8004_agent_id;
        return Promise.resolve({ data: [{ ...base(), description: args.p_description, erc8004_agent_id: current, updated_at: "2026-11-30T05:00:00Z" }], error: null });
      }
      return Promise.resolve({ data: [], error: null });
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

  async function openEditor(initialId) {
    const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(m.text())) problems.push(`console: ${m.text()}`);
    });
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(base)) return route.continue();
      if (url.includes("@supabase/supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: mockSupabase(initialId) });
      return route.abort();
    });
    await page.goto(`${base}status.html#t=${TOKEN}`);
    await page.click("button:has-text('Edit listing')");
    await page.waitForSelector("#edit-root:not([hidden])");
    return { page, context, problems };
  }

  const save = async (page) => {
    await page.click("#edit-save-btn");
    await page.waitForFunction(() => /Saved|ID must|Could not/.test(document.getElementById("edit-msg").textContent));
  };
  const updates = (page) => page.evaluate(() => window.__updates);
  const msg = (page) => page.$eval("#edit-msg", (e) => e.textContent);

  // loaded value + label + layout
  let { page, context, problems } = await openEditor("20805");
  assert.equal(await page.inputValue("#edit-erc8004"), "20805", "field starts with the saved ID");
  assert.match(await page.$eval('label[for="edit-erc8004"]', (e) => e.textContent), /ERC-8004 agent ID \(optional\)/);
  const hint = await page.$eval("#edit-erc8004-hint", (e) => e.textContent);
  assert.match(hint, /not an endorsement/i);
  assert.doesNotMatch(hint, /verified/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll at 430px");
  if (process.env.SHOT) { await (await page.$("#edit-erc8004")).scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOT }); }

  // editing another field never sends the ID
  await page.fill("#edit-form [name=description]", "Does another thing.");
  await save(page);
  assert.equal(await msg(page), "Saved");
  let u = await updates(page);
  assert.equal(u.length, 1);
  assert.equal("p_erc8004_agent_id" in u[0], false, "ID not sent when unchanged");
  assert.equal(await page.inputValue("#edit-erc8004"), "20805");

  // changing the ID sends it (spaces trimmed) and shows the saved value
  await page.fill("#edit-erc8004", " 777 ");
  await save(page);
  assert.equal(await msg(page), "Saved");
  u = await updates(page);
  assert.equal(u[1].p_erc8004_agent_id, "777");
  assert.equal(await page.inputValue("#edit-erc8004"), "777");

  // saving again without touching it does not send it again
  await page.fill("#edit-form [name=description]", "Third text.");
  await save(page);
  u = await updates(page);
  assert.equal("p_erc8004_agent_id" in u[2], false);

  // empty removes it
  await page.fill("#edit-erc8004", "");
  await save(page);
  u = await updates(page);
  assert.equal(u[3].p_erc8004_agent_id, "", "empty string removes the ID");
  assert.equal(await page.inputValue("#edit-erc8004"), "");

  // bad values are stopped here, nothing is sent (more than 20 digits cannot
  // be typed: maxlength; the database test covers 21 digits)
  const before = (await updates(page)).length;
  for (const bad of ["0123", "abc", "12 3", "0x1"]) {
    await page.fill("#edit-erc8004", bad);
    await save(page);
    assert.match(await msg(page), /^ERC-8004 agent ID must be digits only/, bad);
  }
  assert.equal((await updates(page)).length, before, "invalid values are never sent");
  assert.deepEqual(problems, []);
  await context.close();

  // a listing without an ID: empty field, untouched means not sent
  ({ page, context, problems } = await openEditor(null));
  assert.equal(await page.inputValue("#edit-erc8004"), "");
  await page.fill("#edit-form [name=description]", "Text.");
  await save(page);
  u = await updates(page);
  assert.equal("p_erc8004_agent_id" in u[0], false);
  await page.fill("#edit-erc8004", "42");
  await save(page);
  u = await updates(page);
  assert.equal(u[1].p_erc8004_agent_id, "42");
  assert.deepEqual(problems, []);
  await context.close();

  await browser.close();
  server.close();
  console.log("status-erc8004 e2e: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
