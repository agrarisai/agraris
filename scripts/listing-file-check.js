// ============================================
// Agraris — daftar lewat satu file (workflow "Listing file check")
// ============================================
// Dijalankan oleh .github/workflows/listing-file-check.yml (harian +
// manual). Mencari repo publik yang punya agraris.json di root, membaca
// file itu dari BRANCH DEFAULT lewat API GitHub (host tetap api.github.com)
// dan membuat listing PENDING (approved = false) yang direview manual lewat
// Review queue. Hanya membaca dari GitHub; menulis ke database lewat
// service role.
//
// Aturan keamanan:
//   - repo_url diturunkan dari repo tempat file ditemukan, bukan dari isi
//     file, jadi file tidak bisa mendaftarkan repo orang lain;
//   - fork, repo diarsipkan dan repo privat dilewati;
//   - repo yang sudah ada di tabel agents (status apa pun) dilewati;
//   - paling banyak MAX_NEW_PER_RUN listing baru per run;
//   - log hanya mencetak nama repo dan kode alasan, tidak mencetak env var,
//     token, atau isi file.
//
// Env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_TOKEN.

const { rest, filter } = require("./review-lib");
const { LISTING_FILE, MAX_FILE_CHARS, parseListingFile, normalizeRepoUrl } = require("./listing-file-lib");

const MAX_NEW_PER_RUN = 10;
const MAX_SEARCH_PAGES = 3;
const FETCH_TIMEOUT_MS = 10000;
const MAX_RETRIES = 3;
const MAX_WAIT_MS = 70000;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function log(message) {
  console.log(`[listing-file-check] ${message}`);
}

function ghHeaders(token, accept = "application/vnd.github+json") {
  const headers = {
    Accept: accept,
    "User-Agent": "agraris-listing-file-check",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function ghGet(path, { token, accept, fetchImpl = fetch } = {}) {
  try {
    return await fetchImpl(`https://api.github.com${path}`, {
      headers: ghHeaders(token, accept),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Pencarian kode dibatasi ketat (HTTP 429/403 sementara). Tunggu sesuai
// Retry-After (atau 60 detik) lalu coba lagi, paling banyak MAX_RETRIES kali.
async function searchWithRetry(path, { token, fetchImpl = fetch, wait = sleep } = {}) {
  let res = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    res = await ghGet(path, { token, fetchImpl });
    if (!res || res.ok || (res.status !== 429 && res.status !== 403)) return res;
    if (attempt === MAX_RETRIES) break;
    const header = res.headers && typeof res.headers.get === "function" ? Number(res.headers.get("retry-after")) : NaN;
    const waitMs = Math.min(MAX_WAIT_MS, Number.isFinite(header) && header > 0 ? header * 1000 : 60000);
    log(`search limited (HTTP ${res.status}); waiting ${Math.round(waitMs / 1000)}s`);
    await wait(waitMs);
  }
  return res;
}

// Repo (owner/name) yang punya agraris.json di root. Hasil pencarian kode
// hanya dipakai untuk MENEMUKAN repo; isi file dibaca ulang dari branch
// default.
async function findRepos({ token, fetchImpl = fetch, wait = sleep } = {}) {
  const found = new Set();
  for (let page = 1; page <= MAX_SEARCH_PAGES; page++) {
    const q = encodeURIComponent(`filename:${LISTING_FILE} path:/`);
    const res = await searchWithRetry(`/search/code?q=${q}&per_page=100&page=${page}`, { token, fetchImpl, wait });
    if (!res || !res.ok) {
      log(`search page ${page} unavailable${res ? ` (HTTP ${res.status})` : ""}`);
      break;
    }
    let body;
    try {
      body = await res.json();
    } catch {
      break;
    }
    const items = Array.isArray(body.items) ? body.items : [];
    for (const item of items) {
      const full = item && item.repository && item.repository.full_name;
      if (item && item.path === LISTING_FILE && typeof full === "string" && REPO_PATTERN.test(full)) {
        found.add(full);
      }
    }
    if (items.length < 100) break;
  }
  return [...found];
}

// → { state: "ok", listing } | { state: "skip", reason } | { state: "error" }
async function readRepoListing(fullName, { token, fetchImpl = fetch } = {}) {
  const repoRes = await ghGet(`/repos/${fullName}`, { token, fetchImpl });
  if (!repoRes) return { state: "error" };
  if (repoRes.status === 404) return { state: "skip", reason: "repo_unavailable" };
  if (!repoRes.ok) return { state: "error" };
  let meta;
  try {
    meta = await repoRes.json();
  } catch {
    return { state: "error" };
  }
  if (meta.private) return { state: "skip", reason: "private" };
  if (meta.fork) return { state: "skip", reason: "fork" };
  if (meta.archived) return { state: "skip", reason: "archived" };
  if (meta.disabled) return { state: "skip", reason: "disabled" };

  const fileRes = await ghGet(`/repos/${fullName}/contents/${LISTING_FILE}`, {
    token,
    accept: "application/vnd.github.raw+json",
    fetchImpl,
  });
  if (!fileRes) return { state: "error" };
  if (fileRes.status === 404) return { state: "skip", reason: "no_file" };
  if (!fileRes.ok) return { state: "error" };
  let text;
  try {
    text = (await fileRes.text()).slice(0, MAX_FILE_CHARS + 1);
  } catch {
    return { state: "error" };
  }
  // Pakai nama repo dari API (huruf besar/kecil yang benar), bukan dari pencarian.
  const repoUrl = `https://github.com/${typeof meta.full_name === "string" ? meta.full_name : fullName}`;
  const parsed = parseListingFile(text, repoUrl);
  if (!parsed.ok) return { state: "skip", reason: parsed.reason };
  return { state: "ok", listing: parsed.listing };
}

// Apakah repo ini sudah ada di tabel agents (approved atau pending)?
async function alreadyListed(repoUrl) {
  const prefix = repoUrl.replace(/[*,()]/g, "");
  const query = ["select=repo_url", filter("repo_url", "ilike", `${prefix}*`), "limit=20"].join("&");
  const { data } = await rest("GET", "agents", query);
  const want = normalizeRepoUrl(repoUrl);
  return Array.isArray(data) && data.some((row) => normalizeRepoUrl(row.repo_url) === want);
}

async function insertPending(listing) {
  const body = { ...listing, approved: false };
  const { data } = await rest("POST", "agents", "select=id", { body, prefer: "return=representation" });
  return Array.isArray(data) && data[0] ? data[0].id : null;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  const repos = await findRepos({ token });
  log(`${repos.length} repo(s) with ${LISTING_FILE} found`);

  let created = 0;
  const reasons = {};
  for (const fullName of repos) {
    if (created >= MAX_NEW_PER_RUN) {
      log("limit reached; the rest waits for the next run");
      break;
    }
    const result = await readRepoListing(fullName, { token });
    if (result.state === "error") {
      log(`${fullName}: GitHub unavailable, will retry next run`);
      continue;
    }
    if (result.state === "skip") {
      reasons[result.reason] = (reasons[result.reason] || 0) + 1;
      continue;
    }
    if (await alreadyListed(result.listing.repo_url)) {
      reasons.already_listed = (reasons.already_listed || 0) + 1;
      continue;
    }
    const id = await insertPending(result.listing);
    created += 1;
    log(`${fullName}: pending listing created (${id})`);
  }
  log(`done: ${created} new pending; skipped ${JSON.stringify(reasons)}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[listing-file-check] ${err.message}`);
    process.exit(1);
  });
}

module.exports = { findRepos, readRepoListing, alreadyListed, insertPending, main };
