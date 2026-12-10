// Vercel serverless function: target "field notebook" readings — concrete values
// (elevation, relief, LST, NDVI, night-light class, water fraction) sampled at
// the round's target point. Best-effort per source; a null field just hides that
// note in the UI. Cached hard at the edge (same point → same reading).
import { getReading, hotlinked, limitado } from "../lib/eo-core.mjs";

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).send("forbidden");
  const espera = limitado(req, 90);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).send("too many requests"); }
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  // Validar rango real (ver api/scene.js): coordenadas fuera del planeta no deben
  // poder disparar sondeos caros en Copernicus.
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return res.status(400).send("bad request");
  }
  try {
    const out = await getReading(lat, lon, process.env.CDSE_CLIENT_ID, process.env.CDSE_CLIENT_SECRET);
    res.setHeader("Content-Type", "application/json");
    // Si alguna nota ha salido del respaldo sin clave, la cache es CORTA: la de
    // Copernicus tiene que poder recuperar su sitio cuando vuelva la cuota. La
    // que ya viene entera de Copernicus no va a cambiar nunca, y se marca como
    // hasta ahora.
    const conRespaldo = Object.values(out.fuente || {}).some((v) => v === "nasa");
    res.setHeader("Cache-Control", conRespaldo ? "public, max-age=3600" : "public, max-age=31536000, immutable");
    return res.status(200).send(JSON.stringify(out));
  } catch {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.status(200).send("{}");
  }
}
