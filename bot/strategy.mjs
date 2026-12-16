// Strategy hook. A strategy only decides WHAT to trade. The replica handles epoch, nonce, min-out and gating.
// decide(ctx) -> [{ isBuy, amountIn, slipBps? }]
//
// Oracle decimals are assumed to be 8 (Chainlink USD feeds); the replica reads token decimals itself.

export const strategies = {
  /// Holds the lease, never trades. The default, and the only one allowed on mainnet without an explicit opt-in.
  none: { decide: async () => [] },

  /// Testnet demo: alternate a small sell and buy every PINGPONG_EVERY blocks so the dashboard shows OrderSent.
  pingpong: (() => {
    let lastAt = 0n;
    let sell = true;
    const every = BigInt(process.env.PINGPONG_EVERY || 50);
    return {
      decide: async ({ now }) => {
        if (now - lastAt < every) return [];
        lastAt = now;
        sell = !sell;
        return [sell ? { isBuy: false, amountIn: 10n ** 16n } : { isBuy: true, amountIn: 15_000_000n }]; // 0.01 risk / 15 quote
      },
    };
  })(),
};
