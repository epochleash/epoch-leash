// Trading plans: each owner writes their own plan as a JSON file, no code needed.
//
//   node replica.mjs --as rook --plan plans/my-dca.json
//   node plan.mjs check plans/my-dca.json        (dry run against the live vault: prints what it WOULD do)
//
// A plan only decides WHAT to trade. The replica still handles epoch, nonce and min-out, and the vault still
// enforces its own hard limits (lease, notional cap, oracle slippage, owner-only withdraw). A plan can only make
// the bot MORE careful than the vault, never less.
//
// Amounts are human units: quote amounts in the quote token (USDG), risk amounts in the risk token (WETH).
// Intervals: "every": "30s" | "5m" | "1h" | "1d" (UTC wall clock converted to L2 blocks), or "everyBlocks": 600.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const TYPES = {
  hold: { required: [], optional: [] },
  dca: { required: ["side", "amount"], optional: ["maxTotal", "onlyBelow", "onlyAbove"] },
  twap: { required: ["side", "total", "slices"], optional: [] },
  rebalance: { required: ["targetRiskPct"], optional: ["bandPct", "maxOrder"] },
  grid: { required: ["lower", "upper", "levels", "orderSize"], optional: [] },
};
const COMMON = ["name", "type", "every", "everyBlocks", "limits", "notes"];
const LIMITS = ["slippageBps", "maxOrder", "maxOrdersPerHour", "minQuoteReserve", "minRiskReserve", "pauseIfPriceBelow", "pauseIfPriceAbove"];

const DUR = { s: 1, m: 60, h: 3600, d: 86400 };
export function parseDuration(s) {
  const m = /^(\d+(?:\.\d+)?)\s*([smhd])$/.exec(String(s).trim());
  if (!m) throw new Error(`bad duration "${s}": use 30s, 5m, 1h or 1d`);
  return Number(m[1]) * DUR[m[2]];
}

/// Strict validation: unknown keys, wrong types and impossible numbers are errors, not silently ignored.
export function validatePlan(p) {
  const err = [];
  const num = (k, v, { min = -Infinity, max = Infinity, int = false } = {}) => {
    if (typeof v !== "number" || !Number.isFinite(v)) return err.push(`${k} must be a number`);
    if (int && !Number.isInteger(v)) err.push(`${k} must be a whole number`);
    if (v < min || v > max) err.push(max === Infinity ? `${k} must be ${min} or more` : `${k} must be between ${min} and ${max}`);
  };
  if (!p || typeof p !== "object") return ["plan must be a JSON object"];
  if (typeof p.name !== "string" || !p.name.trim()) err.push("name is required");
  const t = TYPES[p.type];
  if (!t) return [...err, `type must be one of: ${Object.keys(TYPES).join(", ")}`];
  for (const k of Object.keys(p)) if (!COMMON.includes(k) && !t.required.includes(k) && !t.optional.includes(k)) err.push(`unknown field "${k}" for type ${p.type}`);
  for (const k of t.required) if (p[k] === undefined) err.push(`${k} is required for type ${p.type}`);
  if (p.type !== "hold") {
    if (p.every === undefined && p.everyBlocks === undefined) err.push('set "every" (e.g. "10m") or "everyBlocks"');
    if (p.every !== undefined) { try { if (parseDuration(p.every) < 5) err.push("every must be at least 5s"); } catch (e) { err.push(e.message); } }
    if (p.everyBlocks !== undefined) num("everyBlocks", p.everyBlocks, { min: 1, int: true });
  }
  if ("side" in p && !["buy", "sell"].includes(p.side)) err.push('side must be "buy" or "sell"');
  for (const k of ["amount", "total", "maxTotal", "orderSize", "maxOrder", "onlyBelow", "onlyAbove", "lower", "upper"]) if (k in p) num(k, p[k], { min: 0 });
  if ("slices" in p) num("slices", p.slices, { min: 1, max: 10000, int: true });
  if ("levels" in p) num("levels", p.levels, { min: 2, max: 200, int: true });
  if ("targetRiskPct" in p) num("targetRiskPct", p.targetRiskPct, { min: 0, max: 100 });
  if ("bandPct" in p) num("bandPct", p.bandPct, { min: 0.1, max: 50 });
  if (p.type === "grid" && !(p.upper > p.lower)) err.push("grid upper must be above lower");
  if (p.limits !== undefined) {
    if (typeof p.limits !== "object") err.push("limits must be an object");
    else for (const [k, v] of Object.entries(p.limits)) {
      if (!LIMITS.includes(k)) { err.push(`unknown limit "${k}"`); continue; }
      num(`limits.${k}`, v, { min: 0, ...(k === "slippageBps" ? { max: 10000, int: true } : {}), ...(k === "maxOrdersPerHour" ? { int: true } : {}) });
    }
  }
  return err;
}

export function loadPlan(path) {
  let p;
  try { p = JSON.parse(readFileSync(resolve(path), "utf8")); } catch (e) { throw new Error(`cannot read plan ${path}: ${e.message}`); }
  const err = validatePlan(p);
  if (err.length) throw new Error(`plan ${path} is invalid:\n  - ${err.join("\n  - ")}`);
  return p;
}

/// Seconds per L2 block, measured from the chain itself (not assumed), so "every": "5m" means five real minutes.
export async function secondsPerBlock(pub) {
  const head = await pub.getBlock();
  const back = head.number > 20000n ? 20000n : head.number - 1n;
  if (back <= 0n) return 1;
  const old = await pub.getBlock({ blockNumber: head.number - back });
  return Math.max(Number(head.timestamp - old.timestamp) / Number(back), 0.01);
}

