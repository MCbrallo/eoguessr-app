# El torneo, de principio a fin

20 de agosto de 2026. Cómo está montado, qué hace falta para abrir uno y qué
sigue sin estar. Escrito para que se pueda operar sin volver a leer el código.

## La idea, en una frase

Cada participante recibe **sus propios objetivos**, generados y guardados en el
servidor, y el navegador nunca los conoce hasta que cierra cada ronda. Así no hay
nada que contarse entre participantes y no hay nada que leer en la pestaña de
red.

## Las cuatro piezas

### 1 · La ronda sellada

La coordenada viaja **cifrada** en un vale (AES 256 GCM, con caducidad). El
navegador lo guarda y lo presenta para pedir la base, las capas y la lectura del
cuaderno, pero no puede abrirlo ni fabricarlo.

La base tampoco es un mapa centrado en el objetivo, que se leía en la consola en
dos segundos: el mapa cree que está en un punto fijo del Atlántico y pide teselas
con **coordenadas locales** que el servidor traduce. Los píxeles son los mismos;
lo único que queda mal es la escala interna del mapa, que no se enseña. El marco
está vallado a tres teselas de lado para que nadie pasee por el planeta.

### 2 · El intento anclado

Una fila por evento, participante y día, con los objetivos, la hora de apertura,
la de cierre y el veredicto de cada ronda.

* Recargar **no** da otra tirada: devuelve el mismo intento con lo que quedaba.
* Una ronda se cierra **una vez**: reenviarla, incluso con la respuesta exacta,
  devuelve el veredicto que ya había.
* El día lo pone el reloj del servidor, no el del jugador.
* Las monedas y la eficiencia también se anclan, porque si no, recargar las
  devolvía a 1.000 y las capas salían gratis.

### 3 · La identidad

Al apuntarse se emite un **pase**, sellado con la clave del servidor y guardado
en el navegador. Los intentos cuelgan de la inscripción, no de un identificador
que se invente el cliente. Un pase manipulado se rechaza.

### 4 · Los remates

* **Precalentado.** Con objetivos propios, cada escena es un render nuevo de unos
  quince segundos. El cliente va cocinando la ronda siguiente mientras se juega
  la actual, y hay una tarea diaria que cocina las primeras escenas de todo el
  mundo antes de que la gente llegue.
* **Cuota por vale.** Además del freno por IP, cada ronda tiene su tope: 40
  imágenes de capa y 400 teselas. Un tope por IP solo no vale, porque en una
  oficina mucha gente comparte salida.
* **Aviso de arranque.** Con proveedor de correo lo manda solo; sin él devuelve
  la lista con el texto y el enlace personal de cada quien, para enviarlos a
  mano, y no marca a nadie como avisado.

## Abrir un torneo

Todo se hace con SQL, sin tocar código.

```sql
-- 1 · crear el evento (o modificar el de prueba)
insert into public.eventos (slug, nombre, codigo, inicio, fin, estado, rondas, premio)
values ('esa-2026', 'Torneo ESA', 'ORBITA26', '2026-09-07', '2026-09-13', 'inscripcion', 5, 'por decidir');

-- 2 · el día que empiece
update public.eventos set estado = 'abierto' where slug = 'esa-2026';

-- 3 · cuando termine
update public.eventos set estado = 'cerrado' where slug = 'esa-2026';
```

Estados: `borrador` no se ve, `inscripcion` deja entrar y esperar, `abierto` deja
jugar, `cerrado` deja mirar el tablero.

El cartel lleva un código QR a `https://eoguessr.app/?torneo=ORBITA26`.

## Operarlo

Todo lo de administración pide la llave `EO_LLAVE_ADMIN`, que está en las
variables de entorno de Vercel.

