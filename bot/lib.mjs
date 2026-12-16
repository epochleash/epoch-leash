// Shared plumbing for the Epoch bots: env, chains, clients, vault ABI, logging.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createPublicClient, createWalletClient, http, defineChain, BaseError, ContractFunctionRevertedError } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------- env (.env at repo root, never printed)
export function loadEnv() {
  const p = join(ROOT, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();

export function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`missing ${name} in .env`);
  return v;
}

// ---------------------------------------------------------------- chains
export const CHAINS = {
  mainnet: defineChain({
    id: 4663,
    name: "Robinhood Chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
    blockExplorers: { default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" } },
  }),
  testnet: defineChain({
    id: 46630,
    name: "Robinhood Chain Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: ["https://rpc.testnet.chain.robinhood.com"] } },
    blockExplorers: { default: { name: "Blockscout", url: "https://explorer.testnet.chain.robinhood.com" } },
  }),
};

CHAINS.local = defineChain({
  id: 31337,
  name: "Anvil",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});

export const NETWORK = process.env.NETWORK || "testnet";
export const chain = CHAINS[NETWORK];
if (!chain) throw new Error(`NETWORK must be mainnet, testnet or local, got ${NETWORK}`);

/// Several RPCs: reads take the highest clock, so one lagging RPC cannot make a replica think it still holds
/// the lease. Writes go to the first.
export const RPC_URLS = (process.env.RPC_URLS || chain.rpcUrls.default.http[0]).split(",").map((s) => s.trim()).filter(Boolean);
export const clients = RPC_URLS.map((url) => createPublicClient({ chain, transport: http(url, { timeout: 8_000, retryCount: 1 }) }));
export const pub = clients[0];

export function wallet(pk) {
  const account = privateKeyToAccount(pk);
  return createWalletClient({ account, chain, transport: http(RPC_URLS[0], { timeout: 15_000 }) });
}

// ---------------------------------------------------------------- vault
export const VAULT_ABI = JSON.parse(readFileSync(join(ROOT, "out/FencedVault.sol/FencedVault.json"), "utf8")).abi;
export const ERC20_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
];

export function vaultAddress() {
  return need("VAULT");
}

export const read = (functionName, args = [], client = pub) => client.readContract({ address: vaultAddress(), abi: VAULT_ABI, functionName, args });

/// Highest vault clock across all RPCs. A lagging RPC can only make us more careful, never less.
export async function clockMax() {
  const vals = await Promise.allSettled(clients.map((c) => read("clock", [], c)));
  const ok = vals.filter((v) => v.status === "fulfilled").map((v) => v.value);
  if (!ok.length) throw new Error("no RPC answered clock()");
  return ok.reduce((a, b) => (b > a ? b : a));
}

export async function config() {
  const [L, G, D, K, steps, step, slip, risk, quote] = await Promise.all([
    read("LEASE_BLOCKS"), read("GRACE_BLOCKS"), read("SETTLE_BLOCKS"), read("UNWIND_INTERVAL"),
    read("totalUnwindSteps"), read("STEP_BPS"), read("MAX_SLIPPAGE_BPS"), read("RISK"), read("QUOTE"),
  ]);
  return { L, G, D, K, steps, stepBps: step, slipBps: slip, risk, quote };
}

/// Simulate first (cheap, gives the revert reason), then send and wait.
export async function send(w, functionName, args = [], extra = {}) {
  const { request } = await pub.simulateContract({ account: w.account, address: vaultAddress(), abi: VAULT_ABI, functionName, args, ...extra });
  const hash = await w.writeContract(request);
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (receipt.status !== "success") throw new Error(`${functionName} reverted on-chain: ${hash}`);
  return { hash, receipt };
}

export function revertName(e) {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r?.data?.errorName) return r.data.errorName;
    return e.shortMessage || e.message;
  }
  return String(e?.message || e);
}

// ---------------------------------------------------------------- logging
export function log(who, msg) {
  const t = new Date().toISOString(); // ISO 8601, UTC (Z): one global clock for every replica and log
  console.log(`${t} [${who}] ${msg}`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
