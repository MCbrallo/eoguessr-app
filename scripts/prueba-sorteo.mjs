/**
 * Banco de pruebas del sorteo validado (lib/sorteo.mjs).
 *
 *   node scripts/prueba-sorteo.mjs [cuantos] [semilla]
 *
 * Sortea objetivos de verdad contra Copernicus y saca las cuentas que importan:
 * cuantos candidatos hacen falta, cuantas sondas se gastan, por que se descarta
 * cada punto y donde acaban cayendo los aceptados. Sirve para auditar el sorteo
 * y para ajustar los umbrales sin tocar el juego.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cargaTierra, sorteaUno } from "../lib/sorteo.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = readFileSync(path.join(RAIZ, ".env.local"), "utf8");
const creds = {
  id: (env.match(/CDSE_CLIENT_ID=(.*)/) || [])[1].trim(),
  secret: (env.match(/CDSE_CLIENT_SECRET=(.*)/) || [])[1].trim(),
};
cargaTierra(JSON.parse(readFileSync(path.join(RAIZ, "app/data/grids/countries.json"), "utf8")));

let semilla = Number(process.argv[3] || 20260819);
const rng = () => { semilla = (semilla * 1664525 + 1013904223) % 4294967296; return semilla / 4294967296; };

const N = Number(process.argv[2] || 5);
const t0 = Date.now();
const razones = {}, paises = {};
let candidatos = 0, sondas = 0;
for (let i = 0; i < N; i++) {
  const r = await sorteaUno(rng, creds);
  if (!r) { console.log("  intentos agotados"); continue; }
  candidatos += r.intentos;
  sondas += r.descartes.filter((d) => d !== "oceano").length + 1;
  for (const d of r.descartes) razones[d] = (razones[d] || 0) + 1;
  paises[r.pais] = (paises[r.pais] || 0) + 1;
  const s = r.sonda;
  console.log(
    `${String(i + 1).padStart(3)} · ${r.lat.toFixed(2).padStart(7)}, ${r.lng.toFixed(2).padStart(8)}  ${r.pais.padEnd(24)}` +
    `ndvi ${s.ndviMedia.toFixed(2)}±${s.ndviDesv.toFixed(2)}  agua ${String(Math.round(100 * s.aguaFrac)).padStart(3)}%  ` +
    `elev ${String(Math.round(s.elevMedia)).padStart(5)}±${String(Math.round(s.elevDesv)).padStart(3)} m  · ${r.intentos} candidatos`);
}
console.log(`\n${N} objetivos en ${((Date.now() - t0) / 1000).toFixed(1)} s · ${candidatos} candidatos · ${sondas} sondas a Copernicus`);
console.log("descartes:", JSON.stringify(razones));
console.log("paises:", Object.entries(paises).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + " " + v).join(", "));
