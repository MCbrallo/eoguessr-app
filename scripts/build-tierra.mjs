/**
 * Genera lib/tierra.mjs a partir de la MISMA geometria que sirve el juego.
 *
 * El cliente descarga /data/grids/countries.json; el servidor no puede depender
 * de leer un fichero suelto en tiempo de ejecucion (el empaquetado de Vercel no
 * lo garantiza), asi que aqui se convierte a modulo. Al salir del mismo fichero,
 * cliente y servidor sortean sobre la misma tierra, que es lo que sostiene la
 * paridad del reto diario.
 *
 *   node scripts/build-tierra.mjs
 */
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ORIGEN = path.join(RAIZ, "app", "data", "grids", "countries.json");
const DESTINO = path.join(RAIZ, "lib", "tierra.mjs");

const crudo = await readFile(ORIGEN, "utf8");
const hash = createHash("sha1").update(crudo).digest("hex").slice(0, 12);
const geo = JSON.parse(crudo);

await writeFile(DESTINO,
  "// GENERADO por scripts/build-tierra.mjs · no editar a mano.\n" +
  "// Origen: app/data/grids/countries.json\n" +
  "// sha1 del origen: " + hash + "\n" +
  "// Si cambias la geometria, regenera este fichero y corre scripts/verify-daily-core.mjs.\n" +
  "export const HASH_TIERRA = " + JSON.stringify(hash) + ";\n" +
  "export const TIERRA = " + JSON.stringify(geo) + ";\n");

console.log("lib/tierra.mjs generado · " + geo.features.length + " paises · sha1 " + hash);
