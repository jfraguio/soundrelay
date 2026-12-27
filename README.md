# SoundRelay

**Volca Keys → Zoom G2 Four → USB-C → móvil u ordenador → altavoz integrado**

Aplicación web 100 % front-end que captura el audio que el Zoom G2 Four envía por USB-C
y lo reproduce en directo por el altavoz interno. Sin backend, sin cuentas, sin analítica
y sin grabación: el audio nunca sale del dispositivo.

**Web:** https://fraguio.com/soundrelay/ · **Código:** https://github.com/jfraguio/soundrelay

<p align="center">
  <img src="docs/captura-movil.png" alt="SoundRelay en móvil, estilo Volca Keys" width="330" />
</p>

![SoundRelay en escritorio](docs/captura-escritorio.png)

## La interfaz (v0.2.2)

Un único panel inspirado en el **Korg Volca Keys**: chapa champán, mando coral, teclas
doradas, LEDs rojos y tipografía de sintetizador. Sin ventanas modales, sin asistentes y
sin instrucciones largas.

- **Entrada** y **Salida** siempre visibles en la propia portada, como selectores oscuros
  tipo display.
- **Volumen** de escucha de 0 a 400 % (hasta +12 dB de ganancia digital) para subir
  señales bajas sin tocar la ecualización; se puede ajustar en caliente mientras suena.
- Un único botón-mando **PLAY / STOP** para iniciar o detener la escucha.
- Estado del Zoom en grande (`Sin detectar`, `Detectado`, `Escuchando`, `No detectado`…)
  con una línea de detalle.
- Tira de **16 LEDs rojos** para el nivel, con lectura en dBFS, aviso de saturación y
  latencia estimada.
- Avisos compactos integrados en el panel cuando hace falta una acción («Usar el Zoom»,
  «Probar igualmente», «Volver a detectar», «Reintentar»…).
- Sin controles avanzados en pantalla: solo Entrada, Salida, Volumen y PLAY/STOP.
- **Instalable como PWA** en Android, iPhone/iPad y escritorio (manifest, iconos
  192/512/maskable y service worker con caché de respaldo).

Protecciones pensadas para el caso Volca + Zoom:

- **Nunca captura el micrófono por error si hay Zoom**: «Predeterminado» deja de preferirse
  en cuanto aparece un Zoom; si se elige a mano otra entrada, avisa con «Usar el Zoom».
- **Una sola pestaña escuchando a la vez** (Web Locks) para no mezclar dos capturas.
- **Nunca elige el Zoom como salida automáticamente**; el altavoz interno se selecciona
  con `setSinkId` cuando el navegador lo permite.
- Si el navegador no puede usar el altavoz interno, lo dice y no reproduce a escondidas
  por el dispositivo equivocado.

## Cómo decide la ruta de audio

La app comprueba en tiempo de ejecución las APIs reales y los dispositivos enumerados.
Detalle y fuentes en [docs/INVESTIGACION.md](docs/INVESTIGACION.md).

| Plataforma | Captura | Salida | ¿Altavoz interno garantizado por la app? |
| --- | --- | --- | --- |
| **Chrome / Edge escritorio** | Zoom por `getUserMedia` | Web Audio directo + `AudioContext.setSinkId()` | **Sí** |
| **Safari macOS 18.4+** | Zoom por `getUserMedia` | Web Audio → `<audio>` + `HTMLMediaElement.setSinkId()` | **Sí** |
| **Firefox escritorio 116+** | Zoom por `getUserMedia` | Web Audio → `<audio>` + `setSinkId()`; pide altavoz con `selectAudioOutput()` | **Sí** |
| **Safari iOS/iPadOS 26+** | Zoom por `getUserMedia` | Web Audio → `<audio>` + `setSinkId()` | **Sí, en teoría**; falta prueba real en móvil |
| **Safari iOS/iPadOS < 26** | Zoom por `getUserMedia` | Web Audio directo a la salida del sistema | **No**; la app bloquea y lo explica |
| **Chrome Android** | Entrada predeterminada (normalmente el Zoom) | Web Audio directo a la salida multimedia del sistema | **No desde la web**; elige «Este teléfono» en Android |

