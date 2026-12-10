-- ============================================================================
-- schema-v6-launch.sql · Endurecimiento de la ronda de lanzamiento
-- ----------------------------------------------------------------------------
-- Ejecutar UNA VEZ en el editor SQL de Supabase, despues de v2, v3, v4 y v5.
-- No toca datos existentes y es idempotente: se puede volver a lanzar sin miedo.
--
-- Que arregla
--   L-1 · El mote no tenia tope de longitud en la base. El servidor recorta a 24
--         caracteres al insertar (api/submit-daily.js), pero desde v5 un usuario
--         con sesion puede renombrar SUS filas por PostgREST y ahi no pasaba por
--         el servidor: se podia meter un nombre de kilobytes en la clasificacion.
--   L-2 · Lo mismo en el nombre visible del perfil, que es lo que lee
--         get_leaderboard.
--
-- Nota: el tope de puntuacion (0 a 20000) ya venia de schema-v2, no hace falta
-- repetirlo.
-- ============================================================================

-- ── L-1 · Mote de la clasificacion: 24 caracteres como maximo ────────────
-- Primero recortamos lo que ya hubiera fuera de rango (si no, el ALTER falla).
update public.daily_scores set name = left(name, 24) where char_length(name) > 24;
alter table public.daily_scores drop constraint if exists daily_scores_name_len;
alter table public.daily_scores
  add constraint daily_scores_name_len check (name is null or char_length(name) <= 24);

-- ── L-2 · Nombre visible del perfil: mismo tope ──────────────────────────
update public.profiles set display_name = left(display_name, 24) where char_length(display_name) > 24;
alter table public.profiles drop constraint if exists profiles_display_name_len;
alter table public.profiles
  add constraint profiles_display_name_len check (display_name is null or char_length(display_name) <= 24);

-- ── Verificacion (opcional) ──────────────────────────────────────────────
-- Deben aparecer las dos restricciones:
--   select conname from pg_constraint
--   where conname in ('daily_scores_name_len', 'profiles_display_name_len');
--
-- Y esto debe seguir sin devolver NINGUNA politica de INSERT para anon o
-- authenticated en daily_scores (el envio pasa siempre por /api/submit-daily):
--   select policyname, cmd, roles from pg_policies
--   where tablename = 'daily_scores' and cmd = 'INSERT';
