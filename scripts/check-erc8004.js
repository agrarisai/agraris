#!/usr/bin/env node
// Read-only check of an ERC-8004 agent ID on Robinhood Chain.
//
// Usage:
//   node scripts/check-erc8004.js <agentId> [walletToCompare]
//
// It asks the identity registry who owns the ID (ownerOf) and, if you pass a
// wallet address, says whether it matches. It only reads from the chain:
// no private key, no wallet, no transaction. Needs Node 18+ (built-in fetch).
//
// Optional environment variables:
//   ROBINHOOD_CHAIN_RPC_URL   default: the public mainnet endpoint
//   ERC8004_REGISTRY          default: the registry address below
//
// The public endpoint is rate-limited; fine for occasional manual checks.

const RPC_URL = process.env.ROBINHOOD_CHAIN_RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const REGISTRY = (process.env.ERC8004_REGISTRY || "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432").toLowerCase();
const EXPECTED_CHAIN_ID = "0x1237"; // 4663
const OWNER_OF = "0x6352211e"; // ownerOf(uint256)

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

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

async function main() {
  const [idArg, walletArg] = process.argv.slice(2);
  if (!idArg || !/^\d{1,20}$/.test(idArg)) {
    fail("Usage: node scripts/check-erc8004.js <agentId> [walletToCompare]\nThe agent ID must be a number, e.g. 20805.");
  }
  if (walletArg && !/^0x[0-9a-fA-F]{40}$/.test(walletArg)) {
    fail("The wallet must look like 0x followed by 40 hex characters.");
  }

  const chainId = await rpc("eth_chainId", []);
  if (chainId !== EXPECTED_CHAIN_ID) {
    fail("Wrong network: expected Robinhood Chain mainnet (4663), got chain ID " + parseInt(chainId, 16) + ".");
  }

  const code = await rpc("eth_getCode", [REGISTRY, "latest"]);
  if (!code || code === "0x") {
    fail("No contract found at the registry address " + REGISTRY + " on this chain. Check ERC8004_REGISTRY.");
  }

  const data = OWNER_OF + BigInt(idArg).toString(16).padStart(64, "0");
  let result;
  try {
    result = await rpc("eth_call", [{ to: REGISTRY, data }, "latest"]);
  } catch (e) {
    console.log("Agent ID " + idArg + ": no owner returned (the ID is probably not registered).");
    console.log("Detail: " + e.message);
    return;
  }
  if (!result || result.length < 66) {
    console.log("Agent ID " + idArg + ": empty answer (the ID is probably not registered).");
    return;
  }

  const owner = "0x" + result.slice(-40);
  console.log("Registry: " + REGISTRY);
  console.log("Agent ID: " + idArg);
  console.log("Owner:    " + owner);
  if (walletArg) {
    const same = walletArg.toLowerCase() === owner.toLowerCase();
    console.log(same ? "MATCH: this wallet owns the ID." : "NO MATCH: this wallet is not the owner of the ID.");
  }
}

main().catch((e) => fail("Check failed: " + e.message));
