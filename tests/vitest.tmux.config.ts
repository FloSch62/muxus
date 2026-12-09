import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * tmux sessions against a real tmux behind a real OpenSSH server, in a
 * container: `pnpm test:tmux`. It needs Docker and builds an image from a
 * distribution's packages, so it is not part of `pnpm test`.
 */
export default defineConfig({
  test: {
    include: ['tmux/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tmux/container.ts'],
    testTimeout: 30_000,
    hookTimeout: 300_000,
    // One tmux per user, and tests that count its sessions.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@muxus/shared/ws-protocol': path.resolve(here, '../shared/src/ws-protocol.ts'),
      '@muxus/shared': path.resolve(here, '../shared/src/index.ts'),
    },
  },
});
