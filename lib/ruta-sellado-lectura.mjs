// Lectura del cuaderno de campo de una ronda sellada.
//
// Los mismos valores de siempre (elevacion, relieve, brillo termico, NDVI, clase
// de luz nocturna, fraccion de agua y procedencia de la escena), pedidos con un
// vale. Ninguno de esos campos lleva coordenada: son justo las pistas que el
// jugador tiene que interpretar.
//
// Por dentro se pide a /api/reading, que es donde esta la cache por coordenada.
import { limitado, hotlinked } from "./eo-core.mjs";
import { abre } from "./vales.mjs";

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).json({});
  const espera = limitado(req, 90);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({}); }

  const objetivo = abre(req.query.vale);
  if (!objetivo) return res.status(400).json({});

  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "eoguessr.app");
  const esquema = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";

  try {
    const up = await fetch(
      esquema + "://" + host + "/api/reading?lat=" + objetivo.lat.toFixed(4) + "&lon=" + objetivo.lng.toFixed(4),
      { headers: { Referer: esquema + "://" + host + "/" } },
    );
    const j = up.ok ? await up.json() : {};
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.status(200).json(j || {});
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({});
  }
}
