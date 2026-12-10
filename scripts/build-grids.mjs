/**
 * One-off generator for the compact world grids that power the "shrink the
 * world" dimming on the guess map. Fully automatic (no curation):
 *
 *   - elevation (m): Open-Meteo elevation API, batches of 100 points (keyless)
 *   - night class (0-3): NASA GIBS VIIRS Black Marble z2 tiles, pixel-sampled
 *
 * Output: app/data/grids/world-2deg.json
 *   { step: 2, lat0: 88, lon0: -180, rows: 89, cols: 180,
 *     elev: Int16[rows*cols], night: 0-3[rows*cols] }   (row-major, N→S, W→E)
 *
 * Run once (and re-run only if you ever want fresher data):
 *   node scripts/build-grids.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "app", "data", "grids");
const STEP = 2, LAT0 = 88, LON0 = -180;
const ROWS = 89; // 88 .. -88
const COLS = 180; // -180 .. 178
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function buildElevation() {
  const elev = new Array(ROWS * COLS).fill(0);
  const points = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) points.push([LAT0 - r * STEP, LON0 + c * STEP, r * COLS + c]);
  for (let i = 0; i < points.length; i += 100) {
    const batch = points.slice(i, i + 100);
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${batch.map((p) => p[0]).join(",")}&longitude=${batch.map((p) => p[1]).join(",")}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${res.status}`);
        const e = (await res.json()).elevation || [];
        batch.forEach((p, k) => { elev[p[2]] = Math.round(e[k] ?? 0); });
        break;
      } catch (err) {
        if (attempt === 2) console.error(`  batch ${i / 100} failed: ${err.message}`);
        await sleep(1200);
      }
    }
    if ((i / 100) % 20 === 0) console.log(`  elevation ${i}/${points.length}`);
    await sleep(140);
  }
  return elev;
}

async function buildNight() {
  const { decode } = await import("fast-png");
  const Z = 2, N = 2 ** Z, SIZE = 256, W = N * SIZE;
  // Stitch the z2 world into one luminance buffer.
  const world = new Float32Array(W * W);
  for (let ty = 0; ty < N; ty++) {
    for (let tx = 0; tx < N; tx++) {
      const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/${Z}/${ty}/${tx}.png`;
      const res = await fetch(url);
      if (!res.ok) { console.error(`  night tile ${tx},${ty}: ${res.status}`); continue; }
      const img = decode(Buffer.from(await res.arrayBuffer()));
      const ch = img.channels || 1, max = img.depth === 16 ? 65535 : 255;
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const i = (y * SIZE + x) * ch;
        world[(ty * SIZE + y) * W + tx * SIZE + x] = img.data[i] / max;
      }
      console.log(`  night tile ${tx},${ty} ok`);
    }
  }
  const night = new Array(ROWS * COLS).fill(0);
  for (let r = 0; r < ROWS; r++) {
    const lat = Math.max(-84, Math.min(84, LAT0 - r * STEP));
    const latRad = (lat * Math.PI) / 180;
    const py = Math.max(1, Math.min(W - 2, Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * W)));
    for (let c = 0; c < COLS; c++) {
      const px = Math.max(1, Math.min(W - 2, Math.floor(((LON0 + c * STEP + 180) / 360) * W)));
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { sum += world[(py + dy) * W + px + dx]; n++; }
      const m = sum / n;
      night[r * COLS + c] = m < 0.02 ? 0 : m < 0.06 ? 1 : m < 0.18 ? 2 : 3;
    }
  }
  return night;
}

/** Vegetation + surface-water classes per cell, derived from the Sentinel-2
 *  cloudless mosaic (keyless, global, no dates) — fully autonomous. */
