import { Sim } from "./sim.js";

const DUMMY = document.createElement("div");
const $ = (id) => document.getElementById(id) || DUMMY;
const DEFAULT_RPC = "https://rpc.mainnet.chain.robinhood.com";
const LIVE_VAULT = "0x1fE0bc0a3d850Ac2899b12409Fa158ab6ab81DB6"; // Epoch Leash vault on Robinhood Chain mainnet
const LIVE_VAULT_BLOCK = 139410299n; // its deploy block: replay events from here so the replica list is complete
const RH_TESTNET = 4663; // mainnet (name kept for the wallet-switch code below)
// replicas are named characters, not "Replica 1/2": live mode hands these out in the order replicas appear
const CHARACTERS = ["Rook", "Brann", "Cyra", "Dorian", "Esme", "Fenn", "Ilse", "Juno"];

// ================================================================== 1:1 mockup layout
// Every [data-r="x,y,w,h"] is placed in the mockup's own pixel grid (2212 x 1659 per image), relative to its
// positioned parent. [data-fs] is a font size in the same units. Patches copy clean pixels of the same image
// over baked text: data-patch="x,y,w,h, sx,sy,sw,sh" (target box, then source box).

const U = (n) => `calc(${n} * var(--u))`;

function layoutStages() {
  document.querySelectorAll("[data-r]").forEach((el) => {
    const [x, y, w, h] = el.dataset.r.split(",").map(Number);
    el.style.left = U(x);
    el.style.top = U(y);
    if (w) el.style.width = U(w);
    if (h) el.style.height = U(h);
  });
  document.querySelectorAll("[data-fs]").forEach((el) => (el.style.fontSize = U(el.dataset.fs)));
  document.querySelectorAll(".stage").forEach((stage) => {
    const img = stage.dataset.img;
    stage.querySelectorAll("[data-patch]").forEach((el) => {
      const [x, y, w, h, sx, sy, sw, sh] = el.dataset.patch.split(",").map(Number);
      const kx = w / sw, ky = h / sh;
      Object.assign(el.style, {
        left: U(x), top: U(y), width: U(w), height: U(h),
        backgroundImage: `url(${img})`,
        backgroundSize: `${U(2212 * kx)} ${U(1659 * ky)}`,
        backgroundPosition: `${U(-sx * kx)} ${U(-sy * ky)}`,
      });
      el.style.setProperty("--f", U(Math.min(28, w / 5, h / 3)));
    });
  });
}

// ================================================================== helpers

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const fmt = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }) : "—");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Character marks (markfolio method): a constructed white mark centred over a crop of one of our own photos,
// tinted with the character's identity colour (a translucent gradient, so the photo grain still shows through).
const CHAR_MARKS = {
  Rook:   { mark: "rook",   photo: "bg-hero.jpg",       pos: "42% 22%", color: "#0d9488", palette: "rgba(45, 212, 191, .92), rgba(14, 116, 144, .9)" },
  Brann:  { mark: "brann",  photo: "bg-valley.jpg",     pos: "60% 35%", color: "#ea580c", palette: "rgba(251, 146, 60, .92), rgba(194, 65, 12, .9)" },
  Wren:   { mark: "wren",   photo: "bg-guarantees.jpg", pos: "30% 30%", color: "#2563eb", palette: "rgba(56, 189, 248, .9), rgba(37, 99, 235, .92)" },
  Odessa: { mark: "odessa", photo: "bg-cta.jpg",        pos: "75% 25%", color: "#7c3aed", palette: "rgba(192, 132, 252, .92), rgba(109, 40, 217, .92)" },
};
document.documentElement.style.cssText += Object.entries(CHAR_MARKS).map(([n, c]) => `--c-${n.toLowerCase()}:${c.color};`).join("");
const charColor = (name) => CHAR_MARKS[name]?.color;
const charByAddr = new Map([["keeper", "Wren"], ["owner", "Odessa"]]);
function charBg(name) {
  const c = CHAR_MARKS[name];
  return c && `url(./assets/chars/${c.mark}.svg) center / cover no-repeat`; // soft character icon
}

function avatarBg(addr) { return avatarStyle(addr).replace(/^background:/, "").replace(/;background-blend-mode:.*$/, ""); }

