/**
 * SoundRelay — interfaz única de panel, sin ventanas modales.
 * Todo ocurre en el navegador: captura de la entrada USB, ruta al altavoz y
 * medidor de nivel. No hay red, backend ni almacenamiento de audio.
 */
import {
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
  getLimitationCopy,
  isSoundRelayError,
} from './messages.js';

const APP_VERSION = '0.2.2';
const STORAGE_KEY = 'soundrelay.prefs.v2';
const ROUTE_VALUES = ['auto', 'direct', 'element', 'system'];
const BAR_COUNT = 16;
const MAX_VOLUME_PCT = 400; // 4× = +12 dB
const SESSION_LOCK_NAME = 'soundrelay:listening';

const $ = (id) => document.getElementById(id);

const els = {
  statusBlock: $('zoom-status'),
  zoomLed: $('zoom-led'),
  zoomChipText: $('zoom-chip-text'),
  zoomDetail: $('zoom-detail'),
  inputSelect: $('input-select'),
  outputSelect: $('output-select'),
  volumeRange: $('volume-range'),
  volumeValue: $('volume-value'),
  primaryButton: $('primary-button'),
  primaryLabel: $('primary-label'),
  primaryCaption: $('primary-caption'),
  levelBars: $('level-bars'),
  levelDb: $('level-db'),
  latencyValue: $('latency-value'),
  banner: $('banner'),
  bannerTitle: $('banner-title'),
  bannerBody: $('banner-body'),
  bannerAction: $('banner-action'),
  debugPanel: $('debug-panel'),
  debugOutput: $('debug-output'),
  debugCopy: $('debug-copy'),
};

const DEBUG = (() => {
  try {
    return new URLSearchParams(window.location.search).has('debug');
  } catch {
    return false;
  }
})();

/* ------------------------------------------------------------------ */
/* Estado                                                              */
/* ------------------------------------------------------------------ */

const platform = detectPlatform({
  userAgent: navigator.userAgent,
  platform: navigator.platform ?? '',
  maxTouchPoints: navigator.maxTouchPoints ?? 0,
  uaDataPlatform: navigator.userAgentData?.platform ?? '',
  uaDataMobile:
    typeof navigator.userAgentData?.mobile === 'boolean' ? navigator.userAgentData.mobile : null,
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
  starting: false,
  listening: false,
  session: null,
  metrics: null,
  knownInputLabels: {},
  outputAuthorized: new Set(),
  activeInputId: '',
  savedInputId: prefs.inputId,
  savedOutputId: prefs.outputId,
  volume: prefs.volume,
  routePref: prefs.route,
  allowSystemOnUnsupported: false,
  error: null,
  liveLevel: { db: -Infinity, peak: -Infinity },
  meterPeakDb: -90,
  meterRaf: 0,
};

const engine = new SoundRelayEngine({
  onEnded: ({ reason }) => {
    void handleUnexpectedEnd(reason);
  },
  onStateChange: ({ state: ctxState }) => {
    if (!state.listening) return;
    if (ctxState === 'interrupted') {
      state.liveLevel = { db: -Infinity, peak: -Infinity };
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
  const result = { inputId: '', outputId: '', volume: 1, route: 'auto' };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.inputId === 'string') result.inputId = parsed.inputId;
        if (typeof parsed.outputId === 'string') result.outputId = parsed.outputId;
        if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
          result.volume = clamp(parsed.volume, 0, MAX_VOLUME_PCT / 100);
        }
      }
    }
  } catch {
    /* localStorage no disponible o JSON corrupto */
  }

  // Solo para pruebas: ?route=element | direct | system
  try {
    const routeParam = new URLSearchParams(window.location.search).get('route');
    if (ROUTE_VALUES.includes(routeParam)) result.route = routeParam;
  } catch {
    /* sin query string */
  }

  return result;
}

function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        inputId: state.savedInputId,
        outputId: state.savedOutputId,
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
let releaseSessionLock = null;

