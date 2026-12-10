/**
 * Shared Earth-Observation fetch core — used by the local server
 * (scripts/serve.mjs) AND the Vercel serverless functions (api/*). No secrets
 * here; the caller passes credentials. Never import into browser code.
 */

const TOKEN_URL = "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token";
const PROCESS_URL = "https://sh.dataspace.copernicus.eu/api/v1/process";

// Peak-summer window: fewer granules to mosaic than a 5-month span, so the
// leastCC Sentinel-2 composite (NDVI/NDWI) resolves in ~7s instead of ~30s —
// the difference between a served image and a serverless 504. Still cloud-free.
/* Ventanas temporales POR HEMISFERIO.
 *
 * Hasta el 19 de agosto de 2026 la ventana era fija, junio a agosto, para todo
 * el planeta. Eso es plena estacion de crecimiento en el norte y pleno invierno
 * en el sur: con el reparto de objetivos actual, alrededor de un tercio de las
 * rondas caen al sur del ecuador y salian con el NDVI sistematicamente apagado
 * y el termico invertido ("el suelo desnudo hornea") respecto a lo que la app
 * enseña. Ahora cada objetivo usa el verano de SU hemisferio.
 *
 * Entre 12°S y 12°N no se cambia nada: en el tropico no manda el ciclo solar
 * sino el de lluvias, que varia por region, y ahi el compuesto con menos nubes
 * (leastCC) es mejor criterio que la estacion.
 */
export const S2_NORTE = { from: "2023-06-15T00:00:00Z", to: "2023-08-31T23:59:59Z" };
export const S2_SUR = { from: "2022-12-15T00:00:00Z", to: "2023-02-28T23:59:59Z" };
export const S3_NORTE = { from: "2023-07-01T00:00:00Z", to: "2023-07-31T23:59:59Z" };
export const S3_SUR = { from: "2023-01-01T00:00:00Z", to: "2023-01-31T23:59:59Z" };
export const ventanaS2 = (lat) => (Number(lat) <= -12 ? S2_SUR : S2_NORTE);
export const ventanaS3 = (lat) => (Number(lat) <= -12 ? S3_SUR : S3_NORTE);
// Etiqueta legible de la ventana, para que la interfaz diga la verdad.
export const etiquetaVentana = (lat) => (Number(lat) <= -12 ? "dec 2022 – feb 2023" : "jun – aug 2023");
// Compatibilidad: quien no pase latitud se queda con la ventana del norte.
export const S2_TIME = S2_NORTE;
export const S3_TIME = S3_NORTE;
export const OUTPUT_SIZE = 768; // marco de pista: legible y ligero
// Sentinel-2 L2A leastCC mosaicking cost is ~quadratic in output size (1024→~30s,
// 768→~7s, 512→~3s). 768 keeps NDVI/NDWI readable while staying well under the
// 60s function budget.
export const S2_PROCESS_SIZE = 768;
// Las capas de pista son mapas de color continuos sin transparencia (todos los
// evalscripts salen con bands:3), asi que JPEG da la misma lectura por una
// decima parte del peso: un marco de 768 pasa de ~900 KB en PNG a ~90 KB. El
// PNG solo se conserva donde hace falta exactitud de pixel (las lecturas del
// cuaderno de campo, que se decodifican con fast-png) y para el 1x1 transparente.
export const IMG_MIME = "image/jpeg";
export const IMG_QUALITY = 82;

const EVAL_TRUE_COLOR = `//VERSION=3
function setup(){return{input:["B04","B03","B02"],output:{bands:3}};}
function evaluatePixel(s){return[2.5*s.B04,2.5*s.B03,2.5*s.B02];}`;

const EVAL_NDVI = `//VERSION=3
function setup(){return{input:["B08","B04","SCL"],output:{bands:3}};}
const ramp=[[-0.5,[0.09,0.13,0.22]],[0,[0.93,0.87,0.72]],[0.2,[0.8,0.85,0.55]],[0.4,[0.45,0.77,0.42]],[0.6,[0.24,0.64,0.33]],[0.85,[0.1,0.42,0.22]]];
function lerp(a,b,t){return a+(b-a)*t;}
function color(v){if(v<=ramp[0][0])return ramp[0][1];for(let i=1;i<ramp.length;i++){if(v<=ramp[i][0]){const t=(v-ramp[i-1][0])/(ramp[i][0]-ramp[i-1][0]);return[0,1,2].map(k=>lerp(ramp[i-1][1][k],ramp[i][1][k],t));}}return ramp[ramp.length-1][1];}
function evaluatePixel(s){if(s.SCL===6)return[0.09,0.13,0.22];const n=(s.B08-s.B04)/(s.B08+s.B04+1e-6);return color(n);}`;

const EVAL_NDWI = `//VERSION=3
function setup(){return{input:["B03","B08"],output:{bands:3}};}
function evaluatePixel(s){const n=(s.B03-s.B08)/(s.B03+s.B08+1e-6);if(n>0.4)return[0.03,0.35,0.47];if(n>0.15)return[0.1,0.55,0.68];if(n>0.02)return[0.35,0.75,0.85];const d=Math.min(1,Math.max(0,-n));return[0.98-0.06*d,0.96-0.08*d,0.9-0.1*d];}`;