function avatarStyle(addr) {
  const bg = charBg(charByAddr.get(String(addr || "").toLowerCase()));
  if (bg) return `background:${bg}`;
  let h = 0;
  for (const c of String(addr || "x")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = h % 360, b = (a + 70 + (h >> 8) % 90) % 360;
  return `background:radial-gradient(circle at 30% 30%, hsl(${b} 80% 75%), transparent 55%), linear-gradient(135deg, hsl(${a} 55% 45%), hsl(${b} 60% 30%))`;
}

function labelOf(snap, addr) {
  const r = snap.replicas.find((x) => x.addr?.toLowerCase() === addr?.toLowerCase());
  return r ? r.label : short(addr);
}

// ================================================================== render

let lastEventKey = "";
let lastSnap = null;

function render(s) {
  for (const r of s.replicas) if (r.addr) charByAddr.set(r.addr.toLowerCase(), r.label);
  const { lease, cfg, block } = s;
  const live = lease.epoch !== 0 && block <= lease.expiry;
  const left = lease.expiry - block;
  const settleAt = lease.expiry + cfg.D + 1;
  const orphanAt = lease.expiry + cfg.G + 1;
  const holderLabel = lease.holder ? labelOf(s, lease.holder) : "—";

  // ---- hero
  $("heroEpoch").textContent = `E-${String(lease.epoch).padStart(3, "0")}`;
  $("livePill").textContent = s.isOrphan
    ? `Orphaned: unwind step ${s.orphan.step}/${cfg.totalSteps} · block #${block}`
    : live ? `Live: block #${block} · ${left} blocks left` : lease.epoch ? `Lease vacant: block #${block}` : `Live: block #${block} · waiting for a leader`;
  $("liveDot").className = `s-dot live ${s.isOrphan ? "red" : live ? "" : "amber"}`;
  $("holderAvatar").style.background = avatarBg(lease.holder);
  $("holderName").textContent = live ? holderLabel : s.isOrphan ? "Nobody (orphaned)" : lease.epoch ? "Vacant" : "—";
  $("holderRole").textContent = live ? `${short(lease.holder)} · expiry #${lease.expiry}` : lease.epoch ? `Last lease expired at #${lease.expiry}` : "No leader yet";
  $("holderHead").textContent = live ? "Baton holder" : s.isOrphan ? "Orphaned vault" : "Waiting period";
  $("holderQuote").textContent = live
    ? `"Only I can steer until block #${lease.expiry}. Every other epoch is rejected."`
    : s.isOrphan
      ? `"Nobody is steering. Anyone may poke() every ${cfg.K} blocks."`
      : block < settleAt
        ? `"Lease expired. Claimable in ${settleAt - block} more blocks (settle D)."`
        : `"The baton is free. First replica to ack the stateHash leads."`;
  drawSpark(s.marginHist, cfg.L);

  // ---- lease card
  $("leaseStatus").innerHTML = live
    ? `<span class="s-dot"></span><b class="ok">Active</b> · ${esc(holderLabel)} · epoch ${lease.epoch}`
    : s.isOrphan ? `<span class="s-dot red"></span><b class="bad">Braking</b> · no holder`
      : `<span class="s-dot amber"></span><b class="warn">Vacant</b> · ${block < settleAt ? "settle D" : "claimable"}`;
  $("leaseDesc").textContent = live
    ? `Renews at ≤ L/2 left. If the holder goes quiet: expires #${lease.expiry}, claimable #${settleAt}, orphaned #${orphanAt}.`
    : lease.epoch ? `Epoch ${lease.epoch} lease ended at #${lease.expiry}. Orders from that epoch now revert.` : "No replica has acquired yet. The vault can't trade.";
  const stage = !lease.epoch ? 0 : live ? 2 : 3;
  $("leaseFlow").innerHTML = ["acquire", "renew", "order", "expire/release"].map((t, i) =>
    `<span class="${i < stage || (live && i <= 2) ? "on" : ""}">${t}</span>`).join(`<span class="arrow">→</span>`);
  const pct = live ? Math.max(0, Math.min(100, (left / cfg.L) * 100)) : 0;
  $("leaseMeter").className = `s-meter ${pct < 25 ? "red" : pct < 50 ? "amber" : ""}`;
  $("leaseMeter").firstElementChild.style.width = `${pct}%`;
  $("leaseMetrics").innerHTML = `<span>${s.stats.acquires} handovers</span><span>${s.stats.renews} renews</span><span>longest gap ${s.stats.longestGap} blocks</span>`;

  // ---- vault card
  const { risk, quote } = s.balances;
  $("riskSym").textContent = s.symbols.risk;
  $("quoteSym").textContent = s.symbols.quote;
  $("riskBal").textContent = fmt(risk, 4);
  $("quoteBal").textContent = fmt(quote, 2);
  $("price").textContent = fmt(s.price, 2);
  $("nav").textContent = `${fmt(risk * s.price + quote, 0)} ${s.symbols.quote}`;
  $("vaultStatus").innerHTML = `<span class="s-dot ${s.isOrphan ? "red" : ""}"></span>${s.isOrphan ? "<b class='bad'>Unwinding</b>" : "<b class='ok'>Normal</b>"} · nonce ${s.lastNonce}`;
  $("vaultDesc").textContent = `${fmt(risk, 3)} ${s.symbols.risk} + ${fmt(quote, 0)} ${s.symbols.quote} · price ${fmt(s.price, 2)} · total ${fmt(risk * s.price + quote, 0)} ${s.symbols.quote}.`;
  $("vaultMetrics").innerHTML = `<span>${s.stats.orders} orders</span><span>replicas can't withdraw</span>`;

  // ---- orphan card
  const o = s.orphan;
  const toOrphan = orphanAt - block;
  $("orphanStatus").innerHTML = s.isOrphan
    ? `<span class="s-dot red"></span><b class="bad">Active</b> · step ${o.step}/${cfg.totalSteps}`
    : lease.epoch ? `<span class="s-dot ${live ? "" : "amber"}"></span><b class="${live ? "ok" : "warn"}">Armed</b> · ${toOrphan > 0 ? `in ${toOrphan} blocks if all go quiet` : "imminent"}`
      : `<span class="s-dot grey"></span><b>Inactive</b> · never had a leader`;
  $("orphanDesc").textContent = s.isOrphan
    ? `Unwinding from ${fmt(o.startSize, 3)} ${s.symbols.risk} since #${o.startBlock || block}. Target drops ${cfg.stepBps / 100}% every ${cfg.K} blocks.`
    : `Lease vacant > G=${cfg.G} blocks? Anyone may poke() and the vault sells ${s.symbols.risk} step by step until flat.`;
  $("orphanFlow").innerHTML = ["isOrphan()", "target −20%", "swap the gap", "tip"].map((t, i) =>
    `<span class="${s.isOrphan && i <= 2 ? "on" : ""}">${t}</span>`).join(`<span class="arrow">→</span>`);
  $("unwindSteps").innerHTML = Array.from({ length: cfg.totalSteps }, (_, i) =>
    `<i class="${i < o.step ? "done" : s.isOrphan && i === o.step ? "now" : ""}"></i>`).join("");
  const nextPoke = o.startBlock ? o.lastPokeBlock + cfg.K - block : 0;
  $("orphanMetrics").innerHTML = `<span>${s.stats.pokes} pokes</span><span>${s.isOrphan ? (nextPoke > 0 ? `next poke in ${nextPoke} blocks` : "poke available now") : `N = ${cfg.totalSteps} steps`}</span>`;
  $("pokeBtn").disabled = !(s.isOrphan && nextPoke <= 0) || (s.mode === "live" && !wallet);

  // ---- replicas
  const repRows = s.replicas.map((r) => {
    const isH = live && r.addr === lease.holder;
    const st = r.status === "up" ? (isH ? ["", "Holder"] : ["grey", "Standby"]) : r.status === "partitioned" ? ["amber", "Partitioned"] : ["red", "Down"];
    return `<div class="rep-row"><div class="l"><div class="avatar round" style="${avatarStyle(r.addr)}"></div><div><div style="font-weight:600">${esc(r.label)}</div><div class="muted" style="font-size:13px">${esc(r.cloud || short(r.addr))}</div></div></div><span class="status"><span class="s-dot ${st[0]}"></span>${st[1]}</span></div>`;
  }).join("");
  $("repList").innerHTML = repRows || `<p class="muted">No replicas seen in events yet.</p>`;
  const upN = s.replicas.filter((r) => r.status === "up").length;
  $("repDesc").textContent = s.replicas.map((r) => `${r.label}: ${live && r.addr === lease.holder ? "holds the baton" : r.status === "up" ? "standby" : r.status === "partitioned" ? "partitioned" : "down"}`).join(" · ") + ". Standby replicas only read, no gas spent.";
  $("repStatus").innerHTML = `<span class="s-dot ${upN ? "" : "red"}"></span><b class="${upN ? "ok" : "bad"}">${upN}/${s.replicas.length} up</b>`;
  $("repMetrics").innerHTML = `<span>${s.replicas.length} registered</span><span>adding replicas is timelocked</span>`;

  // ---- stat band
  $("sbEpoch").textContent = lease.epoch;
  $("sbNonce").textContent = s.lastNonce;
  $("sbReverts").textContent = s.stats.reverts;
  $("sbDupes").textContent = s.stats.dupes;

  // ---- leader profile + timeline
  const lp = live ? s.replicas.find((r) => r.addr === lease.holder) : null;
  $("lpAvatar").style.background = avatarBg(lease.holder);
  $("lpName").textContent = live ? holderLabel : s.isOrphan ? "Orphaned vault" : lease.epoch ? "Lease vacant" : "No leader yet";
  $("lpAddr").textContent = lease.holder ? `${short(lease.holder)} · ${lp?.cloud || "replica"}` : "—";
  $("lpBadges").innerHTML = (live ? `<span class="s-badge gold">✦ Baton holder</span>` : s.isOrphan ? `<span class="s-badge red">Braking</span>` : "")
    + `<span class="s-badge">Epoch ${lease.epoch}</span>`
    + (lp ? `<span class="s-badge">${lp.orders} orders</span><span class="s-badge">${lp.renews} renews</span>` : "")
    + `<span class="s-badge">Nonce ${s.lastNonce}</span>`;
  // parameters, each tinted with the timeline phase it governs (lease green, settle amber, grace grey, unwind red)
  $("cfgTools").innerHTML = [
    ["L", cfg.L, "blocks", "Lease length", "live"],
    ["D", cfg.D, "blocks", "Settle delay", "settle"],
    ["G", cfg.G, "blocks", "Grace before auto-brake", "grace"],
    ["K", cfg.K, "blocks", "Between pokes", "orphan"],
    ["Step", `${cfg.stepBps / 100}%`, "", "Unwind per poke", "orphan"],
    ["N", cfg.totalSteps, "steps", "To flat", "orphan"],
  ].map(([k, v, unit, label, tone]) => `<div class="pm pm-${tone}"><span class="pm-k">${k}</span><b>${v}<small>${unit}</small></b><span class="pm-l">${label}</span></div>`).join("");

  if (lease.epoch) {
    const start = lease.expiry - cfg.L;
    const end = orphanAt + cfg.K * 2;
    const span = end - start;
    const w = (a, b) => `${(((b - a) / span) * 100).toFixed(2)}%`;
    const segs = $("tl").children;
    segs[0].style.width = w(start, lease.expiry + 1);
    segs[1].style.width = w(lease.expiry + 1, settleAt);
    segs[2].style.width = w(settleAt, orphanAt);
    segs[3].style.width = w(orphanAt, end);
    const cur = $("tl").querySelector(".cursor");
    cur.style.left = `${Math.max(0, Math.min(100, ((block - start) / span) * 100))}%`;
    cur.dataset.label = `#${block}`;
    $("tlScale").innerHTML = `<span>#${start}</span><span>exp #${lease.expiry}</span><span>acq #${settleAt}</span><span>orphan #${orphanAt}</span>`;
  }
  $("tlTagL").textContent = `Epoch ${lease.epoch}: ${live ? holderLabel : "—"}`;
  $("tlTagR").textContent = `Status: ${live ? "running" : s.isOrphan ? "unwind" : lease.epoch ? "vacant" : "not started"}`;

  const others = s.replicas.filter((r) => !(live && r.addr === lease.holder));
  const keeperCard = { label: "Wren", role: "Keeper · anyone, earns a tip", addr: "keeper", line: `★ ${s.stats.pokes} pokes`, caps: ["P", "T"], cond: s.isOrphan ? "Unwind" : "Armed", title: s.isOrphan ? `Braking: step ${s.orphan.step}/${cfg.totalSteps}` : "Watches isOrphan() every block" };
  const ownerCard = { label: "Odessa", role: "Owner · multisig + timelock", addr: "owner", line: "★ the only one who can withdraw", caps: ["W", "+", "−"], cond: "Admin", title: "Adds replicas via timelock" };
  const repCard = (r) => ({ label: r.label, role: r.cloud || short(r.addr), addr: r.addr, line: `★ ${r.orders ?? 0} orders • ${r.renews ?? 0} renews`, caps: ["A", "R", "O"],
    cond: r.status === "up" ? "Standby" : r.status === "partitioned" ? "Partitioned" : "Down",
    title: r.status === "partitioned" ? (r.queued ? `Late epoch-${r.queued.epoch} order will revert` : "Can't reach the RPC") : r.status === "down" ? "Process killed" : "Reads the lease each block, free" });
  const cards = [...others.slice(0, 1).map(repCard), keeperCard, ownerCard];
  ["pc1", "pc2", "pc3"].forEach((id, i) => { const c = cards[i]; if (c) $(id).innerHTML = smallCard(c); });

  // ---- log
  const key = `${s.events.length}:${s.events[0]?.block}:${s.events[0]?.text}`;
  if (key !== lastEventKey) {
    lastEventKey = key;
    $("logBody").innerHTML = s.events.slice(0, 150).map((e) =>
      `<div class="log-row"><span class="b">#${e.block}</span><span class="k ${e.tone}">${esc(e.kind)}</span><span>${esc(e.text)}</span></div>`).join("");
    $("logCount").textContent = `${s.events.length} events`;
    const lines = s.events.slice(0, 14).map((e) =>
      `<div class="${e.tone === "bad" ? "r" : e.tone === "warn" ? "a" : e.tone === "dim" ? "d" : ""}">#${e.block} ${esc(e.kind)}</div>`).join("");
    document.querySelectorAll(".crt-live").forEach((el) => (el.innerHTML = `<div class="d">epoch@vault:~$ tail -f</div>${lines}`));
  }
  {
    const pct = Math.round((s.orphan.step / cfg.totalSteps) * 100);
    const scr = s.isOrphan ? `Unwind... ${Math.min(100, pct)}%` : live ? `Lease: ${left} blocks` : "Lease vacant";
    document.querySelectorAll(".crt-live2").forEach((el) => (el.innerHTML = `<div>Vault:</div><div class="d">Epoch</div><div style="margin-top:.7em">Status:</div><div class="${s.isOrphan ? "r" : live ? "" : "a"}">Epoch ${lease.epoch} · nonce ${s.lastNonce}</div><div style="margin-top:.7em">${scr}</div><div style="height:.35em;margin-top:.3em;background:rgba(255,255,255,.12);border-radius:9px"><div style="height:100%;width:${s.isOrphan ? pct : live ? Math.round((left / cfg.L) * 100) : 0}%;background:#4ade80;border-radius:9px"></div></div>`));
  }

  // ---- sim controls
  if (s.mode === "demo") {
    $("simReplicas").innerHTML = s.replicas.map((r) => `
      <div class="rep-row"><div class="l"><div class="avatar round" style="${avatarStyle(r.addr)}"></div><b>${esc(r.label)}</b></div>
        <div class="row" style="display:flex;gap:6px">
          ${["up", "partitioned", "down"].map((st) => `<button class="chip-btn ${r.status === st ? "on" : ""}" data-rep="${r.id}" data-st="${st}">${st === "up" ? "Up" : st === "partitioned" ? "Partition" : "Kill"}</button>`).join("")}
        </div></div>`).join("");
  }

  lastSnap = s;
  renderWidget(s);
  renderWs(s);
}

function drawSpark(hist, L) {
  const svg = $("spark");
  const pts = hist.length ? hist : [0];
  const n = Math.max(pts.length - 1, 1);
  const xy = pts.map((v, i) => [(i / n) * 300, 86 - (v / L) * 80]);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = xy[xy.length - 1];
  svg.innerHTML = `<defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(255,255,255,.18)"/><stop offset="1" stop-color="rgba(255,255,255,0)"/></linearGradient></defs>
    <path d="${d} L300 90 L0 90Z" fill="url(#sg)"/><path d="${d}" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="4" fill="#fff"/>`;
}

// ================================================================== demo mode

const sim = new Sim();
let timer = null;
let speed = 400;

function startDemo() {
  stopLive();
  setMode("demo");
  clearInterval(timer);
  timer = setInterval(() => { sim.tick(); render(sim.snapshot()); }, speed);
  render(sim.snapshot());
}

$("controls").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b || mode !== "demo") return;
  if (b.dataset.rep) {
    sim.auto = false;
    document.querySelector('[data-act="auto"]').classList.remove("on");
    sim.setStatus(b.dataset.rep, b.dataset.st);
    render(sim.snapshot());
    return;
  }
  const act = b.dataset.act;
  if (act === "auto") { sim.auto = !sim.auto; sim.phase = 0; b.classList.toggle("on", sim.auto); }
  if (act === "pause") {
    if (timer) { clearInterval(timer); timer = null; b.classList.add("on"); }
    else { b.classList.remove("on"); startDemo(); }
  }
  if (act === "fast") { speed = speed === 400 ? 100 : 400; b.classList.toggle("on", speed === 100); if (timer) startDemo(); }
  if (act === "killAll") { sim.auto = false; sim.replicas.forEach((r) => sim.setStatus(r.id, "down")); }
  if (act === "reviveAll") { sim.replicas.forEach((r) => sim.setStatus(r.id, "up")); }
  if (act === "reset") { sim.reset(); }
  if (["killAll", "reset"].includes(act)) document.querySelector('[data-act="auto"]').classList.toggle("on", sim.auto);
  render(sim.snapshot());
});

