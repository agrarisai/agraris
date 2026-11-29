// ============================================
// Agraris — ERC-8004: cek pemilik ID di server
// ============================================
// Dijalankan oleh .github/workflows/live-check.yml (tiap 6 jam, setelah
// pemeriksaan ulang owner proof). Untuk setiap listing approved yang punya
// ID ERC-8004 (agents.erc8004_agent_id), skrip ini:
//   1. bertanya ke registry ERC-8004 di Robinhood Chain siapa pemilik ID itu
//      (ownerOf), lewat RPC yang chain ID-nya 4663;
//   2. membandingkannya dengan wallet owner proof listing (owner_proofs.signer);
//   3. menyimpan hasilnya di public.erc8004_checks
//      (supabase/migration-erc8004-check.sql).
//
// Hasil: same_wallet / different_wallets / not_found. Tanpa owner proof dan
// ID ditemukan: tidak ada baris. RPC yang gagal tidak mengubah apa pun (baris
// lama dibiarkan). Ini informasi saja, bukan dukungan.
//
// Hanya MEMBACA dari blockchain: tanpa private key, tanpa transaksi.
//
// Env vars:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY — Actions secrets
//   ROBINHOOD_CHAIN_RPC_URL — Actions secret (sama dengan owner-proof.js)
//   ERC8004_REGISTRY — opsional, alamat registry (default di bawah)
//
// Keamanan: log hanya mencetak id listing, ID ERC-8004, dan kode hasil.
// Tidak mencetak env var atau objek error mentah.

const { keccak256, decodeAddressWord } = require("./eth-lib");
const { RetryableError, createRpc } = require("./owner-proof");

const CHAIN_ID_HEX = "0x1237"; // 4663
const DEFAULT_REGISTRY = "0x8004a169fb4a3325136eb29fa0ceb6d2e539a432";
const OWNER_OF = `0x${keccak256(Buffer.from("ownerOf(uint256)")).subarray(0, 4).toString("hex")}`;
const ID_PATTERN = /^[1-9][0-9]{0,19}$/;
const ADDRESS_LOWER = /^0x[0-9a-f]{40}$/;
const ZERO_ADDRESS = `0x${"0".repeat(40)}`;
const MAX_LISTINGS = 200;

function log(message) {
  console.log(`[erc8004-check] ${message}`);
}

function logError(message) {
  console.error(`[erc8004-check] ${message}`);
}

function isRevert(error) {
  const message = error && typeof error.message === "string" ? error.message : "";
  return (error && error.code === 3) || /revert/i.test(message);
}

function hasCode(code) {
  return typeof code === "string" && /^0x[0-9a-fA-F]+$/.test(code) && !/^0x0*$/.test(code);
}

// Pastikan RPC adalah Robinhood Chain mainnet dan registry punya kode.
// Kalau tidak, JANGAN memutuskan apa pun (RetryableError): ID tidak boleh
// dianggap "tidak ditemukan" karena endpoint atau alamat registry salah.
async function ensureRegistry(rpc, registry) {
  if ((await rpc.chainId()) !== CHAIN_ID_HEX) throw new RetryableError("RPC is not chain ID 4663");
  if (!hasCode(await rpc.getCode(registry))) throw new RetryableError("No contract at the registry address");
}

// → { found: true, owner } | { found: false }. Lempar RetryableError kalau
// RPC tidak bisa dipakai saat ini.
async function readIdOwner(agentId, registry, rpc) {
  const data = OWNER_OF + BigInt(agentId).toString(16).padStart(64, "0");
  const call = await rpc.ethCall(registry, data);
  if (call.error) {
    if (isRevert(call.error)) return { found: false };
    throw new RetryableError("RPC eth_call error");
  }
  const owner = decodeAddressWord(call.result);
  if (!owner || owner === ZERO_ADDRESS) return { found: false };
  return { found: true, owner };
}

// listing: { id, erc8004_agent_id }, proof: { signer } atau null.
// Hasil:
//   { action: "clear" }               — tidak ada yang boleh ditampilkan
//   { action: "retry" }               — RPC gagal, biarkan baris lama
//   { action: "save", row }
async function decideCheck({ listing, proof, registry, rpc, now = new Date() }) {
  const id = listing && typeof listing.erc8004_agent_id === "string" ? listing.erc8004_agent_id : "";
  if (!ID_PATTERN.test(id)) return { action: "clear" };

  let result;
  try {
    result = await readIdOwner(id, registry, rpc);
  } catch (err) {
    if (err instanceof RetryableError) return { action: "retry" };
    throw err;
  }

  const base = { agent_id: listing.id, erc8004_agent_id: id, checked_at: now.toISOString() };
  if (!result.found) return { action: "save", row: { ...base, status: "not_found", id_owner: null, signer: null } };

  const signer = proof && typeof proof.signer === "string" ? proof.signer.toLowerCase() : "";
  if (!ADDRESS_LOWER.test(signer)) return { action: "clear" };

  const status = signer === result.owner ? "same_wallet" : "different_wallets";
  return { action: "save", row: { ...base, status, id_owner: result.owner, signer } };
}

