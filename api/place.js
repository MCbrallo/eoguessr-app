// Vercel serverless function: reverse-geocode a coordinate to a place name for
// the reveal. Cached at the edge (results are stable for a coordinate).
//
// Por detras esto llama a Nominatim, cuya politica de uso prohibe las consultas
// sistematicas, exige identificarse con un contacto real y bloquea por IP a
// quien se pasa. Asi que aqui va lo mismo que en el resto de proxys: cortafuegos
// de enlace externo, validacion de rango y freno por IP. Si nos bloquean, la
// revelacion del lugar deja de funcionar para todo el mundo.
import { reverseGeocode, hotlinked, limitado } from "../lib/eo-core.mjs";

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).send("forbidden");
  const espera = limitado(req, 90);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({ name: "Location on Earth" }); }
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return res.status(400).json({ name: "Location on Earth" });
  }
  res.setHeader("Cache-Control", "public, max-age=86400");
  try {
    return res.status(200).json(await reverseGeocode(lat, lon));
  } catch {
    // Never block the reveal on geocoding.
    return res.status(200).json({ name: "Location on Earth" });
  }
}
