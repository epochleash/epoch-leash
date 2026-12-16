// Plan builder: writes the JSON plan that bot/plans.mjs reads. Pure client side; nothing is sent anywhere.
(() => {
  const $ = (id) => document.getElementById(id);
  const F = {
    side: { label: "Side", kind: "side", def: "buy" },
    amount: { label: "Amount per order", unit: "USDG to buy, WETH to sell", def: 10 },
    every: { label: "Every", kind: "every", def: "1h" },
    maxTotal: { label: "Stop after spending", unit: "total, optional", def: "" },
    onlyBelow: { label: "Only when price is below", unit: "USDG per WETH, optional", def: "" },
    onlyAbove: { label: "Only when price is above", unit: "USDG per WETH, optional", def: "" },
    total: { label: "Total to trade", unit: "USDG to buy, WETH to sell", def: 0.5 },
    slices: { label: "Slices", unit: "equal orders", def: 20 },
    targetRiskPct: { label: "Target share in WETH", unit: "% of vault value", def: 50 },
    bandPct: { label: "Tolerance band", unit: "± %", def: 5 },
    maxOrder: { label: "Largest single order", unit: "USDG, optional", def: 100 },
    lower: { label: "Grid bottom", unit: "USDG per WETH", def: 1200 },
    upper: { label: "Grid top", unit: "USDG per WETH", def: 1500 },
    levels: { label: "Levels", unit: "2 to 200", def: 7 },
    orderSize: { label: "Order size", unit: "USDG per level", def: 15 },
  };
  const TYPES = {
    dca: { help: "Buys or sells a fixed amount on a schedule. Good for building or trimming a position slowly.", req: ["side", "amount", "every"], opt: ["maxTotal", "onlyBelow", "onlyAbove"] },
    twap: { help: "Splits one big order into equal slices over time, so a single trade does not move the pool.", req: ["side", "total", "slices", "every"], opt: [] },
    rebalance: { help: "Keeps a target share of the vault in WETH and trades only when it drifts outside the band.", req: ["targetRiskPct", "every"], opt: ["bandPct", "maxOrder"] },
    grid: { help: "Buys when the price falls through a level and sells when it rises through one, inside a range.", req: ["lower", "upper", "levels", "orderSize", "every"], opt: [] },
    hold: { help: "Holds the lease and never trades. The safe default.", req: [], opt: [] },
  };
  const LIM = {
    slippageBps: { label: "Max slippage", unit: "bps (vault caps it too)", def: 50 },
    maxOrdersPerHour: { label: "Max orders per hour", unit: "optional", def: "" },
    minQuoteReserve: { label: "Always keep USDG", unit: "never spend below", def: "" },
    minRiskReserve: { label: "Always keep WETH", unit: "never sell below", def: "" },
    pauseIfPriceBelow: { label: "Pause if price below", unit: "USDG per WETH", def: "" },
    pauseIfPriceAbove: { label: "Pause if price above", unit: "USDG per WETH", def: "" },
  };
  const vals = {};
  const input = (key, f) => {
    const v = vals[key] ?? (key === "side" && type() === "twap" ? "sell" : f.def);
    if (f.kind === "side") return `<label class="pl-f"><span>${f.label}</span><select data-k="${key}"><option value="buy"${v === "buy" ? " selected" : ""}>Buy WETH with USDG</option><option value="sell"${v === "sell" ? " selected" : ""}>Sell WETH for USDG</option></select></label>`;
    if (f.kind === "every") return `<label class="pl-f"><span>${f.label}</span><select data-k="${key}">${["30s", "1m", "5m", "15m", "30m", "1h", "4h", "1d"].map((o) => `<option${o === v ? " selected" : ""}>${o}</option>`).join("")}</select></label>`;
    return `<label class="pl-f"><span>${f.label}</span><input data-k="${key}" type="number" step="any" min="0" value="${v}" placeholder="—" /><small>${f.unit || ""}</small></label>`;
  };
  const type = () => document.querySelector('#planForm input[name="type"]:checked').value;

  function draw() {
    const t = TYPES[type()];
    $("planHelp").textContent = t.help;
    $("planFields").innerHTML = [...t.req, ...t.opt].map((k) => input(k, F[k])).join("");
    $("planLimits").innerHTML = Object.entries(LIM).map(([k, f]) => input(k, f)).join("");
    $("planLimits").closest("details").hidden = type() === "hold";
    out();
  }

  function build() {
    const ty = type(), t = TYPES[ty], plan = { name: "", type: ty }, errs = [];
    const get = (k) => { const el = document.querySelector(`#planForm [data-k="${k}"]`); return el ? el.value : undefined; };
    for (const k of [...t.req, ...t.opt]) {
      const raw = get(k);
      if (raw === undefined || raw === "") { if (t.req.includes(k)) errs.push(`${F[k].label} is required`); continue; }
      if (F[k].kind) { plan[k] = raw; continue; }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) errs.push(`${F[k].label} must be 0 or more`); else plan[k] = n;
    }
    if (ty === "grid" && !(plan.upper > plan.lower)) errs.push("Grid top must be above the bottom");
    if (ty === "twap" && plan.slices !== undefined && !Number.isInteger(plan.slices)) errs.push("Slices must be a whole number");
    if (ty !== "hold") {
      const lim = {};
      for (const k of Object.keys(LIM)) { const raw = get(k); if (raw !== undefined && raw !== "") { const n = Number(raw); if (Number.isFinite(n) && n >= 0) lim[k] = n; else errs.push(`${LIM[k].label} must be 0 or more`); } }
      if (lim.slippageBps !== undefined) lim.slippageBps = Math.round(lim.slippageBps);
      if (Object.keys(lim).length) plan.limits = lim;
    }
    const tok = (side) => (side === "sell" ? "WETH" : "USDG");
    plan.name = ty === "dca" ? `${plan.side === "sell" ? "Sell" : "Buy"} ${plan.amount ?? "?"} ${tok(plan.side)} every ${plan.every}`
      : ty === "twap" ? `${plan.side === "sell" ? "Sell" : "Buy"} ${plan.total ?? "?"} ${tok(plan.side)} in ${plan.slices ?? "?"} slices, every ${plan.every}`
      : ty === "rebalance" ? `Keep ${plan.targetRiskPct ?? "?"}% of the vault in WETH`
      : ty === "grid" ? `Grid ${plan.lower ?? "?"}-${plan.upper ?? "?"}, ${plan.levels ?? "?"} levels, ${plan.orderSize ?? "?"} USDG each`
      : "Hold the lease, never trade";
    return { plan, errs };
  }

  const fileName = () => `plans/${type()}-plan.json`;
  function out() {
    const { plan, errs } = build();
    $("planFile").textContent = fileName();
    $("planJson").textContent = JSON.stringify(plan, null, 2);
    $("planState").textContent = errs.length ? `✗ ${errs[0]}` : "✓ valid";
    $("planState").className = `pl-state ${errs.length ? "bad" : "ok"}`;
    $("planDownload").disabled = $("planCopy").disabled = errs.length > 0;
    $("planCmd").textContent = `cd bot\nnode plan.mjs check ${fileName()}     # dry run, sends nothing\nnode replica.mjs --as rook --plan ${fileName()}\nnode replica.mjs --as brann --plan ${fileName()}   # second host`;
  }

  $("planForm").addEventListener("input", (e) => { const k = e.target.dataset.k; if (k) vals[k] = e.target.value; e.target.name === "type" ? draw() : out(); });
  $("planForm").addEventListener("change", (e) => { if (e.target.name === "type") draw(); });
  $("planDownload").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(build().plan, null, 2) + "\n"], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: fileName().split("/")[1] });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $("planCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(build().plan, null, 2)); $("planCopy").textContent = "Copied"; setTimeout(() => ($("planCopy").textContent = "Copy JSON"), 1400); } catch {}
  });
  draw();
})();
