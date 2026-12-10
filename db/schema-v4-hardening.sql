-- ============================================================================
-- schema-v4-hardening.sql · Endurecimiento post-auditoría (M-1 y M-2)
-- ----------------------------------------------------------------------------
-- Ejecutar UNA VEZ en el SQL editor de Supabase, después de schema-v2 y v3.
-- No requiere cambios en el cliente. No toca datos existentes.
-- ============================================================================

-- ── M-1 · Griefing de ELO ────────────────────────────────────────────────
-- Problema: report_duel_win(p_loser) sube tu ELO y baja el del rival, y el
-- único freno era un guard de 10 min por PAR (winner,loser). Un usuario podía
-- enumerar uuids desde public_profiles y bajar el ELO de terceros en bucle.
-- Mitigación (sin romper el juego real): tope diario de reportes por ganador.
-- Un jugador honesto no gana decenas de duelos contra rivales distintos al día;
-- 40 es holgado para el juego real y corta el abuso masivo en seco.
create or replace function public.report_duel_win(p_loser uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  w_elo int; l_elo int; exp numeric; d int; recent int;
begin
  if auth.uid() is null then raise exception 'auth required'; end if;
  if p_loser = auth.uid() then raise exception 'self report'; end if;
  -- guard de duplicado por par (10 min) — igual que antes
  if exists (select 1 from duel_claims
             where winner = auth.uid() and loser = p_loser
               and at > now() - interval '10 minutes') then
    return json_build_object('dup', true);
  end if;
  -- NUEVO: tope diario de reportes por ganador (anti-griefing masivo)
  select count(*) into recent from duel_claims
    where winner = auth.uid() and at > now() - interval '24 hours';
  if recent >= 40 then
    return json_build_object('rate_limited', true);
  end if;
  select elo into w_elo from profiles where id = auth.uid();
  select elo into l_elo from profiles where id = p_loser;
  if w_elo is null or l_elo is null then return json_build_object('missing', true); end if;
  exp := 1 / (1 + power(10, (l_elo - w_elo) / 400.0));
  d := greatest(1, round(24 * (1 - exp)));
  update profiles set elo = elo + d, updated_at = now() where id = auth.uid();
  update profiles set elo = greatest(100, elo - d), updated_at = now() where id = p_loser;
  insert into duel_claims (winner, loser) values (auth.uid(), p_loser);
  return json_build_object('delta', d, 'elo', w_elo + d);
end;
$$;

-- ── M-2 · Verificación (NO es un cambio, es una comprobación) ─────────────
-- Confirma que schema-v3-secure.sql está aplicado: esta consulta NO debe
-- devolver ninguna política de INSERT para anon/authenticated en daily_scores.
-- Si devuelve filas de tipo INSERT, ejecuta db/schema-v3-secure.sql.
--   select policyname, cmd, roles from pg_policies
--   where tablename = 'daily_scores' and cmd = 'INSERT';

-- Nota: el arreglo COMPLETO de M-1 sería mover el reporte de ELO a una función
-- serverless con service-role que valide que el duelo existió de verdad (igual
-- que se hizo con /api/submit-daily). Este parche es la mitigación de bajo
-- riesgo mientras tanto; el ELO es una escalera cosmética, sin dinero de por medio.
