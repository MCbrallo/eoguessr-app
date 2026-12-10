/* Service worker de EOGuessr.
 *
 * Conservador a proposito: un SW agresivo puede dejar servida una version vieja
 * de la app para siempre, que es peor que no tener SW.
 *
 *   - Navegaciones: RED PRIMERO. Si hay red, siempre llega el HTML recien
 *     desplegado (con su ?duel= intacto); la copia en cache solo entra cuando la
 *     red falla. Asi un despliegue nunca se queda atascado.
 *   - Estaticos de /vendor, /assets y /data: CACHE PRIMERO, que son fuentes,
 *     emblemas y rejillas que no cambian. La musica queda fuera: son 15 MB y no
 *     tiene sentido llenarle el disco a nadie.
 *   - /api y los dominios de terceros: NI SE TOCAN. El proxy de imagenes ya
 *     tiene cache de edge y las teselas las gestiona el navegador.
 *
 * La version la inyecta scripts/build-vercel.mjs en cada despliegue: al cambiar
 * el fichero, el navegador instala el SW nuevo y borra las caches viejas.
 */
const VERSION = "__VERSION__";
const SHELL = "eo-shell-" + VERSION;
const ESTATICOS = "eo-est-" + VERSION;

const PAGINA_SIN_RED = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Sin conexión · EOGuessr</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0E1C;color:#F7F0DF;font-family:system-ui,sans-serif;text-align:center;padding:24px}
h1{font-size:22px;margin:0 0 10px}p{color:#B9C0D4;margin:0 0 22px;line-height:1.6}
a{display:inline-block;background:#F0B33F;color:#12152E;font-weight:700;text-decoration:none;padding:11px 22px;border-radius:999px}</style></head>
<body><div><h1>Sin conexión</h1><p>EOGuessr necesita red para traer las imágenes de satélite.<br>Vuelve a intentarlo cuando la tengas.</p>
<a href="/">Reintentar</a></div></body></html>`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith("eo-") && !k.endsWith(VERSION)) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

const esEstatico = (u) =>
  /^\/(vendor|assets|data)\//.test(u.pathname) &&
  !/^\/assets\/music\//.test(u.pathname);

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  let u;
  try { u = new URL(req.url); } catch (err) { return; }
  if (u.origin !== self.location.origin) return;
  if (u.pathname.startsWith("/api/") || u.pathname.startsWith("/_vercel/")) return;

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try {
        const r = await fetch(req);
        // Solo la PORTADA se guarda como copia sin red. Antes se guardaba
        // cualquier documento bajo la clave "/", asi que quien leia el aviso de
        // privacidad y perdia la red recibia el aviso legal en vez del juego.
        if (r && r.ok && u.pathname === "/") { const c = await caches.open(SHELL); c.put("/", r.clone()); }
        return r;
      } catch (err) {
        const c = await caches.open(SHELL);
        const guardada = await c.match("/");
        return guardada || new Response(PAGINA_SIN_RED, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
    })());
    return;
  }

  if (esEstatico(u)) {
    e.respondWith((async () => {
      const c = await caches.open(ESTATICOS);
      const guardada = await c.match(req);
      if (guardada) return guardada;
      try {
        const r = await fetch(req);
        if (r && r.status === 200 && r.type === "basic") c.put(req, r.clone());
        return r;
      } catch (err) {
        return guardada || Response.error();
      }
    })());
  }
});