const EVAL_DEM = `//VERSION=3
function setup(){return{input:["DEM"],output:{bands:3}};}
const stops=[[-50,[0.61,0.79,0.86]],[0,[0.97,0.95,0.88]],[200,[0.93,0.88,0.72]],[600,[0.85,0.76,0.58]],[1200,[0.66,0.6,0.52]],[2200,[0.45,0.42,0.44]],[3500,[0.22,0.24,0.3]],[5000,[0.95,0.96,0.98]]];
function evaluatePixel(s){const h=s.DEM;if(h<=stops[0][0])return stops[0][1];for(let i=1;i<stops.length;i++){if(h<=stops[i][0]){const t=(h-stops[i-1][0])/(stops[i][0]-stops[i-1][0]);return[0,1,2].map(k=>stops[i-1][1][k]+(stops[i][1][k]-stops[i-1][1][k])*t);}}return stops[stops.length-1][1];}`;

/* Termico de Sentinel-3, con las nubes fuera.
 *
 * La version anterior pedia una sola pasada y pintaba S8 en crudo, sin ninguna
 * mascara de nube. Como la cima de una nube esta MUCHO mas fria que el suelo,
 * media Europa nublada salia pintada de azul artico: Paris daba -21 °C de brillo
 * en pleno julio, que no es Paris, es un estratocumulo.
 *
 * Arreglo sin necesidad de mascara de nube: mosaico por ORBITA y se toma el
 * MAXIMO de S8 entre las pasadas del mes. Una nube solo puede enfriar la medida,
 * nunca calentarla, asi que el maximo temporal es la mejor aproximacion al suelo
 * despejado que se puede sacar de esta coleccion. Es la misma idea que ya usaba
 * la version de la Academia, pero quedandose con el maximo en vez de con el
 * primer valor valido.
 */
const EVAL_S3_THERMAL = `//VERSION=3
function setup(){return{input:["S8","dataMask"],output:{bands:3},mosaicking:"ORBIT"};}
const stops=[[255,[0.03,0.35,0.47]],[275,[0.15,0.55,0.75]],[290,[0.99,0.86,0.55]],[305,[1,0.48,0.27]],[320,[0.6,0.15,0.1]]];
function evaluatePixel(ss){let t=-1;for(let i=0;i<ss.length;i++){const s=ss[i];if(s.dataMask&&s.S8>100&&s.S8<400&&s.S8>t)t=s.S8;}if(t<0)return[0.5,0.5,0.55];if(t<=stops[0][0])return stops[0][1];for(let i=1;i<stops.length;i++){if(t<=stops[i][0]){const k=(t-stops[i-1][0])/(stops[i][0]-stops[i-1][0]);return[0,1,2].map(c=>stops[i-1][1][c]+(stops[i][1][c]-stops[i-1][1][c])*k);}}return stops[stops.length-1][1];}`;

const WORLD_M = 40075016.685578488;
const CRS = "http://www.opengis.net/def/crs/EPSG/0/3857";

/**
 * El MISMO suelo que mercatorBbox, pero en grados, que es lo unico que aceptan
 * los WMS de EOX y de GIBS (probado: EOX responde 400 a EPSG:3857).
 *
 * Aqui habia un fallo de verdad. Se calculaba asi:
 *     spanLat = (size * res / 111320) / 2      // = medio ancho en grados
 *     spanLon = spanLat / cos(lat)
 * o sea, alto en grados = D y ancho = D/cos(lat), cuando el recuadro Mercator
 * de la misma pareja zoom/tamaño es alto = D*cos(lat) y ancho = D. El resultado
 * era una foto 1/cos(lat) mas grande: un 31% mas de suelo en Madrid, un 63% en
 * Varsovia y el doble a 60 grados. Como Copernicus si usaba el recuadro
 * Mercator, el color real y las luces nocturnas mostraban una superficie
 * distinta de la de vegetacion, agua, terreno y calor. Comprobado pidiendo la
 * misma capa a GIBS por epsg3857 y por epsg4326: con esta funcion salen
 * identicas, con la anterior no.
 */
export function caja4326(lat, lon, zoom, size = OUTPUT_SIZE) {
  const anchoGrados = (size * 360) / (256 * 2 ** zoom);
  const medioLon = anchoGrados / 2;
  const medioLat = (anchoGrados * Math.cos((lat * Math.PI) / 180)) / 2;
  return [lon - medioLon, lat - medioLat, lon + medioLon, lat + medioLat];
}

export function mercatorBbox(lat, lon, zoom, size = OUTPUT_SIZE) {
  const res = WORLD_M / (256 * 2 ** zoom);
  const half = (size / 2) * res;
  const x = (lon / 180) * (WORLD_M / 2);
  const latRad = (lat * Math.PI) / 180;
  const y = (WORLD_M / 2) * (Math.log(Math.tan(Math.PI / 4 + latRad / 2)) / Math.PI);
  return [x - half, y - half, x + half, y + half];
}

