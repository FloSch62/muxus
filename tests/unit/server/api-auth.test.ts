import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';

// Passed through, only watched: how the server compares the bearer token.
const timingSafeEqual = vi.hoisted(() => vi.fn());
vi.mock('node:crypto', async (importOriginal) => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  timingSafeEqual.mockImplementation(crypto.timingSafeEqual);
  return { ...crypto, timingSafeEqual };
});

const TOKEN = 'api-auth-test-token';
let app: Awaited<ReturnType<typeof buildApp>>['app'];

beforeEach(async () => {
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
});

describe('API authentication', () => {
  it.each(['/%61pi/app/info', '/ap%69/app/info'])(
    'wants the token for %s, which the router decodes to an /api route',
    async (url) => {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(401);
    },
  );

  it('refuses requests addressed to another host name, as after DNS rebinding', async () => {
    const authorization = `Bearer ${TOKEN}`;
    const rebound = await app.inject({
      method: 'GET',
      url: '/api/app/info',
      headers: { host: 'rebind.attacker.example:3002', authorization },
    });
    expect(rebound.statusCode).toBe(421);
    for (const host of ['127.0.0.1:43210', 'localhost:43210']) {
      const response = await app.inject({ method: 'GET', url: '/api/app/info', headers: { host, authorization } });
      expect(response.statusCode).toBe(200);
    }
  });

  it('compares the token in constant time', async () => {
    const wrong = `Bearer ${'x'.repeat(TOKEN.length)}`;
    timingSafeEqual.mockClear();
    const response = await app.inject({ method: 'GET', url: '/api/app/info', headers: { authorization: wrong } });
    expect(response.statusCode).toBe(401);
    expect(timingSafeEqual).toHaveBeenCalledWith(Buffer.from(wrong), Buffer.from(`Bearer ${TOKEN}`));
  });

  it('still lets a drag download through to its own ticket check', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/sftp/nope/drag-download?ticket=x' });
    expect(response.json()).toMatchObject({ message: 'download ticket is missing or expired' });
  });
});