/** Evita que dos pestañas capturen a la vez (por ejemplo, Zoom y micrófono). */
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
    /* Permissions API no disponible para "microphone" */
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
  if (known && (!label || /^(predeterminad[oa]|default)\b/i.test(label))) return known;
  return label || known || deviceLabel(device, 'audioinput');
}

function shortInputLabel(label) {
  const text = String(label || '').trim();
  const withoutPrefix = text.replace(/^(predeterminad[oa]|default)\s*[-–—:]\s*/i, '');
  let short = withoutPrefix.split(/\s*:\s*/)[0] || withoutPrefix;
  if (/^entrada (predeterminada )?del sistema$/i.test(short)) short = 'Predeterminada';
  return short || text || '—';
}

function findZoomInput() {
  return getAudioInputs(state.devices).find(
    (device) =>
      isZoomLabel(device.label) || isZoomLabel(state.knownInputLabels[device.deviceId] || ''),
  );
}

function computeView() {
  const inputs = getAudioInputs(state.devices);
  const outputs = getAudioOutputs(state.devices);
  const inputPick = pickInputDevice(inputs, state.savedInputId);
  const selectedInput = inputPick.device;
  const selectedInputLabel = effectiveInputLabel(selectedInput);
  const activeTrackLabel = state.listening ? state.session?.trackLabel || '' : '';

  // Mientras se escucha manda la sesión activa, no lo que el selector elegiría ahora.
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

  const zoomDetected =
    inputs.some(
      (device) =>
        isZoomLabel(device.label) || isZoomLabel(state.knownInputLabels[device.deviceId] || ''),
    ) || isZoomLabel(activeTrackLabel);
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

  const preferred = state.savedOutputId === 'system' ? 'system' : state.routePref;
  const plan = planAudioRoute({
    capabilities: state.env.capabilities,
    outputs,
    platform: state.platform,
    preferred,
  });

  // En escritorio, antes de conceder permiso el navegador no enumera salidas.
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
      ? pickOutputDevice(outputs, state.savedOutputId === 'system' ? '' : state.savedOutputId)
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
    zoomAvailableButUnused: zoomDetected && !usingZoom,
    plan,
    outputPick,
    selectedOutput,
    permissionReady: isPermissionReady(),
  };
}

/* ------------------------------------------------------------------ */
/* Textos breves                                                       */
/* ------------------------------------------------------------------ */

function formatSampleRate(hz) {
  const value = Number(hz);
  if (!Number.isFinite(value) || value <= 0) return '';
  const khz = value / 1000;
  const text = Number.isInteger(khz) ? String(khz) : khz.toFixed(1).replace('.', ',');
  return `${text} kHz`;
}

function formatDb(db) {
  if (!Number.isFinite(db) || db <= -90) return '— dBFS';
  if (db < -60) return '< −60 dBFS';
  return `${db.toFixed(1).replace('.', ',').replace('-', '−')} dBFS`;
}

function formatMs(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  return `${(seconds * 1000).toFixed(1).replace('.', ',')} ms`;
}

