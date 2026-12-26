import test from 'node:test';
import assert from 'node:assert/strict';

import {
  describeRoute,
  detectPlatform,
  deviceLabel,
  getSelectableOutputs,
  isBuiltInSpeakerLabel,
  isZoomLabel,
  pickInputDevice,
  pickOutputDevice,
  planAudioRoute,
  sortInputsForSelect,
  sortOutputsForSelect,
} from '../../site/src/devices.js';

const input = (deviceId, label) => ({ kind: 'audioinput', deviceId, label, groupId: 'g' });
const output = (deviceId, label) => ({ kind: 'audiooutput', deviceId, label, groupId: 'g' });

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  iphoneOld:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36',
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15',
  windowsFirefox:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
};

test('isZoomLabel reconoce el G2 Four y no confunde otros dispositivos', () => {
  for (const label of [
    'Zoom G2 Four',
    'Zoom G2 Four: Audio (hw:1,0)',
    'G2 FOUR',
    'G2X Four',
    'ZOOM G2Four',
    'USB Audio: ZOOM G2 FOUR',
  ]) {
    assert.equal(isZoomLabel(label), true, label);
  }
  for (const label of [
    '',
    'MacBook Pro Microphone',
    'Default - MacBook Pro Speakers',
    'Altavoces del MacBook Pro',
    'Speakerphone',
  ]) {
    assert.equal(isZoomLabel(label), false, label);
  }
});

test('isBuiltInSpeakerLabel detecta altavoces internos y descarta externos', () => {
  for (const label of [
    'Altavoces del MacBook Pro',
    'MacBook Pro Speakers',
    'Altavoz del iPhone',
    'iPhone Speaker',
    'Speakers (Realtek(R) Audio)',
    'Built-in Audio Analog Stereo',
    'Altavoz del teléfono',
  ]) {
    assert.equal(isBuiltInSpeakerLabel(label), true, label);
  }
  for (const label of [
    'Zoom G2 Four',
    'Zoom G2 Four: Audio Out',
    'AirPods Pro',
    'Auriculares Bluetooth',
    'Altavoz Bluetooth',
    'USB Audio Device',
    'MacBook Pro Microphone',
    'HDMI Output',
    'Altavoces externos USB',
    'Altavoces externos',
    'Altavoces del LG UltraFine',
    'Monitor Speakers',
    'Line Out',
  ]) {
    assert.equal(isBuiltInSpeakerLabel(label), false, label);
  }
});

test('pickInputDevice prioriza guardada > Zoom > predeterminada > primera', () => {
  const inputs = [
    input('default', 'Default'),
    input('mic', 'MacBook Pro Microphone'),
    input('zoom', 'Zoom G2 Four: Audio'),
  ];
  assert.equal(pickInputDevice(inputs, '').device.deviceId, 'zoom');
  assert.equal(pickInputDevice(inputs, '').reason, 'zoom');
  assert.equal(pickInputDevice(inputs, 'mic').device.deviceId, 'mic');
  assert.equal(pickInputDevice(inputs, 'mic').reason, 'saved');
  // «Predeterminado» no debe mantener el micrófono del sistema si hay un Zoom.
  assert.equal(pickInputDevice(inputs, 'default').device.deviceId, 'zoom');
  assert.equal(pickInputDevice(inputs, 'default').reason, 'zoom');
  assert.equal(pickInputDevice(inputs, 'desaparecido').device.deviceId, 'zoom');

  const noZoom = [input('mic', 'Micrófono'), input('default', 'Default')];
  assert.equal(pickInputDevice(noZoom, '').device.deviceId, 'default');
  assert.equal(pickInputDevice(noZoom, '').reason, 'default');

  const onlyOne = [input('mic', 'Micrófono')];
  assert.equal(pickInputDevice(onlyOne, '').device.deviceId, 'mic');
  assert.equal(pickInputDevice([], '').reason, 'none');
});

test('pickOutputDevice nunca elige automáticamente una salida externa', () => {
  const outputs = [
    output('default', 'Default - Zoom G2 Four'),
    output('zoom-out', 'Zoom G2 Four: Audio Out'),
    output('speakers', 'Altavoces del MacBook Pro'),
  ];
  assert.equal(pickOutputDevice(outputs, '').device.deviceId, 'speakers');
  assert.equal(pickOutputDevice(outputs, '').reason, 'builtin');
  assert.equal(pickOutputDevice(outputs, 'zoom-out').device.deviceId, 'zoom-out');
  assert.equal(pickOutputDevice(outputs, 'zoom-out').reason, 'saved');

  // Si hay varias salidas genéricas, prefiere la que tiene indicios fuertes de integrada.
  const ambiguous = [
    output('generic', 'Altavoces (Realtek(R) Audio)'),
    output('lg', 'Altavoces del LG UltraFine'),
    output('mac', 'Altavoces del MacBook Pro (Built-in)'),
  ];
  assert.equal(pickOutputDevice(ambiguous, '').device.deviceId, 'mac');

  const onlyExternal = [output('default', 'Default'), output('zoom-out', 'Zoom G2 Four')];
  assert.equal(pickOutputDevice(onlyExternal, '').device, null);
  assert.equal(pickOutputDevice(onlyExternal, '').reason, 'needs-choice');

  const onlyDefault = [output('default', 'Default')];
  assert.equal(pickOutputDevice(onlyDefault, '').device, null);
  assert.deepEqual(getSelectableOutputs(onlyDefault), []);
});

