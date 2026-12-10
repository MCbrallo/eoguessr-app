// Lo que se puede contar de un evento sin ser nadie: como se llama, cuando es,
// en que estado esta y cuanta gente se ha apuntado. Ni un correo, ni un mote de
// otra persona, ni el secreto del sorteo.
//
// Sirve para dos cosas: la pantalla que sale al escanear el cartel (busca por
// codigo) y la sala de espera (que ademas presenta su pase para saber si esa
// persona ya estaba dentro).
import { limitado, hotlinked } from "./eo-core.mjs";
import { eventoPorCodigo, eventoPorSlug, cuantosInscritos, inscripcionPorId, abrePase, hayBase } from "./torneo.mjs";

const publico = (e, inscritos) => ({
  slug: e.slug,
  nombre: e.nombre,
  estado: e.estado,
  inicio: e.inicio,
  fin: e.fin,
  rondas: e.rondas | 0,
  minutos: e.minutos | 0,
  premio: e.premio || null,
  contacto: e.contacto || null,
  inscritos: inscritos | 0,
});

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).json({ error: "forbidden" });
  const espera = limitado(req, 120);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).json({ error: "too many requests" }); }
  if (!hayBase()) return res.status(503).json({ error: "server not configured" });

  const codigo = String(req.query.codigo || "").slice(0, 40);
  const pase = String(req.query.pase || "").slice(0, 400);
  res.setHeader("Cache-Control", "no-store");

  try {
    // Con pase: se responde SU evento, sin tener que reescribir el codigo.
    if (pase) {
      const p = abrePase(pase);
      if (!p) return res.status(400).json({ error: "bad pass" });
      const e = await eventoPorSlug(p.evento);
      if (!e) return res.status(404).json({ error: "no event" });
      const ins = await inscripcionPorId(p.inscripcion);
      return res.status(200).json({
        evento: publico(e, await cuantosInscritos(e.slug)),
        inscrito: !!ins,
        mote: ins ? ins.mote : null,
      });
    }

    if (!codigo) return res.status(400).json({ error: "no code" });
    const e = await eventoPorCodigo(codigo);
    if (!e) return res.status(404).json({ error: "no event" });
    return res.status(200).json({ evento: publico(e, await cuantosInscritos(e.slug)), inscrito: false, mote: null });
  } catch (err) {
    return res.status(503).json({ error: "unavailable" });
  }
}
