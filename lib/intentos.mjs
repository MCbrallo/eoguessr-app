/**
 * Intentos anclados.
 *
 * El bloque 1 quito la respuesta del navegador. Este quita las dos puertas que
 * quedaban abiertas: recargar daba una tirada nueva, y el dia lo decidia el
 * reloj del jugador. Aqui el intento vive en el servidor, con su hora de
 * apertura y de cierre, y una sola fila por evento, jugador y dia.
 *
 * Dos respaldos:
 *
 *   · SUPABASE, cuando hay clave de servicio. Es el de verdad: sobrevive a que
 *     se apague la funcion y es comun a todas las instancias.
 *   · MEMORIA, cuando no la hay. Solo sirve para desarrollo: cada instancia
 *     tiene la suya y se pierde al reiniciar. En produccion sin tabla, esto
 *     dejaria de anclar de verdad, asi que las respuestas dicen SIEMPRE con
 *     cual se esta trabajando en vez de aparentar que todo va bien.
 */

const SUPA_URL = (process.env.SUPABASE_URL || "https://jhwrflwqsltdhlhkpuqp.supabase.co").replace(/\/+$/, "");
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const TABLA = SUPA_URL + "/rest/v1/intentos";

/** Minutos que dura un intento desde que se abre. */
export const MINUTOS = Math.max(5, Math.min(240, Number(process.env.EO_MINUTOS_INTENTO) || 40));

let memoria = new Map(); // solo desarrollo
let tablaViva = null;    // null = sin comprobar, true/false = comprobado

export const hayServicio = () => !!SERVICE;

/** El dia lo pone el SERVIDOR, no el reloj del jugador. */
export const diaServidor = (ahora = Date.now()) => new Date(ahora).toISOString().slice(0, 10);

const cab = () => ({
  apikey: SERVICE,
  Authorization: "Bearer " + SERVICE,
  "Content-Type": "application/json",
});

const clave = (evento, jugador, dia) => evento + "|" + jugador + "|" + dia;

async function supaBusca(evento, jugador, dia) {
  const u = TABLA + "?select=*&evento=eq." + encodeURIComponent(evento) +
    "&jugador=eq." + encodeURIComponent(jugador) + "&dia=eq." + encodeURIComponent(dia) + "&limit=1";
  const r = await fetch(u, { headers: cab() });
  if (r.status === 404) { tablaViva = false; return null; }
  if (!r.ok) throw new Error("busca " + r.status);
  tablaViva = true;
  const filas = await r.json();
  return filas && filas[0] ? filas[0] : null;
}

async function supaInserta(fila) {
  const r = await fetch(TABLA, {
    method: "POST",
    headers: Object.assign(cab(), { Prefer: "return=representation" }),
    body: JSON.stringify(fila),
  });
  if (r.status === 409) return null; // carrera: otro proceso lo abrio primero
  if (r.status === 404) { tablaViva = false; return null; }
  if (!r.ok) throw new Error("inserta " + r.status);
  const filas = await r.json();
  return filas && filas[0] ? filas[0] : null;
}

async function supaActualiza(id, parche) {
  const r = await fetch(TABLA + "?id=eq." + encodeURIComponent(id), {
    method: "PATCH",
    headers: Object.assign(cab(), { Prefer: "return=representation" }),
    body: JSON.stringify(parche),
  });
  if (!r.ok) throw new Error("actualiza " + r.status);
  const filas = await r.json();
  return filas && filas[0] ? filas[0] : null;
}

/**
 * Abre el intento del dia o devuelve el que ya estaba abierto. Nunca sortea dos
 * veces para el mismo evento, jugador y dia: eso es todo el sentido de esto.
 */