async function buildGreenWater() {
  const { decode } = await import("fast-png");
  const Z = 3, N = 2 ** Z, SIZE = 256, W = N * SIZE;
  const rgb = new Uint8Array(W * W * 3);
  for (let ty = 0; ty < N; ty++) {
    for (let tx = 0; tx < N; tx++) {
      const url = `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/${Z}/${ty}/${tx}.jpg`;
      const res = await fetch(url);
      if (!res.ok) { console.error(`  s2 tile ${tx},${ty}: ${res.status}`); continue; }
      // JPEG: decode via canvas-free path — use sharp? Not available. Use WMS PNG instead.
      const purl = `https://tiles.maps.eox.at/wms?service=WMS&version=1.1.1&request=GetMap&layers=s2cloudless-2024&srs=EPSG:3857&bbox=${-20037508.34 + tx * (40075016.68 / N)},${20037508.34 - (ty + 1) * (40075016.68 / N)},${-20037508.34 + (tx + 1) * (40075016.68 / N)},${20037508.34 - ty * (40075016.68 / N)}&width=${SIZE}&height=${SIZE}&format=image/png`;
      const pres = await fetch(purl);
      if (!pres.ok) { console.error(`  s2 png ${tx},${ty}: ${pres.status}`); continue; }
      const img = decode(Buffer.from(await pres.arrayBuffer()));
      const ch = img.channels || 3;
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const si = (y * SIZE + x) * ch, di = ((ty * SIZE + y) * W + tx * SIZE + x) * 3;
        rgb[di] = img.data[si]; rgb[di + 1] = img.data[si + 1]; rgb[di + 2] = img.data[si + 2];
      }
      console.log(`  s2 tile ${tx},${ty} ok`);
    }
  }
  const green = new Array(ROWS * COLS).fill(0), water = new Array(ROWS * COLS).fill(0);
  const cellPx = W / 360 * STEP; // ~11px per 2° in x
  for (let r = 0; r < ROWS; r++) {
    const latT = Math.max(-84, Math.min(84, LAT0 - r * STEP)), latB = Math.max(-84, Math.min(84, latT - STEP));
    const yT = ((1 - Math.log(Math.tan((latT * Math.PI) / 180) + 1 / Math.cos((latT * Math.PI) / 180)) / Math.PI) / 2) * W;
    const yB = ((1 - Math.log(Math.tan((latB * Math.PI) / 180) + 1 / Math.cos((latB * Math.PI) / 180)) / Math.PI) / 2) * W;
    for (let c = 0; c < COLS; c++) {
      const x0 = ((LON0 + c * STEP + 180) / 360) * W;
      let veg = 0, wat = 0, n = 0;
      for (let py = Math.floor(yT); py < Math.min(W, Math.ceil(yB)); py += 2) {
        for (let px = Math.floor(x0); px < Math.min(W, x0 + cellPx); px += 2) {
          const i = (py * W + px) * 3, R = rgb[i], G = rgb[i + 1], B = rgb[i + 2];
          n++;
          const bright = R + G + B;
          if (B > R + 10 && B >= G && bright < 420) { wat++; continue; }
          if (G > R + 8 && G > B + 8 && bright < 560) veg++;
        }
      }
      const vf = n ? veg / n : 0, wf = n ? wat / n : 0;
      green[r * COLS + c] = vf < 0.08 ? 0 : vf < 0.3 ? 1 : vf < 0.62 ? 2 : 3;
      water[r * COLS + c] = wf < 0.03 ? 0 : wf < 0.18 ? 1 : wf < 0.55 ? 2 : 3;
    }
  }
  return { green, water };
}

console.log("Building world grids (2°)…");
console.log("· night lights (GIBS VIIRS z2)");
const night = await buildNight();
console.log("· vegetation + water (Sentinel-2 cloudless z3)");
const gw = await buildGreenWater();
console.log("· elevation (Open-Meteo, ~161 batches)");
const elev = await buildElevation();
await mkdir(OUT_DIR, { recursive: true });
const out = { step: STEP, lat0: LAT0, lon0: LON0, rows: ROWS, cols: COLS, elev, night, green: gw.green, water: gw.water };
await writeFile(path.join(OUT_DIR, "world-2deg.json"), JSON.stringify(out));
console.log(`✓ wrote ${path.join(OUT_DIR, "world-2deg.json")} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);
