import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Rex sessions against a real Rex server behind a real OpenSSH server, in a
 * container: `pnpm test:rex`. It needs Docker, and building the image
 * downloads Rex from its vendor, so it is not part of `pnpm test`.
 */
export default defineConfig({
  test: {
    include: ['rex/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['rex/container.ts'],
    testTimeout: 30_000,
    hookTimeout: 300_000,
    // One server per user, and tests that count its sessions.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      '@muxus/shared/ws-protocol': path.resolve(here, '../shared/src/ws-protocol.ts'),
      '@muxus/shared': path.resolve(here, '../shared/src/index.ts'),
    },
  },
});
