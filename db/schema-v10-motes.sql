-- ============================================================================
-- v10 · Motes unicos sin distinguir mayusculas (20 de agosto de 2026)
--
-- La restriccion de v9 es exacta, asi que "Ana" y "ana" podian convivir en el
-- mismo torneo. En un tablero con premio de por medio eso es confusion segura:
-- dos filas que parecen la misma persona.
--
-- Se ejecuta en el editor SQL de Supabase. Si ya hay motes que chocan, el indice
-- fallara al crearse: la consulta de abajo los saca para arreglarlos a mano.
-- ============================================================================

-- Motes que chocarian (deberia devolver cero filas):
--
--   select evento, lower(mote), count(*)
--     from public.inscripciones
--    group by evento, lower(mote)
--   having count(*) > 1;

create unique index if not exists inscripciones_un_mote_ci
  on public.inscripciones (evento, lower(mote));

-- La restriccion exacta de v9 se queda: no estorba y cubre el caso trivial.
