// Borrado de cuenta (derecho de supresion, art. 17 RGPD). El usuario prueba
// quien es con su token; el servidor borra el usuario de auth con la clave de
// servicio y el resto cae en cascada: la fila de profiles y todas las de
// daily_scores referencian auth.users con "on delete cascade", asi que no queda
// ni el correo, ni el mote, ni las marcas en la clasificacion.
//
// No se puede hacer desde el cliente: la API de administracion de Supabase exige
// la clave de servicio, que nunca sale del servidor.

const SUPA_URL = (process.env.SUPABASE_URL || "https://jhwrflwqsltdhlhkpuqp.supabase.co").replace(/\/+$/, "");
const ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable__0-2Mk2QMUx62eCw-Hneug_yhtJDvbi";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const LOG = (...a) => { try { console.log("[delete-account]", ...a); } catch (e) {} };
const bad = (res, code, msg) => { LOG("reject", code, msg); return res.status(code).json({ error: msg }); };

export default async function handler(req, res) {
  if (req.method !== "POST") return bad(res, 405, "method");
  if (!SERVICE) return bad(res, 503, "server not configured");

  // 1 · identidad: solo puedes borrarte a ti mismo, y hace falta un token vivo.
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return bad(res, 401, "no token");
  let uid = null;
  try {
    const u = await fetch(SUPA_URL + "/auth/v1/user", { headers: { apikey: ANON, Authorization: "Bearer " + token } });
    if (u.status === 401 || u.status === 403) return bad(res, 401, "bad token");
    if (!u.ok) return bad(res, 503, "auth upstream");
    uid = (await u.json()).id;
  } catch (e) { return bad(res, 503, "auth unreachable"); }
  if (!uid) return bad(res, 401, "no uid");

  // 2 · borrado. Primero las filas propias por si alguna tabla futura no tuviera
  // cascada; luego el usuario, que es lo que se lleva el correo por delante.
  try {
    const cab = { apikey: SERVICE, Authorization: "Bearer " + SERVICE, "Content-Type": "application/json" };
    await fetch(SUPA_URL + "/rest/v1/daily_scores?user_id=eq." + uid, { method: "DELETE", headers: cab }).catch(() => {});
    await fetch(SUPA_URL + "/rest/v1/profiles?id=eq." + uid, { method: "DELETE", headers: cab }).catch(() => {});
    const del = await fetch(SUPA_URL + "/auth/v1/admin/users/" + uid, { method: "DELETE", headers: cab });
    if (!del.ok) {
      let detalle = ""; try { detalle = (await del.text()).slice(0, 200); } catch (e) {}
      LOG("FALLO", del.status, uid.slice(0, 8), detalle);
      return bad(res, 502, "delete " + del.status);
    }
    LOG("ok", uid.slice(0, 8));
    return res.status(200).json({ ok: true });
  } catch (e) {
    LOG("THROW", String(e).slice(0, 200));
    return bad(res, 502, "delete failed");
  }
}
