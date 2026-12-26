import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SoundRelayError,
  describeError,
  getGuideSteps,
  getLimitationCopy,
} from '../../site/src/messages.js';
import { buildAudioConstraints } from '../../site/src/audio-engine.js';

test('describeError traduce errores de getUserMedia', () => {
  assert.equal(describeError({ name: 'NotAllowedError', message: 'x' }).code, 'PERMISSION_DENIED');
  assert.equal(describeError({ name: 'NotFoundError' }).code, 'NO_INPUT');
  assert.equal(describeError({ name: 'NotFoundError' }).code, 'NO_INPUT');
  assert.equal(
    describeError({ name: 'NotFoundError' }, { stage: 'capture', hadExplicitInput: true }).code,
    'INPUT_DISCONNECTED',
  );
  assert.equal(describeError({ name: 'NotReadableError' }).code, 'INPUT_BUSY');
  assert.equal(describeError({ name: 'OverconstrainedError' }).code, 'INPUT_CONSTRAINT');
  assert.equal(describeError({ name: 'AbortError' }).code, 'ABORTED');
  assert.equal(describeError({ name: 'SecurityError' }).code, 'INSECURE_CONTEXT');
  assert.equal(describeError({ name: 'WeirdError', message: 'boom' }).code, 'UNKNOWN');
  assert.equal(describeError({ name: 'WeirdError', message: 'boom' }).rawMessage, 'boom');
});

test('describeError distingue un fallo al seleccionar la salida', () => {
  const info = describeError({ name: 'NotAllowedError', message: 'gesture' }, { stage: 'output' });
  assert.equal(info.code, 'OUTPUT_ROUTE_FAILED');
  assert.match(info.hint, /Iniciar escucha/);
});

test('describeError conserva los mensajes propios de SoundRelayError', () => {
  const error = new SoundRelayError('OUTPUT_ROUTE_FAILED', 'No se pudo usar «Altavoz» como salida.', {
    hint: 'Prueba otra salida.',
  });
  const info = describeError(error);
  assert.equal(info.code, 'OUTPUT_ROUTE_FAILED');
  assert.equal(info.message, 'No se pudo usar «Altavoz» como salida.');
  assert.equal(info.hint, 'Prueba otra salida.');
  assert.equal(info.action, 'settings');
});

test('getLimitationCopy explica Android, iOS 26 y iOS antiguo', () => {
  const android = getLimitationCopy('android-system');
  assert.equal(android.severity, 'warning');
  assert.match(android.body, /Este teléfono/);

  const iosOld = getLimitationCopy('ios-unsupported');
  assert.equal(iosOld.severity, 'error');
  assert.match(iosOld.body, /26/);

  const iosPending = getLimitationCopy('ios-system', { permission: 'prompt' });
  assert.equal(iosPending.severity, 'warning');
  assert.match(iosPending.body, /Iniciar escucha/);

  assert.equal(getLimitationCopy('none'), null);
});

test('getGuideSteps da instrucciones específicas por plataforma', () => {
  const android = getGuideSteps({ isAndroid: true });
  assert.match(android.steps.join(' '), /Este teléfono/);
  assert.match(android.steps.join(' '), /Media output/);
  const ios = getGuideSteps({ isIOS: true });
  assert.match(ios.steps.join(' '), /26/);
  const desktop = getGuideSteps({});
  assert.match(desktop.steps.join(' '), /Chrome o Edge/);
});

test('buildAudioConstraints desactiva el procesado de voz y pide 44,1 kHz', () => {
  const defaultConstraints = buildAudioConstraints('');
  assert.equal(defaultConstraints.video, false);
  assert.equal(defaultConstraints.audio.echoCancellation, false);
  assert.equal(defaultConstraints.audio.noiseSuppression, false);
  assert.equal(defaultConstraints.audio.autoGainControl, false);
  assert.equal(defaultConstraints.audio.sampleRate.ideal, 44100);
  assert.equal('deviceId' in defaultConstraints.audio, false);

  const defaultId = buildAudioConstraints('default');
  assert.equal('deviceId' in defaultId.audio, false);

  const zoom = buildAudioConstraints('zoom-device-id');
  assert.deepEqual(zoom.audio.deviceId, { exact: 'zoom-device-id' });
});
