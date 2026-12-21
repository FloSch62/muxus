import { setTimeout as delay } from 'node:timers/promises';
import { terminalWebSocketProtocols } from '@muxus/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { ForwardManager } from '../../../server/src/forwards/forward-manager.js';
import { startServer, type RunningServer } from '../../../server/src/server.js';

const TOKEN = 'environment-gate-test-token';
const headers = { authorization: `Bearer ${TOKEN}` };
let server: RunningServer | undefined;

async function start(environmentReady?: Promise<void>): Promise<RunningServer> {
  server = await startServer({
    port: 0,
    token: TOKEN,
    databasePath: ':memory:',
    openBrowser: false,
    prettyLogs: false,
    staticRoot: '/path/that/does/not/exist',
    environmentReady,
  });
  return server;
}

afterEach(async () => {
  await server?.close();
  server = undefined;
  vi.restoreAllMocks();
});

describe('a server that starts before the login shell was read', () => {
  it('holds what may start programs, and answers what a window needs to appear', async () => {
    const environment = Promise.withResolvers<void>();
    const { app } = await start(environment.promise);
    let answered = false;
    const statistics = app.inject({ method: 'GET', url: '/api/host-stats/local', headers }).then((response) => {
      answered = true;
      return response;
    });
    for (const url of ['/api/workspaces', '/api/workspaces/latest', '/api/password-vault', '/api/ssh/config', '/api/profiles']) {
      expect((await app.inject({ method: 'GET', url, headers })).statusCode).toBe(200);
    }
    await delay(50);
    expect(answered).toBe(false);

    environment.resolve();
    expect((await statistics).statusCode).not.toBe(404);
  });

  it('refuses a request without the token at once', async () => {
    const { app } = await start(new Promise(() => undefined));
    expect((await app.inject({ method: 'GET', url: '/api/host-stats/local' })).statusCode).toBe(401);
  });

  it('opens a terminal socket only once the environment is there', async () => {
    const environment = Promise.withResolvers<void>();
    const { port } = await start(environment.promise);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`, terminalWebSocketProtocols(TOKEN));
    const failed = vi.fn();
    socket.on('error', failed);
    const opened = new Promise<void>((resolve) => socket.on('open', () => resolve()));
    await delay(100);
    expect(socket.readyState).toBe(WebSocket.CONNECTING);

    environment.resolve();
    await opened;
    expect(failed).not.toHaveBeenCalled();
    socket.terminate();
  });

  it('closes without waiting for the shell', async () => {
    const running = await start(new Promise(() => undefined));
    const held = running.app.inject({ method: 'GET', url: '/api/host-stats/local', headers });
    await delay(20);
    const outcome = await Promise.race([running.close().then(() => 'closed'), delay(1_500, 'still open')]);
    expect(outcome).toBe('closed');
    expect((await held).statusCode).toBe(503);
  });

  it('starts the tunnels afterwards, and not at all once it is closed', async () => {
    const autostart = vi.spyOn(ForwardManager.prototype, 'autostart');
    const environment = Promise.withResolvers<void>();
    await start(environment.promise);
    expect(autostart).not.toHaveBeenCalled();
    environment.resolve();
    await vi.waitFor(() => expect(autostart).toHaveBeenCalledTimes(1));
    await server!.close();

    const late = Promise.withResolvers<void>();
    await (await start(late.promise)).close();
    server = undefined;
    late.resolve();
    await delay(20);
    expect(autostart).toHaveBeenCalledTimes(1);

    await start();
    expect(autostart).toHaveBeenCalledTimes(2);
  });
});