// ================================================================== live mode (viem)

const ABI_SRC = [
  "function clock() view returns (uint64)",
  "function currentLease() view returns (address holder, uint64 epoch, uint64 expiry)",
  "function isOrphan() view returns (bool)",
  "function orphan() view returns (uint64 startBlock, uint64 lastPokeBlock, uint32 step, uint256 startSize)",
  "function lastNonce() view returns (uint64)",
  "function balances() view returns (uint256 risk, uint256 quote)",
  "function oraclePrice() view returns (uint256)",
  "function LEASE_BLOCKS() view returns (uint64)",
  "function GRACE_BLOCKS() view returns (uint64)",
  "function SETTLE_BLOCKS() view returns (uint64)",
  "function UNWIND_INTERVAL() view returns (uint64)",
  "function STEP_BPS() view returns (uint16)",
  "function totalUnwindSteps() view returns (uint32)",
  "function RISK() view returns (address)",
  "function QUOTE() view returns (address)",
  "function ORACLE() view returns (address)",
  "function poke() returns (uint256 sold, uint256 received)",
  "event Acquired(address indexed holder, uint64 indexed epoch, uint64 expiry)",
  "event Renewed(address indexed holder, uint64 indexed epoch, uint64 expiry)",
  "event Released(address indexed holder, uint64 indexed epoch, uint64 atBlock)",
  "event ReplicaAdded(address indexed replica)",
  "event ReplicaRemoved(address indexed replica, bool leaseRevoked)",
  "event OrderSent(uint64 indexed epoch, uint64 indexed nonce, uint256 cloid, bool isBuy, uint256 spent, uint256 received)",
  "event Orphaned(uint64 atBlock, uint256 startSize)",
  "event Poked(address indexed keeper, uint32 step, uint256 target, uint256 sizeBefore, uint256 sold, uint256 received, uint256 tip)",
  "event UnwindSwapFailed(uint32 step, bytes reason)",
  "event OrphanCleared(uint64 indexed newEpoch)",
];
const ERC20 = ["function decimals() view returns (uint8)", "function symbol() view returns (string)"];
const FEED = ["function decimals() view returns (uint8)"];