function platformSummary() {
  const p = state.platform;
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

function buildStatus(view) {
  const { inputs, inputLabel, zoomDetected, usingZoom, permissionReady } = view;

  if (state.env.problem) {
    return {
      chip: 'No disponible',
      tone: 'bad',
      detail:
        state.env.problem === 'INSECURE_CONTEXT'
          ? 'Abre la app por HTTPS o en localhost.'
          : 'Navegador no compatible.',
    };
  }

  if (state.busy) return { chip: 'Buscando', tone: 'idle', detail: 'Buscando entradas…' };
  if (state.starting) return { chip: 'Iniciando', tone: 'warn', detail: 'Abriendo audio…' };

  if (state.listening) {
    if (usingZoom) {
      const metrics = liveMetrics();
      const settings = metrics?.trackSettings || {};
      const parts = [];
      if (settings.sampleRate) parts.push(formatSampleRate(settings.sampleRate));
      if (settings.channelCount) {
        parts.push(
          `${settings.channelCount} ${Number(settings.channelCount) === 1 ? 'canal' : 'canales'}`,
        );
      }
      return {
        chip: 'Escuchando',
        tone: 'live',
        detail: parts.length ? `En directo · ${parts.join(' · ')}` : 'En directo.',
      };
    }
    return {
      chip: 'Escuchando',
      tone: 'warn',
      detail: `Entrada activa: «${shortInputLabel(inputLabel)}».`,
    };
  }

  if (state.permission === 'denied') {
    return { chip: 'Sin acceso', tone: 'bad', detail: 'Activa el micrófono en el navegador.' };
  }

  if (!inputs.length) {
    return permissionReady
      ? { chip: 'No detectado', tone: 'bad', detail: 'Conecta el Zoom por USB-C.' }
      : { chip: 'Sin detectar', tone: 'idle', detail: 'Pulsa PLAY para detectar el Zoom.' };
  }

  if (zoomDetected) {
    if (!usingZoom) return { chip: 'Detectado', tone: 'ok', detail: 'Otra entrada seleccionada.' };
    if (view.plan.sink === 'selected' && !view.selectedOutput && !view.plan.needsOutputPicker) {
      return { chip: 'Detectado', tone: 'ok', detail: 'Elige una salida.' };
    }
    if (view.plan.limitation === 'ios-unsupported' && !state.allowSystemOnUnsupported) {
      return { chip: 'Detectado', tone: 'ok', detail: 'Altavoz interno no disponible.' };
    }
    return { chip: 'Detectado', tone: 'ok', detail: 'Listo para escuchar.' };
  }

  if (!permissionReady) {
    return { chip: 'Sin detectar', tone: 'idle', detail: 'Pulsa PLAY para detectar el Zoom.' };
  }

  if (state.platform.isAndroid) {
    return { chip: 'No identificado', tone: 'warn', detail: 'Se usará la entrada predeterminada.' };
  }

  const hasNamedInputs = inputs.some(
    (device) => !isDefaultDeviceId(device.deviceId) && device.label.trim().length > 0,
  );
  if (hasNamedInputs) {
    return { chip: 'No detectado', tone: 'bad', detail: 'Conecta el Zoom por USB-C.' };
  }

  return { chip: 'No identificado', tone: 'warn', detail: 'Se usará la entrada predeterminada.' };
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
      return { type: 'focus-output', label: 'Elegir salida' };
    case 'OUTPUT_ROUTE_FAILED':
    case 'AUDIO_SUSPENDED':
    case 'PLAYBACK_FAILED':
    case 'TRACK_ENDED':
    case 'ALREADY_LISTENING':
      return { type: 'retry-start', label: 'Reintentar' };
    case 'OUTPUT_BLOCKED_SYSTEM':
      return { type: 'allow-system', label: 'Probar igualmente' };
    case 'OUTPUT_NOT_AVAILABLE':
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
    };
  }

  const limitationCopy = getLimitationCopy(view.plan.limitation, {
    platform: state.platform,
    permission: state.permission,
  });
  const iosSystemAllowed =
    view.plan.limitation === 'ios-unsupported' && state.allowSystemOnUnsupported;

  if (limitationCopy && limitationCopy.severity === 'error' && !iosSystemAllowed) {
    return {
      tone: 'error',
      title: limitationCopy.title,
      body: limitationCopy.body,
      actionLabel: limitationCopy.actionLabel ?? '',
      actionType: limitationCopy.action ?? '',
    };
  }

  if (view.zoomAvailableButUnused && !state.busy && !state.starting) {
    return {
      tone: 'warning',
      title: state.listening ? 'Estás usando otra entrada' : 'El Zoom está disponible',
      body: state.listening
        ? `La captura activa es «${shortInputLabel(view.inputLabel)}».`
        : `Está seleccionada «${shortInputLabel(view.inputLabel)}».`,
      actionLabel: 'Usar el Zoom',
      actionType: 'use-zoom',
    };
  }

  if (iosSystemAllowed) {
    return {
      tone: 'warning',
      title: 'Salida del sistema',
      body: 'Este Safari no puede usar el altavoz interno.',
      actionLabel: '',
      actionType: '',
    };
  }

  // Si el usuario elige expresamente «Salida del sistema», no es un aviso.
  if (view.plan.reason === 'system-forced' && view.plan.limitation !== 'android-system') {
    return null;
  }

  if (!limitationCopy) return null;

  return {
    tone: limitationCopy.severity === 'error' ? 'error' : 'warning',
    title: limitationCopy.title,
    body: limitationCopy.body,
    actionLabel: limitationCopy.actionLabel ?? '',
    actionType: limitationCopy.action ?? '',
  };
}

