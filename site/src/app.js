/**
 * SoundRelay — interfaz y orquestación.
 * Todo ocurre en el navegador: captura de la entrada USB, ruta al altavoz y
 * medidor de nivel. No hay red, backend ni almacenamiento de audio.
 */
import {
  describeRoute,
  detectPlatform,
  deviceLabel,
  getAudioInputs,
  getAudioOutputs,
  getSelectableOutputs,
  isBuiltInSpeakerLabel,
  isDefaultDeviceId,
  isZoomLabel,
  pickInputDevice,
  pickOutputDevice,
  planAudioRoute,
  sortInputsForSelect,
  sortOutputsForSelect,
} from './devices.js';
import { SoundRelayEngine, buildAudioConstraints } from './audio-engine.js';
import {
  SoundRelayError,
  describeError,
  getGuideSteps,
  getLimitationCopy,
  isSoundRelayError,
} from './messages.js';

const APP_VERSION = '0.1.0';
const STORAGE_KEY = 'soundrelay.prefs.v1';
const ROUTE_VALUES = ['auto', 'direct', 'element', 'system'];
const BAR_COUNT = 28;

const $ = (id) => document.getElementById(id);

const els = {
  app: $('app'),
  zoomCard: $('zoom-card'),
  zoomChip: $('zoom-chip'),
  zoomChipText: $('zoom-chip-text'),
  zoomDetail: $('zoom-detail'),
  chainOutput: $('chain-output'),
  primaryButton: $('primary-button'),
  primaryKicker: $('primary-kicker'),
  primaryLabel: $('primary-label'),
  primaryHint: $('primary-hint'),
  levelBars: $('level-bars'),
  levelDb: $('level-db'),
  latencyChip: $('latency-chip'),
  latencyValue: $('latency-value'),
  banner: $('banner'),
  bannerTitle: $('banner-title'),
  bannerBody: $('banner-body'),
  bannerAction: $('banner-action'),
  summaryInput: $('summary-input'),
  summaryOutput: $('summary-output'),
  summaryLatency: $('summary-latency'),
  openSettings: $('open-settings'),
  dialog: $('settings-dialog'),
  closeSettings: $('close-settings'),
  closeSettingsFooter: $('close-settings-footer'),
  permissionPill: $('permission-pill'),
  rescanButton: $('rescan-button'),
  dialogAlert: $('dialog-alert'),
  dialogAlertTitle: $('dialog-alert-title'),
  dialogAlertBody: $('dialog-alert-body'),
  dialogAlertAction: $('dialog-alert-action'),
  inputSelect: $('input-select'),
  inputHelp: $('input-help'),
  outputSelect: $('output-select'),
  outputHelp: $('output-help'),
  volumeRange: $('volume-range'),
  volumeValue: $('volume-value'),
  routeSelect: $('route-select'),
  routeHelp: $('route-help'),
  guideDetails: $('guide-details'),
  guideTitle: $('guide-title'),
  guideList: $('guide-list'),
  diagnosticsDetails: $('diagnostics-details'),
  diagnosticsOutput: $('diagnostics-output'),
  copyDiagnostics: $('copy-diagnostics'),
  copyStatus: $('copy-status'),
  resetPrefs: $('reset-prefs'),
};

/* ------------------------------------------------------------------ */
/* Estado                                                              */
/* ------------------------------------------------------------------ */

const platform = detectPlatform({
  userAgent: navigator.userAgent,
  platform: navigator.platform ?? '',
  maxTouchPoints: navigator.maxTouchPoints ?? 0,
});

const env = detectEnvironment();
const prefs = loadPrefs();

const state = {
  platform,
  env,
  devices: [],
  permission: 'unknown', // unknown | prompt | granted | denied
  scanned: false,
  busy: false,
  busyLabel: '',
  starting: false,
  listening: false,
  session: null,
  metrics: null,
  knownInputLabels: {},
  outputAuthorized: new Set(),
  activeInputId: '',
  savedInputId: prefs.inputId,
  savedOutputId: prefs.outputId,
  routePref: prefs.route,
  volume: prefs.volume,
  allowSystemOnUnsupported: false,
  error: null,
  notice: '',
  liveLevel: { db: -Infinity, peak: -Infinity },
  meterPeakDb: -90,
  meterRaf: 0,
};

/** Callbacks mutuos entre UI y motor. */
const engine = new SoundRelayEngine({
  onEnded: ({ reason }) => {
    void handleUnexpectedEnd(reason);
  },
  onStateChange: ({ state: ctxState }) => {
    if (!state.listening) return;
    if (ctxState === 'interrupted') {
      state.notice = 'El sistema ha interrumpido el audio. Se reanudará si vuelve a estar disponible.';
      render();
    }
  },
});

/* ------------------------------------------------------------------ */
/* Preferencias y entorno                                              */
/* ------------------------------------------------------------------ */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function loadPrefs() {
  const defaults = { inputId: '', outputId: '', route: 'auto', volume: 1 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.inputId === 'string') defaults.inputId = parsed.inputId;
        if (typeof parsed.outputId === 'string') defaults.outputId = parsed.outputId;
        if (ROUTE_VALUES.includes(parsed.route)) defaults.route = parsed.route;
        if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
          defaults.volume = clamp(parsed.volume, 0, 1);
        }
      }
    }
  } catch {
    /* localStorage no disponible o JSON corrupto */
  }

  // Permite probar rutas concretas sin tocar la UI: ?route=element
  try {
    const routeParam = new URLSearchParams(window.location.search).get('route');
    if (ROUTE_VALUES.includes(routeParam)) defaults.route = routeParam;
  } catch {
    /* sin query string */
  }

  return defaults;
}

function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        inputId: state.savedInputId,
        outputId: state.savedOutputId,
        route: state.routePref,
        volume: state.volume,
      }),
    );
  } catch {
    /* modo privado o almacenamiento lleno */
  }
}

function detectEnvironment() {
  const hostname = window.location.hostname;
  const isLocalHost = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(hostname);
  const secure =
    window.isSecureContext === true ||
    window.location.protocol === 'https:' ||
    isLocalHost;
  const mediaDevices = navigator.mediaDevices;
  const hasMediaDevices = Boolean(mediaDevices);
  const hasGetUserMedia = typeof mediaDevices?.getUserMedia === 'function';
  const Ctor = window.AudioContext || window.webkitAudioContext;
  const hasAudioContext = typeof Ctor === 'function';

  let problem = null;
  if (!secure) problem = 'INSECURE_CONTEXT';
  else if (!hasMediaDevices || !hasGetUserMedia) problem = 'UNSUPPORTED_BROWSER';
  else if (!hasAudioContext) problem = 'UNSUPPORTED_BROWSER';

  return {
    secure,
    hasMediaDevices,
    hasGetUserMedia,
    hasAudioContext,
    problem,
    capabilities: {
      audioContextSetSinkId: Boolean(Ctor && typeof Ctor.prototype?.setSinkId === 'function'),
      mediaElementSetSinkId:
        typeof HTMLMediaElement !== 'undefined' &&
        typeof HTMLMediaElement.prototype.setSinkId === 'function',
      selectAudioOutput: typeof mediaDevices?.selectAudioOutput === 'function',
      audioSession: typeof navigator.audioSession !== 'undefined',
    },
  };
}

function hasRevealedLabels(devices) {
  return devices.some(
    (device) =>
      !isDefaultDeviceId(device.deviceId) &&
      typeof device.label === 'string' &&
      device.label.trim().length > 0,
  );
}

function isPermissionReady() {
  return state.permission === 'granted' || state.scanned;
}

/* ------------------------------------------------------------------ */
/* Dispositivos                                                        */
/* ------------------------------------------------------------------ */

let labelRefreshTimers = [];
let deviceChangeTimer = 0;

const SESSION_LOCK_NAME = 'soundrelay:listening';
let releaseSessionLock = null;

/**
 * Evita que dos pestañas de SoundRelay capturen a la vez (por ejemplo, una el
 * Zoom y otra el micrófono). Usa Web Locks si el navegador lo soporta.
 */
function acquireSessionLock() {
  if (!navigator.locks || typeof navigator.locks.request !== 'function') {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      navigator.locks
        .request(SESSION_LOCK_NAME, { ifAvailable: true }, (lock) => {
          if (!lock) {
            settle(false);
            return undefined;
          }
          settle(true);
          return new Promise((release) => {
            releaseSessionLock = release;
          });
        })
        .catch(() => settle(true));
    } catch {
      settle(true);
    }
  });
}

function releaseHeldSessionLock() {
  if (!releaseSessionLock) return;
  const release = releaseSessionLock;
  releaseSessionLock = null;
  try {
    release();
  } catch {
    /* ya liberado */
  }
}

