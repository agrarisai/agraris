#!/usr/bin/env node
// Read-only ERC-8004 checks on Robinhood Chain.
//
// Two ways to use it:
//
//   1) Look up one agent ID (optionally compare with a wallet you type):
//        node scripts/check-erc8004.js <agentId> [wallet]
//
//   2) Check a listing on agraris.xyz (uses only public data):
//        node scripts/check-erc8004.js --listing <listingId>
//      It reads the listing's ERC-8004 ID and its owner-proof wallet (the
//      wallet that signed to prove it owns the listing's contract), asks the
//      registry who owns the ID (ownerOf), and says whether they are the same.
//
// It only reads. No private key, no wallet, no transaction. Needs Node 18+.
//
// Optional environment variables:
//   ROBINHOOD_CHAIN_RPC_URL   default: the public mainnet endpoint
//   ERC8004_REGISTRY          default: the registry address below
//   AGRARIS_SUPABASE_URL      default: the public Agraris API (see docs.html)
//   AGRARIS_SUPABASE_KEY      default: the public Agraris publishable key
//
// A MATCH means: the wallet that proved ownership of the listing's contract
// also owns the ERC-8004 ID. It is a check, not an endorsement.

const RPC_URL = process.env.ROBINHOOD_CHAIN_RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const REGISTRY = (process.env.ERC8004_REGISTRY || "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432").toLowerCase();
const API_URL = process.env.AGRARIS_SUPABASE_URL || "https://gnydurjxrynqcbpkxopd.supabase.co";
const API_KEY = process.env.AGRARIS_SUPABASE_KEY || "sb_publishable_4roHAzTOTw9P0_8NXKt2IA_kXniR9pm";
const EXPECTED_CHAIN_ID = "0x1237"; // 4663
const OWNER_OF = "0x6352211e"; // ownerOf(uint256)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let nextId = 0;
async function rpc(method, params) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }),
  });
  if (!res.ok) throw new Error("RPC HTTP " + res.status);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message || "RPC error");
  return body.result;
}

async function api(path) {
  const res = await fetch(API_URL + "/rest/v1/" + path, {
    headers: { apikey: API_KEY, authorization: "Bearer " + API_KEY },
  });
  if (!res.ok) throw new Error("Agraris API HTTP " + res.status);
  return res.json();
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// Returns the owner address, or null when the ID is not registered.
async function readOwner(agentId) {
  const chainId = await rpc("eth_chainId", []);
  if (chainId !== EXPECTED_CHAIN_ID) {
    fail("Wrong network: expected Robinhood Chain mainnet (4663), got chain ID " + parseInt(chainId, 16) + ".");
  }
  const code = await rpc("eth_getCode", [REGISTRY, "latest"]);
  if (!code || code === "0x") {
    fail("No contract found at the registry address " + REGISTRY + " on this chain. Check ERC8004_REGISTRY.");
  }
  const data = OWNER_OF + BigInt(agentId).toString(16).padStart(64, "0");
  let result;
  try {
    result = await rpc("eth_call", [{ to: REGISTRY, data }, "latest"]);
  } catch (e) {
    return null;
  }
  if (!result || result.length < 66) return null;
  return "0x" + result.slice(-40);
}

async function checkId(idArg, walletArg) {
  if (!/^\d{1,20}$/.test(idArg)) {
    fail("The agent ID must be a number, e.g. 20805.");
  }
  if (walletArg && !/^0x[0-9a-fA-F]{40}$/.test(walletArg)) {
    fail("The wallet must look like 0x followed by 40 hex characters.");
  }
  const owner = await readOwner(idArg);
  if (!owner) {
    console.log("Agent ID " + idArg + ": no owner returned (the ID is probably not registered).");
    return;
  }
  console.log("Registry: " + REGISTRY);
  console.log("Agent ID: " + idArg);
  console.log("Owner:    " + owner);
  if (walletArg) {
    const same = walletArg.toLowerCase() === owner.toLowerCase();
    console.log(same ? "MATCH: this wallet owns the ID." : "NO MATCH: this wallet is not the owner of the ID.");
  }
}

async function checkListing(listingId) {
  if (!UUID.test(listingId)) fail("The listing ID must look like 8fc0afb2-a8a2-4634-9f06-89601930a15a.");

  const rows = await api("agents?select=id,name,erc8004_agent_id&approved=eq.true&id=eq." + listingId.toLowerCase());
  if (!rows.length) fail("No approved listing with that ID.");
  const listing = rows[0];
  console.log("Listing:  " + listing.name);

  if (!listing.erc8004_agent_id) {
    console.log("Result:   this listing has no ERC-8004 ID, nothing to check.");
    return;
  }
  console.log("Agent ID: " + listing.erc8004_agent_id + " (provided by the builder)");

  const owner = await readOwner(listing.erc8004_agent_id);
  if (!owner) {
    console.log("Result:   the registry returns no owner for this ID (probably not registered).");
    return;
  }
  console.log("On-chain owner of the ID: " + owner);

  const proofs = await api("owner_proofs?select=signer,signed_at&agent_id=eq." + listingId.toLowerCase());
  if (!proofs.length) {
    console.log("Result:   no owner proof on this listing yet, so there is no wallet to compare with.");
    return;
  }
  const signer = proofs[0].signer;
  console.log("Owner-proof wallet:       " + signer);
  const same = signer.toLowerCase() === owner.toLowerCase();
  console.log(same
    ? "Result:   MATCH. The wallet that proved the contract also owns the ERC-8004 ID."
    : "Result:   NO MATCH. The ID is owned by a different wallet than the owner-proof wallet.");
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--listing" && args[1]) return checkListing(args[1]);
  if (args[0] && !args[0].startsWith("--")) return checkId(args[0], args[1]);
  fail("Usage:\n  node scripts/check-erc8004.js <agentId> [wallet]\n  node scripts/check-erc8004.js --listing <listingId>");
}

main().catch((e) => fail("Check failed: " + e.message));