let mode = "demo";
let viem = null, client = null, vaultAddr = null, abi = null, meta = null, liveTimer = null, wallet = null;
const liveState = { events: [], seen: new Set(), fromBlock: null, replicas: new Map(), marginHist: [], stats: { orders: 0, reverts: 0, dupes: 0, pokes: 0, renews: 0, acquires: 0, longestGap: 0 } };

async function loadViem() {
  if (!viem) viem = await import("https://esm.sh/viem@2.21.0");
  return viem;
}

function rpcUrl() { return localStorage.getItem("tk.rpc") || DEFAULT_RPC; }

async function startLive(addr) {
  const v = await loadViem();
  if (!v.isAddress(addr)) throw new Error("Invalid vault address.");
  client = v.createPublicClient({ transport: v.http(rpcUrl()) });
  abi = v.parseAbi(ABI_SRC);
  vaultAddr = v.getAddress(addr);
  const code = await client.getCode({ address: vaultAddr });
  if (!code || code === "0x") throw new Error("No contract at that address (check network/RPC).");
  const read = (functionName) => client.readContract({ address: vaultAddr, abi, functionName });
  const [L, G, D, K, stepBps, totalSteps, risk, quote, oracle] = await Promise.all(
    ["LEASE_BLOCKS", "GRACE_BLOCKS", "SETTLE_BLOCKS", "UNWIND_INTERVAL", "STEP_BPS", "totalUnwindSteps", "RISK", "QUOTE", "ORACLE"].map(read));
  const erc = v.parseAbi(ERC20);
  const [rDec, qDec, rSym, qSym, oDec] = await Promise.all([
    client.readContract({ address: risk, abi: erc, functionName: "decimals" }),
    client.readContract({ address: quote, abi: erc, functionName: "decimals" }),
    client.readContract({ address: risk, abi: erc, functionName: "symbol" }),
    client.readContract({ address: quote, abi: erc, functionName: "symbol" }),
    client.readContract({ address: oracle, abi: v.parseAbi(FEED), functionName: "decimals" }),
  ]);
  meta = { cfg: { L: +L.toString(), G: +G.toString(), D: +D.toString(), K: +K.toString(), stepBps: Number(stepBps), totalSteps: Number(totalSteps) }, rDec, qDec, oDec, rSym, qSym };
  localStorage.setItem("tk.vault", vaultAddr);
  history.replaceState(null, "", `?vault=${vaultAddr}`);
  clearInterval(timer); timer = null;
  setMode("live");
  await pollLive();
  liveTimer = setInterval(() => pollLive().catch(showErr), 2000);
}

