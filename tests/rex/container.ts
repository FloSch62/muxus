import { execFileSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { buildImage } from '../container-image.js';

const IMAGE = 'muxus-rex-test';

export interface RexServerHost {
  /** The container's name, for `docker exec`. */
  container: string;
  /** Port on 127.0.0.1 that reaches the container's sshd. */
  port: number;
  /** What `rex version` says in the image. */
  version: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    rex: RexServerHost;
  }
}

function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Resolves once sshd has sent its identification string. */
function sshdAnswers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once('data', (data) => done(data.toString().startsWith('SSH-')));
    socket.once('error', () => done(false));
    socket.once('close', () => resolve(false));
  });
}

export default async function setup(project: TestProject): Promise<() => void> {
  try {
    docker('version', '--format', '{{.Server.Version}}');
  } catch {
    throw new Error('The Rex tests need a running Docker daemon.');
  }
  const context = path.join(path.dirname(fileURLToPath(import.meta.url)), 'container');
  // Building downloads Rex from its vendor: it is not kept in this repository.
  await buildImage('-t', IMAGE, '--build-arg', `REX_CHANNEL=${process.env.MUXUS_REX_CHANNEL || 'preview'}`, context);

  const container = `muxus-rex-test-${process.pid}`;
  const stop = () => {
    try {
      docker('rm', '-f', container);
    } catch {
      // Already gone.
    }
  };
  try {
    docker('run', '-d', '--rm', '--name', container, '-p', '127.0.0.1::22', IMAGE);
    const port = Number(docker('port', container, '22').split('\n')[0]!.split(':').pop());
    const deadline = Date.now() + 60_000;
    while (!(await sshdAnswers(port))) {
      if (Date.now() > deadline) throw new Error('The Rex container did not come up.');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    project.provide('rex', { container, port, version: docker('exec', container, 'rex', 'version') });
  } catch (err) {
    stop();
    throw err;
  }
  return stop;
}
