/**
 * Errores y avisos en español. Textos cortos: la interfaz es un panel pequeño.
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
    message: 'Abre la app por HTTPS o en localhost.',
    hint: '',
    action: null,
  },
  UNSUPPORTED_BROWSER: {
    title: 'Navegador no compatible',
    message: 'No puede capturar y reproducir audio en directo.',
    hint: '',
    action: null,
  },
  PERMISSION_DENIED: {
    title: 'Micrófono bloqueado',
    message: 'Permiso denegado.',
    hint: 'Actívalo en los ajustes del sitio y pulsa «Volver a detectar».',
    action: 'retry-detect',
  },
  NO_INPUT: {
    title: 'Sin entrada de audio',
    message: 'No se detecta ninguna entrada.',
    hint: 'Conecta el Zoom por USB-C y vuelve a intentarlo.',
    action: 'retry-detect',
  },
  INPUT_DISCONNECTED: {
    title: 'Entrada desconectada',
    message: 'El dispositivo ya no está disponible.',
    hint: 'Reconecta el Zoom y pulsa «Volver a detectar».',
    action: 'retry-detect',
  },
  INPUT_BUSY: {
    title: 'Entrada ocupada',
    message: 'No se puede leer el dispositivo.',
    hint: 'Cierra otras apps que usen el Zoom y reintenta.',
    action: 'retry-detect',
  },
  INPUT_CONSTRAINT: {
    title: 'Entrada incompatible',
    message: 'El dispositivo no admite esta captura.',
    hint: 'Elige otra entrada arriba.',
    action: 'retry-detect',
  },
  OUTPUT_NOT_AVAILABLE: {
    title: 'Sin altavoz seleccionable',
    message: 'El navegador no expone altavoces.',
    hint: 'En Android elige «Este teléfono» en el sistema.',
    action: null,
  },
  OUTPUT_ROUTE_FAILED: {
    title: 'No se pudo usar esa salida',
    message: 'El navegador rechazó el altavoz.',
    hint: 'Reintenta o elige otra salida.',
    action: 'retry-start',
  },
  OUTPUT_NOT_SELECTED: {
    title: 'Elige una salida',
    message: 'No se reconoció el altavoz interno.',
    hint: 'Selecciónalo arriba; si no aparece, elige «Salida del sistema».',
    action: 'focus-output',
  },
  OUTPUT_BLOCKED_SYSTEM: {
    title: 'Altavoz interno no disponible',
    message: 'Este Safari no puede seleccionarlo.',
    hint: 'Actualiza a iOS 26+ o pulsa «Probar igualmente».',
    action: 'allow-system',
  },
  AUDIO_SUSPENDED: {
    title: 'Audio en pausa',
    message: 'El navegador no arrancó el audio.',
    hint: 'Pulsa PLAY otra vez.',
    action: 'retry-start',
  },
  PLAYBACK_FAILED: {
    title: 'No se pudo reproducir',
    message: 'El navegador bloqueó la salida.',
    hint: 'Pulsa PLAY otra vez.',
    action: 'retry-start',
  },
  ALREADY_LISTENING: {
    title: 'Otra pestaña está escuchando',
    message: 'Solo puede haber una escucha activa.',
    hint: 'Ciérrala o detenla y vuelve a intentarlo.',
    action: 'retry-start',
  },
  TRACK_ENDED: {
    title: 'Señal interrumpida',
    message: 'La entrada se ha cortado.',
    hint: 'Revisa el cable USB-C y reintenta.',
    action: 'retry-start',
  },
  ABORTED: {
    title: 'Captura interrumpida',
    message: 'El navegador canceló la captura.',
    hint: 'Vuelve a intentarlo.',
    action: 'retry-detect',
  },
  UNKNOWN: {
    title: 'Algo ha fallado',
    message: 'Error inesperado de audio.',
    hint: 'Reintenta o recarga la página.',
    action: 'retry-detect',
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
        customMessage = 'El navegador necesita un toque directo.';
        customHint = 'Pulsa PLAY otra vez.';
      } else {
        code = 'PERMISSION_DENIED';
      }
      break;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      code = stage !== 'output' && hadExplicitInput ? 'INPUT_DISCONNECTED' : 'NO_INPUT';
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
 * Avisos de limitación de salida según plataforma.
 * severity: "warning" (se puede usar con matices) | "error" (bloquea hasta confirmar)
 */
export function getLimitationCopy(limitation, { platform = {}, permission = 'unknown' } = {}) {
  switch (limitation) {
    case 'android-system':
      return {
        severity: 'warning',
        title: 'Android decide la salida',
        body: 'Chrome no puede cambiarla: elige «Este teléfono» en la salida multimedia de Android.',
        action: null,
        actionLabel: '',
      };
    case 'ios-unsupported':
      return {
        severity: 'error',
        title: 'Altavoz interno no disponible',
        body: 'Este Safari no puede seleccionarlo con el Zoom conectado. Necesitas iOS/iPadOS 26+.',
        action: 'allow-system',
        actionLabel: 'Probar igualmente',
      };
    case 'ios-system':
      return {
        severity: 'warning',
        title: 'Concede permiso al micrófono',
        body:
          permission === 'granted'
            ? 'No se ha detectado el altavoz interno; puedes usar «Salida del sistema».'
            : 'Concede permiso para detectar el altavoz del iPhone/iPad.',
        action: null,
        actionLabel: '',
      };
    case 'system-default':
      return {
        severity: 'warning',
        title: 'Salida del sistema',
        body: 'El navegador no permite elegir el altavoz; cámbialo en los ajustes de sonido del sistema.',
        action: null,
        actionLabel: '',
      };
    default:
      return null;
  }
}
