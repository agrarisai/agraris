// ============================================
// Agraris — klaim listing: cek file di repo (workflow "Claim check")
// ============================================
// Dijalankan oleh .github/workflows/claim-check.yml (tiap 15 menit +
// manual). Untuk setiap klaim pending (supabase/migration-claim.sql):
//   1. repo diambil dari listing di database (repo_url), TIDAK dari input
//      pengguna. Hanya https://github.com/<owner>/<repo>;
//   2. file agraris-claim.txt dibaca dari BRANCH DEFAULT repo itu lewat
//      API GitHub (api.github.com, host tetap), tanpa ref lain, jadi pull
//      request yang belum di-merge tidak dihitung;
//   3. kalau satu baris file persis "agraris-claim: <kode>" (atau hanya
//      <kode>), finish_claim() dipanggil: hash token klaim menjadi
//      agents.status_token.
//
// Hasil per klaim: claimed | pending (+ alasan: no_file, wrong_code,
// repo_unavailable) | failed (listing tidak tersedia / bukan GitHub).
// Kegagalan jaringan atau rate limit TIDAK mengubah apa pun (dicoba lagi
// di run berikutnya).
//
// Env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_TOKEN.
// Keamanan: log hanya mencetak id klaim/listing dan kode alasan. Tidak
// mencetak env var, token, atau isi file.

const { githubRepoFromUrl } = require("../checklist-lib.js");

const CLAIM_FILE = "agraris-claim.txt";
const MAX_PER_RUN = 50;
const MAX_FILE_CHARS = 4096;
const FETCH_TIMEOUT_MS = 10000;
const CODE_PATTERN = /^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/;

function log(message) {
  console.log(`[claim-check] ${message}`);
}

// Satu baris file harus persis "agraris-claim: <kode>" atau hanya <kode>
// (spasi di tepi dan huruf besar diabaikan). Baris lain tidak masalah.
function fileMatchesCode(text, code) {
  if (typeof text !== "string" || !CODE_PATTERN.test(String(code))) return false;
  if (text.length > MAX_FILE_CHARS) return false;
  const want = String(code).toLowerCase();
  return text.split(/\r?\n/).some((raw) => {
    const line = raw.trim().toLowerCase();
    return line === want || line === `agraris-claim: ${want}`;
  });
}

// Baca agraris-claim.txt di branch default. → { state: "ok", text } |
// { state: "missing" } | { state: "error" }. fetchImpl diganti di tes.
async function fetchClaimFile({ owner, repo }, { fetchImpl = fetch, token = process.env.GITHUB_TOKEN } = {}) {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${CLAIM_FILE}`;
  const headers = {
    Accept: "application/vnd.github.raw+json",
    "User-Agent": "agraris-claim-check",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch {
    return { state: "error" };
  }
  if (res.status === 404) return { state: "missing" };
  if (!res.ok) return { state: "error" };
  try {
    return { state: "ok", text: (await res.text()).slice(0, MAX_FILE_CHARS + 1) };
  } catch {
    return { state: "error" };
  }
}

// Keputusan tanpa I/O database. → { action: "expire" | "fail" | "retry" |
// "accept" | "note", reason? }
async function decideClaim({ claim, listing, fetchFile, now = new Date() }) {
  if (new Date(claim.expires_at) < now) return { action: "expire", reason: "expired" };
  if (!listing || listing.approved !== true) return { action: "fail", reason: "listing_unavailable" };
  const repo = githubRepoFromUrl(listing.repo_url);
  if (!repo) return { action: "fail", reason: "not_github" };

  const file = await fetchFile(repo);
  if (file.state === "error") return { action: "retry" };
  if (file.state === "missing") return { action: "note", reason: "no_file" };
  return fileMatchesCode(file.text, claim.code) ? { action: "accept" } : { action: "note", reason: "wrong_code" };
}

// db: { listPending(limit), listings(ids), expire(id, reason), fail(id, reason),
//       note(id, reason, now), finish(id) } — dipasang ke Supabase di bawah
// dan diganti di tes.
async function runClaimCheck({ db, fetchFile, now = new Date() }) {
  const claims = await db.listPending(MAX_PER_RUN);
  const listings = await db.listings([...new Set(claims.map((c) => String(c.agent_id)))]);
  const counts = { claimed: 0, pending: 0, failed: 0, expired: 0, retry: 0 };

  for (const claim of claims) {
    const decision = await decideClaim({ claim, listing: listings.get(String(claim.agent_id)) || null, fetchFile, now });
    if (decision.action === "retry") {
      counts.retry++;
      log(`claim ${claim.id}: GitHub unavailable, will retry`);
    } else if (decision.action === "expire") {
      await db.expire(claim.id, decision.reason);
      counts.expired++;
    } else if (decision.action === "fail") {
      await db.fail(claim.id, decision.reason);
      counts.failed++;
      log(`claim ${claim.id}: failed (${decision.reason})`);
    } else if (decision.action === "note") {
      await db.note(claim.id, decision.reason, now);
      counts.pending++;
    } else if (decision.action === "accept") {
      const ok = await db.finish(claim.id);
      if (ok) {
        counts.claimed++;
        log(`claim ${claim.id}: claimed (listing ${claim.agent_id})`);
      }
    }
  }
  log(`checked ${claims.length}: claimed ${counts.claimed}, waiting ${counts.pending}, failed ${counts.failed}, expired ${counts.expired}, retry ${counts.retry}`);
  return counts;
}

// ---------- database (service role, scripts/review-lib.js) ----------

function supabaseDb() {
  const { requireEnv, rest, filter } = require("./review-lib");
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
  const patch = (id, body) =>
    rest("PATCH", "listing_claims", [filter("id", "eq", id), filter("status", "eq", "pending"), "select=id"].join("&"), {
      body,
      prefer: "return=minimal",
    });
  return {
    async listPending(limit) {
      const query = [
        "select=id,agent_id,code,expires_at",
        filter("status", "eq", "pending"),
        "order=created_at.asc",
        `limit=${limit}`,
      ].join("&");
      const { data } = await rest("GET", "listing_claims", query);
      return Array.isArray(data) ? data : [];
    },
    async listings(ids) {
      if (ids.length === 0) return new Map();
      const query = [`select=id,approved,repo_url`, `id=in.(${ids.map(encodeURIComponent).join(",")})`].join("&");
      const { data } = await rest("GET", "agents", query);
      return new Map((Array.isArray(data) ? data : []).map((row) => [String(row.id), row]));
    },
    expire: (id, reason) => patch(id, { status: "expired", reason }),
    fail: (id, reason) => patch(id, { status: "failed", reason }),
    note: (id, reason, now) => patch(id, { reason, checked_at: now.toISOString() }),
    async finish(id) {
      const base = process.env.SUPABASE_URL.replace(/\/+$/, "");
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      const res = await fetch(`${base}/rest/v1/rpc/finish_claim`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_claim_id: id }),
      });
      if (!res.ok) throw new Error(`Supabase rpc finish_claim failed (HTTP ${res.status})`);
      return (await res.json()) === true;
    },
  };
}

if (require.main === module) {
  runClaimCheck({ db: supabaseDb(), fetchFile: (repo) => fetchClaimFile(repo) }).catch((error) => {
    console.error(`[claim-check] ${error && error.message ? error.message : "failed"}`);
    process.exit(1);
  });
}

module.exports = { fileMatchesCode, fetchClaimFile, decideClaim, runClaimCheck, CLAIM_FILE };