async function refreshDevices() {
  if (!state.env.hasMediaDevices) return;
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    state.devices = list
      .filter((device) => device.kind === 'audioinput' || device.kind === 'audiooutput')
      .map((device) => ({
        deviceId: device.deviceId || '',
        kind: device.kind,
        label: (device.label || '').trim(),
        groupId: device.groupId || '',
      }));

    // En navegadores sin Permissions API (Safari), unas etiquetas visibles
    // indican que el permiso de micrófono ya está concedido.
    if (state.permission === 'unknown' && hasRevealedLabels(state.devices)) {
      state.permission = 'granted';
    }
  } catch (error) {
    console.warn('SoundRelay: no se pudieron enumerar los dispositivos.', error);
  }
}

function scheduleLabelRefreshes() {
  for (const timer of labelRefreshTimers) clearTimeout(timer);
  labelRefreshTimers = [300, 1100].map((delay) =>
    setTimeout(async () => {
      if (state.listening || state.busy) return;
      await refreshDevices();
      render();
    }, delay),
  );
}

async function initPermission() {
  try {
    if (!navigator.permissions?.query) return;
    const status = await navigator.permissions.query({ name: 'microphone' });
    const revealed = hasRevealedLabels(state.devices);

    if (status.state === 'prompt' && revealed && state.permission === 'granted') {
      // Las etiquetas ya revelan permiso; no degradar el estado.
    } else if (['granted', 'prompt', 'denied'].includes(status.state)) {
      state.permission = status.state;
    }

    status.onchange = () => {
      if (status.state === 'granted') {
        state.permission = 'granted';
        refreshDevices().then(render);
      } else if (status.state === 'denied') {
        state.permission = 'denied';
        state.scanned = false;
        render();
      } else if (status.state === 'prompt' && !state.scanned) {
        state.permission = 'prompt';
        render();
      }
    };

    if (status.state === 'granted') {
      await refreshDevices();
    }
  } catch {
    /* Permissions API no disponible para "microphone" (Safari, Firefox) */
  }
}

function handleDeviceChange() {
  clearTimeout(deviceChangeTimer);
  deviceChangeTimer = setTimeout(async () => {
    await refreshDevices();
    if (state.listening && state.activeInputId && !isDefaultDeviceId(state.activeInputId)) {
      const stillThere = getAudioInputs(state.devices).some(
        (device) => device.deviceId === state.activeInputId,
      );
      if (!stillThere) {
        await stopListening({ reason: 'input-disconnected' });
        return;
      }
    }
    render();
  }, 180);
}

/* ------------------------------------------------------------------ */
/* Vista derivada                                                      */
/* ------------------------------------------------------------------ */

function effectiveInputLabel(device) {
  if (!device) return '';
  const label = String(device.label || '').trim();
  const known = state.knownInputLabels[device.deviceId] || '';
  if (isZoomLabel(known) && !isZoomLabel(label)) return known;
  // Una etiqueta genérica («Predeterminado - Micrófono») no debe ocultar el
  // nombre real que reveló la pista capturada.
  if (known && (!label || /^(predeterminad[oa]|default)\b/i.test(label))) return known;
  return label || known || deviceLabel(device, 'audioinput');
}

function computeView() {
  const inputs = getAudioInputs(state.devices);
  const outputs = getAudioOutputs(state.devices);
  const inputPick = pickInputDevice(inputs, state.savedInputId);
  const selectedInput = inputPick.device;
  const selectedInputLabel = effectiveInputLabel(selectedInput);
  const activeTrackLabel = state.listening ? state.session?.trackLabel || '' : '';

  // Mientras se escucha, lo que manda es la sesión activa, no lo que el
  // selector elegiría ahora: los dispositivos pueden cambiar a mitad de sesión.
  let activeInput = null;
  if (state.listening) {
    const activeKey = state.activeInputId;
    activeInput =
      inputs.find((device) => device.deviceId === activeKey) ||
      (isDefaultDeviceId(activeKey)
        ? inputs.find((device) => isDefaultDeviceId(device.deviceId))
        : null) ||
      null;
  }
  const displayedInput = state.listening ? activeInput || selectedInput : selectedInput;

  let inputLabel = selectedInputLabel;
  if (state.listening) {
    const activeLabel = activeInput
      ? effectiveInputLabel(activeInput)
      : state.knownInputLabels[state.activeInputId] || '';
    inputLabel = activeLabel || state.session?.inputLabel || selectedInputLabel;
    if (isZoomLabel(activeTrackLabel) && !isZoomLabel(inputLabel)) {
      inputLabel = activeTrackLabel;
    }
  }

  const zoomFromList =
    inputs.some(
      (device) =>
        isZoomLabel(device.label) || isZoomLabel(state.knownInputLabels[device.deviceId] || ''),
    ) || isZoomLabel(activeTrackLabel);
  const zoomDetected = zoomFromList;
  const selectedIsZoom =
    isZoomLabel(selectedInput?.label) ||
    isZoomLabel(selectedInput ? state.knownInputLabels[selectedInput.deviceId] || '' : '') ||
    isZoomLabel(selectedInputLabel);
  const activeIsZoom =
    state.listening &&
    (isZoomLabel(inputLabel) ||
      isZoomLabel(activeTrackLabel) ||
      isZoomLabel(state.knownInputLabels[state.activeInputId] || ''));
  const usingZoom = state.listening ? activeIsZoom : selectedIsZoom;

  const plan = planAudioRoute({
    capabilities: state.env.capabilities,
    outputs,
    platform: state.platform,
    preferred: state.routePref,
  });

  // En escritorio, antes de conceder permiso el navegador no enumera salidas.
  // No es una limitación real: es que aún no sabemos qué altavoces existen.
  if (
    !isPermissionReady() &&
    !state.platform.isAndroid &&
    !state.platform.isIOS &&
    plan.reason === 'auto-system' &&
    plan.limitation === 'system-default'
  ) {
    plan.limitation = 'awaiting-permission';
  }

  const outputPick =
    plan.sink === 'selected'
      ? pickOutputDevice(outputs, state.savedOutputId)
      : { device: null, reason: 'system' };
  const selectedOutput = outputPick.device;

  return {
    inputs,
    inputsSorted: sortInputsForSelect(inputs),
    outputs,
    inputPick,
    selectedInput,
    selectedInputLabel,
    activeInput,
    displayedInput,
    inputLabel,
    activeTrackLabel,
    zoomDetected,
    selectedIsZoom,
    usingZoom,
    // Hay un Zoom disponible, pero ni la sesión activa ni la selección lo usan.
    zoomAvailableButUnused: zoomDetected && !usingZoom,
    plan,
    outputPick,
    selectedOutput,
    permissionReady: isPermissionReady(),
  };
}

/* ------------------------------------------------------------------ */
/* Textos derivados                                                    */
/* ------------------------------------------------------------------ */

function formatSampleRate(hz) {
  const value = Number(hz);
  if (!Number.isFinite(value) || value <= 0) return '';
  const khz = value / 1000;
  const text = Number.isInteger(khz) ? String(khz) : khz.toFixed(1).replace('.', ',');
  return `${text} kHz`;
}

function formatMs(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  return `${(seconds * 1000).toFixed(1).replace('.', ',')} ms`;
}

function formatDb(db) {
  if (!Number.isFinite(db) || db <= -90) return '— dBFS';
  if (db < -60) return '< −60 dBFS';
  return `${db.toFixed(1).replace('.', ',').replace('-', '−')} dBFS`;
}

function platformSummary(p = state.platform) {
  const osNames = {
    ios: 'iOS/iPadOS',
    android: 'Android',
    macos: 'macOS',
    windows: 'Windows',
    linux: 'Linux',
    chromeos: 'ChromeOS',
    other: 'Sistema desconocido',
  };
  const browserNames = {
    chrome: 'Chrome',
    edge: 'Edge',
    opera: 'Opera',
    samsung: 'Samsung Internet',
    firefox: 'Firefox',
    safari: 'Safari',
    other: 'Navegador desconocido',
  };
  const osVersion =
    p.osMajor != null ? ` ${p.osMajor}${p.osMinor != null ? `.${p.osMinor}` : ''}` : '';
  const browserVersion = p.browserMajor != null ? ` ${p.browserMajor}` : '';
  return `${osNames[p.os] ?? osNames.other}${osVersion} · ${browserNames[p.browser] ?? browserNames.other}${browserVersion} · ${
    p.isMobile ? 'móvil' : 'escritorio'
  }`;
}