function s2Input(bbox, lat) {
  return {
    bounds: { bbox, properties: { crs: CRS } },
    data: [{ type: "sentinel-2-l2a", dataFilter: { timeRange: ventanaS2(lat), maxCloudCoverage: 25, mosaickingOrder: "leastCC" } }],
  };
}

// lat solo decide la ventana estacional; por defecto, hemisferio norte.
export function processBody(layerId, bbox, lat = 45) {
  switch (layerId) {
    case "true_color":
      return { input: s2Input(bbox, lat), evalscript: EVAL_TRUE_COLOR };
    case "ndvi":
      return { input: s2Input(bbox, lat), evalscript: EVAL_NDVI };
    case "water_index":
      return { input: s2Input(bbox, lat), evalscript: EVAL_NDWI };
    case "elevation":
      return {
        input: { bounds: { bbox, properties: { crs: CRS } }, data: [{ type: "dem", dataFilter: { demInstance: "COPERNICUS_30" } }] },
        evalscript: EVAL_DEM,
      };
    case "land_surface_temperature":
      return {
        input: { bounds: { bbox, properties: { crs: CRS } }, data: [{ type: "sentinel-3-slstr", dataFilter: { timeRange: ventanaS3(lat), orbitDirection: "DESCENDING" } }] },
        evalscript: EVAL_S3_THERMAL,
      };
    default:
      return null;
  }
}

export const LAYER_SOURCE = {
  true_color: { source: "Sentinel-2 cloudless", attribution: "Sentinel-2 cloudless (s2maps.eu) by EOX IT Services GmbH · modified Copernicus Sentinel data · CC BY-NC-SA 4.0" },
  ndvi: { source: "Sentinel-2 L2A · NDVI", attribution: "Contains modified Copernicus Sentinel data 2023" },
  water_index: { source: "Sentinel-2 L2A · NDWI", attribution: "Contains modified Copernicus Sentinel data 2023" },
  elevation: { source: "Copernicus DEM GLO-30", attribution: "Copernicus WorldDEM-30 © DLR / Airbus, under COPERNICUS by the EU and ESA" },
  land_surface_temperature: { source: "Sentinel-3 SLSTR · thermal", attribution: "Contains modified Copernicus Sentinel data 2023" },
  night_lights: { source: "VIIRS Black Marble (NASA)", attribution: "Imagery courtesy of NASA EOSDIS GIBS" },
};

/**
 * Cortafuegos de enlace externo. El proxy de imagenes es caro (cada fallo de
 * cache es un render en Copernicus), asi que rechazamos las peticiones que
 * lleguen con un origen ajeno: alguien incrustando nuestras capas en su propia
 * web. Si NO hay cabecera de origen (navegadores que la quitan, precargas,
 * curl) se deja pasar: preferimos no romperle el juego a nadie antes que
 * cerrarle la puerta a un abuso que la cache de edge ya amortigua.
 */
// Ademas de los dominios propios se admite mcebral.com, que es donde el juego
// va incrustado: el iframe manda su propio origen, pero si esa web enlazara
// una imagen nuestra directamente tampoco queremos romperla.
const HOST_OK = /(^|\.)eoguessr\.app$|(^|\.)vercel\.app$|(^|\.)mcebral\.com$|^localhost$|^127\.0\.0\.1$/;
export function hotlinked(req) {
  try {
    const ref = (req.headers && (req.headers.referer || req.headers.origin)) || "";
    if (!ref) return false;
    return !HOST_OK.test(new URL(ref).hostname);
  } catch (e) { return false; }
}

/**
 * Freno por IP.
 *
 * Cada fallo de cache de una escena es un render de 15 segundos en Copernicus,
 * y el cortafuegos de arriba solo mira una cabecera que se falsifica en un
 * segundo. Sin freno, cualquiera puede quemar la cuota moviendo un decimal de
 * la latitud (la cache de edge se evade sola) y dejar el juego sin imagenes.
 *
 * Es un cubo por IP en memoria del proceso. Vercel levanta varias instancias,
 * asi que esto NO es un limite global exacto: es un techo por instancia que
 * corta el abuso barato de un bucle. El limite de verdad, por jugador y por
 * intento, llega con los vales del torneo.
 *
 * Los topes son holgados a proposito: una partida entera gasta unas 35 escenas,
 * 5 lecturas y 5 nombres de lugar, asi que 180 escenas por diez minutos deja
 * jugar cinco partidas seguidas sin rozar el freno.
 */
const CUBOS = new Map();
export function limitado(req, max, ventanaMs = 600000, ahora = Date.now()) {
  try {
    const cab = (req && req.headers) || {};
    const ip = String(cab["x-forwarded-for"] || cab["x-real-ip"] || "sin-ip").split(",")[0].trim();
    return limitadoPor(ip, max, ventanaMs, ahora);
  } catch (e) { return 0; }
}

/**
 * El mismo freno pero con la clave que le den. Para el torneo la buena es el
 * VALE, no la IP: en una oficina mucha gente comparte salida y un tope por IP
 * echaria a quien no ha hecho nada, mientras que quien quiera abusar cambia de
 * red. Un vale es una ronda de una persona.
 */
