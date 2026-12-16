// Hero CA bar: reads /ca.json (written by the admin API). Shows "launching soon" until a CA is set.
(() => {
  const $ = (id) => document.getElementById(id);
  const EXPLORER = "https://robinhoodchain.blockscout.com/token/";
  async function load() {
    let c = null;
    try { const r = await fetch(`/ca.json?t=${Date.now()}`, { cache: "no-store" }); if (r.ok) c = await r.json(); } catch {}
    const has = c && /^0x[0-9a-fA-F]{40}$/.test(c.ca || "");
    $("caBar").classList.toggle("set", !!has);
    $("caVal").textContent = has ? c.ca : "Launching soon on Pons";
    $("caVal").title = has ? `${c.symbol || "token"} contract address` : "";
    $("caCopy").hidden = $("caLink").hidden = !has;
    if (has) $("caLink").href = EXPLORER + c.ca;
  }
  $("caCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("caVal").textContent); $("caCopy").textContent = "Copied ✓"; setTimeout(() => ($("caCopy").textContent = "Copy"), 1500); } catch {}
  });
  load();
  setInterval(load, 60_000); // a newly set CA appears without a reload
})();
