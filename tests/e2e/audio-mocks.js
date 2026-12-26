/**
 * Entorno de audio simulado para las pruebas E2E.
 *
 * En este entorno, el dispositivo falso de captura de Chrome se queda colgado
 * (getUserMedia nunca resuelve), así que las pruebas sustituyen getUserMedia
 * por una señal de 440 Hz generada con Web Audio y etiquetan los dispositivos
 * reales de salida como Zoom + altavoz interno. El resto del camino (Web Audio,
 * setSinkId real, <audio>, medidor, UI) sí se ejecuta de verdad.
 *
 * Este archivo se inyecta con context.addInitScript antes de cargar la página.
 */
export function installAudioMocks(options = {}) {
  const md = navigator.mediaDevices;
  if (!md) return;

  const opts = {
    zoom: true,
    android: false,
    iosLabel: false,
    gated: false,
    permissionOverride: null,
    gumError: null,
    noRealOutputs: false,
    stripAudioContextSink: false,
    stripMediaElementSink: false,
    failSetSinkId: false,
    trackLabel: null,
    ...options,
  };

  const state = {
    gumCalls: 0,
    lastConstraints: null,
    gumError: opts.gumError,
  };
  window.__soundrelayMock = state;

  if (opts.permissionOverride) {
    try {
      const perms = navigator.permissions;
      const originalQuery = perms.query.bind(perms);
      perms.query = async (descriptor) => {
        if (descriptor && descriptor.name === 'microphone') {
          return {
            state: opts.permissionOverride,
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
          };
        }
        return originalQuery(descriptor);
      };
    } catch (error) {
      console.warn('No se pudo simular Permissions API', error);
    }
  }

  if (opts.stripAudioContextSink) {
    try {
      Object.defineProperty(AudioContext.prototype, 'setSinkId', {
        value: undefined,
        configurable: true,
        writable: true,
      });
    } catch (error) {
      console.warn('No se pudo retirar AudioContext.setSinkId', error);
    }
  }

  if (opts.stripMediaElementSink) {
    try {
      Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
        value: undefined,
        configurable: true,
        writable: true,
      });
    } catch (error) {
      console.warn('No se pudo retirar HTMLMediaElement.setSinkId', error);
    }
  }

  if (opts.failSetSinkId) {
    const fail = () => Promise.reject(new DOMException('Fallo de salida simulado', 'NotAllowedError'));
    if (typeof AudioContext.prototype.setSinkId === 'function') {
      AudioContext.prototype.setSinkId = fail;
    }
    if (typeof HTMLMediaElement.prototype.setSinkId === 'function') {
      HTMLMediaElement.prototype.setSinkId = fail;
    }
  }

  const realEnumerate = md.enumerateDevices.bind(md);

  const buildInputs = () => {
    if (opts.android) {
      return [
        { deviceId: 'default', kind: 'audioinput', groupId: 'g-default', label: 'Predeterminado - Micrófono' },
        { deviceId: 'speakerphone', kind: 'audioinput', groupId: 'g-comm', label: 'Altavoz (comunicación)' },
      ];
    }
    if (opts.zoom) {
      return [
        { deviceId: 'default', kind: 'audioinput', groupId: 'g-default', label: 'Predeterminado - Entrada del sistema' },
        { deviceId: 'zoom-input-test', kind: 'audioinput', groupId: 'g-zoom', label: 'Zoom G2 Four: Audio (USB)' },
        { deviceId: 'internal-mic-test', kind: 'audioinput', groupId: 'g-internal', label: 'Micrófono interno' },
      ];
    }
    return [
      { deviceId: 'default', kind: 'audioinput', groupId: 'g-default', label: 'Predeterminado - Micrófono del MacBook Pro (Built-in)' },
      { deviceId: 'internal-mic-test', kind: 'audioinput', groupId: 'g-internal', label: 'Micrófono del MacBook Pro (Built-in)' },
    ];
  };

  md.enumerateDevices = async () => {
    const onlyDefaults = [
      { deviceId: 'default', kind: 'audioinput', groupId: 'g-default-raw', label: '' },
      { deviceId: 'default', kind: 'audiooutput', groupId: 'g-default-raw', label: '' },
    ];

    if (opts.gated && state.gumCalls === 0) return onlyDefaults;

    const inputs = buildInputs();

    if (opts.android) {
      return [
        ...inputs,
        { deviceId: 'default', kind: 'audiooutput', groupId: 'g-default-out', label: 'Predeterminado - Altavoz del teléfono' },
      ];
    }

    if (opts.noRealOutputs) {
      return [
        ...inputs,
        { deviceId: 'default', kind: 'audiooutput', groupId: 'g-default-out', label: 'Predeterminado - Salida del sistema' },
      ];
    }

    let realOutputs = [];
    try {
      const real = await realEnumerate();
      realOutputs = real
        .filter((device) => device.kind === 'audiooutput' && device.deviceId && device.deviceId !== 'default')
        .map((device, index) => ({
          deviceId: device.deviceId,
          kind: 'audiooutput',
          groupId: `g-real-out-${index}`,
          label:
            index === 0
              ? opts.iosLabel
                ? 'Altavoz del iPhone (Built-in)'
                : 'Altavoces del MacBook Pro (Built-in)'
              : `Salida externa ${index}`,
        }));
    } catch (error) {
      console.warn('No se pudieron leer las salidas reales', error);
    }

    const defaultLabel = opts.iosLabel
      ? 'Predeterminado - Altavoz del iPhone (Built-in)'
      : 'Predeterminado - Altavoces del MacBook Pro (Built-in)';

    return [
      ...inputs,
      { deviceId: 'default', kind: 'audiooutput', groupId: 'g-default-out', label: defaultLabel },
      ...realOutputs,
      { deviceId: 'zoom-output-test', kind: 'audiooutput', groupId: 'g-zoom-out', label: 'Zoom G2 Four: Audio Out' },
    ];
  };

  md.getUserMedia = async (constraints) => {
    state.gumCalls += 1;
    try {
      state.lastConstraints = JSON.parse(JSON.stringify(constraints ?? null));
    } catch {
      state.lastConstraints = null;
    }

    if (state.gumError) {
      throw new DOMException('Error de captura simulado', state.gumError);
    }

    const Ctor = window.AudioContext || window.webkitAudioContext;
    const context = new Ctor({ sampleRate: 44100 });
    const oscillator = context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = 440;
    const gain = context.createGain();
    gain.gain.value = 0.25;
    const destination = context.createMediaStreamDestination();
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start();

    const stream = destination.stream;
    const track = stream.getAudioTracks()[0];
    const requestedId = constraints?.audio?.deviceId?.exact || 'default';
    let label;
    if (opts.trackLabel != null) {
      label = opts.trackLabel;
    } else if (requestedId === 'internal-mic-test') {
      label = 'Micrófono interno';
    } else if (requestedId === 'zoom-input-test') {
      label = 'Zoom G2 Four: Audio (USB)';
    } else {
      // Entrada predeterminada: en Android suele ser el Zoom; en el resto de
      // escenarios simulados depende de si hay Zoom conectado.
      label = opts.zoom ? 'Zoom G2 Four: Audio (USB)' : 'Micrófono interno';
    }
    try {
      Object.defineProperty(track, 'label', { value: label, configurable: true });
    } catch {
      /* label de solo lectura en algún navegador */
    }
    window.__mockStream = stream;
    window.__mockTrack = track;
    window.__mockAudioContext = context;
    return stream;
  };
}

/** Espera a que la app esté escuchando y con señal en el medidor. */
export async function waitForSignal(page) {
  await page.waitForFunction(
    () => {
      const data = window.soundrelayDiagnostics?.();
      return Boolean(data?.listening) && Number.isFinite(data?.level?.db) && data.level.db > -45;
    },
    null,
    { timeout: 10000 },
  );
}

/** Diagnóstico actual de la app. */
export async function getDiagnostics(page) {
  return page.evaluate(() => window.soundrelayDiagnostics());
}

/** Desplaza el cuerpo del diálogo para que un elemento quede visible. */
export async function scrollDialogTo(page, selector) {
  await page.locator(selector).evaluate((element) => {
    element.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(80);
}
