# Cómo se sortean los objetivos

19 de agosto de 2026. Esta página explica la regla completa y, sobre todo, por
qué es esa y no otra. Todo lo que hay aquí está medido, no supuesto.

## La regla

> Se sortean puntos **uniformes por área sobre la esfera**, se descarta lo que no
> cae en tierra y se descarta el hielo permanente.

Y ya está. No hay ponderación por región, ni preferencia por sitios bonitos, ni
criterio de nadie metido por detrás.

Tres detalles de implementación que importan:

- **Uniforme por área** significa muestrear el **seno de la latitud**, no la
  latitud. Si sorteas la latitud directamente acumulas puntos cerca de los polos,
  porque un grado de latitud cubre mucha menos superficie allí.
- **Tierra** se decide contra la geometría de países que ya viaja con el juego
  (`data/grids/countries.json`, de Natural Earth), con el mismo test de punto en
  polígono en cliente y servidor.
- **Hielo permanente** son la Antártida y Groenlandia, más las latitudes por
  encima de 72°N y por debajo de 60°S.

Entre las rondas de una misma partida se exige una separación mínima de 2.500 km,
que se afloja sola si el sorteo se atasca. Cinco rondas seguidas en el mismo
desierto son una sola ronda repetida cinco veces.

## Por qué se descarta el hielo y nada más

La primera versión de esto llevaba además un **filtro de legibilidad**: una
puntuación hecha con luz nocturna, relieve y cercanía a la costa, para descartar
sitios donde no hay nada que deducir.

Se validó contra 100 puntos medidos de verdad con una sonda a Copernicus
(`lib/sorteo.mjs`, 32 por 32 píxeles sobre 25 km, con NDVI, NDWI, DEM y clases
SCL). **El filtro no servía:**

- dejaba pasar el **100%** de la tierra emergida, así que no filtraba nada;
- y su puntuación **no predecía** la estructura medida: los puntos que puntuaba
  con un 4 tenían estructura real el 59% de las veces, y los que puntuaba con un
  1, el 90%. Al revés de lo que debería.

Además, de 122 sondas reales contra Copernicus, **solo 2 puntos se descartaron
por falta de estructura**. A 25 km de marco, casi todo el planeta tiene algo que
leer: un uadi, una cresta, un patrón de campos, una carretera.

El hielo es otra cosa, y ahí los datos sí mandan quitar: la Antártida es el 8,7%
de la tierra emergida y Groenlandia el 1,6%, y la sonda mide **93% de píxeles de
nieve** sobre Groenlandia. Un cuadro blanco uniforme no es un acertijo.

## Qué cambió respecto a las cajas

Hasta hoy el sorteo salía de 53 rectángulos dibujados a mano con pesos también a
mano. Medido con **20 partidas reales, 100 rondas**, antes y después:

| | tierra real | 53 cajas | sorteo uniforme |
|---|---|---|---|
| África | 22,0% | 16,0% | 19,0% |
| Asia | 23,0% | 34,0% | 22,0% |
| Rusia | 12,8% | 7,0% | 15,0% |
| América del Norte | 18,2% | 10,0% | 20,0% |
| América del Sur | 13,4% | 13,0% | 11,0% |
| Europa | 4,4% | **13,0%** | 5,0% |
| Oceanía | 6,1% | 5,0% | 8,0% |
| cayó en agua | 0% | **2,0%** | **0%** |

Y la medida que de verdad delata a un sorteo, la **distancia mediana de cada
objetivo a su vecino más cercano**: en un sorteo verdaderamente uniforme son 643
km. Las cajas daban **369 km**, casi la mitad, porque los objetivos se agrupaban
en los mismos vecindarios una y otra vez. El sorteo nuevo da **608 km**, y el par
más junto de 100 objetivos pasó de 26 km a 231 km.

## Paridad, que es lo que puede romperlo todo

El servidor **recalcula** los mismos objetivos para puntuar el reto diario
(`lib/daily-core.mjs`, usado por `api/submit-daily.js`). Si el cliente y el
servidor sortean distinto, todas las puntuaciones del diario salen mal **sin
ningún error visible**. Ya pasó una vez, en julio.

Por eso:

- La geometría del servidor se genera del **mismo fichero** que descarga el
  cliente, con `scripts/build-tierra.mjs`, y lleva el sha1 del origen dentro.
- `scripts/verify-daily-core.mjs` **extrae los métodos reales del cliente** del
  HTML, los ejecuta contra el servidor sobre 60 semillas y comprueba además que
  las dos geometrías tienen el mismo hash. 102 comprobaciones.
- El cliente **espera** a tener la geometría antes de empezar una partida
  (`_countriesReady`). Sin ella caería al respaldo de cajas, que sirve para
  practicar pero no coincide con el servidor.

Si tocas el sorteo, hasta el orden en que se consumen las tiradas del generador
pseudoaleatorio, espéjalo en los dos lados y corre el verificador.

## El otro sorteo, el que sí valida contra Copernicus

`lib/sorteo.mjs` es una segunda pieza, todavía sin conectar al juego: sortea
igual pero **valida cada punto contra los datos de Copernicus** con la sonda
descrita arriba, y descarta por cinco razones medidas (sin dato utilizable,
tapado de nubes, cubierto de nieve, es agua, sin estructura). Es más riguroso
pero necesita red y no es reproducible, así que no vale para el reto diario. Es
la base del modo torneo, donde cada jugador recibirá objetivos distintos y el
servidor podrá permitirse validarlos uno a uno.

Bancos de prueba: `scripts/prueba-sorteo.mjs` (con Copernicus) y
`scripts/prueba-sorteo-offline.mjs` (sin conexión).