test('los selectores ordenan Zoom y altavoz interno primero', () => {
  const inputs = sortInputsForSelect([
    input('default', 'Default'),
    input('mic', 'Micrófono'),
    input('zoom', 'Zoom G2 Four'),
  ]);
  assert.deepEqual(
    inputs.map((device) => device.deviceId),
    ['zoom', 'mic', 'default'],
  );

  const outputs = sortOutputsForSelect([
    output('zoom-out', 'Zoom G2 Four'),
    output('speakers', 'MacBook Pro Speakers'),
    output('default', 'Default'),
    output('airpods', 'AirPods Pro'),
  ]);
  assert.deepEqual(
    outputs.map((device) => device.deviceId),
    ['speakers', 'airpods', 'zoom-out'],
  );
});

test('deviceLabel ofrece alternativas legibles cuando no hay etiqueta', () => {
  assert.equal(deviceLabel({ kind: 'audiooutput', deviceId: 'default', label: '' }, 'audiooutput'), 'Salida predeterminada del sistema');
  assert.equal(deviceLabel({ kind: 'audioinput', deviceId: 'abc', label: '' }, 'audioinput', 2), 'Entrada de audio 3');
  assert.equal(deviceLabel({ kind: 'audiooutput', deviceId: 'abc', label: 'Mi altavoz' }, 'audiooutput'), 'Mi altavoz');
});

test('detectPlatform distingue iOS, Android, macOS y navegadores', () => {
  const iphone = detectPlatform({ userAgent: UA.iphoneSafari, platform: 'iPhone', maxTouchPoints: 5 });
  assert.equal(iphone.os, 'ios');
  assert.equal(iphone.osMajor, 26);
  assert.equal(iphone.browser, 'safari');
  assert.equal(iphone.isMobile, true);

  const ipadDesktop = detectPlatform({ userAgent: UA.macSafari, platform: 'MacIntel', maxTouchPoints: 5 });
  assert.equal(ipadDesktop.os, 'ios');
  assert.equal(ipadDesktop.isMobile, true);
  assert.equal(ipadDesktop.osMajor, 18);

  const android = detectPlatform({ userAgent: UA.androidChrome, platform: 'Linux armv8l', maxTouchPoints: 5 });
  assert.equal(android.os, 'android');
  assert.equal(android.osMajor, 15);
  assert.equal(android.browser, 'chrome');
  assert.equal(android.browserMajor, 145);
  assert.equal(android.isChromium, true);
  assert.equal(android.isMobile, true);

  const mac = detectPlatform({ userAgent: UA.macChrome, platform: 'MacIntel', maxTouchPoints: 0 });
  assert.equal(mac.os, 'macos');
  assert.equal(mac.isMobile, false);
  assert.equal(mac.browser, 'chrome');

  const win = detectPlatform({ userAgent: UA.windowsFirefox, platform: 'Win32', maxTouchPoints: 0 });
  assert.equal(win.os, 'windows');
  assert.equal(win.browser, 'firefox');
  assert.equal(win.isFirefox, true);

  // Chrome Android con «Sitio de escritorio»: el UA parece Linux, pero
  // userAgentData sigue delatando Android.
  const androidDesktopUa = detectPlatform({
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
    platform: 'Linux x86_64',
    maxTouchPoints: 5,
    uaDataPlatform: 'Android',
  });
  assert.equal(androidDesktopUa.isAndroid, true);
  assert.equal(androidDesktopUa.isMobile, true);
});

test('planAudioRoute: Chrome de escritorio usa Web Audio directo con salida seleccionada', () => {
  const plan = planAudioRoute({
    capabilities: { audioContextSetSinkId: true, mediaElementSetSinkId: true },
    outputs: [output('default', 'Default'), output('speakers', 'MacBook Pro Speakers')],
    platform: detectPlatform({ userAgent: UA.macChrome }),
  });
  assert.equal(plan.engine, 'direct');
  assert.equal(plan.sink, 'selected');
  assert.equal(plan.reason, 'auto-direct');
  assert.equal(plan.limitation, 'none');
  assert.equal(plan.needsOutputPicker, false);
});

test('planAudioRoute: Safari 26 en iOS usa el elemento <audio> con salida seleccionada', () => {
  const plan = planAudioRoute({
    capabilities: { audioContextSetSinkId: false, mediaElementSetSinkId: true },
    outputs: [output('default', 'Default'), output('speaker', 'iPhone Speaker')],
    platform: detectPlatform({ userAgent: UA.iphoneSafari, platform: 'iPhone', maxTouchPoints: 5 }),
  });
  assert.equal(plan.engine, 'element');
  assert.equal(plan.sink, 'selected');
  assert.equal(plan.limitation, 'none');
});

