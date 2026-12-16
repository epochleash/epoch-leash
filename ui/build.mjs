// Static build for hosting: copies only what the page uses into ../dist (no dev server, no old mockups).
import { cpSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ui = dirname(fileURLToPath(import.meta.url));
const out = join(ui, "..", "dist");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets"), { recursive: true });
for (const f of ["index.html", "admin.html", "app.js", "sim.js", "plans.js", "ca.js", "site.css"]) cpSync(join(ui, f), join(out, f));
for (const f of ["bg-hero.jpg", "bg-valley.jpg", "bg-guarantees.jpg", "bg-cta.jpg", "og.png"]) cpSync(join(ui, "assets", f), join(out, "assets", f));
for (const d of ["chars", "marks"]) cpSync(join(ui, "assets", d), join(out, "assets", d), { recursive: true });
console.log("built", out);
