// Envío AUTORITATIVO del daily al ranking. El cliente manda sus PINES (no una
// puntuación): el servidor regenera los 5 objetivos del día desde la semilla,
// RECALCULA el marcador (precisión + eficiencia + apuesta) y lo inserta con la
// service-role key. Así la tabla no depende de un número que envía el navegador.
// El insert directo desde el cliente queda revocado por RLS.
import { computeDailyScore } from "../lib/daily-core.mjs";

const SUPA_URL = (process.env.SUPABASE_URL || "https://jhwrflwqsltdhlhkpuqp.supabase.co").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable__0-2Mk2QMUx62eCw-Hneug_yhtJDvbi";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// Log de diagnóstico (visible en `vercel logs`): un renglón por petición con el
// veredicto. Sin datos personales: solo prefijo de uid, semilla y códigos.
const LOG = (...a) => { try { console.log('[submit-daily]', ...a); } catch (e) {} };
const bad = (res, code, msg) => { LOG('reject', code, msg); return res.status(code).json({ error: msg }); };
const utcDate = (d) => new Date(d).toISOString().slice(0, 10);
const numFromDate = (iso) => Math.floor((Date.parse(iso + "T00:00:00Z") - Date.UTC(2025, 0, 4)) / 86400000);

export default async function handler(req, res) {
  if (req.method !== "POST") return bad(res, 405, "method");
  if (!SERVICE) return bad(res, 503, "server not configured");

  // 1 · identidad: el token del usuario prueba quién es (uid real de Supabase).
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return bad(res, 401, "no token");
  let uid = null;
  try {
    const u = await fetch(SUPA_URL + "/auth/v1/user", { headers: { apikey: ANON, Authorization: "Bearer " + token } });
    // 401 SOLO si el token es realmente inválido; un fallo de Supabase (5xx/red)
    // es 503 para que el cliente lo trate como transitorio y REINTENTE en vez de
    // descartar la partida (antes todo acababa en 401 y se perdía en silencio).
    if (u.status === 401 || u.status === 403) return bad(res, 401, "bad token");
    if (!u.ok) return bad(res, 503, "auth upstream");
    uid = (await u.json()).id;
  } catch (e) { return bad(res, 503, "auth unreachable"); }
  if (!uid) return bad(res, 401, "no uid");

  // 2 · payload
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { return bad(res, 400, "bad json"); } }
  const { seed, day, pins, layers, bets, name } = body || {};
  if (typeof seed !== "string" || !/^daily:\d{4}-\d{2}-\d{2}$/.test(seed)) return bad(res, 400, "bad seed");
  const iso = seed.slice(6);
  // 3 · anti-replay: la semilla debe ser de hoy o ayer (UTC).
  const today = utcDate(Date.now()), yest = utcDate(Date.now() - 86400000);
  if (iso !== today && iso !== yest) return bad(res, 400, "stale seed");
  // 4 · bucket del ranking: SIEMPRE derivado de la semilla (día UTC). Antes se
  // usaba el 'day' que enviaba el cliente (calculado con su fecha LOCAL) y la
  // fila podía caer en el bucket de otro día — el jugador quedaba "invisible"
  // en la tabla del puzzle que realmente jugó. El campo 'day' del payload se
  // acepta por compatibilidad pero ya no se usa.
  const dnum = numFromDate(iso);
  if (!Array.isArray(pins) || pins.length !== 5) return bad(res, 400, "bad pins");
  if (!Array.isArray(layers) || layers.length !== 5) return bad(res, 400, "bad layers");

  // 5 · RECÁLCULO autoritativo (misma función pura que verificamos vs cliente)
  const { score, eff, pure, rows } = computeDailyScore(seed, pins, layers, bets);

  // 6 · insertar con service-role (RLS no aplica). PK (user_id,day) → 1 por día.
  try {
    const ins = await fetch(SUPA_URL + "/rest/v1/daily_scores", {
      method: "POST",
      headers: { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: uid, day: dnum, score, eff, pure, name: (name || "Analyst").slice(0, 24), rows }),
    });
    if (ins.status === 409) { LOG('dup', uid.slice(0, 8), seed, 'score', score); return res.status(200).json({ dup: true, score, day: dnum }); }
    if (!ins.ok) {
      let detail = ''; try { detail = (await ins.text()).slice(0, 300); } catch (e) {}
      LOG('INSERT FAIL', ins.status, 'uid', uid.slice(0, 8), 'seed', seed, 'detail', detail);
      return bad(res, 502, "insert " + ins.status);
    }
    LOG('ok', uid.slice(0, 8), seed, 'day', dnum, 'score', score);
    return res.status(200).json({ ok: true, score, eff, day: dnum });
  } catch (e) { LOG('INSERT THROW', String(e).slice(0, 200)); return bad(res, 502, "insert failed"); }
}
