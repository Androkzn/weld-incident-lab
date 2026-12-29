import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, defineConfig, devices } from '@playwright/test'
import { API_PORT, APP_URL, INGEST_URL, WEB_PORT } from './tests/e2e/environment.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

// Nothing is downloaded: a machine without Playwright's Chromium uses the installed Chrome.
const channel = process.env.CI || existsSync(chromium.executablePath()) ? undefined : 'chrome'

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  // One database, and a recorded decision changes what the queue shows.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    channel,
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run start -w @weld/api',
      cwd: ROOT,
      // Not /healthz: the servers start before the global setup has created the database.
      url: `http://127.0.0.1:${API_PORT}/.well-known/jwks.json`,
      reuseExistingServer: false,
      env: {
        PORT: String(API_PORT),
        APP_DATABASE_URL: APP_URL,
        INGEST_DATABASE_URL: INGEST_URL,
        MEDIA_BASE_URL: '/media',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: `npm run dev -w @weld/web -- --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: ROOT,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      // A development server on its usual port keeps running beside the suite.
      env: { API_PROXY: `http://127.0.0.1:${API_PORT}`, WEB_CACHE_DIR: 'node_modules/.vite-e2e' },
    },
  ],
})