function buildZoomStatus(view) {
  const { inputs, inputLabel, selectedInput, zoomDetected, usingZoom, permissionReady } = view;

  if (state.env.problem) {
    return {
      chip: 'No disponible',
      tone: 'bad',
      detail:
        state.env.problem === 'INSECURE_CONTEXT'
          ? 'Abre la app por HTTPS o en localhost para que el navegador permita capturar audio.'
          : 'Este navegador no puede capturar y reproducir audio en directo.',
    };
  }

  if (state.busy) {
    return {
      chip: 'Buscando',
      tone: 'idle',
      detail: 'Buscando entradas de audio y pidiendo permiso al micrófono…',
    };
  }

  if (state.starting) {
    return {
      chip: 'Iniciando',
      tone: 'warn',
      detail: 'Abriendo la entrada de audio y el altavoz…',
    };
  }

  if (state.listening) {
    if (usingZoom) {
      const metrics = liveMetrics();
      const settings = metrics?.trackSettings || {};
      const parts = [];
      if (settings.sampleRate) parts.push(formatSampleRate(settings.sampleRate));
      if (settings.channelCount) {
        parts.push(`${settings.channelCount} ${Number(settings.channelCount) === 1 ? 'canal' : 'canales'}`);
      }
      const info = parts.length ? ` · ${parts.join(' · ')}` : '';
      const sourceName = isZoomLabel(metrics?.trackLabel)
        ? metrics.trackLabel
        : metrics?.inputLabel || inputLabel;
      return {
        chip: 'Escuchando',
        tone: 'live',
        detail: `Señal en directo desde «${sourceName}»${info}. Toca el Volca y comprueba que el medidor se mueve.`,
      };
    }
    return {
      chip: 'Escuchando',
      tone: 'warn',
      detail: state.platform.isAndroid
        ? `Escuchando «${inputLabel || 'la entrada seleccionada'}». Si es la entrada predeterminada del móvil, debería ser el Zoom; toca el Volca y comprueba el medidor.`
        : `Escuchando «${inputLabel || 'otra entrada'}», no el Zoom. Pulsa «Usar el Zoom» en el aviso para cambiar la captura.`,
    };
  }

  if (state.permission === 'denied') {
    return {
      chip: 'Sin acceso',
      tone: 'bad',
      detail:
        'El permiso de micrófono está denegado. Actívalo para este sitio en los ajustes del navegador y pulsa «Volver a detectar».',
    };
  }

  if (!inputs.length) {
    if (!permissionReady) {
      return {
        chip: 'Sin detectar',
        tone: 'idle',
        detail:
          'Conecta el Zoom por USB-C y pulsa Iniciar escucha. Te pediremos permiso para usar el micrófono.',
      };
    }
    return {
      chip: 'No detectado',
      tone: 'bad',
      detail:
        'No hay ninguna entrada de audio. Conecta el Zoom con un cable USB-C de datos, desbloquea el móvil y pulsa «Volver a detectar».',
    };
  }

  if (zoomDetected) {
    if (!usingZoom) {
      return {
        chip: 'Detectado',
        tone: 'ok',
        detail: `El Zoom está disponible, pero la entrada seleccionada es «${inputLabel}». Cámbiala en Dispositivos si quieres escuchar el Zoom.`,
      };
    }
    return {
      chip: 'Detectado',
      tone: 'ok',
      detail: `Entrada seleccionada: «${inputLabel}». Pulsa Iniciar escucha para empezar.`,
    };
  }

  if (!permissionReady) {
    return {
      chip: 'Sin detectar',
      tone: 'idle',
      detail:
        'Conecta el Zoom por USB-C y pulsa Iniciar escucha. Te pediremos permiso para usar el micrófono.',
    };
  }

  if (state.platform.isAndroid) {
    return {
      chip: 'No identificado',
      tone: 'warn',
      detail:
        'Chrome en Android no muestra el nombre USB del Zoom; se usará la entrada predeterminada. Toca el Volca y comprueba el medidor.',
    };
  }

  const hasNamedInputs = inputs.some(
    (device) => !isDefaultDeviceId(device.deviceId) && device.label.trim().length > 0,
  );
  if (hasNamedInputs) {
    return {
      chip: 'No detectado',
      tone: 'bad',
      detail: `El navegador ve «${inputLabel}», pero no el Zoom. Revisa el cable USB-C o elige otra entrada en Dispositivos.`,
    };
  }

  return {
    chip: 'No identificado',
    tone: 'warn',
    detail:
      'El navegador no muestra el nombre de la entrada. Se usará la entrada predeterminada; toca el Volca y comprueba el medidor.',
  };
}

function buildOutputStatus(view) {
  const { plan, selectedOutput } = view;

  if (plan.sink === 'selected') {
    if (!selectedOutput) {
      return {
        summary: 'Elige altavoz',
        short: 'Elige altavoz',
        tone: 'warn',
        detail:
          'No se ha reconocido el altavoz interno. Elige uno en Dispositivos; no selecciones el Zoom. Si no aparece, usa «Salida del sistema» en Motor de salida.',
        helperTone: 'warn',
      };
    }
    const label = deviceLabel(selectedOutput, 'audiooutput');
    if (isZoomLabel(label)) {
      return {
        summary: label,
        short: 'Zoom (revisa)',
        tone: 'warn',
        detail: `Estás enviando la señal a «${label}». Puede realimentar el sonido; elige el altavoz interno si quieres escucharlo en el móvil.`,
        helperTone: 'warn',
      };
    }
    const builtIn = isBuiltInSpeakerLabel(label);
    return {
      summary: label,
      short: builtIn ? 'Altavoz interno' : label,
      tone: 'ok',
      detail: `Se usará «${label}» aunque el Zoom siga conectado por USB-C.`,
      helperTone: 'ok',
    };
  }

  switch (plan.limitation) {
    case 'android-system':
      return {
        summary: 'Sistema · elige Este teléfono',
        short: 'Este teléfono',
        tone: 'warn',
        detail:
          'Android no permite elegir la salida desde la web. Cambia la salida multimedia a «Este teléfono»; la entrada seguirá siendo el Zoom.',
        helperTone: 'warn',
      };
    case 'ios-unsupported':
      return {
        summary: 'No disponible',
        short: 'No disponible',
        tone: 'bad',
        detail: 'Este Safari no puede seleccionar el altavoz del iPhone/iPad.',
        helperTone: 'bad',
      };
    case 'ios-system':
      return {
        summary: 'Pendiente de detectar',
        short: 'Pendiente',
        tone: 'warn',
        detail:
          'Concede permiso al micrófono para que Safari exponga el altavoz del iPhone/iPad y la app pueda seleccionarlo.',
        helperTone: 'warn',
      };
    case 'awaiting-permission':
      return {
        summary: 'Pendiente de permiso',
        short: 'Pendiente',
        tone: 'warn',
        detail:
          'Concede permiso al micrófono para que el navegador muestre las salidas de audio disponibles y la app elija el altavoz interno.',
        helperTone: '',
      };
    default:
      return {
        summary: 'Salida del sistema',
        short: 'Sistema',
        tone: 'warn',
        detail:
          'El navegador no deja elegir el altavoz desde la web; la señal saldrá por la salida predeterminada del sistema.',
        helperTone: 'warn',
      };
  }
}

function errorAction(error) {
  if (!error) return null;
  switch (error.code) {
    case 'PERMISSION_DENIED':
    case 'NO_INPUT':
    case 'INPUT_DISCONNECTED':
    case 'INPUT_BUSY':
    case 'INPUT_CONSTRAINT':
    case 'ABORTED':
      return { type: 'retry-detect', label: 'Volver a detectar' };
    case 'OUTPUT_NOT_SELECTED':
      return { type: 'settings', label: 'Elegir altavoz' };
    case 'OUTPUT_ROUTE_FAILED':
    case 'AUDIO_SUSPENDED':
    case 'PLAYBACK_FAILED':
    case 'TRACK_ENDED':
    case 'ALREADY_LISTENING':
      return { type: 'retry-start', label: 'Reintentar' };
    case 'OUTPUT_NOT_AVAILABLE':
      return { type: 'guide', label: 'Cómo cambiar la salida' };
    case 'OUTPUT_BLOCKED_SYSTEM':
      return { type: 'allow-system', label: 'Usar salida del sistema igualmente' };
    case 'INSECURE_CONTEXT':
    case 'UNSUPPORTED_BROWSER':
      return null;
    default:
      return { type: 'retry-detect', label: 'Reintentar' };
  }
}

