// Image posts for the "next 20" series. Index = post number. Videos (4, 10, 13, 16, 20) have their own files.
const POSTS = {
  1: { k: "The problem", h: "Two bots, one wallet,<br>one bad night.", sub: "You run your trading bot on two servers so it never goes down. Then the network blips, both think they're in charge, and the same order goes out twice.",
    cards: [["Server A", "Loses the network for 20 seconds, keeps its queue of orders.", "partition"], ["Server B", "Sees A go quiet and starts trading too.", "failover"], ["The wallet", "Gets both. Double size, double fees, no way to undo.", "double order"]] },
  2: { k: "Why a lock is not enough", h: "A Redis lock<br>can't stop a trade.", sub: "Off-chain locks live next to the bot, not next to the money. A cut-off server can still fire at the exchange.",
    vs: [["Lock in Redis / etcd", ["The bot asks the lock, then trades on its own", "A partitioned bot never hears it lost the lock", "Late orders still reach the venue"]], ["Lease in the vault", ["The vault that holds the funds checks the epoch", "A stale bot's order reverts on-chain: NotHolder()", "No trust in the bot needed"]]] },
  3: { k: "Glossary", h: "Four words to know.", cards: [["Lease", "The right to trade for L blocks. Renewed by the holder, taken over only after it expires.", "who steers"], ["Epoch", "A number that goes up every time the lease changes hands. Orders must carry the current one.", "which turn"], ["Fence", "The vault rejects any order from an old epoch. Late orders never reach the pool.", "the guard"], ["Auto-brake", "No holder past the grace period? The vault sells down 20% per step until flat.", "the safety net"]] },
  5: { k: "Meet the crew · Rook", h: "Rook steers.", ch: "rook", sub: "Replica A. Holds the baton, renews the lease every so often, and sends the orders your plan asks for. If Rook goes quiet, it simply stops being in charge.",
    cards: [["Holds", "the current epoch"], ["Renews", "before the lease runs out"], ["Stops", "sending orders near expiry, before the vault has to refuse"]], bodyTop: 650 },
  6: { k: "Meet the crew · Brann", h: "Brann waits.", ch: "brann", sub: "Replica B, on another cloud. Reads the lease for free every block and takes the baton the moment Rook's lease has expired and settled.",
    cards: [["Costs", "nothing while waiting: reads only"], ["Takes over", "after expiry + settle delay D"], ["Proves", "it saw the latest state before it trades"]], bodyTop: 650 },
  7: { k: "Meet the crew · Wren", h: "Wren watches.", ch: "wren", sub: "The keeper. Anyone can run one. When no bot holds the lease past the grace period, Wren calls poke() and the vault brakes one step, paying a small tip.",
    cards: [["Checks", "isOrphan() every block"], ["Calls", "poke() once every K blocks"], ["Earns", "a 0.5 USDG tip per step"]], bodyTop: 650 },
  8: { k: "Meet the crew · Odessa", h: "Odessa holds the keys.", ch: "odessa", sub: "The owner. The only one who can withdraw, add or remove replicas, and hand ownership on. Replicas can trade, never drain.",
    cards: [["Withdraws", "the only role that can"], ["Adds replicas", "behind a timelock"], ["Removes", "a replica and ends its lease at once"]], bodyTop: 650 },
  9: { k: "Plan of the week · DCA", h: "Buy a little, often.", bodyTop: 330, sub: "A DCA plan buys or sells a fixed amount on a schedule. Add a price filter and a total cap, and it stops by itself.",
    json: `{
  "type": "dca",
  "side": "buy",
  "amount": 10,
  "every": "1h",
  "onlyBelow": 1500,
  "maxTotal": 300,
  "limits": {
    "maxOrdersPerHour": 2,
    "minQuoteReserve": 20
  }
}`, notes: [["10 USDG an hour", "only while WETH is under 1,500"], ["Stops at 300 USDG", "the plan remembers what it spent"], ["Keeps 20 USDG", "never spends the reserve"]] },
  11: { k: "Plan of the week · Rebalance", h: "Hold a target, not a guess.", bodyTop: 330, sub: "Rebalance keeps a set share of the vault in WETH and only trades when the mix drifts outside the band.",
    json: `{
  "type": "rebalance",
  "targetRiskPct": 50,
  "bandPct": 5,
  "maxOrder": 100,
  "every": "30m",
  "limits": {
    "slippageBps": 50
  }
}`, notes: [["Target 50%", "of vault value in WETH"], ["Band ±5%", "between 45% and 55% it does nothing"], ["100 USDG max", "per order, so it moves in small steps"]] },
  12: { k: "Safety limits", h: "Seven ways to say<br>“not like that”.", sub: "Optional limits on any plan. They can only make the bot more careful than the vault already is.",
    cards: [["slippageBps", "Worst price you accept, under the vault's 1% cap."], ["maxOrder", "Largest single order."], ["maxOrdersPerHour", "A ceiling on activity."], ["minQuoteReserve", "USDG the plan never spends."], ["minRiskReserve", "WETH the plan never sells."], ["pauseIfPriceBelow / Above", "Sit out wild moves."]], bodyTop: 360 },
  14: { k: "If a bot key leaks", h: "What a stolen key<br>can't do.", sub: "Bot keys live on servers, and servers get breached. So the vault assumes one will be.",
    vs: [["It can't", ["Withdraw a single token", "Trade more than 500 USDG per order", "Trade more than 1% off the oracle price", "Keep trading after the owner removes it"]], ["It can, at most", ["Trade inside those limits while it holds the lease", "Then the owner calls removeReplica()", "The lease ends in that same block"]]] },
  15: { k: "Blocks, not clocks", h: "Your server's clock<br>doesn't matter.", sub: "Every lease, grace period and brake step is counted in Robinhood Chain blocks. A server with a wrong clock can't stretch its turn.",
    cards: [["Lease", "1,800 blocks, about 3 minutes", "L"], ["Settle delay", "20 blocks, about 2 seconds", "D"], ["Grace", "1,800 blocks before auto-brake", "G"], ["Brake step", "every 600 blocks, about 1 minute", "K"]] },
  17: { k: "Open source", h: "Read every line.", sub: "github.com/epochleash/epoch-leash, MIT licensed.",
    cards: [["src/", "LeaderLease and FencedVault: the lease, the fence and the brake.", "contracts"], ["test/", "Unit tests, invariant fuzzing and mainnet fork tests.", "proof"], ["bot/", "Replicas, keeper, watcher and the plan engine.", "Node + viem"], ["ui/", "The dashboard at epochleash.xyz.", "web"]] },
  18: { k: "FAQ", h: "Questions we get.", bodyTop: 300,
    qa: [["Do I need to code?", "No. Pick a plan in the builder, download the JSON, run the bot with it."], ["Who holds my funds?", "Your own vault. Only the owner wallet can withdraw."], ["What if both my bots die?", "After the grace period the vault brakes 20% per step until flat. Anyone can trigger it."], ["Is it audited?", "Not yet. It is tested and open source, but use small amounts until an external audit."]] },
  19: { k: "Join in", h: "Three ways to help.", sub: "No permission needed for any of them.",
    cards: [["Run a keeper", "node keeper.mjs. Earn a tip whenever a vault needs braking.", "earn"], ["Try it on testnet", "Deploy a vault with mock tokens and break things on purpose.", "learn"], ["Read the code", "Find a bug, open an issue. Every report makes it safer.", "build"]] },
};
