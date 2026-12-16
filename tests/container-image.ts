import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

/** How long to wait before each further try. */
const RETRY_AFTER_MS = [5_000, 15_000, 30_000];

/**
 * Builds the image a container test runs in: `docker build` with these
 * arguments. The build pulls a base image and installs packages, and a
 * registry or a package mirror that fails for a moment would fail the whole
 * run, so the build is tried again. What the earlier tries did get is kept in
 * Docker's cache.
 */
export async function buildImage(...args: string[]): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      execFileSync('docker', ['build', '-q', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return;
    } catch (err) {
      const wait = RETRY_AFTER_MS[attempt];
      if (wait === undefined) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      console.warn(`The image did not build. Trying again in ${wait / 1000} s.\n${reason}`);
      await sleep(wait);
    }
  }
}
