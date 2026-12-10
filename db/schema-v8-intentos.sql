-- ============================================================================
-- v8 · Intentos anclados (bloque 2 del torneo, 20 de agosto de 2026)
--
-- El bloque 1 cerro la fuga: el navegador ya no conoce el objetivo. Pero
-- recargar seguia dando una tirada nueva, y el dia lo decidia el reloj del
-- jugador. Esta tabla ancla el intento en el servidor:
--
--   · los objetivos se guardan aqui, no viajan a ninguna parte
--   · el dia y la hora de apertura y cierre los pone el servidor
--   · una fila por evento, jugador y dia, asi que no hay segunda tirada
--   · cada ronda se cierra UNA vez, con su chincheta y su veredicto
--
-- Nadie puede leerla ni escribirla desde el navegador: solo entra por las
-- funciones del servidor con la clave de servicio. Es a proposito, porque la
-- tabla contiene las respuestas.
--
-- Se ejecuta en el editor SQL de Supabase. Es idempotente.
-- ============================================================================

create table if not exists public.intentos (
  id          uuid primary key default gen_random_uuid(),
  evento      text        not null default 'libre',
  jugador     text        not null,
  dia         date        not null,
  abierto_en  timestamptz not null default now(),
  cierra_en   timestamptz not null,
  cerrado_en  timestamptz,
  objetivos   jsonb       not null,
  rondas      jsonb       not null default '[]'::jsonb,
  total       integer     not null default 0,
  constraint intentos_uno_por_dia unique (evento, jugador, dia)
);

create index if not exists intentos_por_evento_dia on public.intentos (evento, dia);

-- Nada de acceso publico: la tabla guarda las coordenadas de las respuestas.
alter table public.intentos enable row level security;

do $$
declare p record;
begin
  for p in select policyname from pg_policies
            where schemaname = 'public' and tablename = 'intentos'
  loop
    execute format('drop policy %I on public.intentos', p.policyname);
  end loop;
end $$;

-- Sin ninguna politica, RLS lo niega todo salvo a la clave de servicio, que es
-- justo lo que queremos. No se crea ninguna a proposito.

revoke all on public.intentos from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Comprobacion: con la clave publicable esto debe devolver un error de permiso
-- y NUNCA una fila.
--
--   curl -s "https://<proyecto>.supabase.co/rest/v1/intentos?select=*&limit=1" \
--     -H "apikey: <clave publicable>"
-- ---------------------------------------------------------------------------
