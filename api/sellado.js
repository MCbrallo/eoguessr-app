// Despachador de las rutas sellado.
//
// Vercel cuenta cada fichero de api/ como una funcion y el plan admite doce.
// Estas 5 comparten una sola puerta y eligen por el parametro "a", que
// es lo mismo que tener 5 ficheros pero sin gastar 5 funciones.
// La logica de cada una vive en lib/ruta-sellado-*.mjs, sin cambiar.
import selladoRondas from "../lib/ruta-sellado-rondas.mjs";
import selladoVista from "../lib/ruta-sellado-vista.mjs";
import selladoTesela from "../lib/ruta-sellado-tesela.mjs";
import selladoLectura from "../lib/ruta-sellado-lectura.mjs";
import selladoPin from "../lib/ruta-sellado-pin.mjs";
import selladoCalienta from "../lib/ruta-sellado-calienta.mjs";

const RUTAS = {
  rondas: selladoRondas,
  vista: selladoVista,
  tesela: selladoTesela,
  lectura: selladoLectura,
  pin: selladoPin,
  calienta: selladoCalienta,
};

export default async function handler(req, res) {
  const a = String((req.query && req.query.a) || "");
  const ruta = RUTAS[a];
  if (!ruta) return res.status(404).json({ error: "no such action" });
  return ruta(req, res);
}
