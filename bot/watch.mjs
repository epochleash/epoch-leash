// Event log + alerts. Tails every vault event, prints it, appends it to bot/events.jsonl, and optionally sends
// the important ones to Telegram (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in .env, both your own).
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeEventLog } from "viem";
import { pub, VAULT_ABI, vaultAddress, log, sleep, ROOT, short, revertName } from "./lib.mjs";

const OUT = join(ROOT, "bot", "events.jsonl");
const ALERT = new Set(["Acquired", "Released", "Orphaned", "Poked", "UnwindSwapFailed", "OrphanCleared", "ReplicaRemoved", "Withdrawn"]);
const tg = process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID;

async function alert(text) {
  if (!tg) return;
  try {
    await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text }),
    });
  } catch (e) {
    log("watch", `telegram failed: ${e.message}`);
  }
}

const fmt = (n, a) => {
  const s = (k) => (typeof a[k] === "string" ? short(a[k]) : String(a[k]));
  switch (n) {
    case "Acquired": return `${s("holder")} took the baton · epoch ${a.epoch} · expiry #${a.expiry}`;
    case "Renewed": return `${s("holder")} renewed epoch ${a.epoch} · expiry #${a.expiry}`;
    case "OrderSent": return `epoch ${a.epoch} nonce ${a.nonce} ${a.isBuy ? "buy" : "sell"} spent ${a.spent} got ${a.received}`;
    case "Orphaned": return `AUTO-BRAKE · no holder, unwinding from size ${a.startSize}`;
    case "Poked": return `poke step ${a.step} by ${s("keeper")} · sold ${a.sold} · tip ${a.tip}`;
    default: return JSON.stringify(a, (k, v) => (typeof v === "bigint" ? v.toString() : v));
  }
};

// Resume after the last block already written for this vault, so a restart never drops events.
function resumeBlock() {
  if (!existsSync(OUT)) return null;
  const lines = readFileSync(OUT, "utf8").trim().split("\n").reverse();
  for (const l of lines) {
    try { const r = JSON.parse(l); if (!r.vault || r.vault.toLowerCase() === vaultAddress().toLowerCase()) return BigInt(r.block) + 1n; } catch {}
  }
  return null;
}
let from = process.env.WATCH_FROM ? BigInt(process.env.WATCH_FROM) : resumeBlock() ?? (await pub.getBlockNumber()) - 2_000n;
log("watch", `vault ${vaultAddress()} from block ${from}${tg ? " · telegram on" : ""}`);

for (;;) {
  try {
    const head = await pub.getBlockNumber();
    if (head >= from) {
      const to = head - from > 5_000n ? from + 5_000n : head;
      const logs = await pub.getLogs({ address: vaultAddress(), fromBlock: from, toBlock: to });
      for (const l of logs) {
        let ev;
        try {
          ev = decodeEventLog({ abi: VAULT_ABI, data: l.data, topics: l.topics });
        } catch {
          continue;
        }
        const line = fmt(ev.eventName, ev.args);
        log(ev.eventName, line);
        appendFileSync(OUT, JSON.stringify({ seenAt: new Date().toISOString(), vault: vaultAddress(), block: l.blockNumber, tx: l.transactionHash, event: ev.eventName, args: ev.args }, (k, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
        if (ALERT.has(ev.eventName)) await alert(`Epoch vault · ${ev.eventName}\n${line}`);
      }
      from = to + 1n;
      if (to < head) continue; // still catching up: next chunk right away
    }
  } catch (e) {
    log("watch", `rpc error: ${revertName(e)}`);
  }
  await sleep(2_000);
}
