# Epoch Leash · after-launch posts for X (@Epochleash)

Post in order, about one a day. Media files sit next to this file with the same number.
Every caption is under 280 characters. Swap `[CA]` for the $EPOCH contract address once it exists.
Pin post 06 (the how-to video) to the profile.

---

## 01 · We're live (image) · `01-were-live.png`

We're live on Robinhood Chain.

Run your trading bot on two clouds. Only the holder of the newest epoch can trade, and if every bot dies the vault brakes on its own.

$EPOCH · CA: [CA]
epochleash.xyz

---

## 02 · Trading plans (image) · `02-plans.png`

New: your plan, your rules.

Every owner writes their own strategy as a plan, no code: Hold, DCA, TWAP, Rebalance or Grid, plus your own safety limits.

A plan can only make the bot more careful. The vault's limits always apply.

---

## 03 · Plan demo (video) · `03-plan-demo.mp4`

Fill in a plan, dry-run it, start the bot.

Here a rebalance plan sells WETH in small steps through the real Uniswap pool and stops right at its 30% target.

Build yours at epochleash.xyz/#plans

---

## 04 · Receipts (image) · `04-receipts.png`

Every claim, tested.

42 contract tests, 5/5 sabotaged contracts caught, a real failover on mainnet, a plan traded through the live pool on a fork, and source verified on Sourcify.

All of it is open: github.com/epochleash/epoch-leash

---

## 05 · Become a keeper (image) · `05-keeper.png`

Anyone can be Wren.

When every bot is down, the vault brakes on its own and whoever calls poke() earns a small tip per step. No sign-up, no permission.

node keeper.mjs

---

## 06 · How to use Epoch Leash (video, pin this) · `06-how-to-use.mp4`

How to use Epoch Leash, in 7 steps:

1 get the code
2 create wallets
3 deploy your vault
4 write your plan
5 dry run it
6 run two replicas
7 watch, keep a keeper

Docs: github.com/epochleash/epoch-leash

---

### Notes
- The contracts are unaudited. In replies, describe what the software does; don't promise returns or talk about price.
- Put the same CA in the bio, the pinned post and on epochleash.xyz so people can check they have the real token.
- Sources to edit and re-render: `ui/brand/after/` (shared styles in `ui/brand/launch/kit.css`).
