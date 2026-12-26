import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { getDiagnostics, installAudioMocks, scrollDialogTo, waitForSignal } from './audio-mocks.js';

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

test('primer uso: detecta el Zoom, pide permiso y escucha por Web Audio directo en el altavoz interno', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true, gated: true, permissionOverride: 'prompt' },
  });

  // Antes de detectar no hay etiquetas: no debe afirmar que el Zoom está listo.
  await expect(page.locator('#zoom-chip-text')).toHaveText('Sin detectar');
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');
  // Antes del permiso no debe avisar de una limitación que aún no se conoce.
  await expect(page.locator('#banner')).toBeHidden();
  await expect(page.locator('#summary-output')).toHaveText('Pendiente');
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
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');
  await expect(page.locator('#primary-hint')).toContainText('Permiso concedido');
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
  expect(diag.level.db).toBeGreaterThan(-40);
  // La señal debe ser estéreo de 44,1 kHz y sin procesado de voz.
  expect(mockState.lastConstraints.audio.sampleRate.ideal).toBe(44100);

  await expect(page.locator('#primary-label')).toHaveText('Detener escucha');
  await expect(page.locator('#primary-kicker')).toHaveText('En directo');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#summary-output')).toHaveText('Altavoz interno');
  await expect(page.locator('#summary-input')).toHaveText('Zoom G2 Four');
  await expect(page.locator('#summary-input')).toHaveAttribute('title', 'Zoom G2 Four: Audio (USB)');
  await expect(page.locator('#latency-value')).toHaveText(/^≈ \d+ ms$/);
  await expect(page.locator('#level-db')).toHaveText(/dBFS$/);
  await expect(page.locator('audio')).toHaveCount(0);

  // Ajustes: dispositivos correctos y controles bloqueados mientras se escucha.
  await page.locator('#open-settings').click();
  await expect(page.locator('#settings-dialog')).toHaveAttribute('open', '');
  await expect(page.locator('#permission-pill')).toHaveText('Micrófono: concedido');
  await expect(page.locator('#input-select')).toHaveValue('zoom-input-test');
  await expect(page.locator('#input-select')).toBeDisabled();
  await expect(page.locator('#output-select')).toHaveValue('auto');
  await expect(page.locator('#output-select')).toBeDisabled();
  await expect(page.locator('#route-select')).toHaveValue('auto');
  await expect(page.locator('#route-select')).toBeDisabled();
  await expect(page.locator('#output-help')).toContainText('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#rescan-button')).toBeDisabled();

  await page.locator('#volume-range').evaluate((element) => {
    element.value = '40';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#volume-value')).toHaveText('40 %');
  diag = await getDiagnostics(page);
  expect(diag.prefs.volume).toBeCloseTo(0.4, 5);
  expect(diag.listening).toBe(true);

  await page.locator('#close-settings').click();
  await expect(page.locator('#settings-dialog')).not.toHaveAttribute('open', '');

  // Detener: libera pista, medidor y estado.
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.level).toBeNull();
  expect(diag.error).toBeNull();
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await expect(page.locator('#level-db')).toHaveText('— dBFS');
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
  await expect(page.locator('#summary-latency')).toHaveText('Indirecta');
  await expect(page.locator('#summary-output')).toHaveText('Altavoz interno');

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
  expect(diag.level.db).toBeGreaterThan(-40);

  await expect(page.locator('#primary-label')).toHaveText('Detener escucha');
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

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('sin Zoom: lo indica claramente y permite escuchar una entrada genérica', async ({ browser }) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: false },
  });

  await expect(page.locator('#zoom-chip-text')).toHaveText('No detectado');
  await expect(page.locator('#zoom-detail')).toContainText('no el Zoom');
  await expect(page.locator('#summary-input')).toHaveText('Micrófono del MacBook Pro (Built-in)');
  await expect(page.locator('#summary-output')).toHaveText('Altavoz interno');

  await page.locator('#open-settings').click();
  await expect(page.locator('#input-help')).toContainText('No se ha encontrado el Zoom');
  await page.locator('#close-settings').click();

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  const diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.usingZoom).toBe(false);
  expect(diag.input.label).toBe('Micrófono interno');
  expect(diag.output.label).toBe('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#primary-label')).toHaveText('Detener escucha');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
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
  await expect(page.locator('#banner-title')).toHaveText('Permiso de micrófono denegado');
  await expect(page.locator('#banner-body')).toContainText('permite el micrófono');
  await expect(page.locator('#banner-action')).toHaveText('Volver a detectar');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Sin acceso');
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');
  await expect(page.locator('#zoom-detail')).toContainText('permiso de micrófono está denegado');

  let diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.error.code).toBe('PERMISSION_DENIED');
  expect(diag.permission).toBe('denied');

  await page.locator('#open-settings').click();
  await expect(page.locator('#permission-pill')).toHaveText('Micrófono: denegado');
  await expect(page.locator('#dialog-alert')).toBeVisible();
  await expect(page.locator('#dialog-alert-title')).toHaveText('Permiso de micrófono denegado');

  // El usuario concede el permiso y reintenta desde el propio diálogo.
  await page.evaluate(() => {
    window.__soundrelayMock.gumError = null;
  });
  await page.locator('#rescan-button').click();
  await page.waitForFunction(() => {
    const data = window.soundrelayDiagnostics();
    return data.scanned && !data.busy;
  });
  diag = await getDiagnostics(page);
  expect(diag.permission).toBe('granted');
  expect(diag.listening).toBe(false);
  await expect(page.locator('#permission-pill')).toHaveText('Micrófono: concedido');
  await expect(page.locator('#dialog-alert')).toBeHidden();
  await expect(page.locator('#rescan-button')).toBeEnabled();

  await page.locator('#close-settings').click();
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');
  await page.locator('#primary-button').click();
  await waitForSignal(page);
  expect((await getDiagnostics(page)).listening).toBe(true);
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('Android: explica que el sistema decide la salida y guía para elegir «Este teléfono»', async ({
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
  await expect(page.locator('#zoom-detail')).toContainText('no muestra el nombre USB del Zoom');
  await expect(page.locator('#summary-output')).toHaveText('Este teléfono');
  await expect(page.locator('#banner-title')).toHaveText('Android decide la salida');
  await expect(page.locator('#banner-body')).toContainText('Este teléfono');
  await expect(page.locator('#banner-action')).toHaveText('Cómo cambiar la salida');
  await expect(page.locator('#latency-value')).toHaveText('Directa');

  // El botón de aviso abre los ajustes con la guía ya desplegada.
  await page.locator('#banner-action').click();
  await expect(page.locator('#settings-dialog')).toHaveAttribute('open', '');
  await expect(page.locator('#guide-details')).toHaveAttribute('open', '');
  await expect(page.locator('#guide-title')).toHaveText('Android: escuchar por el altavoz del móvil');
  await expect(page.locator('#guide-list')).toContainText('Este teléfono');
  await expect(page.locator('#output-select')).toBeDisabled();
  await expect(page.locator('#output-select option')).toHaveText('Salida del sistema (no seleccionable)');
  await page.locator('#close-settings').click();

  // Puede empezar: Web Audio directo a la salida del sistema, sin setSinkId.
  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.metrics.contextState).toBe('running');
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  expect(diag.level.db).toBeGreaterThan(-40);
  // La pista activa sí revela que es el Zoom aunque enumerateDevices no lo nombre.
  expect(diag.metrics.trackLabel).toBe('Zoom G2 Four: Audio (USB)');
  expect(diag.usingZoom).toBe(true);
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#summary-input')).toHaveText('Zoom G2 Four');
  await expect(page.locator('#summary-input')).toHaveAttribute('title', 'Zoom G2 Four: Audio (USB)');
  await expect(page.locator('#banner-title')).toHaveText('Android decide la salida');
  await expect(page.locator('#primary-label')).toHaveText('Detener escucha');

  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);

  expectClean(pageErrors, consoleErrors);
  await context.close();
});

