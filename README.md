# SoundRelay

**Volca Keys → Zoom G2 Four → USB-C → móvil Android → altavoz interno**

Aplicación **nativa de Android** que captura el audio que el Zoom G2 Four envía por USB-C y lo
reproduce en directo por el altavoz interno del teléfono. Sin navegador, sin backend, sin
cuentas, sin analítica y sin grabación: el audio nunca sale del dispositivo.

**Descarga:** https://fraguio.com/soundrelay/ · **Código:** https://github.com/jfraguio/soundrelay

## Por qué una app nativa

La versión web (PWA) no podía funcionar en Android: Chrome no permite elegir una salida
concreta por stream ni expone el altavoz interno como dispositivo seleccionable. Con el
Zoom conectado por USB, el sistema podía mantener el audio enrutado al propio Zoom y no
había forma fiable desde la web de forzar el altavoz del teléfono.

La app nativa usa las APIs de audio de Android:

- **Entrada:** `AudioRecord` captura PCM de la entrada USB seleccionada con
  `AudioRecord.setPreferredDevice()`.
- **Salida:** `AudioTrack` reproduce ese mismo PCM en el altavoz interno seleccionado con
  `AudioTrack.setPreferredDevice()`.
- **Sin procesado:** PCM de 16 bits, 44,1 kHz (o 48 kHz si el teléfono no acepta 44,1),
  estéreo (o mono como alternativa), ganancia unidad, sin EQ ni efectos.
- La app muestra la **ruta real** que confirma Android (`getRoutedDevice()`) y avisa si la
  salida no está llegando al altavoz interno.

## Descargar e instalar

1. En el móvil Android, abre https://fraguio.com/soundrelay/ o pulsa **SoundRelay** en
   https://fraguio.com/. La descarga del APK (`soundrelay.apk`) se inicia automáticamente.
2. Abre el archivo descargado. Si Android lo pide, activa **Instalar apps desconocidas**
   para el navegador o el gestor de archivos.
3. Requisitos: Android 7.0 o superior (API 24+) y un cable USB-C de datos (o adaptador OTG).

El APK está firmado con una clave de distribución directa incluida en el repositorio
(`android/app/soundrelay-release.p12`). Es una clave pública de este proyecto, no un
secreto; sirve para que las actualizaciones se instalen encima de la versión anterior.

## Uso

1. Conecta el **Zoom G2 Four** por USB-C al móvil. La señal del Volca debe entrar por el
   jack **INPUT** del Zoom (el AUX IN no se envía por USB).
2. Abre **SoundRelay** y permite el permiso de micrófono (es necesario para leer la entrada
   USB).
3. En **Entrada**, deja **Automático · Zoom G2 Four · USB** (o elige la entrada USB a mano).
4. En **Salida**, deja **Automático · Altavoz interno**. La app nunca elige el Zoom como
   salida automáticamente.
5. Pulsa **PLAY**. Los 16 LEDs muestran el nivel de entrada y la línea **Ruta real** indica
   la entrada y la salida que Android está usando de verdad.
6. Pulsa **STOP** para terminar. La escucha se detiene si sales de la app o si se desconecta
   la entrada.

### Qué lleva realmente el USB del G2 Four

Del diagrama de señal del manual (página 6):

- La cadena del jack **INPUT** es: `INPUT → efectos del patch → Amp/Speaker cabinet →
  Looper → Rhythm → Master EQ → toma USB → Master volume → OUTPUT/PHONES`.
- El **AUX IN** entra después de la toma USB y va directo a OUTPUT/PHONES: **no se envía
  por USB**. Para que el Volca salga por USB debe entrar por el jack **INPUT** de 6,35 mm.
- El USB se toma antes del volumen general: el mando físico Master del Zoom cambia
  OUTPUT/PHONES pero no el nivel que llega por USB.
- El INPUT es mono y de nivel de instrumento; el Volca es estéreo de línea. Puede saturar
  la entrada y pasa por los modelos de amplificador/altavoz y el Master EQ del patch. Para
  conservar el timbre del Volca: conéctalo al INPUT con volumen bajo, elige un patch limpio
  o desactiva amp/cab y vigila que el medidor no llegue a 0 dBFS.
- SoundRelay no aplica ganancia, EQ ni efectos: `entrada → AudioRecord → AudioTrack →
  altavoz`, a 44,1 kHz. Si el medidor se pone en rojo (pico > −0,5 dBFS), la señal ya viene
  saturada desde el Zoom o el Volca.

Evidencia y fuentes en [docs/INVESTIGACION.md](docs/INVESTIGACION.md).

## Compilar en local

Requisitos: JDK 17, Android SDK con `platforms;android-35` y `build-tools;35.0.0`, y
Gradle 8.9 (o usar el workflow de GitHub Actions, que lo prepara todo).

```bash
export ANDROID_HOME="$HOME/Android/Sdk"   # o la ruta de tu SDK
gradle -p android testDebugUnitTest
gradle -p android assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```

La firma usa `android/app/soundrelay-release.p12` con contraseña y alias `soundrelay`.
Se pueden sobrescribir con las variables `SOUNDRELAY_STORE_PASSWORD`,
`SOUNDRELAY_KEY_ALIAS` y `SOUNDRELAY_KEY_PASSWORD`.

### Publicación

`.github/workflows/pages.yml` se ejecuta al empujar a `main`: prepara Java 17, Gradle 8.9 y
el SDK de Android, pasa las pruebas unitarias, compila y firma el APK, copia el sitio y el
APK a `dist/` y lo publica en GitHub Pages. El resultado queda en
`https://fraguio.com/soundrelay/soundrelay.apk` y la portada de descarga en
`https://fraguio.com/soundrelay/`.

El enlace **SoundRelay** de la portada de `fraguio.com` apunta directamente al APK para que
un toque inicie la descarga; la página `/soundrelay/` también la lanza automáticamente y
ofrece un botón como alternativa.

## Pruebas

- 5 pruebas unitarias JVM (`gradle -p android testDebugUnitTest`):
  detección del Zoom por nombre, prioridad Zoom > USB > resto, salida automática solo del
  altavoz interno (nunca USB/Zoom), orden de los selectores y formato de etiquetas/dB.

## Privacidad

- Sin backend, cuentas, cookies, analítica ni peticiones de red. El APK no declara el
  permiso `INTERNET`.
- El audio se procesa en memoria y nunca se graba ni se envía.
- Solo se pide el permiso `RECORD_AUDIO`, imprescindible para leer la entrada USB.
- No se guardan preferencias ni historial de audio.

## Estructura

```text
android/                         # proyecto Android nativo (Java, sin dependencias de runtime)
  settings.gradle
  build.gradle
  app/
    build.gradle
    soundrelay-release.p12       # clave de firma pública para distribución directa
    src/main/
      AndroidManifest.xml
      java/com/fraguio/soundrelay/
        MainActivity.java        # panel único, permisos, selección de dispositivos, foco
        AudioRelayEngine.java    # AudioRecord + AudioTrack con setPreferredDevice
        DeviceSelector.java      # lógica pura: Zoom, USB, altavoz interno (probada)
        AudioDeviceDescriptor.java
        LevelMeterView.java      # 16 LEDs del medidor
      res/
        layout/activity_main.xml # panel estilo Volca Keys
        drawable/, values/, mipmap-*/
    src/test/java/...            # pruebas JUnit
site/                            # portada que inicia la descarga del APK
  index.html
  icon.png
.github/workflows/pages.yml      # build del APK + despliegue en GitHub Pages
docs/INVESTIGACION.md            # investigación sobre el G2 Four, audio Android y la PWA
```
