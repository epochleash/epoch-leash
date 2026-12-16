// Epoch keeper. Anyone can run this:   node keeper.mjs        (key from WREN_KEY, or --key-env NAME)
// Watches isOrphan(); once orphaned, calls poke() every K blocks until the position is flat.
import { read, send, wallet, clockMax, config, revertName, log, sleep, need } from "./lib.mjs";

const keyEnv = process.argv.includes("--key-env") ? process.argv[process.argv.indexOf("--key-env") + 1] : "WREN_KEY";
const w = wallet(need(keyEnv));
const cfg = await config();
log("keeper", `${w.account.address} · K=${cfg.K} · ${cfg.steps} steps of ${Number(cfg.stepBps) / 100}%`);

let busy = false;
let lastStatus = "";

async function tick() {
  if (busy) return;
  const now = await clockMax();
  if (!(await read("isOrphan"))) {
    if (lastStatus !== "armed") log("keeper", "armed: lease is held or within grace");
    lastStatus = "armed";
    return;
  }
  const [startBlock, lastPokeBlock, step] = await read("orphan");
  const [risk] = await read("balances");
  if (startBlock !== 0n && (risk === 0n || Number(step) >= Number(cfg.steps))) {
    if (lastStatus !== "flat") log("keeper", `flat after ${step} steps; nothing to do`);
    lastStatus = "flat";
    return;
  }
  const next = startBlock === 0n ? now : lastPokeBlock + cfg.K;
  if (now < next) {
    lastStatus = "waiting";
    return;
  }
  busy = true;
  try {
    // generous gas: the vault refuses a poke with less than MIN_POKE_GAS left before the swap
    const { hash, receipt } = await send(w, "poke", [], { gas: 1_500_000n });
    log("keeper", `poke step ${Number(step) + 1} · gas ${receipt.gasUsed} · ${hash}`);
    lastStatus = "poked";
  } catch (e) {
    const why = revertName(e);
    if (!/PokeTooSoon|NotOrphan/.test(why)) log("keeper", `poke failed: ${why}`);
  } finally {
    busy = false;
  }
}

for (;;) {
  try {
    await tick();
  } catch (e) {
    log("keeper", `rpc error: ${revertName(e)}`);
  }
  await sleep(Number(process.env.POLL_MS || 500));
}
