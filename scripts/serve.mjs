/**
 * EOGuessr local server. Serves app/ as it is and adds the two live features
 * through the keyless proxy:
 *
 *   GET /api/scene?lat&lon&layer&zoom  -> real Copernicus/NASA PNG (disk-cached)
 *   GET /api/place?lat&lon             -> reverse-geocoded place name
 *
 * Credentials stay server-side (.env.local).
 *
 * Run: node scripts/serve.mjs   (or: npm run dev)
 */
import { createServer } from "node:http";
import { readFile, writeFile, mkdir, access, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchProcessImg,
  fetchNightPng,
  fetchCloudlessJpg,
  IMG_MIME,
  getToken,
  getReading,
  reverseGeocode,
  LAYER_SOURCE,
  hayUnidades,
  fetchGibsCapa,
} from "../lib/eo-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_DIR = path.join(ROOT, "app");
const CACHE_DIR = path.join(ROOT, "data", "eo-cache");
const PLACE_DIR = path.join(CACHE_DIR, "places");
const PORT = Number(process.env.PORT || 5173);
const LAYERS = new Set(Object.keys(LAYER_SOURCE));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

const exists = (p) => access(p).then(() => true, () => false);

/** 1×1 transparent PNG — returned on any failure so the procedural scene shows
 *  through the <img> instead of a broken-image icon. */
const TRANSPARENT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);
const sendTransparent = (res) => {
  res.writeHead(200, { "Content-Type": "image/png", "Access-Control-Allow-Origin": "*" });
  res.end(TRANSPARENT_PNG);
};

async function loadEnv() {
  try {
    const raw = await readFile(path.join(ROOT, ".env.local"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* no .env.local — real imagery just falls back to procedural */
  }
}

const key = (lat, lon) => `${Number(lat).toFixed(3)}_${Number(lon).toFixed(3)}`;

async function handleScene(url, res) {
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  const layer = url.searchParams.get("layer") || "";
  const zoom = Number(url.searchParams.get("zoom") || 9);
  const year = Number(url.searchParams.get("year") || 0) || 0; // Time Machine: yearly cloudless
  const sizeQ = Math.round(Number(url.searchParams.get("size")) || 0);
  const size = sizeQ >= 256 && sizeQ <= 1024 ? sizeQ : undefined;
  // Mismo rango que la funcion de produccion (api/scene.js): coordenadas fuera
  // del planeta no deben poder disparar un render caro en Copernicus.
  if (
    !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    !Number.isFinite(lon) || lon < -180 || lon > 180 ||
    !Number.isFinite(zoom) || zoom < 1 || zoom > 15 ||
    !LAYERS.has(layer)
  ) {
    res.writeHead(400).end("bad request");
    return;
  }
  // La cache local guarda .jpg desde que las capas viajan en JPEG: asi un fichero
  // PNG viejo nunca se sirve con la cabecera nueva.
  const file = path.join(CACHE_DIR, `${key(lat, lon)}_z${zoom}_${layer}${year ? "_y" + year : ""}${size ? "_s" + size : ""}.jpg`);
  const send = (buf) => {
    res.writeHead(200, {
      "Content-Type": IMG_MIME,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(buf);
  };
  if (await exists(file)) return send(await readFile(file));
  try {
    let img;
    if (layer === "night_lights") {
      img = await fetchNightPng(lat, lon, zoom, size, IMG_MIME);
    } else if (layer === "true_color") {
      img = await fetchCloudlessJpg(lat, lon, zoom, size, year || 2024); // keyless cloudless base
    } else {
      const id = process.env.CDSE_CLIENT_ID;
      const secret = process.env.CDSE_CLIENT_SECRET;
      // Sin credenciales o sin unidades de proceso, la equivalente de la NASA.
      // No se guarda en la cache de disco, que es para siempre: es una sustituta.
      if (!id || !secret || !(await hayUnidades(id, secret))) {
        try {
          const alt = await fetchGibsCapa(layer, lat, lon, zoom, size);
          res.writeHead(200, { "Content-Type": IMG_MIME, "Cache-Control": "public, max-age=3600", "X-EO-Fuente": "nasa" });
          return res.end(alt);
        } catch (e) { return sendTransparent(res); }
      }
      const token = await getToken(id, secret);
      img = await fetchProcessImg(token, layer, lat, lon, zoom, size);
    }
    await writeFile(file, img);
    send(img);
  } catch {
    // Copernicus miss (no cloud-free granule, etc.) → let the procedural scene show.
    sendTransparent(res);
  }
}

async function handleReading(url, res) {
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.writeHead(400).end("bad request");
    return;
  }
  const file = path.join(PLACE_DIR, `rd_${key(lat, lon)}.json`);
  const send = (body) =>
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }).end(body);
  if (await exists(file)) return send(await readFile(file));
  try {
    const body = JSON.stringify(await getReading(lat, lon, process.env.CDSE_CLIENT_ID, process.env.CDSE_CLIENT_SECRET));
    await writeFile(file, body);
    send(body);
  } catch (e) {
    send("{}"); // never block the game on a reading
  }
}

async function handlePlace(url, res) {
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    res.writeHead(400).end("bad request");
    return;
  }
  const file = path.join(PLACE_DIR, `${key(lat, lon)}.json`);
  const send = (body) =>
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }).end(body);
  if (await exists(file)) return send(await readFile(file));
  try {
    const body = JSON.stringify(await reverseGeocode(lat, lon));
    await writeFile(file, body);
    send(body);
  } catch (e) {
    send(JSON.stringify({ name: "Location on Earth", error: String(e).slice(0, 120) }));
  }
}

