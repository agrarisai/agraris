// Browser test: claim.html (claim a listing by a file in its repo).
//   NODE_PATH="$(npm root -g)" node tests/browser/claim.e2e.js
const http = require("http"), fs = require("fs"), path = require("path");
const assert = require("assert/strict");
const { chromium } = require("playwright");
const ROOT = path.join(__dirname, "..", "..");
const ID = "a0000000-0000-4000-8000-000000000001";
const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The mock reads window.__claim at call time (set per test with addInitScript).
const MOCK = `(function(){
function q(){let id=null;const o={select(){return o},ilike(){return o},order(){return o},limit(){return o},eq(c,v){id=v;return o},
 maybeSingle(){const l=window.__claim.listing;return Promise.resolve({data:id===l.id?l:null,error:null})},
 then(r,j){return Promise.resolve({data:window.__claim.search,error:null}).then(r,j)}};return o}
window.supabase={createClient(){return{from:q,rpc(name,args){
 (window.__calls=window.__calls||[]).push([name,args]);
 const c=window.__claim;
 if(name==="request_claim")return Promise.resolve(c.request(args));
 if(name==="get_claim_status")return Promise.resolve(c.status(args));
 return Promise.resolve({data:[],error:null});}}}}})();`;

const LISTING = { id: ID, name: "Oculon", kind: "tool", repo_url: "https://github.com/oculonlive/oculon" };
const future = new Date(Date.now() + 20 * 36e5).toISOString();
const pendingRow = (over = {}) => ({ claim_status: "pending", claim_reason: null, claim_code: "7f3a-92bc-1d4e-0a8f", claim_expires: future, claim_checked: null, agent_id: ID, agent_name: "Oculon", agent_repo: LISTING.repo_url, ...over });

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

  // behavior: a function source evaluated in the page (so it can close over nothing but args)
  async function open(url, claimInit, context) {
    context = context || (await browser.newContext({ viewport: { width: 390, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] }));
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(`window.__claim = ${claimInit};`);
    await page.route("**/*", (route) => {
      const u = route.request().url();
      if (u.startsWith(base)) return route.continue();
      if (u.includes("supabase-js")) return route.fulfill({ status: 200, contentType: "text/javascript", body: MOCK });
      return route.abort();
    });
    await page.goto(base + url);
    return { page, context, errors };
  }
  const noScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  // 1. search view
  let { page, context, errors } = await open("claim.html", `{listing:${JSON.stringify(LISTING)},search:[{id:"${ID}",name:"Oculon",kind:"tool"},{id:"not-a-uuid",name:"Bad",kind:"tool"}]}`);
  assert.equal(await page.isVisible("#claim-pick"), true);
  assert.equal(await page.isVisible("#claim-flow"), false);
  await page.fill("#claim-search", "ocu");
  await page.waitForSelector("#claim-results li");
  assert.equal(await page.$$eval("#claim-results li", (e) => e.length), 1, "rows with a bad id are dropped");
  assert.equal(await page.$eval("#claim-results a", (a) => a.getAttribute("href")), `claim.html?id=${ID}`);
  assert.equal(await noScroll(page), true);
  assert.deepEqual(errors, []);
  await context.close();

  // 2. start a claim, then reload and resume, then claimed
  const init = `{listing:${JSON.stringify(LISTING)},search:[],
    request(a){ window.__asked=a; return {data:[{claim_code:"7f3a-92bc-1d4e-0a8f",claim_expires:${JSON.stringify(future)},claim_repo:${JSON.stringify(LISTING.repo_url)},claim_name:"Oculon"}],error:null}; },
    status(a){ return {data:[${JSON.stringify(pendingRow())}],error:null}; }}`;
  ({ page, context, errors } = await open(`claim.html?id=${ID}`, init));
  await page.waitForSelector("#claim-start:not([hidden])");
  assert.equal(await page.textContent("#claim-start-name"), "Oculon");
  assert.equal(await page.evaluate(() => (window.__calls || []).length), 0, "nothing is requested just by opening the page");
  await page.click("#claim-start-btn");
  await page.waitForSelector("#claim-flow:not([hidden])");
  assert.equal(await page.textContent("#claim-code"), "agraris-claim: 7f3a-92bc-1d4e-0a8f");
  assert.equal(await page.evaluate(() => window.__asked.p_agent_id), ID);
  const token = await page.evaluate(() => window.__asked.p_token);
  assert.match(token, TOKEN_RE, "token is a random v4 uuid made in the browser");
  assert.equal(await page.textContent("#claim-link"), `${base}status.html#t=${token}`);
  assert.match(await page.textContent("#claim-status"), /Waiting for the file/);
  assert.equal(await page.$eval("#claim-repo-link", (a) => a.getAttribute("href")), LISTING.repo_url);
  assert.equal(await page.isVisible("#claim-open"), false);
  await page.click("#claim-copy-code");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "agraris-claim: 7f3a-92bc-1d4e-0a8f");
  assert.equal(await noScroll(page), true);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("agraris_claims")));
  assert.deepEqual(saved, [{ id: ID, token }]);
  assert.doesNotMatch(await page.content(), /innerHTML/);
  assert.deepEqual(errors, []);

  // reload in the same browser context, now the file was found
  const claimedInit = `{listing:${JSON.stringify(LISTING)},search:[],request(){return {data:[],error:null}},status(a){window.__statusToken=a.p_token;return {data:[${JSON.stringify(pendingRow({ claim_status: "claimed", claim_reason: "claimed" }))}],error:null}}}`;
  const second = await open(`claim.html?id=${ID}`, claimedInit, context);
  await second.page.waitForSelector("#claim-open:not([hidden])");
  assert.equal(await second.page.evaluate(() => window.__statusToken), token, "resumes with the saved token");
  assert.equal(await second.page.$eval("#claim-open", (a) => a.getAttribute("href")), `status.html#t=${token}`);
  assert.match(await second.page.textContent("#claim-status"), /Claimed/);
  assert.equal(await second.page.isVisible("#claim-steps"), false, "code steps are hidden once claimed");
  assert.match(await second.page.textContent("#claim-link-note"), /Keep it private/);
  const subs = await second.page.evaluate(() => JSON.parse(localStorage.getItem("agraris_submissions")));
  assert.equal(subs[0], token, "status.html can find the token in this browser");
  assert.deepEqual(second.errors, []);
  await context.close();

  // 3. errors: our message (22023) is shown, others are generic
  ({ page, context, errors } = await open(`claim.html?id=${ID}`, `{listing:${JSON.stringify(LISTING)},search:[],request(){return {data:null,error:{code:"22023",message:"Too many open claims for this listing. Try again in a few hours."}}},status(){return {data:[],error:null}}}`));
  await page.click("#claim-start-btn");
  await page.waitForFunction(() => /Too many open claims/.test(document.getElementById("claim-start-msg").textContent));
  assert.equal(await page.isVisible("#claim-flow"), false);
  await context.close();
  ({ page, context, errors } = await open(`claim.html?id=${ID}`, `{listing:${JSON.stringify(LISTING)},search:[],request(){return {data:null,error:{code:"XX000",message:"secret internal detail"}}},status(){return {data:[],error:null}}}`));
  await page.click("#claim-start-btn");
  await page.waitForFunction(() => document.getElementById("claim-start-msg").textContent !== "");
  assert.doesNotMatch(await page.textContent("#claim-start-msg"), /secret/);
  await context.close();

  // 4. expired claim: reason shown, start over offered, no code steps
  context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await context.addInitScript((arg) => { try { localStorage.setItem("agraris_claims", JSON.stringify([arg])); } catch (e) {} }, { id: ID, token: "11111111-1111-4111-8111-111111111111" });
  ({ page, errors } = await open(`claim.html?id=${ID}`, `{listing:${JSON.stringify(LISTING)},search:[],request(){return {data:[],error:null}},status(){return {data:[${JSON.stringify(pendingRow({ claim_status: "expired", claim_reason: "expired" }))}],error:null}}}`, context));
  await page.waitForSelector("#claim-restart:not([hidden])");
  assert.match(await page.textContent("#claim-status"), /expired/i);
  assert.equal(await page.isVisible("#claim-steps"), false);
  assert.equal(await page.isVisible("#claim-link-block"), false);
  await page.click("#claim-restart");
  await page.waitForSelector("#claim-start:not([hidden])");
  assert.deepEqual(errors, []);
  await context.close();

  // 5. unknown listing id falls back to search
  ({ page, context, errors } = await open("claim.html?id=a0000000-0000-4000-8000-0000000000ff", `{listing:${JSON.stringify(LISTING)},search:[],request(){return {data:[],error:null}},status(){return {data:[],error:null}}}`));
  await page.waitForSelector("#claim-pick:not([hidden])");
  assert.match(await page.textContent("#claim-pick-msg"), /could not find that listing/);
  await context.close();

  await browser.close();
  server.close();
  console.log("claim e2e: ok");
})().catch((e) => { console.error(e); process.exit(1); });
