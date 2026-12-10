// Vercel serverless: imágenes FIJAS de la portada (base EOX de Galicia + capas
// GIBS de la lupa, desktop y móvil) servidas desde NUESTRO dominio con caché de
// edge inmutable. El upstream WMS genera cada imagen al vuelo (TTFB de segundos);
// tras el primer hit, el edge de Vercel las sirve en milisegundos y el preload
// del helmet puede apuntar a un mismo origen (sin handshake TLS extra).
// Lista blanca cerrada: esto NO es un proxy abierto.

import { getToken, fetchProcessPngBbox, hotlinked, limitado, hayUnidades } from "../lib/eo-core.mjs";

const EOXY = (year, bbox, w, h) =>
  "https://tiles.maps.eox.at/wms?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=s2cloudless-" + year + "&SRS=EPSG:4326&BBOX=" +
  bbox + "&WIDTH=" + w + "&HEIGHT=" + h + "&FORMAT=image/jpeg";
const EOX = (bbox, w, h) => EOXY(2022, bbox, w, h);
const GIBS = (bbox, w, h, layer, time) =>
  "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&SRS=EPSG:4326&BBOX=" +
  bbox + "&WIDTH=" + w + "&HEIGHT=" + h + "&FORMAT=image/jpeg&LAYERS=" + layer + "&TIME=" + time;

const D = "-11.06,41.1,-5.94,44.3";   // desktop (paisaje) — portada Y Academy
const M = "-9.9,41.2,-7.2,44.1";      // móvil (retrato)
const DBOX = [-11.06, 41.1, -5.94, 44.3];
const L = [
  ["MODIS_Terra_L3_NDVI_16Day", "2023-07-12"],
  ["MODIS_Terra_L3_Land_Surface_Temp_8Day_Day", "2023-07-04"],
  ["VIIRS_Black_Marble", "2016-01-01"],
  ["ASTER_GDEM_Color_Shaded_Relief", "2023-08-23"],
];

export const HERO_URLS = {
  b: EOX(D, 2880, 1800),   // base desktop (mejora silenciosa en pantallas grandes)
  b2: EOX(D, 1920, 1200),  // base rápida (~373 KB vs ~890 KB) — primera pintura
  bs: EOX(D, 288, 180),    // placeholder borroso desktop (~15 KB)
  l0: GIBS(D, 1440, 900, L[0][0], L[0][1]),
  l1: GIBS(D, 1440, 900, L[1][0], L[1][1]),
  l2: GIBS(D, 1440, 900, L[2][0], L[2][1]),
  l3: GIBS(D, 1440, 900, L[3][0], L[3][1]),
  mb: EOX(M, 780, 844),    // base móvil
  mbs: EOX(M, 117, 127),   // placeholder borroso móvil
  m0: GIBS(M, 780, 844, L[0][0], L[0][1]),
  m1: GIBS(M, 780, 844, L[1][0], L[1][1]),
  m2: GIBS(M, 780, 844, L[2][0], L[2][1]),
  m3: GIBS(M, 780, 844, L[3][0], L[3][1]),
  // Academy · Time Machine: MISMO encuadre D que la portada (la base de la
  // Academy es la propia imagen b y la noche es l2). El cliente añade &v=d a las
  // URLs para saltar la caché edge de los renders del encuadre G anterior.
  t7: EOXY(2017, D, 2880, 1800),
  t4: EOXY(2024, D, 2880, 1800),
};

