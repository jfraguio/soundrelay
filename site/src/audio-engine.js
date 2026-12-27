/**
 * Motor de audio de SoundRelay.
 *
 * Dos motores de salida:
 *  - direct:  Web Audio → AudioContext.destination, con AudioContext.setSinkId()
 *             si el navegador lo permite (Chrome/Edge de escritorio).
 *  - element: Web Audio → MediaStreamAudioDestinationNode → <audio>.setSinkId()
 *             (Safari 26+ en iOS/iPadOS, Safari 18.4+ en macOS, Firefox 116+).
 *
 * Sin setSinkId disponible se usa la salida predeterminada del sistema.
 */
import { isDefaultDeviceId } from './devices.js';
import { SoundRelayError, describeError } from './messages.js';

const TARGET_SAMPLE_RATE = 44100;
/** Ganancia máxima: 4× = +12 dB. */
const MAX_GAIN = 4;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function toDb(amplitude) {
  if (!(amplitude > 0)) return -Infinity;
  return 20 * Math.log10(amplitude);
}

function sinkIdToString(sinkId) {
  if (sinkId == null) return null;
  if (typeof sinkId === 'string') return sinkId;
  if (typeof sinkId === 'object' && 'type' in sinkId) return `{type:${sinkId.type}}`;
  return String(sinkId);
}

/** Restricciones de captura: sin procesado de voz, 44,1 kHz si se puede. */
export function buildAudioConstraints(inputId = '') {
  const audio = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: TARGET_SAMPLE_RATE },
  };
  if (inputId && !isDefaultDeviceId(inputId)) {
    audio.deviceId = { exact: inputId };
  }
  return { audio, video: false };
}

export class SoundRelayEngine {
  constructor({ onEnded = null, onStateChange = null } = {}) {
    this.onEnded = onEnded;
    this.onStateChange = onStateChange;
    this.session = null;
    this.starting = false;
    this.audioElement = null;
    this._levelBuffer = null;
  }

  get active() {
    return Boolean(this.session);
  }

  _ensureAudioElement() {
    if (this.audioElement && this.audioElement.isConnected) return this.audioElement;

    const audio = document.createElement('audio');
    audio.className = 'audio-sink';
    audio.setAttribute('playsinline', '');
    audio.setAttribute('aria-hidden', 'true');
    audio.tabIndex = -1;
    audio.autoplay = true;
    const host = document.getElementById('audio-sink-host') ?? document.body;
    host.appendChild(audio);
    this.audioElement = audio;
    return audio;
  }

