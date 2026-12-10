// Teselas de la base en coordenadas LOCALES.
//
// En una partida normal la base es un mapa vivo centrado en el objetivo, asi que
// abrir la consola y mirar el centro da la respuesta. En la ronda sellada el
// mapa del cliente cree que esta en un punto fijo del Atlantico y pide teselas
// con indices locales; aqui se traducen a las reales y se devuelven los bytes.
//
// Los pixeles son identicos a los de una partida normal: una tesela de un nivel
// de zoom es la misma imagen se pinte donde se pinte. Lo unico que queda mal es
// la escala que cree el mapa, y la escala no se ensena.
//
// El marco esta vallado (tres teselas de lado en el nivel base) para que nadie
// pueda pasear por el planeta pidiendo teselas hasta reconocer el sitio, que
// seria la misma fuga por otra puerta.
import { limitado, limitadoPor, hotlinked } from "./eo-core.mjs";
import { abre } from "./vales.mjs";
import { teselaReal, urlTesela } from "./sellado.mjs";

// 1x1 gris: si la tesela real no existe (mar abierto sin mosaico, hueco de
// orbita) el mapa pinta un cuadro liso en vez de un roto.
const GRIS = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD1qiiigD//2Q==",
  "base64",
);

export default async function handler(req, res) {
  if (hotlinked(req)) return res.status(403).send("forbidden");
  const espera = limitado(req, 900); // un mapa pide muchas teselas: el tope es alto a proposito
  if (espera) { res.setHeader("Retry-After", String(espera)); return res.status(429).send("too many requests"); }

  const objetivo = abre(req.query.vale);
  if (!objetivo) return res.status(400).send("bad voucher");

  // Un marco de tres por tres teselas hasta el zoom catorce da para mucho
  // paseo, pero no para infinito.
  const suyo = limitadoPor("t:" + (objetivo.intento || objetivo.jugador) + ":" + objetivo.i, 400);
  if (suyo) { res.setHeader("Retry-After", String(suyo)); return res.status(429).send("voucher quota"); }

  const real = teselaReal(objetivo.lat, objetivo.lng, Number(req.query.z), Number(req.query.x), Number(req.query.y));
  if (!real) {
    // Fuera del marco: gris, no un error. Asi el mapa no llena la consola del
    // jugador de rojos al arrastrar hasta el borde.
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.status(200).send(GRIS);
  }

  try {
    const up = await fetch(urlTesela(real.z, real.x, real.y), { headers: { "User-Agent": "eoguessr.app sealed frame" } });
    if (!up.ok) throw new Error("upstream " + up.status);
    const buf = Buffer.from(await up.arrayBuffer());
    res.setHeader("Content-Type", up.headers.get("content-type") || "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=86400");
    return res.status(200).send(buf);
  } catch (e) {
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=60");
    return res.status(200).send(GRIS);
  }
}
