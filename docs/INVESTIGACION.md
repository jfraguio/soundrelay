# Notas de investigación

Fecha de la investigación: **26 de diciembre de 2026**. Esta nota separa lo que está
documentado por los fabricantes/navegadores de lo que todavía hay que confirmar con
hardware real (Zoom G2 Four + móvil).

## 1. El Zoom G2 Four como interfaz de audio

Del manual oficial de Zoom (`E_G2FOUR_.pdf`, páginas 76-77 y especificaciones):

- Es una interfaz de audio **2-in / 2-out** por USB-C.
- Envía dos canales de audio **después del procesado de efectos** y recibe dos canales
  que entran después de los efectos.
- Especificaciones: **USB 2.0 Full Speed, 44,1 kHz, 32 bits, 2-in/2-out**. Funciona con
  **USB bus power**.
- No necesita driver en Mac, smartphones ni tablets. En iOS con conector Lightning hace
  falta el adaptador de cámara USB de Apple; con USB-C va directo.
- La salida física (OUTPUT/PHONES) y la interfaz USB son cosas distintas: el manual
  indica que la señal procesada se envía a la salida física y también a la interfaz USB.
  Si el móvil devuelve el audio al Zoom por USB, puede oírse por la salida física del
  Zoom (y realimentar). Por eso la app **nunca elige el Zoom como salida automáticamente**.

Consecuencia práctica: el navegador debería ver el Zoom como `audioinput` (y también
como `audiooutput`, porque es 2-in/2-out). La señal útil para el usuario es la entrada.

### 1.1 Qué entra realmente por el USB (y por qué puede sonar muy distinto al Volca)

El diagrama de bloques del manual (página 6, «Signal flow») y las especificaciones
(página 87) explican por qué el USB no es una copia fiel de la salida del Volca:

- La cadena del jack **INPUT** es: `INPUT → efectos del patch → Amp/Speaker cabinet →
  Looper → Rhythm → Master EQ → [toma USB] → Master volume → OUTPUT/PHONES`.
- El **USB OUTPUT** se toma después del Master EQ y antes del volumen general; entrega
  dos canales con la señal ya procesada. El **USB REC DATA** (audio que entra desde el
  ordenador/móvil) se inyecta después de los efectos y no vuelve a salir por el USB.
- La entrada **AUX IN** entra **después** de la toma USB y del volumen general, y va
  directa a OUTPUT/PHONES. Es decir, lo que conectes al AUX IN **no se envía por USB**.
  Para que el Volca llegue al ordenador por USB tiene que entrar por el jack INPUT.
- El **INPUT** es mono, de nivel de instrumento: nivel nominal −20 dBu, impedancia de
  entrada 470 kΩ (línea). El Volca Keys es un sintetizador de nivel de línea con salida
  estéreo de 3,5 mm; conectarlo con un cable adaptado al INPUT monocanal hace que pierda
  estéreo y que el nivel pueda saturar la entrada si se sube. Además, los patches del
  G2 Four están pensados para guitarra e incluyen amp/cab y Master EQ, que colorean
  fuertemente un sintetizador.
- SoundRelay no aplica EQ, compresor ni efectos: el grafo es `fuente → analizador →
  ganancia (1,0 por defecto) → salida`, a 44,1 kHz. Si el medidor marca rojo (pico
  > −0,5 dBFS), la señal ya llega saturada desde el Zoom o desde el Volca.

Por eso, si el resultado no se parece al Volca, hay que revisar el patch y la conexión
(INPUT, no AUX IN) antes de culpar a la captura. La interfaz v0.2.0 es un panel mínimo sin
textos largos; este resumen y el checklist práctico viven en el README.

Observación de laboratorio (26-12-2026): con el G2 Four conectado a este Mac, Chrome lo
enumera como `ZOOM G2/G2X FOUR (1686:072f)` tanto en entrada como en salida; la app lo
elige frente al micrófono interno. La pista capturada tiene `channelCount: 2`,
`sampleRate: 44100`, `echoCancellation/noiseSuppression/autoGainControl: false` y
`deviceId` del Zoom. Es decir, una sola pestaña capturando el Zoom no usa el micrófono.

