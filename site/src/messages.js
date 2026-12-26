/**
 * Errores con mensajes en español y textos de limitaciones del navegador.
 */

export class SoundRelayError extends Error {
  constructor(code, message, { hint = '', cause = null } = {}) {
    super(message);
    this.name = 'SoundRelayError';
    this.code = code;
    this.hint = hint;
    this.cause = cause;
  }
}

const ERROR_COPY = {
  INSECURE_CONTEXT: {
    title: 'Conexión no segura',
    message: 'El navegador solo permite capturar audio en páginas HTTPS o en localhost.',
    hint: 'Abre SoundRelay con https:// o desde http://localhost. En el móvil, usa un túnel HTTPS o la URL de GitHub Pages.',
  },
  UNSUPPORTED_BROWSER: {
    title: 'Navegador no compatible',
    message: 'Este navegador no ofrece las APIs necesarias para capturar y reproducir audio en directo.',
    hint: 'Prueba con Chrome o Edge en Android/ordenador, o con Safari 26 o superior en iPhone/iPad.',
  },
  PERMISSION_DENIED: {
    title: 'Permiso de micrófono denegado',
    message: 'SoundRelay necesita capturar la entrada de audio para poder escuchar el Zoom.',
    hint: 'Pulsa el icono de ajustes del sitio (candado o «aA») y permite el micrófono. Después pulsa «Volver a detectar».',
    action: 'retry',
  },
  NO_INPUT: {
    title: 'No se detecta ninguna entrada de audio',
    message: 'El navegador no ve ninguna entrada de audio que pueda capturar.',
    hint: 'Conecta el Zoom G2 Four por USB-C con un cable de datos, desbloquea el móvil y vuelve a intentarlo. Si usas iPhone con Lightning necesitas el adaptador de cámara USB.',
    action: 'retry',
  },
  INPUT_DISCONNECTED: {
    title: 'La entrada de audio se ha desconectado',
    message: 'El dispositivo que estabas escuchando ya no está disponible.',
    hint: 'Vuelve a conectar el Zoom por USB-C y pulsa «Volver a detectar».',
    action: 'retry',
  },
  INPUT_BUSY: {
    title: 'No se puede leer la entrada de audio',
    message: 'El sistema no ha podido abrir el dispositivo de entrada.',
    hint: 'Cierra otras apps que estén usando el Zoom o el micrófono, desconéctalo y vuelve a conectarlo.',
    action: 'retry',
  },
  INPUT_CONSTRAINT: {
    title: 'La entrada seleccionada no es compatible',
    message: 'El dispositivo no admite la configuración de captura solicitada.',
    hint: 'Elige otra entrada en «Dispositivos» o pulsa «Volver a detectar».',
    action: 'settings',
  },
  OUTPUT_NOT_AVAILABLE: {
    title: 'No hay ningún altavoz seleccionable',
    message: 'El navegador no expone un altavoz concreto al que enviar el audio.',
    hint: 'En Android, elige «Este teléfono» en el selector de salida multimedia del sistema. En iPhone/iPad, actualiza a iOS 26 o superior.',
    action: 'guide',
  },
  OUTPUT_ROUTE_FAILED: {
    title: 'No se pudo usar el altavoz seleccionado',
    message: 'El navegador ha rechazado la salida de audio elegida.',
    hint: 'Vuelve a pulsar «Iniciar escucha» para intentarlo con un gesto directo. Si persiste, elige otra salida en «Dispositivos» o usa Chrome/Edge.',
    action: 'settings',
  },
  OUTPUT_NOT_SELECTED: {
    title: 'Elige un altavoz de salida',
    message: 'No se ha reconocido automáticamente el altavoz integrado.',
    hint: 'Abre «Dispositivos» y elige tu altavoz interno. No selecciones el Zoom: podría realimentar la señal. Si no aparece, elige «Salida del sistema» en «Motor de salida».',
    action: 'settings',
  },
  OUTPUT_BLOCKED_SYSTEM: {
    title: 'Altavoz interno no disponible en este navegador',
    message: 'Este Safari no puede seleccionar el altavoz del iPhone/iPad. Con el Zoom conectado, el sonido iría al Zoom.',
    hint: 'Actualiza a iOS/iPadOS 26 o superior y usa Safari 26+. Si no puedes, marca «Usar salida del sistema igualmente» para probar la ruta del sistema.',
    action: 'allow-system',
  },
  AUDIO_SUSPENDED: {
    title: 'El navegador ha pausado el audio',
    message: 'El contexto de audio no ha llegado a arrancar.',
    hint: 'Pulsa de nuevo «Iniciar escucha». Si estabas en segundo plano, vuelve a la app y reinténtalo.',
    action: 'retry',
  },
  PLAYBACK_FAILED: {
    title: 'No se pudo iniciar la reproducción',
    message: 'El navegador ha bloqueado la salida de audio.',
    hint: 'Pulsa de nuevo «Iniciar escucha». Si persiste, cambia el motor de salida en «Dispositivos».',
    action: 'retry',
  },
  ALREADY_LISTENING: {
    title: 'SoundRelay ya está escuchando en otra pestaña',
    message: 'Solo puede haber una escucha activa a la vez para evitar que se mezclen dos entradas (por ejemplo, el Zoom y el micrófono).',
    hint: 'Cierra la otra pestaña de SoundRelay o pulsa «Detener escucha» en ella y vuelve a intentarlo aquí.',
    action: 'retry-start',
  },
  TRACK_ENDED: {
    title: 'Se ha cortado la señal de entrada',
    message: 'El Zoom o el dispositivo de entrada se ha desconectado.',
    hint: 'Revisa el cable USB-C y vuelve a pulsar «Iniciar escucha».',
    action: 'retry',
  },
  ABORTED: {
    title: 'Captura interrumpida',
    message: 'El navegador ha cancelado la captura de audio.',
    hint: 'Vuelve a intentarlo.',
    action: 'retry',
  },
  UNKNOWN: {
    title: 'Algo ha fallado',
    message: 'Ha ocurrido un error inesperado con el audio.',
    hint: 'Pulsa «Volver a detectar» o recarga la página. Puedes copiar el diagnóstico para revisarlo.',
    action: 'retry',
  },
};