// Capas Copernicus del MISMO rectángulo G (CRS84) — registro píxel-perfecto con
// la base EOX y el Black Marble de GIBS. Lista cerrada; la clave CDSE nunca sale
// del servidor. Render caro solo el primer hit (edge inmutable).
// Variantes RGBA solo-Academy: donde Sentinel-2 no adquirió (océano abierto,
// huecos de órbita) el píxel sale TRANSPARENTE y asoma la base true-color de
// debajo — sin franjas de mosaico. Ventana ancha para rellenar huecos costeros;
// leastCC sigue prefiriendo los granulos limpios.
const S2_WINDOW = { from: "2023-04-01T00:00:00Z", to: "2023-10-15T23:59:59Z" };
const EVAL_NDVI_A = `//VERSION=3
function setup(){return{input:["B08","B04","SCL","dataMask"],output:{bands:4}};}
const ramp=[[-0.5,[0.09,0.13,0.22]],[0,[0.93,0.87,0.72]],[0.2,[0.8,0.85,0.55]],[0.4,[0.45,0.77,0.42]],[0.6,[0.24,0.64,0.33]],[0.85,[0.1,0.42,0.22]]];
function lerp(a,b,t){return a+(b-a)*t;}
function color(v){if(v<=ramp[0][0])return ramp[0][1];for(let i=1;i<ramp.length;i++){if(v<=ramp[i][0]){const t=(v-ramp[i-1][0])/(ramp[i][0]-ramp[i-1][0]);return[0,1,2].map(k=>lerp(ramp[i-1][1][k],ramp[i][1][k],t));}}return ramp[ramp.length-1][1];}
function evaluatePixel(s){if(!s.dataMask)return[0,0,0,0];if(s.SCL===6)return[0.09,0.13,0.22,1];const n=(s.B08-s.B04)/(s.B08+s.B04+1e-6);const c=color(n);return[c[0],c[1],c[2],1];}`;
// NDWI por MEDIANA temporal (ORBIT): el glint del mar y las nubes varían por
// pasada; la mediana por píxel sobre el verano los lava y el océano sale
// uniforme. Rías, ríos y embalses quedan tallados igual.
const NDWI_WINDOW = { from: "2023-06-01T00:00:00Z", to: "2023-09-30T23:59:59Z" };
const EVAL_NDWI_A = `//VERSION=3
function setup(){return{input:["B03","B08","dataMask"],output:{bands:4},mosaicking:"ORBIT"};}
function evaluatePixel(ss){const vs=[];for(let i=0;i<ss.length;i++){const s=ss[i];if(s.dataMask&&(s.B03>0||s.B08>0))vs.push((s.B03-s.B08)/(s.B03+s.B08+1e-6));}
if(vs.length<4)return[0,0,0,0];vs.sort(function(a,b){return a-b;});const n=vs[vs.length>>1];
if(n>0.02)return[0.05,0.38,0.5,1];const d=Math.min(1,Math.max(0,-n));return[0.98-0.06*d,0.96-0.08*d,0.9-0.1*d,1];}`;
// LST: el hueco entre pasadas SLSTR del día más reciente salía como valor de
// relleno (la "barra roja"). Mosaico ORBIT: por píxel, primer valor VÁLIDO de
// cualquier pasada del mes; si ninguna lo cubre, transparente (asoma la base).
const EVAL_LST_A = `//VERSION=3
function setup(){return{input:["S8","dataMask"],output:{bands:4},mosaicking:"ORBIT"};}
const stops=[[255,[0.03,0.35,0.47]],[275,[0.15,0.55,0.75]],[290,[0.99,0.86,0.55]],[305,[1,0.48,0.27]],[320,[0.6,0.15,0.1]]];
function paint(t){let c=stops[stops.length-1][1];if(t<=stops[0][0]){c=stops[0][1];}else{for(let i=1;i<stops.length;i++){if(t<=stops[i][0]){const k=(t-stops[i-1][0])/(stops[i][0]-stops[i-1][0]);c=[0,1,2].map(j=>stops[i-1][1][j]+(stops[i][1][j]-stops[i-1][1][j])*k);break;}}}return c;}
function evaluatePixel(ss){for(let i=0;i<ss.length;i++){const s=ss[i];if(s.dataMask&&s.S8>100&&s.S8<400){const c=paint(s.S8);return[c[0],c[1],c[2],1];}}return[0,0,0,0];}`;
// DEM: GLO-30 no trae batimetría (mar = 0) — por debajo de 0.5 m el píxel sale
// transparente y el Atlántico de la foto base asoma bajo el relieve crema.
const EVAL_DEM_A = `//VERSION=3
function setup(){return{input:["DEM","dataMask"],output:{bands:4}};}
const stops=[[0,[0.99,0.97,0.9]],[150,[0.96,0.9,0.72]],[400,[0.88,0.78,0.55]],[800,[0.72,0.6,0.45]],[1400,[0.5,0.42,0.38]],[2000,[0.36,0.33,0.36]]];
function evaluatePixel(s){if(!s.dataMask||s.DEM<0.5)return[0,0,0,0];const v=s.DEM;let c=stops[stops.length-1][1];if(v<=stops[0][0]){c=stops[0][1];}else{for(let i=1;i<stops.length;i++){if(v<=stops[i][0]){const k=(v-stops[i-1][0])/(stops[i][0]-stops[i-1][0]);c=[0,1,2].map(j=>stops[i-1][1][j]+(stops[i][1][j]-stops[i-1][1][j])*k);break;}}}
return[c[0],c[1],c[2],1];}`;
const s2Wide = (evalscript) => (b) => {
  b.evalscript = evalscript;
  b.input.data[0].dataFilter.timeRange = S2_WINDOW;
  b.input.data[0].dataFilter.maxCloudCoverage = 45;
};
export const ACADE = {
  av: ["ndvi", 2400, 1500, s2Wide(EVAL_NDVI_A)],
  aw: ["water_index", 2400, 1500, (b) => { b.evalscript = EVAL_NDWI_A; b.input.data[0].dataFilter.timeRange = NDWI_WINDOW; b.input.data[0].dataFilter.maxCloudCoverage = 60; }],
  ae: ["elevation", 2400, 1500, (b) => { b.evalscript = EVAL_DEM_A; }],
  ah: ["land_surface_temperature", 1440, 900, (b) => { b.evalscript = EVAL_LST_A; }],
};
export async function renderAcade(id) {
  const spec = ACADE[id];
  if (!spec) throw new Error("bad acade id");
  const cid = process.env.CDSE_CLIENT_ID;
  const sec = process.env.CDSE_CLIENT_SECRET;
  if (!cid || !sec) throw new Error("no CDSE creds");
  const token = await getToken(cid, sec);
  return fetchProcessPngBbox(token, spec[0], DBOX, spec[1], spec[2], spec[3]);
}

