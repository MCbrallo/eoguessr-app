# Auditoría de veracidad científica

19 de agosto de 2026. Afirmación por afirmación: lo que la app dice, lo que el
código hace de verdad, y el veredicto. Pensado para que cualquiera con criterio
lo pueda comprobar, no para que se fíe.

## Lo que estaba mal y ya está arreglado

### 1. La capa de calor no medía lo que decía medir

**Decía:** "Land surface temp · Copernicus Sentinel-3 SLSTR" y "Daytime surface
temperature".

**Hacía:** el evalscript pide la banda **S8** de SLSTR y la pinta en crudo con
una rampa de 255 a 320 K. S8 es radiancia térmica a 10,85 µm convertida a
**temperatura de brillo al tope de la atmósfera**. La temperatura de la
superficie es otra cosa: exige corrección atmosférica y de emisividad, y
Copernicus la publica como producto aparte (SL_2_LST).

**Veredicto:** era falso. Ahora dice "Thermal brightness · Copernicus Sentinel-3
SLSTR band S8" y el texto explica que es brillo térmico a 10,85 µm. La lectura
del cuaderno pasa de "≈ 28 °C superficie" a "≈ 28 °C de brillo térmico".

### 2. Media Tierra salía fuera de estación

**Hacía:** la ventana temporal era fija, del 15 de junio al 31 de agosto de 2023
para Sentinel-2 y julio de 2023 para Sentinel-3, **para todas las latitudes**.

**Por qué importa:** eso es plena estación de crecimiento en el hemisferio norte
y pleno invierno en el sur. Con el reparto de objetivos actual, alrededor de un
tercio de las rondas caen al sur del ecuador. En esas rondas el NDVI salía
sistemáticamente apagado y el térmico invertido respecto a lo que la propia app
enseña ("el suelo desnudo hornea, la vegetación se mantiene fresca").

**Veredicto:** era un sesgo real. **Corregido a medias en julio y del todo el
19 de agosto:** el arreglo de julio pasaba la latitud a `processBody` pero esa
funcion la tiraba al construir la entrada de Sentinel 2, asi que durante un mes
las capas de vegetacion, agua y color real siguieron pidiendose en la ventana
del norte para todo el planeta, mientras la etiqueta de la escena y el cuaderno
de campo si usaban la del sur. La ficha decia febrero y la foto era de agosto.
Lo sufria el 22,5% de las rondas, medido sobre 400 objetivos de 80 dias.
Ahora si: cada objetivo usa el verano de su
hemisferio: junio a agosto de 2023 en el norte, diciembre de 2022 a febrero de
2023 en el sur. Entre 12°S y 12°N no se cambia nada, porque en el trópico no
manda el ciclo solar sino el de lluvias y ahí el compuesto con menos nubes es
mejor criterio.

**Comprobación:** la pampa argentina (34,2°S 62,3°O) devuelve ahora NDVI 0,51 y
28 °C de brillo. Con la ventana vieja eran valores de invierno austral.

### 3. "Todo es imagen de satélite" no era cierto

**Decía:** "Every scene is real satellite imagery of Earth".

**Hacía:** las seis capas de señal sí son satélite (Copernicus y NASA), pero la
base de alta resolución, cuando la clave de Esri está activa, es Esri World
Imagery, que es un mosaico que **incluye fotografía aérea**.

**Veredicto:** era impreciso. Ahora la frase separa las dos cosas.

### 4. El térmico pintaba nubes y las llamaba suelo

**Hacía:** pedía una sola pasada de Sentinel-3 y pintaba la banda S8 en crudo,
sin ninguna máscara de nube. Como la cima de una nube está mucho más fría que el
suelo, media Europa nublada salía de color ártico: **París devolvía −21 °C de
brillo en pleno julio**, que no es París, es un estratocumulo.

**Veredicto:** era un error de bulto y salía en producción. Arreglado sin
necesidad de máscara: mosaico por órbita y se toma el **máximo de S8 entre las
pasadas del mes**. Una nube solo puede enfriar la medida, nunca calentarla, así
que el máximo temporal es la mejor aproximación al suelo despejado que da esta
colección.

**Comprobación:** París pasa de −21 °C a 29 °C, Madrid se queda en 40, el Sáhara
da 47. El Congo se queda en 16 °C, que es lo honesto: allí llueve casi a diario
y ni el máximo del mes encuentra un cielo limpio.

### 5. Más decimales que datos

**Hacía:** mostraba "NDVI 0.78", dos decimales, calculado como media de una
ventana de unos 1,2 km por píxel.

**Veredicto:** precisión no soportada por el dato. Ahora un decimal.

## Lo que ya estaba bien

| Afirmación | Lo que hace el código | Veredicto |
|---|---|---|
| NDVI · Sentinel-2 multiespectral | `(B08 − B04) / (B08 + B04)` sobre L2A | correcto, es la definición estándar; B04 rojo y B08 infrarrojo cercano |
| Índice de agua NDWI · Sentinel-2 | `(B03 − B08) / (B03 + B08)` | correcto, es el NDWI de McFeeters |
| Modelo de elevación · Copernicus DEM | colección `dem` con `demInstance: COPERNICUS_30` | correcto, es GLO-30 |
| El DEM no trae batimetría, el mar sale a cero | el evalscript deja transparente por debajo de 0,5 m | correcto y así se explica |
| Luces nocturnas · VIIRS Black Marble de la NASA | capa `VIIRS_Black_Marble` de GIBS | correcto |
| Máquina del tiempo · 2017 frente a 2024 | mosaicos anuales s2cloudless de EOX de esos dos años | correcto, y son siete años |
| Térmico diurno | órbita `DESCENDING` de Sentinel-3, que es el paso de día | correcto |
| Umbrales de NDVI (0,05 / 0,2 / 0,45) para suelo desnudo, disperso, verde y denso | clasificación cualitativa | aceptable, son cortes convencionales |
| "Las nubes hunden el verde y fingen suelo desnudo" | el compuesto usa `maxCloudCoverage 25` con `leastCC`, no enmascara nube residual | honesto: avisa de lo que puede pasar |
| Atribuciones de Copernicus, EOX, NASA GIBS y OpenStreetMap | visibles en el mapa y en el Acerca de | correctas |

## Lo que queda abierto, y por qué

- ~~**La escena es un compuesto, no una toma.**~~ HECHO el 19 de agosto. La app
  consulta el catálogo STAC del Data Space antes de la ronda y muestra la
  procedencia real: la etiqueta de la escena dice la fecha de la pasada más
  limpia (por ejemplo "Sentinel-2 L2A · 2023-07-23") y la ficha de la capa lo
  cuenta entero, "30 pasadas · la más limpia 2023-07-23 · 0% de nube en el
  gránulo", traducido. Se enuncia que la nubosidad es la del gránulo y no la del
  recorte de 25 km, porque es lo que da el catálogo.
- **La base de Esri no es Copernicus.** Para un evento con la ESA delante, la
  recomendación es correr todo con datos de Copernicus: cada píxel atribuible,
  sin dudas de licencia y, de paso, más difícil de reconocer por búsqueda inversa
  de imagen.
- **El trópico mantiene la ventana de junio a agosto.** Es una decisión
  documentada, no un olvido: ahí manda el régimen de lluvias, que varía por
  región, y el criterio de menos nubes funciona mejor que el de estación.

## Cómo comprobarlo

Los evalscripts están en [lib/eo-core.mjs](../lib/eo-core.mjs), sin ofuscar. La
elección de ventana temporal es `ventanaS2` y `ventanaS3` en ese mismo fichero.
Los textos de las capas están en el getter `L` de `app/index.html`.