const KNOWN_CODES = new Set(Object.keys(ERROR_COPY));

export function isSoundRelayError(error) {
  return Boolean(error && KNOWN_CODES.has(error.code));
}

/**
 * Convierte cualquier error en un objeto mostrable por la UI.
 * @returns {{code: string, title: string, message: string, hint: string, action: string|null, rawName: string|null, rawMessage: string|null}}
 */
export function describeError(error, { stage = 'capture', hadExplicitInput = false } = {}) {
  const rawName = error?.name ? String(error.name) : null;
  const rawMessage = error?.message ? String(error.message) : null;

  if (error instanceof SoundRelayError || isSoundRelayError(error)) {
    const copy = ERROR_COPY[error.code] ?? ERROR_COPY.UNKNOWN;
    return {
      code: ERROR_COPY[error.code] ? error.code : 'UNKNOWN',
      title: copy.title,
      message: error.message || copy.message,
      hint: error.hint || copy.hint,
      action: copy.action ?? null,
      rawName,
      rawMessage,
    };
  }

  let code = 'UNKNOWN';
  let customMessage = '';
  let customHint = '';

  switch (rawName) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      if (stage === 'output') {
        code = 'OUTPUT_ROUTE_FAILED';
        customMessage = 'El navegador necesita un toque directo para cambiar al altavoz elegido.';
        customHint = 'Vuelve a pulsar «Iniciar escucha».';
      } else {
        code = 'PERMISSION_DENIED';
      }
      break;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      if (stage !== 'output' && hadExplicitInput) {
        code = 'INPUT_DISCONNECTED';
      } else {
        code = 'NO_INPUT';
      }
      break;
    case 'NotReadableError':
    case 'TrackStartError':
      code = 'INPUT_BUSY';
      break;
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      code = 'INPUT_CONSTRAINT';
      break;
    case 'SecurityError':
      code = 'INSECURE_CONTEXT';
      break;
    case 'AbortError':
      code = 'ABORTED';
      break;
    default:
      code = 'UNKNOWN';
  }

  const copy = ERROR_COPY[code];
  return {
    code,
    title: copy.title,
    message: customMessage || copy.message,
    hint: customHint || copy.hint,
    action: copy.action ?? null,
    rawName,
    rawMessage,
  };
}

/**
 * Textos de la limitación de salida según plataforma y estado.
 * severity: "warning" (se puede usar con matices) | "error" (bloquea hasta confirmar)
 */
