-- ============================================================================
-- schema-v5-rename.sql · El mote se actualiza en el ranking al cambiarlo
-- ----------------------------------------------------------------------------
-- Ejecutar UNA VEZ en el SQL editor de Supabase, después de v2/v3.
-- Permite que un usuario con sesión cambie SOLO el campo `name` de SUS PROPIAS
-- filas ya publicadas en daily_scores (la liga muestra el nombre nuevo también en
-- marcadores antiguos). No puede tocar la puntuación ni filas de otros.
--
-- Sin esto, cambiar el nombre igualmente actualiza el display_name del perfil y
-- los ENVÍOS FUTUROS salen con el nombre nuevo; esto además reescribe los pasados.
-- ============================================================================

-- 1 · Permiso de UPDATE limitado a la columna `name` (no a score/eff/…).
grant update (name) on public.daily_scores to authenticated;

-- 2 · Política: cada quien solo puede renombrar sus propias filas.
drop policy if exists "daily rename own" on public.daily_scores;
create policy "daily rename own" on public.daily_scores
  for update to authenticated
  using  (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Verificación (opcional): debe aparecer una política UPDATE para 'authenticated'.
--   select policyname, cmd, roles from pg_policies
--   where tablename = 'daily_scores' and cmd = 'UPDATE';
