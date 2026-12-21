import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';

const authorization = 'Bearer secret';
let app: Awaited<ReturnType<typeof buildApp>>['app'] | undefined;
let lines: string[];

async function start(logRequests: boolean) {
  ({ app } = await buildApp(
    resolveConfig({
      devToken: 'secret',
      databasePath: ':memory:',
      openBrowser: false,
      prettyLogs: false,
      logRequests,
    }),
  ));
  app.get('/api/fails', () => {
    throw new Error('out of order');
  });
  await app.ready();
  lines = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(...String(chunk).split('\n').filter(Boolean));
    return true;
  });
  return app;
}

const messages = () => lines.map((line) => (JSON.parse(line) as { msg: string }).msg);

beforeEach(() => vi.stubEnv('LOG_LEVEL', undefined));

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await app?.close();
  app = undefined;
});

describe('the log lines of a request', () => {
  it('are left out where nobody reads them, except for what the server failed at', async () => {
    const server = await start(false);
    expect((await server.inject({ url: '/api/logs', headers: { authorization } })).statusCode).toBe(200);
    expect(messages()).toEqual([]);

    expect((await server.inject({ url: '/api/fails', headers: { authorization } })).statusCode).toBe(500);
    expect(lines.map((line) => JSON.parse(line) as object)).toEqual([
      expect.objectContaining({
        req: expect.objectContaining({ method: 'GET', url: '/api/fails' }),
        res: { statusCode: 500 },
        msg: 'request completed',
      }),
    ]);
  });

  it('appear once debug logging is on', async () => {
    const server = await start(false);
    const setDebug = (debugEnabled: boolean) =>
      server.inject({ method: 'PUT', url: '/api/logs/settings', headers: { authorization }, payload: { debugEnabled } });
    await setDebug(true);
    lines = [];
    await server.inject({ url: '/api/logs', headers: { authorization } });
    expect(messages()).toEqual(['incoming request', 'request completed']);

    await setDebug(false);
    lines = [];
    await server.inject({ url: '/api/logs', headers: { authorization } });
    expect(messages()).toEqual([]);
  });

  it('are written by a server of its own, as ever', async () => {
    const server = await start(true);
    await server.inject({ url: '/api/logs', headers: { authorization } });
    expect(messages()).toEqual(['incoming request', 'request completed']);
  });
});
