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
- **Sin procesado:** PCM de 16 bits, a la frecuencia nativa de salida del teléfono
  (normalmente 48 kHz; 44,1 kHz como alternativa, la frecuencia nativa del G2 Four),
  estéreo (o mono como alternativa), ganancia unidad, sin EQ ni efectos.
- **Baja latencia:** modo de rendimiento de baja latencia de `AudioTrack` (Android 8+),
  fuente `UNPROCESSED`, bloques de 256 muestras, búferes mínimos sin duplicar, hilo con
  prioridad de audio urgente y preferencia por la frecuencia nativa del teléfono para
  evitar el remuestreo del mezclador.
- La app muestra la **ruta real** que confirma Android (`getRoutedDevice()`) y avisa si la
  salida no está llegando al altavoz interno.

## Descargar e instalar

1. En el móvil Android, abre https://fraguio.com/mobile-apps/ y pulsa
   **SOUNDRELAY (ANDROID)**. También puedes abrir https://fraguio.com/soundrelay/ para
   que la descarga del APK (`soundrelay.apk`) se inicie automáticamente.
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
3. En **Entrada**, elige el dispositivo USB (se muestra el nombre que expone Android, por
   ejemplo `Zoom G2 Four`, o simplemente `USB` si no tiene nombre) o **Micrófono**. El
   combo solo muestra micrófono y USB.
4. En **Salida**, elige el **Altavoz interno** (el combo no muestra Automático, ni
   Telefonía, ni duplicados). La app nunca elige una salida USB automáticamente.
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
  altavoz`, a 48 kHz (o 44,1 kHz si el teléfono no acepta 48 kHz). Si el medidor se pone en
  rojo (pico > −0,5 dBFS), la señal ya viene saturada desde el Zoom o el Volca.

Evidencia y fuentes en [docs/INVESTIGACION.md](docs/INVESTIGACION.md).

## Compilar y probar en local (macOS)

### Opción recomendada: Android Studio

```bash
brew install --cask android-studio
open -a "Android Studio"
```

1. En el asistente de Android Studio, instala el SDK de Android (API 35 y
   Build-Tools 35.0.0).
2. Abre la carpeta **`android/`** del repositorio (no la raíz): es el proyecto Gradle.
3. Conecta el móvil con **Depuración USB** activada o, si el puerto USB-C está ocupado
   por el Zoom, usa **Depuración inalámbrica** (Ajustes → Opciones de desarrollador →
   Depuración inalámbrica → Vincular dispositivo con código).
4. Selecciona el dispositivo en la barra superior y pulsa **Run** (▶).

### Línea de comandos

Android Studio incluye el JDK y el SDK. Apunta las variables a esa instalación:

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
cd android
./gradlew testDebugUnitTest      # pruebas unitarias
./gradlew assembleDebug          # APK de depuración
./gradlew installDebug           # instalar en el móvil conectado por adb
```

APK de depuración: `android/app/build/outputs/apk/debug/app-debug.apk`.

También puedes instalar manualmente:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

> El APK de depuración va firmado con otra clave distinta al APK publicado. Si tienes
> instalada la versión de fraguio.com, desinstálala antes de instalar el `debug`; o
> compila la versión release con `./gradlew assembleRelease` (misma clave del proyecto)
> para actualizar encima sin desinstalar.

Para ver información de ejecución en el móvil: `adb logcat` o el panel **Logcat** de
Android Studio. Si Android Studio no reconoce la ruta del SDK, crea
`android/local.properties` con `sdk.dir=/Users/fraguio/Library/Android/sdk` (no se sube
al repositorio).

Sin Android Studio también sirve cualquier JDK 17 + Android SDK con
`platforms;android-35` y `build-tools;35.0.0`; el wrapper descarga Gradle 8.9 solo.

### Firma

La firma release usa `android/app/soundrelay-release.p12` con contraseña y alias
`soundrelay`. Se pueden sobrescribir con las variables `SOUNDRELAY_STORE_PASSWORD`,
`SOUNDRELAY_KEY_ALIAS` y `SOUNDRELAY_KEY_PASSWORD`.

### Publicación

`.github/workflows/pages.yml` se ejecuta al empujar a `main`: prepara Java 17, Gradle 8.9 y
el SDK de Android, pasa las pruebas unitarias, compila y firma el APK, copia el sitio y el
APK a `dist/` y lo publica en GitHub Pages. El resultado queda en
`https://fraguio.com/soundrelay/soundrelay.apk` y la portada de descarga en
`https://fraguio.com/soundrelay/`.

En `fraguio.com`, la entrada **MOBILE APPS** lleva a `https://fraguio.com/mobile-apps/`,
donde **SOUNDRELAY (ANDROID)** enlaza directamente al APK. La página `/soundrelay/`
también inicia la descarga automáticamente como alternativa.

## Pruebas

- 7 pruebas unitarias JVM (`cd android && ./gradlew testDebugUnitTest`):
  filtrado de entradas (solo micrófono y USB, sin duplicados), etiquetas de dispositivo
  detectado (sin inventar Zoom), filtrado de salidas (sin Telefonía ni duplicados),
  elección por defecto, orden de los selectores y formato de dB/muestreo.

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
