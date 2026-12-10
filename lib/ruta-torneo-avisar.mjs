// El aviso de arranque del torneo.
//
// Es la unica pieza del torneo con dependencia de fuera: hace falta un
// proveedor de correo. Asi que hace las dos cosas:
//
//   · si hay RESEND_API_KEY, envia el aviso a quien todavia no lo tiene y lo
//     apunta en su fila, para que reintentar no mande el correo dos veces
//   · si no la hay, NO finge que lo mando: devuelve la lista de destinatarios
//     con su enlace personal para enviarlos a mano, y no marca nada
//
// El enlace lleva el pase, asi que quien lo abra entra directamente en
// cualquier dispositivo, sin escribir nada.
import { eventoPorSlug, eventoAbierto, listaInscripciones, marcaAvisada, sellaPase, hayBase } from "./torneo.mjs";

const SUPA_URL = (process.env.SUPABASE_URL || "https://jhwrflwqsltdhlhkpuqp.supabase.co").replace(/\/+$/, "");
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const RESEND = process.env.RESEND_API_KEY || "";
const REMITENTE = process.env.EO_REMITENTE || "EOGuessr <onboarding@resend.dev>";

function autorizado(req) {
  // SOLO la llave de administracion. La de la tarea diaria (CRON_SECRET) sirve
  // para precalentar escenas, no para escribirle a todo el mundo.
  const esperado = String(process.env.EO_LLAVE_ADMIN || "").trim();
  if (!esperado) return false;
  const dado = String(req.query.llave || (req.headers && req.headers.authorization) || "").replace(/^Bearer /, "").trim();
  return dado === esperado;
}

const asunto = (ev) => "El torneo empieza hoy · " + ev.nombre;

const cuerpo = (ev, mote, enlace) => [
  "Hola " + mote + ",",
  "",
  ev.nombre + " empieza hoy. Cada dia tienes " + (ev.rondas | 0) + " escenas y un solo intento,",
  "con objetivos que son solo tuyos: no hay nada que contarse entre participantes.",
  "",
  "Entra aqui, ya identificado:",
  enlace,
  "",
  ev.premio ? ("Premio: " + ev.premio) : "",
  ev.fin ? ("El torneo termina el " + ev.fin + ".") : "",
  "",
  "Si algo no funciona, responde a este correo.",
  "",
  "EOGuessr",
].filter((x) => x !== "").join("\n");

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!autorizado(req)) return res.status(401).json({ error: "no key" });
  if (!hayBase()) return res.status(503).json({ error: "server not configured" });

  const slug = String(req.query.evento || "").slice(0, 60);
  const tope = Math.max(1, Math.min(100, Number(req.query.cuantos) || 50));
  const prueba = String(req.query.prueba || "") === "1";

  try {
    const ev = (slug ? await eventoPorSlug(slug) : null) || await eventoAbierto();
    if (!ev) return res.status(404).json({ error: "no event" });

    const gente = await listaInscripciones(ev.slug, { cuantos: tope, sinAvisar: true });

    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "eoguessr.app");
    const esquema = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
    const enlaceDe = (ins) => esquema + "://" + host + "/?torneo=" + encodeURIComponent(ev.codigo) +
      "&pase=" + encodeURIComponent(sellaPase(ins));

    // Sin proveedor no se finge: se devuelve la lista para mandarla a mano.
    if (!RESEND || prueba) {
      return res.status(200).json({
        enviado: false,
        motivo: prueba ? "modo prueba" : "sin proveedor de correo (falta RESEND_API_KEY)",
        evento: ev.slug,
        pendientes: gente.length,
        asunto: asunto(ev),
        avisos: gente.map((x) => ({ correo: x.correo, mote: x.mote, enlace: enlaceDe(x), texto: cuerpo(ev, x.mote, enlaceDe(x)) })),
      });
    }

    let enviados = 0;
    const fallos = [];
    for (const ins of gente) {
      try {
        const env = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: REMITENTE,
            to: [ins.correo],
            subject: asunto(ev),
            text: cuerpo(ev, ins.mote, enlaceDe(ins)),
          }),
        });
        if (!env.ok) { fallos.push(ins.correo + ": " + env.status); continue; }
        // Se apunta DESPUES de enviar: si el envio falla, se reintenta luego.
        await marcaAvisada(ins.id);
        enviados++;
      } catch (e) { fallos.push(ins.correo + ": red"); }
    }

    return res.status(200).json({ enviado: true, evento: ev.slug, pendientes: gente.length, enviados, fallos });
  } catch (e) {
    return res.status(503).json({ error: "unavailable" });
  }
}
