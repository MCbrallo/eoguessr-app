// Clasificacion del evento.
//
// Sale de la tabla de intentos, que la apunta el servidor: la suma de los
// intentos CERRADOS de cada participante. Nada de lo que manda el navegador
// entra aqui. Se enseña el mote y nunca el correo.
import { limitado, hotlinked } from "./eo-core.mjs";
import { eventoPorSlug, tablero, abrePase, inscripcionPorId, hayBase } from "./torneo.mjs";

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).json({ error: "forbidden" });
  const espera = limitado(req, 120);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({ error: "too many requests" }); }
  if (!hayBase()) return res.status(503).json({ error: "server not configured" });

  const pase = String(req.query.pase || "").slice(0, 400);
  let slug = String(req.query.evento || "").slice(0, 60);
  let yo = null;

  try {
    if (pase) {
      const p = abrePase(pase);
      if (!p) return res.status(400).json({ error: "bad pass" });
      slug = p.evento;
      const ins = await inscripcionPorId(p.inscripcion);
      yo = ins ? ins.mote : null;
    }
    if (!slug) return res.status(400).json({ error: "no event" });
    const e = await eventoPorSlug(slug);
    if (!e || e.estado === "borrador") return res.status(404).json({ error: "no event" });

    const filas = await tablero(slug, 50);
    // Media hora de cache en el borde: un tablero de torneo no necesita ir al
    // segundo y asi una rafaga de gente no se traduce en una rafaga de consultas.
    res.setHeader("Cache-Control", "public, max-age=30");
    return res.status(200).json({
      evento: { slug: e.slug, nombre: e.nombre, estado: e.estado, inicio: e.inicio, fin: e.fin },
      yo,
      filas,
    });
  } catch (err) {
    return res.status(503).json({ error: "unavailable" });
  }
}
