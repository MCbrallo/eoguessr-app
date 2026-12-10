// Apuntarse a un torneo: codigo del cartel, correo y mote.
//
// Devuelve un PASE, que es la identidad de esa persona en el navegador: va
// sellado con la clave del servidor, asi que se puede guardar y presentar pero
// no fabricar. A partir de aqui los intentos cuelgan de la inscripcion y no de
// un identificador que se inventa el cliente, que era el agujero que quedaba.
//
// No se verifica el correo en este momento, a proposito: quien escanea un cartel
// tiene que entrar de una. El correo se usa para avisar del comienzo, y ese
// aviso llevara un enlace personal que sirve tambien para recuperar el pase en
// otro dispositivo.
import { limitado, hotlinked } from "./eo-core.mjs";
import { eventoPorCodigo, inscribe, sellaPase, cuantosInscritos, hayBase } from "./torneo.mjs";

const MOTIVOS = {
  correo: "That email does not look right",
  mote: "Pick a call sign of 3 to 18 letters or numbers",
  "mote-repetido": "That call sign is taken",
  repetida: "You are already in",
};

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (hotlinked(req)) return res.status(403).json({ error: "forbidden" });
  const espera = limitado(req, 20);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({ error: "too many requests" }); }
  if (!hayBase()) return res.status(503).json({ error: "server not configured" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { return res.status(400).json({ error: "bad json" }); } }
  body = body || {};
  res.setHeader("Cache-Control", "no-store");

  try {
    const e = await eventoPorCodigo(body.codigo);
    if (!e) return res.status(404).json({ error: "no event", motivo: "That code does not open any tournament" });
    if (e.estado === "cerrado") return res.status(409).json({ error: "closed", motivo: "This tournament is over" });

    const r = await inscribe({ evento: e.slug, correo: body.correo, mote: body.mote });
    if (r.error) return res.status(400).json({ error: r.error, motivo: MOTIVOS[r.error] || "Could not sign you up" });

    return res.status(200).json({
      pase: sellaPase(r.inscripcion),
      mote: r.inscripcion.mote,
      repetida: !!r.repetida,
      evento: {
        slug: e.slug, nombre: e.nombre, estado: e.estado,
        inicio: e.inicio, fin: e.fin, rondas: e.rondas | 0, minutos: e.minutos | 0,
        premio: e.premio || null, contacto: e.contacto || null,
        inscritos: await cuantosInscritos(e.slug),
      },
    });
  } catch (err) {
    return res.status(503).json({ error: "unavailable" });
  }
}
