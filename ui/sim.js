// In-browser simulation of FencedVault. Same rules as the Solidity contract, so the demo shows exactly
// what the contract would accept or reject. Block-based; no wall-clock logic.

export const SIM_CFG = { L: 20, G: 10, D: 3, K: 5, stepBps: 2000, slipBps: 100, tip: 1 };

const ADDR = {
  A: "0xA11cE0000000000000000000000000000000a11c",
  B: "0xB0b0000000000000000000000000000000000b0b",
  keeper: "0xKee9e70000000000000000000000000000000000",
};

export class Sim {
  constructor() { this.reset(); }

  reset() {
    this.cfg = { ...SIM_CFG, totalSteps: Math.ceil(10000 / SIM_CFG.stepBps) };
    this.block = 1000;
    this.lease = { holder: null, epoch: 0, expiry: 0 };
    this.lastNonce = 0;
    this.orphan = { startBlock: 0, lastPokeBlock: 0, step: 0, startSize: 0 };
    this.risk = 10; this.quote = 10000; this.price = 3000;
    this.events = [];
    this.marginHist = [];
    this.stats = { orders: 0, reverts: 0, dupes: 0, pokes: 0, renews: 0, acquires: 0, longestGap: 0 };
    this.gapStart = null;
    this.replicas = [
      { id: "A", label: "Rook", cloud: "AWS · ap-southeast-1", addr: ADDR.A, status: "up", orders: 0, renews: 0, queued: null },
      { id: "B", label: "Brann", cloud: "Hetzner · fsn1", addr: ADDR.B, status: "up", orders: 0, renews: 0, queued: null },
    ];
    this.keeperUp = true;
    this.auto = true;
    this.phase = 0;
    this.log("info", "Deploy", `Vault deployed. L=${this.cfg.L} G=${this.cfg.G} D=${this.cfg.D} K=${this.cfg.K}`);
  }

  // ------------------------------------------------------------ contract rules

  isOrphan() { return this.lease.epoch !== 0 && this.block > this.lease.expiry + this.cfg.G; }
  leaseLive() { return this.lease.epoch !== 0 && this.block <= this.lease.expiry; }
  stateHash() { return `h(${this.lease.epoch},${this.lastNonce},${this.orphan.step},${this.orphan.startBlock})`; }

  acquire(r, hash) {
    if (this.lease.epoch !== 0 && this.block < this.lease.expiry + this.cfg.D + 1) return this.revert(r, "LeaseNotSettled");
    if (hash !== this.stateHash()) return this.revert(r, "StaleState");
    const wasOrphan = this.orphan.startBlock !== 0;
    this.lease = { holder: r.addr, epoch: this.lease.epoch + 1, expiry: this.block + this.cfg.L };
    this.stats.acquires++;
    if (this.gapStart !== null) {
      this.stats.longestGap = Math.max(this.stats.longestGap, this.block - this.gapStart);
      this.gapStart = null;
    }
    this.log("ok", "Acquired", `${r.label} holds the baton · epoch ${this.lease.epoch} · expiry #${this.lease.expiry}`);
    if (wasOrphan) {
      this.orphan = { startBlock: 0, lastPokeBlock: 0, step: 0, startSize: 0 };
      this.log("ok", "OrphanCleared", `stateHash matched, orphan mode cleared`);
    }
    return true;
  }

  checkHolder(r, epoch) {
    if (r.addr !== this.lease.holder) return "NotHolder";
    if (epoch !== this.lease.epoch) return "StaleEpoch";
    if (this.block > this.lease.expiry) return "LeaseExpired";
    return null;
  }

  renew(r, epoch) {
    const e = this.checkHolder(r, epoch);
    if (e) return this.revert(r, e);
    this.marginHist.push(this.lease.expiry - this.block);
    this.lease.expiry = this.block + this.cfg.L;
    r.renews++; this.stats.renews++;
    this.log("dim", "Renewed", `${r.label} renew · expiry #${this.lease.expiry}`);
    return true;
  }

  order(r, epoch, nonce, isBuy, amt) {
    const e = this.checkHolder(r, epoch);
    if (e) { this.stats.reverts++; return this.revert(r, e, `order epoch ${epoch}`); }
    if (nonce <= this.lastNonce) { this.stats.reverts++; return this.revert(r, "BadNonce"); }
    this.lastNonce = nonce;
    const fill = this.price * (1 - 0.0015);
    if (isBuy) {
      const q = Math.min(amt * this.price, this.quote);
      this.quote -= q; this.risk += q / fill;
    } else {
      const s = Math.min(amt, this.risk);
      this.risk -= s; this.quote += s * fill;
    }
    r.orders++; this.stats.orders++;
    const cloid = `(${epoch}<<64)|${nonce}`;
    this.log("info", "OrderSent", `${r.label} ${isBuy ? "buy" : "sell"} ${amt.toFixed(2)} WETH · cloid ${cloid}`);
    return true;
  }

