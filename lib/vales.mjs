/**
 * Vales sellados.
 *
 * El agujero numero uno del juego para un torneo es que la respuesta viaja en la
 * barra de direcciones: cada escena se pide con `?lat=32.1571&lon=-84.8196`, asi
 * que la pestana de red da la solucion antes de mirar la imagen. Esto lo cierra.
 *
 * Un vale es la coordenada CIFRADA con una clave que solo vive en el servidor.
 * El navegador lo recibe, lo devuelve para pedir la imagen o la lectura, y nunca
 * sabe que hay dentro. La coordenada solo vuelve al cliente cuando la ronda se
 * cierra, junto con el veredicto.
 *
 * Sin base de datos a proposito: el vale se lleva su propio contenido, asi que
 * una funcion sin estado puede abrirlo. Lo que NO da esto por si solo es anclar
 * el intento (que recargar no regale otra tirada) ni impedir que alguien pida
 * cinco objetivos nuevos: eso es el bloque siguiente, y necesita fila en base de
 * datos.
 *
 * Formato: base64url( iv 12 bytes | etiqueta 16 bytes | cifrado ), AES-256-GCM.
 * El cifrado lleva un JSON corto porque el vale viaja en una URL.
 */
import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";

const VERSION = 1;

/**
 * La clave sale de EO_SECRETO_VALES. Si no esta puesta, se deriva del secreto de
 * Copernicus, que tambien es solo de servidor: asi el mecanismo funciona sin
 * depender de que alguien entre a un panel. La cadena de separacion evita que la
 * clave derivada sirva para nada mas.
 */
function clave() {
  const base = process.env.EO_SECRETO_VALES || process.env.CDSE_CLIENT_SECRET || "";
  if (!base) throw new Error("sin secreto para sellar vales");
  return createHash("sha256").update(base + "|vales-eoguessr-v1").digest();
}

const aB64u = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64u = (s) => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Sella un objetivo. `segundos` es lo que el vale sigue valiendo: una partida
 * larga cabe de sobra en seis horas y un vale caducado deja de servir para pedir
 * imagenes, que es lo que interesa.
 */
export function sella(datos, segundos = 21600) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave(), iv);
  const cuerpo = JSON.stringify({
    v: VERSION,
    la: Math.round(Number(datos.lat) * 1e4) / 1e4,
    ln: Math.round(Number(datos.lng) * 1e4) / 1e4,
    i: datos.i | 0,
    j: String(datos.jugador || "").slice(0, 64),
    d: String(datos.dia || ""),
    n: String(datos.intento || ""),
    x: Math.floor(Date.now() / 1000) + (segundos | 0),
  });
  const cif = Buffer.concat([c.update(cuerpo, "utf8"), c.final()]);
  return aB64u(Buffer.concat([iv, c.getAuthTag(), cif]));
}

/**
 * Abre un vale. Devuelve null si esta manipulado, mal formado o caducado: quien
 * llama trata los tres casos igual, con un 400, sin contar cual de ellos fue.
 */
export function abre(vale) {
  try {
    const b = deB64u(vale);
    if (b.length < 29) return null;
    const d = createDecipheriv("aes-256-gcm", clave(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const claro = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
    const o = JSON.parse(claro);
    if (o.v !== VERSION) return null;
    if (!Number.isFinite(o.la) || !Number.isFinite(o.ln)) return null;
    if (o.la < -90 || o.la > 90 || o.ln < -180 || o.ln > 180) return null;
    if (!o.x || Math.floor(Date.now() / 1000) > o.x) return null;
    return { lat: o.la, lng: o.ln, i: o.i | 0, jugador: o.j, dia: o.d, intento: o.n || "", caduca: o.x };
  } catch (e) {
    return null;
  }
}

/** Para diagnostico: si hay con que sellar. No dice cual es el secreto. */
export const haySecreto = () => !!(process.env.EO_SECRETO_VALES || process.env.CDSE_CLIENT_SECRET);
