/**
 * One-off: vendor Google Fonts locally so the app has no runtime font CDN.
 * Fetches the css2 stylesheet with a modern UA (→ woff2), downloads each font
 * file into export/vendor/fonts/, and writes export/vendor/fonts.css with
 * local relative paths.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = path.join(ROOT, "app", "vendor");
const FONTS = path.join(VENDOR, "fonts");

const CSS_URL =
  "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Nunito+Sans:opsz,wght@6..12,400;6..12,600;6..12,700;6..12,800&display=swap";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36";

await mkdir(FONTS, { recursive: true });

const res = await fetch(CSS_URL, { headers: { "User-Agent": UA } });
if (!res.ok) throw new Error(`fonts css ${res.status}`);
let css = await res.text();

const urls = [...new Set([...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]))];
console.log(`Found ${urls.length} font files.`);

let i = 0;
for (const url of urls) {
  const r = await fetch(url);
  if (!r.ok) {
    console.error(`  ! ${r.status} ${url}`);
    continue;
  }
  const name = `f${i++}.woff2`;
  await writeFile(path.join(FONTS, name), Buffer.from(await r.arrayBuffer()));
  css = css.split(url).join(`./fonts/${name}`);
  console.log(`  ✓ ${name}`);
}

await writeFile(path.join(VENDOR, "fonts.css"), css);
console.log(`\nWrote export/vendor/fonts.css (${urls.length} local woff2).`);