/// Turns a plan into the replica's strategy interface: decide(ctx) -> [{ isBuy, amountIn, slipBps }].
/// ctx: { now (L2 clock), balances: { risk, quote } (raw), price (quote per risk, float), dec: { r, q }, vaultSlipBps, maxNotionalQuote (raw) }
export function planStrategy(plan, { spb, log = () => {} }) {
  const L = plan.limits || {};
  const interval = plan.type === "hold" ? 0n : BigInt(plan.everyBlocks ?? Math.max(1, Math.round(parseDuration(plan.every) / spb)));
  const sent = []; // wall-clock (UTC ms) of recent orders, for maxOrdersPerHour
  let lastAt = null, spentTotal = 0, twapLeft = plan.slices ?? 0, gridLevel = null;

  const toRaw = (x, d) => BigInt(Math.floor(x * 1e6)) * 10n ** d / 1_000_000n;
  const fromRaw = (x, d) => Number(x) / 10 ** Number(d);

  return {
    interval,
    async decide(ctx) {
      if (plan.type === "hold") return [];
      if (lastAt !== null && ctx.now - lastAt < interval) return [];
      lastAt = ctx.now;
      const px = ctx.price;
      if (L.pauseIfPriceBelow !== undefined && px < L.pauseIfPriceBelow) return log(`paused: price ${px} below ${L.pauseIfPriceBelow}`), [];
      if (L.pauseIfPriceAbove !== undefined && px > L.pauseIfPriceAbove) return log(`paused: price ${px} above ${L.pauseIfPriceAbove}`), [];
      const hourAgo = Date.now() - 3_600_000;
      while (sent.length && sent[0] < hourAgo) sent.shift();
      if (L.maxOrdersPerHour !== undefined && sent.length >= L.maxOrdersPerHour) return log("paused: maxOrdersPerHour reached"), [];

      const riskBal = fromRaw(ctx.balances.risk, ctx.dec.r), quoteBal = fromRaw(ctx.balances.quote, ctx.dec.q);
      let side = null, qty = 0; // qty: quote units for buys, risk units for sells

      if (plan.type === "dca") {
        if (plan.onlyBelow !== undefined && px >= plan.onlyBelow) return [];
        if (plan.onlyAbove !== undefined && px <= plan.onlyAbove) return [];
        if (plan.maxTotal !== undefined && spentTotal >= plan.maxTotal) return log("dca: maxTotal reached, done"), [];
        side = plan.side; qty = plan.amount;
        if (plan.maxTotal !== undefined) qty = Math.min(qty, plan.maxTotal - spentTotal);
      } else if (plan.type === "twap") {
        if (twapLeft <= 0) return log("twap: all slices sent, done"), [];
        side = plan.side; qty = plan.total / plan.slices;
      } else if (plan.type === "rebalance") {
        const value = riskBal * px + quoteBal;
        if (value <= 0) return [];
        const pct = (riskBal * px / value) * 100, band = plan.bandPct ?? 5;
        if (Math.abs(pct - plan.targetRiskPct) <= band) return [];
        const diffQuote = Math.abs(pct - plan.targetRiskPct) / 100 * value;
        const cap = plan.maxOrder ?? Infinity;
        if (pct < plan.targetRiskPct) { side = "buy"; qty = Math.min(diffQuote, cap); }
        else { side = "sell"; qty = Math.min(diffQuote, cap) / px; }
      } else if (plan.type === "grid") {
        const step = (plan.upper - plan.lower) / (plan.levels - 1);
        const lvl = Math.max(0, Math.min(plan.levels - 1, Math.floor((px - plan.lower) / step)));
        if (gridLevel === null) { gridLevel = lvl; return []; } // first look only sets the reference
        if (lvl === gridLevel) return [];
        side = lvl < gridLevel ? "buy" : "sell"; // price fell through a level: buy; rose through one: sell
        qty = side === "buy" ? plan.orderSize : plan.orderSize / px;
        gridLevel = lvl;
      }

      // owner limits, then the vault's own notional cap (so the order is not rejected on-chain)
      if (L.maxOrder !== undefined) qty = Math.min(qty, side === "buy" ? L.maxOrder : L.maxOrder / px);
      const capQuote = fromRaw(ctx.maxNotionalQuote, ctx.dec.q) * 0.98;
      qty = Math.min(qty, side === "buy" ? capQuote : capQuote / px);
      if (side === "buy") qty = Math.min(qty, quoteBal - (L.minQuoteReserve ?? 0));
      else qty = Math.min(qty, riskBal - (L.minRiskReserve ?? 0));
      if (!(qty > 0)) return log(`skip: nothing left to ${side} after reserves`), [];

      const slipBps = Math.min(L.slippageBps ?? 50, ctx.vaultSlipBps);
      const amountIn = side === "buy" ? toRaw(qty, ctx.dec.q) : toRaw(qty, ctx.dec.r);
      if (amountIn === 0n) return [];
      sent.push(Date.now());
      if (plan.type === "dca") spentTotal += qty;
      if (plan.type === "twap") twapLeft -= 1;
      return [{ isBuy: side === "buy", amountIn, slipBps, note: `${plan.type} ${side} ${qty.toFixed(6)} ${side === "buy" ? "quote" : "risk"} @ ${px.toFixed(2)}` }];
    },
  };
}
