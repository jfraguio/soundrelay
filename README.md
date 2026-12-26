# SoundRelay

**Volca Keys → Zoom G2 Four → USB-C → móvil → altavoz integrado del móvil**

Aplicación web 100 % front-end que captura el audio que el Zoom G2 Four envía por USB-C
y lo reproduce en directo, con la menor latencia posible, por el altavoz interno del móvil
(o del ordenador). No hay backend, ni cuentas, ni analítica, ni grabación: el audio nunca
sale del dispositivo.

![Estado de la primera versión](docs/captura-movil.png)

> La captura es una reconstrucción local con audio simulado; todavía no se ha probado con
> un Zoom G2 Four ni con un móvil físico. Ver [Estado y limitaciones](#estado-y-limitaciones).

## Qué hace esta primera versión (v0.1.0)

- Detecta el Zoom G2 Four como entrada USB cuando el navegador expone su nombre y permite
  elegirlo entre las entradas disponibles.
- Pide captura **sin procesado de voz** (`echoCancellation`, `noiseSuppression` y
  `autoGainControl` desactivados), a 44,1 kHz y estéreo si el dispositivo lo permite.
- Usa Web Audio con `latencyHint: 'interactive'` y el grafo mínimo:
  `fuente → analizador → ganancia → salida`.
- Selecciona automáticamente el altavoz interno y lo usa **aunque el Zoom siga conectado
  por USB**, en las plataformas que lo permiten.
- Interfaz mínima en español: estado del Zoom, botón grande de iniciar/detener escucha,
  medidor de nivel, latencia estimada y avisos claros si algo no se puede hacer.
- **Protección contra capturar el micrófono por error**: si hay un Zoom disponible pero
  está seleccionada otra entrada, muestra un aviso prioritario con botón «Usar el Zoom»;
  mientras se escucha, la UI refleja siempre la entrada realmente activa, no la
  seleccionada. «Predeterminado» deja de preferirse en cuanto aparece un Zoom.
- **Una sola pestaña escuchando a la vez** (Web Locks): si otra pestaña de SoundRelay ya
  está capturando, la segunda lo indica y no mezcla dos entradas.
- Medidor con aviso visual de saturación (dBFS en rojo si el pico supera −0,5 dBFS).
- Panel de «Dispositivos» con selección manual de entrada, salida, volumen, motor de
  salida, guía para Android/iPhone/ordenador, nota «Si suena distinto al Volca»,
  diagnóstico técnico y botón para copiar el informe.
- Funciona en móvil y ordenador; se adapta a lo que expone cada navegador.

## Cómo decide la ruta de audio

La app comprueba en tiempo de ejecución las APIs reales y los dispositivos enumerados,
no solo el User-Agent. Resumen (detalle y fuentes en
[docs/INVESTIGACION.md](docs/INVESTIGACION.md)):

| Plataforma | Captura | Salida | ¿Altavoz interno garantizado por la app? |
| --- | --- | --- | --- |
| **Chrome / Edge escritorio** | Zoom por `getUserMedia` | Web Audio directo + `AudioContext.setSinkId()` | **Sí** |
| **Safari macOS 18.4+** | Zoom por `getUserMedia` | Web Audio → `<audio>` + `HTMLMediaElement.setSinkId()` | **Sí** |
| **Firefox escritorio 116+** | Zoom por `getUserMedia` | Web Audio → `<audio>` + `setSinkId()`; pide elegir altavoz con `selectAudioOutput()` | **Sí** |
| **Safari iOS/iPadOS 26+** | Zoom por `getUserMedia` | Web Audio → `<audio>` + `setSinkId()` | **Sí, en teoría**; falta prueba real |
| **Safari iOS/iPadOS < 26** | Zoom por `getUserMedia` | Web Audio directo a la salida del sistema | **No**; la app bloquea y lo explica |
| **Chrome Android** | Entrada predeterminada (normalmente el Zoom) | Web Audio directo a la salida multimedia del sistema | **No desde la web**; hay que elegir «Este teléfono» en Android |

Motivos clave:

- **Chrome Android** no permite elegir salida por stream ni enumera salidas concretas;
  solo existe «Default». La app no puede forzar el altavoz interno. El usuario debe
  cambiar la salida multimedia del sistema a «Este teléfono»/«Altavoz del teléfono»
  (panel de volumen o notificación multimedia → icono de salida). La app muestra una guía
  con esos pasos y nunca afirma haber cambiado la salida por sí misma.
- **Safari iOS** no tiene `AudioContext.setSinkId()`. La Speaker Selection API llegó a
  iOS/iPadOS en la versión 26 (en macOS estaba desde Safari 18.4) y funciona sobre
  elementos `<audio>`. Por eso la app tiene un segundo motor que termina en un
  `MediaStreamAudioDestinationNode` conectado a un `<audio>` oculto, y dirige ese
  elemento al altavoz. `AudioContext.destination` no se conecta en esa ruta.
- En **iOS anterior a 26** no hay forma web de elegir el altavoz mientras el Zoom está
  conectado, así que la app marca el error, desactiva el botón y ofrece «Usar salida del
  sistema igualmente» solo si el usuario lo pide expresamente.
- La señal de entrada es la del Zoom **después de sus efectos**; el Volca no se captura
  directamente. Ojo: el USB del G2 Four solo lleva la cadena del jack **INPUT** (efectos →
  amp/cab → looper/rhythm → Master EQ → USB); la entrada **AUX IN** va directa a
  OUTPUT/PHONES y no sale por USB. SoundRelay no aplica EQ ni efectos: a volumen 100 %
  entrega la señal que recibe, sin más.

## Inicio rápido en local

Requisitos: Node.js 20 o superior (probado con Node 26) y Chrome/Edge/Safari/Firefox
modernos. No hay dependencias en tiempo de ejecución.

```bash
npm install        # solo instala las herramientas de prueba (Playwright y axe-core)
npm start          # http://localhost:4173
```

`npm start` sirve la carpeta `site/` con un servidor estático sin dependencias
(`server.mjs`). Opciones: `node server.mjs --port 8080` o `--host` (red local; ojo: HTTP
en red local **no** es contexto seguro para `getUserMedia`).

### Por qué el móvil necesita HTTPS (o localhost)

`getUserMedia` y `setSinkId` solo funcionan en **contexto seguro**: `https://` o
`localhost`. Abrir `http://192.168.x.x:4173` en el móvil **no** funcionará: el navegador
bloqueará el micrófono.

Opciones para probar en el móvil **antes de publicar nada**:

1. **Túnel HTTPS al servidor local (recomendado, sin desplegar)**
   ```bash
   # en una terminal
   npm start

   # en otra terminal (elige una herramienta)
   cloudflared tunnel --url http://localhost:4173
   # o
   npx localtunnel --port 4173
   # o
   ngrok http 4173
   ```
   Abre en el móvil la URL `https://…` que te dé el túnel. La página se sirve desde tu
   ordenador, pero **el audio se captura y reproduce dentro del móvil**: no viaja por
   internet. `cloudflared` no necesita cuenta para un túnel rápido.
2. **Android con depuración USB (`adb`)**: conecta el móvil por USB, ejecuta
   `adb reverse tcp:4173 tcp:4173` y abre `http://localhost:4173` en Chrome Android.
   `localhost` sí es contexto seguro. También sirve el reenvío de puertos de
   `chrome://inspect`.
3. **Publicar en GitHub Pages** (el flujo ya está preparado, pero no se ha ejecutado; ver
   [Despliegue](#despliegue-en-github-pages)).

## Prueba decisiva en el móvil

Objetivo: tocar el Volca y oír por el altavoz del móvil la señal procesada por el Zoom,
con una latencia que permita seguir tocando.

### Preparación

- Volca Keys → entrada del Zoom G2 Four. En el Zoom, salida a línea/auriculares apagada o
  sin nada conectado que pueda realimentar.
- Zoom → USB-C → móvil. Usa un **cable USB-C de datos**; el G2 Four se alimenta por USB.
  Si el móvil no lo alimenta bien, usa un adaptador/hub USB-C con alimentación.
- En iPhone con Lightning: adaptador de cámara USB de Apple.
- Desconecta Bluetooth y cierra apps de música/llamadas que puedan usar el audio.
- Sube el volumen multimedia del móvil (no el de llamadas) y desactívalo si está en modo
  silencio.

### Android (Chrome)

1. Conecta el Zoom. Comprueba que Android lo reconoce (por ejemplo, que el volumen
   multimedia muestra el dispositivo USB o que una app de grabación ve entrada USB).
2. **Antes de escuchar**, abre el selector de salida multimedia de Android (panel de
   volumen o notificación multimedia → icono de salida; según la marca: «Salida
   multimedia», «Media output» o «Dispositivos de audio») y elige **«Este teléfono»** o
   **«Altavoz del teléfono»**. No elijas el Zoom.
3. Abre SoundRelay en Chrome (URL HTTPS del túnel o `localhost`).
4. Pulsa **Iniciar escucha**. La primera vez pedirá permiso de micrófono; si el primer
   toque solo concede permiso, pulsa otra vez.
5. Abre **Dispositivos** y comprueba:
   - Entrada: la predeterminada (Chrome Android no suele mostrar el nombre USB del Zoom).
   - Salida: «Salida del sistema (no seleccionable)». Es lo esperado.
   - Guía: «Android: escuchar por el altavoz del móvil».
6. Toca el Volca. El medidor debe moverse. Si suena por el Zoom o por otro sitio, vuelve
   al paso 2: la app no puede cambiar esa salida por ti.
7. Si no aparece «Este teléfono» en el selector de Android, tu móvil/versión no permite
   separar entrada y salida desde el navegador: necesitarás una app nativa o un altavoz
   Bluetooth (con más latencia).

### iPhone / iPad (Safari, iOS/iPadOS 26 o superior)

1. Actualiza a iOS/iPadOS 26 o superior. En versiones anteriores la app mostrará
   «Este Safari no puede usar el altavoz interno» y bloqueará el inicio.
2. Conecta el Zoom por USB-C (o adaptador de cámara USB si es Lightning). Comprueba que
   el Zoom enciende y que iOS permite la entrada USB.
3. Abre SoundRelay en **Safari** (la URL HTTPS del túnel o `localhost`).
4. Pulsa **Iniciar escucha** y permite el micrófono. Si es la primera vez, puede que el
   primer toque solo conceda permiso; pulsa otra vez.
5. Abre **Dispositivos**:
   - Entrada: «Zoom G2 Four…».
   - Salida: el altavoz del iPhone/iPad (no el Zoom).
   - Motor de salida: «Elemento `<audio>`» (Automática).
6. Toca el Volca: el medidor debe moverse y el sonido debe salir por el altavoz del
   iPhone/iPad, no por el Zoom ni por el altavoz de llamadas.
7. Si el sonido sale por el Zoom o por otro sitio, copia el informe de diagnóstico y
   pruébalo con `?route=direct` para comparar. Es la información que hace falta para
   saber si iOS 26/27 enruta bien el `<audio>` al altavoz con el Zoom conectado.

### Ordenador (Chrome o Edge)

1. Conecta el Zoom y abre `http://localhost:4173`.
2. Pulsa **Iniciar escucha** y permite el micrófono. La primera vez puede que el primer
   toque solo conceda permiso; pulsa otra vez.
3. En **Dispositivos** comprueba que la entrada es el Zoom y la salida es el altavoz
   interno («Altavoces del MacBook Pro» o similar).
4. Toca el Volca. En Chrome/Edge la ruta es Web Audio directo con `setSinkId`; el chip
   de latencia muestra la estimación del navegador (`baseLatency + outputLatency`).

### Qué mirar para dar la prueba por superada

- [ ] El medidor se mueve al tocar el Volca (confirma que entra la señal procesada).
- [ ] El sonido sale por el altavoz interno del móvil, no por el Zoom ni por auriculares.
- [ ] La latencia permite tocar a tempo sin sensación de retardo.
- [ ] Al pulsar **Detener escucha**, el medidor se para y desaparece el icono de micrófono
      del navegador.

Si la prueba falla, envía el informe de **Dispositivos → Diagnóstico técnico → Copiar
informe**. Incluye navegador, plataforma, APIs disponibles, ruta elegida, dispositivos
enumerados, `sinkId`, latencia publicada y error. No incluye audio.

## Diagnóstico y problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
| --- | --- | --- |
| «Conexión no segura» | Estás abriendo la app por `http://` en una IP local | Usa la URL HTTPS del túnel, `localhost` o GitHub Pages |
| «No se detecta ninguna entrada de audio» | Zoom no conectado, cable solo de carga, móvil bloqueado o sin energía suficiente | Cable USB-C de datos, desbloquea, reconnecta, pulsa «Volver a detectar» |
| «Zoom no detectado» en ordenador | El navegador ve el micrófono interno pero no el Zoom | Revisa cable/puerto; elige la entrada correcta en «Dispositivos» |
| «Zoom no identificado» en Android | Chrome Android no expone el nombre USB; usa la entrada predeterminada | Toca el Volca y mira el medidor; si se mueve, es el Zoom |
| En Android suena por el Zoom | La salida multimedia de Android sigue en el Zoom | Panel de volumen/notificación multimedia → salida → «Este teléfono» |
| **Suena muy distinto al Volca** | El G2 Four aplica efectos + amp/cab + Master EQ a la cadena del INPUT; el Volca es un sintetizador de línea y el INPUT es mono de instrumento, así que puede saturar o sonar muy coloreado. Si está en AUX IN, ni siquiera sale por USB | En «Dispositivos → Si suena distinto al Volca»: conecta el Volca al **INPUT** de 6,35 mm, baja su volumen para no saturar, elige un patch limpio o desactiva amp/cab, y comprueba que el medidor no llega a 0 dBFS en rojo |
| **Se oyen dos señales o entra audio por USB y por el micro** | Una sola pestaña de SoundRelay solo captura una entrada. Lo habitual es que quede otra pestaña/app con el micrófono abierto, que el permiso haya quedado en el micrófono o que la entrada seleccionada no sea el Zoom | Cierra todas las pestañas de SoundRelay y cualquier app que use el micro; abre `http://localhost:4173` una sola vez, recarga y comprueba que en «Entrada de audio» aparece `ZOOM G2/G2X FOUR`. Si hay un aviso «Usar el Zoom», púlsalo. El bloqueo entre pestañas ya impide que la segunda empiece a escuchar |
| En iPhone suena por el Zoom | iOS < 26, o iOS 26 no está aplicando el cambio de salida al `<audio>` | Actualiza; si ya estás en 26+, envía el informe y prueba «Motor de salida → Elemento `<audio>`» y `?route=direct` para comparar |
| En iPhone no aparece un altavoz concreto en «Salida» | Safari no lo está exponiendo tras el permiso | Pulsa «Volver a detectar»; si sigue sin aparecer, prueba «Elemento `<audio>`» y envía el informe |
| «Permiso de micrófono denegado» | Permiso bloqueado para el sitio | Candado/«aA» → Permisos → Micrófono → Permitir; «Volver a detectar» |
| «No se pudo usar el altavoz seleccionado» | `setSinkId` rechazado (por ejemplo, falta gesto o la salida desapareció) | Pulsa «Reintentar»; si persiste, elige otra salida en «Dispositivos» |
| Latencia alta o sensación de eco | Bluetooth, app en segundo plano, ruta `<audio>` en iPhone, búfer del sistema | Desactiva Bluetooth, cierra apps, prueba Chrome/Edge en ordenador; en iPhone compara `?route=direct` |
| El botón se queda en «Iniciando…» mucho tiempo | El navegador está esperando permiso o el dispositivo no responde | Responde al diálogo de permiso; si no aparece, recarga y revisa ajustes del sitio |

Parámetros de URL útiles para pruebas: `?route=auto` (por defecto), `?route=direct`
(Web Audio directo), `?route=element` (fuerza el elemento `<audio>`) y `?route=system`
(no selecciona altavoz). El parámetro solo cambia la ruta al cargar; si luego cambias el
motor en la UI, se guarda la preferencia.

Para depuración remota, `window.soundrelayDiagnostics()` devuelve el mismo estado que el
informe en formato objeto.

## Estado y limitaciones

Esta es la **primera versión local**, no publicada. Se ha validado con:

- **21 pruebas unitarias** (`npm test`): detección de etiquetas Zoom/altavoz, selección de
  dispositivos, planificación de rutas por plataforma, mensajes de error y restricciones
  de captura.
- **13 pruebas E2E** (`npm run test:e2e`) en Chrome 159 de escritorio, con Chrome real y
  salidas de audio reales de este Mac:
  - captura simulada con una señal de 440 Hz generada por Web Audio (el dispositivo falso
    de captura de Chrome se queda colgado en este entorno),
  - `AudioContext.setSinkId()` y `HTMLMediaElement.setSinkId()` reales contra el altavoz
    integrado,
  - ambas rutas (directa y `<audio>`), medidor, fallo de `setSinkId` en las dos rutas,
    desconexión de entrada, permiso denegado y recuperación,
  - aviso y cambio al Zoom cuando está seleccionado el micrófono, bloqueo de una segunda
    pestaña mediante Web Locks,
  - estados simulados de Android, iOS 26 e iOS 18,
  - auditoría automática con axe-core: sin violaciones WCAG 2.1 A/AA en inicio, escucha y
    ajustes.

Además se comprobó con Chrome real y el **ZOOM G2/G2X FOUR conectado a este Mac** que
`enumerateDevices()` lo lista como `ZOOM G2/G2X FOUR (1686:072f)`, que la app lo elige
frente al micrófono interno y que la pista capturada tiene `channelCount: 2`,
`sampleRate: 44100`, `echoCancellation/noiseSuppression/autoGainControl: false` y el mismo
`deviceId` del Zoom.

**No se ha podido probar con hardware real** (no hay Zoom G2 Four ni móvil conectados en
este entorno). En particular, quedan por confirmar:

1. Que Chrome/Safari del móvil lista y captura el Zoom G2 Four como entrada USB.
2. Que en Android el selector de salida multimedia permite elegir «Este teléfono» con el
   Zoom conectado y que la app suena por ahí.
3. Que en iPhone con iOS 26+ la ruta `<audio>` + `setSinkId` cambia físicamente la salida
   al altavoz interno con el Zoom conectado (ver bug 337594 de WebKit).
4. La latencia real de oído: la cifra de la UI es solo la estimación del navegador.

Si alguna de esas cosas falla, el siguiente paso técnico no es más JavaScript: sería una
app nativa o un envoltorio con plugin nativo (Capacitor) que pueda usar
`AudioTrack.setPreferredDevice`/`AudioManager` en Android y `AVAudioSession` en iOS. El
front-end actual sirve como referencia y como banco de pruebas.

## Privacidad

- Sin backend, sin cookies, sin analítica, sin peticiones a terceros.
- La Política de Seguridad de Contenido (`connect-src 'none'`) impide peticiones de red
  desde la página.
- El audio se procesa en memoria y nunca se graba ni se envía.
- Solo se guardan en `localStorage` las preferencias de entrada/salida/motor/volumen.
- `getUserMedia` se pide sin vídeo y con el procesado de voz desactivado.

## Estructura del proyecto

```text
site/                         # único directorio que se publica
  index.html
  assets/favicon.svg
  src/
    app.js                    # estado, UI, permisos, orquestación
    audio-engine.js           # Web Audio, ruta directa y ruta <audio>, setSinkId
    devices.js                # lógica pura: etiquetas, selección, plataforma, plan de ruta
    messages.js               # errores en español y textos de limitaciones/guías
    styles.css
server.mjs                    # servidor estático local sin dependencias
tests/
  unit/                       # node --test
  e2e/                        # Playwright; audio-mocks.js simula la captura
docs/INVESTIGACION.md         # evidencia, fuentes y riesgos
.github/workflows/pages.yml   # publicación en Pages (preparada, no ejecutada)
```

## Pruebas

```bash
npm test             # unitarias (Node, sin navegador)
npm run test:e2e     # Playwright con Chrome del sistema
npm run test:all     # ambas
```

Las E2E usan `channel: 'chrome'` (Chrome instalado) y necesitan una salida de audio real
en el equipo para probar `setSinkId`. Se puede cambiar el canal con `PW_CHANNEL`.
`tests/e2e/audio-mocks.js` explica por qué la captura se simula con Web Audio.

## Despliegue en GitHub Pages

**No se ha subido nada ni ejecutado el despliegue.** Cuando la prueba local con el móvil
sea satisfactoria:

1. Crea un repositorio en GitHub (por ejemplo `soundrelay`) y sube `main`.
2. En el repositorio: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. El flujo `.github/workflows/pages.yml` se ejecuta al empujar a `main` o a mano desde
   **Actions**. Instala dependencias, ejecuta `npm test`, sube solo `site/` y despliega.
4. La URL quedará como `https://<usuario>.github.io/soundrelay/`. Todos los recursos usan
   rutas relativas (`./src/…`, `./assets/…`), así que funciona en una subruta de proyecto.

No hace falta build ni servidor: GitHub Pages sirve directamente los archivos estáticos.

## Referencias

La evidencia completa está en [docs/INVESTIGACION.md](docs/INVESTIGACION.md). En resumen:
manual y página del Zoom G2 Four; blog y estado de Chrome para `AudioContext.setSinkId()`;
issue 41276355 y código de audio Android de Chromium; notas de Safari 18.4 y Safari 26;
bugs 216641, 330888, 337594 y 211192 de WebKit; documentación de MDN sobre
`setSinkId`, `selectAudioOutput` y Audio Session API.