function buildBanner(view) {
  if (state.error) {
    const action = errorAction(state.error);
    return {
      tone: 'error',
      title: state.error.title,
      body: [state.error.message, state.error.hint].filter(Boolean).join(' '),
      actionLabel: action?.label ?? '',
      actionType: action?.type ?? '',
      source: 'error',
    };
  }

  const limitationCopy = getLimitationCopy(view.plan.limitation, {
    platform: state.platform,
    permission: state.permission,
  });
  const iosSystemAllowed =
    view.plan.limitation === 'ios-unsupported' && state.allowSystemOnUnsupported;

  // Un bloqueo de seguridad (por ejemplo, iOS < 26) manda sobre el aviso de entrada.
  if (limitationCopy && limitationCopy.severity === 'error' && !iosSystemAllowed) {
    return {
      tone: 'error',
      title: limitationCopy.title,
      body: limitationCopy.body,
      actionLabel: limitationCopy.actionLabel ?? '',
      actionType: limitationCopy.action ?? '',
      source: 'limitation',
    };
  }

  // El Zoom está disponible pero se está capturando otra cosa (típicamente el
  // micrófono integrado). Es el aviso más importante después de un error.
  if (view.zoomAvailableButUnused && !state.busy && !state.starting) {
    if (state.listening) {
      return {
        tone: 'warning',
        title: 'Estás escuchando otra entrada, no el Zoom',
        body: `La captura activa es «${view.inputLabel}». El Zoom G2 Four está disponible: cámbialo para oír la señal USB y evita mezclar el micrófono.`,
        actionLabel: 'Usar el Zoom',
        actionType: 'use-zoom',
        source: 'input',
      };
    }
    return {
      tone: 'warning',
      title: 'El Zoom está disponible, pero hay otra entrada seleccionada',
      body: `La entrada seleccionada es «${view.inputLabel}», no el Zoom G2 Four. Pulsa «Usar el Zoom» para escuchar la señal USB.`,
      actionLabel: 'Usar el Zoom',
      actionType: 'use-zoom',
      source: 'input',
    };
  }

  if (iosSystemAllowed) {
    return {
      tone: 'warning',
      title: 'Salida del sistema forzada',
      body: 'Este Safari no puede seleccionar el altavoz interno. Si el Zoom está conectado, el sonido puede ir al Zoom o a la salida que elija el sistema.',
      actionLabel: '',
      actionType: '',
      source: 'limitation',
    };
  }

  if (view.plan.reason === 'system-forced' && view.plan.limitation !== 'android-system') {
    return {
      tone: 'warning',
      title: 'Salida del sistema forzada',
      body: 'No se seleccionará ningún altavoz desde la app. La señal saldrá por la salida predeterminada del sistema; si el Zoom es esa salida, cámbiala en los ajustes de sonido o vuelve al motor Automático.',
      actionLabel: 'Cambiar motor',
      actionType: 'settings',
      source: 'limitation',
    };
  }

  if (!limitationCopy) return null;

  return {
    tone: limitationCopy.severity === 'error' ? 'error' : 'warning',
    title: limitationCopy.title,
    body: limitationCopy.body,
    actionLabel: limitationCopy.actionLabel ?? '',
    actionType: limitationCopy.action ?? '',
    source: 'limitation',
  };
}

function buildPrimaryHint(view) {
  if (state.env.problem) {
    return state.env.problem === 'INSECURE_CONTEXT'
      ? 'Necesitas HTTPS o localhost para capturar audio.'
      : 'Este navegador no puede capturar y reproducir audio en directo.';
  }
  if (state.busy) return 'Buscando el Zoom y pidiendo permiso al micrófono…';
  if (state.starting) return 'Abriendo la entrada de audio y el altavoz…';
  if (state.listening) {
    return view.plan.engine === 'element'
      ? 'Escuchando en directo. Toca el Volca y comprueba el medidor.'
      : 'Toca el Volca: deberías oírlo por el altavoz con baja latencia.';
  }
  if (state.permission === 'denied') {
    return 'Permiso denegado. Actívalo en los ajustes del sitio y pulsa «Volver a detectar».';
  }
  if (!view.permissionReady) {
    return 'Te pediremos permiso para usar el micrófono. El audio no sale de tu dispositivo.';
  }
  if (view.plan.limitation === 'ios-unsupported' && !state.allowSystemOnUnsupported) {
    return 'Este navegador no puede usar el altavoz interno. Pulsa «Usar salida del sistema igualmente» para probar.';
  }
  if (view.zoomAvailableButUnused) {
    return 'Hay un Zoom disponible, pero la entrada seleccionada es otra. Pulsa «Usar el Zoom» en el aviso.';
  }
  if (view.plan.sink === 'selected' && !view.selectedOutput) {
    return view.plan.needsOutputPicker
      ? 'El navegador te pedirá elegir el altavoz al empezar.'
      : 'Elige un altavoz en Dispositivos para empezar.';
  }
  if (state.notice) return state.notice;
  return 'Pulsa para escuchar el Zoom en directo.';
}

function getLatencyView(view) {
  const metrics = liveMetrics();
  const engineKind = state.listening && metrics ? metrics.engine : view.plan.engine;

  if (!state.listening || !metrics) {
    if (engineKind === 'element') {
      return {
        value: 'Indirecta',
        summary: 'Indirecta',
        title: 'Se usará un elemento <audio> para poder fijar el altavoz. El navegador no publica su latencia real.',
      };
    }
    return {
      value: 'Directa',
      summary: 'Directa',
      title: 'Se usará Web Audio directo. La latencia real se mostrará al iniciar la escucha.',
    };
  }

  if (metrics.engine === 'direct') {
    const base = Number.isFinite(metrics.baseLatency) ? metrics.baseLatency : 0;
    const output = Number.isFinite(metrics.outputLatency) ? metrics.outputLatency : 0;
    if (base + output > 0) {
      const ms = Math.max(1, Math.round((base + output) * 1000));
      return {
        value: `≈ ${ms} ms`,
        summary: `≈ ${ms} ms`,
        title: `Estimación del navegador: baseLatency ${formatMs(base)} + outputLatency ${formatMs(output)}. No incluye el USB, el Zoom ni el altavoz.`,
      };
    }
    return {
      value: 'Directa',
      summary: 'Directa',
      title: 'El navegador no publica cifras de latencia para esta ruta.',
    };
  }

  return {
    value: 'Indirecta',
    summary: 'Indirecta',
    title: 'La salida usa un elemento <audio>; el navegador no publica su latencia real.',
  };
}

function paintLatency(view) {
  const latency = getLatencyView(view);
  els.latencyValue.textContent = latency.value;
  els.latencyChip.title = latency.title;
  els.summaryLatency.textContent = latency.summary;
  els.summaryLatency.title = latency.title;
}

function routeExplanation(plan) {
  const route = describeRoute(plan);
  switch (plan.reason) {
    case 'auto-direct':
      return `Ruta activa: ${route}. Web Audio directo con salida elegida por la app: es la opción de menor latencia.`;
    case 'auto-element':
      return `Ruta activa: ${route}. Tu navegador no permite elegir la salida desde Web Audio; se usa un elemento <audio> para fijar el altavoz.`;
    case 'auto-system':
      return `Ruta activa: ${route}. El navegador no ofrece salidas seleccionables; se usará la salida del sistema.`;
    case 'direct-forced':
      return `Ruta activa: ${route}. Forzada: Web Audio directo con salida elegida.`;
    case 'element-forced':
      return `Ruta activa: ${route}. Forzada: elemento <audio> con salida elegida.`;
    case 'system-forced':
      return `Ruta activa: ${route}. Forzada: no se selecciona altavoz; se usa la salida predeterminada del sistema.`;
    case 'direct-sink-unavailable':
      return 'Ruta activa: Web Audio directo, pero este navegador no ofrece salidas seleccionables; se usará la salida del sistema.';
    case 'element-sink-unavailable':
      return 'Ruta activa: elemento <audio>, pero este navegador no ofrece salidas seleccionables; se usará la salida del sistema.';
    default:
      return `Ruta activa: ${route}.`;
  }
}