export async function abreOrecupera({ evento, jugador, dia, objetivos, ahora = Date.now() }) {
  const cierra = new Date(ahora + MINUTOS * 60000).toISOString();
  const nueva = {
    evento, jugador, dia,
    abierto_en: new Date(ahora).toISOString(),
    cierra_en: cierra,
    objetivos,
    rondas: [],
    total: 0,
  };

  if (SERVICE && tablaViva !== false) {
    try {
      const previa = await supaBusca(evento, jugador, dia);
      if (previa) return { intento: previa, nuevo: false, respaldo: "supabase" };
      const creada = await supaInserta(nueva);
      if (creada) return { intento: creada, nuevo: true, respaldo: "supabase" };
      const otra = await supaBusca(evento, jugador, dia);
      if (otra) return { intento: otra, nuevo: false, respaldo: "supabase" };
    } catch (e) {
      // Sin tabla o sin red no se finge: se cae al respaldo de memoria y la
      // respuesta lo dice, para que nadie de por anclado lo que no lo esta.
      tablaViva = false;
    }
  }

  const k = clave(evento, jugador, dia);
  const previa = memoria.get(k);
  if (previa) return { intento: previa, nuevo: false, respaldo: "memoria" };
  const creada = Object.assign({ id: "mem-" + k }, nueva);
  memoria.set(k, creada);
  return { intento: creada, nuevo: true, respaldo: "memoria" };
}

/** Busca por identificador, que es lo que trae el vale al cerrar una ronda. */
export async function porId(id) {
  if (String(id).startsWith("mem-")) {
    for (const v of memoria.values()) if (v.id === id) return { intento: v, respaldo: "memoria" };
    return { intento: null, respaldo: "memoria" };
  }
  if (!SERVICE) return { intento: null, respaldo: "memoria" };
  const r = await fetch(TABLA + "?select=*&id=eq." + encodeURIComponent(id) + "&limit=1", { headers: cab() });
  if (!r.ok) return { intento: null, respaldo: "supabase" };
  const filas = await r.json();
  return { intento: filas && filas[0] ? filas[0] : null, respaldo: "supabase" };
}

export const caducado = (intento, ahora = Date.now()) =>
  !!intento.cerrado_en || Date.parse(intento.cierra_en) <= ahora;

export const rondaCerrada = (intento, i) =>
  (intento.rondas || []).some((r) => (r.i | 0) === (i | 0));

/**
 * Apunta el veredicto de una ronda. Una ronda solo se cierra una vez: reenviar
 * la misma no cambia nada y devuelve lo que ya habia.
 */
export async function apuntaRonda(intento, ronda, ahora = Date.now()) {
  const rondas = (intento.rondas || []).slice();
  if (rondas.some((r) => (r.i | 0) === (ronda.i | 0))) {
    return { intento, repetida: true };
  }
  rondas.push(ronda);
  const acierto = rondas.reduce((a, r) => a + (r.pts | 0), 0);
  const gastado = Math.max(0, Math.min(1000, rondas.reduce((a, r) => a + (r.gasto | 0), 0)));
  const todas = rondas.length >= (intento.objetivos || []).length;
  // La eficiencia es la mitad de lo que quedo sin gastar, igual que en el resto
  // del juego, pero aqui la cuenta el servidor con lo que el mismo apunto.
  const eficiencia = todas ? Math.max(0, Math.min(500, Math.round((1000 - gastado) * 0.5))) : 0;
  const total = acierto + eficiencia;
  const parche = { rondas, total };
  if (todas) parche.cerrado_en = new Date(ahora).toISOString();

  if (String(intento.id).startsWith("mem-")) {
    Object.assign(intento, parche);
    return { intento, repetida: false };
  }
  const fila = await supaActualiza(intento.id, parche);
  return { intento: fila || Object.assign({}, intento, parche), repetida: false };
}

/** Segundos que le quedan al intento, nunca negativos. */
export const restante = (intento, ahora = Date.now()) =>
  Math.max(0, Math.round((Date.parse(intento.cierra_en) - ahora) / 1000));

/** Para las pruebas: vacia el respaldo de memoria. */
export const olvidaMemoria = () => { memoria = new Map(); };