function getLatencyView(view) {
  const metrics = liveMetrics();
  const engineKind = state.listening && metrics ? metrics.engine : view.plan.engine;

  if (!state.listening || !metrics) {
    return engineKind === 'element'
      ? { value: 'Indirecta', title: 'Ruta con elemento <audio>.' }
      : { value: 'Directa', title: 'Web Audio directo.' };
  }

  if (metrics.engine === 'direct') {
    const base = Number.isFinite(metrics.baseLatency) ? metrics.baseLatency : 0;
    const output = Number.isFinite(metrics.outputLatency) ? metrics.outputLatency : 0;
    if (base + output > 0) {
      const ms = Math.max(1, Math.round((base + output) * 1000));
      return {
        value: `≈ ${ms} ms`,
        title: `Estimación del navegador (búfer + salida). No incluye USB, Zoom ni altavoz.`,
      };
    }
    return { value: 'Directa', title: 'El navegador no publica cifras de latencia.' };
  }

  return { value: 'Indirecta', title: 'Ruta con elemento <audio>.' };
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

function renderStatus(view) {
  const status = buildStatus(view);
  els.statusBlock.dataset.tone = status.tone;
  els.zoomLed.dataset.tone = status.tone;
  els.zoomChipText.textContent = status.chip;
  els.zoomDetail.textContent = status.detail;
}

function renderSelects(view) {
  const locked = state.listening || state.starting || state.busy || Boolean(state.env.problem);

  // Entrada
  const sortedInputs = view.inputsSorted;
  const inputOptions = sortedInputs.length
    ? sortedInputs.map((device) => ({
        value: device.deviceId,
        label: effectiveInputLabel(device),
      }))
    : [{ value: '', label: 'Sin entradas', disabled: true }];
  const activeValue =
    (state.listening ? view.displayedInput : view.selectedInput)?.deviceId ?? '';
  setSelectOptions(
    els.inputSelect,
    inputOptions,
    activeValue,
    JSON.stringify([inputOptions, activeValue]),
  );
  els.inputSelect.disabled = locked || sortedInputs.length === 0;

  // Salida
  const concrete = getSelectableOutputs(view.outputs);
  let outputOptions;
  let outputValue;
  if (concrete.length) {
    outputOptions = [
      { value: 'auto', label: 'Automático · altavoz interno' },
      ...sortOutputsForSelect(view.outputs).map((device) => ({
        value: device.deviceId,
        label: deviceLabel(device, 'audiooutput'),
      })),
      { value: 'system', label: 'Salida del sistema' },
    ];
    outputValue =
      state.savedOutputId === 'system'
        ? 'system'
        : concrete.some((device) => device.deviceId === state.savedOutputId)
          ? state.savedOutputId
          : 'auto';
  } else {
    outputOptions = [{ value: 'system', label: 'Salida del sistema' }];
    outputValue = 'system';
  }
  setSelectOptions(
    els.outputSelect,
    outputOptions,
    outputValue,
    JSON.stringify([outputOptions, outputValue]),
  );
  els.outputSelect.disabled = locked || concrete.length === 0;
}

function formatGainDb(volume) {
  if (!(volume > 0)) return '−∞ dB';
  const db = 20 * Math.log10(volume);
  return `${db >= 0 ? '+' : '−'}${Math.abs(db).toFixed(1).replace('.', ',')} dB`;
}

function paintVolume() {
  const pct = Math.round(state.volume * 100);
  if (document.activeElement !== els.volumeRange) {
    els.volumeRange.value = String(pct);
  }
  els.volumeValue.textContent = `${pct} %`;
  els.volumeValue.dataset.boost = String(pct > 100);
  els.volumeRange.style.setProperty('--fill', `${(pct / MAX_VOLUME_PCT) * 100}%`);
  els.volumeRange.setAttribute(
    'aria-valuetext',
    state.volume > 0 ? `${pct} % (${formatGainDb(state.volume)})` : '0 % (silencio)',
  );
}

function renderTransport(view) {
  const busy = state.busy || state.starting;
  const disabled =
    Boolean(state.env.problem) ||
    busy ||
    (!state.listening &&
      view.plan.limitation === 'ios-unsupported' &&
      !state.allowSystemOnUnsupported);

  let mode = 'start';
  let label = 'PLAY';
  let caption = 'Escuchar';
  let ariaLabel = 'Iniciar escucha';

  if (busy) {
    mode = 'busy';
    label = '···';
    caption = 'Un momento';
    ariaLabel = state.busy ? 'Buscando dispositivos' : 'Iniciando escucha';
  } else if (state.listening) {
    mode = 'stop';
    label = 'STOP';
    caption = 'En directo';
    ariaLabel = 'Detener escucha';
  }

  els.primaryButton.dataset.mode = mode;
  els.primaryButton.disabled = disabled;
  // El nombre accesible incluye el texto visible (PLAY/STOP) para cumplir WCAG 2.5.3.
  els.primaryButton.setAttribute('aria-label', `${label} · ${ariaLabel}`);
  els.primaryButton.setAttribute('aria-pressed', String(state.listening));
  els.primaryButton.setAttribute('aria-busy', String(busy));
  els.primaryLabel.textContent = label;
  els.primaryCaption.textContent = caption;
}

function renderBanner(view) {
  const banner = buildBanner(view);
  if (!banner) {
    els.banner.hidden = true;
    els.bannerAction.hidden = true;
    els.bannerAction.dataset.action = '';
    return;
  }
  els.banner.hidden = false;
  els.banner.dataset.tone = banner.tone;
  els.banner.setAttribute('role', banner.tone === 'error' ? 'alert' : 'status');
  els.bannerTitle.textContent = banner.title;
  els.bannerBody.textContent = banner.body;
  const hasAction = Boolean(banner.actionLabel && banner.actionType);
  els.bannerAction.hidden = !hasAction;
  els.bannerAction.textContent = hasAction ? banner.actionLabel : '';
  els.bannerAction.dataset.action = hasAction ? banner.actionType : '';
}

function paintLatency(view) {
  const latency = getLatencyView(view);
  els.latencyValue.textContent = latency.value;
  els.latencyValue.title = latency.title;
}

function buildDebugReport(view = computeView()) {
  const metrics = liveMetrics();
  const level = state.listening ? engine.getLevel() : null;
  const caps = state.env.capabilities;
  const yesNo = (value) => (value ? 'sí' : 'no');
  const outputText =
    view.plan.sink === 'system'
      ? 'sistema'
      : view.selectedOutput
        ? `${deviceLabel(view.selectedOutput, 'audiooutput')} [${view.selectedOutput.deviceId}]`
        : 'sin reconocer';
  const errorText = state.error
    ? `${state.error.code} (${state.error.rawName ?? ''} ${state.error.rawMessage ?? ''})`.trim()
    : 'ninguno';
  const lines = [
    `SoundRelay ${APP_VERSION} · ${platformSummary()}`,
    `URL: ${window.location.href}`,
    `Permiso: ${state.permission} · detectado=${yesNo(state.scanned)} · listo=${yesNo(view.permissionReady)}`,
    `Estado: ${state.listening ? 'escuchando' : state.starting ? 'iniciando' : state.busy ? 'buscando' : 'detenido'} · error=${errorText}`,
    `APIs: getUserMedia=${yesNo(state.env.hasGetUserMedia)} · AudioContext=${yesNo(state.env.hasAudioContext)} · ctx.setSinkId=${yesNo(caps.audioContextSetSinkId)} · audio.setSinkId=${yesNo(caps.mediaElementSetSinkId)} · selectAudioOutput=${yesNo(caps.selectAudioOutput)} · audioSession=${yesNo(caps.audioSession)}`,
    `Ruta: ${view.plan.engine} + ${view.plan.sink} (${view.plan.reason}) · limitación=${view.plan.limitation} · salidas concretas=${view.plan.selectableOutputs.length}`,
    `Entrada seleccionada: ${view.selectedInput ? `${view.selectedInputLabel} [${view.selectedInput.deviceId}]` : '—'}`,
    `Entrada activa: ${view.displayedInput ? `${view.inputLabel} [${view.displayedInput.deviceId}]` : '—'} · usandoZoom=${yesNo(view.usingZoom)}`,
    `Salida: ${outputText} · preferencia=${state.savedOutputId || 'auto'}`,
    `Volumen: ${Math.round(state.volume * 100)} % (${formatGainDb(state.volume)})`,
    `AudioContext: ${metrics ? `state=${metrics.contextState} · sampleRate=${metrics.sampleRate} · baseLatency=${formatMs(metrics.baseLatency)} · outputLatency=${formatMs(metrics.outputLatency)}` : 'sin sesión'}`,
    `sinkId: contexto=${metrics?.contextSinkId ?? '—'} · elemento=${metrics?.elementSinkId ?? '—'} · elementPaused=${metrics?.elementPaused ?? '—'}`,
    `Pista: ${metrics?.trackLabel || '—'} · settings=${metrics?.trackSettings ? JSON.stringify(metrics.trackSettings) : '—'}`,
    `Nivel: ${level ? `${formatDb(level.db)} · pico=${formatDb(level.dbPeak)}` : '—'}`,
    'Dispositivos:',
  ];
  for (const device of state.devices) {
    lines.push(
      `  ${device.kind} | ${device.label || '(sin etiqueta)'} | ${device.deviceId || '(vacío)'}`,
    );
  }
  return lines.join('\n');
}

function paintDebug(view = computeView()) {
  if (!DEBUG) return;
  els.debugOutput.textContent = buildDebugReport(view);
}

function render() {
  const view = computeView();
  renderStatus(view);
  renderSelects(view);
  paintVolume();
  renderTransport(view);
  renderBanner(view);
  paintLatency(view);
  paintDebug(view);
  if (!state.listening) resetMeterDom();
  return view;
}

/* ------------------------------------------------------------------ */
/* Medidor (16 LEDs)                                                   */
/* ------------------------------------------------------------------ */

function initMeter() {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const led = document.createElement('span');
    led.className = 'meter__led';
    if (i >= BAR_COUNT - 3) led.classList.add('is-hot');
    fragment.appendChild(led);
  }
  els.levelBars.replaceChildren(fragment);
}

