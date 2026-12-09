import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    include: ['unit/**/*.test.ts'],
    environment: 'node',
  },
  resolve: {
    // Tests exercise workspace sources directly — no build step required.
    alias: {
      '@muxus/shared/ws-protocol': path.resolve(here, '../shared/src/ws-protocol.ts'),
      '@muxus/shared': path.resolve(here, '../shared/src/index.ts'),
      // The client's xterm.js, for tests that run its parser.
      '@xterm/xterm': path.resolve(here, '../client/node_modules/@xterm/xterm/lib/xterm.mjs'),
    },
  },
});
