/**
 * Utilidades puras de dispositivos, detección de plataforma y planificación
 * de la ruta de audio. Sin APIs del navegador: se puede probar con Node.
 */

export const ZOOM_NAME = 'Zoom G2 Four';

/** Minúsculas, sin acentos y con espacios colapsados. */
export function normalizeLabel(label = '') {
  return String(label)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** ¿La etiqueta corresponde a un Zoom G2 Four (o clase de audio de Zoom)? */
export function isZoomLabel(label = '') {
  const text = normalizeLabel(label);
  if (!text) return false;
  return (
    /\bzoom\b/.test(text) ||
    /\bg2\s*x?\s*four\b/.test(text) ||
    /\bg2x?four\b/.test(text)
  );
}

/**
 * Puntuación de probabilidad de que una etiqueta sea el altavoz integrado:
 *   2 = indicios fuertes (MacBook, iPhone, Built-in, «este teléfono»…)
 *   1 = indicios genéricos («Speakers», «Altavoces», Realtek…)
 *   0 = externo, Zoom, auriculares o desconocido.
 * Es deliberadamente conservador: si duda, el usuario puede elegir a mano.
 */
export function builtInSpeakerScore(label = '') {
  const text = normalizeLabel(label);
  if (!text) return 0;
  if (/\b(zoom|g2\s*x?\s*four|g2x?four)\b/.test(text)) return 0;
  if (
    /(bluetooth|airpods|beats|headphone|headset|earphone|auricular|hands.?free|manos libres|microphone|microfono|\bmic\b|\binput\b|hdmi|displaylink|usb|audio interface|interfaz de audio|line.?out|salida de linea|optical|spdif|dock|cast|chromecast|airplay|monitor|ultrafine|\blg\b|\bdell\b|samsung|benq|external|externo)/.test(
      text,
    )
  ) {
    return 0;
  }
  if (
    /(macbook|imac|built.?in|internal|interno|iphone|ipad|this phone|este tel|phone speaker|system speaker|altavo[cz] del (telefono|iphone|ipad)|parlante interno)/.test(
      text,
    )
  ) {
    return 2;
  }
  if (/(speaker|altavo[cz]|parlante|bocina|realtek|analog(ue)? stereo)/.test(text)) return 1;
  return 0;
}

/** ¿Parece el altavoz integrado del dispositivo? */
export function isBuiltInSpeakerLabel(label = '') {
  return builtInSpeakerScore(label) > 0;
}

export function isDefaultDeviceId(deviceId) {
  return deviceId == null || deviceId === '' || deviceId === 'default';
}

export function isAudioInput(device) {
  return device?.kind === 'audioinput';
}

export function isAudioOutput(device) {
  return device?.kind === 'audiooutput';
}

export function getAudioInputs(devices = []) {
  return devices.filter(isAudioInput);
}

export function getAudioOutputs(devices = []) {
  return devices.filter(isAudioOutput);
}

/** Salidas concretas: excluye la entrada comodín «default». */
export function getSelectableOutputs(devices = []) {
  return getAudioOutputs(devices).filter((device) => !isDefaultDeviceId(device.deviceId));
}

export function deviceLabel(device, kind = device?.kind, index = 0) {
  const label = String(device?.label ?? '').trim();
  if (label) return label;
  if (kind === 'audioinput') {
    return isDefaultDeviceId(device?.deviceId)
      ? 'Entrada predeterminada del sistema'
      : `Entrada de audio ${index + 1}`;
  }
  if (kind === 'audiooutput') {
    return isDefaultDeviceId(device?.deviceId)
      ? 'Salida predeterminada del sistema'
      : `Salida de audio ${index + 1}`;
  }
  return label || 'Dispositivo de audio';
}

/**
 * Elige entrada: elección guardada > Zoom > predeterminada > primera.
 * @returns {{device: MediaDeviceInfo|null, reason: 'saved'|'zoom'|'default'|'first'|'none'}}
 */
export function pickInputDevice(inputs = [], savedId = '') {
  const list = inputs.filter(isAudioInput);
  if (!list.length) return { device: null, reason: 'none' };

  const zoom = list.find((device) => isZoomLabel(device.label));

  if (savedId) {
    const saved = list.find((device) => device.deviceId === savedId);
    if (saved) {
      // «Predeterminado» no es una elección explícita de micrófono: si hay un
      // Zoom conectado, debe ganar el Zoom. El micrófono integrado suele ser
      // justo la entrada predeterminada del sistema.
      if (zoom && isDefaultDeviceId(saved.deviceId)) {
        return { device: zoom, reason: 'zoom' };
      }
      return { device: saved, reason: 'saved' };
    }
    // Algunos navegadores usan "" en lugar de "default".
    if (isDefaultDeviceId(savedId)) {
      if (zoom) return { device: zoom, reason: 'zoom' };
      const fallbackDefault = list.find((device) => isDefaultDeviceId(device.deviceId));
      if (fallbackDefault) return { device: fallbackDefault, reason: 'saved' };
    }
  }

  if (zoom) return { device: zoom, reason: 'zoom' };

  const systemDefault = list.find((device) => isDefaultDeviceId(device.deviceId));
  if (systemDefault) return { device: systemDefault, reason: 'default' };

  return { device: list[0], reason: 'first' };
}

/**
 * Elige salida concreta: elección guardada > altavoz integrado > ninguna
 * (el usuario debe elegir). Nunca elige automáticamente una salida externa.
 * @returns {{device: MediaDeviceInfo|null, reason: 'saved'|'builtin'|'needs-choice'}}
 */
export function pickOutputDevice(outputs = [], savedId = '') {
  const concrete = getSelectableOutputs(outputs);
  if (!concrete.length) return { device: null, reason: 'needs-choice' };

  if (savedId) {
    const saved = concrete.find((device) => device.deviceId === savedId);
    if (saved) return { device: saved, reason: 'saved' };
  }

  // Ordena por probabilidad de altavoz integrado antes de elegir.
  const builtIn = sortOutputsForSelect(outputs).find(
    (device) => builtInSpeakerScore(device.label) > 0 && !isZoomLabel(device.label),
  );
  if (builtIn) return { device: builtIn, reason: 'builtin' };

  return { device: null, reason: 'needs-choice' };
}

/** Ordena entradas para el selector: Zoom primero, luego el resto. */
export function sortInputsForSelect(inputs = []) {
  const list = inputs.filter(isAudioInput);
  const hasZoom = list.some((device) => isZoomLabel(device.label));
  return [...list].sort((a, b) => {
    const zoomA = isZoomLabel(a.label) ? 0 : 1;
    const zoomB = isZoomLabel(b.label) ? 0 : 1;
    if (zoomA !== zoomB) return zoomA - zoomB;
    if (hasZoom) {
      // Con Zoom presente, las entradas con nombre van antes que «Default».
      const defA = isDefaultDeviceId(a.deviceId) ? 1 : 0;
      const defB = isDefaultDeviceId(b.deviceId) ? 1 : 0;
      if (defA !== defB) return defA - defB;
    } else {
      // Sin Zoom, la predeterminada primero.
      const defA = isDefaultDeviceId(a.deviceId) ? 0 : 1;
      const defB = isDefaultDeviceId(b.deviceId) ? 0 : 1;
      if (defA !== defB) return defA - defB;
    }
    return deviceLabel(a, 'audioinput').localeCompare(deviceLabel(b, 'audioinput'), 'es');
  });
}

/** Ordena salidas concretas: altavoz integrado primero, luego por etiqueta. */
export function sortOutputsForSelect(outputs = []) {
  return [...getSelectableOutputs(outputs)].sort((a, b) => {
    const scoreA = builtInSpeakerScore(a.label);
    const scoreB = builtInSpeakerScore(b.label);
    if (scoreA !== scoreB) return scoreB - scoreA;
    return deviceLabel(a, 'audiooutput').localeCompare(deviceLabel(b, 'audiooutput'), 'es');
  });
}

/**
 * Detecta sistema operativo y navegador a partir del User-Agent.
 * La capacidad real SIEMPRE se comprueba en tiempo de ejecución; esto solo
 * sirve para mostrar instrucciones adecuadas.
 */
export function detectPlatform({
  userAgent = '',
  platform = '',
  maxTouchPoints = 0,
  uaDataPlatform = '',
  uaDataMobile = null,
} = {}) {
  const ua = String(userAgent);
  const plat = String(platform);
  const uaDataOs = String(uaDataPlatform || '');

  const isIPadDesktopMode = /Macintosh/i.test(ua) && Number(maxTouchPoints) > 1;
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) || isIPadDesktopMode || /^iOS$/i.test(uaDataOs);
  // Chrome Android con «Sitio de escritorio» puede ocultar «Android» del UA,
  // pero navigator.userAgentData.platform sigue siendo Android.
  const isAndroid = /Android/i.test(ua) || /^Android$/i.test(uaDataOs);

  let os = 'other';
  let osMajor = null;
  let osMinor = null;

  if (isIOS) {
    os = 'ios';
    const match = ua.match(/OS (\d+)[._](\d+)/);
    if (match) {
      osMajor = Number(match[1]);
      osMinor = Number(match[2]);
    } else if (isIPadDesktopMode) {
      const versionMatch = ua.match(/Version\/(\d+)(?:\.(\d+))?/);
      if (versionMatch) {
        osMajor = Number(versionMatch[1]);
        osMinor = versionMatch[2] ? Number(versionMatch[2]) : 0;
      }
    }
  } else if (isAndroid) {
    os = 'android';
    const match = ua.match(/Android (\d+)(?:\.(\d+))?/);
    if (match) {
      osMajor = Number(match[1]);
      osMinor = match[2] ? Number(match[2]) : 0;
    }
  } else if (/Mac OS X|Macintosh/i.test(ua) || /^Mac/i.test(plat)) {
    os = 'macos';
    const match = ua.match(/Mac OS X (\d+)[._](\d+)/);
    if (match) {
      osMajor = Number(match[1]);
      osMinor = Number(match[2]);
    }
  } else if (/Windows/i.test(ua)) {
    os = 'windows';
  } else if (/CrOS/i.test(ua)) {
    os = 'chromeos';
  } else if (/Linux/i.test(ua)) {
    os = 'linux';
  }

  let browser = 'other';
  let browserMajor = null;

  const edge = ua.match(/Edg(?:e|A|iOS)?\/(\d+)/);
  const opera = ua.match(/OPR\/(\d+)/);
  const samsung = ua.match(/SamsungBrowser\/(\d+)/);
  const firefox = ua.match(/(?:Firefox|FxiOS)\/(\d+)/);
  const chrome = ua.match(/(?:Chrome|CriOS)\/(\d+)/);
  const safari = ua.match(/Version\/(\d+)(?:\.\d+)?.*Safari\//);

  if (edge) {
    browser = 'edge';
    browserMajor = Number(edge[1]);
  } else if (opera) {
    browser = 'opera';
    browserMajor = Number(opera[1]);
  } else if (samsung) {
    browser = 'samsung';
    browserMajor = Number(samsung[1]);
  } else if (firefox) {
    browser = 'firefox';
    browserMajor = Number(firefox[1]);
  } else if (chrome) {
    browser = 'chrome';
    browserMajor = Number(chrome[1]);
  } else if (safari) {
    browser = 'safari';
    browserMajor = Number(safari[1]);
  }

  // iPadOS en modo escritorio se anuncia como Macintosh + Safari.
  const isMobile = isIOS || isAndroid || uaDataMobile === true;
  const isChromium = ['chrome', 'edge', 'opera', 'samsung'].includes(browser);

  return {
    os,
    osMajor,
    osMinor,
    isIOS,
    isAndroid,
    isMobile,
    browser,
    browserMajor,
    isChromium,
    isFirefox: browser === 'firefox',
    isSafari: browser === 'safari',
    rawUserAgent: ua,
  };
}

/**
 * Planifica cómo sacar el audio.
 *
 * engine:
 *   - "direct":  Web Audio → AudioContext.destination (mínima latencia)
 *   - "element": Web Audio → MediaStreamDestination → <audio> (permite setSinkId
 *                en Safari/Firefox, donde AudioContext no lo implementa)
 * sink:
 *   - "selected": la app fuerza una salida concreta (altavoz integrado)
 *   - "system":   no se puede forzar; sale por la ruta predeterminada del sistema
 */
export function planAudioRoute({
  capabilities = {},
  outputs = [],
  platform = {},
  preferred = 'auto',
} = {}) {
  const caps = {
    audioContextSetSinkId: false,
    mediaElementSetSinkId: false,
    selectAudioOutput: false,
    ...capabilities,
  };
  const selectableOutputs = sortOutputsForSelect(outputs);
  const canSelect = selectableOutputs.length > 0;
  const directSelectable = Boolean(caps.audioContextSetSinkId && canSelect);
  const elementSelectable = Boolean(caps.mediaElementSetSinkId && canSelect);

  let engine = 'direct';
  let sink = 'system';
  let reason = '';

  if (preferred === 'system') {
    engine = 'direct';
    sink = 'system';
    reason = 'system-forced';
  } else if (preferred === 'direct') {
    engine = 'direct';
    sink = directSelectable ? 'selected' : 'system';
    reason = directSelectable ? 'direct-forced' : 'direct-sink-unavailable';
  } else if (preferred === 'element') {
    engine = 'element';
    sink = elementSelectable ? 'selected' : 'system';
    reason = elementSelectable ? 'element-forced' : 'element-sink-unavailable';
  } else if (directSelectable) {
    engine = 'direct';
    sink = 'selected';
    reason = 'auto-direct';
  } else if (elementSelectable) {
    engine = 'element';
    sink = 'selected';
    reason = 'auto-element';
  } else {
    engine = 'direct';
    sink = 'system';
    reason = 'auto-system';
  }

  let limitation = 'none';
  if (sink === 'system') {
    if (platform.isAndroid) {
      limitation = 'android-system';
    } else if (platform.isIOS) {
      limitation = caps.mediaElementSetSinkId ? 'ios-system' : 'ios-unsupported';
    } else {
      limitation = 'system-default';
    }
  }

  return {
    engine,
    sink,
    reason,
    limitation,
    selectableOutputs,
    directSelectable,
    elementSelectable,
    needsOutputPicker: Boolean(
      sink === 'selected' && engine === 'element' && caps.selectAudioOutput,
    ),
  };
}

/** Resumen legible de la ruta para diagnóstico. */
export function describeRoute(plan) {
  if (!plan) return '—';
  const engineLabel = plan.engine === 'element' ? 'elemento <audio>' : 'Web Audio directo';
  const sinkLabel = plan.sink === 'selected' ? 'salida seleccionada' : 'salida del sistema';
  return `${engineLabel} · ${sinkLabel}`;
}
