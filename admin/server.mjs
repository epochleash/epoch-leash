// Epoch Leash admin API: stores the $EPOCH contract address (CA) shown on the site.
//
//   GET  /api/ca            public: { ca, symbol, name, setAt } (the site reads /ca.json, same data)
//   POST /api/login {pin}   checks the PIN, nothing else
//   POST /api/ca {pin, ca}  sets the CA ("" clears it). The address must hold contract code on Robinhood Chain.
//
// The PIN is never stored: only an scrypt hash in ADMIN_PIN_HASH ("salt:hash", hex). Failed attempts are rate
// limited per IP and globally, because a short PIN can otherwise be guessed.
//
// Env: ADMIN_PIN_HASH, CA_FILE, RPC_URL, PORT (default 8791). Runs behind nginx on 127.0.0.1 only.

import { createServer } from "node:http";
import { scryptSync, timingSafeEqual, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, appendFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createPublicClient, http, getAddress, isAddress } from "viem";

const PORT = Number(process.env.PORT || 8791);
const CA_FILE = process.env.CA_FILE || "/var/www/epochleash.xyz/data/ca.json";
const LOG_FILE = join(dirname(CA_FILE), "ca-history.jsonl");
const RPC_URL = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
if (process.argv[2] === "hash") {
  // node server.mjs hash <pin>  -> prints a value for ADMIN_PIN_HASH
  const salt = randomBytes(16).toString("hex");
  console.log(`${salt}:${scryptSync(process.argv[3], salt, 32).toString("hex")}`);
  process.exit(0);
}

const [SALT, HASH] = (process.env.ADMIN_PIN_HASH || "").split(":");
if (!SALT || !HASH) throw new Error("ADMIN_PIN_HASH is not set (salt:hash)");

const pub = createPublicClient({ transport: http(RPC_URL, { timeout: 8000 }) });
const ERC20 = [
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "name", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
];

// ---- rate limiting: 5 failures per IP per 15 min, 30 failures overall per hour locks everyone out for an hour
const perIp = new Map();
let globalFails = [];
let lockedUntil = 0;
const now = () => Date.now();
function blocked(ip) {
  if (now() < lockedUntil) return "too many failed attempts, admin is locked for a while";
  const r = perIp.get(ip);
  if (r && r.until > now()) return "too many failed attempts from this address, try again later";
  return null;
}
function fail(ip) {
  const r = perIp.get(ip) || { fails: [], until: 0 };
  r.fails = r.fails.filter((t) => t > now() - 15 * 60_000).concat(now());
  if (r.fails.length >= 5) r.until = now() + 15 * 60_000;
  perIp.set(ip, r);
  globalFails = globalFails.filter((t) => t > now() - 60 * 60_000).concat(now());
  if (globalFails.length >= 30) lockedUntil = now() + 60 * 60_000;
}
const pinOk = (pin) => {
  if (typeof pin !== "string" || pin.length < 1 || pin.length > 64) return false;
  const got = scryptSync(pin, SALT, 32), want = Buffer.from(HASH, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
};

const read = () => (existsSync(CA_FILE) ? JSON.parse(readFileSync(CA_FILE, "utf8")) : { ca: "" });
function write(obj) {
  const tmp = CA_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n");
  renameSync(tmp, CA_FILE); // atomic: the site never reads a half-written file
}

const send = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};
const body = (req) => new Promise((ok, bad) => {
  let s = "";
  req.on("data", (d) => { s += d; if (s.length > 2048) { bad(new Error("body too large")); req.destroy(); } });
  req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch { bad(new Error("invalid JSON")); } });
});

createServer(async (req, res) => {
  const ip = req.headers["x-client-ip"] || req.socket.remoteAddress;
  try {
    if (req.method === "GET" && req.url === "/api/ca") return send(res, 200, read());
    if (req.method !== "POST" || !["/api/login", "/api/ca"].includes(req.url)) return send(res, 404, { error: "not found" });

    const why = blocked(ip);
    if (why) return send(res, 429, { error: why });
    const b = await body(req);
    if (!pinOk(b.pin)) {
      fail(ip);
      await new Promise((r) => setTimeout(r, 600)); // slow every wrong guess down
      return send(res, 401, { error: "wrong PIN" });
    }
    perIp.delete(ip);
    if (req.url === "/api/login") return send(res, 200, { ok: true, current: read() });

    // set or clear the CA
    const raw = String(b.ca ?? "").trim();
    let rec;
    if (raw === "") rec = { ca: "", symbol: "", name: "", setAt: new Date().toISOString() };
    else {
      if (!isAddress(raw, { strict: false })) return send(res, 400, { error: "not an address: expected 0x followed by 40 hex characters" });
      const ca = getAddress(raw);
      const code = await pub.getCode({ address: ca });
      if (!code || code === "0x") return send(res, 400, { error: "no contract at this address on Robinhood Chain mainnet" });
      const [symbol, name] = await Promise.all(["symbol", "name"].map((fn) => pub.readContract({ address: ca, abi: ERC20, functionName: fn }).catch(() => "")));
      rec = { ca, symbol, name, setAt: new Date().toISOString() };
    }
    write(rec);
    appendFileSync(LOG_FILE, JSON.stringify({ ...rec, ip }) + "\n");
    return send(res, 200, { ok: true, current: rec });
  } catch (e) {
    return send(res, 400, { error: e.message || "bad request" });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`admin api on 127.0.0.1:${PORT}`));
