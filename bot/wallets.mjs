// Creates the bot wallets once and stores the keys in .env (git-ignored). Prints addresses only, never keys.
//   deployer  pays for deployment and tops up the others with gas
//   rook      replica A
//   brann     replica B
//   wren      keeper
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ROOT } from "./lib.mjs";

const envPath = join(ROOT, ".env");
let env = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
const has = (k) => new RegExp(`^${k}=0x[0-9a-fA-F]{64}\\s*$`, "m").test(env);
const get = (k) => env.match(new RegExp(`^${k}=(0x[0-9a-fA-F]{64})`, "m"))[1];

const roles = [["PRIVATE_KEY", "deployer"], ["ROOK_KEY", "rook (replica A)"], ["BRANN_KEY", "brann (replica B)"], ["WREN_KEY", "wren (keeper)"]];
let made = 0;
for (const [k] of roles) {
  if (!has(k)) {
    env += `${env && !env.endsWith("\n") ? "\n" : ""}${k}=${generatePrivateKey()}\n`;
    made++;
  }
}
if (made) writeFileSync(envPath, env, { mode: 0o600 });

const addr = Object.fromEntries(roles.map(([k, label]) => [label, privateKeyToAccount(get(k)).address]));
for (const [label, a] of Object.entries(addr)) console.log(`${label.padEnd(18)} ${a}`);

// keep REPLICAS in step with the replica keys, for the deploy script
const reps = `${addr["rook (replica A)"]},${addr["brann (replica B)"]}`;
env = /^REPLICAS=.*$/m.test(env) ? env.replace(/^REPLICAS=.*$/m, `REPLICAS=${reps}`) : env + `REPLICAS=${reps}\n`;
writeFileSync(envPath, env, { mode: 0o600 });
console.log(made ? `\n${made} new key(s) written to .env` : "\nkeys already existed; nothing new written");
