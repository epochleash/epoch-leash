// Check a trading plan before running it. Read-only: never sends a transaction.
//
//   node plan.mjs check plans/dca-weekly.json            validate + show what the next decision would be
//   node plan.mjs check plans/grid.json --price 1300     same, pretending the oracle says 1300
//   node plan.mjs types                                  list plan types and their fields

import { loadPlan, planStrategy, secondsPerBlock } from "./plans.mjs";
import { pub, read, config, clockMax, ERC20_ABI, NETWORK, vaultAddress } from "./lib.mjs";

const [cmd, file] = process.argv.slice(2);
const flag = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

if (cmd === "types") {
  console.log(`hold       never trades (default)
dca        side, amount, every            optional: maxTotal, onlyBelow, onlyAbove
twap       side, total, slices, every     split one big order into equal slices
rebalance  targetRiskPct, every           optional: bandPct (default 5), maxOrder
grid       lower, upper, levels, orderSize, every   buy when price falls through a level, sell when it rises
limits (any type, optional): slippageBps, maxOrder, maxOrdersPerHour, minQuoteReserve, minRiskReserve,
                             pauseIfPriceBelow, pauseIfPriceAbove
Amounts: buys in quote (USDG), sells in risk (WETH). every: "30s" | "5m" | "1h" | "1d" (UTC), or everyBlocks.`);
  process.exit(0);
}
if (cmd !== "check" || !file) { console.log("usage: node plan.mjs check <plan.json> [--price N] | node plan.mjs types"); process.exit(1); }

let plan;
try { plan = loadPlan(file); } catch (e) { console.log("✗ " + e.message); process.exit(1); }
console.log(`✓ ${file} is valid: "${plan.name}" (${plan.type})`);
const cfg = await config();
const spb = await secondsPerBlock(pub);
const s = planStrategy(plan, { spb, log: (m) => console.log("  plan:", m) });
const [r, q] = await Promise.all([cfg.risk, cfg.quote].map((a) => pub.readContract({ address: a, abi: ERC20_ABI, functionName: "decimals" })));
const [[risk, quote], p, maxN, now] = await Promise.all([read("balances"), read("oraclePrice"), read("MAX_NOTIONAL_QUOTE"), clockMax()]);
const price = flag("price") ? Number(flag("price")) : Number(p) / 1e8;
const ctx = { now, epoch: 0n, balances: { risk, quote }, price, dec: { r: BigInt(r), q: BigInt(q), o: 8n }, vaultSlipBps: Number(cfg.slipBps), maxNotionalQuote: maxN };
console.log(`  vault ${vaultAddress()} on ${NETWORK}: ${Number(risk) / 10 ** r} risk, ${Number(quote) / 10 ** q} quote, price ${price}`);
console.log(`  decides every ${s.interval} blocks (~${(Number(s.interval) * spb).toFixed(0)}s; chain runs ${spb.toFixed(3)}s/block)`);
if (plan.type === "grid") await s.decide(ctx); // a grid's first look only records the current level
const out = await s.decide({ ...ctx, now: now + s.interval });
console.log(out.length ? `  next decision: ${out.map((o) => o.note + ` (slippage ${o.slipBps} bps)`).join("; ")}` : "  next decision: no order");