// Text assets we gzip; hashed/static assets we let the browser cache hard.
const GZIP_EXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg"]);
const LONG_CACHE_EXT = new Set([".js", ".mjs", ".css", ".png", ".jpg", ".svg", ".ico", ".woff2", ".webp"]);
// Tiny in-memory cache of gzipped bytes so we compress each file once.
const gzipCache = new Map();

async function serveStatic(pathname, res, acceptsGzip) {
  // Decode + normalize; keep inside APP_DIR.
  let rel = decodeURIComponent(pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const target = path.normalize(path.join(APP_DIR, rel));
  if (!target.startsWith(APP_DIR)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  try {
    const s0 = await stat(target);
    const file = s0.isDirectory() ? path.join(target, "index.html") : target;
    // Una carpeta sin index.html tumbaba el proceso entero: el stat era el del
    // directorio y createReadStream fallaba en asincrono, fuera del alcance de
    // este try/catch. Medimos el fichero de verdad (si no existe, cae al 404 de
    // abajo) y ademas atamos el error del stream a una respuesta normal.
    const s = s0.isDirectory() ? await stat(file) : s0;
    const ext = path.extname(file).toLowerCase();
    const headers = { "Content-Type": MIME[ext] || "application/octet-stream" };
    // Cache-Control: HTML is short-lived (it's edited); other assets cache hard.
    headers["Cache-Control"] = ext === ".html" ? "no-cache" : LONG_CACHE_EXT.has(ext) ? "public, max-age=604800" : "public, max-age=3600";

    if (acceptsGzip && GZIP_EXT.has(ext)) {
      const cacheKey = `${file}:${s.mtimeMs}`;
      let buf = gzipCache.get(cacheKey);
      if (!buf) {
        buf = gzipSync(await readFile(file), { level: 6 });
        gzipCache.set(cacheKey, buf);
      }
      headers["Content-Encoding"] = "gzip";
      headers["Content-Length"] = buf.length;
      res.writeHead(200, headers);
      res.end(buf);
      return;
    }
    headers["Content-Length"] = s.size;
    res.writeHead(200, headers);
    const stream = createReadStream(file);
    stream.on("error", () => { try { res.end(); } catch (e) {} });
    stream.pipe(res);
  } catch {
    res.writeHead(404).end("not found");
  }
}

await loadEnv();
await mkdir(PLACE_DIR, { recursive: true });

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/api/hero") {
    const { HERO_URLS, ACADE, renderAcade } = await import("../api/hero.js");
    const id = url.searchParams.get("id") || "";
    if (ACADE[id]) {
      // Academy Copernicus layer: render once, disk-cache like the scenes.
      const file = path.join(CACHE_DIR, "hero_" + id + ".png");
      try {
        const buf = await readFile(file);
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" });
        return res.end(buf);
      } catch {}
      try {
        const png = await renderAcade(id);
        await writeFile(file, png);
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" });
        return res.end(png);
      } catch (e) {
        console.warn("hero acade miss:", id, e.message);
        const px = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=60" });
        return res.end(px);
      }
    }
    const u = HERO_URLS[id];
    if (!u) { res.writeHead(400); return res.end("bad id"); }
    res.writeHead(302, { Location: u, "Cache-Control": "public, max-age=3600" });
    return res.end();
  }
  if (url.pathname === "/api/submit-daily") {
    // Dev: sin service-role key no insertamos; devolvemos el marcador recalculado
    // para poder probar la paridad servidor/cliente en local.
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      const { computeDailyScore } = await import("../lib/daily-core.mjs");
      const b = JSON.parse(body || "{}");
      const r = computeDailyScore(b.seed, b.pins, b.layers, b.bets);
      // Mismo contrato que producción: day derivado de la semilla (día UTC).
      const day = Math.floor((Date.parse(String(b.seed || "").slice(6) + "T00:00:00Z") - Date.UTC(2025, 0, 4)) / 86400000);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(Object.assign({ ok: true, dev: true, score: r.score, eff: r.eff }, Number.isFinite(day) ? { day } : {})));
    } catch (e) { res.writeHead(400); return res.end("{}"); }
  }
  // Rutas del torneo y de la ronda sellada: se ejecuta la MISMA funcion que en
  // produccion, con un adaptador de peticion y respuesta. Asi lo que se prueba
  // en local es lo que se despliega, sin una segunda implementacion.
  if (url.pathname === "/api/sellado" || url.pathname === "/api/torneo") {
    const grupo = url.pathname.slice(5);
    const ACCIONES = {
      sellado: ["rondas", "vista", "tesela", "lectura", "pin", "calienta"],
      torneo: ["evento", "unirse", "tablero", "avisar"],
    }[grupo];
    const a = url.searchParams.get("a") || "";
    if (!ACCIONES || ACCIONES.indexOf(a) < 0) { res.writeHead(404); return res.end("no such action"); }
    let cuerpo = "";
    if (req.method === "POST") for await (const trozo of req) cuerpo += trozo;
    const peticion = {
      method: req.method,
      headers: req.headers,
      query: Object.fromEntries(url.searchParams),
      body: cuerpo || undefined,
    };
    const respuesta = {
      _codigo: 200,
      setHeader: (k, v) => res.setHeader(k, v),
      status(c) { this._codigo = c; return this; },
      json(o) { res.writeHead(this._codigo, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); return this; },
      send(b) { res.writeHead(this._codigo); res.end(b); return this; },
    };
    try {
      const mod = await import("../lib/ruta-" + grupo + "-" + a + ".mjs");
      await mod.default(peticion, respuesta);
    } catch (e) {
      console.error("  ! " + grupo + "/" + a + ": " + e.message);
      if (!res.headersSent) { res.writeHead(500); res.end("error"); }
    }
    return;
  }
  // ?estado=1 lo contesta la MISMA funcion que en produccion: es una pregunta
  // por la cuenta de Copernicus, no una imagen, y el proxy local no sabe de eso.
  if (url.pathname === "/api/scene" && url.searchParams.get("estado")) {
    const mod = await import("../api/scene.js");
    const respuesta = {
      _codigo: 200,
      setHeader: (k, v) => res.setHeader(k, v),
      status(c) { this._codigo = c; return this; },
      json(o) { res.writeHead(this._codigo, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); return this; },
      send(bb) { res.writeHead(this._codigo); res.end(bb); return this; },
    };
    try { await mod.default({ method: "GET", headers: req.headers, query: Object.fromEntries(url.searchParams) }, respuesta); }
    catch (e) { if (!res.headersSent) { res.writeHead(500); res.end("error"); } }
    return;
  }
  if (url.pathname === "/api/scene") return handleScene(url, res);
  if (url.pathname === "/api/place") return handlePlace(url, res);
  if (url.pathname === "/api/reading") return handleReading(url, res);
  const acceptsGzip = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  return serveStatic(url.pathname, res, acceptsGzip);
}).listen(PORT, () => {
  console.log(`\n  EOGuessr → http://localhost:${PORT}/`);
  console.log(`  serving: ${path.relative(ROOT, APP_DIR)}`);
  console.log(`  live imagery proxy: /api/scene  ·  /api/place`);
  console.log(process.env.CDSE_CLIENT_ID ? "  Copernicus credentials: loaded\n" : "  Copernicus credentials: MISSING (real imagery falls back to procedural)\n");
});
