// Vercel serverless function: live Earth-Observation imagery. The Copernicus
// secret stays server-side (env vars). Responses are marked immutable so
// Vercel's edge CDN caches them — repeat requests never re-hit Copernicus.
import { fetchProcessImg, fetchNightPng, fetchCloudlessJpg, getToken, LAYER_SOURCE, IMG_MIME, hotlinked, limitado,
  unidadesRestantes, hayUnidades, fetchGibsCapa, RESPALDO_NASA } from "../lib/eo-core.mjs";

const LAYERS = new Set(Object.keys(LAYER_SOURCE));

// 1×1 transparent PNG — returned on any miss so the procedural scene shows
// through the client's <img> instead of a broken-image icon.
const TRANSPARENT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);
// Las capas de pista viajan en JPEG (una decima parte del peso que el PNG, misma
// lectura: son mapas de color sin transparencia). El unico PNG que queda es el
// 1x1 transparente del fallback, que si necesita canal alfa.
const sendImg = (res, buf, cacheable, mime) => {
  res.setHeader("Content-Type", mime || IMG_MIME);
  res.setHeader("Cache-Control", cacheable ? "public, max-age=31536000, immutable" : "public, max-age=60");
  res.status(200).send(buf);
};

/**
 * Sirve la equivalente de la NASA. La cache es CORTA a proposito: la imagen de
 * Copernicus se marca inmutable un ano porque no va a cambiar, pero esta es una
 * sustituta, y cuando vuelva la cuota la buena tiene que poder ocupar su sitio.
 */
async function respaldoNasa(res, layer, lat, lon, zoom, size) {
  if (!RESPALDO_NASA[layer]) {
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.status(200).send(TRANSPARENT);
  }
  try {
    const img = await fetchGibsCapa(layer, lat, lon, zoom, size);
    res.setHeader("Content-Type", IMG_MIME);
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("X-EO-Fuente", "nasa");
    return res.status(200).send(img);
  } catch (e) {
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.status(200).send(TRANSPARENT);
  }
}

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).send("forbidden");

  // ?estado=1 · si las capas de Copernicus se pueden servir ahora mismo. No
  // gasta unidades: pregunta por la cuenta, no por una imagen.
  if (req.query.estado) {
    const id = process.env.CDSE_CLIENT_ID, secret = process.env.CDSE_CLIENT_SECRET;
    res.setHeader("Cache-Control", "public, max-age=300");
    if (!id || !secret) return res.status(200).json({ copernicus: false, motivo: "sin credenciales" });
    try {
      const u = await unidadesRestantes(id, secret);
      const hay = u.quedan > 0;
      return res.status(200).json({
        copernicus: hay,
        quedan: u.quedan,
        total: u.total,
        // Con que se estan sirviendo las cuatro capas de senal ahora mismo.
        fuente: hay ? "copernicus" : "nasa",
        respaldo: hay ? null : Object.fromEntries(Object.entries(RESPALDO_NASA).map(([k, v]) => [k, v.fuente])),
      });
    } catch (e) {
      // Sin saberlo no se miente en ninguna direccion: se asume que si.
      return res.status(200).json({ copernicus: true, motivo: "no se pudo comprobar" });
    }
  }
  const espera = limitado(req, 300);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).send("too many requests"); }
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const layer = String(req.query.layer || "");
  const zoom = Number(req.query.zoom || 9);
  const year = Number(req.query.year || 0) || 0; // Time Machine: yearly cloudless
  // Tamaño opcional (256..1024). El impostor pide 512: idéntico al mostrado en
  // cuadrante pero se genera y transfiere mucho más rápido. Sin él → default.
  const sizeQ = Math.round(Number(req.query.size) || 0);
  const size = sizeQ >= 256 && sizeQ <= 1024 ? sizeQ : undefined;
  // Validar RANGO (no solo "es un número"): coordenadas basura no deben poder
  // disparar un render caro en Copernicus. Corta el abuso de cuota/coste antes
  // de tocar el upstream (la caché edge se evade variando lat/lon/zoom).
  if (
    !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    !Number.isFinite(lon) || lon < -180 || lon > 180 ||
    !Number.isFinite(zoom) || zoom < 1 || zoom > 15 ||
    !LAYERS.has(layer)
  ) {
    return res.status(400).send("bad request");
  }
  try {
    if (layer === "night_lights") {
      return sendImg(res, await fetchNightPng(lat, lon, zoom, size, IMG_MIME), true);
    }
    if (layer === "true_color") {
      return sendImg(res, await fetchCloudlessJpg(lat, lon, zoom, size, year || 2024), true); // keyless cloudless base
    }
    const id = process.env.CDSE_CLIENT_ID;
    const secret = process.env.CDSE_CLIENT_SECRET;
    if (!id || !secret) return respaldoNasa(res, layer, lat, lon, zoom, size);
    // Sin unidades de proceso no se intenta siquiera: se va al respaldo, que da
    // la misma lectura a este tamano de escena y no gasta cuota.
    if (!(await hayUnidades(id, secret))) return respaldoNasa(res, layer, lat, lon, zoom, size);
    const token = await getToken(id, secret);
    const img = await fetchProcessImg(token, layer, lat, lon, zoom, size);
    return sendImg(res, img, true);
  } catch (e) {
    // Sin unidades de proceso NO se devuelve la imagen transparente: eso significa
    // "aqui no hay pasada limpia" y haria pensar que el sitio esta vacio. Se dice
    // que la senal no esta disponible.
    if (e && e.sinCuota) return respaldoNasa(res, layer, lat, lon, zoom, size);
    // Copernicus miss (no cloud-free granule, etc.) → procedural fallback shows.
    return sendImg(res, TRANSPARENT, false, "image/png");
  }
}