```bash
# calentar las escenas del día antes de abrir (por tandas de 8 participantes)
curl "https://eoguessr.app/api/sellado?a=calienta&llave=LLAVE&cuantos=8"
# si la respuesta trae "siguiente": 8, se vuelve a llamar con &desde=8

# ver a quién habría que avisar, con su texto y su enlace personal
curl "https://eoguessr.app/api/torneo?a=avisar&evento=esa-2026&llave=LLAVE&prueba=1"

# mandarlos de verdad (necesita RESEND_API_KEY en el entorno)
curl "https://eoguessr.app/api/torneo?a=avisar&evento=esa-2026&llave=LLAVE"

# el tablero es público
curl "https://eoguessr.app/api/torneo?a=tablero&evento=esa-2026"
```

Hay una tarea diaria a las 05:00 UTC que llama sola al precalentado del evento
que esté abierto.

## Lo que NO hace

* **El versus no puntúa.** El rival pone la semilla de la partida y declara su
  propio total, así que no es prueba de nada. Para el torneo, la clasificación
  sale solo del reto diario.
* **El correo no verifica la identidad al apuntarse.** Quien escanea el cartel
  entra de una; el correo sirve para el aviso de arranque, y ese aviso lleva el
  enlace personal que recupera el pase en otro dispositivo. Con un premio de por
  medio conviene revisar a mano el podio antes de entregarlo.
* **El freno por vale es por instancia de Vercel**, no global. Corta el abuso
  barato; el límite de verdad son los vales, que caducan y son de una sola
  ronda de una sola persona.

## Lo que puede morder, revisado el 20 de agosto

### Cerrado

**La cuota de Copernicus.** La cuenta tiene 30.000 unidades de proceso al mes y
se agotaron. Ahora, cuando no quedan, las cuatro capas de señal las sirve la NASA
(MODIS y ASTER) y la interfaz dice de quién es cada imagen. El juego no se queda
a medias y la ficha no miente. Además queda una **reserva** de 500 unidades
(`EO_RESERVA_UNIDADES`) que el juego libre no toca, para que un torneo abierto no
se quede sin señales por sorpresa a media semana.

**La causa de que se agotara.** El juego adelantaba las cinco capas de señal de
cada ronda, comprase el jugador una o ninguna: cinco renders tirados por ronda.
Ahora sólo se adelanta el color real, que sale de EOX y no gasta unidades. De
unas 56 unidades por partida a unas 7.

**La caché del respaldo.** Una imagen de Copernicus se marca inmutable un año
porque no va a cambiar. Las del respaldo duran una hora: si se marcasen igual, al
volver la cuota se quedarían un año ocupando el sitio de la buena.

**El código del cartel se saltaba con un comodín.** La búsqueda usa ILIKE, que
trata el `%` como comodín, así que `?torneo=%` abría el evento y dejaba apuntarse
sin haber visto el cartel. Escapado y comprobado.

**Las capas no se correspondian entre si.** El recuadro en grados de EOX y de
GIBS agrandaba la foto 1/cos(latitud) frente al recuadro Mercator de Copernicus:
un 31% mas de suelo en Madrid, un 63% en Varsovia, el doble a 60 grados. El color
real y las luces ensenaban una superficie distinta de la de vegetacion, agua,
terreno y calor, y en el impostor las cuatro casillas no eran del mismo encuadre.
Arreglado con `caja4326` y comprobado contra el propio GIBS por sus dos
proyecciones.

**Los huecos negros del respaldo.** El NDVI de 16 dias dejaba hasta un 75% de la
escena en negro en Japon y el falso color 7-2-1 traia los cortes rectos de la
pasada del satelite. Cambiados por compuestos mensuales con la mascara de agua
debajo, que no dejan hueco. Donde de verdad falta el dato se sigue viendo negro.