## 2. El problema decisivo: capturar el Zoom y sacar el sonido por el altavoz interno

No es un problema de captura: `getUserMedia` funciona en los navegadores modernos.
El problema es **elegir el altavoz interno mientras el Zoom sigue conectado por USB**,
porque el sistema suele preferir la interfaz USB como salida.

La app planifica la ruta en tiempo de ejecución según lo que expone el navegador:

| Plataforma | ¿Expone salidas concretas? | Ruta que usa SoundRelay | ¿Se puede forzar el altavoz interno desde la web? |
| --- | --- | --- | --- |
| Chrome / Edge de escritorio | Sí, tras permiso de micrófono | Web Audio directo + `AudioContext.setSinkId()` | **Sí** |
| Safari macOS 18.4+ | Sí | Web Audio → `MediaStreamDestination` → `<audio>.setSinkId()` | **Sí** (Speaker Selection API en macOS) |
| Firefox de escritorio 116+ | Sí | Web Audio → `MediaStreamDestination` → `<audio>.setSinkId()` + `selectAudioOutput()` | **Sí**, con selector del navegador |
| Safari iOS/iPadOS 26+ | Sí | Web Audio → `MediaStreamDestination` → `<audio>.setSinkId()` | **Sí, en teoría**; requiere prueba real |
| Safari iOS/iPadOS < 26 | No | Web Audio directo a la salida del sistema | **No**; con el Zoom conectado lo normal es que suene por el Zoom |
| Chrome Android | Solo «Default» | Web Audio directo a la salida del sistema | **No desde la página**; hay que cambiar la salida multimedia de Android a «Este teléfono» |

### Chrome / Edge de escritorio

Chrome 110 incorporó `AudioContext.setSinkId()` (también en Android según el estado de
Chromium, pero allí no hay salidas concretas que enumerar). El blog oficial de Chrome
explica que, tras conceder permiso de micrófono, `enumerateDevices()` devuelve todas las
salidas y se puede dirigir el `AudioContext` a una concreta. Es la ruta de menor latencia:
un solo grafo de Web Audio, sin elemento `<audio>` intermedio.

### Android: el sistema manda

En el código actual de Chromium (`media/audio/android/audio_manager_android.cc`):

- La selección de dispositivo por stream (`AAudioPerStreamDeviceSelection`) está
  limitada a dispositivos de escritorio.
- `GetAudioOutputDeviceNames()` solo añade el dispositivo «Default» en Android.
- Las entradas USB no se listan por nombre; como mucho se exponen dispositivos de
  comunicación sintéticos («Altavoz», «Auricular», Bluetooth) y la entrada predeterminada.

