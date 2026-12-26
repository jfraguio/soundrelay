import { defineConfig } from '@playwright/test';

/**
 * Pruebas E2E con Chrome instalado en el sistema (no descarga navegadores).
 * La captura real se simula con Web Audio porque el dispositivo falso de
 * captura de Chrome no es fiable en todos los entornos; las salidas y
 * setSinkId sí son reales.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 35_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    channel: process.env.PW_CHANNEL || 'chrome',
    headless: true,
    viewport: { width: 390, height: 844 },
    locale: 'es-ES',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node server.mjs --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: true,
    timeout: 15_000,
  },
});
