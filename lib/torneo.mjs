/**
 * El torneo: evento, inscripcion e identidad.
 *
 * Bloque 1: el objetivo dejo de estar en el navegador.
 * Bloque 2: el intento quedo anclado en el servidor.
 * Bloque 3, esto: el intento deja de colgar de un identificador que ponia el
 * propio navegador y pasa a colgar de una INSCRIPCION. Quien se apunta recibe un
 * pase firmado; el navegador lo guarda y lo presenta, pero no puede fabricarlo
 * ni cambiarlo, porque va sellado con la clave del servidor.
 *
 * La inscripcion no verifica el correo en el momento: la persona entra al
 * escanear el cartel y se queda en la sala de espera. El correo se usa para
 * avisar del comienzo, y ese aviso lleva un enlace personal que sirve tambien
 * para recuperar el pase en otro dispositivo. Es lo acordado con el propietario
 * y evita pedir contrasenas en un cartel.
 */
import { sella, abre } from "./vales.mjs";

const SUPA_URL = (process.env.SUPABASE_URL || "https://jhwrflwqsltdhlhkpuqp.supabase.co").replace(/\/+$/, "");
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const REST = SUPA_URL + "/rest/v1/";

export const hayBase = () => true; // con Supabase o, en desarrollo, con memoria
export const respaldo = () => (SERVICE ? "supabase" : "memoria");

/* ---------- respaldo de memoria (solo desarrollo) ----------
   Un evento de prueba y una lista de inscripciones que vive en el proceso. No
   sirve para nada real: se pierde al reiniciar y no se comparte entre
   instancias. Existe para poder probar la inscripcion y la sala de espera sin
   tocar la base de verdad. */
const hoy = () => new Date().toISOString().slice(0, 10);
const masDias = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const memEventos = new Map([
  ["prueba", {
    slug: "prueba", nombre: "Torneo de prueba", codigo: "PRUEBA",
    inicio: hoy(), fin: masDias(6), estado: "inscripcion", minutos: 40, rondas: 5,
    premio: null, contacto: "michaelcebralclase@gmail.com",
  }],
  ["abierta", {
    slug: "abierta", nombre: "Torneo abierto de prueba", codigo: "ABIERTA",
    inicio: hoy(), fin: masDias(6), estado: "abierto", minutos: 40, rondas: 5,
    premio: "Una prueba", contacto: "michaelcebralclase@gmail.com",
  }],
]);
const memInscripciones = [];
let memSeq = 0;

const cab = (extra) => Object.assign({
  apikey: SERVICE,
  Authorization: "Bearer " + SERVICE,
  "Content-Type": "application/json",
}, extra || {});

async function pide(ruta, opciones) {
  const r = await fetch(REST + ruta, Object.assign({ headers: cab() }, opciones || {}));
  if (r.status === 404) throw new Error("sin tabla");
  return r;
}

/* ---------- validacion de lo que escribe la gente ---------- */

const CONTROLES = new RegExp("[" + "\\u202A-\\u202E\\u2066-\\u2069\\u200E\\u200F\\u0000-\\u001F" + "]", "g");

/** El mote: 3 a 18, letras, cifras, espacio y punto, guion o guion bajo. */
export function limpiaMote(x) {
  const t = String(x == null ? "" : x)
    .replace(CONTROLES, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 18);
  if (t.length < 3) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(t)) return null;
  return t;
}

/** El correo: comprobacion sobria, la de verdad la hace el aviso de arranque. */
export function limpiaCorreo(x) {
  const t = String(x == null ? "" : x).replace(CONTROLES, "").trim().toLowerCase();
  if (t.length < 6 || t.length > 120) return null;
  if (!/^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/.test(t)) return null;
  return t;
}

/* ---------- eventos ---------- */

const ESTADOS = new Set(["borrador", "inscripcion", "abierto", "cerrado"]);

/**
 * Busca un evento por su codigo de cartel, sin distinguir mayusculas.
 *
 * OJO CON ILIKE: trata el % y el _ como comodines, asi que pedir codigo=%
 * devolvia el primer evento y cualquiera podia entrar sin haber visto el cartel.
 * Se escapan los comodines y, por si acaso, se comprueba que lo que vuelve es
 * exactamente el codigo pedido.
 */
