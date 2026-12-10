// Abre el intento del dia, o devuelve el que ya estaba abierto.
//
// Bloque 1: el servidor sortea y el navegador recibe vales cifrados, asi que la
// respuesta deja de viajar en la barra de direcciones.
// Bloque 2: el intento queda ANCLADO. Recargar ya no da otra tirada, el dia lo
// pone el reloj del servidor y una ronda cerrada no se puede volver a jugar.
//
// Lo que sigue faltando, y es el bloque 3: la identidad. Hoy el identificador
// de jugador lo pone el navegador, asi que cambiarlo da un intento nuevo. Con
// cuentas, el ancla es de verdad.
import { limitado, hotlinked } from "./eo-core.mjs";
import { sella, haySecreto } from "./vales.mjs";
import { objetivosDe, Z_BASE, Z_MAX, centroVirtual, limitesVirtuales } from "./sellado.mjs";
import { abreOrecupera, diaServidor, caducado, restante, MINUTOS } from "./intentos.mjs";
import { abrePase, inscripcionPorId, eventoPorSlug } from "./torneo.mjs";
import { createHash } from "node:crypto";

const secretoEvento = () =>
  process.env.EO_SECRETO_EVENTO ||
  createHash("sha256").update(String(process.env.EO_SECRETO_VALES || process.env.CDSE_CLIENT_SECRET || "") + "|evento-eoguessr-v1").digest("hex");

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (hotlinked(req)) return res.status(403).json({ error: "forbidden" });
  const espera = limitado(req, 30);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({ error: "too many requests" }); }
  if (!haySecreto()) return res.status(503).json({ error: "server not configured" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ error: "bad json" }); } }
  body = body || {};

  const ahora = Date.now();
  const dia = diaServidor(ahora);

  // ── quien juega ────────────────────────────────────────────────────────────
  // Con pase, la identidad la pone el servidor: el navegador lo presenta pero no
  // puede fabricarlo. Sin pase se juega suelto, fuera de torneo.
  let jugador, evento = "libre", n = Math.max(1, Math.min(10, Number(body.n) || 5));
  if (body.pase) {
    const p = abrePase(body.pase);
    if (!p) return res.status(400).json({ error: "bad pass" });
    let ins = null, ev = null;
    try {
      ins = await inscripcionPorId(p.inscripcion);
      ev = await eventoPorSlug(p.evento);
    } catch (e) { return res.status(503).json({ error: "unavailable" }); }
    if (!ins || !ev) return res.status(404).json({ error: "no entry" });
    if (ev.estado !== "abierto") {
      // Todavia no se juega: la sala de espera se dibuja con esto.
      return res.status(409).json({
        error: "not open", estado: ev.estado,
        evento: { slug: ev.slug, nombre: ev.nombre, inicio: ev.inicio, fin: ev.fin },
      });
    }
    if (ev.inicio && dia < ev.inicio) return res.status(409).json({ error: "not started", estado: ev.estado, desde: ev.inicio });
    if (ev.fin && dia > ev.fin) return res.status(409).json({ error: "over", estado: ev.estado, hasta: ev.fin });
    jugador = ins.id;
    evento = ev.slug;
    n = Math.max(1, Math.min(10, ev.rondas | 0 || 5));
  } else {
    jugador = String(body.jugador || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "anonimo";
  }

  let abierto;
  try {
    abierto = await abreOrecupera({
      evento, jugador, dia, ahora,
      objetivos: objetivosDe(secretoEvento(), jugador, dia, n),
    });
  } catch (e) {
    return res.status(503).json({ error: "cannot open attempt" });
  }

  const intento = abierto.intento;
  const objetivos = intento.objetivos || [];
  const cerradas = (intento.rondas || []).map((r) => ({ i: r.i | 0, d: r.d | 0, pts: r.pts | 0, lugar: r.lugar || null, lat: r.lat, lng: r.lng, capas: r.capas || [] }));
  // El saldo de monedas tambien se recupera del servidor: si no, recargar las
  // devolvia a 1000 y las capas salian gratis.
  const monedas = Math.max(0, 1000 - (intento.rondas || []).reduce((a, r) => a + (r.gasto | 0), 0));

  res.setHeader("Cache-Control", "no-store");

  if (caducado(intento, ahora)) {
    // El intento del dia ya esta cerrado: no se reparten vales nuevos. Se
    // devuelve lo que hizo, para que la pantalla pueda contarlo.
    return res.status(200).json({
      dia, evento, jugador,
      cerrado: true,
      total: intento.total | 0,
      cerradas,
      monedas,
      anclado: abierto.respaldo,
    });
  }

  // Los vales se vuelven a sellar en cada peticion: son la llave para pedir las
  // imagenes, no el objetivo. El objetivo no se ha movido de la fila.
  const rondas = objetivos.map((p, i) => ({
    i,
    vale: sella({ lat: p.lat, lng: p.lng, i, jugador, dia, intento: intento.id }, Math.max(60, restante(intento, ahora) + 300)),
  })).filter((r) => !cerradas.some((c) => c.i === r.i));

  return res.status(200).json({
    dia, evento, jugador,
    cerrado: false,
    nuevo: !!abierto.nuevo,
    restanteSeg: restante(intento, ahora),
    minutos: MINUTOS,
    rondas,
    cerradas,
    monedas,
    total: intento.total | 0,
    // Con que respaldo se esta anclando. En produccion tiene que decir
    // "supabase"; si dice "memoria" es que falta ejecutar db/schema-v8.
    anclado: abierto.respaldo,
    marco: { zBase: Z_BASE, zMax: Z_MAX, centro: centroVirtual(), limites: limitesVirtuales() },
  });
}