function genericInputHelp(view) {
  if (state.env.problem) {
    return state.env.problem === 'INSECURE_CONTEXT'
      ? 'Abre la página por HTTPS o localhost; si no, el micrófono está bloqueado.'
      : 'Este navegador no ofrece captura de audio.';
  }
  if (state.busy) return 'Buscando dispositivos…';
  if (state.permission === 'denied') {
    return 'Permiso denegado. Actívalo en los ajustes del sitio y pulsa «Volver a detectar».';
  }
  if (!view.permissionReady) {
    return 'Pulsa «Volver a detectar» para conceder permiso al micrófono y ver los nombres reales.';
  }
  if (state.listening && view.zoomAvailableButUnused) {
    return `La captura activa es «${view.inputLabel}», no el Zoom. Pulsa «Usar el Zoom» en el aviso principal.`;
  }
  if (view.zoomDetected) {
    if (view.selectedIsZoom) return 'Zoom G2 Four detectado. Se usará esta entrada.';
    return 'El Zoom está disponible, pero has elegido otra entrada.';
  }
  if (!view.inputs.length) {
    return 'No hay entradas de audio. Conecta el Zoom por USB-C y vuelve a detectar.';
  }
  if (state.platform.isAndroid) {
    return 'Chrome en Android no muestra el nombre USB del Zoom; se usará la entrada predeterminada. Toca el Volca y comprueba el medidor.';
  }
  return 'No se ha encontrado el Zoom. Revisa el cable USB-C o elige otra entrada.';
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */

function setSelectOptions(select, options, value, signature) {
  if (select.dataset.signature !== signature) {
    const fragment = document.createDocumentFragment();
    for (const option of options) {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      if (option.disabled) node.disabled = true;
      fragment.appendChild(node);
    }
    select.replaceChildren(fragment);
    select.dataset.signature = signature;
  }
  const values = options.map((option) => option.value);
  select.value = values.includes(value) ? value : values[0] ?? '';
}

function renderMain(view) {
  const zoomStatus = buildZoomStatus(view);
  const outputStatus = buildOutputStatus(view);
  const banner = buildBanner(view);
  const busy = state.busy || state.starting;
  const primaryDisabled =
    Boolean(state.env.problem) ||
    busy ||
    (!state.listening &&
      view.plan.limitation === 'ios-unsupported' &&
      !state.allowSystemOnUnsupported);

  els.app.dataset.mode = busy ? 'starting' : state.listening ? 'listening' : 'idle';
  els.app.dataset.engine = state.listening && state.metrics ? state.metrics.engine : view.plan.engine;

  // Estado del Zoom
  els.zoomCard.dataset.tone = zoomStatus.tone;
  els.zoomChip.dataset.tone = zoomStatus.tone;
  els.zoomChipText.textContent = zoomStatus.chip;
  els.zoomDetail.textContent = zoomStatus.detail;

  // Cadena
  if (view.plan.sink === 'selected') {
    els.chainOutput.textContent =
      view.selectedOutput && !isBuiltInSpeakerLabel(view.selectedOutput.label) ? 'Salida' : 'Altavoz';
  } else {
    els.chainOutput.textContent = 'Sistema';
  }

  // Botón principal
  let mode = 'start';
  let kicker = 'Escucha en directo';
  let label = 'Iniciar escucha';
  if (busy) {
    mode = 'busy';
    kicker = 'Un momento';
    label = state.busy ? state.busyLabel || 'Buscando…' : state.busyLabel || 'Iniciando…';
  } else if (state.listening) {
    mode = 'stop';
    kicker = 'En directo';
    label = 'Detener escucha';
  }
  els.primaryButton.dataset.mode = mode;
  els.primaryButton.disabled = primaryDisabled;
  els.primaryButton.setAttribute('aria-pressed', String(state.listening));
  els.primaryButton.setAttribute('aria-busy', String(busy));
  els.primaryLabel.textContent = label;
  els.primaryKicker.textContent = kicker;
  els.primaryHint.textContent = buildPrimaryHint(view);

  // Medidor y latencia
  paintLatency(view);
  if (!state.listening) resetMeterDom();

  // Resumen de ruta
  const hasInput = Boolean(view.displayedInput);
  const withoutPrefix = view.inputLabel.replace(
    /^(predeterminad[oa]|default)\s*[-–—:]\s*/i,
    '',
  );
  let shortInput = withoutPrefix.split(/\s*:\s*/)[0] || withoutPrefix;
  if (/^entrada (predeterminada )?del sistema$/i.test(shortInput)) {
    shortInput = 'Predeterminada';
  }
  const inputSummary = hasInput ? shortInput || view.inputLabel : 'Sin entrada';
  els.summaryInput.textContent = inputSummary;
  els.summaryInput.title = hasInput ? view.inputLabel : 'No hay entrada de audio';
  els.summaryInput.dataset.tone = !hasInput
    ? 'bad'
    : view.usingZoom
      ? 'ok'
      : view.zoomDetected
        ? 'warn'
        : state.platform.isAndroid && view.permissionReady
          ? 'warn'
          : '';

  els.summaryOutput.textContent = outputStatus.short;
  els.summaryOutput.title = outputStatus.summary;
  els.summaryOutput.dataset.tone = outputStatus.tone === 'ok' ? 'ok' : outputStatus.tone;

  // Aviso
  if (banner) {
    els.banner.hidden = false;
    els.banner.dataset.tone = banner.tone;
    els.banner.setAttribute('role', banner.tone === 'error' ? 'alert' : 'status');
    els.bannerTitle.textContent = banner.title;
    els.bannerBody.textContent = banner.body;
    const hasAction = Boolean(banner.actionLabel && banner.actionType);
    els.bannerAction.hidden = !hasAction;
    els.bannerAction.textContent = hasAction ? banner.actionLabel : '';
    els.bannerAction.dataset.action = hasAction ? banner.actionType : '';
  } else {
    els.banner.hidden = true;
    els.bannerAction.hidden = true;
    els.bannerAction.dataset.action = '';
  }
  els.banner.dataset.source = banner?.source ?? '';
}

function renderDialog(view) {
  // Permiso
  const permissionMap =
    state.permission === 'granted'
      ? { text: 'Micrófono: concedido', tone: 'ok' }
      : state.permission === 'denied'
        ? { text: 'Micrófono: denegado', tone: 'bad' }
        : state.permission === 'prompt'
          ? { text: 'Micrófono: pendiente', tone: 'idle' }
          : { text: 'Micrófono: desconocido', tone: 'idle' };
  els.permissionPill.textContent = permissionMap.text;
  els.permissionPill.dataset.tone = permissionMap.tone;

  const locked = state.listening || state.starting || state.busy || Boolean(state.env.problem);
  els.rescanButton.disabled = locked || !state.env.hasGetUserMedia;
  els.inputSelect.disabled = locked || !view.inputs.length;
  els.outputSelect.disabled = locked || !view.plan.selectableOutputs.length;
  els.routeSelect.disabled = locked;

  // Entrada
  const inputOptions = view.inputsSorted.length
    ? view.inputsSorted.map((device) => {
        const label = effectiveInputLabel(device);
        const tags = [];
        if (isZoomLabel(device.label) || isZoomLabel(label)) tags.push('Zoom');
        if (isDefaultDeviceId(device.deviceId)) tags.push('Predeterminada');
        return { value: device.deviceId, label: label + (tags.length ? ` · ${tags.join(' · ')}` : '') };
      })
    : [{ value: '', label: 'No hay entradas disponibles', disabled: true }];
  const inputValue =
    (state.listening ? view.displayedInput : view.selectedInput)?.deviceId ?? '';
  setSelectOptions(
    els.inputSelect,
    inputOptions,
    inputValue,
    JSON.stringify([inputOptions, inputValue]),
  );
  els.inputHelp.textContent = genericInputHelp(view);
  els.inputHelp.dataset.tone =
    state.env.problem || state.permission === 'denied'
      ? 'bad'
      : state.listening && view.zoomAvailableButUnused
        ? 'warn'
        : view.zoomDetected && view.usingZoom
          ? 'ok'
          : state.busy
            ? ''
            : view.permissionReady
              ? 'warn'
              : '';

  // Salida
  const concreteOutputs = getSelectableOutputs(view.outputs);
  let outputOptions;
  let outputValue;
  if (concreteOutputs.length) {
    const sorted = sortOutputsForSelect(view.outputs);
    outputOptions = [{ value: 'auto', label: 'Automático · altavoz interno' }];
    for (const device of sorted) {
      const label = deviceLabel(device, 'audiooutput');
      const tags = [];
      if (isBuiltInSpeakerLabel(label) && !isZoomLabel(label)) tags.push('Altavoz interno');
      if (isZoomLabel(label)) tags.push('Zoom');
      outputOptions.push({
        value: device.deviceId,
        label: label + (tags.length ? ` · ${tags.join(' · ')}` : ''),
      });
    }
    outputValue = concreteOutputs.some((device) => device.deviceId === state.savedOutputId)
      ? state.savedOutputId
      : 'auto';
  } else {
    outputOptions = [
      { value: 'system', label: 'Salida del sistema (no seleccionable)', disabled: true },
    ];
    outputValue = 'system';
  }
  setSelectOptions(
    els.outputSelect,
    outputOptions,
    outputValue,
    JSON.stringify([outputOptions, outputValue]),
  );

  const outputStatus = buildOutputStatus(view);
  let outputHelp = outputStatus.detail;
  let outputTone = outputStatus.helperTone;
  if (view.plan.reason === 'system-forced' && concreteOutputs.length) {
    outputHelp = 'Motor forzado a «Salida del sistema»: no se usará el altavoz seleccionado aquí.';
    outputTone = 'warn';
  } else if (
    state.savedOutputId &&
    concreteOutputs.length &&
    !concreteOutputs.some((device) => device.deviceId === state.savedOutputId)
  ) {
    outputHelp = 'La salida guardada ya no está disponible; se usará el altavoz interno automático.';
    outputTone = 'warn';
  }
  els.outputHelp.textContent = outputHelp;
  els.outputHelp.dataset.tone = outputTone;

  // Volumen
  const pct = Math.round(state.volume * 100);
  if (document.activeElement !== els.volumeRange) {
    els.volumeRange.value = String(pct);
  }
  els.volumeValue.textContent = `${pct} %`;
  els.volumeRange.style.setProperty('--fill', `${pct}%`);

  // Motor
  els.routeSelect.value = state.routePref;
  els.routeHelp.textContent = routeExplanation(view.plan) + (locked && state.listening ? ' Detén la escucha para cambiarla.' : '');
  els.routeHelp.dataset.tone = view.plan.limitation === 'none' ? '' : 'warn';

  // Alerta dentro del diálogo
  if (state.error) {
    els.dialogAlert.hidden = false;
    els.dialogAlertTitle.textContent = state.error.title;
    els.dialogAlertBody.textContent = [state.error.message, state.error.hint].filter(Boolean).join(' ');
    const action = errorAction(state.error);
    els.dialogAlertAction.hidden = !action;
    els.dialogAlertAction.textContent = action?.label ?? '';
    els.dialogAlertAction.dataset.action = action?.type ?? '';
  } else {
    els.dialogAlert.hidden = true;
    els.dialogAlertAction.hidden = true;
    els.dialogAlertAction.dataset.action = '';
  }
}

function liveMetrics() {
  if (state.listening) {
    try {
      const current = engine.getMetrics();
      if (current) return current;
    } catch {
      /* sin sesión */
    }
  }
  return state.metrics;
}

function buildReport(view = computeView()) {
  const metrics = liveMetrics();
  const level = state.listening ? engine.getLevel() : null;
  const caps = state.env.capabilities;
  const yesNo = (value) => (value ? 'sí' : 'no');
  const selectedOutputLabel = view.selectedOutput
    ? deviceLabel(view.selectedOutput, 'audiooutput')
    : '—';

  const lines = [
    `SoundRelay ${APP_VERSION}`,
    `Fecha: ${new Date().toISOString()}`,
    `URL: ${window.location.href}`,
    `Contexto seguro: ${yesNo(state.env.secure)}`,
    `Plataforma: ${platformSummary()}`,
    `User-Agent: ${navigator.userAgent}`,
    `APIs: getUserMedia=${yesNo(state.env.hasGetUserMedia)} · AudioContext=${yesNo(state.env.hasAudioContext)} · AudioContext.setSinkId=${yesNo(caps.audioContextSetSinkId)} · HTMLMediaElement.setSinkId=${yesNo(caps.mediaElementSetSinkId)} · selectAudioOutput=${yesNo(caps.selectAudioOutput)} · audioSession=${yesNo(caps.audioSession)}`,
    `Permiso: ${state.permission} · detectado=${yesNo(state.scanned)} · listo=${yesNo(view.permissionReady)}`,
    `Ruta activa: ${describeRoute(view.plan)} (${view.plan.reason})`,
    `Limitación: ${view.plan.limitation}`,
    `Estado: ${state.listening ? 'escuchando' : state.starting ? 'iniciando' : state.busy ? 'buscando' : 'detenido'}`,
    `Zoom detectado: ${yesNo(view.zoomDetected)} · usando Zoom: ${yesNo(view.usingZoom)} · Zoom disponible sin usar=${yesNo(view.zoomAvailableButUnused)}`,
    `Entrada seleccionada: ${view.selectedInput ? view.selectedInputLabel : '—'} [${view.selectedInput?.deviceId ?? '—'}]`,
    `Entrada en uso: ${view.displayedInput ? view.inputLabel : '—'} [${view.displayedInput?.deviceId ?? '—'}] · escuchando=${yesNo(state.listening)}`,
    `Salida seleccionada: ${selectedOutputLabel} [${view.selectedOutput?.deviceId ?? '—'}] · modo=${view.plan.sink}`,
    `AudioContext: ${metrics ? `state=${metrics.contextState} · sampleRate=${metrics.sampleRate} Hz · baseLatency=${formatMs(metrics.baseLatency)} · outputLatency=${formatMs(metrics.outputLatency)}` : 'sin sesión'}`,
    `sinkId: contexto=${metrics?.contextSinkId ?? '—'} · elemento=${metrics?.elementSinkId ?? '—'}`,
    `Pista activa: ${metrics?.trackLabel || '—'} · settings=${metrics?.trackSettings ? JSON.stringify(metrics.trackSettings) : '—'}`,
    `Nivel: ${level ? `${formatDb(level.db)} · pico=${formatDb(level.dbPeak)}` : '—'}`,
    `Error: ${state.error ? `${state.error.title} (${state.error.code}) ${state.error.rawName ?? ''} ${state.error.rawMessage ?? ''}`.trim() : 'ninguno'}`,
    'Dispositivos:',
  ];

  if (!state.devices.length) {
    lines.push('  (ninguno)');
  } else {
    for (const device of state.devices) {
      lines.push(
        `  - ${device.kind} | ${device.label || '(sin etiqueta)'} | ${device.deviceId || '(vacío)'}`,
      );
    }
  }

  return lines.join('\n');
}

function publicDiagnostics() {
  const view = computeView();
  const metrics = liveMetrics();
  return {
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    platform: state.platform,
    env: state.env,
    permission: state.permission,
    scanned: state.scanned,
    permissionReady: view.permissionReady,
    busy: state.busy,
    starting: state.starting,
    listening: state.listening,
    routePref: state.routePref,
    plan: view.plan,
    input: view.displayedInput
      ? {
          deviceId: view.displayedInput.deviceId,
          label: view.inputLabel,
          rawLabel: view.displayedInput.label,
          reason: state.listening ? 'active-session' : view.inputPick.reason,
          isZoom: view.usingZoom,
          active: state.listening,
          selected:
            view.selectedInput && state.listening
              ? {
                  deviceId: view.selectedInput.deviceId,
                  label: view.selectedInputLabel,
                }
              : null,
        }
      : null,
    zoomAvailableButUnused: view.zoomAvailableButUnused,
    output: view.selectedOutput
      ? {
          deviceId: view.selectedOutput.deviceId,
          label: deviceLabel(view.selectedOutput, 'audiooutput'),
          reason: view.outputPick.reason,
          isBuiltIn: isBuiltInSpeakerLabel(view.selectedOutput.label),
        }
      : null,
    zoomDetected: view.zoomDetected,
    usingZoom: view.usingZoom,
    metrics,
    level: state.listening ? engine.getLevel() : null,
    error: state.error,
    devices: state.devices,
    prefs: {
      inputId: state.savedInputId,
      outputId: state.savedOutputId,
      route: state.routePref,
      volume: state.volume,
    },
  };
}

function renderDiagnostics(view = computeView()) {
  els.diagnosticsOutput.textContent = buildReport(view);
}

function render() {
  const view = computeView();
  renderMain(view);
  renderDialog(view);
  renderDiagnostics(view);
  return view;
}

/* ------------------------------------------------------------------ */
/* Medidor                                                             */
/* ------------------------------------------------------------------ */

function initMeter() {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const bar = document.createElement('span');
    bar.className = 'meter__bar';
    if (i >= BAR_COUNT - 3) bar.classList.add('is-hot');
    else if (i >= BAR_COUNT - 8) bar.classList.add('is-warn');
    fragment.appendChild(bar);
  }
  els.levelBars.replaceChildren(fragment);
}