function ledsForDb(db) {
  if (!Number.isFinite(db)) return 0;
  return Math.round(clamp((db + 60) / 60, 0, 1) * BAR_COUNT);
}

function paintMeter(db, peakDb) {
  const active = Math.max(ledsForDb(db), ledsForDb(peakDb));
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

    const now = performance.now();
    if (now - lastLatencyPaint > 600) {
      lastLatencyPaint = now;
      const view = computeView();
      paintLatency(view);
      paintDebug(view);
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
/* Diagnóstico para pruebas y soporte                                  */
/* ------------------------------------------------------------------ */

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
    zoomAvailableButUnused: view.zoomAvailableButUnused,
    metrics,
    level: state.listening ? engine.getLevel() : null,
    error: state.error,
    devices: state.devices,
    prefs: {
      inputId: state.savedInputId,
      outputId: state.savedOutputId,
      volume: state.volume,
      route: state.routePref,
    },
  };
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

  state.busy = true;
  state.error = null;
  render();

  let ok = false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(buildAudioConstraints(''));
    const probeLabel = stream.getAudioTracks()[0]?.label?.trim() || '';
    for (const track of stream.getTracks()) track.stop();
    state.permission = 'granted';
    state.scanned = true;
    await refreshDevices();

    // Chrome Android no lista el nombre USB en enumerateDevices, pero la pista
    // capturada sí puede revelarlo.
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
    render();
    scheduleLabelRefreshes();
  }
  return ok;
}

