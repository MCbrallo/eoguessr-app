/**
 * Ronda sellada: el sorteo lo hace el SERVIDOR y cada jugador recibe objetivos
 * distintos.
 *
 * Dos cosas, y las dos son las que hacen falta para un torneo:
 *
 *   1 · OBJETIVOS POR JUGADOR. El reto del dia es el mismo para todo el mundo,
 *       asi que contarselo a otro funciona. Aqui la semilla sale de un secreto
 *       del evento mas el jugador mas el dia, asi que dos participantes del
 *       mismo despacho reciben planetas distintos y la colusion deja de servir.
 *       Como la semilla es determinista, el sorteo se puede volver a calcular
 *       para revisar una reclamacion.
 *
 *   2 · MARCO LOCAL DE TESELAS. La base del juego normal es un mapa vivo
 *       centrado en el objetivo, asi que basta abrir la consola para leer el
 *       centro. En la ronda sellada el mapa cree que esta en otro sitio: pide
 *       teselas con coordenadas LOCALES y el servidor las traduce a las reales.
 *       Los pixeles son exactamente los mismos, porque una tesela de un nivel de
 *       zoom es la misma imagen se pinte donde se pinte; lo unico que queda mal
 *       es la escala que cree el mapa, y esa no se ensena.
 */
import { createHash } from "node:crypto";
import { geoTargets } from "./daily-core.mjs";

/** Nivel base del marco sellado: el mismo encuadre que ya usan las capas de pista. */
export const Z_BASE = 7;
/** Hasta donde se deja acercar. s2cloudless es de 10 m por pixel, o sea z14 nativo. */
export const Z_MAX = 14;
/** Origen virtual: la tesela que contiene al objetivo se pinta SIEMPRE aqui. */
export const X_VIRT = 64;
export const Y_VIRT = 64;
/** Cuantas teselas alrededor se pueden pedir en el nivel base (marco de juego). */
export const RADIO_TESELAS = 1;

/**
 * Semilla del sorteo. El secreto del evento no sale nunca del servidor, asi que
 * nadie puede adelantar sus objetivos aunque conozca su propio identificador.
 */
export function semillaDe(secretoEvento, jugador, dia) {
  return "sellado:" + createHash("sha256")
    .update(String(secretoEvento) + "|" + String(jugador) + "|" + String(dia))
    .digest("hex")
    .slice(0, 24);
}

/** Los n objetivos de ese jugador y ese dia, con el mismo sorteo uniforme por area. */
export function objetivosDe(secretoEvento, jugador, dia, n = 5) {
  return geoTargets(n | 0, semillaDe(secretoEvento, jugador, dia));
}

/* ---------- marco local de teselas ---------- */

const lonAX = (lon, z) => ((lon + 180) / 360) * Math.pow(2, z);
const latAY = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, z);
};

/** Tesela del nivel base que contiene al objetivo. */
export function teselaBase(lat, lng) {
  return { x: Math.floor(lonAX(lng, Z_BASE)), y: Math.floor(latAY(lat, Z_BASE)) };
}

/**
 * Traduce una tesela local a la real. Devuelve null si el nivel no vale o si la
 * peticion se sale del marco: asi nadie puede pasear por el planeta pidiendo
 * teselas hasta reconocer el sitio, que seria la misma fuga por otra puerta.
 */
export function teselaReal(lat, lng, z, x, y) {
  z = z | 0; x = x | 0; y = y | 0;
  if (z < Z_BASE || z > Z_MAX) return null;
  const escala = Math.pow(2, z - Z_BASE);
  const base = teselaBase(lat, lng);
  // esquina del marco en coordenadas locales y reales
  const locX0 = (X_VIRT - RADIO_TESELAS) * escala;
  const locY0 = (Y_VIRT - RADIO_TESELAS) * escala;
  const anchura = (RADIO_TESELAS * 2 + 1) * escala;
  const dx = x - locX0;
  const dy = y - locY0;
  if (dx < 0 || dy < 0 || dx >= anchura || dy >= anchura) return null;
  const realX0 = (base.x - RADIO_TESELAS) * escala;
  const realY0 = (base.y - RADIO_TESELAS) * escala;
  const max = Math.pow(2, z);
  const rx = ((realX0 + dx) % max + max) % max; // el mundo da la vuelta en x
  const ry = realY0 + dy;
  if (ry < 0 || ry >= max) return null; // fuera del planeta por arriba o por abajo
  return { z, x: rx, y: ry };
}

/** URL de la tesela real en el mosaico sin nubes de EOX (sin clave, ya atribuido). */
export function urlTesela(z, x, y, ano = 2024) {
  return "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-" + (ano | 0) + "_3857/default/g/" + z + "/" + y + "/" + x + ".jpg";
}

/**
 * El centro virtual donde el cliente debe plantar su mapa. Es el centro de la
 * tesela (X_VIRT, Y_VIRT) del nivel base, o sea siempre el mismo punto del
 * Atlantico, mire donde mire el objetivo de verdad.
 */
export function centroVirtual() {
  const n = Math.pow(2, Z_BASE);
  const lng = ((X_VIRT + 0.5) / n) * 360 - 180;
  const k = Math.PI - (2 * Math.PI * (Y_VIRT + 0.5)) / n;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(k) - Math.exp(-k)));
  return { lat, lng };
}

/** Los limites virtuales del marco, para vallar el mapa del cliente. */
export function limitesVirtuales() {
  const n = Math.pow(2, Z_BASE);
  const aLng = (x) => (x / n) * 360 - 180;
  const aLat = (y) => {
    const k = Math.PI - (2 * Math.PI * y) / n;
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(k) - Math.exp(-k)));
  };
  const x0 = X_VIRT - RADIO_TESELAS, x1 = X_VIRT + RADIO_TESELAS + 1;
  const y0 = Y_VIRT - RADIO_TESELAS, y1 = Y_VIRT + RADIO_TESELAS + 1;
  return { oeste: aLng(x0), este: aLng(x1), norte: aLat(y0), sur: aLat(y1) };
}