export function limitadoPor(clave0, max, ventanaMs = 600000, ahora = Date.now()) {
  try {
    const clave = String(clave0 || "sin-clave") + "|" + max;
    // Poda perezosa: sin esto el mapa crece sin freno en una instancia longeva.
    if (CUBOS.size > 5000) for (const [k, v] of CUBOS) if (ahora - v.desde > ventanaMs) CUBOS.delete(k);
    const c = CUBOS.get(clave);
    if (!c || ahora - c.desde > ventanaMs) { CUBOS.set(clave, { desde: ahora, n: 1 }); return 0; }
    c.n++;
    if (c.n > max) return Math.ceil((c.desde + ventanaMs - ahora) / 1000);
    return 0;
  } catch (e) { return 0; }
}

let cachedToken = null;
let tokenExpiry = 0;

export async function getToken(clientId, clientSecret, now = Date.now()) {
  if (cachedToken && now < tokenExpiry - 60_000) return cachedToken;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
  });
  if (!res.ok) throw new Error(`token ${res.status}`);
  const j = await res.json();
  cachedToken = j.access_token;
  tokenExpiry = now + (j.expires_in ?? 1800) * 1000;
  return cachedToken;
}

export async function fetchProcessImg(token, layerId, lat, lon, zoom, size, mime = IMG_MIME) {
  // Sentinel-2 layers render at the smaller S2_PROCESS_SIZE (mosaicking is the
  // slow path); DEM/S3 stay at full resolution. Explicit size still wins.
  if (size == null) size = layerId === "ndvi" || layerId === "water_index" ? S2_PROCESS_SIZE : OUTPUT_SIZE;
  const body = processBody(layerId, mercatorBbox(lat, lon, zoom, size), lat);
  if (!body) throw new Error(`no process body for ${layerId}`);
  const format = mime === "image/jpeg" ? { type: "image/jpeg", quality: IMG_QUALITY } : { type: mime };
  const res = await fetch(PROCESS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: mime },
    body: JSON.stringify({ ...body, output: { width: size, height: size, responses: [{ identifier: "default", format }] } }),
  });
  if (!res.ok) throw await errorProceso(res);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Un 403 de Copernicus no es un fallo cualquiera: casi siempre es que la cuenta
 * se quedo sin unidades de proceso del mes. Conviene distinguirlo, porque la
 * respuesta correcta no es la imagen transparente de "aqui no hay pasada
 * limpia", sino decir que la senal no esta disponible.
 */
export async function errorProceso(res) {
  const e = new Error("process " + res.status);
  if (res.status === 403 || res.status === 429) {
    try {
      const t = await res.text();
      if (/PROCESSING_UNITS|processing units|quota/i.test(t)) e.sinCuota = true;
    } catch (x) {}
  }
  return e;
}

/** Cuantas unidades de proceso le quedan a la cuenta este mes. No gasta ninguna. */
export async function unidadesRestantes(clientId, clientSecret) {
  const token = await getToken(clientId, clientSecret);
  const r = await fetch("https://sh.dataspace.copernicus.eu/api/v1/accounting/usage", {
    headers: { Authorization: "Bearer " + token },
  });
  if (!r.ok) throw new Error("usage " + r.status);
  const j = await r.json();
  const u = (j && j.processingUnitsMonthly) || {};
  return {
    total: Number(u.configuration) || 0,
    gastadas: Number(u.consumed) || 0,
    quedan: Number(u.remaining) || 0,
  };
}

