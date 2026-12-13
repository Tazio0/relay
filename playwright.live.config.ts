import { defineConfig, devices } from '@playwright/test';

// The emulated-backend run: the production screens in e2e-live/ against tests/fakes/bridge.ts, which runs the
// real migrations in PostgreSQL. Build first with `npm run build:e2e-live`. It is NOT a test of the deployed
// Amplify backend or SDK; a separate preview check is needed.
const app = Number(process.env.E2E_LIVE_PORT ?? 3198);
const bridge = Number(process.env.BRIDGE_PORT ?? 3299);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: 'e2e-live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  use: {
    actionTimeout: 15_000,
    baseURL: `http://127.0.0.1:${app}`,
    trace: 'retain-on-failure',
    launchOptions: { ...(executablePath ? { executablePath } : {}), args: ['--no-sandbox'] },
  },
  projects: [
    { name: 'desktop-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    {
      command: 'node tests/fakes/bridge.ts',
      url: `http://127.0.0.1:${bridge}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Without this Playwright sends SIGKILL, the bridge never stops its PostgreSQL server, and every run leaks one.
      gracefulShutdown: { signal: 'SIGTERM', timeout: 20_000 },
      env: { BRIDGE_PORT: String(bridge), BRIDGE_ALLOW_ORIGIN: `http://127.0.0.1:${app}` },
    },
    {
      command: `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${app}`,
      url: `http://127.0.0.1:${app}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
      env: { RELAY_DIST_DIR: '.next-live' },
    },
  ],
});
