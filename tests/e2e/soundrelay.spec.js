import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { getDiagnostics, installAudioMocks, waitForSignal } from './audio-mocks.js';

const BASE = 'http://127.0.0.1:4173';
const UA_IPHONE_26 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const UA_IPHONE_18 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36';

async function openApp(
  browser,
  { mocks = {}, permissions = ['microphone'], userAgent, viewport, path = '/', isMobile = false } = {},
) {
  const context = await browser.newContext({
    permissions,
    userAgent,
    viewport: viewport ?? { width: 390, height: 844 },
    isMobile,
    hasTouch: isMobile,
    locale: 'es-ES',
  });
  await context.addInitScript(installAudioMocks, mocks);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.soundrelayDiagnostics === 'function');
  await page.waitForTimeout(150);
  return { context, page, pageErrors, consoleErrors };
}

function expectClean(pageErrors, consoleErrors) {
  expect(pageErrors, 'errores JavaScript no controlados').toEqual([]);
  expect(consoleErrors, 'errores en la consola del navegador').toEqual([]);
}

test('primer uso: detecta el Zoom, pide permiso y escucha por Web Audio directo', async ({ browser }) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true, gated: true, permissionOverride: 'prompt' },
  });

  // Antes de detectar no hay etiquetas: no debe afirmar que el Zoom está listo.
  await expect(page.locator('#zoom-chip-text')).toHaveText('Sin detectar');
  await expect(page.locator('#zoom-detail')).toHaveText('Pulsa PLAY para detectar el Zoom.');
  await expect(page.locator('#primary-label')).toHaveText('PLAY');
  await expect(page.locator('#primary-button')).toHaveAttribute('aria-label', 'PLAY · Iniciar escucha');
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#output-select')).toBeDisabled();
  let diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.scanned).toBe(false);
  expect(diag.permission).toBe('prompt');

  // Primer toque: solo permiso + enumeración. No debe quedarse escuchando a escondidas.
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => {
    const data = window.soundrelayDiagnostics();
    return data.scanned && !data.busy;
  });
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.permission).toBe('granted');
  expect(diag.plan.engine).toBe('direct');
  expect(diag.plan.sink).toBe('selected');
  expect(diag.plan.limitation).toBe('none');
  expect(diag.input.label).toBe('Zoom G2 Four: Audio (USB)');
  expect(diag.output.label).toBe('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await expect(page.locator('#zoom-detail')).toHaveText('Listo para escuchar.');
  await expect(page.locator('#input-select')).toHaveValue('zoom-input-test');
  await expect(page.locator('#output-select')).toHaveValue('auto');
  await expect(page.locator('#output-select')).toBeEnabled();
  await expect(page.locator('#banner')).toBeHidden();

  const mockState = await page.evaluate(() => window.__soundrelayMock);
  expect(mockState.gumCalls).toBe(1);
  expect(mockState.lastConstraints.audio.echoCancellation).toBe(false);
  expect(mockState.lastConstraints.audio.noiseSuppression).toBe(false);
  expect(mockState.lastConstraints.audio.autoGainControl).toBe(false);

  // Segundo toque: escucha real por Web Audio con setSinkId al altavoz integrado.
  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);

  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.plan.engine).toBe('direct');
  expect(diag.plan.sink).toBe('selected');
  expect(diag.output.label).toBe('Altavoces del MacBook Pro (Built-in)');
  expect(diag.output.isBuiltIn).toBe(true);
  expect(diag.metrics.engine).toBe('direct');
  expect(diag.metrics.contextState).toBe('running');
  expect(diag.metrics.sampleRate).toBe(44100);
  expect(diag.metrics.contextSinkId).toBe(diag.output.deviceId);
  expect(diag.metrics.trackLabel).toBe('Zoom G2 Four: Audio (USB)');
  expect(diag.metrics.trackSettings.channelCount).toBe(2);
  expect(diag.level.db).toBeGreaterThan(-50);

  await expect(page.locator('#primary-label')).toHaveText('STOP');
  await expect(page.locator('#primary-button')).toHaveAttribute('aria-label', 'STOP · Detener escucha');
  await expect(page.locator('#primary-caption')).toHaveText('En directo');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#zoom-detail')).toHaveText('En directo · 44,1 kHz · 2 canales');
  await expect(page.locator('#latency-value')).toHaveText(/^≈ \d+ ms$/);
  await expect(page.locator('#level-db')).toHaveText(/dBFS$/);
  await expect(page.locator('#input-select')).toBeDisabled();
  await expect(page.locator('#output-select')).toBeDisabled();
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('audio')).toHaveCount(0);
  await expect(page.locator('#volume-value')).toHaveText('100 %');
  await expect(page.locator('#volume-range')).toBeEnabled();

  // Volumen: se puede subir en caliente hasta 400 % (+12 dB) sin tocar la señal.
  expect(diag.metrics.gainValue).toBeCloseTo(1, 1);
  const baseDb = diag.level.db;
  await page.locator('#volume-range').evaluate((element) => {
    element.value = '200';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#volume-value')).toHaveText('200 %');
  await page.waitForFunction(() => {
    const data = window.soundrelayDiagnostics();
    return Boolean(data.listening) && data.metrics.gainValue > 1.8;
  });
  // El medidor va después de la ganancia: debe reflejar el nivel real de salida.
  await page.waitForFunction(
    (previousDb) => {
      const data = window.soundrelayDiagnostics();
      return Boolean(data.listening) && data.level.db > previousDb + 3;
    },
    baseDb,
    { timeout: 5000 },
  );
  diag = await getDiagnostics(page);
  expect(diag.prefs.volume).toBeCloseTo(2, 5);
  expect(diag.metrics.gainValue).toBeGreaterThan(1.8);
  expect(diag.level.db).toBeGreaterThan(baseDb + 3);
  await expect(page.locator('#volume-range')).toHaveAttribute('aria-valuetext', /200 % \(\+6,0 dB\)/);

  // Detener: libera pista, medidor y estado.
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.level).toBeNull();
  expect(diag.error).toBeNull();
  await expect(page.locator('#primary-label')).toHaveText('PLAY');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await expect(page.locator('#zoom-detail')).toHaveText('Listo para escuchar.');
  await expect(page.locator('#level-db')).toHaveText('— dBFS');
  await expect(page.locator('#input-select')).toBeEnabled();
  expect(
    await page.evaluate(() => window.__mockStream.getAudioTracks()[0].readyState),
  ).toBe('ended');

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('la ruta con elemento <audio> usa HTMLMediaElement.setSinkId y se detiene limpiamente', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true },
    path: '/?route=element',
  });

  let diag = await getDiagnostics(page);
  expect(diag.routePref).toBe('element');
  expect(diag.plan.engine).toBe('element');
  expect(diag.plan.sink).toBe('selected');
  expect(diag.plan.limitation).toBe('none');
  expect(diag.output.label).toBe('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#latency-value')).toHaveText('Indirecta');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);

  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.plan.engine).toBe('element');
  expect(diag.plan.sink).toBe('selected');
  expect(diag.metrics.engine).toBe('element');
  expect(diag.metrics.contextState).toBe('running');
  expect(diag.metrics.elementPaused).toBe(false);
  expect(diag.metrics.elementSinkId).toBe(diag.output.deviceId);
  // El contexto de Web Audio no debe estar forzado a la salida: el audio va
  // por el elemento <audio>, no por AudioContext.destination.
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  expect(diag.level.db).toBeGreaterThan(-50);

  await expect(page.locator('#primary-label')).toHaveText('STOP');
  await expect(page.locator('#latency-value')).toHaveText('Indirecta');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');

  const audioState = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('audio')];
    return nodes.map((node) => ({
      paused: node.paused,
      hasStream: Boolean(node.srcObject),
      sinkId: node.sinkId,
      playsInline: node.hasAttribute('playsinline'),
    }));
  });
  expect(audioState).toHaveLength(1);
  expect(audioState[0]).toEqual({
    paused: false,
    hasStream: true,
    sinkId: diag.output.deviceId,
    playsInline: true,
  });

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  const stopped = await page.evaluate(() => {
    const node = document.querySelector('audio');
    return {
      paused: node.paused,
      hasStream: Boolean(node.srcObject),
      trackState: window.__mockStream.getAudioTracks()[0].readyState,
    };
  });
  expect(stopped).toEqual({ paused: true, hasStream: false, trackState: 'ended' });
  await expect(page.locator('#latency-value')).toHaveText('Indirecta');
  await expect(page.locator('#primary-label')).toHaveText('PLAY');

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('sin Zoom: lo indica claramente y permite escuchar una entrada genérica', async ({ browser }) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: false },
  });

  await expect(page.locator('#zoom-chip-text')).toHaveText('No detectado');
  await expect(page.locator('#zoom-detail')).toHaveText('Conecta el Zoom por USB-C.');
  await expect(page.locator('#input-select')).toHaveValue('default');
  await expect(page.locator('#banner')).toBeHidden();

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  let diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.usingZoom).toBe(false);
  expect(diag.input.label).toBe('Micrófono interno');
  expect(diag.output.label).toBe('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#primary-label')).toHaveText('STOP');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#zoom-detail')).toHaveText('Entrada activa: «Micrófono interno».');
  await expect(page.locator('#input-select')).toBeDisabled();
  await expect(page.locator('#banner')).toBeHidden();

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  diag = await getDiagnostics(page);
  expect(diag.usingZoom).toBe(false);
  await expect(page.locator('#zoom-chip-text')).toHaveText('No detectado');
  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('permiso denegado: muestra el error, permite reintentar y se recupera', async ({ browser }) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: {
      zoom: true,
      gated: true,
      permissionOverride: 'prompt',
      gumError: 'NotAllowedError',
    },
  });

  await expect(page.locator('#zoom-chip-text')).toHaveText('Sin detectar');
  await page.locator('#primary-button').click();
  await expect(page.locator('#banner-title')).toHaveText('Micrófono bloqueado');
  await expect(page.locator('#banner-body')).toContainText('Permiso denegado.');
  await expect(page.locator('#banner-action')).toHaveText('Volver a detectar');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Sin acceso');
  await expect(page.locator('#zoom-detail')).toHaveText('Activa el micrófono en el navegador.');
  await expect(page.locator('#primary-label')).toHaveText('PLAY');

  let diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.error.code).toBe('PERMISSION_DENIED');
  expect(diag.permission).toBe('denied');

  // El usuario concede el permiso y reintenta desde el propio aviso.
  await page.evaluate(() => {
    window.__soundrelayMock.gumError = null;
  });
  await page.locator('#banner-action').click();
  await page.waitForFunction(() => {
    const data = window.soundrelayDiagnostics();
    return data.scanned && !data.busy;
  });
  diag = await getDiagnostics(page);
  expect(diag.permission).toBe('granted');
  expect(diag.listening).toBe(false);
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  expect((await getDiagnostics(page)).listening).toBe(true);
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('Android: indica cómo elegir «Este teléfono» y escucha por la salida del sistema', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true, android: true, trackLabel: 'Zoom G2 Four: Audio (USB)' },
    userAgent: UA_ANDROID,
    isMobile: true,
  });

  let diag = await getDiagnostics(page);
  expect(diag.platform.isAndroid).toBe(true);
  expect(diag.plan.engine).toBe('direct');
  expect(diag.plan.sink).toBe('system');
  expect(diag.plan.limitation).toBe('android-system');
  expect(diag.plan.selectableOutputs).toHaveLength(0);

  await expect(page.locator('#zoom-chip-text')).toHaveText('No identificado');
  await expect(page.locator('#zoom-detail')).toHaveText('Se usará la entrada predeterminada.');
  await expect(page.locator('#output-select')).toBeDisabled();
  await expect(page.locator('#banner-title')).toHaveText('Android decide la salida');
  await expect(page.locator('#banner-body')).toContainText('Este teléfono');
  await expect(page.locator('#banner-action')).toBeHidden();
  await expect(page.locator('#latency-value')).toHaveText('Directa');

  // Puede empezar: Web Audio directo a la salida del sistema, sin setSinkId.
  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.metrics.contextState).toBe('running');
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  expect(diag.level.db).toBeGreaterThan(-50);
  // La pista activa sí revela que es el Zoom aunque enumerateDevices no lo nombre.
  expect(diag.metrics.trackLabel).toBe('Zoom G2 Four: Audio (USB)');
  expect(diag.usingZoom).toBe(true);
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#zoom-detail')).toHaveText('En directo · 44,1 kHz · 2 canales');
  await expect(page.locator('#banner-title')).toHaveText('Android decide la salida');
  await expect(page.locator('#primary-label')).toHaveText('STOP');

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('iOS anterior a 26: bloquea el inicio, lo explica y permite probar la salida del sistema', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    userAgent: UA_IPHONE_18,
    isMobile: true,
    mocks: {
      zoom: true,
      iosLabel: true,
      noRealOutputs: true,
      stripAudioContextSink: true,
      stripMediaElementSink: true,
      permissionOverride: 'granted',
    },
  });

  let diag = await getDiagnostics(page);
  expect(diag.platform.isIOS).toBe(true);
  expect(diag.plan.sink).toBe('system');
  expect(diag.plan.limitation).toBe('ios-unsupported');
  expect(diag.env.capabilities.mediaElementSetSinkId).toBe(false);
  expect(diag.env.capabilities.audioContextSetSinkId).toBe(false);

  await expect(page.locator('#banner-title')).toHaveText('Altavoz interno no disponible');
  await expect(page.locator('#banner-body')).toContainText('iOS/iPadOS 26+');
  await expect(page.locator('#banner-action')).toHaveText('Probar igualmente');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await expect(page.locator('#zoom-detail')).toHaveText('Altavoz interno no disponible.');
  await expect(page.locator('#primary-button')).toBeDisabled();

  await page.locator('#banner-action').click();
  await expect(page.locator('#banner-title')).toHaveText('Salida del sistema');
  await expect(page.locator('#banner-body')).toHaveText(
    'Este Safari no puede usar el altavoz interno.',
  );
  await expect(page.locator('#banner-action')).toBeHidden();
  await expect(page.locator('#primary-button')).toBeEnabled();

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.plan.engine).toBe('direct');
  expect(diag.plan.sink).toBe('system');
  expect(diag.plan.limitation).toBe('ios-unsupported');
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  expect(diag.level.db).toBeGreaterThan(-50);
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('iOS 26: sin AudioContext.setSinkId, elige el altavoz con el elemento <audio>', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    userAgent: UA_IPHONE_26,
    isMobile: true,
    mocks: {
      zoom: true,
      iosLabel: true,
      stripAudioContextSink: true,
      permissionOverride: 'granted',
    },
  });

  let diag = await getDiagnostics(page);
  expect(diag.platform.isIOS).toBe(true);
  expect(diag.platform.osMajor).toBe(26);
  expect(diag.env.capabilities.audioContextSetSinkId).toBe(false);
  expect(diag.env.capabilities.mediaElementSetSinkId).toBe(true);
  expect(diag.plan.engine).toBe('element');
  expect(diag.plan.sink).toBe('selected');
  expect(diag.plan.limitation).toBe('none');
  expect(diag.output.label).toBe('Altavoz del iPhone (Built-in)');
  expect(diag.output.isBuiltIn).toBe(true);
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await expect(page.locator('#latency-value')).toHaveText('Indirecta');

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.plan.engine).toBe('element');
  expect(diag.metrics.elementPaused).toBe(false);
  expect(diag.metrics.elementSinkId).toBe(diag.output.deviceId);
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#latency-value')).toHaveText('Indirecta');

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('si falla setSinkId en la ruta directa, muestra el error y no deja audio colgado', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true, failSetSinkId: true },
  });

  await page.locator('#primary-button').click();
  await expect(page.locator('#banner-title')).toHaveText('No se pudo usar esa salida');
  await expect(page.locator('#banner-body')).toContainText('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#banner-action')).toHaveText('Reintentar');
  await expect(page.locator('#primary-label')).toHaveText('PLAY');

  const diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.error.code).toBe('OUTPUT_ROUTE_FAILED');
  expect(diag.metrics).toBeNull();
  expect(await page.evaluate(() => window.__mockStream.getAudioTracks()[0].readyState)).toBe('ended');

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('en la ruta <audio>, si falla setSinkId ni siquiera pide el micrófono y deja la salida limpia', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true, failSetSinkId: true },
    path: '/?route=element',
  });

  await page.locator('#primary-button').click();
  await expect(page.locator('#banner-title')).toHaveText('No se pudo usar esa salida');
  await expect(page.locator('#banner-action')).toHaveText('Reintentar');
  await expect(page.locator('#primary-label')).toHaveText('PLAY');

  const diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.error.code).toBe('OUTPUT_ROUTE_FAILED');
  expect(diag.metrics).toBeNull();
  const after = await page.evaluate(() => ({
    gumCalls: window.__soundrelayMock.gumCalls,
    audio: [...document.querySelectorAll('audio')].map((node) => ({
      paused: node.paused,
      hasStream: Boolean(node.srcObject),
    })),
  }));
  expect(after.gumCalls).toBe(0);
  expect(after.audio).toEqual([{ paused: true, hasStream: false }]);

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('si hay Zoom pero está seleccionado el micrófono, avisa y permite cambiar al Zoom', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true },
  });

  // El usuario elige explícitamente el micrófono interno en el selector de entrada.
  await expect(page.locator('#input-select')).toHaveValue('zoom-input-test');
  await page.locator('#input-select').selectOption('internal-mic-test');
  await expect(page.locator('#input-select')).toHaveValue('internal-mic-test');

  await expect(page.locator('#banner-title')).toHaveText('El Zoom está disponible');
  await expect(page.locator('#banner-body')).toContainText('Micrófono interno');
  await expect(page.locator('#banner-action')).toHaveText('Usar el Zoom');
  await expect(page.locator('#zoom-detail')).toHaveText('Otra entrada seleccionada.');
  let diag = await getDiagnostics(page);
  expect(diag.input.label).toBe('Micrófono interno');
  expect(diag.usingZoom).toBe(false);
  expect(diag.zoomAvailableButUnused).toBe(true);

  // Si aun así inicia, la UI debe reflejar la captura real (micrófono) y seguir avisando.
  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.usingZoom).toBe(false);
  expect(diag.input.label).toBe('Micrófono interno');
  expect(diag.input.active).toBe(true);
  expect(diag.zoomAvailableButUnused).toBe(true);
  expect(diag.metrics.trackLabel).toBe('Micrófono interno');
  await expect(page.locator('#banner-title')).toHaveText('Estás usando otra entrada');
  await expect(page.locator('#banner-body')).toHaveText('La captura activa es «Micrófono interno».');
  await expect(page.locator('#banner-action')).toHaveText('Usar el Zoom');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#zoom-detail')).toHaveText('Entrada activa: «Micrófono interno».');
  await expect(page.locator('#input-select')).toBeDisabled();
  await expect(page.locator('#input-select')).toHaveValue('internal-mic-test');

  // «Usar el Zoom» detiene la captura del micrófono y deja seleccionado el Zoom.
  await page.locator('#banner-action').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  diag = await getDiagnostics(page);
  expect(diag.prefs.inputId).toBe('zoom-input-test');
  expect(diag.input.label).toBe('Zoom G2 Four: Audio (USB)');
  expect(diag.usingZoom).toBe(true);
  expect(diag.zoomAvailableButUnused).toBe(false);
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await expect(page.locator('#zoom-detail')).toHaveText('Listo para escuchar.');
  await expect(page.locator('#input-select')).toHaveValue('zoom-input-test');
  await expect(page.locator('#input-select')).toBeEnabled();
  await expect(page.locator('#primary-label')).toHaveText('PLAY');
  expect(await page.evaluate(() => window.__mockStream.getAudioTracks()[0].readyState)).toBe(
    'ended',
  );

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.usingZoom).toBe(true);
  expect(diag.input.label).toBe('Zoom G2 Four: Audio (USB)');
  expect(diag.metrics.trackLabel).toBe('Zoom G2 Four: Audio (USB)');
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#primary-label')).toHaveText('STOP');

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('solo una pestaña puede escuchar a la vez para no mezclar dos entradas', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true },
  });
  await page.locator('#primary-button').click();
  await waitForSignal(page);

  const page2 = await context.newPage();
  const pageErrors2 = [];
  const consoleErrors2 = [];
  page2.on('pageerror', (error) => pageErrors2.push(error.message));
  page2.on('console', (message) => {
    if (message.type() === 'error') consoleErrors2.push(message.text());
  });
  await page2.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page2.waitForFunction(() => typeof window.soundrelayDiagnostics === 'function');
  await page2.waitForTimeout(150);

  await page2.locator('#primary-button').click();
  await expect(page2.locator('#banner-title')).toHaveText('Otra pestaña está escuchando');
  await expect(page2.locator('#banner-body')).toContainText('Solo puede haber una escucha activa.');
  await expect(page2.locator('#banner-action')).toHaveText('Reintentar');
  await expect(page2.locator('#primary-label')).toHaveText('PLAY');

  let diag2 = await getDiagnostics(page2);
  expect(diag2.listening).toBe(false);
  expect(diag2.error.code).toBe('ALREADY_LISTENING');
  expect(await page2.evaluate(() => window.__mockStream.getAudioTracks()[0].readyState)).toBe(
    'ended',
  );
  // La primera pestaña sigue escuchando sin interrupciones.
  expect((await getDiagnostics(page)).listening).toBe(true);
  expect((await getDiagnostics(page)).error).toBeNull();

  // Al detener la primera, la segunda puede reintentar.
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  await page2.locator('#banner-action').click();
  await waitForSignal(page2);
  diag2 = await getDiagnostics(page2);
  expect(diag2.listening).toBe(true);
  expect(diag2.error).toBeNull();

  await page2.locator('#primary-button').click();
  await page2.waitForFunction(() => !window.soundrelayDiagnostics().listening);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors2).toEqual([]);
  expect(consoleErrors2).toEqual([]);
  await context.close();
});