function stopLive() { clearInterval(liveTimer); liveTimer = null; }

async function pollLive() {
  const v = viem;
  const read = (functionName) => client.readContract({ address: vaultAddr, abi, functionName });
  const [clk, lease, isOrphan, orphan, lastNonce, bal, price] = await Promise.all(
    ["clock", "currentLease", "isOrphan", "orphan", "lastNonce", "balances", "oraclePrice"].map((f) => read(f).catch(() => null)));
  const block = Number(clk);
  const head = await client.getBlockNumber();
  if (liveState.fromBlock === null) liveState.fromBlock = vaultAddr.toLowerCase() === LIVE_VAULT.toLowerCase() && head - LIVE_VAULT_BLOCK < 400000n ? LIVE_VAULT_BLOCK : head > 5000n ? head - 5000n : 0n;
  if (head >= liveState.fromBlock) {
    const logs = await client.getLogs({ address: vaultAddr, events: abi.filter((x) => x.type === "event"), fromBlock: liveState.fromBlock, toBlock: head });
    liveState.fromBlock = head + 1n;
    for (const lg of logs) ingest(lg);
  }
  const [holder, epoch, expiry] = lease;
  if (live(holder, expiry, block) && !liveState.replicas.has(holder.toLowerCase())) addRep(holder);
  const snap = {
    mode: "live",
    block,
    lease: { holder: Number(epoch) ? holder : null, epoch: Number(epoch), expiry: Number(expiry) },
    cfg: meta.cfg,
    lastNonce: Number(lastNonce),
    isOrphan,
    orphan: { startBlock: Number(orphan[0]), lastPokeBlock: Number(orphan[1]), step: Number(orphan[2]), startSize: Number(v.formatUnits(orphan[3], meta.rDec)) },
    balances: { risk: Number(v.formatUnits(bal[0], meta.rDec)), quote: Number(v.formatUnits(bal[1], meta.qDec)) },
    symbols: { risk: meta.rSym, quote: meta.qSym },
    price: price ? Number(v.formatUnits(price, meta.oDec)) : NaN,
    replicas: [...liveState.replicas.values()].map((r) => ({ ...r, status: r.removed ? "down" : "up" })),
    events: liveState.events,
    marginHist: liveState.marginHist.slice(-60),
    stats: liveState.stats,
  };
  render(snap);
  $("netLabel").textContent = `Robinhood Chain · #${block}`;
}

const live = (holder, expiry, block) => holder && holder !== "0x0000000000000000000000000000000000000000" && block <= Number(expiry);

function addRep(addr) {
  const k = addr.toLowerCase();
  if (!liveState.replicas.has(k)) liveState.replicas.set(k, { id: k, label: CHARACTERS[liveState.replicas.size % CHARACTERS.length], addr, cloud: short(addr), orders: 0, renews: 0 });
  return liveState.replicas.get(k);
}

function ingest(lg) {
  const id = `${lg.transactionHash}:${lg.logIndex}`;
  if (liveState.seen.has(id)) return;
  liveState.seen.add(id);
  const a = lg.args, b = Number(lg.blockNumber), st = liveState.stats;
  const push = (tone, kind, text) => liveState.events.unshift({ block: b, tone, kind, text });
  const f = (x, d) => Number(viem.formatUnits(x, d)).toFixed(4);
  switch (lg.eventName) {
    case "ReplicaAdded": addRep(a.replica); push("info", "ReplicaAdded", short(a.replica)); break;
    case "ReplicaRemoved": { const r = addRep(a.replica); r.removed = true; push("bad", "ReplicaRemoved", `${short(a.replica)}${a.leaseRevoked ? " · lease revoked" : ""}`); break; }
    case "Acquired": addRep(a.holder); st.acquires++; push("ok", "Acquired", `${short(a.holder)} · epoch ${a.epoch} · expiry #${a.expiry}`); break;
    case "Renewed": st.renews++; addRep(a.holder).renews++; push("dim", "Renewed", `epoch ${a.epoch} · expiry #${a.expiry}`); break;
    case "Released": push("warn", "Released", `${short(a.holder)} released epoch ${a.epoch}`); break;
    case "OrderSent": st.orders++; push("info", "OrderSent", `epoch ${a.epoch} nonce ${a.nonce} · ${a.isBuy ? "buy" : "sell"} · cloid ${a.cloid}`); break;
    case "Orphaned": push("warn", "Orphaned", `start ${f(a.startSize, meta.rDec)} ${meta.rSym}`); break;
    case "Poked": st.pokes++; push("warn", "Poked", `step ${a.step} · sold ${f(a.sold, meta.rDec)} · tip ${f(a.tip, meta.qDec)}`); break;
    case "UnwindSwapFailed": push("bad", "SwapFailed", `step ${a.step} not filled, next step catches up`); break;
    case "OrphanCleared": push("ok", "OrphanCleared", `epoch ${a.newEpoch}`); break;
  }
  liveState.events.sort((x, y) => y.block - x.block);
  if (liveState.events.length > 300) liveState.events.length = 300;
}