export function getLimitationCopy(limitation, { platform = {}, permission = 'unknown' } = {}) {
  switch (limitation) {
    case 'android-system':
      return {
        severity: 'warning',
        title: 'Android decide la salida',
        body: 'Chrome en Android no permite elegir el altavoz desde la web. El sonido saldrá por la salida multimedia del sistema. Con el Zoom conectado suele ser el propio Zoom: cámbiala a «Este teléfono» antes de empezar.',
        action: 'guide',
        actionLabel: 'Cómo cambiar la salida',
      };
    case 'ios-unsupported':
      return {
        severity: 'error',
        title: 'Este Safari no puede usar el altavoz interno',
        body: 'Con el Zoom conectado, iOS enviará el sonido al Zoom. Necesitas iOS/iPadOS 26 o superior con Safari 26+ para elegir el altavoz del iPhone/iPad.',
        action: 'allow-system',
        actionLabel: 'Usar salida del sistema igualmente',
      };
    case 'ios-system':
      return {
        severity: 'warning',
        title: 'Altavoz interno pendiente de detectar',
        body:
          permission === 'granted'
            ? 'Safari 26+ puede elegir el altavoz del iPhone/iPad, pero no ha expuesto salidas concretas. Abre «Dispositivos» y pulsa «Volver a detectar».'
            : 'Pulsa «Iniciar escucha» y concede permiso al micrófono. Con Safari 26+ la app seleccionará el altavoz del iPhone/iPad aunque el Zoom siga conectado.',
        action: permission === 'granted' ? 'settings' : null,
        actionLabel: 'Abrir dispositivos',
      };
    case 'system-default':
      return {
        severity: 'warning',
        title: 'Salida del sistema',
        body: 'Este navegador no deja elegir el altavoz desde la web. La señal saldrá por la salida predeterminada del sistema. Si el Zoom es la salida, cámbiala en los ajustes de sonido del ordenador.',
        action: 'guide',
        actionLabel: 'Ver opciones',
      };
    default:
      return null;
  }
}

export function getGuideSteps(platform = {}) {
  if (platform.isAndroid) {
    return {
      title: 'Android: escuchar por el altavoz del móvil',
      steps: [
        'Conecta el Zoom por USB-C y deja que Android lo reconozca.',
        'Abre el panel de volumen o la notificación multimedia y pulsa el icono de salida (⌁). Según la marca puede llamarse «Salida multimedia», «Media output» o «Dispositivos de audio».',
        'Elige «Este teléfono» o «Altavoz del teléfono». No elijas el Zoom.',
        'Vuelve a SoundRelay y pulsa «Iniciar escucha». Toca el Volca: el medidor debe moverse.',
        'Si no aparece «Este teléfono», tu versión de Android no permite separar entrada y salida desde el navegador; necesitarás una app nativa o un altavoz Bluetooth.',
      ],
    };
  }
  if (platform.isIOS) {
    return {
      title: 'iPhone / iPad: escuchar por el altavoz interno',
      steps: [
        'Necesitas iOS/iPadOS 26 o superior con Safari 26+. Las versiones anteriores no permiten elegir la salida mientras el Zoom está conectado.',
        'Conecta el Zoom por USB-C. Si el iPhone usa Lightning, necesitas el adaptador de cámara USB de Apple.',
        'Abre SoundRelay en Safari, pulsa «Iniciar escucha» y permite el micrófono.',
        'En «Dispositivos», comprueba que la salida es el altavoz del iPhone/iPad y no el Zoom.',
        'Toca el Volca: el medidor debe moverse y el sonido debe salir por el altavoz del iPhone/iPad.',
      ],
    };
  }
  return {
    title: 'Ordenador: escuchar por el altavoz interno',
    steps: [
      'Conecta el Zoom por USB-C y comprueba que aparece como «Zoom G2 Four» en la entrada.',
      'Usa Chrome o Edge para que la app pueda seleccionar el altavoz interno directamente.',
      'Si usas Safari o Firefox, la app usará la ruta del elemento <audio>; en Firefox el navegador te pedirá elegir el altavoz.',
      'Pulsa «Iniciar escucha» y toca el Volca: el medidor debe moverse.',
      'Si el sonido sale por el Zoom, elige a mano el altavoz interno en «Dispositivos».',
    ],
  };
}
