// Epoch replica. Run one per machine/cloud:   node replica.mjs --as rook     (key from ROOK_KEY)
//
// Each loop:
//   - holder:      renew at L/2 left; stop trading locally when fewer than SAFETY blocks are left,
//                  before the contract would have to reject anything
//   - not holder:  once the lease is past expiry + D, ack the state hash and acquire
// All timing is in L2 blocks read from the vault's own clock(), never the local wall clock.
import { read, send, wallet, clockMax, config, revertName, log, sleep, need, NETWORK, ERC20_ABI, pub } from "./lib.mjs";
import { strategies } from "./strategy.mjs";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};

const name = arg("as", "rook");
const w = wallet(need(`${name.toUpperCase()}_KEY`));
const me = w.account.address;
const POLL_MS = Number(arg("poll", process.env.POLL_MS || 400));
const stratName = arg("strategy", process.env.STRATEGY || "none");
const strategy = strategies[stratName];
if (!strategy) throw new Error(`unknown strategy ${stratName}; have ${Object.keys(strategies).join(", ")}`);
if (NETWORK === "mainnet" && stratName !== "none" && process.env.ALLOW_MAINNET_TRADING !== "yes") {
  throw new Error("refusing to trade on mainnet: set ALLOW_MAINNET_TRADING=yes in .env yourself if you mean it");
}

const cfg = await config();
const SAFETY = cfg.L / 5n; // stop sending orders when this few blocks remain
// Renew once this share of the lease is left (basis points). 5000 = at L/2. Lower = fewer renewals (cheaper),
// but less room for a slow RPC. Never below 2 x SAFETY, so trading stops before the renewal window closes.
const RENEW_BPS = BigInt(Math.max(Number(process.env.RENEW_AT_BPS || 5000), 4000 /* 2 x L/5 */));
const RENEW_AT = (cfg.L * RENEW_BPS) / 10000n;
log(name, `${me} on ${NETWORK} · L=${cfg.L} D=${cfg.D} G=${cfg.G} K=${cfg.K} · strategy=${stratName}`);
if (!(await read("isReplica", [me]))) log(name, "WARNING: this key is not a registered replica; acquire() will revert");

let busy = false; // one tx at a time per replica
let lastRenewEpoch = 0n;
let lastRenewAt = 0n;

async function tick() {
  if (busy) return;
  const now = await clockMax();
  const [holder, epoch, expiry] = await read("currentLease");
  const mine = holder.toLowerCase() === me.toLowerCase() && now <= expiry;

  if (mine) {
    const left = expiry - now;
    // renew once per lease, when RENEW_AT blocks are left
    if (left <= RENEW_AT && !(lastRenewEpoch === epoch && now - lastRenewAt < cfg.L / 4n)) {
      busy = true;
      try {
        const { hash } = await send(w, "renew", [epoch]);
        lastRenewEpoch = epoch;
        lastRenewAt = now;
        log(name, `renew epoch ${epoch} · ${left} blocks were left · ${hash}`);
      } catch (e) {
        log(name, `renew failed: ${revertName(e)}`);
      } finally {
        busy = false;
      }
      return;
    }
    if (left <= SAFETY) return; // too close to expiry: do nothing the contract might reject

    const orders = await strategy.decide({ now, epoch, read, pub });
    for (const o of orders) {
      busy = true;
      try {
        const nonce = (await read("lastNonce")) + 1n;
        const minOut = await minOutFor(o.isBuy, o.amountIn, o.slipBps ?? 50);
        const { hash } = await send(w, "order", [epoch, nonce, o.isBuy, o.amountIn, minOut]);
        log(name, `order epoch ${epoch} nonce ${nonce} ${o.isBuy ? "buy" : "sell"} ${o.amountIn} · ${hash}`);
      } catch (e) {
        log(name, `order rejected: ${revertName(e)}`);
      } finally {
        busy = false;
      }
    }
    return;
  }

  // not the holder: acquire once the old lease is settled (expiry + D)
  const settled = epoch === 0n || now > expiry + cfg.D;
  if (!settled) return;
  busy = true;
  try {
    const h = await read("leaseStateHash"); // the resync ack: read state, then prove we saw it
    const { hash } = await send(w, "acquire", [h]);
    const [, e2, x2] = await read("currentLease");
    log(name, `acquired epoch ${e2}, expiry #${x2} · ${hash}`);
  } catch (e) {
    const why = revertName(e);
    if (!/LeaseNotSettled|StaleState/.test(why)) log(name, `acquire failed: ${why}`);
  } finally {
    busy = false;
  }
}

/// min-out a little under the oracle (inside the vault's MAX_SLIPPAGE_BPS).
let dec;
async function minOutFor(isBuy, amountIn, slipBps) {
  if (!dec) {
    const [r, q, o] = await Promise.all([
      pub.readContract({ address: cfg.risk, abi: ERC20_ABI, functionName: "decimals" }),
      pub.readContract({ address: cfg.quote, abi: ERC20_ABI, functionName: "decimals" }),
      8,
    ]);
    dec = { r: BigInt(r), q: BigInt(q), o: BigInt(o) };
  }
  const p = await read("oraclePrice");
  const fair = isBuy
    ? (amountIn * 10n ** (dec.r + dec.o)) / (p * 10n ** dec.q)
    : (amountIn * p * 10n ** dec.q) / 10n ** (dec.r + dec.o);
  return (fair * BigInt(10_000 - slipBps)) / 10_000n;
}

for (;;) {
  try {
    await tick();
  } catch (e) {
    log(name, `rpc error: ${revertName(e)}`);
  }
  await sleep(POLL_MS);
}