// Same pipeline but for an EXPLICIT EPSG:4326 rectangle (lon/lat via CRS84), so a
// render can be pixel-registered with a WMS GetMap of the same BBOX (the Academy
// stacks Copernicus layers on top of the EOX/GIBS Galicia hero frame).
const CRS84 = "http://www.opengis.net/def/crs/OGC/1.3/CRS84";
export async function fetchProcessPngBbox(token, layerId, bbox4326, width, height, mutate) {
  // La latitud decide la ventana estacional, y aqui el rectangulo viene en grados:
  // se toma su centro en vez de dejar que caiga al valor por defecto del norte.
  const body = processBody(layerId, bbox4326, (Number(bbox4326[1]) + Number(bbox4326[3])) / 2);
  if (!body) throw new Error(`no process body for ${layerId}`);
  body.input.bounds.properties.crs = CRS84;
  if (mutate) mutate(body);
  const res = await fetch(PROCESS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: "image/png" },
    body: JSON.stringify({ ...body, output: { width, height, responses: [{ identifier: "default", format: { type: "image/png" } }] } }),
  });
  if (!res.ok) throw new Error(`process ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Legible true-color base: EOX Sentinel-2 cloudless — a keyless, global,
 * cloud-free composite of Copernicus Sentinel-2 data. Far more readable and
 * CONSISTENT than a single Processing-API acquisition (no clouds, no gaps), which
 * is what makes "guess where" actually solvable. Same mercator bbox as the rest.
 */
// Yearly cloudless mosaics available at EOX (verified by probe: 2016 does NOT
// exist, 2017-2024 do). The Time Machine layer compares the two ends.
export const TM_YEARS = [2017, 2024];
const CLOUDLESS_YEARS = new Set([2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]);

export async function fetchCloudlessJpg(lat, lon, zoom, size = OUTPUT_SIZE, year = 2024) {
  // EOX WMS only accepts EPSG:4326 boxes; compute a degree box matching the
  // mercator zoom footprint (slight aspect distortion is fine for stills).
  if (!CLOUDLESS_YEARS.has(year | 0)) year = 2024;
  const caja = caja4326(lat, lon, zoom, size);
  const url =
    "https://tiles.maps.eox.at/wms?service=WMS&version=1.1.1&request=GetMap" +
    `&layers=s2cloudless-${year | 0}&srs=EPSG:4326` +
    `&bbox=${caja.join(",")}&width=${size}&height=${size}&format=image/jpeg`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`s2cloudless ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function fetchNightPng(lat, lon, zoom = 7, size = OUTPUT_SIZE, mime = "image/png") {
  // GIBS WMS mosaic at native 500m resolution (instead of one upscaled 256px
  // tile): sharp night-lights stills at any frame size.
  // El PNG sigue siendo el valor por defecto porque las lecturas del cuaderno de
  // campo decodifican estos bytes con fast-png; la escena del juego pide JPEG.
  const caja = caja4326(lat, lon, zoom, size);
  const url =
    "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap" +
    "&LAYERS=VIIRS_Black_Marble&SRS=EPSG:4326&FORMAT=" + encodeURIComponent(mime) +
    `&BBOX=${caja.join(",")}&WIDTH=${size}&HEIGHT=${size}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`gibs ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Metadatos REALES de la escena: que pasadas de Sentinel-2 hay en la ventana de
 * este punto y cual es la mas limpia.
 *
 * Hasta ahora la interfaz decia "Sentinel-2 · 2023" y punto. Un compuesto no es
 * una toma, y quien sabe de esto lo nota: lo que se ve es un mosaico que elige
 * por pixel la pasada con menos nube dentro de la ventana. Asi que se consulta
 * el catalogo (STAC del Data Space) y se dice la verdad completa: cuantas
 * pasadas hay y cual es la mas limpia, con su fecha y su nubosidad.
 *
 * La nubosidad que da el catalogo es la del GRANULO entero, no la de nuestro
 * recorte de 25 km, y asi hay que contarlo. Mejor un dato honesto y acotado que
 * un "2023" que no dice nada.
 */
const CATALOGO_URL = "https://sh.dataspace.copernicus.eu/api/v1/catalog/1.0.0/search";
export async function catalogoS2(lat, lon, token, grados = 0.12) {
  const v = ventanaS2(lat);
  const res = await fetch(CATALOGO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({
      collections: ["sentinel-2-l2a"],
      bbox: [lon - grados, lat - grados, lon + grados, lat + grados],
      datetime: v.from + "/" + v.to,
      limit: 100,
      fields: { include: ["properties.datetime", "properties.eo:cloud_cover"], exclude: [] },
    }),
  });
  if (!res.ok) throw new Error("catalogo " + res.status);
  const j = await res.json();
  const f = (j.features || [])
    .map((x) => ({ fecha: (x.properties.datetime || "").slice(0, 10), nubes: Math.round(x.properties["eo:cloud_cover"]) }))
    .filter((x) => x.fecha);
  if (!f.length) return null;
  const limpia = f.slice().sort((a, b) => a.nubes - b.nubes)[0];
  return { pasadas: f.length, fecha: limpia.fecha, nubes: limpia.nubes, desde: v.from.slice(0, 10), hasta: v.to.slice(0, 10) };
}

/* ---------- Target readings (the "field notebook"): concrete values sampled at
   the round's target, one per signal layer. Every source is best-effort — a null
   field just hides that note in the UI, the game never blocks on this. ---------- */

// Tiny grayscale PNGs (value encoded 0-255) decoded with fast-png; used to read
// NDVI / LST / water fraction through the existing Process API pipeline.
const EVAL_VAL_NDVI = `//VERSION=3
function setup(){return{input:["B08","B04"],output:{bands:1}};}
function evaluatePixel(s){const n=(s.B08-s.B04)/(s.B08+s.B04+1e-6);return[(n+1)/2];}`;
const EVAL_VAL_LST = `//VERSION=3
function setup(){return{input:["S8","dataMask"],output:{bands:1},mosaicking:"ORBIT"};}
function evaluatePixel(ss){let t=-1;for(let i=0;i<ss.length;i++){const s=ss[i];if(s.dataMask&&s.S8>100&&s.S8<400&&s.S8>t)t=s.S8;}return[t<0?0:(t-250)/70];}`;
const EVAL_VAL_WATER = `//VERSION=3
function setup(){return{input:["B03","B08"],output:{bands:1}};}
function evaluatePixel(s){const n=(s.B03-s.B08)/(s.B03+s.B08+1e-6);return[n>0.02?1:0];}`;

async function pngMean(buf) {
  const { decode } = await import("fast-png");
  const img = decode(buf);
  const ch = img.channels || 1, data = img.data;
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i += ch) { sum += data[i]; n++; }
  const max = img.depth === 16 ? 65535 : 255;
  return n ? sum / n / max : null;
}