function barsForDb(db) {
  if (!Number.isFinite(db)) return 0;
  return Math.round(clamp((db + 60) / 60, 0, 1) * BAR_COUNT);
}

function paintMeter(db, peakDb) {
  const active = Math.max(barsForDb(db), barsForDb(peakDb));
  const children = els.levelBars.children;
  for (let i = 0; i < children.length; i += 1) {
    children[i].classList.toggle('is-on', i < active);
  }
  els.levelDb.textContent = formatDb(db);
  const clipping = Number.isFinite(peakDb) && peakDb > -0.5;
  els.levelDb.classList.toggle('is-clipping', clipping);
  els.levelDb.title = Number.isFinite(peakDb) ? `Pico: ${formatDb(peakDb)}` : '';
}

function resetMeterDom() {
  paintMeter(-Infinity, -Infinity);
}

function startMeter() {
  stopMeter({ resetDom: false });
  state.meterPeakDb = -90;
  let lastLatencyPaint = performance.now();
  const tick = () => {
    if (!state.listening) return;
    const level = engine.getLevel();
    state.liveLevel = level;
    if (Number.isFinite(level.db) && level.db > state.meterPeakDb) {
      state.meterPeakDb = level.db;
    } else {
      state.meterPeakDb = Math.max(-90, state.meterPeakDb - 0.4);
    }
    paintMeter(level.db, state.meterPeakDb);

    // outputLatency suele estar disponible poco después de arrancar el contexto.
    const now = performance.now();
    if (now - lastLatencyPaint > 600) {
      lastLatencyPaint = now;
      paintLatency(computeView());
    }

    state.meterRaf = requestAnimationFrame(tick);
  };
  tick();
}