export async function eventoPorCodigo(codigo) {
  const c = String(codigo || "").trim().slice(0, 40);
  if (!c) return null;
  const igual = (e) => e && String(e.codigo || "").toLowerCase() === c.toLowerCase();
  if (!SERVICE) {
    for (const e of memEventos.values()) if (igual(e) && e.estado !== "borrador") return e;
    return null;
  }
  const escapado = c.replace(/([\\%_])/g, "\\$1");
  const r = await pide("eventos?select=*&codigo=ilike." + encodeURIComponent(escapado) + "&limit=1");
  if (!r.ok) return null;
  const filas = await r.json();
  const e = filas && filas[0];
  if (!igual(e)) return null;
  return ESTADOS.has(e.estado) && e.estado !== "borrador" ? e : null;
}

export async function eventoPorSlug(slug) {
  const s = String(slug || "").trim();
  if (!s) return null;
  if (!SERVICE) return memEventos.get(s) || null;
  const r = await pide("eventos?select=*&slug=eq." + encodeURIComponent(s) + "&limit=1");
  if (!r.ok) return null;
  const filas = await r.json();
  return (filas && filas[0]) || null;
}

/** Cuantas personas se han apuntado. Es lo unico publico de la lista. */
export async function cuantosInscritos(slug) {
  if (!SERVICE) return memInscripciones.filter((x) => x.evento === slug).length;
  const r = await pide("inscripciones?select=id&evento=eq." + encodeURIComponent(slug), {
    headers: cab({ Prefer: "count=exact", Range: "0-0" }),
  });
  const rango = r.headers.get("content-range") || "";
  const n = Number(String(rango).split("/")[1]);
  return Number.isFinite(n) ? n : 0;
}

/* ---------- inscripcion ---------- */

/**
 * Apunta a una persona. Si ya estaba apuntada con ese correo, devuelve su
 * inscripcion en vez de fallar: volver a escanear el cartel no puede echar a
 * nadie ni crear un duplicado.
 */
export async function inscribe({ evento, correo, mote }) {
  const c = limpiaCorreo(correo);
  const m = limpiaMote(mote);
  if (!c) return { error: "correo" };
  if (!m) return { error: "mote" };

  if (!SERVICE) {
    const ya = memInscripciones.find((x) => x.evento === evento && x.correo === c);
    if (ya) return { inscripcion: ya, repetida: true };
    if (memInscripciones.some((x) => x.evento === evento && x.mote.toLowerCase() === m.toLowerCase())) return { error: "mote-repetido" };
    const nueva = { id: "ins-" + (++memSeq), evento, correo: c, mote: m, creada_en: new Date().toISOString() };
    memInscripciones.push(nueva);
    return { inscripcion: nueva, repetida: false };
  }

  const ya = await pide("inscripciones?select=*&evento=eq." + encodeURIComponent(evento) +
    "&correo=eq." + encodeURIComponent(c) + "&limit=1");
  if (ya.ok) {
    const filas = await ya.json();
    if (filas && filas[0]) return { inscripcion: filas[0], repetida: true };
  }

  const r = await pide("inscripciones", {
    method: "POST",
    headers: cab({ Prefer: "return=representation" }),
    body: JSON.stringify({ evento, correo: c, mote: m }),
  });
  if (r.status === 409) {
    // El mote ya estaba cogido por otra persona: se dice, no se inventa otro.
    const t = await r.text();
    return { error: /inscripciones_un_mote/.test(t) ? "mote-repetido" : "repetida" };
  }
  if (!r.ok) return { error: "no se pudo apuntar" };
  const filas = await r.json();
  return { inscripcion: filas && filas[0], repetida: false };
}

export async function inscripcionPorId(id) {
  if (!SERVICE) return memInscripciones.find((x) => x.id === id) || null;
  const r = await pide("inscripciones?select=*&id=eq." + encodeURIComponent(id) + "&limit=1");
  if (!r.ok) return null;
  const filas = await r.json();
  return (filas && filas[0]) || null;
}

/**
 * La lista de inscripciones de un evento, por tandas. La usan el precalentado y
 * el aviso de arranque, que son tareas de administracion: nunca sale de aqui a
 * ninguna pantalla, porque lleva correos.
 */