Notas clave:

- **Chrome Android** no permite elegir salida por stream ni enumera salidas concretas.
  El usuario debe cambiar la salida multimedia del sistema a «Este teléfono»/«Altavoz del
  teléfono» (panel de volumen o notificación multimedia → icono de salida). La app lo
  indica en el aviso «Android decide la salida».
- **Safari iOS** no tiene `AudioContext.setSinkId()`. La app usa la ruta `<audio>` con
  `MediaStreamAudioDestinationNode` y `HTMLMediaElement.setSinkId()` (Speaker Selection
  API, disponible en iOS/iPadOS 26+ y en macOS desde Safari 18.4).
- En **iOS anterior a 26** no hay forma web de elegir el altavoz con el Zoom conectado: la
  app bloquea el inicio y ofrece «Probar igualmente» solo si el usuario lo pide.
- La opción **«Salida del sistema»** del selector de salida permite no forzar altavoz y
  seguir la ruta predeterminada del sistema.

### Qué lleva realmente el USB del G2 Four

Del diagrama de señal del manual (página 6):

- La cadena del jack **INPUT** es: `INPUT → efectos del patch → Amp/Speaker cabinet →
  Looper → Rhythm → Master EQ → toma USB → Master volume → OUTPUT/PHONES`.
- El **AUX IN** entra después de la toma USB y va directo a OUTPUT/PHONES: **no se envía
  por USB**. Para que el Volca salga por USB debe entrar por el jack **INPUT** de 6,35 mm.
- El INPUT es **mono** y de nivel de instrumento (−20 dBu, 470 kΩ). El Volca es un
  sintetizador de línea estéreo: puede saturar la entrada y, sobre todo, pasa por los
  modelos de amplificador/altavoz de guitarra y el Master EQ del patch. Eso explica que
  suene muy distinto al Volca directo.
- **El USB va antes del mando Master del Zoom**: girar el volumen físico del G2 Four sube
  OUTPUT/PHONES, pero no necesariamente el nivel que llega por USB. Por eso el USB puede
  sonar bajo aunque el Zoom se oiga fuerte por sus salidas físicas.
- SoundRelay no aplica EQ ni efectos: `fuente → ganancia (1,0 por defecto, hasta 4,0)
  → analizador → salida`, a 44,1 kHz. El control **Volumen** permite subir hasta +12 dB
  señales bajas; si el medidor se pone en rojo (pico > −0,5 dBFS), la señal ya satura.

Para conservar el timbre del Volca: conéctalo al INPUT, baja su volumen, elige un patch
limpio o desactiva amp/cab, y vigila que el medidor no llegue a 0 dBFS.

## Inicio rápido en local

Requisitos: Node.js 20+ (probado con Node 26) y Chrome/Edge/Safari/Firefox modernos. No
hay dependencias en tiempo de ejecución.

```bash
npm install        # solo herramientas de prueba (Playwright y axe-core)
npm start          # http://localhost:4173
```

`npm start` sirve `site/` con un servidor estático sin dependencias (`server.mjs`).
Opciones: `node server.mjs --port 8080` o `--host`.

### Probar en el móvil antes de publicar

`getUserMedia` y `setSinkId` solo funcionan en **contexto seguro** (`https://` o
`localhost`). `http://192.168.x.x:4173` no sirve: el navegador bloqueará el micrófono.

1. **Túnel HTTPS al servidor local** (sin desplegar):
   ```bash
   npm start
   # en otra terminal:
   cloudflared tunnel --url http://localhost:4173
   # o: npx localtunnel --port 4173   /   ngrok http 4173
   ```
   Abre en el móvil la URL `https://…`. La página se sirve desde tu ordenador, pero el
   audio se captura y reproduce dentro del móvil.
