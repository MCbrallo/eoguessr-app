# Base de datos (Supabase)

Las migraciones son ficheros sueltos que se ejecutan a mano en el editor SQL de
Supabase. No hay herramienta de migraciones, asi que este fichero es el registro
de que hay aplicado y como comprobarlo.

## Orden

| Fichero | Que hace | Estado |
|---|---|---|
| `schema.sql` | Tabla `profiles` con RLS y el disparador que crea la fila al registrarse | aplicado |
| `schema-v2.sql` | Tablas `daily_scores` (una fila por usuario y dia) y `duel_claims`, tope de puntuacion 0 a 20000 | aplicado |
| `schema-v3-secure.sql` | Quita el INSERT directo del cliente en `daily_scores`: solo entra por `/api/submit-daily` con la clave de servicio | aplicado |
| `schema-v4-hardening.sql` | Tope de 40 reportes de duelo al dia por ganador (anti destrozo de ELO) | aplicado |
| `schema-v5-rename.sql` | Permite a cada usuario cambiar el `name` de SUS filas ya publicadas | aplicado |
| `schema-v6-launch.sql` | Tope de 24 caracteres en el mote y en el nombre visible | sustituido por v7 |
| `schema-v7-cierre.sql` | Topes de longitud (incluye lo de v6) y cierre de la lectura publica de `daily_scores` mientras no haya torneo | aplicado |
| `schema-v8-intentos.sql` | Intento anclado: una fila por evento, jugador y dia, con los objetivos y el veredicto de cada ronda | aplicado |
| `schema-v9-torneo.sql` | Eventos e inscripciones: la identidad del torneo | aplicado |
| `schema-v10-motes.sql` | Motes unicos sin distinguir mayusculas (con v9, Ana y ana podian convivir) | **pendiente de ejecutar** |

## Comprobaciones rapidas

Que el cliente no puede escribir en la clasificacion (debe responder 401 con el
codigo 42501, permiso denegado):

```bash
curl -s -X POST "https://<proyecto>.supabase.co/rest/v1/daily_scores" \
  -H "apikey: <clave publicable>" -H "Content-Type: application/json" \
  -d '{"user_id":"no-es-uuid","day":1,"score":1}'
```

Que la lectura publica sigue viva (clasificacion y liga semanal):

```bash
curl -s -X POST "https://<proyecto>.supabase.co/rest/v1/rpc/get_leaderboard" \
  -H "apikey: <clave publicable>" -H "Content-Type: application/json" -d '{}'
```

## Lo que sigue abierto a proposito

- **El ELO es de confianza en el cliente.** `report_duel_win` la llama el propio
  navegador; el freno es el tope diario de v4. El arreglo completo seria validar
  el duelo en una funcion con clave de servicio, como se hizo con el envio del
  diario. Es una escalera cosmetica, sin dinero de por medio, y a dia de hoy
  nadie ha reportado ni un duelo (todos los perfiles siguen a 1000).
- **Las filas anteriores al 14 de julio de 2026 usan el dia local**, no el dia
  UTC. Quedan desplazadas como mucho un dia y no se migraron a proposito.
- **La numeracion publica** de los retos es el numero interno menos 552: el
  lanzamiento del 11 de julio de 2026 es el numero 1. La base guarda siempre la
  numeracion interna.
