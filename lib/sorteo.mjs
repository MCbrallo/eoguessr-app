/**
 * Sorteo de objetivos derivado de datos, no de cajas dibujadas a mano.
 *
 * La regla completa, que cabe en una frase y se puede defender delante de
 * cualquiera: se sortean puntos UNIFORMES POR AREA sobre la esfera, se descartan
 * los que no caen en tierra y se descartan los que, medidos contra los propios
 * datos de Copernicus, no tienen nada que leer.
 *
 * En tres pasos:
 *
 *   1 · Candidato uniforme por area. Se muestrea sin(lat), no lat, que es lo que
 *       evita la acumulacion de puntos cerca de los polos.
 *   2 · Filtro local de tierra, gratis, contra la geometria de paises que ya
 *       viaja con el juego. Descarta de golpe el 71% del planeta que es oceano
 *       sin gastar ni una llamada.
 *   3 · Validacion contra Copernicus. Una sonda minuscula (32x32 px) sobre unos
 *       25 km devuelve elevacion, NDVI, agua y cobertura de dato. De ahi salen
 *       las tres razones de descarte, todas MEDIBLES:
 *         · sin dato utilizable (sin adquisicion limpia en la ventana)
 *         · es agua (fraccion de agua alta, o el DEM dice mar)
 *         · sin estructura (ni relieve, ni contraste de vegetacion, ni agua:
 *           una llanura uniforme donde no hay absolutamente nada que deducir)
 *
 * El tercer descarte es el unico que sesga la distribucion respecto al planeta
 * real, y se hace a proposito: un cuadro de arena identica en 2.500 km2 no es
 * una ronda, es una moneda al aire. El umbral es suave y esta aqui a la vista.
 */
import { decode } from "fast-png";
import { getToken, ventanaS2 } from "./eo-core.mjs";

const PROCESS_URL = "https://sh.dataspace.copernicus.eu/api/v1/process";
const CRS = "http://www.opengis.net/def/crs/EPSG/0/3857";
const WORLD_M = 40075016.685578488;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/* ---------- 1 · candidato uniforme por area ---------- */

export function candidato(rng) {
  const lat = Math.asin(rng() * 2 - 1) * R2D;
  const lng = rng() * 360 - 180;
  return { lat, lng };
}

/* ---------- 2 · filtro local de tierra ---------- */

let FEATS = null;
export function cargaTierra(geojson) {
  FEATS = geojson.features.map((f) => {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    let x0 = 999, x1 = -999, y0 = 999, y1 = -999;
    for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { n: f.properties.n, polys, bb: [x0, y0, x1, y1] };
  });
  return FEATS.length;
}

const enAnillo = (lng, lat, ring) => {
  let dentro = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
};

export function paisDe(lat, lng) {
  if (!FEATS) return null;
  for (const f of FEATS) {
    if (lng < f.bb[0] || lng > f.bb[2] || lat < f.bb[1] || lat > f.bb[3]) continue;
    for (const poly of f.polys) {
      if (!enAnillo(lng, lat, poly[0])) continue;
      let hueco = false;
      for (let k = 1; k < poly.length && !hueco; k++) if (enAnillo(lng, lat, poly[k])) hueco = true;
      if (!hueco) return f.n;
    }
  }
  return null;
}

/* ---------- 3 · sonda contra Copernicus ---------- */

// Caja de ~25 km alrededor del punto, en mercator, que es lo que ve el jugador
// al abrir la ronda antes de moverse.
function cajaSonda(lat, lon, km = 25) {
  const m = (km * 1000) / 2;
  const x = (lon / 180) * (WORLD_M / 2);
  const latRad = lat * D2R;
  const y = (WORLD_M / 2) * (Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI);
  const k = 1 / Math.cos(latRad); // el metro mercator encoge con la latitud
  return [x - m * k, y - m * k, x + m * k, y + m * k];
}

/* Tres valores por pixel en un PNG de 32x32: NDVI, agua (NDWI) y ESTADO del
 * pixel, que va en el tercer canal con cuatro niveles: limpio, nube, nieve o
 * sin dato. Sin ese tercer canal la sonda se dejaba engañar: un cuadro de
 * Amazonia tapado de nubes devolvia NDVI 0,32 con una desviacion enorme y
 * pasaba el filtro de estructura, porque el contraste lo ponian las nubes y no
 * el suelo. Las clases vienen de la SCL de Sentinel-2 L2A: 3 sombra de nube,
 * 8 y 9 nube probable, 10 cirro fino, 11 nieve o hielo. */
const EVAL_SONDA = `//VERSION=3
function setup(){return{input:["B03","B04","B08","SCL","dataMask"],output:{bands:3}};}
function evaluatePixel(s){
  if(!s.dataMask) return [0,0,0];
  const nube = (s.SCL===3||s.SCL===8||s.SCL===9||s.SCL===10);
  const nieve = (s.SCL===11);
  const ndvi=(s.B08-s.B04)/(s.B08+s.B04+1e-6);
  const ndwi=(s.B03-s.B08)/(s.B03+s.B08+1e-6);
  return [(ndvi+1)/2, (ndwi+1)/2, nube ? 0.6 : (nieve ? 0.3 : 1)];
}`;

const EVAL_DEM = `//VERSION=3
function setup(){return{input:["DEM"],output:{bands:1}};}
function evaluatePixel(s){return [(s.DEM+500)/9000];}`;

