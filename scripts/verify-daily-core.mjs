/**
 * verify-daily-core.mjs — paridad cliente ↔ servidor del recálculo del daily.
 *
 * El ranking depende de que `lib/daily-core.mjs` (lo que recalcula el servidor)
 * genere EXACTAMENTE los mismos objetivos y puntos que el cliente. Si alguien
 * edita `_geoRng` / `_LAND_BOXES` / `_geoRounds` / `_pts` / `_dist` / `_betMult`
 * en el cliente y no toca el servidor, TODOS los scores del daily saldrían mal
 * sin ningún error visible. Este script lo detecta:
 *
 *   1. EXTRAE el código fuente real de esos métodos de app/index.html
 *      (no una copia manual — si el método cambia, aquí se ejecuta el nuevo).
 *   2. Lo ejecuta contra `geoTargets`/`computeDailyScore` del servidor sobre
 *      muchas semillas y pines aleatorios.
 *
 * Uso:  node scripts/verify-daily-core.mjs     (exit 0 = paridad OK)
 *
 * Límite conocido: la COMPOSICIÓN de la puntuación (suma + apuesta + eficiencia)
 * se replica aquí según el contrato de _submit/_next; si cambias esa composición
 * en el cliente, actualiza también computeDailyScore Y este script.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { geoTargets, computeDailyScore, LAND_BOXES } from "../lib/daily-core.mjs";
import { TIERRA } from "../lib/tierra.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML = path.join(ROOT, "app", "index.html");
const src = await readFile(HTML, "utf8");

// ── extracción por emparejado de llaves del método `sig` en el fuente ──
function extract(sig) {
  const at = src.indexOf(sig);
  if (at < 0) throw new Error("no encuentro `" + sig + "` en el HTML — ¿método renombrado? Actualiza el script.");
  const open = src.indexOf("{", at);
  let depth = 0, i = open;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (!depth) break; }
    else if (c === "'" || c === '"' || c === "`") { const q = c; for (i++; i < src.length && src[i] !== q; i++) if (src[i] === "\\") i++; }
  }
  return src.slice(at, i + 1);
}

// Cliente "de verdad": los métodos extraídos, ligados a un stub con lo mínimo.
const client = {
  _LAYER_INFO: { notes: {}, nudge: {} }, // _geoRounds solo copia notes/nudge al round
};
const bind = (name, code) => {
  client[name] = new Function("return function " + code.replace(name, "fn"))().bind(client);
};
bind("_geoRng", extract("_geoRng(str)"));
bind("_dist", extract("_dist(a, b)"));
bind("_pts", extract("_pts(d)"));
bind("_betMult", extract("_betMult(r)"));
bind("_pip", extract("_pip(lng, lat, geom)"));
bind("_paisEn", extract("_paisEn(lat, lng)"));
bind("_geoRounds", extract("_geoRounds(count, seed, boxesOverride)"));
{
  const h = extract("get _HIELO()");
  Object.defineProperty(client, "_HIELO", { get: new Function("return function " + h.replace("get _HIELO", "fn"))().bind(client) });
}
// La misma tierra que descarga el cliente y que se empaqueta para el servidor.
// Si estas dos geometrias no fueran la misma, el sorteo divergiria en silencio.
client._countries = JSON.parse(await readFile(path.join(ROOT, "app", "data", "grids", "countries.json"), "utf8"));
{
  const g = extract("get _LAND_BOXES()");
  Object.defineProperty(client, "_LAND_BOXES", { get: new Function("return function " + g.replace("get _LAND_BOXES", "fn"))().bind(client) });
}

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) pass++;
  else { fail++; console.error("  FAIL " + name + (extra !== undefined ? " -> " + JSON.stringify(extra) : "")); }
};

// ── 1 · cajas de tierra idénticas (respaldo y packs de regiones) ──
check("LAND_BOXES idénticas", JSON.stringify(client._LAND_BOXES) === JSON.stringify(LAND_BOXES));

// ── 1b · la geometría del servidor es la MISMA que descarga el cliente ──
{
  const hClient = createHash("sha1").update(JSON.stringify(client._countries)).digest("hex");
  const hServer = createHash("sha1").update(JSON.stringify(TIERRA)).digest("hex");
  check("misma geometría de tierra en cliente y servidor", hClient === hServer, { hClient, hServer });
}

// ── 2 · objetivos idénticos en muchas semillas (dailies + aleatorias) ──
const seeds = [];
for (let d = 0; d < 40; d++) seeds.push("daily:" + new Date(Date.UTC(2026, 0, 1) + d * 86400000 * 9).toISOString().slice(0, 10));
for (let i = 0; i < 20; i++) seeds.push("rnd:test:" + i);
for (const seed of seeds) {
  const cli = client._geoRounds(5, seed).map((r) => [r.lat, r.lng]);
  const srv = geoTargets(5, seed).map((t) => [t.lat, t.lng]);
  check("objetivos " + seed, JSON.stringify(cli) === JSON.stringify(srv), { cli: cli[0], srv: srv[0] });
}

// ── 3 · puntuación: curvas del cliente vs recálculo del servidor sobre pines
//        aleatorios (composición según _submit: precisión × apuesta + eficiencia) ──
const BETS = [0, 25, 100, 300, 1000];
const LAYER_SETS = [["truecolor"], ["truecolor", "ndvi"], ["truecolor", "water", "terrain"], ["truecolor", "night", "heat", "change"]];
const COST = { truecolor: 0, ndvi: 150, water: 150, terrain: 200, heat: 250, night: 300, change: 350 };
let rngState = 12345;
const rnd = () => { rngState = (rngState * 1103515245 + 12345) & 0x7fffffff; return rngState / 0x7fffffff; };
for (let t = 0; t < 40; t++) {
  const seed = "daily:" + new Date(Date.UTC(2026, 3, 1) + t * 86400000).toISOString().slice(0, 10);
  const targets = geoTargets(5, seed);
  const pins = [], layers = [], bets = [];
  let cliAcc = 0, spent = 0;
  for (let i = 0; i < 5; i++) {
    // pin: cerca del objetivo, lejos, o sin pin
    const kind = rnd();
    const pin = kind < 0.15 ? null : {
      lat: Math.max(-90, Math.min(90, targets[i].lat + (rnd() - 0.5) * (kind < 0.6 ? 0.5 : 60))),
      lng: Math.max(-180, Math.min(180, targets[i].lng + (rnd() - 0.5) * (kind < 0.6 ? 0.5 : 60))),
    };
    const lr = LAYER_SETS[(rnd() * LAYER_SETS.length) | 0];
    const br = BETS[(rnd() * BETS.length) | 0];
    pins.push(pin); layers.push(lr); bets.push(br);
    const d = pin ? client._dist(pin, targets[i]) : 20000;
    let pts = client._pts(d);
    if (br > 0 && pin) pts = Math.round(pts * (d <= br ? client._betMult(br) : 0.25));
    cliAcc += pts;
    for (const x of lr) spent += COST[x] || 0;
  }
  const cliEff = Math.max(0, Math.min(500, Math.round((1000 - Math.max(0, Math.min(1000, spent))) * 0.5)));
  const cliTotal = Math.max(0, Math.min(20000, cliAcc + cliEff));
  const srv = computeDailyScore(seed, pins, layers, bets);
  check("score " + seed, srv.score === cliTotal && srv.eff === cliEff, { cli: cliTotal, srv: srv.score, cliEff, srvEff: srv.eff });
}

console.log(fail === 0
  ? `PARIDAD OK · ${pass} comprobaciones (cajas + ${seeds.length} semillas de objetivos + 40 partidas puntuadas)`
  : `\nPARIDAD ROTA · ${fail} de ${pass + fail} fallan — el servidor NO recalcula como el cliente`);
process.exit(fail ? 1 : 0);
