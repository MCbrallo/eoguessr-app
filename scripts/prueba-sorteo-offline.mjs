/**
 * Banco de pruebas del sorteo sin conexion (lib/sorteo-offline.mjs).
 *
 *   node scripts/prueba-sorteo-offline.mjs [cuantos]
 *
 * Saca el reparto por pais, el numero de candidatos por objetivo aceptado y la
 * distancia mediana al objetivo mas cercano, que es la medida que de verdad
 * dice si un sorteo es aleatorio o solo lo parece.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargaDatos, sorteaRonda, paisDe, candidato } from '../lib/sorteo-offline.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
cargaDatos(JSON.parse(readFileSync(path.join(RAIZ, 'app/data/grids/countries.json'), 'utf8')));

const N = Number(process.argv[2] || 2000);
let s = Number(process.argv[3] || 20260819);
const rng = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const t0 = Date.now();
const { objetivos, intentos } = sorteaRonda(N, rng, { minSep: 0, max: N * 200 });
console.log(objetivos.length + ' objetivos en ' + (Date.now() - t0) + ' ms · ' + intentos + ' candidatos');

const paises = {};
for (const o of objetivos) { const q = paisDe(o.lat, o.lng) || '?'; paises[q] = (paises[q] || 0) + 1; }
console.log('paises distintos: ' + Object.keys(paises).length);
console.log('top: ' + Object.entries(paises).sort((a, b) => b[1] - a[1]).slice(0, 10)
  .map(([k, v]) => k + ' ' + (100 * v / objetivos.length).toFixed(1) + '%').join(' · '));

const dist = (a, b) => { const R = 6371, d = Math.PI / 180; const dLat = (b.lat - a.lat) * d, dLng = (b.lng - a.lng) * d;
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * d) * Math.cos(b.lat * d) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(q)); };
const m = objetivos.slice(0, 100);
const vec = m.map((p, i) => Math.min(...m.filter((_, j) => j !== i).map((q) => dist(p, q)))).sort((a, b) => a - b);
console.log('distancia mediana al mas cercano (primeros 100): ' + Math.round(vec[50]) + ' km');