// ================================================================== wallet (poke only)

$("connectBtn").addEventListener("click", async () => {
  try {
    if (!window.ethereum) throw new Error("No browser wallet found (MetaMask/Rabby).");
    const v = await loadViem();
    const chain = v.defineChain({ id: RH_TESTNET, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl()] } } });
    const wc = v.createWalletClient({ chain, transport: v.custom(window.ethereum) });
    const [account] = await wc.requestAddresses();
    try { await wc.switchChain({ id: RH_TESTNET }); } catch { await wc.addChain({ chain }); }
    wallet = { wc, account, chain };
    $("connectBtn").textContent = short(account);
  } catch (e) { showErr(e); }
});

$("pokeBtn").addEventListener("click", async () => {
  if (mode === "demo") { sim.poke("You (manual)"); render(sim.snapshot()); return; }
  try {
    if (!wallet) throw new Error("Connect a wallet first to poke().");
    const hash = await wallet.wc.writeContract({ address: vaultAddr, abi, functionName: "poke", account: wallet.account, chain: wallet.chain });
    $("loadErr").textContent = `poke() sent: ${short(hash)}`;
  } catch (e) { showErr(e); }
});

// ================================================================== wiring

function setMode(m) {
  mode = m;
  $("netLabel").textContent = m === "demo" ? "Simulator" : "Robinhood Chain";
  $("netDot").className = `s-dot ${m === "demo" ? "amber" : "live"}`;
  $("footDot").className = `s-dot ${m === "demo" ? "amber" : ""}`;
  $("footStatus").textContent = m === "demo" ? "Simulation running" : "Connected to contract";
  $("liveNote").hidden = m !== "live";
  document.querySelectorAll("#controls .row, #simReplicas").forEach((el) => (el.style.display = m === "demo" ? "" : "none"));
  $("consoleSub").textContent = m === "demo"
    ? "Demo mode runs the same contract rules in your browser (L=20, G=10, D=3, K=5, 20% per step). Use the buttons on the right to cause your own chaos."
    : `Events from ${short(vaultAddr)} on Robinhood Chain, polled every 2 seconds.`;
  if (m === "demo") $("simReplicas").style.display = "grid";
}

function showErr(e) {
  const msg = e?.shortMessage || e?.message || String(e);
  $("loadErr").textContent = msg;
  console.error(e);
}

$("loadForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  $("loadErr").textContent = "Connecting to contract…";
  try { await startLive($("vaultInput").value.trim()); $("loadErr").textContent = ""; }
  catch (e) { showErr(e); }
});
$("demoBtn").addEventListener("click", () => { $("loadErr").textContent = ""; history.replaceState(null, "", location.pathname); startDemo(); document.getElementById("console").scrollIntoView(); });
$("loadForm2").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const v = $("vaultInput2").value.trim();
  if (v) localStorage.setItem("tk.rpc", v); else localStorage.removeItem("tk.rpc");
  $("vaultInput2").value = "";
  $("vaultInput2").placeholder = `RPC: ${rpcUrl()}`;
});
$("vaultInput2").placeholder = `RPC: ${rpcUrl()}`;

layoutStages();

// Water: each .water box shows the same photo pixels that sit under it (photo grid 1920x1080), so the ripple
// filter only moves water that is really there.
document.querySelectorAll(".water[data-w]").forEach((el) => {
  const [x, y, w, h] = el.dataset.w.split(",").map(Number);
  Object.assign(el.style, {
    left: U(x), top: U(y), width: U(w), height: U(h),
    backgroundSize: `${U(1920)} ${U(1080)}`, backgroundPosition: `${U(-x)} ${U(-y)}`,
  });
});

const qVault = new URLSearchParams(location.search).get("vault");
if (qVault) {
  $("vaultInput").value = qVault;
  startLive(qVault).catch((e) => { showErr(e); startDemo(); });
} else if (new URLSearchParams(location.search).has("demo")) {
  $("vaultInput").value = LIVE_VAULT;
  startDemo();
} else {
  // Default: the real vault on Robinhood Chain mainnet. The in-browser simulator is only a fallback.
  $("vaultInput").value = LIVE_VAULT;
  $("netLabel").textContent = "Connecting…";
  startLive(LIVE_VAULT).catch((e) => { showErr(e); startDemo(); });
}

function smallCard(c) {
  const tone = { Standby: "", Armed: "ok", Admin: "", Unwind: "bad", Partitioned: "warn", Down: "bad" }[c.cond] ?? "";
  return `
    <div class="who"><div class="ava" style="${avatarStyle(c.addr)}"></div><div><div class="name">${esc(c.label)}</div><div class="role">${esc(c.role)}</div></div></div>
    <div class="line1"><b>${c.line.slice(0, 1)}</b>${esc(c.line.slice(1))}</div>
    <div class="mini-sec"><small>Permissions</small><div class="caps">${c.caps.map((t) => `<span>${t}</span>`).join("")}</div></div>
    <div class="kv"><span>Condition</span><span class="s-chip ${tone}">${esc(c.cond)}</span></div>
    <div class="title">${esc(c.title)}</div>
    <a class="btn line" href="#console">Manage in console</a>`;
}

// ================================================================== "how it works" tabs