test('planAudioRoute: iOS 26 sin permiso aún no tiene salidas, pero no es un error definitivo', () => {
  const plan = planAudioRoute({
    capabilities: { audioContextSetSinkId: false, mediaElementSetSinkId: true },
    outputs: [output('default', 'Default')],
    platform: detectPlatform({ userAgent: UA.iphoneSafari, platform: 'iPhone', maxTouchPoints: 5 }),
  });
  assert.equal(plan.engine, 'direct');
  assert.equal(plan.sink, 'system');
  assert.equal(plan.limitation, 'ios-system');
});

test('planAudioRoute: iOS anterior a 26 no puede elegir el altavoz interno', () => {
  const plan = planAudioRoute({
    capabilities: { audioContextSetSinkId: false, mediaElementSetSinkId: false },
    outputs: [output('default', 'Default')],
    platform: detectPlatform({ userAgent: UA.iphoneOld, platform: 'iPhone', maxTouchPoints: 5 }),
  });
  assert.equal(plan.sink, 'system');
  assert.equal(plan.limitation, 'ios-unsupported');
});

test('planAudioRoute: Chrome en Android no tiene salidas concretas y usa la del sistema', () => {
  const plan = planAudioRoute({
    capabilities: { audioContextSetSinkId: true, mediaElementSetSinkId: false },
    outputs: [output('default', 'Default')],
    platform: detectPlatform({ userAgent: UA.androidChrome, platform: 'Linux armv8l', maxTouchPoints: 5 }),
  });
  assert.equal(plan.engine, 'direct');
  assert.equal(plan.sink, 'system');
  assert.equal(plan.limitation, 'android-system');
});

test('planAudioRoute: Safari de escritorio y Firefox usan el elemento <audio>', () => {
  const macSafari = planAudioRoute({
    capabilities: { audioContextSetSinkId: false, mediaElementSetSinkId: true },
    outputs: [output('default', 'Default'), output('speakers', 'MacBook Pro Speakers')],
    platform: detectPlatform({ userAgent: UA.macSafari }),
  });
  assert.equal(macSafari.engine, 'element');
  assert.equal(macSafari.sink, 'selected');
  assert.equal(macSafari.needsOutputPicker, false);

  const firefox = planAudioRoute({
    capabilities: {
      audioContextSetSinkId: false,
      mediaElementSetSinkId: true,
      selectAudioOutput: true,
    },
    outputs: [output('default', 'Default'), output('speakers', 'Speakers (Realtek(R) Audio)')],
    platform: detectPlatform({ userAgent: UA.windowsFirefox }),
  });
  assert.equal(firefox.engine, 'element');
  assert.equal(firefox.sink, 'selected');
  assert.equal(firefox.needsOutputPicker, true);
});

test('planAudioRoute respeta los motores forzados y sus fallbacks', () => {
  const base = {
    outputs: [output('default', 'Default'), output('speakers', 'MacBook Pro Speakers')],
    platform: detectPlatform({ userAgent: UA.macChrome }),
  };
  const system = planAudioRoute({
    ...base,
    capabilities: { audioContextSetSinkId: true },
    preferred: 'system',
  });
  assert.equal(system.engine, 'direct');
  assert.equal(system.sink, 'system');
  assert.equal(system.limitation, 'system-default');

  const forcedElement = planAudioRoute({
    ...base,
    capabilities: { audioContextSetSinkId: true },
    preferred: 'element',
  });
  assert.equal(forcedElement.engine, 'element');
  assert.equal(forcedElement.sink, 'system');
  assert.equal(forcedElement.reason, 'element-sink-unavailable');

  const forcedDirectNoSink = planAudioRoute({
    ...base,
    capabilities: { audioContextSetSinkId: false, mediaElementSetSinkId: true },
    preferred: 'direct',
  });
  assert.equal(forcedDirectNoSink.engine, 'direct');
  assert.equal(forcedDirectNoSink.sink, 'system');

  // Forzar la salida del sistema en iOS 18 no debe saltarse el bloqueo de seguridad.
  const iosOldForcedSystem = planAudioRoute({
    capabilities: { audioContextSetSinkId: false, mediaElementSetSinkId: false },
    outputs: [output('default', 'Default')],
    platform: detectPlatform({ userAgent: UA.iphoneOld, platform: 'iPhone', maxTouchPoints: 5 }),
    preferred: 'system',
  });
  assert.equal(iosOldForcedSystem.sink, 'system');
  assert.equal(iosOldForcedSystem.limitation, 'ios-unsupported');
});

test('describeRoute produce un resumen legible', () => {
  assert.equal(
    describeRoute({ engine: 'direct', sink: 'selected' }),
    'Web Audio directo · salida seleccionada',
  );
  assert.equal(describeRoute({ engine: 'element', sink: 'system' }), 'elemento <audio> · salida del sistema');
  assert.equal(describeRoute(null), '—');
});
