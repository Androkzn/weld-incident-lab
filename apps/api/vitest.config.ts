import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Every test file rebuilds the same database, so files run one after another.
    fileParallelism: false,
    hookTimeout: 60_000,
  },
})
