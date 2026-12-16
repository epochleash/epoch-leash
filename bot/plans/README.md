# Trading plans

Every vault owner writes their own plan as a JSON file. No code. The bot reads it, the vault still enforces its own
hard limits (lease, epoch fencing, notional cap, oracle slippage, owner-only withdraw), so a plan can only make the
bot more careful, never less.

```bash
node plan.mjs types                          # every plan type and field
node plan.mjs check plans/dca-buy.json       # validate + dry run against your vault (read-only, sends nothing)
node replica.mjs --as rook --plan plans/dca-buy.json
```

On mainnet any plan other than `hold` also needs `ALLOW_MAINNET_TRADING=yes` in `.env`, set by you.
Both replicas should run the same plan file.

| type | what it does | fields |
|---|---|---|
| `hold` | holds the lease, never trades | none |
| `dca` | buys or sells a fixed amount on a schedule | `side`, `amount`, `every` · optional `maxTotal`, `onlyBelow`, `onlyAbove` |
| `twap` | splits one big order into equal slices | `side`, `total`, `slices`, `every` |
| `rebalance` | keeps a target share of the vault in the risk token | `targetRiskPct`, `every` · optional `bandPct` (5), `maxOrder` |
| `grid` | buys when price falls through a level, sells when it rises through one | `lower`, `upper`, `levels`, `orderSize`, `every` |

Optional `limits` for any type: `slippageBps`, `maxOrder`, `maxOrdersPerHour`, `minQuoteReserve`, `minRiskReserve`,
`pauseIfPriceBelow`, `pauseIfPriceAbove`.

Units: buys are in the quote token (USDG), sells in the risk token (WETH), prices in quote per risk.
`every` is real time in UTC (`30s`, `5m`, `1h`, `1d`), converted to L2 blocks from the chain's measured block rate;
use `everyBlocks` to count blocks directly. Unknown fields are an error, so a typo never silently changes a plan.

Plans keep their progress (DCA total, TWAP slices left, grid level) in memory: restarting a bot restarts the plan.
The dashboard at epochleash.xyz has a plan builder that writes this JSON for you.