function stopMeter({ resetDom = true } = {}) {
  if (state.meterRaf) {
    cancelAnimationFrame(state.meterRaf);
    state.meterRaf = 0;
  }
  state.meterPeakDb = -90;
  state.liveLevel = { db: -Infinity, peak: -Infinity };
  if (resetDom) resetMeterDom();
}

/* ------------------------------------------------------------------ */
/* Acciones                                                            */
/* ------------------------------------------------------------------ */

async function runDetect() {
  if (state.busy || state.starting) return false;
  if (state.env.problem) {
    state.error = describeError(new SoundRelayError(state.env.problem));
    render();
    return false;
  }

  const wasReady = isPermissionReady();
  state.busy = true;
  state.busyLabel = 'Buscando…';
  state.error = null;
  state.notice = '';
  render();

  let ok = false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(buildAudioConstraints(''));
    const probeLabel = stream.getAudioTracks()[0]?.label?.trim() || '';
    for (const track of stream.getTracks()) track.stop();
    state.permission = 'granted';
    state.scanned = true;
    state.notice = wasReady
      ? 'Dispositivos actualizados. Pulsa Iniciar escucha para empezar.'
      : 'Permiso concedido. Pulsa Iniciar escucha para empezar.';
    await refreshDevices();

    // Algunos navegadores (sobre todo Chrome Android) no listan el nombre USB
    // en enumerateDevices, pero sí lo revelan en la pista capturada.
    if (probeLabel && !/^(default|predeterminad[oa]|micr[oó]fono|microphone)$/i.test(probeLabel)) {
      const defaultInput =
        getAudioInputs(state.devices).find((device) => isDefaultDeviceId(device.deviceId)) ??
        getAudioInputs(state.devices)[0];
      state.knownInputLabels[defaultInput ? defaultInput.deviceId : 'default'] = probeLabel;
    }
    ok = true;
  } catch (error) {
    const info = describeError(error, { stage: 'capture', hadExplicitInput: false });
    state.error = info;
    if (info.code === 'PERMISSION_DENIED') state.permission = 'denied';
  } finally {
    state.busy = false;
    state.busyLabel = '';
    render();
    scheduleLabelRefreshes();
  }
  return ok;
}

async function startListening() {
  if (state.starting || state.busy || state.listening) return;
  if (state.env.problem) {
    state.error = describeError(new SoundRelayError(state.env.problem));
    render();
    return;
  }

  state.error = null;
  state.notice = '';
  const view = computeView();
  const plan = view.plan;

  if (plan.limitation === 'ios-unsupported' && !state.allowSystemOnUnsupported) {
    state.error = describeError(new SoundRelayError('OUTPUT_BLOCKED_SYSTEM'));
    render();
    return;
  }

  if (!view.selectedInput) {
    state.error = describeError(new SoundRelayError('NO_INPUT'));
    render();
    return;
  }

  if (plan.sink === 'selected' && !view.selectedOutput && !plan.needsOutputPicker) {
    state.error = describeError(new SoundRelayError('OUTPUT_NOT_SELECTED'));
    render();
    if (!els.dialog.open) openSettings({ focus: 'output-select' });
    return;
  }

  let chosenOutput = view.selectedOutput;

  // Firefox exige selectAudioOutput() para autorizar una salida no predeterminada.
  // Se llama antes que cualquier otro await para no perder el gesto del usuario.
  const alreadyAuthorized = Boolean(
    chosenOutput && state.outputAuthorized.has(chosenOutput.deviceId),
  );
  if (
    plan.needsOutputPicker &&
    typeof navigator.mediaDevices.selectAudioOutput === 'function' &&
    !alreadyAuthorized
  ) {
    try {
      const picked = await navigator.mediaDevices.selectAudioOutput();
      if (!picked?.deviceId) {
        throw new SoundRelayError('OUTPUT_NOT_SELECTED', 'No has elegido ningún altavoz.');
      }
      chosenOutput = picked;
      state.savedOutputId = picked.deviceId;
      state.outputAuthorized.add(picked.deviceId);
      savePrefs();
    } catch (error) {
      if (error?.name === 'NotFoundError' || error?.name === 'AbortError') {
        state.notice = 'No se ha elegido altavoz. Pulsa Iniciar escucha para volver a intentarlo.';
      } else if (error instanceof SoundRelayError || isSoundRelayError(error)) {
        state.error = describeError(error);
      } else {
        state.error = describeError(error, { stage: 'output' });
      }
      render();
      return;
    }
  }

  const outputId = plan.sink === 'selected' && chosenOutput ? chosenOutput.deviceId : '';
  const outputLabel =
    plan.sink === 'selected' && chosenOutput
      ? deviceLabel(chosenOutput, 'audiooutput')
      : 'Salida del sistema';

  state.starting = true;
  state.busyLabel = 'Iniciando…';
  state.error = null;
  render();

  // El candado se pide ya, pero no se espera antes de engine.start(): en la
  // ruta <audio> el gesto del usuario debe seguir vivo para setSinkId/play.
  const sessionLock = acquireSessionLock();
  let lockSettled = false;

  try {
    const result = await engine.start({
      engine: plan.engine,
      sink: plan.sink,
      inputId: view.selectedInput.deviceId,
      inputLabel: view.inputLabel,
      outputId,
      outputLabel,
      volume: state.volume,
    });
    const locked = await sessionLock;
    lockSettled = true;
    if (!locked) {
      await engine.stop();
      throw new SoundRelayError('ALREADY_LISTENING');
    }
    state.session = result;
    state.metrics = result.metrics;
    state.listening = true;
    state.activeInputId = view.selectedInput.deviceId;
    if (result.trackLabel && result.trackLabel.trim()) {
      state.knownInputLabels[view.selectedInput.deviceId] = result.trackLabel.trim();
    }
    state.notice = '';
    state.liveLevel = { db: -Infinity, peak: -Infinity };
    startMeter();
  } catch (error) {
    if (!lockSettled) {
      sessionLock
        .then((locked) => {
          if (locked) releaseHeldSessionLock();
        })
        .catch(() => {});
    }
    const hadExplicitInput = Boolean(
      view.selectedInput.deviceId && !isDefaultDeviceId(view.selectedInput.deviceId),
    );
    state.error =
      error instanceof SoundRelayError || isSoundRelayError(error)
        ? describeError(error)
        : describeError(error, { stage: 'capture', hadExplicitInput });
    if (state.error.code === 'PERMISSION_DENIED') state.permission = 'denied';
    if (state.error.code === 'OUTPUT_ROUTE_FAILED' && outputId) {
      state.outputAuthorized.delete(outputId);
    }
    state.listening = false;
    state.session = null;
    state.metrics = null;
    state.activeInputId = '';
  } finally {
    state.starting = false;
    state.busyLabel = '';
    render();
  }
}

async function stopListening({ reason = 'user' } = {}) {
  stopMeter();
  await engine.stop();
  releaseHeldSessionLock();
  state.listening = false;
  state.session = null;
  state.metrics = null;
  state.activeInputId = '';

  switch (reason) {
    case 'unexpected-track-ended':
      state.error = describeError(new SoundRelayError('INPUT_DISCONNECTED'));
      break;
    case 'unexpected-context-closed':
      state.error = describeError(
        new SoundRelayError('AUDIO_SUSPENDED', 'El sistema ha detenido el audio inesperadamente.'),
      );
      break;
    case 'input-disconnected':
      state.error = describeError(new SoundRelayError('INPUT_DISCONNECTED'));
      break;
    case 'interrupted':
      state.error = describeError(
        new SoundRelayError('AUDIO_SUSPENDED', 'El sistema ha pausado el audio al volver a la app.'),
      );
      break;
    default:
      state.notice = '';
  }
  render();
}

