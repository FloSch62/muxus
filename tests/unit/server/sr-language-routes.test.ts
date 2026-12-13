import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';
import { SRPLS_VERSION } from '../../../server/src/sr-language/release.js';

const TOKEN = 'sr-language-route-test-token';
const headers = { authorization: `Bearer ${TOKEN}` };
let app: Awaited<ReturnType<typeof buildApp>>['app'];
let home: string;

beforeEach(async () => {
  // srpls keeps its models in ~/.srpls: never the real one in a test.
  home = await mkdtemp(path.join(os.tmpdir(), 'muxus-sr-routes-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  ({ app } = await buildApp(
    resolveConfig({
      token: TOKEN,
      databasePath: ':memory:',
      openBrowser: false,
      prettyLogs: false,
      staticRoot: '/path/that/does/not/exist',
    }),
  ));
});

afterEach(async () => {
  await app.close();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

describe('SR language routes', () => {
  it('lists the models on this computer and removes one release', async () => {
    const release = path.join(home, '.srpls', 'srlinux', 'yang', 'srlinux_26.3.1');
    await mkdir(release, { recursive: true });
    await writeFile(path.join(release, 'a.yang'), 'module a {}');

    const listed = await app.inject({ method: 'GET', url: '/api/sr-language', headers });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({
      serverVersion: SRPLS_VERSION,
      modelsDirectory: path.join(home, '.srpls'),
      models: { sros: [], srlinux: [{ version: '26.3.1', bytes: 11 }] },
      running: { sros: null, srlinux: null },
    });

    const removed = await app.inject({ method: 'DELETE', url: '/api/sr-language/models/srlinux/26.3.1', headers });
    expect(removed.statusCode).toBe(200);
    await expect(stat(release)).rejects.toThrow();
    expect((await app.inject({ method: 'DELETE', url: '/api/sr-language/models/srlinux/26.3.1', headers })).statusCode).toBe(404);
  });

  it('refuses anything but a release, and asks for the token', async () => {
    for (const url of [
      '/api/sr-language/models/srlinux/..%2F..%2Fetc',
      '/api/sr-language/models/srlinux/26.3.1%2F..',
      '/api/sr-language/models/junos/26.3.1',
    ]) {
      expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: 'GET', url: '/api/sr-language' })).statusCode).toBe(401);
  });
});