// 32 px sobre 25 km son 781 m por pixel. Sentinel-2 no admite peticiones por
// encima de 1500 m/px, asi que con 16 px la sonda se pasaba de largo y el API
// devolvia 400.
async function proceso(token, cuerpo, size = 32) {
  const res = await fetch(PROCESS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, Accept: "image/png" },
    body: JSON.stringify({ ...cuerpo, output: { width: size, height: size, responses: [{ identifier: "default", format: { type: "image/png" } }] } }),
  });
  if (!res.ok) throw new Error("process " + res.status);
  return decode(Buffer.from(await res.arrayBuffer()));
}

const estad = (v) => {
  if (!v.length) return { media: 0, desv: 0 };
  const media = v.reduce((a, b) => a + b, 0) / v.length;
  const desv = Math.sqrt(v.reduce((a, b) => a + (b - media) ** 2, 0) / v.length);
  return { media, desv };
};

/**
 * Mide un punto. Devuelve las magnitudes crudas para que la decision de
 * aceptar o descartar quede fuera, a la vista y ajustable.
 */
export async function sonda(lat, lon, id, secret) {
  const token = await getToken(id, secret);
  const bbox = cajaSonda(lat, lon);
  const bounds = { bounds: { bbox, properties: { crs: CRS } } };
  const [s2, dem] = await Promise.all([
    proceso(token, {
      input: { ...bounds, data: [{ type: "sentinel-2-l2a", dataFilter: { timeRange: ventanaS2(lat), maxCloudCoverage: 40, mosaickingOrder: "leastCC" } }] },
      evalscript: EVAL_SONDA,
    }),
    proceso(token, {
      input: { ...bounds, data: [{ type: "dem", dataFilter: { demInstance: "COPERNICUS_30" } }] },
      evalscript: EVAL_DEM,
    }),
  ]);
  const n = s2.width * s2.height, c = s2.channels;
  const ndvi = [], ndwi = [];
  let limpios = 0, nubes = 0, nieves = 0;
  for (let i = 0; i < n; i++) {
    const estado = s2.data[i * c + 2];
    if (estado >= 200) {
      limpios++;
      ndvi.push((s2.data[i * c] / 255) * 2 - 1);
      ndwi.push((s2.data[i * c + 1] / 255) * 2 - 1);
    } else if (estado >= 120) nubes++;
    else if (estado >= 40) nieves++;
  }
  const dc = dem.channels;
  const elev = [];
  for (let i = 0; i < dem.width * dem.height; i++) elev.push((dem.data[i * dc] / 255) * 9000 - 500);
  const eNdvi = estad(ndvi), eElev = estad(elev);
  return {
    cobertura: limpios / n,
    nubeFrac: nubes / n,
    nieveFrac: nieves / n,
    ndviMedia: eNdvi.media, ndviDesv: eNdvi.desv,
    aguaFrac: ndwi.length ? ndwi.filter((v) => v > 0.02).length / ndwi.length : 0,
    elevMedia: eElev.media, elevDesv: eElev.desv,
  };
}

/* ---------- decision ---------- */

export const UMBRALES = {
  cobertura: 0.7,   // pixeles limpios; sin eso no hay ronda
  nube: 0.25,       // por encima de esto se lee la nube, no el sitio
  nieve: 0.6,       // un cuadro blanco entero no es una ronda
  agua: 0.6,        // mas de esto es mar, lago o ria, no un lugar
  demMar: -5,       // el DEM da 0 en el mar; margen para deltas y depresiones
  ndviDesv: 0.035,  // contraste de vegetacion
  elevDesv: 12,     // relieve, en metros
  aguaMin: 0.02,    // una costa o un rio ya es estructura de sobra
};

export function veredicto(s, u = UMBRALES) {
  if (s.cobertura < u.cobertura) return { ok: false, razon: "sin dato utilizable" };
  if (s.nubeFrac > u.nube) return { ok: false, razon: "tapado de nubes" };
  if (s.nieveFrac > u.nieve) return { ok: false, razon: "cubierto de nieve" };
  if (s.aguaFrac > u.agua) return { ok: false, razon: "es agua" };
  if (s.elevMedia < u.demMar && s.aguaFrac > 0.2) return { ok: false, razon: "es agua" };
  const estructura = s.ndviDesv >= u.ndviDesv || s.elevDesv >= u.elevDesv || s.aguaFrac >= u.aguaMin;
  if (!estructura) return { ok: false, razon: "sin estructura" };
  return { ok: true, razon: "" };
}

/**
 * Sortea UN objetivo valido. Devuelve tambien cuantos intentos costo y por que
 * se descartaron los demas, que es lo que permite auditar el sorteo.
 */
export async function sorteaUno(rng, creds, opts = {}) {
  const maxIntentos = opts.maxIntentos || 40;
  const descartes = [];
  for (let i = 0; i < maxIntentos; i++) {
    const p = candidato(rng);
    const pais = paisDe(p.lat, p.lng);
    if (!pais) { descartes.push("oceano"); continue; }
    if (opts.excluye && opts.excluye(p, pais)) { descartes.push("excluido"); continue; }
    let s;
    try { s = await sonda(p.lat, p.lng, creds.id, creds.secret); }
    catch (e) { descartes.push("error de sonda"); continue; }
    const v = veredicto(s, opts.umbrales);
    if (!v.ok) { descartes.push(v.razon); continue; }
    return { lat: p.lat, lng: p.lng, pais, sonda: s, intentos: i + 1, descartes };
  }
  return null;
}