test('iOS anterior a 26: bloquea el inicio, lo explica y permite forzar la salida del sistema', async ({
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

  await expect(page.locator('#banner-title')).toHaveText('Este Safari no puede usar el altavoz interno');
  await expect(page.locator('#banner-body')).toContainText('iOS/iPadOS 26');
  await expect(page.locator('#banner-action')).toHaveText('Usar salida del sistema igualmente');
  await expect(page.locator('#summary-output')).toHaveText('No disponible');
  await expect(page.locator('#primary-button')).toBeDisabled();
  await expect(page.locator('#primary-hint')).toContainText('no puede usar el altavoz interno');

  await page.locator('#banner-action').click();
  await expect(page.locator('#banner-title')).toHaveText('Salida del sistema forzada');
  await expect(page.locator('#banner-body')).toContainText('puede ir al Zoom');
  await expect(page.locator('#primary-button')).toBeEnabled();
  await expect(page.locator('#primary-hint')).toContainText('Salida del sistema permitida');

  await page.locator('#primary-button').click();
  await waitForSignal(page);
  diag = await getDiagnostics(page);
  expect(diag.listening).toBe(true);
  expect(diag.error).toBeNull();
  expect(diag.plan.engine).toBe('direct');
  expect(diag.plan.sink).toBe('system');
  expect(diag.plan.limitation).toBe('ios-unsupported');
  expect(diag.metrics.contextSinkId === '' || diag.metrics.contextSinkId === 'default').toBe(true);
  expect(diag.level.db).toBeGreaterThan(-40);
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
  await expect(page.locator('#summary-output')).toHaveText('Altavoz interno');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');

  await page.locator('#open-settings').click();
  await expect(page.locator('#guide-title')).toHaveText('iPhone / iPad: escuchar por el altavoz interno');
  await scrollDialogTo(page, '#close-settings-footer');
  await page.locator('#close-settings-footer').click();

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

test('si falla setSinkId, no reproduce en silencio ni por el dispositivo equivocado: muestra el error', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true, failSetSinkId: true },
  });

  await page.locator('#primary-button').click();
  await expect(page.locator('#banner-title')).toHaveText('No se pudo usar el altavoz seleccionado');
  await expect(page.locator('#banner-body')).toContainText('Altavoces del MacBook Pro (Built-in)');
  await expect(page.locator('#banner-action')).toHaveText('Reintentar');
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');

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
  await expect(page.locator('#banner-title')).toHaveText('No se pudo usar el altavoz seleccionado');
  await expect(page.locator('#banner-action')).toHaveText('Reintentar');
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');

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

test('si hay Zoom pero está seleccionado el micrófono, lo avisa y permite cambiar al Zoom', async ({
  browser,
}) => {
  const { context, page, pageErrors, consoleErrors } = await openApp(browser, {
    mocks: { zoom: true },
  });

  // El usuario elige explícitamente el micrófono interno en Dispositivos.
  await page.locator('#open-settings').click();
  await expect(page.locator('#input-select')).toHaveValue('zoom-input-test');
  await page.locator('#input-select').selectOption('internal-mic-test');
  await expect(page.locator('#input-select')).toHaveValue('internal-mic-test');
  await page.locator('#close-settings').click();

  await expect(page.locator('#banner-title')).toHaveText(
    'El Zoom está disponible, pero hay otra entrada seleccionada',
  );
  await expect(page.locator('#banner-action')).toHaveText('Usar el Zoom');
  await expect(page.locator('#zoom-detail')).toContainText('El Zoom está disponible');
  await expect(page.locator('#primary-hint')).toContainText('Pulsa «Usar el Zoom»');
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
  await expect(page.locator('#banner-title')).toHaveText('Estás escuchando otra entrada, no el Zoom');
  await expect(page.locator('#banner-body')).toContainText('Micrófono interno');
  await expect(page.locator('#banner-action')).toHaveText('Usar el Zoom');
  await expect(page.locator('#summary-input')).toHaveText('Micrófono interno');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Escuchando');
  await expect(page.locator('#zoom-detail')).toContainText('Escuchando «Micrófono interno»');

  await page.locator('#open-settings').click();
  await expect(page.locator('#input-select')).toHaveValue('internal-mic-test');
  await expect(page.locator('#input-help')).toContainText('no el Zoom');
  await page.locator('#close-settings').click();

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
  await expect(page.locator('#primary-hint')).toContainText('Entrada cambiada al Zoom');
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
  await expect(page.locator('#summary-input')).toHaveText('Zoom G2 Four');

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
  await expect(page2.locator('#banner-title')).toHaveText(
    'SoundRelay ya está escuchando en otra pestaña',
  );
  await expect(page2.locator('#banner-body')).toContainText('Solo puede haber una escucha activa');
  await expect(page2.locator('#banner-action')).toHaveText('Reintentar');
  await expect(page2.locator('#primary-label')).toHaveText('Iniciar escucha');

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

test('accesibilidad: sin violaciones WCAG A/AA en inicio, escucha y ajustes', async ({ browser }) => {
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

  await page.locator('#open-settings').click();
  await expect(page.locator('#settings-dialog')).toHaveAttribute('open', '');
  expect(await scan(), 'ajustes abiertos').toEqual([]);

  await scrollDialogTo(page, '#diagnostics-details summary');
  await page.locator('#diagnostics-details summary').click();
  await page.waitForTimeout(200);
  expect(await scan(), 'diagnóstico desplegado').toEqual([]);

  await page.locator('#close-settings').click();
  await page.locator('#primary-button').click();
  await page.waitForFunction(() => !window.soundrelayDiagnostics().listening);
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
  await expect(page.locator('#banner-title')).toHaveText('La entrada de audio se ha desconectado');
  await expect(page.locator('#banner-body')).toContainText('Vuelve a conectar el Zoom');
  await expect(page.locator('#banner-action')).toHaveText('Volver a detectar');
  await expect(page.locator('#primary-label')).toHaveText('Iniciar escucha');
  await expect(page.locator('#zoom-chip-text')).toHaveText('Detectado');

  const diag = await getDiagnostics(page);
  expect(diag.listening).toBe(false);
  expect(diag.error.code).toBe('INPUT_DISCONNECTED');
  expect(diag.level).toBeNull();

  expectClean(pageErrors, consoleErrors);
  await context.close();
});
