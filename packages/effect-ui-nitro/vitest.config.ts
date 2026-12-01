import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // One Effect for the host, the screens and the note index.
    dedupe: ['effect'],
  },
  test: {
    // Plain Node: no DOM. The fake phone installs `nitroLayout` before any test imports the host.
    environment: 'node',
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
  },
})
