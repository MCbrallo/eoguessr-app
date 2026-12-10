// Precalentado de las escenas del dia.
//
// Con objetivos por jugador, cada escena es un render nuevo: nadie la ha pedido
// antes, y un render frio de Sentinel 2 son unos quince segundos. Si cincuenta
// personas empiezan a la vez, esos quince segundos los espera cada una.
//
// Esto los cocina antes. Recorre las inscripciones del evento abierto, calcula
// sus objetivos del dia (el mismo sorteo determinista, sin tocar la fila del
// intento) y pide las capas por la ruta de siempre, que es donde vive la cache
// de edge. Cuando la gente llegue, la imagen ya esta.
//
// Va por tandas porque una funcion tiene sesenta segundos: cada llamada avisa de
// por donde se quedo y se vuelve a llamar con ese numero. La tarea diaria de
// Vercel la llama sola, y tambien se puede llamar a mano antes de abrir.
import { eventoPorSlug, eventoAbierto, listaInscripciones, hayBase } from "./torneo.mjs";
import { objetivosDe } from "./sellado.mjs";
import { diaServidor } from "./intentos.mjs";
import { createHash } from "node:crypto";

const SUPA_URL = (process.env.SUPABASE_URL || "https://jhwrflwqsltdhlhkpuqp.supabase.co").replace(/\/+$/, "");
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// Por defecto SOLO el color real, que sale del mosaico de EOX y no gasta
// unidades de proceso de Copernicus. Calentar capas de senal por adelantado
// significa rendir imagenes que quiza nadie compre, y eso fue justo lo que se
// comio la cuota del mes. Se pueden pedir mas con &capas=ndvi,elevation cuando
// haya unidades de sobra.
const CAPAS_POR_DEFECTO = ["true_color"];
const CAPAS_VALIDAS = new Set(["true_color", "ndvi", "water_index", "elevation", "land_surface_temperature", "night_lights"]);
const A_LA_VEZ = 6;

const secretoEvento = () =>
  process.env.EO_SECRETO_EVENTO ||
  createHash("sha256").update(String(process.env.EO_SECRETO_VALES || process.env.CDSE_CLIENT_SECRET || "") + "|evento-eoguessr-v1").digest("hex");

/**
 * Sin llave esto no se dispara desde fuera. Valen DOS, cada una con su vida:
 * EO_LLAVE_ADMIN para las llamadas a mano y CRON_SECRET para la tarea diaria.
 *
 * Antes era `EO_LLAVE_ADMIN || CRON_SECRET`, o sea que con la primera puesta la
 * segunda no se miraba nunca. Y Vercel solo manda `Authorization: Bearer` si
 * existe CRON_SECRET. Resultado: la tarea de las 05:00 devolvia 401 y el
 * precalentado no se ejecuto ni una vez.
 */
function autorizado(req) {
  const dado = String(req.query.llave || (req.headers && req.headers.authorization) || "").replace(/^Bearer /, "").trim();
  if (!dado) return false;
  for (const k of [process.env.EO_LLAVE_ADMIN, process.env.CRON_SECRET]) {
    if (k && dado === String(k).trim()) return true;
  }
  return false;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!autorizado(req)) return res.status(401).json({ error: "no key" });
  if (!hayBase()) return res.status(503).json({ error: "server not configured" });

  const slug = String(req.query.evento || "").slice(0, 60);
  const desde = Math.max(0, Number(req.query.desde) || 0);
  const cuantos = Math.max(1, Math.min(20, Number(req.query.cuantos) || 8));
  const capas = String(req.query.capas || "").split(",").map((x) => x.trim()).filter((x) => CAPAS_VALIDAS.has(x));
  const CAPAS = capas.length ? capas : CAPAS_POR_DEFECTO;

  try {
    // Sin evento explicito se calienta el que este ABIERTO, que es lo que hace
    // falta para que la tarea diaria pueda llamar a una ruta fija.
    const ev = (slug ? await eventoPorSlug(slug) : null) || await eventoAbierto();
    if (!ev) return res.status(404).json({ error: "no open event" });

    const gente = await listaInscripciones(ev.slug, { desde, cuantos });

    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "eoguessr.app");
    const esquema = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
    const dia = diaServidor();

    // Todas las urls que hay que cocinar en esta tanda
    const urls = [];
    for (const x of gente) {
      for (const pt of objetivosDe(secretoEvento(), x.id, dia, ev.rondas | 0 || 5)) {
        for (const capa of CAPAS) {
          urls.push(esquema + "://" + host + "/api/scene?v=6&lat=" + pt.lat.toFixed(4) +
            "&lon=" + pt.lng.toFixed(4) + "&layer=" + capa + "&zoom=7");
        }
      }
    }

    // De seis en seis, y con un tope de tiempo para no morir a los sesenta
    // segundos: lo que quede se cocina en la llamada siguiente.
    const t0 = Date.now();
    let hechas = 0, fallidas = 0, cortado = false;
    for (let i = 0; i < urls.length; i += A_LA_VEZ) {
      if (Date.now() - t0 > 45000) { cortado = true; break; }
      const tanda = urls.slice(i, i + A_LA_VEZ);
      const rr = await Promise.all(tanda.map((u) =>
        fetch(u, { headers: { Referer: esquema + "://" + host + "/" } })
          .then((x) => x.ok).catch(() => false)));
      hechas += rr.filter(Boolean).length;
      fallidas += rr.filter((x) => !x).length;
    }

    return res.status(200).json({
      evento: ev.slug, dia,
      inscripciones: gente.length,
      escenas: urls.length,
      calentadas: hechas,
      fallidas,
      cortado,
      // Con esto se encadena la tanda siguiente.
      siguiente: gente.length < cuantos ? null : desde + gente.length,
      segundos: Math.round((Date.now() - t0) / 1000),
    });
  } catch (e) {
    return res.status(503).json({ error: "unavailable" });
  }
}
