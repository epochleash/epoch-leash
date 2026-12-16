# Epoch Leash

**One wheel for every replica. Zero double orders.**

Leader lease + fencing + auto-brake for multi-replica trading bots, enforced by the contract that holds the funds.
If every replica dies, the vault brakes on its own: anyone can `poke()` it down to flat, step by step.

- Site: https://epochleash.xyz · X: https://x.com/Epochleash
- **Live on Robinhood Chain mainnet:** FencedVault [`0x1fE0bc0a3d850Ac2899b12409Fa158ab6ab81DB6`](https://robinhoodchain.blockscout.com/address/0x1fE0bc0a3d850Ac2899b12409Fa158ab6ab81DB6)
- Token: `$EPOCH` (launching on Pons). Always check the contract address on the site or X; other tokens share the ticker.

> Unaudited software that moves real money. The automatic unwind can realize losses. MIT, provided as is.
Target chain: **Robinhood Chain** (Arbitrum Orbit, chain id 4663, testnet 46630). Venue: Uniswap (synchronous swaps).

## Contracts (`src/`)
- `LeaderLease.sol`: `{holder, epoch, expiry}` in L2 blocks (`ArbSys.arbBlockNumber()` on Arbitrum chains), acquire after `expiry + D`, renew, release, timelocked replica add, instant removal that revokes the lease.
- `FencedVault.sol`: `order(epoch, nonce, …)` gated by holder + epoch + expiry + global nonce, plus oracle guardrails (notional cap, min-out floor). `poke()` sells toward `startSize × (1 − step·stepBps)` every K blocks once orphaned (`expiry + G`), and tips the keeper only when something sold.
- `adapters/UniswapV3Adapter.sol`: SwapRouter02 single-pool adapter. The vault re-checks fills from its own balance deltas.

## Tests
```
forge test                       # 38 unit + 9 invariants (A–I)
FOUNDRY_PROFILE=deep forge test  # long invariant run
```

## Dashboard (`ui/`)
```
node ui/serve.mjs   # http://localhost:5173
```
Demo mode simulates the contract rules in the browser. Paste a vault address (or `?vault=0x…`) to read a deployed vault live.

## Bots (`bot/`, Node + viem)
```
cd bot && npm install
node wallets.mjs                         # once: creates deployer / rook / brann / wren keys in ../.env (git-ignored), prints addresses
node fund.mjs [--yes]                    # deployer tops up the three bots with gas (plan only without --yes)
node replica.mjs --as rook               # replica A (run on one cloud)
node replica.mjs --as brann              # replica B (run on another)
node keeper.mjs                          # anyone; pokes every K blocks once orphaned
node watch.mjs                           # event log -> bot/events.jsonl, optional Telegram alerts
```
`.env` keys: `NETWORK` (mainnet|testnet|local), `RPC_URLS` (comma list; reads take the highest clock), `VAULT`,
`STRATEGY` (default `none`), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. On mainnet a trading strategy only runs with
`ALLOW_MAINNET_TRADING=yes`, set by the owner.

## Deploy
```
forge script script/Deploy.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast   # testnet (mock venue)
forge script script/Deploy.s.sol --rpc-url https://rpc.mainnet.chain.robinhood.com --broadcast   # mainnet (WETH/USDG, Uniswap, Chainlink)
RH_MAINNET_RPC=https://rpc.mainnet.chain.robinhood.com forge test --match-path "test/fork/*"     # fork tests on real mainnet state
```
Mainnet defaults: L=1800 (~3 min), D=20, G=1800, K=600 (~1 min), 20% per step, 1% slippage cap, 500 USDG per order.

## Time
The contracts never read wall-clock time: leases, grace, settle delay and unwind spacing are all counted in
Robinhood Chain L2 block numbers (`ArbSys.arbBlockNumber()`), so clock skew between replicas cannot matter.
Every human-facing timestamp the bots write (logs, `events.jsonl` `seenAt`) is ISO 8601 in UTC (`...Z`).

## Running the bots on a server

`bot/systemd/epochleash-rook.service` is the unit used in production: a dedicated `epochbot` user, the bot code in
`/opt/epochleash/bot`, a `/opt/epochleash/.env` (mode 600) holding only that host's key, `Restart=always` and a
160 MB memory cap. Copy it per role (`replica.mjs --as brann`, `keeper.mjs`, `watch.mjs`) and keep each replica on a
different host. `RENEW_AT_BPS=4000` renews when 40% of the lease is left: one renewal per ~1.1 lease instead of two.

Source for the vault and adapter is verified on Sourcify (exact match), which Blockscout reads.

## Trading plans

Each owner sets their own strategy as a JSON plan (hold, dca, twap, rebalance, grid, plus optional limits).
See [bot/plans/README.md](bot/plans/README.md). Check one with `node plan.mjs check <plan.json>` before running it.