// Equivalentes de la NASA para el atlas, en el MISMO rectangulo de Galicia y al
// mismo tamano, asi que siguen registrando al pixel con la base de EOX. Sin
// cuota de Copernicus el atlas se quedaba en negro. Galicia es hemisferio norte,
// de ahi julio.
const RESPALDO_ACADE = {
  av: { layer: "MODIS_Water_Mask,MODIS_Terra_L3_NDVI_Monthly", time: "2023-07-01" },
  aw: { layer: "ASTER_GDEM_Greyscale_Shaded_Relief,MODIS_Water_Mask", time: null },
  ae: { layer: "ASTER_GDEM_Color_Shaded_Relief", time: null },
  ah: { layer: "MODIS_Water_Mask,MODIS_Terra_L3_Land_Surface_Temp_Monthly_Day", time: "2023-07-01" },
};
async function respaldoAcade(id) {
  const r = RESPALDO_ACADE[id], spec = ACADE[id];
  if (!r || !spec) throw new Error("sin respaldo para " + id);
  const url =
    "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap" +
    "&LAYERS=" + encodeURIComponent(r.layer) + (r.time ? "&TIME=" + r.time : "") +
    "&SRS=EPSG:4326&FORMAT=image%2Fjpeg&BBOX=" + DBOX.join(",") +
    "&WIDTH=" + spec[1] + "&HEIGHT=" + spec[2];
  const res = await fetch(url);
  if (!res.ok) throw new Error("gibs " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

// 1×1 PNG transparente: si Copernicus falla, la base true-color sigue visible.
const TRANSPARENT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
  "base64",
);

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).send("forbidden");
  const espera = limitado(req, 120);
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).send("too many requests"); }
  const id = String(req.query.id || "");
  if (ACADE[id]) {
    // Sin unidades de proceso no se intenta siquiera: se va al respaldo.
    const conCuota = await hayUnidades(process.env.CDSE_CLIENT_ID, process.env.CDSE_CLIENT_SECRET);
    if (conCuota) {
      try {
        const png = await renderAcade(id);
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable");
        return res.status(200).send(png);
      } catch (e) { /* cae al respaldo */ }
    }
    try {
      // Cache CORTA a proposito: la buena tiene que poder recuperar su sitio
      // cuando vuelva la cuota, y la de Copernicus se marca inmutable un ano.
      const img = await respaldoAcade(id);
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.setHeader("X-EO-Fuente", "nasa");
      return res.status(200).send(img);
    } catch (e) {
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=60");
      return res.status(200).send(TRANSPARENT);
    }
  }
  const url = HERO_URLS[id];
  if (!url) return res.status(400).send("bad id");
  try {
    const up = await fetch(url, { headers: { "User-Agent": "eoguessr.app hero cache" } });
    if (!up.ok) throw new Error("upstream " + up.status);
    const buf = Buffer.from(await up.arrayBuffer());
    res.setHeader("Content-Type", up.headers.get("content-type") || "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable");
    res.status(200).send(buf);
  } catch (e) {
    // Fallback honesto: redirige al upstream para que la imagen llegue igual.
    res.setHeader("Cache-Control", "public, max-age=60");
    res.redirect(302, url);
  }
}