// ---------- database (service role, scripts/review-lib.js) ----------

function db() {
  const { rest, filter } = require("./review-lib");
  return { rest, filter };
}

async function runCheck(rpc, registry, now = new Date()) {
  const { rest, filter } = db();

  const { data: listingData } = await rest(
    "GET",
    "agents",
    ["select=id,erc8004_agent_id", filter("approved", "eq", "true"), "erc8004_agent_id=not.is.null", "order=id.asc", `limit=${MAX_LISTINGS}`].join("&")
  );
  const listings = (Array.isArray(listingData) ? listingData : []).filter((l) => l && ID_PATTERN.test(String(l.erc8004_agent_id || "")));

  const { data: existingData } = await rest("GET", "erc8004_checks", "select=agent_id&limit=1000");
  const existing = new Set((Array.isArray(existingData) ? existingData : []).map((r) => String(r.agent_id)));
  const current = new Set(listings.map((l) => String(l.id)));

  const counts = { same_wallet: 0, different_wallets: 0, not_found: 0, cleared: 0, retry: 0 };

  // Baris untuk listing yang ID-nya sudah dikosongkan atau yang tidak lagi approved.
  for (const agentId of existing) {
    if (current.has(agentId)) continue;
    await rest("DELETE", "erc8004_checks", filter("agent_id", "eq", agentId), { prefer: "return=minimal" });
    counts.cleared++;
  }
  if (listings.length === 0) {
    log(`Done: no listing has an ERC-8004 ID. ${counts.cleared} stale row(s) removed.`);
    return counts;
  }

  try {
    await ensureRegistry(rpc, registry);
  } catch (err) {
    if (err instanceof RetryableError) {
      counts.retry = listings.length;
      log(`RPC or registry not usable (${err.message}); leaving existing rows as they are.`);
      return counts;
    }
    throw err;
  }

  const { data: proofData } = await rest(
    "GET",
    "owner_proofs",
    ["select=agent_id,signer", `agent_id=in.(${listings.map((l) => encodeURIComponent(l.id)).join(",")})`].join("&")
  );
  const proofs = new Map((Array.isArray(proofData) ? proofData : []).map((p) => [String(p.agent_id), p]));

  for (const listing of listings) {
    const decision = await decideCheck({ listing, proof: proofs.get(String(listing.id)) || null, registry, rpc, now });
    if (decision.action === "retry") {
      counts.retry++;
      continue;
    }
    if (decision.action === "clear") {
      await rest("DELETE", "erc8004_checks", filter("agent_id", "eq", listing.id), { prefer: "return=minimal" });
      counts.cleared++;
      continue;
    }
    await rest("POST", "erc8004_checks", "on_conflict=agent_id", {
      body: decision.row,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
    counts[decision.row.status]++;
    log(`${listing.id}: ID ${decision.row.erc8004_agent_id} → ${decision.row.status}`);
  }
  log(
    `Done: ${counts.same_wallet} same wallet, ${counts.different_wallets} different wallets, ${counts.not_found} not found, ` +
      `${counts.cleared} without a result to show, ${counts.retry} skipped (RPC unavailable).`
  );
  return counts;
}

async function main(env = process.env) {
  const { requireEnv, rest } = require("./review-lib");
  requireEnv(["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);

  const registry = String(env.ERC8004_REGISTRY || DEFAULT_REGISTRY).toLowerCase();
  if (!ADDRESS_LOWER.test(registry)) throw new Error("ERC8004_REGISTRY is not a valid address.");

  // Selama secret RPC belum diisi dan belum ada listing dengan ID, langkah
  // ini dilewati tanpa membuat run merah.
  if (!env.ROBINHOOD_CHAIN_RPC_URL) {
    const { data } = await rest("GET", "agents", "select=id&erc8004_agent_id=not.is.null&limit=1");
    if (!Array.isArray(data) || data.length === 0) {
      log("ROBINHOOD_CHAIN_RPC_URL is not set and no listing has an ERC-8004 ID; nothing to check.");
      return null;
    }
    throw new Error("Missing environment variable(s): ROBINHOOD_CHAIN_RPC_URL");
  }
  let rpcUrl;
  try {
    rpcUrl = new URL(env.ROBINHOOD_CHAIN_RPC_URL);
  } catch {
    throw new Error("ROBINHOOD_CHAIN_RPC_URL is not a valid URL.");
  }
  if (rpcUrl.protocol !== "https:") throw new Error("ROBINHOOD_CHAIN_RPC_URL must use https.");

  return runCheck(createRpc(rpcUrl.href), registry);
}

if (require.main === module) {
  main().catch((err) => {
    logError(`Failed: ${err && err.message ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}

module.exports = {
  CHAIN_ID_HEX,
  DEFAULT_REGISTRY,
  OWNER_OF,
  ensureRegistry,
  readIdOwner,
  decideCheck,
  runCheck,
  main,
};