const ICONS = [
  '<path d="M12 3v18M3 12h18"/>', '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v4h4"/>', '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6M16 14l2 2 4-4"/>',
];
const TABS = {
  lease: {
    title: "Hold the wheel, block by block",
    desc: "One replica holds a lease measured in L2 blocks. It renews at L/2. If it goes quiet, the lease simply runs out: no wall clocks, no heartbeats to trust.",
    items: [["Block-based lease", "ArbSys block numbers, immune to clock skew"], ["Renew at L/2", "The holder extends before half is gone"], ["Settle delay D", "A new leader waits D blocks after expiry"], ["Clean release", "A holder can step down early"]],
  },
  fencing: {
    title: "Stale orders bounce off the vault",
    desc: "Every order carries the holder's epoch and a global nonce. The contract that holds the funds rejects anything stale, so a partitioned replica cannot double-trade.",
    items: [["Epoch check", "order() reverts on a stale or future epoch"], ["Global nonce", "Strictly increasing, never reset"], ["Unique cloid", "(epoch << 64) | nonce on every order"], ["Guardrails", "Notional cap and oracle slippage floor"]],
  },
  orphan: {
    title: "If every replica dies, the vault brakes",
    desc: "Past expiry + G with no leader, anyone may call poke(). The vault sells toward a shrinking target, 20% every K blocks, until the position is flat.",
    items: [["Target-based", "Missed fills are caught up next step"], ["Reduce-only", "Never flips the position"], ["Gas floor", "poke() can't be griefed with low gas"], ["Re-entry", "A new leader acks the stateHash to stop it"]],
  },
  keeper: {
    title: "Anyone can pull the brake",
    desc: "A keeper is a tiny loop that watches isOrphan() and calls poke(). It earns a small tip, and only when the vault actually sold something.",
    items: [["Permissionless", "No allowlist for poke()"], ["Paid per step", "Tip only when something sold"], ["Paced by K", "Early pokes revert with PokeTooSoon"], ["Run your own", "Owners should keep a backup keeper"]],
  },
};
var tab = "lease"; // var: render() can run before this line during startup