test('la salida del sistema se puede elegir a mano desde el selector de salida', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true },
  });

  await expect(page.locator('#output-select')).toHaveValue('auto');
  await page.locator('#output-select').selectOption('system');
  let diag = await getDiagnostics(page);
  expect(diag.prefs.outputId).toBe('system');
  expect(diag.plan.engine).toBe('direct');
  expect(diag.plan.sink).toBe('system');
  expect(diag.plan.reason).toBe('system-forced');
  // Es una elección explícita: no debe aparecer un aviso de limitación.
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#zoom-detail')).toHaveText('Listo para escuchar.');

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.plan.sink).toBe('system');
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);

  await page.locator('#output-select').selectOption('auto');
  diag = await getDiagnostics(page);
  expect(diag.prefs.outputId).toBe('');
  expect(diag.plan.sink).toBe('selected');
  expect(diag.output.label).toBe('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#zoom-detail')).toHaveText('Listo para escuchar.');

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('accesibilidad: sin violaciones WCAG A/AA en reposo, escucha y aviso', async ({ browser }) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, { mocks: { zoom: true } });
  const scan = async () => {
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.length,
    }));
  };

  expect(await scan(), 'estado inicial').toEqual([]);

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  await page.waitForTimeout(400);
  expect(await scan(), 'escuchando').toEqual([]);

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);

  await page.locator('#input-select').selectOption('internal-mic-test');
  await expect(page.locator('#banner')).toBeVisible();
  expect(await scan(), 'aviso de otra entrada').toEqual([]);

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('PWA instalable: manifest, iconos y service worker activo', async ({ browser, request }) => {
  const manifestResponse = await request.get('/manifest.webmanifest');
  expect(manifestResponse.status()).toBe(200);
  const manifest = await manifestResponse.json();
  expect(manifest.name).toBe('SoundRelay');
  expect(manifest.short_name).toBe('SoundRelay');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('./');
  expect(manifest.scope).toBe('./');
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: '192x192', type: 'image/png', purpose: 'any' }),
      expect.objectContaining({ sizes: '512x512', type: 'image/png', purpose: 'any' }),
      expect.objectContaining({ sizes: '512x512', type: 'image/png', purpose: 'maskable' }),
    ]),
  );
  for (const icon of manifest.icons) {
    const response = await request.get(`/${icon.src}`);
    expect(response.status(), icon.src).toBe(200);
    expect(response.headers()['content-type'], icon.src).toContain('image/png');
  }
  const swResponse = await request.get('/sw.js');
  expect(swResponse.status()).toBe(200);
  expect(swResponse.headers()['content-type']).toContain('javascript');

  const { context, page, pageErrors, consoleErrors } = await openApp(browser, { mocks: { zoom: true } });
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    './assets/icon-180.png',
  );
  await page.waitForFunction(
    async () => {
      if (!('serviceWorker' in navigator)) return false;
      const registration = await navigator.serviceWorker.ready;
      return Boolean(registration.active);
    },
    null,
    { timeout: 10000 },
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.soundrelayDiagnostics === 'function');
  await page.waitForTimeout(250);
  const pwa = await page.evaluate(() => ({
    controller: Boolean(navigator.serviceWorker.controller),
    standaloneDisplay: window.matchMedia('(display-mode: standalone)').matches,
  }));
  expect(pwa.controller).toBe(true);
  expect(pwa.standaloneDisplay).toBe(false);

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('si se desconecta la entrada mientras escucha, se detiene e informa', async ({ browser }) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true },
  });

  await page.locator('#primary-button').click();
  await waitForSignal(page);

  await page.evaluate(() => {
    window.__mockTrack.dispatchEvent(new Event('ended'));
  });
  await expect(page.locator('#banner-title')).toHaveText('Entrada desconectada');
  await expect(page.locator('#banner-body')).toContainText('El dispositivo ya no está disponible.');
  await expect(page.locator('#banner-action')).toHaveText('Volver a detectar');
  await expect(page.locator('#primary-label')).toHaveText('PLAY');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');

  const diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.error.code).toBe('INPUT_DISCONNECTED');
  expect(diag.level).toBeNull();

  expectClean(pageErrors, consoleErrors);
  await context.close();
});
