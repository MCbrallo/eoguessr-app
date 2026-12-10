// Capa de pista de una ronda sellada: la misma imagen de siempre, pedida con un
// vale en vez de con una coordenada.
//
// Por dentro se pide a /api/scene, que es donde vive la cache de edge por
// coordenada. Asi dos jugadores a los que les toque el mismo punto comparten el
// render caro (15 segundos en Copernicus) aunque sus vales sean distintos, y el
// navegador sigue sin ver la coordenada.
import { limitado, limitadoPor, hotlinked, IMG_MIME } from "./eo-core.mjs";
import { abre } from "./vales.mjs";

const CAPAS = new Set(["true_color", "ndvi", "water_index", "elevation", "land_surface_temperature", "night_lights"]);
const ANOS = new Set([2017, 2024]);

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).send("forbidden");
  const espera = limitado(req, 300);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).send("too many requests"); }

  const objetivo = abre(req.query.vale);
  if (!objetivo) return res.status(400).send("bad voucher");

  // Cuota por ronda: seis capas, dos anos de la base y algun reintento caben de
  // sobra en cuarenta. Lo que no cabe es rendir cientos de escenas con un vale.
  const suyo = limitadoPor("v:" + (objetivo.intento || objetivo.jugador) + ":" + objetivo.i, 40);
  if (suyo) { res.setHeader("Retry-After", String(suyo)); return res.status(429).send("voucher quota"); }

  const capa = String(req.query.capa || "");
  if (!CAPAS.has(capa)) return res.status(400).send("bad layer");
  const zoom = Math.max(1, Math.min(15, Number(req.query.zoom) || 7));
  const tam = Math.round(Number(req.query.size) || 0);
  const ano = Number(req.query.ano) || 0;

  const partes = [
    "lat=" + objetivo.lat.toFixed(4),
    "lon=" + objetivo.lng.toFixed(4),
    "layer=" + capa,
    "zoom=" + zoom,
    "v=6",
  ];
  if (tam >= 256 && tam <= 1024) partes.push("size=" + tam);
  if (ANOS.has(ano)) partes.push("year=" + ano);

  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "eoguessr.app");
  const esquema = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";

  try {
    const up = await fetch(esquema + "://" + host + "/api/scene?" + partes.join("&"), {
      headers: { Referer: esquema + "://" + host + "/" },
    });
    const buf = Buffer.from(await up.arrayBuffer());
    res.setHeader("Content-Type", up.headers.get("content-type") || IMG_MIME);
    // Privada: el vale es de un jugador, asi que esto no se comparte en el edge.
    // El render caro ya se comparte por debajo, en /api/scene.
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.status(up.ok ? 200 : 502).send(buf);
  } catch (e) {
    return res.status(502).send("upstream");
  }
}