2. **Android con `adb`**: `adb reverse tcp:4173 tcp:4173` y abre
   `http://localhost:4173` en Chrome Android.

## Instalar como app (PWA)

SoundRelay es una web instalable, **no un APK**. Desde v0.2.2 incluye
`manifest.webmanifest`, iconos de 192/512 px (y maskable) y `sw.js`, que es lo que exige
Chrome Android para ofrecer la instalación:

- **Android (Chrome)**: menú **⋮ → Instalar aplicación** (o «Añadir a pantalla de inicio»).
  También puede aparecer el aviso de instalación al abrirla. Se abre a pantalla completa
  con su propio icono.
- **iPhone / iPad (Safari)**: **Compartir → Añadir a pantalla de inicio**.
- **Escritorio (Chrome/Edge)**: icono de instalar en la barra de direcciones.

El service worker sirve primero la red y guarda la interfaz como respaldo sin conexión.
El audio siempre se captura y reproduce en directo en el dispositivo; no se guarda.

## Prueba en el móvil

- Volca → INPUT del Zoom. Salida física del Zoom sin nada que realimente.
- Zoom → USB-C → móvil con cable de datos. El G2 Four se alimenta por USB; si el móvil no
  basta, usa un hub/adaptador USB-C con alimentación. En iPhone Lightning, adaptador de
  cámara USB de Apple.
- Sin Bluetooth y sin otras apps usando el micrófono.

### Android (Chrome)

1. Conecta el Zoom y comprueba que Android lo reconoce.
2. Abre el selector de salida multimedia de Android (panel de volumen o notificación
   multimedia → icono de salida; según la marca: «Salida multimedia», «Media output» o
   «Dispositivos de audio») y elige **«Este teléfono»** o **«Altavoz del teléfono»**. No
   elijas el Zoom.
3. Abre SoundRelay, pulsa **PLAY** y permite el micrófono. La primera vez puede hacer
   falta un segundo toque.
4. En **Entrada** debe estar la entrada predeterminada; Chrome Android suele ocultar el
   nombre USB. En **Salida** verás «Salida del sistema». El aviso «Android decide la
   salida» recuerda el paso 2.
5. Toca el Volca: los LEDs deben moverse y el sonido debe salir por el altavoz del móvil.

### iPhone / iPad (Safari 26+, iOS/iPadOS 26+)

1. Conecta el Zoom por USB-C (o adaptador de cámara con Lightning).
2. Abre SoundRelay en Safari, pulsa **PLAY** y permite el micrófono. Si es la primera vez,
   pulsa otra vez.
3. En **Entrada** debe aparecer el Zoom. En **Salida**, «Automático · altavoz interno».
4. Toca el Volca: los LEDs deben moverse y el sonido debe salir por el altavoz del
   iPhone/iPad. Si sale por el Zoom, prueba `?route=direct` para comparar.

### Ordenador (Chrome o Edge)

1. Abre `http://localhost:4173`, pulsa **PLAY** y permite el micrófono.
2. Comprueba que **Entrada** es el Zoom y **Salida** es «Automático · altavoz interno».
3. Toca el Volca. La ruta es Web Audio directo con `setSinkId`; la tira de LEDs muestra el
   nivel y la latencia estimada.

### Checklist de la prueba decisiva

- [ ] Los LEDs se mueven al tocar el Volca (entra la señal procesada).
- [ ] El sonido sale por el altavoz interno, no por el Zoom ni por auriculares.
- [ ] La latencia permite tocar a tempo.
- [ ] Al pulsar **STOP**, los LEDs se apagan y desaparece el indicador de micrófono.

## Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
| --- | --- | --- |
| «Conexión no segura» | `http://` en una IP local | Usa la URL HTTPS del túnel, `localhost` o `https://fraguio.com/soundrelay/` |
| «Sin entrada de audio» | Zoom no conectado, cable solo de carga, móvil bloqueado | Cable USB-C de datos, desbloquea, reconecta, pulsa **PLAY** |
| «No detectado» en ordenador | El navegador ve el micrófono interno pero no el Zoom | Revisa cable/puerto; elige el Zoom en **Entrada** |
| «No identificado» en Android | Chrome Android no expone el nombre USB | Usa la entrada predeterminada y comprueba que los LEDs se mueven |
| «El Zoom está disponible» + «Usar el Zoom» | Está seleccionado el micrófono u otra entrada | Pulsa «Usar el Zoom» |
| En Android suena por el Zoom | La salida multimedia de Android sigue en el Zoom | Panel de volumen/notificación → salida → «Este teléfono» |
| En iPhone suena por el Zoom | iOS < 26, o iOS 26 no aplica el cambio al `<audio>` | Actualiza; si ya estás en 26+, prueba «Salida del sistema» o `?route=direct` para comparar |
| «Micrófono bloqueado» | Permiso denegado | Icono del candado/«aA» → Micrófono → Permitir; «Volver a detectar» |
| «No se pudo usar esa salida» | `setSinkId` rechazado | «Reintentar» o elige otra salida |
| **Suena muy distinto al Volca** | El G2 Four aplica efectos + amp/cab + Master EQ al INPUT; el INPUT es mono de instrumento y el Volca es línea; el AUX IN no sale por USB | Volca al **INPUT**, volumen bajo, patch limpio/sin amp/cab, medidor sin rojo |
| **Se oye muy bajo en el ordenador** | El USB del G2 Four se toma antes del mando Master, así que ese mando no sube el USB; el nivel del patch o del Volca puede ser bajo | Sube **Volumen** en SoundRelay (hasta 400 % / +12 dB) y el volumen del ordenador; si los LEDs llegan al rojo, baja el Volca o el patch |
| **Se oyen dos señales (USB y micro)** | Otra pestaña/app con el micrófono abierto, o entrada seleccionada incorrecta | Cierra otras pestañas y apps; el bloqueo entre pestañas ya impide una segunda escucha; pulsa «Usar el Zoom» si aparece |
| Latencia alta o eco | Bluetooth, app en segundo plano, ruta `<audio>` en iPhone | Sin Bluetooth; cierra apps; en iPhone compara `?route=direct` |

Parámetros de URL para pruebas: `?route=auto` (por defecto), `?route=direct`,
`?route=element` y `?route=system`.

Para soporte técnico, `window.soundrelayDiagnostics()` devuelve el estado completo
(plataforma, APIs, ruta, dispositivos, pista activa, `sinkId`, latencia y error) como
objeto en la consola del navegador. En móvil, abre `https://fraguio.com/soundrelay/?debug=1`
para ver ese mismo diagnóstico en pantalla y copiarlo con el botón «Copiar». El panel de
diagnóstico solo aparece con `?debug=1`; la interfaz normal no lo muestra.

## Estado y verificación

Versión **v0.2.2** (panel único sin modales, volumen hasta +12 dB, PWA instalable).

- **20 pruebas unitarias** (`npm test`): etiquetas Zoom/altavoz, selección de dispositivos,
  planificación de rutas por plataforma, mensajes de error y restricciones de captura.
- **15 pruebas E2E** (`npm run test:e2e`) en Chrome 159 de escritorio, con salidas de audio
  reales de este Mac:
  - captura simulada con una señal de 440 Hz por Web Audio (el dispositivo falso de
    captura de Chrome se cuelga en este entorno),
  - `AudioContext.setSinkId()` y `HTMLMediaElement.setSinkId()` reales contra el altavoz
    integrado, en ambas rutas,
  - estados de Android, iOS 26 e iOS 18, fallo de `setSinkId`, permiso denegado y
    recuperación, desconexión de entrada,
  - aviso y cambio al Zoom cuando está seleccionado el micrófono, bloqueo de una segunda
    pestaña, salida del sistema manual, volumen en caliente con ganancia real,
  - auditoría axe-core: sin violaciones WCAG 2.1 A/AA en reposo, escucha y aviso,
  - PWA: manifest, iconos 192/512/maskable y service worker activo.