async function handlePrimaryClick() {
  if (state.busy || state.starting) return;
  if (state.listening) {
    await stopListening({ reason: 'user' });
    return;
  }
  if (state.env.problem) {
    state.error = describeError(new SoundRelayError(state.env.problem));
    render();
    return;
  }
  if (!isPermissionReady()) {
    await runDetect();
    return;
  }
  await startListening();
}

async function handleUnexpectedEnd(reason) {
  if (!state.listening) return;
  await stopListening({
    reason: reason === 'track-ended' ? 'unexpected-track-ended' : 'unexpected-context-closed',
  });
}

async function handleBannerAction(type, { fromDialog = false } = {}) {
  switch (type) {
    case 'guide':
      openSettings({ openGuide: true });
      break;
    case 'settings':
      openSettings({ focus: 'output-select' });
      break;
    case 'allow-system':
      state.allowSystemOnUnsupported = true;
      if (state.error?.code === 'OUTPUT_BLOCKED_SYSTEM') state.error = null;
      state.notice = 'Salida del sistema permitida. Pulsa Iniciar escucha para probar.';
      render();
      break;
    case 'retry-detect':
      state.error = null;
      await runDetect();
      break;
    case 'retry-start':
      state.error = null;
      if (fromDialog) closeSettings();
      if (!isPermissionReady()) await runDetect();
      else await startListening();
      break;
    case 'use-zoom': {
      const zoomInput = getAudioInputs(state.devices).find(
        (device) =>
          isZoomLabel(device.label) || isZoomLabel(state.knownInputLabels[device.deviceId] || ''),
      );
      if (!zoomInput) {
        await refreshDevices();
        render();
        break;
      }
      state.savedInputId = zoomInput.deviceId;
      state.error = null;
      savePrefs();
      if (state.listening) {
        await stopListening({ reason: 'switch-input' });
      }
      state.notice = 'Entrada cambiada al Zoom. Pulsa Iniciar escucha para empezar.';
      render();
      break;
    }
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Diálogo                                                             */
/* ------------------------------------------------------------------ */

function openSettings({ focus = null, openGuide = false } = {}) {
  if (!els.dialog.open) {
    if (typeof els.dialog.showModal === 'function') els.dialog.showModal();
    else els.dialog.setAttribute('open', '');
    document.body.classList.add('modal-open');
  }
  if (openGuide) els.guideDetails.open = true;
  render();
  if (openGuide) {
    requestAnimationFrame(() => {
      els.guideDetails.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }
  if (focus) {
    requestAnimationFrame(() => {
      const target = $(focus);
      if (target && !target.disabled) target.focus();
    });
  }
}

function closeSettings() {
  if (!els.dialog.open) return;
  if (typeof els.dialog.close === 'function') els.dialog.close();
  else els.dialog.removeAttribute('open');
  handleDialogClosed();
}

function handleDialogClosed() {
  document.body.classList.remove('modal-open');
  els.copyStatus.textContent = '';
  els.copyDiagnostics.textContent = 'Copiar informe';
}

async function copyDiagnostics() {
  const report = buildReport(computeView());
  let copied = false;
  try {
    if (navigator.clipboard?.writeText && state.env.secure) {
      await navigator.clipboard.writeText(report);
      copied = true;
    }
  } catch {
    copied = false;
  }

  if (!copied) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = report;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-1000px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      copied = document.execCommand('copy');
      textarea.remove();
    } catch {
      copied = false;
    }
  }

  els.copyStatus.textContent = copied
    ? 'Informe copiado al portapapeles.'
    : 'No se pudo copiar. Selecciona el texto del diagnóstico y cópialo a mano.';
  els.copyDiagnostics.textContent = copied ? 'Copiado ✓' : 'Copiar informe';
  window.setTimeout(() => {
    els.copyDiagnostics.textContent = 'Copiar informe';
  }, 2000);
}

function resetPreferences() {
  state.savedInputId = '';
  state.savedOutputId = '';
  state.routePref = 'auto';
  state.volume = 1;
  state.allowSystemOnUnsupported = false;
  state.error = null;
  state.notice = 'Ajustes restablecidos.';
  engine.setVolume(1);
  savePrefs();
  render();
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function bindEvents() {
  els.primaryButton.addEventListener('click', () => {
    void handlePrimaryClick();
  });

  els.openSettings.addEventListener('click', () => openSettings());
  els.closeSettings.addEventListener('click', closeSettings);
  els.closeSettingsFooter.addEventListener('click', closeSettings);

  els.dialog.addEventListener('close', handleDialogClosed);
  els.dialog.addEventListener('cancel', () => {
    // El evento cancel cierra el diálogo de forma nativa; limpiamos al cerrar.
    window.setTimeout(handleDialogClosed, 0);
  });
  els.dialog.addEventListener('click', (event) => {
    if (event.target === els.dialog) closeSettings();
  });

  els.inputSelect.addEventListener('change', () => {
    state.savedInputId = els.inputSelect.value;
    state.error = null;
    state.notice = '';
    savePrefs();
    render();
  });

  els.outputSelect.addEventListener('change', () => {
    const value = els.outputSelect.value;
    state.savedOutputId = value === 'auto' || value === 'system' ? '' : value;
    if (value !== 'auto' && value !== 'system' && state.routePref === 'system') {
      state.routePref = 'auto';
    }
    state.error = null;
    state.notice = '';
    savePrefs();
    render();
  });

  els.routeSelect.addEventListener('change', () => {
    state.routePref = ROUTE_VALUES.includes(els.routeSelect.value) ? els.routeSelect.value : 'auto';
    state.error = null;
    state.notice = '';
    savePrefs();
    render();
  });

  els.volumeRange.addEventListener('input', () => {
    const pct = clamp(Number(els.volumeRange.value), 0, 100);
    state.volume = pct / 100;
    engine.setVolume(state.volume);
    els.volumeValue.textContent = `${Math.round(pct)} %`;
    els.volumeRange.style.setProperty('--fill', `${pct}%`);
    savePrefs();
  });

  els.rescanButton.addEventListener('click', () => {
    if (state.listening || state.starting || state.busy) return;
    state.error = null;
    void runDetect();
  });

  els.bannerAction.addEventListener('click', () => {
    const type = els.bannerAction.dataset.action;
    if (type) void handleBannerAction(type, { fromDialog: false });
  });

  els.dialogAlertAction.addEventListener('click', () => {
    const type = els.dialogAlertAction.dataset.action;
    if (type) void handleBannerAction(type, { fromDialog: true });
  });

  els.copyDiagnostics.addEventListener('click', () => {
    void copyDiagnostics();
  });

  els.resetPrefs.addEventListener('click', resetPreferences);

  if (state.env.hasMediaDevices) {
    navigator.mediaDevices.addEventListener?.('devicechange', handleDeviceChange);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !state.listening) return;
    void (async () => {
      const ctxState = await engine.resume();
      if (ctxState !== 'running') {
        await stopListening({ reason: 'interrupted' });
      } else {
        render();
      }
    })();
  });

  window.addEventListener('pagehide', () => {
    stopMeter({ resetDom: false });
    releaseHeldSessionLock();
    void engine.stop();
  });

  window.addEventListener('pageshow', () => {
    // Si la página vuelve de la caché de navegación, la escucha ya se detuvo.
    if (state.listening && !engine.active) {
      releaseHeldSessionLock();
      stopMeter();
      state.listening = false;
      state.session = null;
      state.metrics = null;
      state.activeInputId = '';
      render();
    }
  });
}

function initMeterAndGuide() {
  initMeter();
  const guide = getGuideSteps(state.platform);
  els.guideTitle.textContent = guide.title;
  const fragment = document.createDocumentFragment();
  for (const step of guide.steps) {
    const item = document.createElement('li');
    item.textContent = step;
    fragment.appendChild(item);
  }
  els.guideList.replaceChildren(fragment);
}

async function boot() {
  bindEvents();
  initMeterAndGuide();

  if (state.env.problem) {
    state.error = describeError(new SoundRelayError(state.env.problem));
  }

  await refreshDevices();
  render();
  await initPermission();
  render();
}

window.soundrelayDiagnostics = publicDiagnostics;

boot().catch((error) => {
  console.error('SoundRelay: error de arranque', error);
  state.error = describeError(error);
  render();
});
