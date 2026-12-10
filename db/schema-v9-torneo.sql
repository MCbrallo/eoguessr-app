-- ============================================================================
-- v9 · Torneo: evento e inscripciones (bloque 3, 20 de agosto de 2026)
--
-- Los bloques 1 y 2 pusieron el objetivo y el intento en el servidor. Faltaba lo
-- que los ata a una persona: hasta ahora el identificador de jugador lo ponia el
-- navegador, asi que cambiarlo abria otro intento. Aqui esta la identidad.
--
--   eventos       · un torneo: su codigo de cartel, sus fechas y su estado
--   inscripciones · una persona en un evento: correo, mote y el identificador
--                   que usaran sus intentos
--
-- Ninguna de las dos se puede leer ni escribir desde el navegador: todo entra
-- por las funciones del servidor con la clave de servicio. La de inscripciones
-- guarda correos, asi que con mas razon.
--
-- Se ejecuta en el editor SQL de Supabase. Es idempotente.
-- ============================================================================

create table if not exists public.eventos (
  slug        text        primary key,
  nombre      text        not null,
  codigo      text        not null,
  inicio      date,
  fin         date,
  estado      text        not null default 'inscripcion',
  minutos     integer     not null default 40,
  rondas      integer     not null default 5,
  premio      text,
  contacto    text        not null default 'michaelcebralclase@gmail.com',
  creado_en   timestamptz not null default now(),
  constraint eventos_estado_valido check (estado in ('borrador', 'inscripcion', 'abierto', 'cerrado'))
);

create unique index if not exists eventos_por_codigo on public.eventos (upper(codigo));

create table if not exists public.inscripciones (
  id          uuid        primary key default gen_random_uuid(),
  evento      text        not null references public.eventos(slug) on delete cascade,
  correo      text        not null,
  mote        text        not null,
  creada_en   timestamptz not null default now(),
  avisada_en  timestamptz,
  constraint inscripciones_mote_largo check (char_length(mote) between 3 and 18),
  constraint inscripciones_un_correo unique (evento, correo),
  constraint inscripciones_un_mote unique (evento, mote)
);

create index if not exists inscripciones_por_evento on public.inscripciones (evento);

-- Nada de acceso publico: aqui hay correos y la puerta del torneo.
alter table public.eventos enable row level security;
alter table public.inscripciones enable row level security;

do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
            where schemaname = 'public' and tablename in ('eventos', 'inscripciones')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

revoke all on public.eventos from anon, authenticated;
revoke all on public.inscripciones from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Un evento de PRUEBA para poder trabajar mientras no haya fechas ni premio.
-- Cuando decidas los datos de verdad, basta con un update: no hace falta tocar
-- codigo para cambiar el nombre, el codigo del cartel, las fechas ni el estado.
--
--   update public.eventos
--      set nombre = 'Torneo de ejemplo', codigo = 'EJEMPLO',
--          inicio = '2026-09-01', fin = '2026-09-07',
--          estado = 'inscripcion', premio = 'Una camiseta'
--    where slug = 'prueba';
--
-- Estados: borrador (no se ve), inscripcion (se puede entrar y esperar),
--          abierto (se juega), cerrado (solo se mira el tablero).
-- ---------------------------------------------------------------------------
insert into public.eventos (slug, nombre, codigo, inicio, fin, estado, premio)
values ('prueba', 'Torneo de prueba', 'PRUEBA', current_date, current_date + 6, 'inscripcion', null)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- Comprobacion: con la clave publicable las dos deben dar error de permiso.
--
--   curl -s "https://<proyecto>.supabase.co/rest/v1/inscripciones?select=*" \
--     -H "apikey: <clave publicable>"
-- ---------------------------------------------------------------------------