  _createContext() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      throw new SoundRelayError('UNSUPPORTED_BROWSER', 'Este navegador no ofrece Web Audio API.');
    }

    const attempts = [
      { latencyHint: 'interactive', sampleRate: TARGET_SAMPLE_RATE },
      { latencyHint: 'interactive' },
    ];
    let lastError = null;
    for (const options of attempts) {
      try {
        return new Ctor(options);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError ?? new Error('No se pudo crear AudioContext');
  }

  /**
   * Arranca la escucha. No es `async` a propósito: las llamadas que necesitan
   * un gesto del usuario (AudioContext.resume, HTMLMediaElement.setSinkId) se
   * ejecutan de forma síncrona antes del primer await.
   */
  start(options = {}) {
    if (this.session || this.starting) {
      return Promise.reject(
        new SoundRelayError('UNKNOWN', 'Ya hay una escucha en curso.', {
          hint: 'Detén la escucha actual antes de volver a iniciarla.',
        }),
      );
    }

    const opts = {
      engine: 'direct',
      sink: 'system',
      inputId: '',
      outputId: '',
      inputLabel: '',
      outputLabel: '',
      volume: 1,
      ...options,
    };
    this.starting = true;

    let ctx;
    try {
      ctx = this._createContext();
    } catch (error) {
      this.starting = false;
      return Promise.reject(
        new SoundRelayError('UNSUPPORTED_BROWSER', 'No se pudo crear el contexto de audio.', {
          cause: error,
        }),
      );
    }

    let audio = null;
    let preSink = null;
    let preDest = null;
    let prePlay = null;

    if (opts.engine === 'element') {
      audio = this._ensureAudioElement();
      audio.pause();
      audio.srcObject = null;

      // Todo lo que necesita el gesto del usuario (setSinkId, play, resume) se
      // llama de forma síncrona aquí, antes del primer await.
      try {
        preDest = ctx.createMediaStreamDestination();
        audio.srcObject = preDest.stream;
      } catch (error) {
        this.starting = false;
        if (ctx.state !== 'closed') ctx.close().catch(() => {});
        return Promise.reject(
          new SoundRelayError('UNSUPPORTED_BROWSER', 'No se pudo preparar la salida de audio.', {
            cause: error,
          }),
        );
      }

      if (typeof audio.setSinkId === 'function') {
        const target = opts.sink === 'selected' && opts.outputId ? opts.outputId : '';
        try {
          preSink = audio.setSinkId(target);
        } catch (error) {
          preSink = Promise.reject(error);
        }
        // Evita un rechazo no gestionado si falla la captura antes de esperarlo.
        if (preSink && typeof preSink.catch === 'function') preSink.catch(() => {});
      }

      try {
        prePlay = audio.play();
        if (prePlay && typeof prePlay.catch === 'function') prePlay.catch(() => {});
      } catch (error) {
        prePlay = Promise.reject(error);
      }
    }

    let resumePromise;
    try {
      resumePromise = ctx.resume();
      if (resumePromise && typeof resumePromise.catch === 'function') resumePromise.catch(() => {});
    } catch {
      resumePromise = Promise.resolve();
    }

    return this._startInternal(opts, {
      audio,
      preSink,
      preDest,
      prePlay,
      ctx,
      resumePromise,
    }).finally(() => {
      this.starting = false;
    });
  }

  async _startInternal(opts, pre) {
    const { ctx, audio, preSink, preDest, prePlay, resumePromise } = pre;
    const hadExplicitInput = Boolean(opts.inputId && !isDefaultDeviceId(opts.inputId));
    let stage = 'capture';

    let stream = null;
    let source = null;
    let analyser = null;
    let gain = null;
    let dest = preDest;
    let track = null;
    let handleEnded = null;
    let handleState = null;

    const releaseResources = async ({ closeContext = true, stopTracks = true } = {}) => {
      if (track && handleEnded) track.removeEventListener('ended', handleEnded);
      if (ctx && handleState) ctx.removeEventListener('statechange', handleState);
      if (audio) {
        audio.pause();
        audio.srcObject = null;
      }
      if (stopTracks && stream) {
        for (const item of stream.getTracks()) {
          try {
            item.stop();
          } catch {
            /* ya detenido */
          }
        }
      }
      for (const node of [source, analyser, gain, dest]) {
        try {
          node?.disconnect();
        } catch {
          /* ya desconectado */
        }
      }
      if (closeContext && ctx && ctx.state !== 'closed') {
        try {
          await ctx.close();
        } catch {
          /* contexto ya cerrado */
        }
      }
    };

    try {
      // En la ruta con <audio>, el cambio de altavoz ya se ha lanzado de forma
      // síncrona dentro del gesto del usuario. Si falla, ni siquiera pedimos
      // el micrófono.
      if (opts.engine === 'element' && preSink) {
        stage = 'output';
        try {
          await preSink;
        } catch (error) {
          throw new SoundRelayError(
            'OUTPUT_ROUTE_FAILED',
            `No se pudo usar «${opts.outputLabel || 'el altavoz seleccionado'}» como salida.`,
            {
              hint: 'Vuelve a pulsar «Iniciar escucha» o elige otra salida en «Dispositivos».',
              cause: error,
            },
          );
        }
      }

      stream = await navigator.mediaDevices.getUserMedia(buildAudioConstraints(opts.inputId));
      track = stream.getAudioTracks()[0];
      if (!track) {
        throw new SoundRelayError('NO_INPUT', 'La entrada de audio no ha devuelto ninguna pista.');
      }

      source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.45;
      analyser.minDecibels = -100;
      analyser.maxDecibels = 0;

      gain = ctx.createGain();
      gain.gain.value = clamp(opts.volume, 0, MAX_GAIN);

      // El analizador va después de la ganancia para que el medidor y el aviso
      // de saturación reflejen el nivel real que sale hacia el altavoz.
      source.connect(gain);
      gain.connect(analyser);

      if (opts.engine === 'element') {
        if (opts.sink === 'selected' && !opts.outputId) {
          throw new SoundRelayError('OUTPUT_NOT_SELECTED', 'No se ha indicado qué altavoz usar.');
        }
        if (!dest) {
          throw new SoundRelayError('PLAYBACK_FAILED', 'No se pudo preparar la salida de audio.');
        }
        analyser.connect(dest);
        stage = 'playback';
        try {
          await prePlay;
        } catch (error) {
          throw new SoundRelayError(
            'PLAYBACK_FAILED',
            'El navegador no ha permitido reproducir el audio.',
            { cause: error },
          );
        }
      } else {
        if (opts.sink === 'selected') {
          if (!opts.outputId) {
            throw new SoundRelayError('OUTPUT_NOT_SELECTED', 'No se ha indicado qué altavoz usar.');
          }
          if (typeof ctx.setSinkId !== 'function') {
            throw new SoundRelayError(
              'OUTPUT_ROUTE_FAILED',
              'Este navegador no permite seleccionar la salida desde Web Audio.',
            );
          }
          stage = 'output';
          try {
            await ctx.setSinkId(opts.outputId);
          } catch (error) {
            throw new SoundRelayError(
              'OUTPUT_ROUTE_FAILED',
              `No se pudo usar «${opts.outputLabel || 'el altavoz seleccionado'}» como salida.`,
              {
                hint: 'Vuelve a pulsar «Iniciar escucha» o elige otra salida en «Dispositivos».',
                cause: error,
              },
            );
          }
        }
        analyser.connect(ctx.destination);
      }

      // Asegura que el contexto esté corriendo (autoplay policy, iOS, etc.).
      stage = 'playback';
      try {
        await resumePromise;
      } catch {
        /* se comprueba el estado justo después */
      }
      if (ctx.state !== 'running') {
        try {
          await ctx.resume();
        } catch {
          /* se notifica abajo */
        }
      }
      if (ctx.state !== 'running') {
        throw new SoundRelayError(
          'AUDIO_SUSPENDED',
          'El navegador ha dejado el audio en pausa.',
          { hint: 'Pulsa de nuevo «Iniciar escucha» para reanudar.' },
        );
      }

      const session = {
        ctx,
        stream,
        track,
        source,
        analyser,
        gain,
        dest,
        audio,
        engine: opts.engine,
        sink: opts.sink,
        inputId: opts.inputId || '',
        inputLabel: opts.inputLabel || '',
        outputId: opts.outputId || '',
        outputLabel: opts.outputLabel || '',
        trackLabel: track.label || '',
        startedAt: performance.now(),
        release: releaseResources,
      };

      handleEnded = () => {
        if (this.session !== session) return;
        this.onEnded?.({ reason: 'track-ended' });
      };
      track.addEventListener('ended', handleEnded);

      handleState = () => {
        if (this.session !== session) return;
        this.onStateChange?.({ state: ctx.state });
        if (ctx.state === 'closed') this.onEnded?.({ reason: 'context-closed' });
      };
      ctx.addEventListener('statechange', handleState);

      this.session = session;

      return {
        engine: session.engine,
        sink: session.sink,
        inputLabel: session.inputLabel,
        outputLabel: session.outputLabel,
        trackLabel: session.trackLabel,
        trackSettings: this.getTrackSettings(),
        metrics: this.getMetrics(),
      };
    } catch (error) {
      await releaseResources();
      if (error instanceof SoundRelayError) throw error;
      const info = describeError(error, { stage, hadExplicitInput });
      throw new SoundRelayError(info.code, info.message, { hint: info.hint, cause: error });
    }
  }

  async stop() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    await session.release();
  }

  async resume() {
    const session = this.session;
    if (!session) return 'closed';
    try {
      if (session.ctx.state !== 'running') await session.ctx.resume();
      if (session.engine === 'element' && session.audio?.paused) {
        await session.audio.play();
      }
    } catch {
      /* el llamador comprueba el estado */
    }
    return session.ctx.state;
  }

  setVolume(volume) {
    const value = clamp(volume, 0, MAX_GAIN);
    const session = this.session;
    if (!session?.gain) return;
    const now = session.ctx.currentTime;
    try {
      session.gain.gain.cancelScheduledValues(now);
      session.gain.gain.setTargetAtTime(value, now, 0.02);
    } catch {
      session.gain.gain.value = value;
    }
  }

  getLevel() {
    const analyser = this.session?.analyser;
    if (!analyser) return { rms: 0, peak: 0, db: -Infinity, dbPeak: -Infinity };
    if (!this._levelBuffer || this._levelBuffer.length !== analyser.fftSize) {
      this._levelBuffer = new Float32Array(analyser.fftSize);
    }
    try {
      analyser.getFloatTimeDomainData(this._levelBuffer);
    } catch {
      return { rms: 0, peak: 0, db: -Infinity, dbPeak: -Infinity };
    }
    let sum = 0;
    let peak = 0;
    for (let i = 0; i < this._levelBuffer.length; i += 1) {
      const sample = this._levelBuffer[i];
      sum += sample * sample;
      const absolute = Math.abs(sample);
      if (absolute > peak) peak = absolute;
    }
    const rms = Math.sqrt(sum / this._levelBuffer.length);
    return { rms, peak, db: toDb(rms), dbPeak: toDb(peak) };
  }

  getTrackSettings() {
    const track = this.session?.track;
    if (!track) return null;
    try {
      return track.getSettings?.() ?? null;
    } catch {
      return null;
    }
  }

  getMetrics() {
    const session = this.session;
    if (!session) return null;
    const { ctx, audio, track } = session;
    let settings = null;
    try {
      settings = track.getSettings?.() ?? null;
    } catch {
      settings = null;
    }
    return {
      engine: session.engine,
      sink: session.sink,
      contextState: ctx.state,
      sampleRate: ctx.sampleRate,
      baseLatency: Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : null,
      outputLatency: Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : null,
      gainValue: session.gain ? Number(session.gain.gain.value) : null,
      contextSinkId: sinkIdToString(ctx.sinkId),
      elementSinkId: audio ? sinkIdToString(audio.sinkId) : null,
      elementPaused: audio ? Boolean(audio.paused) : null,
      trackLabel: session.trackLabel || track.label || '',
      trackSettings: settings,
      inputLabel: session.inputLabel,
      outputLabel: session.outputLabel,
      outputId: session.outputId,
      inputId: session.inputId,
    };
  }
}
