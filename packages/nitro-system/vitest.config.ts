import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Plain Node. The module's own JavaScript runs on Hermes, so no browser globals.
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
})