export async function listaInscripciones(slug, { desde = 0, cuantos = 50, sinAvisar = false } = {}) {
  if (!SERVICE) {
    return memInscripciones
      .filter((x) => x.evento === slug && (!sinAvisar || !x.avisada_en))
      .slice(desde, desde + cuantos);
  }
  const filtro = sinAvisar ? "&avisada_en=is.null" : "";
  const r = await pide("inscripciones?select=*&evento=eq." + encodeURIComponent(slug) + filtro +
    "&order=creada_en.asc&offset=" + (desde | 0) + "&limit=" + (cuantos | 0));
  if (!r.ok) throw new Error("lista " + r.status);
  return await r.json();
}

/** Apunta que a esa persona ya se le aviso, para no escribirle dos veces. */
export async function marcaAvisada(id, cuando = new Date().toISOString()) {
  if (!SERVICE) {
    const x = memInscripciones.find((y) => y.id === id);
    if (x) x.avisada_en = cuando;
    return true;
  }
  const r = await pide("inscripciones?id=eq." + encodeURIComponent(id), {
    method: "PATCH",
    headers: cab({ "Content-Type": "application/json" }),
    body: JSON.stringify({ avisada_en: cuando }),
  });
  return r.ok;
}

/** El evento que este abierto ahora mismo, si hay alguno. */
export async function eventoAbierto() {
  if (!SERVICE) {
    for (const e of memEventos.values()) if (e.estado === "abierto") return e;
    return null;
  }
  const r = await pide("eventos?select=*&estado=eq.abierto&limit=1");
  if (!r.ok) return null;
  const filas = await r.json();
  return (filas && filas[0]) || null;
}

/* ---------- el pase ---------- */

/**
 * El pase es la identidad del participante en el navegador: va cifrado con la
 * clave del servidor, asi que se puede guardar y presentar pero no fabricar.
 * Dura 60 dias, de sobra para una semana de torneo.
 */
export const sellaPase = (inscripcion) =>
  sella({ lat: 0, lng: 0, i: 0, jugador: inscripcion.id, dia: inscripcion.evento, intento: "pase" }, 60 * 86400);

export function abrePase(pase) {
  const p = abre(pase);
  if (!p || p.intento !== "pase" || !p.jugador) return null;
  return { inscripcion: p.jugador, evento: p.dia };
}

/* ---------- tablero ---------- */

/**
 * Clasificacion del evento: suma de los intentos cerrados de cada participante.
 * Sale de la tabla de intentos, que es la que apunta el servidor, no de nada
 * que mande el navegador.
 */
export async function tablero(slug, limite = 50) {
  if (!SERVICE) return [];  // en memoria no hay intentos que sumar
  const r = await pide("intentos?select=jugador,dia,total,cerrado_en&evento=eq." + encodeURIComponent(slug) +
    "&order=dia.asc&limit=2000");
  if (!r.ok) return [];
  const filas = await r.json();

  const porJugador = new Map();
  for (const f of filas) {
    if (!f.cerrado_en) continue; // solo cuentan los intentos cerrados
    const a = porJugador.get(f.jugador) || { jugador: f.jugador, dias: 0, total: 0, porDia: [] };
    a.dias += 1;
    a.total += f.total | 0;
    a.porDia.push({ dia: f.dia, total: f.total | 0 });
    porJugador.set(f.jugador, a);
  }
  if (!porJugador.size) return [];

  // Los motes se traen aparte: el tablero enseña el mote, nunca el correo.
  const ids = [...porJugador.keys()].slice(0, 1000);
  const rr = await pide("inscripciones?select=id,mote&evento=eq." + encodeURIComponent(slug) +
    "&id=in.(" + ids.map((x) => encodeURIComponent(x)).join(",") + ")");
  const motes = new Map();
  if (rr.ok) for (const x of await rr.json()) motes.set(x.id, x.mote);

  return [...porJugador.values()]
    .map((a) => ({ mote: motes.get(a.jugador) || "Analista", dias: a.dias, total: a.total, porDia: a.porDia }))
    .sort((a, b) => b.total - a.total || a.dias - b.dias)
    .slice(0, limite)
    .map((a, i) => Object.assign({ puesto: i + 1 }, a));
}