function showTab(name) {
  tab = name;
  const t = TABS[name];
  document.querySelectorAll(".tabs button").forEach((b) => { const on = b.dataset.tab === name; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
  $("fTitle").textContent = t.title;
  $("fDesc").textContent = t.desc;
  $("fItems").innerHTML = t.items.map(([h, d], i) => `<div class="f-item"><svg viewBox="0 0 24 24">${ICONS[i]}</svg><b>${esc(h)}</b><span>${esc(d)}</span></div>`).join("");
  $("fPhoto").dataset.crop = name;
  if (lastSnap) renderWidget(lastSnap);
}

function renderWidget(s) {
  const { lease, cfg, block } = s;
  const live = lease.epoch !== 0 && block <= lease.expiry;
  let html = "";
  if (tab === "lease") {
    const h = s.marginHist.slice(-7);
    while (h.length < 7) h.unshift(0);
    html = `<div class="w-h"><b>Blocks left at each renew</b><span class="pill ${live ? "" : "amber"}">${live ? `${lease.expiry - block} left` : "vacant"}</span></div>
      <div class="bars">${h.map((v, i) => `<div><i class="${i === 6 ? "on" : ""}" style="height:${Math.max(6, (v / cfg.L) * 100)}%"></i><small>${i === 6 ? "now" : `-${6 - i}`}</small></div>`).join("")}</div>`;
  } else if (tab === "fencing") {
    const ev = s.events.filter((e) => e.kind === "OrderSent" || e.kind === "Revert").slice(0, 4);
    html = `<div class="w-h"><b>Orders at the gate</b><span class="pill">epoch ${lease.epoch}</span></div>
      <div class="wlist">${ev.length ? ev.map((e) => `<div><span>#${e.block}</span><span>${esc(e.text.slice(0, 26))}</span><em class="${e.kind === "Revert" ? "bad" : "ok"}">${e.kind === "Revert" ? "revert" : "ok"}</em></div>`).join("") : '<div><span>—</span><span>no orders yet</span><em class="ok">idle</em></div>'}</div>`;
  } else if (tab === "orphan") {
    const n = cfg.totalSteps, st = s.orphan.step;
    html = `<div class="w-h"><b>Unwind target</b><span class="pill ${s.isOrphan ? "red" : ""}">${s.isOrphan ? `step ${st}/${n}` : "armed"}</span></div>
      <div class="bars">${Array.from({ length: n + 1 }, (_, i) => `<div><i class="${s.isOrphan && i === st ? "on" : s.isOrphan && i < st ? "done" : ""}" style="height:${Math.max(6, 100 - i * (100 / n))}%"></i><small>${100 - i * Math.round(100 / n)}%</small></div>`).join("")}</div>`;
  } else {
    const next = s.isOrphan ? Math.max(0, (s.orphan.lastPokeBlock || 0) + cfg.K - block) : null;
    const toOrphan = lease.expiry + cfg.G + 1 - block;
    html = `<div class="w-h"><b>Keeper</b><span class="pill ${s.isOrphan ? "red" : ""}">${s.isOrphan ? "braking" : "watching"}</span></div>
      <div class="wbig">${s.stats.pokes}</div><div class="muted">pokes so far</div>
      <div class="wlist" style="margin-top:10px"><div><span>next</span><span>${s.isOrphan ? (next ? `poke in ${next} blocks` : "poke available now") : lease.epoch ? `auto-brake in ${Math.max(0, toOrphan)} blocks` : "no lease yet"}</span><em class="ok">K=${cfg.K}</em></div></div>`;
  }
  $("fWidget").innerHTML = html;
}

document.querySelector(".tabs")?.addEventListener("click", (ev) => { const b = ev.target.closest("button[data-tab]"); if (b) showTab(b.dataset.tab); });
showTab("lease");

// ================================================================== menu
$("menuBtn").addEventListener("click", () => {
  const open = $("menuBtn").getAttribute("aria-expanded") !== "true";
  $("menuBtn").setAttribute("aria-expanded", open);
  $("menu").hidden = !open;
});
// nav links are always visible now (island is permanently expanded)

// ================================================================== workspace (live status, 3 panels)

function renderWs(s) {
  const { lease, cfg, block } = s;
  const live = lease.epoch !== 0 && block <= lease.expiry;
  const left = lease.expiry - block;
  const settleAt = lease.expiry + cfg.D + 1;
  const holderLabel = lease.holder ? labelOf(s, lease.holder) : "—";
  const o = s.orphan;

  $("wsReplicas").innerHTML = s.replicas.map((r) => {
    const isH = live && r.addr === lease.holder;
    const st = r.status === "up" ? (isH ? ["", "holder"] : ["grey", "standby"]) : r.status === "partitioned" ? ["amber", "partitioned"] : ["red", "down"];
    return `<li><span class="ava" style="${avatarStyle(r.addr)}"></span>${esc(r.label)}<span class="ws-tag"><span class="s-dot ${st[0]}"></span>${st[1]}</span></li>`;
  }).join("") || "<li>No replicas yet</li>";

  $("wsEpoch").textContent = `Epoch ${lease.epoch}`;
  $("wsNonce").textContent = `Nonce ${s.lastNonce}`;

  const queued = s.replicas.find((r) => r.status === "partitioned" && r.queued);
  $("nAcqT").textContent = lease.epoch ? `${live ? holderLabel : "Last: " + holderLabel} · epoch ${lease.epoch} · expiry #${lease.expiry}` : "Waiting for a replica to ack the stateHash";
  $("nOrdT").textContent = `Swap via Uniswap · ${s.stats.orders} sent · nonce ${s.lastNonce}`;
  $("nRenT").textContent = live ? `${left} of ${cfg.L} blocks left · ${s.stats.renews} renews` : lease.epoch && block < settleAt ? `Expired · claimable in ${settleAt - block} blocks` : "No holder to renew";
  $("nStaleT").textContent = queued ? `${queued.label} · epoch ${queued.queued.epoch} · will revert` : `${s.stats.reverts} rejected · old epochs never execute`;
  $("nPokeT").textContent = s.isOrphan ? `Unwinding · step ${o.step}/${cfg.totalSteps} · ${s.stats.pokes} pokes` : `Armed · −${cfg.stepBps / 100}% every ${cfg.K} blocks if all go quiet`;

  const hot = { nAcq: live, nOrd: live, nRen: live, nStale: !!queued || s.stats.reverts > 0, nPoke: s.isOrphan };
  for (const [id, on] of Object.entries(hot)) {
    $(id).classList.toggle("hot", !!on);
    $(id).classList.toggle("dim", !on && id !== "nStale");
  }
  $("nPoke").classList.toggle("warn", s.isOrphan);

  $("wsDot").className = `s-dot live ${s.isOrphan ? "red" : live ? "" : "amber"}`;
  $("wsState").textContent = s.isOrphan ? "Orphaned" : live ? "Status" : "Vacant";
  $("wsStateT").innerHTML = s.isOrphan ? `<b class="bad">Unwinding</b> · keeper brakes the position`
    : live ? `<b class="ok">Active</b> · ${esc(holderLabel)} steering · block #${block}`
      : `<b class="warn">Waiting</b> · ${lease.epoch && block < settleAt ? "settle delay D" : "baton is free"}`;

  drawWires(hot);
}

function drawWires(hot = {}) {
  const c = document.getElementById("wsCanvas");
  const svg = document.getElementById("wsWires");
  if (!c || !svg || getComputedStyle(svg).display === "none") return;
  const cr = c.getBoundingClientRect();
  const z = wsZoom || 1; // rects are on-screen px; the svg draws in the unscaled px of the zoomed box
  const port = (id, side, fx) => {
    const r = document.getElementById(id).getBoundingClientRect();
    return [(r.left - cr.left + r.width * fx) / z, ((side === "b" ? r.bottom : r.top) - cr.top) / z];
  };
  const link = (from, fx1, to, fx2, on) => {
    const [x1, y1] = port(from, "b", fx1), [x2, y2] = port(to, "t", fx2);
    const my = (y1 + y2) / 2, rr = Math.min(22, Math.abs(x2 - x1) / 2, Math.abs(my - y1));
    const dir = x2 > x1 ? 1 : -1;
    const d = `M${x1} ${y1} V${my - rr} Q${x1} ${my} ${x1 + dir * rr} ${my} H${x2 - dir * rr} Q${x2} ${my} ${x2} ${my + rr} V${y2}`;
    return `<path class="${on ? "hot" : ""}" d="${d}"/><circle cx="${x1}" cy="${y1}" r="5"/><circle cx="${x2}" cy="${y2}" r="5"/>`;
  };
  svg.innerHTML = `<defs><linearGradient id="wsWireHot" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd2b8"/><stop offset="1" stop-color="#9fd0ff"/></linearGradient></defs>`
    + link("nAcq", .5, "nOrd", .45, hot.nAcq)
    + link("nOrd", .45, "nRen", .55, hot.nRen)
    + link("nRen", .55, "nPoke", .5, hot.nPoke);
}
var wsZoom = 1; // var: drawWires() can run before this line during startup
function fitWs() {
  // every .fit-screen block is scaled down (never up) so its whole section fits one window
  document.querySelectorAll(".fit-screen").forEach((fit) => {
    fit.style.zoom = 1;
    let z = 1;
    if (innerWidth > 1100) {
      const sec = fit.parentElement, cs = getComputedStyle(sec);
      const avail = innerHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 8;
      z = Math.max(0.55, Math.min(1, avail / fit.getBoundingClientRect().height));
      fit.style.zoom = z;
    }
    if (fit.id === "wsFit") wsZoom = z;
  });
  drawWires(lastWsHot());
}
addEventListener("resize", fitWs);
addEventListener("load", fitWs);
document.fonts?.ready.then(fitWs);
setTimeout(fitWs, 0);
function lastWsHot() { return { nAcq: $("nAcq").classList.contains("hot"), nRen: $("nRen").classList.contains("hot"), nPoke: $("nPoke").classList.contains("hot") }; }

$("wsCanvas").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-ws]");
  if (!b || mode !== "demo") return;
  const act = b.dataset.ws;
  if (act === "partition") {
    const snap = sim.snapshot();
    const h = snap.replicas.find((r) => r.addr === snap.lease.holder && r.status === "up") || snap.replicas.find((r) => r.status === "up");
    if (h) document.querySelector(`#controls [data-rep="${h.id}"][data-st="partitioned"]`)?.click();
  } else {
    document.querySelector(`#controls [data-act="${act}"]`)?.click();
  }
});
