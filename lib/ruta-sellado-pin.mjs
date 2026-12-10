// Cierra una ronda del intento: el veredicto lo da el servidor.
//
// El cliente manda su chincheta y el vale. El servidor abre el vale, comprueba
// que el intento sigue vivo y que esa ronda no estaba ya cerrada, calcula la
// distancia y los puntos con las MISMAS formulas que el resto del juego, apunta
// el resultado en la fila del intento y solo entonces devuelve la coordenada.
//
// Una ronda se cierra UNA vez. Reenviar la misma chincheta, o probar otra
// distinta despues, devuelve lo que ya habia apuntado.
import { limitado, hotlinked, reverseGeocode } from "./eo-core.mjs";
import { abre } from "./vales.mjs";
import { distKm, accPts, betMult, LAYER_COST } from "./daily-core.mjs";
import { porId, caducado, restante, apuntaRonda } from "./intentos.mjs";

const APUESTAS = new Set([0, 25, 100, 300, 1000]);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (hotlinked(req)) return res.status(403).json({ error: "forbidden" });
  const espera = limitado(req, 90);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({ error: "too many requests" }); }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ error: "bad json" }); } }
  body = body || {};

  const objetivo = abre(body.vale);
  if (!objetivo) return res.status(400).json({ error: "bad voucher" });

  const ahora = Date.now();
  res.setHeader("Cache-Control", "no-store");

  // ── el intento manda ───────────────────────────────────────────────────────
  let intento = null, respaldo = "ninguno";
  if (objetivo.intento) {
    try { const r = await porId(objetivo.intento); intento = r.intento; respaldo = r.respaldo; } catch (e) { intento = null; }
  }

  if (intento) {
    if (caducado(intento, ahora)) {
      return res.status(409).json({ error: "attempt closed", cerrado: true, total: intento.total | 0 });
    }
    const yaHecha = (intento.rondas || []).find((r) => (r.i | 0) === (objetivo.i | 0));
    if (yaHecha) {
      // Ronda ya cerrada: se devuelve lo mismo que la primera vez. Ni se
      // recalcula ni se guarda otra cosa.
      return res.status(200).json({
        d: yaHecha.d | 0, pts: yaHecha.pts | 0, apuesta: yaHecha.apuesta || null,
        objetivo: { lat: yaHecha.lat, lng: yaHecha.lng },
        lugar: yaHecha.lugar ? { name: yaHecha.lugar } : null,
        i: objetivo.i, repetida: true, restanteSeg: restante(intento, ahora), anclado: respaldo,
      });
    }
  }

  // ── veredicto ──────────────────────────────────────────────────────────────
  const lat = Number(body.lat), lng = Number(body.lng);
  // Ojo con el null: Number(null) es 0 y Number.isFinite(0) es cierto, asi que
  // una ronda SIN chincheta se puntuaba como un pinchazo en el golfo de Guinea.
  const hayPin = body.lat != null && body.lng != null &&
    Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  const d = hayPin ? distKm({ lat, lng }, { lat: objetivo.lat, lng: objetivo.lng }) : 20000;

  let pts = accPts(d);
  const apuesta = (body.apuesta | 0);
  let apostado = null;
  if (APUESTAS.has(apuesta) && apuesta > 0 && hayPin) {
    const ganada = d <= apuesta;
    pts = Math.round(pts * (ganada ? betMult(apuesta) : 0.25));
    apostado = { r: apuesta, ganada, mult: betMult(apuesta) };
  }

  // Lo gastado en capas esta ronda. Se filtra a las capas conocidas y se acota,
  // porque viene del cliente: sin esto, recargar devolvia las monedas y se
  // compraba todo gratis en cada ronda.
  const capas = Array.isArray(body.capas) ? body.capas.filter((x) => Object.prototype.hasOwnProperty.call(LAYER_COST, x)) : [];
  const gasto = Math.max(0, Math.min(1000, capas.reduce((a2, x) => a2 + (LAYER_COST[x] || 0), 0)));

  let lugar = null;
  try { lugar = await reverseGeocode(objetivo.lat, objetivo.lng); } catch (e) { lugar = null; }

  // ── se apunta en el intento ────────────────────────────────────────────────
  let cerrado = false, quedan = null, saldo = null, totalIntento = null;
  if (intento) {
    try {
      const r = await apuntaRonda(intento, {
        i: objetivo.i | 0,
        pin: hayPin ? { lat: Math.round(lat * 1e4) / 1e4, lng: Math.round(lng * 1e4) / 1e4 } : null,
        d: Math.round(d), pts, apuesta: apostado, capas, gasto,
        lat: objetivo.lat, lng: objetivo.lng,
        lugar: lugar && lugar.name ? lugar.name : null,
        en: new Date(ahora).toISOString(),
      }, ahora);
      cerrado = !!r.intento.cerrado_en;
      quedan = restante(r.intento, ahora);
      saldo = Math.max(0, 1000 - (r.intento.rondas || []).reduce((a2, x) => a2 + (x.gasto | 0), 0));
      totalIntento = r.intento.total | 0;
    } catch (e) { /* si no se pudo apuntar, el veredicto sigue siendo valido */ }
  }

  return res.status(200).json({
    d: Math.round(d),
    pts,
    apuesta: apostado,
    // La coordenada sale de aqui y de ningun otro sitio, y solo despues de que
    // la ronda este cerrada.
    objetivo: { lat: objetivo.lat, lng: objetivo.lng },
    lugar: lugar && lugar.name ? lugar : null,
    i: objetivo.i,
    intentoCerrado: cerrado,
    restanteSeg: quedan,
    monedas: saldo,
    totalIntento: totalIntento,
    anclado: respaldo,
  });
}
