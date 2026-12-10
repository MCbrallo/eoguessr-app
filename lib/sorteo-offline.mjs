/**
 * Sorteo uniforme por área, sin conexión y determinista.
 *
 * El de lib/sorteo.mjs valida cada punto contra Copernicus, que es lo más
 * riguroso, pero necesita red y no es reproducible: dos ejecuciones con la misma
 * semilla pueden dar resultados distintos si cambia lo que hay en el catálogo.
 * El reto diario tiene que ser IDÉNTICO para todo el mundo y el servidor tiene
 * que poder recalcularlo para puntuar, así que aquí va la versión que solo usa
 * datos que ya viajan con el juego: la geometria de paises
 * (data/grids/countries.json).
 *
 * Dos reglas, las dos enunciables en una frase:
 *
 *   1 · UNIFORME POR AREA sobre la esfera. Se muestrea el seno de la latitud, no
 *       la latitud, y se rechaza lo que no cae en tierra. Sin cajas, sin
 *       preferencias regionales, sin mi criterio por ningun lado.
 *   2 · Se descarta el HIELO PERMANENTE y las latitudes extremas, que es el
 *       unico descarte por contenido que los datos respaldan (ver mas abajo).
 */

let PAISES = null; // features con caja envolvente

export function cargaDatos(countriesGeojson) {
  PAISES = countriesGeojson.features.map((f) => {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    let x0 = 999, x1 = -999, y0 = 999, y1 = -999;
    for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { n: f.properties.n, polys, bb: [x0, y0, x1, y1] };
  });
  return { paises: PAISES.length };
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
  if (!PAISES) return null;
  for (const f of PAISES) {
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

/**
 * Hielo permanente. Es el UNICO descarte por contenido que los datos justifican.
 *
 * Construi antes una puntuacion de legibilidad (luz nocturna, relieve, costa
 * cerca) para descartar sitios sin nada que leer, y la valide contra los 100
 * puntos medidos con la sonda de Copernicus. Resultado: no servia. Dejaba pasar
 * el 100% de la tierra y su puntuacion no predecia la estructura medida (los
 * puntos de 4 acertaban el 59% y los de 1 el 90%). Y la sonda real solo descarto
 * 2 de 122 puntos por falta de estructura: a 25 km de marco, casi todo el
 * planeta tiene ALGO que leer. La cribaba sobraba, asi que fuera.
 *
 * Lo que si hay que quitar es el hielo: la Antartida sale al 8,7% de la tierra
 * emergida y Groenlandia al 1,6%, y un cuadro blanco uniforme no es un acertijo.
 * La sonda lo confirma midiendo: Groenlandia da 93% de pixeles de nieve.
 * Tambien se recortan las latitudes extremas, donde Sentinel-2 no tiene pasada
 * limpia en la ventana de verano.
 */
export const HIELO = new Set(['Antarctica', 'Greenland']);
export const LAT_MAX = 72;
export const LAT_MIN = -60;
export function jugable(lat, lng, pais) {
  if (lat > LAT_MAX || lat < LAT_MIN) return false;
  return !HIELO.has(pais);
}

/* ---------- sorteo ---------- */

export function candidato(rng) {
  const lat = Math.asin(rng() * 2 - 1) * (180 / Math.PI);
  const lng = rng() * 360 - 180;
  return { lat, lng };
}

const distKm = (a, b) => {
  const R = 6371, d = Math.PI / 180;
  const dLat = (b.lat - a.lat) * d, dLng = (b.lng - a.lng) * d;
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * d) * Math.cos(b.lat * d) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(q));
};

/**
 * n objetivos para una partida. Uniformes por área, legibles, y separados entre
 * sí: cinco rondas seguidas en el mismo desierto son una sola ronda repetida.
 * La separación se relaja sola si el sorteo se atasca, para no colgar nunca.
 */
export function sorteaRonda(n, rng, opts = {}) {
  const minSep = opts.minSep == null ? 2500 : opts.minSep;
  const out = [];
  let intentos = 0;
  const MAX = opts.max || 4000;
  while (out.length < n && intentos < MAX) {
    intentos++;
    const p = candidato(rng);
    const pais = paisDe(p.lat, p.lng);
    if (!pais) continue;
    if (!jugable(p.lat, p.lng, pais)) continue;
    // La exigencia de separacion se afloja segun se agotan los intentos, para
    // que un sorteo dificil termine igualmente en vez de bloquearse.
    const holgura = minSep * Math.max(0, 1 - intentos / (MAX * 0.5));
    if (out.some((q) => distKm(p, q) < holgura)) continue;
    out.push({ lat: p.lat, lng: p.lng });
  }
  return { objetivos: out, intentos };
}
