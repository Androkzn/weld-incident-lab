import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// The API listens on 3001 in development. Proxying keeps the browser on one origin, as in production.
// The end-to-end suite runs its own API on another port and points the proxy at it.
const API = process.env.API_PROXY ?? 'http://127.0.0.1:3001'

export default defineConfig({
  plugins: [react()],
  // Two development servers cannot share a cache, so the end-to-end suite brings its own.
  cacheDir: process.env.WEB_CACHE_DIR,
  server: {
    port: 5173,
    proxy: { '/v1': API, '/healthz': API, '/.well-known': API },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    exclude: ['tests/e2e/**'],
  },
})