- Con el **ZOOM G2/G2X FOUR conectado a este Mac** se comprobó en Chrome real que
  `enumerateDevices()` lo lista como `ZOOM G2/G2X FOUR (1686:072f)`, que la app lo elige
  frente al micrófono interno y que la pista capturada tiene 2 canales, 44,1 kHz,
  `echoCancellation/noiseSuppression/autoGainControl: false` y el `deviceId` del Zoom.

**Pendiente de prueba física en móvil**: captura USB real en el teléfono, cambio de salida
en Android con el Zoom conectado, y enrutado real de iOS 26+ con el altavoz interno. La
latencia mostrada en la tira de LEDs es la estimación del navegador (búfer + salida), no
una medición acústica.

## Privacidad

- Sin backend, cookies, analítica ni peticiones a terceros. La CSP impide conexiones de
  red (`connect-src 'none'`).
- El audio se procesa en memoria y nunca se graba ni se envía.
- Solo se guardan en `localStorage` las preferencias de entrada, salida y volumen.
- El service worker solo almacena en caché los archivos de la interfaz para poder abrirla
  sin conexión; nunca almacena audio.

## Estructura

```text
site/                         # único directorio publicado
  index.html
  manifest.webmanifest        # PWA: nombre, iconos, standalone
  sw.js                       # service worker (red primero, caché de respaldo)
  assets/
    favicon.svg
    icon-180.png              # apple-touch-icon
    icon-192.png              # PWA
    icon-512.png              # PWA
    icon-maskable-512.png     # PWA maskable
  src/
    app.js                    # estado, panel único, permisos, orquestación
    audio-engine.js           # Web Audio, ruta directa y ruta <audio>, setSinkId
    devices.js                # lógica pura: etiquetas, selección, plataforma, ruta
    messages.js               # errores y avisos breves
    styles.css                # estética Volca Keys
server.mjs                    # servidor estático local sin dependencias
tests/unit/                   # node --test
tests/e2e/                    # Playwright; audio-mocks.js simula la captura
docs/INVESTIGACION.md         # evidencia, fuentes y riesgos
docs/captura-movil.png        # captura móvil (señal simulada)
docs/captura-escritorio.png   # captura escritorio (señal simulada)
.github/workflows/pages.yml   # publicación en GitHub Pages
```

## Pruebas

```bash
npm test             # unitarias (Node)
npm run test:e2e     # Playwright con Chrome del sistema
npm run test:all     # ambas
```

Las E2E usan `channel: 'chrome'` y necesitan una salida de audio real en el equipo para
probar `setSinkId`. Se puede cambiar el canal con `PW_CHANNEL`.

## Publicación

- Aplicación: [fraguio.com/soundrelay](https://fraguio.com/soundrelay/) —
  GitHub Pages desde `jfraguio/soundrelay`, workflow `.github/workflows/pages.yml`
  (pruebas unitarias + subida de `site/`).
- Entrada en la portada de [fraguio.com](https://fraguio.com/) dentro del repositorio
  `jfraguio/jfraguio.github.io`.

## Referencias

Evidencia completa en [docs/INVESTIGACION.md](docs/INVESTIGACION.md): manual y página del
Zoom G2 Four; blog y estado de Chrome para `AudioContext.setSinkId()`; issue 41276355 y
código de audio Android de Chromium; notas de Safari 18.4 y Safari 26; bugs 216641, 330888,
337594 y 211192 de WebKit; documentación de MDN sobre `setSinkId`, `selectAudioOutput` y
Audio Session API.
