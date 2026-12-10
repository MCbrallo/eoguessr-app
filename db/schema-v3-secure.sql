-- ============================================================================
-- schema-v3-secure.sql · puntuación autoritativa en servidor
-- ----------------------------------------------------------------------------
-- Antes: el cliente insertaba su propia puntuación en daily_scores (falsificable
-- con devtools: POST score=20000). Ahora el marcador lo RECALCULA la función
-- serverless /api/submit-daily desde los PINES + la semilla del día, y la inserta
-- con la SERVICE ROLE key (que salta RLS). Este script REVOCA el insert directo
-- del cliente, de modo que la única vía de entrada a la tabla es la función.
--
-- EJECUTAR UNA VEZ en el SQL editor de Supabase, DESPUÉS de:
--   1) añadir SUPABASE_SERVICE_ROLE_KEY en las env vars de Vercel, y
--   2) desplegar la función /api/submit-daily.
-- (Si se ejecuta antes, los envíos de puntuación dejan de funcionar hasta que
--  la función esté configurada.)
-- ============================================================================

-- 1 · Quitar la política que permitía al cliente insertar su propia fila.
--     (La lectura pública se mantiene: la tabla se sigue leyendo para el ranking.)
drop policy if exists "daily insert own" on public.daily_scores;

-- 2 · Sin políticas de INSERT/UPDATE/DELETE, ningún rol anon/authenticated puede
--     escribir. La SERVICE ROLE (que usa la función) salta RLS y sí inserta.
--     RLS sigue activo para lecturas:
alter table public.daily_scores enable row level security;

-- 3 · (defensa en profundidad) revocar INSERT explícito a los roles del cliente.
revoke insert on public.daily_scores from anon, authenticated;

-- 4 · El tope de cordura del score se mantiene (la función ya lo garantiza, pero
--     dejamos la constraint como red de seguridad).
-- alter table public.daily_scores drop constraint if exists daily_scores_score_check;
-- alter table public.daily_scores add constraint daily_scores_score_check check (score between 0 and 20000);

-- Verificación rápida (opcional): estas dos deben devolver 0 filas de política
-- de escritura para anon/authenticated:
--   select * from pg_policies where tablename = 'daily_scores';