**La tarea diaria no se ejecutaba.** El precalentado de las 05:00 UTC pedia
llave y Vercel solo manda `Authorization: Bearer` si existe `CRON_SECRET`, que no
existia; encima la comprobacion era `EO_LLAVE_ADMIN || CRON_SECRET`, asi que la
segunda no se miraba nunca. Devolvia 401 en silencio. Ahora valen las dos llaves
por separado y `CRON_SECRET` esta puesta en produccion. El aviso por correo sigue
pidiendo SOLO `EO_LLAVE_ADMIN`: precalentar y escribirle a todo el mundo son dos
poderes distintos.

**El atlas de la Academia se quedo negro** al agotarse la cuota, y su ficha
seguia firmando Sentinel-2. Arreglado: respaldo de la NASA tambien en
`/api/hero`, y la ficha, la vitrina y la linea del instrumento dicen quien ha
rendido cada imagen.

**El cuaderno de campo dependia de la cuota.** La vegetacion, el agua y el calor
eran valores numericos de Copernicus, asi que sin unidades el cuaderno se quedaba
en dos notas de cinco. Ahora hay una segunda via sin clave: GIBS publica la
paleta de cada producto y su WMS pinta con vecino mas proximo, sin mezclar
colores, asi que invertir el color devuelve el valor exacto. Copernicus sigue
siendo la primera opcion cuando hay unidades, porque Sentinel-2 mira a 10 m y
MODIS a 250; esto solo rellena lo que quede vacio. **El cuaderno ya no se puede
quedar corto por falta de cuota.**

**Nominatim.** El nombre del lugar sale de Nominatim, que admite una consulta por
segundo y bloquea por IP a quien se pasa. Con cincuenta personas cerrando ronda a
la vez salían cincuenta de golpe. Ahora van en fila, con algo más de un segundo
entre ellas.

### Abierto, y conviene saberlo

**El día es UTC.** Un intento por participante y día natural UTC. En España eso
significa que el día cambia a las 02:00 en verano: quien juegue a la 01:00 y otra
vez a las 03:00 estará jugando dos días distintos. Es coherente y no se puede
hacer trampa con ello, pero conviene decirlo en las normas.

**La ventana de 40 minutos.** Si a alguien se le muere el móvil a mitad de
intento, pierde el día. Se puede reabrir a mano:

```sql
update public.intentos
   set cierra_en = now() + interval '40 minutes', cerrado_en = null
 where evento = 'esa-2026' and jugador = '<id de la inscripcion>' and dia = current_date;
```

**Rotar `EO_SECRETO_VALES` invalida todo.** Los pases y los vales van sellados con
esa clave. Si se cambia, todo el mundo queda fuera, incluidos los enlaces ya
enviados por correo. No se toca durante un torneo.

**El freno de Nominatim es por instancia.** Vercel levanta varias, así que con
mucha gente a la vez todavía se pueden juntar unas cuantas consultas por segundo.
Si alguna falla, la revelación dice "Location on Earth" y el juego sigue.

**La tabla de intentos crece con el juego libre.** Una fila por jugador y día,
también fuera de torneo. No estorba, pero conviene vaciar lo viejo de vez en
cuando:

```sql
delete from public.intentos where evento = 'libre' and dia < current_date - 30;
```

**El mosaico de EOX es CC BY-NC-SA**, o sea no comercial. Vale para un torneo
gratuito con premio, no valdría con un patrocinador que lo convierta en
publicidad.

**El versus sigue sin puntuar**, por lo que ya está dicho arriba.

## Dónde está cada cosa

```
lib/vales.mjs          el vale cifrado
lib/sellado.mjs        sorteo por jugador y marco local de teselas
lib/intentos.mjs       el intento anclado, con sus dos respaldos
lib/torneo.mjs         evento, inscripción, pase y tablero
lib/ruta-sellado-*.mjs las cinco rutas de juego más el precalentado
lib/ruta-torneo-*.mjs  las tres del evento más el aviso
api/sellado.js         despachador (Vercel admite 12 funciones; van 8)
api/torneo.js          despachador
db/schema-v8-intentos.sql
db/schema-v9-torneo.sql
```
