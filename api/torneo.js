// Despachador de las rutas torneo.
//
// Vercel cuenta cada fichero de api/ como una funcion y el plan admite doce.
// Estas 3 comparten una sola puerta y eligen por el parametro "a", que
// es lo mismo que tener 3 ficheros pero sin gastar 3 funciones.
// La logica de cada una vive en lib/ruta-torneo-*.mjs, sin cambiar.
import torneoEvento from "../lib/ruta-torneo-evento.mjs";
import torneoUnirse from "../lib/ruta-torneo-unirse.mjs";
import torneoTablero from "../lib/ruta-torneo-tablero.mjs";
import torneoAvisar from "../lib/ruta-torneo-avisar.mjs";

const RUTAS = {
  evento: torneoEvento,
  unirse: torneoUnirse,
  tablero: torneoTablero,
  avisar: torneoAvisar,
};

export default async function handler(req, res) {
  const a = String((req.query && req.query.a) || "");
  const ruta = RUTAS[a];
  if (!ruta) return res.status(404).json({ error: "no such action" });
  return ruta(req, res);
}
