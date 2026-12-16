# Epoch Leash · pre-launch posts for X (@Epochleash)

Post in order, one or two a day. Media files sit next to this file with the same number.
All captions are under 280 characters. Swap `[CA]` for the $EPOCH contract address once it exists.

---

## 01 · Teaser (image) · `01-teaser.png`

Your bots, on a leash.

Run your trading bot on two clouds. Only one of them can ever touch the funds.

Something is coming to Robinhood Chain.

epochleash.xyz

---

## 02 · Leader lease (image) · `02-leader-lease.png`

Two bots, one vault, zero double orders.

Replicas race for an on-chain lease. Only the holder of the newest epoch can trade. The rest stand by and read for free.

Leases are counted in L2 blocks, so a skewed clock can't fool it.

---

## 03 · Epoch fencing (video) · `03-fencing.mp4`

The scariest bug in multi-cloud trading: the old leader wakes up and fires one more order.

With Epoch Leash the vault checks the epoch itself. A late order from epoch 1 reverts: NotHolder().

No Redis lock. No trust. The venue says no.

---

## 04 · Auto-brake (video) · `04-auto-brake.mp4`

What if every bot dies at 3am?

The lease runs out, grace passes, and the vault brakes on its own: 20% per step, oracle-bounded, reduce-only, until flat.

Anyone can poke() it, and gets a small tip for doing so.

---

## 05 · Meet the crew (image) · `05-crew.png`

Meet the crew.

Rook steers.
Brann waits on another cloud.
Wren watches and hits the brakes.
Odessa holds the keys, the only one who can withdraw.

A leaked bot key can trade under a cap. It can never drain the vault.

---

## 06 · Live on mainnet (video) · `06-mainnet.mp4`

Epoch Leash is live on Robinhood Chain mainnet.

42 tests, 32,768 fuzzed calls per invariant, 5/5 sabotaged contracts caught, failover proven on mainnet.

Code: github.com/epochleash/epoch-leash
$EPOCH soon on Pons · CA: [CA]

(The vault address is shown in the video; reply to this post with it if people ask.)

---

### Notes
- The contract is unaudited. Don't promise returns or price in replies; describe what the software does.
- Before post 06 goes up with a CA, put the same CA in the X bio and on epochleash.xyz so people can check it.
- Sources for the media (to edit and re-render) are in `ui/brand/launch/`.