  poke(who = "Wren") {
    if (!this.isOrphan()) return false;
    const o = this.orphan;
    if (o.startBlock === 0) {
      o.startBlock = this.block; o.startSize = this.risk;
      this.log("warn", "Orphaned", `No leader for > G blocks. Unwind starts from ${this.risk.toFixed(3)} WETH`);
    } else if (this.block < o.lastPokeBlock + this.cfg.K) return false;
    o.step++; o.lastPokeBlock = this.block;
    const cut = o.step * this.cfg.stepBps;
    const target = cut >= 10000 ? 0 : o.startSize * (10000 - cut) / 10000;
    let sold = 0;
    if (this.risk > target + 1e-12) {
      sold = this.risk - target;
      this.risk = target; this.quote += sold * this.price * (1 - 0.003);
      this.quote -= this.cfg.tip;
    }
    this.stats.pokes++;
    this.log("warn", "Poked", `${who} poke step ${o.step}/${this.cfg.totalSteps} · sold ${sold.toFixed(3)} → left ${this.risk.toFixed(3)} WETH${sold ? " · tip 1 USDG" : ""}`);
    return true;
  }

  revert(r, reason, what = "") {
    this.log("bad", "Revert", `${r.label}${what ? " " + what : ""} → ${reason}`);
    return false;
  }

  log(tone, kind, text) {
    this.events.unshift({ block: this.block, tone, kind, text });
    if (this.events.length > 300) this.events.pop();
  }

  // ------------------------------------------------------------ replica SDK behaviour

  stepReplica(r) {
    if (r.status === "down") return;
    const L = this.lease;
    const iAmHolder = L.holder === r.addr && this.block <= L.expiry;

    if (r.status === "partitioned") {
      // Its txs don't land. It keeps believing it's the leader and queues an order with its old epoch.
      if (iAmHolder || (L.holder === r.addr && !r.queued)) {
        if (!r.queued && Math.random() < 0.5) {
          r.queued = { epoch: L.epoch, nonce: this.lastNonce + 1 };
        }
      }
      return;
    }

    if (iAmHolder) {
      // Safety margin: stop trading locally when close to expiry, renew at L/2.
      if (L.expiry - this.block <= this.cfg.L / 2) this.renew(r, L.epoch);
      else if (Math.random() < 0.35) {
        const wantBuy = this.risk < 8 ? true : this.risk > 12 ? false : Math.random() < 0.5;
        this.order(r, L.epoch, this.lastNonce + 1, wantBuy, +(0.2 + Math.random() * 0.8).toFixed(2));
      }
      return;
    }

    // Standby: free reads. Step up when the previous lease is settled (or orphaned).
    const settled = L.epoch === 0 || this.block >= L.expiry + this.cfg.D + 1;
    if (settled) this.acquire(r, this.stateHash());
  }

  setStatus(id, status) {
    const r = this.replicas.find((x) => x.id === id);
    if (!r || r.status === status) return;
    const prev = r.status;
    r.status = status;
    if (status === "partitioned") this.log("bad", "Chaos", `${r.label} partitioned (iptables DROP to RPC)`);
    if (status === "down") this.log("bad", "Chaos", `${r.label} kill -9`);
    if (status === "up") {
      this.log("info", "Chaos", `${r.label} ${prev === "partitioned" ? "reconnected" : "back up"}`);
      if (r.queued) {
        // The late tx from the old epoch finally lands, and the fence rejects it.
        const q = r.queued; r.queued = null;
        this.order(r, q.epoch, q.nonce, false, 0.5);
      }
    }
  }

  // ------------------------------------------------------------ demo script

  script() {
    const p = this.phase;
    const S = (id, s) => this.setStatus(id, s);
    const holder = this.replicas.find((r) => r.addr === this.lease.holder);
    if (p === 45 && holder) S(holder.id, "partitioned");
    if (p === 95) this.replicas.forEach((r) => r.status === "partitioned" && S(r.id, "up"));
    if (p === 125) this.replicas.forEach((r) => S(r.id, "down"));
    if (p === 205) S(this.replicas[0].id, "up");
    if (p === 230) S(this.replicas[1].id, "up");
    if (p >= 300) this.phase = 0;
  }

  tick() {
    this.block++;
    this.phase++;
    this.price = Math.max(500, this.price * (1 + (Math.random() - 0.5) * 0.004));
    if (this.auto) this.script();
    const order = Math.random() < 0.5 ? this.replicas : [...this.replicas].reverse(); // same-block race
    order.forEach((r) => this.stepReplica(r));
    if (this.keeperUp && this.isOrphan()) this.poke();
    if (!this.leaseLive() && this.lease.epoch !== 0 && this.gapStart === null) this.gapStart = this.lease.expiry + 1;
  }

  snapshot() {
    return {
      mode: "demo",
      block: this.block,
      lease: { ...this.lease },
      cfg: this.cfg,
      lastNonce: this.lastNonce,
      isOrphan: this.isOrphan(),
      orphan: { ...this.orphan },
      balances: { risk: this.risk, quote: this.quote },
      symbols: { risk: "WETH", quote: "USDG" },
      price: this.price,
      replicas: this.replicas.map((r) => ({ ...r })),
      events: this.events,
      marginHist: this.marginHist.slice(-60),
      stats: { ...this.stats },
    };
  }
}
