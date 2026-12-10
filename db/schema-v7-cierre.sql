-- ============================================================================
-- v7 · Cierre previo al torneo (19 de agosto de 2026)
--
-- Dos cosas, las dos salidas de la auditoria total:
--
--   1 · El tope de 24 caracteres en los motes, que venia de v6 y nunca se
--       ejecuto. El cliente ya corta a 18 al escribir y limpia al pintar, pero
--       la base de datos tiene que ser la ultima palabra.
--
--   2 · La tabla de puntuaciones era de lectura publica, que era lo correcto
--       cuando habia clasificacion. Ya no la hay: con la clave del navegador
--       cualquiera podia leer las 9 filas con mote, puntuacion y la distancia
--       de cada ronda. Se cierra hasta que el torneo la vuelva a necesitar,
--       dejando que cada quien siga viendo LO SUYO.
--
-- Es idempotente: se puede ejecutar dos veces sin romper nada.
-- Se ejecuta en el editor SQL de Supabase, proyecto de EOGuessr.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1 · topes de longitud (contenido de v6, por si nunca se ejecuto)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'daily_scores_name_len') then
    alter table public.daily_scores
      add constraint daily_scores_name_len check (char_length(name) <= 24);
  end if;
end $$;

-- El mote guardado en el perfil vive dentro del json de progreso, asi que el
-- tope va sobre la clave concreta y solo cuando existe.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_name_len') then
    alter table public.profiles
      add constraint profiles_name_len check (
        data->>'playerName' is null or char_length(data->>'playerName') <= 24
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2 · se cierra la lectura publica de la clasificacion
-- ---------------------------------------------------------------------------
alter table public.daily_scores enable row level security;

-- fuera la politica de lectura para todo el mundo, se llame como se llame
do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
     where schemaname = 'public' and tablename = 'daily_scores' and cmd = 'SELECT'
  loop
    execute format('drop policy %I on public.daily_scores', p.policyname);
  end loop;
end $$;

-- cada quien ve sus propias filas y nada mas
create policy daily_scores_propias
  on public.daily_scores for select
  to authenticated
  using (auth.uid() = user_id);

-- El envio autoritativo entra con la clave de servicio, que se salta RLS, asi
-- que /api/submit-daily sigue funcionando igual.

-- ---------------------------------------------------------------------------
-- Comprobacion (deberia devolver cero filas con la clave publicable):
--
--   curl -s "https://<proyecto>.supabase.co/rest/v1/daily_scores?select=*&limit=5" \
--     -H "apikey: <clave publicable>"
--
-- Y el tope de mote deberia rechazar esto:
--
--   insert into public.daily_scores (user_id, day, score, name)
--   values ('00000000-0000-0000-0000-000000000000', 1, 1, repeat('x', 40));
-- ---------------------------------------------------------------------------
