# Epoch Leash · next 20 posts for X (@Epochleash)

One a day, in order. The arc: the problem (01-04), the crew (05-08), plans (09-13), safety (14-16), open source and community (17-19), recap (20).
Media: `NN.png` (image) or `NN.mp4` (video) next to this file. Every caption is under 280 characters.

---

## 01 · The problem (image)

You run your bot on two servers so it never goes down.

Then the network blips, both think they're in charge, and the same order goes out twice.

That's the bug Epoch Leash exists to kill.

## 02 · Why a lock is not enough (image)

"Just use a Redis lock."

A lock lives next to the bot, not next to the money. A cut-off server never hears it lost the lock and still trades.

Epoch Leash puts the lease in the vault that holds the funds. Late orders revert.

## 03 · Glossary (image)

Four words to know:

Lease: the right to trade for a set number of blocks
Epoch: goes up every time the lease changes hands
Fence: orders from an old epoch revert
Auto-brake: no holder? the vault sells down 20% per step

## 04 · What happens at 3am (video)

Your server dies at 3am. Here is the next 3 minutes:

the lease runs out, the backup takes the baton about two seconds later, and when the old bot wakes up its order bounces off the vault.

No alert. No human. No double order.

## 05 · Rook (image)

Meet Rook 🏰

Replica A. Holds the baton, renews the lease and sends the orders your plan asks for.

Near the end of its lease Rook stops trading on its own, before the vault ever has to say no.

## 06 · Brann (image)

Meet Brann 🌙

Replica B, on another cloud. Reads the lease every block for free and takes over the moment Rook's lease has expired and settled.

Before it trades, it has to prove it saw the latest state.

## 07 · Wren (image)

Meet Wren 🐦

The keeper, and anyone can be Wren. When no bot holds the lease past the grace period, Wren calls poke() and the vault brakes one step.

0.5 USDG tip per step. No sign-up.

## 08 · Odessa (image)

Meet Odessa 👑

The owner. The only one who can withdraw, add replicas (behind a timelock) or remove one, which ends its lease in the same block.

Bots can trade. Only Odessa can take money out.

## 09 · Plan of the week: DCA (image)

Plan of the week: DCA.

Buy 10 USDG of WETH every hour, only while it's under 1,500, stop at 300 USDG, never touch the last 20.

Ten lines of JSON. No code. Build yours at epochleash.xyz/#plans

## 10 · Grid explained (video)

Grid plans, explained.

Pick a range and a number of levels. When the price falls through a level the bot buys; when it rises through one it sells.

Same rules every time, whatever the mood of the market. (Simulated price path.)

## 11 · Plan of the week: Rebalance (image)

Plan of the week: Rebalance.

Keep 50% of the vault in WETH. Between 45% and 55% it does nothing. Outside the band it trades back in steps of at most 100 USDG.

## 12 · Safety limits (image)

Seven optional limits for any plan:

max slippage, max order, max orders per hour, a USDG reserve, a WETH reserve, and pause above or below a price.

They can only make the bot more careful than the vault already is.

## 13 · Dry run (video)

Never run a plan blind.

node plan.mjs check reads your real vault and prints the next order without sending anything. A typo is an error, never a silent change to your plan.

## 14 · If a bot key leaks (image)

Assume a bot server gets breached. What can the stolen key do?

It can't withdraw. It can't trade more than 500 USDG per order or more than 1% off the oracle. And the owner can end its lease in one transaction.

## 15 · Blocks, not clocks (image)

Your server's clock doesn't matter.

Leases, grace periods and brake steps are counted in Robinhood Chain blocks, so a server with a wrong clock can't stretch its turn.

Our logs are all in UTC.

## 16 · Auto-brake, step by step (video)

How the auto-brake works:

each poke() sells toward a target 20% lower than the last. If a step only half-fills, the next one catches up to its own target.

Reduce-only, oracle-bounded, one step about every minute.

## 17 · Open source (image)

Read every line.

Contracts, tests, bots, plan engine and dashboard are all open source and MIT licensed:

github.com/epochleash/epoch-leash

## 18 · FAQ (image)

Questions we get:

Need to code? No, use the plan builder.
Who holds the funds? Your own vault.
Both bots die? The vault brakes itself.
Audited? Not yet. Tested and open, but use small amounts for now.

## 19 · Join in (image)

Three ways to help, no permission needed:

1 run a keeper and earn tips
2 deploy on testnet and try to break it
3 read the code and open issues

Every bug found now is one less later.

## 20 · Recap (video)

Epoch Leash in one place:

leader lease, epoch fencing, auto-brake, open keepers, your own plans, and guardrails a leaked key can't get past.

Your bots, on a leash.
epochleash.xyz · $EPOCH

---

### Notes
- The contracts are unaudited. In replies, explain what the software does; don't promise returns or talk about price.
- 10 uses a simulated price path, as the caption says. All other numbers come from the real contracts and tests.
- Sources: `ui/brand/next/` (images come from `posts.js` + `post.html`, videos are the numbered HTML files).