El issue histórico de Chromium [41276355](https://issues.chromium.org/issues/41276355)
lo resume: Android no permite enviar streams a dispositivos de salida distintos de forma
independiente, y implementar `setSinkId` no es viable mientras la plataforma no lo permita.

Por tanto, en Android la app:

1. captura por la entrada predeterminada (que debería ser el Zoom si está conectado);
2. reproduce por la salida multimedia del sistema;
3. indica claramente que el usuario debe abrir el **selector de salida multimedia** de
   Android (panel de volumen / notificación multimedia, icono de salida) y elegir
   **«Este teléfono»** o **«Altavoz del teléfono»**;
4. no puede verificar desde la web qué salida está activa. El medidor sí confirma que
   entra señal.

Si el móvil/versión de Android no ofrece cambiar la salida a «Este teléfono» manteniendo
el USB conectado, no existe solución 100 % web en Android: haría falta una app nativa o
un plugin nativo (por ejemplo, `AudioTrack.setPreferredDevice` / `AudioManager`).

### iPhone / iPad: depende de la versión de iOS

- **iOS/iPadOS 26 o superior con Safari 26+**: Apple añadió la Speaker Selection API en
  iOS/iPadOS (notas de Safari 26). Las notas de Safari 18.4 ya la incluían, pero **solo
  para macOS**; en iOS no llegó hasta la versión 26.
- `AudioContext.setSinkId()` **no** está disponible en Safari. Por eso la app usa un
  elemento `<audio>`: el grafo de Web Audio procesa y mide, pero termina en un
  `MediaStreamAudioDestinationNode`; el elemento `<audio>` resultante es el que se dirige
  al altavoz con `HTMLMediaElement.setSinkId()`. `AudioContext.destination` no se conecta.
- El bug [330888](https://bugs.webkit.org/show_bug.cgi?id=330888) de WebKit (iOS 27.2.1)
  confirma que `setSinkId()` cambia la salida en iOS con streams de WebRTC, que es
  exactamente el mecanismo que usa la ruta `<audio>`.
- **Advertencia importante**: el bug [337594](https://bugs.webkit.org/show_bug.cgi?id=337594),
  reportado el 25 de diciembre de 2026, describe que con un DAC USB solo de salida y el
  micrófono interno activo, iOS fuerza la salida al altavoz interno y `setSinkId()` no
  tiene efecto físico. Es un caso distinto (DAC sin entrada), pero demuestra que el
  enrutado de iOS con USB + captura tiene peculiaridades. **Hay que probarlo con el G2
  Four real.**
- **iOS/iPadOS anterior a 26**: no hay forma web de elegir el altavoz. Con el Zoom
  conectado, lo esperable es que el sistema enrute el audio al Zoom. La app lo detecta,
  bloquea el inicio y explica que hay que actualizar; ofrece un botón explícito para
  forzar la salida del sistema y probar bajo responsabilidad del usuario.

### Firefox de escritorio

Firefox soporta `HTMLMediaElement.setSinkId()` desde la versión 116, pero exige
`navigator.mediaDevices.selectAudioOutput()` para autorizar una salida no predeterminada.
La app llama a `selectAudioOutput()` al pulsar «Iniciar escucha» si la salida aún no está
autorizada, y usa la ruta `<audio>`. Es soporte secundario; el objetivo principal son
Chrome/Edge de escritorio y Safari 26+ en iPhone/iPad.

## 3. Latencia

- La ruta directa usa `AudioContext({ latencyHint: 'interactive', sampleRate: 44100 })`.
  44,1 kHz coincide con la frecuencia nativa del G2 Four.
- `getUserMedia` pide `echoCancellation: false`, `noiseSuppression: false` y
  `autoGainControl: false`. En Android esto es importante: con efectos desactivados
  Chromium usa el preset de grabación `CAMCORDER` y evita entrar en modo comunicación;
  con efectos activados usaría `VOICE_COMMUNICATION` y podría redirigir la salida al
  auricular/comunicación.
- El grafo es mínimo: `MediaStreamAudioSourceNode → AnalyserNode → GainNode → salida`.
- La app muestra `baseLatency + outputLatency` cuando el navegador publica esas cifras.
  Es una **estimación del navegador**: no incluye la latencia del USB, la del Zoom, la del
  subsistema de audio del móvil ni la del altavoz. El navegador no permite medir el
  recorrido físico completo sin hardware de bucle.
- La ruta `<audio>` añade un elemento intermedio y el navegador no publica su latencia
  real; la app la marca como «Indirecta». En iPhone no hay alternativa web si se quiere
  fijar el altavoz interno.
- Evitar Bluetooth para la prueba decisiva: añade latencia y puede hacer que tocar el
  Volca resulte incómodo.

Lo que sí se puede afirmar: en Chrome/Edge de escritorio la ruta directa es la de menor
latencia posible dentro de Web Audio, y en las pruebas locales con señal simulada el
medidor y `setSinkId` funcionan de extremo a extremo. Lo que **no** se puede afirmar sin
hardware es que la latencia real en un móvil concreto sea lo bastante baja para tocar:
eso es exactamente la prueba decisiva.

## 4. Riesgos y planes B

| Riesgo | Qué lo mitiga | Plan B si falla |
| --- | --- | --- |
| Android no ofrece «Este teléfono» en el selector de salida | La app muestra el aviso «Android decide la salida» y usa la salida del sistema | App nativa/plugin Capacitor con `AudioTrack.setPreferredDevice` |
| Chrome Android no elige el Zoom como entrada predeterminada | La app usa la entrada predeterminada y el medidor confirma señal | Elegir otra entrada en el selector «Entrada» o app nativa |
| Safari iOS 26 no cambia al altavoz interno con el Zoom conectado | Ruta `<audio>` + `setSinkId` y selección automática del altavoz | Actualizar iOS, probar con otra versión, o app nativa (AVAudioSession) |
| Latencia de la ruta `<audio>` demasiado alta en iPhone | Probar ruta directa forzada (`?route=direct`): puede sonar por el Zoom, pero sirve para comparar | App nativa |
| El Zoom no arranca o se reinicia por consumo | Cable USB-C de datos; adaptador con alimentación si hace falta | Hub USB-C con alimentación |
| El navegador no muestra etiquetas de dispositivo | La app permite elegir la entrada a mano y muestra el medidor | Diagnóstico y permisos del sitio |

## 5. Fuentes consultadas

- Zoom G2 Four / G2X Four, producto y especificaciones:
  https://zoomcorp.com/en/us/multi-effects/guitar-effects/g2-four-g2x-four/
- Manual de Zoom G2 Four (PDF): https://zoomcorp.com/media/documents/E_G2FOUR_.pdf
- Chrome for Developers — «Change the destination output device in Web Audio»:
  https://developer.chrome.com/blog/audiocontext-setsinkid/
- Chrome Platform Status — `AudioContext.setSinkId()`:
  https://chromestatus.com/feature/5190163462881280
- Chromium issue 41276355 — salida de audio en Android:
  https://issues.chromium.org/issues/41276355
- Código de Chromium — `media/audio/android/audio_manager_android.cc`:
  https://chromium.googlesource.com/chromium/src/+/main/media/audio/android/audio_manager_android.cc
- MDN — `AudioContext.setSinkId()`:
  https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId
- MDN — `HTMLMediaElement.setSinkId()`:
  https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/setSinkId
- MDN — `MediaDevices.selectAudioOutput()`:
  https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/selectAudioOutput
- MDN — Audio Session API (`navigator.audioSession`):
  https://developer.mozilla.org/en-US/docs/Web/API/AudioSession/type
- Apple — Safari 18.4 Release Notes (Speaker Selection API en macOS):
  https://developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes
- Apple — Safari 26 Release Notes (Speaker Selection API en iOS/iPadOS y dispositivo
  altavoz del sistema):
  https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes
- WebKit Bug 216641 — Add support for speaker selection:
  https://bugs.webkit.org/show_bug.cgi?id=216641
- WebKit Bug 330888 — iOS 27: `setSinkId()` cambia el altavoz:
  https://bugs.webkit.org/show_bug.cgi?id=330888
- WebKit Bug 337594 — iOS Safari/PWA con DAC USB y `getUserMedia`:
  https://bugs.webkit.org/show_bug.cgi?id=337594
- WebKit Bug 211192 — historial de micrófonos USB en Safari iOS:
  https://bugs.webkit.org/show_bug.cgi?id=211192
- MDN Browser Compat Data — `AudioContext.setSinkId`,
  `HTMLMediaElement.setSinkId`, `selectAudioOutput`, `AudioSession`.

## 6. Decisión final: app nativa de Android (27-12-2026)

Las pruebas reales en el móvil confirmaron el límite de la web: Chrome Android no permite
fijar una salida por stream ni seleccionar el altavoz interno como destino independiente.
Con el Zoom conectado, la PWA seguía sin poder garantizar que el audio saliera por el
altavoz del teléfono. Por eso SoundRelay se reescribió como aplicación nativa de Android
(Java, sin dependencias de runtime):

- `AudioRecord.setPreferredDevice()` fija la entrada USB del Zoom.
- `AudioTrack.setPreferredDevice()` fija el altavoz interno del teléfono, de forma
  independiente a la entrada USB.
- `getRoutedDevice()` permite mostrar en pantalla la ruta real y avisar si el sistema no
  aplicó el altavoz seleccionado.
- Sin procesado ni ganancia añadida: el problema de nivel bajo se resuelve en el origen
  (Volca/Zoom), no con un control de volumen digital.