async function valueMean(token, evalscript, source, lat, lon, zoom = 8, size = 16) {
  const bbox = mercatorBbox(lat, lon, zoom, 256);
  const body = {
    input: { bounds: { bbox, properties: { crs: CRS } }, data: [source] },
    evalscript,
    output: { width: size, height: size, responses: [{ identifier: "default", format: { type: "image/png" } }] },
  };
  const res = await fetch(PROCESS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: "image/png" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`process ${res.status}`);
  return pngMean(Buffer.from(await res.arrayBuffer()));
}

/* -- Cuaderno de campo sin clave -------------------------------------------
   GIBS publica la paleta de cada producto y su WMS pinta con vecino mas
   proximo, sin mezclar: el color que sale ES una entrada de la paleta, asi que
   invertirlo devuelve el valor, no una aproximacion. Comprobado sobre cinco
   continentes y a dos resoluciones: 100% de aciertos exactos.
*/
const PALETA_URL = "https://gibs.earthdata.nasa.gov/colormaps/v1.3/";
const paletasVistas = new Map();

/** rgb empaquetado -> valor, leido de la paleta publicada. */
async function paletaGibs(nombre) {
  if (paletasVistas.has(nombre)) return paletasVistas.get(nombre);
  const tarea = (async () => {
    const r = await fetch(PALETA_URL + nombre + ".xml");
    if (!r.ok) throw new Error("paleta " + r.status);
    const xml = await r.text();
    const mapa = new Map();
    for (const m of xml.matchAll(/<ColorMapEntry\b[^>]*>/g)) {
      const t = m[0];
      // Las transparentes y las de "sin dato" no valen: no son un valor.
      if (/transparent="true"/.test(t) || /nodata="true"/.test(t)) continue;
      const rgb = /rgb="(\d+),(\d+),(\d+)"/.exec(t);
      const val = /\svalue="([^"]*)"/.exec(t);
      if (!rgb || !val) continue;
      const nums = val[1].match(/-?\d+(?:\.\d+)?/g);
      if (!nums || nums.length < 2) continue;
      const a = Number(nums[0]), b = Number(nums[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      mapa.set(((+rgb[1]) << 16) | ((+rgb[2]) << 8) | (+rgb[3]), (a + b) / 2);
    }
    if (!mapa.size) throw new Error("paleta vacia");
    return mapa;
  })();
  paletasVistas.set(nombre, tarea);
  tarea.catch(() => paletasVistas.delete(nombre));
  return tarea;
}

/** El MISMO trozo de suelo que muestrea Copernicus, pedido a GIBS en PNG. */
async function muestraGibs(layer, time, lat, lon, zoom, px) {
  const caja = caja4326(lat, lon, zoom, 256);
  const url =
    "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap" +
    "&LAYERS=" + encodeURIComponent(layer) + (time ? "&TIME=" + time : "") +
    "&SRS=EPSG:4326&FORMAT=image%2Fpng" +
    "&BBOX=" + caja.join(",") + "&WIDTH=" + px + "&HEIGHT=" + px;
  const r = await fetch(url);
  if (!r.ok) throw new Error("gibs " + r.status);
  const { decode } = await import("fast-png");
  return decode(new Uint8Array(await r.arrayBuffer()));
}

/** Media del valor de la paleta sobre los pixeles que SI traen dato. */
async function mediaPaleta(nombrePaleta, layer, time, lat, lon, zoom, px = 64) {
  const [mapa, img] = await Promise.all([paletaGibs(nombrePaleta), muestraGibs(layer, time, lat, lon, zoom, px)]);
  const { data, channels, width, height } = img;
  const tot = width * height;
  let suma = 0, n = 0;
  for (let i = 0; i < tot; i++) {
    const o = i * channels;
    const alfa = channels === 4 || channels === 2 ? data[o + channels - 1] : 255;
    if (alfa < 16) continue;
    const r = data[o], g = channels >= 3 ? data[o + 1] : data[o], b = channels >= 3 ? data[o + 2] : data[o];
    const v = mapa.get((r << 16) | (g << 8) | b);
    if (v === undefined) continue; // un color que no es de la paleta: no cuenta
    suma += v; n++;
  }
  // Con menos de un 15% de la muestra con dato no se da un numero: seria decir
  // que hace 30 grados por cuatro pixeles sueltos entre nubes.
  return n / tot < 0.15 ? null : suma / n;
}

/** Fraccion de agua: la mascara de MODIS solo pinta el agua, el resto va vacio. */
async function fraccionAgua(lat, lon, zoom, px = 64) {
  const img = await muestraGibs("MODIS_Water_Mask", null, lat, lon, zoom, px);
  const { data, channels, width, height } = img;
  const tot = width * height;
  let agua = 0;
  for (let i = 0; i < tot; i++) {
    const o = i * channels;
    const alfa = channels === 4 || channels === 2 ? data[o + channels - 1] : 255;
    if (alfa >= 16) agua++;
  }
  return agua / tot;
}