function focusOutputSelect() {
  els.outputSelect.focus();
  if (!els.outputSelect.disabled) {
    els.outputSelect.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

async function startListening() {
  if (state.starting || state.busy || state.listening) return;
  if (state.env.problem) {
    state.error = describeError(new SoundRelayError(state.env.problem));
    render();
    return;
  }

  state.error = null;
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
    focusOutputSelect();
    return;
  }

  let chosenOutput = view.selectedOutput;

  // Firefox exige selectAudioOutput() para autorizar una salida no predeterminada.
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
        throw new SoundRelayError('OUTPUT_NOT_SELECTED');
      }
      chosenOutput = picked;
      state.savedOutputId = picked.deviceId;
      state.outputAuthorized.add(picked.deviceId);
      savePrefs();
    } catch (error) {
      if (error?.name === 'NotFoundError' || error?.name === 'AbortError') {
        render();
        return;
      }
      state.error =
        error instanceof SoundRelayError || isSoundRelayError(error)
          ? describeError(error)
          : describeError(error, { stage: 'output' });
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
    case 'input-disconnected':
      state.error = describeError(new SoundRelayError('INPUT_DISCONNECTED'));
      break;
    case 'unexpected-context-closed':
      state.error = describeError(
        new SoundRelayError('AUDIO_SUSPENDED', 'El sistema ha detenido el audio.'),
      );
      break;
    case 'interrupted':
      state.error = describeError(
        new SoundRelayError('AUDIO_SUSPENDED', 'El audio se ha pausado al volver a la app.'),
      );
      break;
    default:
      break;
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

async function handleBannerAction(type) {
  switch (type) {
    case 'focus-output':
      focusOutputSelect();
      break;
    case 'allow-system':
      state.allowSystemOnUnsupported = true;
      if (state.error?.code === 'OUTPUT_BLOCKED_SYSTEM') state.error = null;
      render();
      break;
    case 'retry-detect':
      state.error = null;
      await runDetect();
      break;
    case 'retry-start':
      state.error = null;
      if (!isPermissionReady()) await runDetect();
      else await startListening();
      break;
    case 'use-zoom': {
      const zoomInput = findZoomInput();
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
      } else {
        render();
      }
      break;
    }
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function bindEvents() {
  els.primaryButton.addEventListener('click', () => {
    void handlePrimaryClick();
  });

  els.inputSelect.addEventListener('change', () => {
    state.savedInputId = els.inputSelect.value;
    state.error = null;
    savePrefs();
    render();
  });

  els.outputSelect.addEventListener('change', () => {
    const value = els.outputSelect.value;
    state.savedOutputId = value === 'auto' ? '' : value;
    state.error = null;
    savePrefs();
    render();
  });

  els.volumeRange.addEventListener('input', () => {
    const pct = clamp(Number(els.volumeRange.value), 0, MAX_VOLUME_PCT);
    state.volume = pct / 100;
    engine.setVolume(state.volume);
    paintVolume();
    savePrefs();
  });

  els.bannerAction.addEventListener('click', () => {
    const type = els.bannerAction.dataset.action;
    if (type) void handleBannerAction(type);
  });

  if (DEBUG) {
    els.debugPanel.hidden = false;
    els.debugCopy.addEventListener('click', () => {
      void copyDebugReport();
    });
  }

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

async function copyDebugReport() {
  const text = els.debugOutput.textContent || '';
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) {
    try {
      const range = document.createRange();
      range.selectNodeContents(els.debugOutput);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
  }
  els.debugCopy.textContent = copied ? 'Copiado ✓' : 'Selecciona el texto';
  window.setTimeout(() => {
    els.debugCopy.textContent = 'Copiar';
  }, 2200);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const register = () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => {
      console.warn('SoundRelay: no se pudo registrar el service worker.', error);
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

async function boot() {
  initMeter();
  bindEvents();
  registerServiceWorker();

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
