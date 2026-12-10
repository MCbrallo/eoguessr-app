// Núcleo determinista del DAILY, replicado EXACTO desde el cliente (_geoRng,
// _LAND_BOXES, _geoRounds) para poder RECOMPUTAR la puntuación en el servidor y
// que el ranking no dependa de un número que envía el navegador. Verificado byte
// a byte contra el cliente en producción (scripts/verify-daily-core.mjs).

import { TIERRA } from "./tierra.mjs";

// PRNG: hash del seed + mulberry32 (idéntico a _geoRng del cliente).
export function geoRng(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = (h ^= h >>> 16) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Rectángulos de tierra con peso ∝ área × preferencia (idéntico a get
// _LAND_BOXES del cliente). Si cambias uno aquí, cámbialo allí y corre
// scripts/verify-daily-core.mjs (paridad byte a byte).
export const LAND_BOXES = [
  [37, 45, -101, -88, 218],
  [34, 41, -88, -78, 154],
  [36, 44, -117, -105, 153],
  [31, 35, -98, -86, 98],
  [50, 56, -114, -97, 128],
  [46, 50, -80, -72, 37],
  [19, 25, -105, -98, 121],
  [15, 17, -91, -89.5, 10],
  [-20, -8, -58, -45, 367],
  [-24, -19, -52, -44, 116],
  [-7, 0, -70, -56, 102],
  [-38, -30, -64, -59, 103],
  [-37, -32, -71.5, -70, 19],
  [-18, -10, -71, -64, 132],
  [3, 9, -75, -67, 116],
  [45.5, 51, 1, 13, 183],
  [38, 43, -8, -1, 111],
  [52.3, 54.5, -2.6, -0.6, 13],
  [47, 54, 16, 36, 309],
  [42, 47, 19, 28, 111],
  [58, 63, 12, 17, 34],
  [61, 66, 25, 29.5, 23],
  [52, 60, 32, 55, 214],
  [37, 41, 28, 42, 136],
  [30, 35, -8, 3, 113],
  [21, 28, -2, 24, 129],
  [24, 30, 28, 33, 65],
  [12, 16, -8, 8, 129],
  [7, 12, 3, 12, 123],
  [6, 12, 35, 41, 86],
  [-8, -1, 33, 39, 102],
  [-5, 2, 15, 26, 93],
  [-20, -12, 25, 33, 117],
  [-31, -24, 22, 30, 129],
  [-23, -19, 44.8, 47.3, 26],
  [30, 35, 36, 46, 95],
  [20, 26, 42, 52, 57],
  [30, 36, 50, 60, 113],
  [24, 31, 68, 78, 172],
  [18, 24, 75, 85, 175],
  [11, 16, 76, 79.5, 65],
  [22, 25, 89, 93, 34],
  [13, 20, 99, 106, 122],
  [33, 41, 105, 118, 259],
  [23, 30, 105, 117, 208],
  [30, 38, 80, 100, 103],
  [43, 49, 100, 115, 65],
  [44, 52, 58, 78, 111],
  [54, 62, 60, 100, 132],
  [35.2, 36.9, 136, 140, 25],
  [36, 38.5, 127, 128.8, 16],
  [-35, -25, 140, 152, 252],
  [-30, -20, 118, 138, 157],
];

/* Objetivos del dia · ESPEJO EXACTO de _geoRounds del cliente.
 *
 * Uniforme por area sobre la esfera (se muestrea sin(lat)), rechazo de lo que no
 * es tierra contra la misma geometria que descarga el cliente, y descarte del
 * hielo permanente y las latitudes extremas. Entre rondas se exige separacion,
 * que se afloja sola para no colgar nunca.
 *
 * El cliente sortea PRIMERO todos los puntos y solo despues genera los codigos
 * de ronda, asi que aqui no hay que consumir ninguna tirada extra: la secuencia
 * del rng es exactamente esta.
 *
 * Si tocas algo, hasta el orden de las tiradas, espejalo en el cliente y corre
 * scripts/verify-daily-core.mjs.
 */
const HIELO = { Antarctica: 1, Greenland: 1 };
let CAJAS = null;
function cajasPais() {
  if (CAJAS) return CAJAS;
  CAJAS = TIERRA.features.map((f) => {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    let x0 = 999, x1 = -999, y0 = 999, y1 = -999;
    for (const poly of polys) for (const ring of poly) for (const p of ring) {
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
    }
    return { n: f.properties.n, geom: f.geometry, bb: [x0, y0, x1, y1] };
  });
  return CAJAS;
}

// Identico al _pip del cliente: par-impar con XOR entre anillos.
export function pip(lng, lat, geom) {
  const enAnillo = (ring) => {
    let ins = false;
    for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
      const xi = ring[a][0], yi = ring[a][1], xj = ring[b][0], yj = ring[b][1];
      if (((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) ins = !ins;
    }
    return ins;
  };
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  for (const poly of polys) {
    let ins = false;
    for (const ring of poly) if (enAnillo(ring)) ins = !ins;
    if (ins) return true;
  }
  return false;
}

export function paisEn(lat, lng) {
  for (const f of cajasPais()) {
    if (lng < f.bb[0] || lng > f.bb[2] || lat < f.bb[1] || lat > f.bb[3]) continue;
    if (pip(lng, lat, f.geom)) return f.n;
  }
  return null;
}

export function geoTargets(count, seed) {
  const rng = geoRng(seed);
  const R2D = 180 / Math.PI;
  const SEP = 2500, MAXI = 400;
  const puntos = [];
  for (let i = 0; i < count; i++) {
    let elegido = null, ultimo = null;
    for (let t = 0; t < MAXI; t++) {
      const lat = Math.asin(rng() * 2 - 1) * R2D;
      const lng = rng() * 360 - 180;
      ultimo = { lat: lat, lng: lng };
      const pais = paisEn(lat, lng);
      if (!pais) continue;
      if (lat > 72 || lat < -60) continue;
      if (HIELO[pais]) continue;
      const holgura = t < 200 ? SEP : (t < 320 ? SEP / 2 : 0);
      let cerca = false;
      for (const q of puntos) if (distKm(ultimo, q) < holgura) { cerca = true; break; }
      if (cerca) continue;
      elegido = ultimo;
      break;
    }
    puntos.push(elegido || ultimo);
  }
  return puntos;
}

// Semilla del daily desde una fecha UTC YYYY-MM-DD (idéntica a _startRun).
export function dailySeed(dateISO) { return 'daily:' + dateISO; }

// Distancia haversine en km (idéntica a _dist del cliente).
export function distKm(a, b) {
  const R = 6371, d2r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * d2r, dLng = (b.lng - a.lng) * d2r;
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * d2r) * Math.cos(b.lat * d2r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(q));
}

// Puntos por precisión (idéntico a _pts).
export function accPts(d) { return d < 25 ? 1000 : Math.max(0, Math.round(1000 * Math.exp(-d / 2000))); }

// Multiplicador de apuesta (idéntico a _betMult).
export function betMult(r) { return { 25: 3, 100: 2.2, 300: 1.6, 1000: 1.2 }[r | 0] || 1; }

// Coste de cada capa (idéntico a data/layers · el free 'truecolor' = 0).
export const LAYER_COST = { truecolor: 0, ndvi: 150, water: 150, terrain: 200, heat: 250, night: 300, change: 350 };

const VALID_BETS = new Set([0, 25, 100, 300, 1000]);

// Recálculo AUTORITATIVO del daily desde los pines · idéntico al cliente
// (_submit + _next): precisión por ronda × apuesta, + eficiencia de monedas.
// Devuelve { score, acc, eff, pure, rows }.
export function computeDailyScore(seed, pins, layers, bets) {
  const targets = geoTargets(5, seed);
  let acc = 0, spent = 0;
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const pin = pins && pins[i];
    const hasPin = pin && Number.isFinite(pin.lat) && Number.isFinite(pin.lng) &&
      pin.lat >= -90 && pin.lat <= 90 && pin.lng >= -180 && pin.lng <= 180;
    const d = hasPin ? distKm({ lat: pin.lat, lng: pin.lng }, targets[i]) : 20000;
    let pts = accPts(d);
    const br = (bets && bets[i]) | 0;
    if (VALID_BETS.has(br) && br > 0 && hasPin) pts = Math.round(pts * (d <= br ? betMult(br) : 0.25));
    acc += pts;
    const lrRaw = layers && Array.isArray(layers[i]) ? layers[i] : ['truecolor'];
    const lr = lrRaw.filter((x) => Object.prototype.hasOwnProperty.call(LAYER_COST, x));
    for (const x of lr) spent += LAYER_COST[x] || 0;
    rows.push({ d: Math.round(d), pts, layers: lr });
  }
  spent = Math.max(0, Math.min(1000, spent));
  const eff = Math.max(0, Math.min(500, Math.round((1000 - spent) * 0.5)));
  const pure = (layers || []).every((lr) => !(Array.isArray(lr) && lr.indexOf('truecolor') >= 0));
  const score = Math.max(0, Math.min(20000, acc + eff));
  return { score, acc, eff, pure, rows };
}
