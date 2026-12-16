// Tops up rook, brann and wren with gas from the deployer. Shows the plan; sends only with --yes.
//   node fund.mjs              # plan only
//   node fund.mjs --yes        # send
import { parseEther, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { pub, wallet, need, NETWORK, log } from "./lib.mjs";

const EACH = parseEther(process.env.GAS_TOPUP_ETH || "0.0005"); // ~25k simple txs at today's 0.02 gwei
const w = wallet(need("PRIVATE_KEY"));
const targets = ["ROOK_KEY", "BRANN_KEY", "WREN_KEY"].map((k) => [k.replace("_KEY", "").toLowerCase(), privateKeyToAccount(need(k)).address]);

const bal = await pub.getBalance({ address: w.account.address });
log("fund", `${NETWORK} · deployer ${w.account.address} has ${formatEther(bal)} ETH`);
for (const [n, a] of targets) log("fund", `  ${n.padEnd(6)} ${a} has ${formatEther(await pub.getBalance({ address: a }))} ETH → +${formatEther(EACH)}`);

if (!process.argv.includes("--yes")) {
  log("fund", "plan only. Re-run with --yes to send.");
  process.exit(0);
}
for (const [n, a] of targets) {
  const hash = await w.sendTransaction({ to: a, value: EACH });
  await pub.waitForTransactionReceipt({ hash });
  log("fund", `sent ${formatEther(EACH)} ETH to ${n} · ${hash}`);
}