export async function getReading(lat, lon, clientId, clientSecret) {
  // `fuente` dice de donde sale cada numero, para que la interfaz no llame
  // brillo termico a una temperatura de superficie.
  const out = { elevM: null, relief: null, lstC: null, ndvi: null, nightClass: null, waterFrac: null, adq: null,
    fuente: { ndvi: null, lstC: null, waterFrac: null } };
  const tasks = [];
  // Elevation + relief: Open-Meteo (keyless), 5-point cross ±0.15°.
  tasks.push((async () => {
    const lats = [lat, lat + 0.15, lat - 0.15, lat, lat].map((v) => v.toFixed(4)).join(",");
    const lons = [lon, lon, lon, lon + 0.15, lon - 0.15].map((v) => v.toFixed(4)).join(",");
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`);
    if (!r.ok) return;
    const e = (await r.json()).elevation || [];
    if (e.length) {
      out.elevM = Math.round(e[0]);
      const span = Math.max(...e) - Math.min(...e);
      out.relief = span < 150 ? "flat" : span < 600 ? "rolling" : "steep";
    }
  })().catch(() => {}));
  // Night radiance class from the (cached) VIIRS tile.
  tasks.push((async () => {
    const png = await fetchNightPng(lat, lon);
    const m = await pngMean(png);
    if (m != null) out.nightClass = m < 0.03 ? 0 : m < 0.09 ? 1 : 2 + (m < 0.25 ? 0 : 1);
  })().catch(() => {}));
  // Copernicus-derived values (need credentials; skipped gracefully without).
  // Sin unidades de proceso no se intenta: serian cuatro peticiones condenadas a
  // fallar por ronda, y el cuaderno sigue teniendo elevacion, relieve y luz.
  if (clientId && clientSecret && (await hayUnidades(clientId, clientSecret))) {
    // Metadatos de la escena: que pasadas hay y cual es la mas limpia.
    tasks.push((async () => {
      const token = await getToken(clientId, clientSecret);
      out.adq = await catalogoS2(lat, lon, token);
    })().catch(() => {}));
    tasks.push((async () => {
      const token = await getToken(clientId, clientSecret);
      const s2 = { type: "sentinel-2-l2a", dataFilter: { timeRange: ventanaS2(lat), maxCloudCoverage: 25, mosaickingOrder: "leastCC" } };
      const s3 = { type: "sentinel-3-slstr", dataFilter: { timeRange: ventanaS3(lat), orbitDirection: "DESCENDING" } };
      await Promise.all([
        // S2 collections cap at 1500 m/px → zoom-10 bbox with 32px output ≈ 1.2 km/px.
        valueMean(token, EVAL_VAL_NDVI, s2, lat, lon, 10, 32).then((v) => { if (v != null) { out.ndvi = Math.round((v * 2 - 1) * 100) / 100; out.fuente.ndvi = "copernicus"; } }).catch(() => {}),
        valueMean(token, EVAL_VAL_LST, s3, lat, lon, 8, 32).then((v) => { if (v != null) { out.lstC = Math.round(v * 70 + 250 - 273.15); out.fuente.lstC = "copernicus"; } }).catch(() => {}),
        valueMean(token, EVAL_VAL_WATER, s2, lat, lon, 10, 32).then((v) => { if (v != null) { out.waterFrac = Math.round(v * 100) / 100; out.fuente.waterFrac = "copernicus"; } }).catch(() => {}),
      ]);
    })().catch(() => {}));
  }
  await Promise.all(tasks);
  // Lo que Copernicus no haya podido dar (sin cuota, sin credenciales o porque
  // esa pasada fallo) se rellena con los mismos productos de la NASA que sirven
  // las capas. El numero describe entonces exactamente la imagen que se ve.
  const faltan = [];
  if (out.ndvi == null) {
    faltan.push(mediaPaleta("MODIS_L3_NDVI", "MODIS_Water_Mask,MODIS_Terra_L3_NDVI_Monthly", mesRespaldo(lat), lat, lon, 10)
      .then((v) => { if (v != null) { out.ndvi = Math.round(v * 100) / 100; out.fuente.ndvi = "nasa"; } }).catch(() => {}));
  }
  if (out.lstC == null) {
    faltan.push(mediaPaleta("MODIS_Land_Surface_Temp", "MODIS_Terra_L3_Land_Surface_Temp_Monthly_Day", mesRespaldo(lat), lat, lon, 8)
      .then((v) => { if (v != null) { out.lstC = Math.round(v - 273.15); out.fuente.lstC = "nasa"; } }).catch(() => {}));
  }
  if (out.waterFrac == null) {
    faltan.push(fraccionAgua(lat, lon, 10)
      .then((v) => { if (v != null) { out.waterFrac = Math.round(v * 100) / 100; out.fuente.waterFrac = "nasa"; } }).catch(() => {}));
  }
  if (faltan.length) await Promise.all(faltan);
  return out;
}

/**
 * Respaldo sin cuota para las capas de Copernicus.
 *
 * Cada una tiene una equivalente en GIBS, el servicio abierto de la NASA, con su
 * producto real y su resolucion. A 1.223 metros por pixel, que es lo que mide un
 * pixel de la escena, la diferencia con Sentinel es pequena; lo que cambia es la
 * fuente, y eso hay que decirlo en pantalla.
 */
// OJO: los textos de `fuente` los ENSENA la interfaz y su idioma base es el
// ingles, asi que van en ingles y se traducen por el diccionario como todo lo
// demas (vendor/i18n.js). En castellano estaban sin traducir para todo el mundo.
// Julio para el norte, enero para el sur: la misma regla que ventanaS2.
const mesRespaldo = (lat) => (Number(lat) <= -12 ? "2023-01-01" : "2023-07-01");

export const RESPALDO_NASA = {
  ndvi: {
    layer: "MODIS_Water_Mask,MODIS_Terra_L3_NDVI_Monthly", time: mesRespaldo,
    fuente: "MODIS Terra · monthly NDVI (NASA)", res: "250 m",
    atribucion: "NDVI mensual MODIS Terra y mascara de agua MODIS, cortesia de NASA EOSDIS GIBS",
  },
  water_index: {
    layer: "ASTER_GDEM_Greyscale_Shaded_Relief,MODIS_Water_Mask", time: null,
    fuente: "MODIS · water mask over ASTER relief (NASA)", res: "250 m",
    atribucion: "Mascara de agua MODIS sobre relieve ASTER GDEM, cortesia de NASA EOSDIS GIBS",
  },
  elevation: {
    layer: "ASTER_GDEM_Color_Shaded_Relief", time: null,
    fuente: "ASTER GDEM · shaded relief (NASA)", res: "30 m",
    atribucion: "ASTER GDEM, cortesia de NASA EOSDIS GIBS",
  },
  land_surface_temperature: {
    layer: "MODIS_Water_Mask,MODIS_Terra_L3_Land_Surface_Temp_Monthly_Day", time: mesRespaldo,
    fuente: "MODIS Terra · monthly surface temperature (NASA)", res: "1 km",
    atribucion: "Temperatura de superficie mensual MODIS Terra y mascara de agua MODIS, cortesia de NASA EOSDIS GIBS",
  },
};

/** Una capa de GIBS con el mismo encuadre que usa el juego. */
export async function fetchGibsCapa(capa, lat, lon, zoom = 7, size = OUTPUT_SIZE, mime = IMG_MIME) {
  const r = RESPALDO_NASA[capa];
  if (!r) throw new Error("sin respaldo para " + capa);
  const caja = caja4326(lat, lon, zoom, size);
  const cuando = typeof r.time === "function" ? r.time(lat) : r.time;
  const url =
    "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap" +
    "&LAYERS=" + encodeURIComponent(r.layer) + (cuando ? "&TIME=" + cuando : "") +
    "&SRS=EPSG:4326&FORMAT=" + encodeURIComponent(mime) +
    `&BBOX=${caja.join(",")}&WIDTH=${size}&HEIGHT=${size}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("gibs " + res.status);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Si quedan unidades de proceso, con memoria de cinco minutos para no preguntar
 * en cada imagen. Se guarda una RESERVA: las ultimas unidades no se gastan en
 * juego libre, para que un torneo abierto no se quede sin ellas por sorpresa.
 */
export const RESERVA_UNIDADES = Math.max(0, Number(process.env.EO_RESERVA_UNIDADES) || 500);
let cuotaCache = { cuando: 0, quedan: null };
export async function hayUnidades(clientId, clientSecret, ahora = Date.now()) {
  if (!clientId || !clientSecret) return false;
  if (ahora - cuotaCache.cuando < 300000 && cuotaCache.quedan != null) {
    return cuotaCache.quedan > RESERVA_UNIDADES;
  }
  try {
    const u = await unidadesRestantes(clientId, clientSecret);
    cuotaCache = { cuando: ahora, quedan: u.quedan };
    return u.quedan > RESERVA_UNIDADES;
  } catch (e) {
    // Sin saberlo se sigue como hasta ahora: se intenta Copernicus.
    cuotaCache = { cuando: ahora, quedan: null };
    return true;
  }
}

/**
 * Nominatim pide como maximo una consulta por segundo y bloquea por IP a quien
 * se pasa. Con cincuenta personas cerrando ronda a la vez saldrian cincuenta de
 * golpe, asi que se ponen en fila con algo mas de un segundo entre ellas.
 */
let colaGeo = Promise.resolve();
let ultimaGeo = 0;
function enFila(fn) {
  const siguiente = colaGeo.then(async () => {
    const espera = Math.max(0, 1100 - (Date.now() - ultimaGeo));
    if (espera) await new Promise((r) => setTimeout(r, espera));
    ultimaGeo = Date.now();
    return fn();
  });
  colaGeo = siguiente.catch(() => {});
  return siguiente;
}

export async function reverseGeocode(lat, lon) {
  return enFila(() => reverseGeocodeYa(lat, lon));
}

async function reverseGeocodeYa(lat, lon) {
  const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2&zoom=8&accept-language=en`;
  const res = await fetch(url, { headers: { "User-Agent": "EOGuessr/1.0 (juego educativo · michaelcebralclase@gmail.com)" } });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const j = await res.json();
  const a = j.address ?? {};
  const place = a.city || a.town || a.village || a.county || a.state || a.region || j.name || "";
  const country = a.country || "";
  const name = [place, country].filter(Boolean).join(", ") || j.display_name || "Somewhere on Earth";
  return { name, country, place };
}
