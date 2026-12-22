import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { SshProfile } from '@muxus/shared/ws-protocol';
import { SshConnectionManager, type ConnectIo } from '../../../server/src/ssh/connection-manager.js';
import { KnownHostsStore } from '../../../server/src/ssh/known-hosts.js';
import { loadConfigDocument } from '../../../server/src/ssh/ssh-config.js';
import { TelnetTransport } from '../../../server/src/telnet/telnet-transport.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'muxus-cancel-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const configFile = path.join(tmp, 'ssh_config');
writeFileSync(configFile, 'Host *\n  IdentityAgent none\n');

/** A port that accepts connections and never says a word, like a host that hangs. */
async function silentHost(): Promise<{ server: net.Server; port: number; live: Set<net.Socket>; dials: () => number }> {
  const live = new Set<net.Socket>();
  let dials = 0;
  const server = net.createServer((socket) => {
    dials += 1;
    live.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => live.delete(socket));
    socket.resume();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as net.AddressInfo).port, live, dials: () => dials };
}

function attempt(manager: SshConnectionManager, profile: SshProfile) {
  const controller = new AbortController();
  const io: ConnectIo = {
    status: () => undefined,
    prompt: () => Promise.reject(new Error('nobody is asked')),
    hostKey: () => Promise.resolve(true),
    signal: controller.signal,
  };
  const outcome = manager.connect(profile, io).then(
    () => 'connected',
    (err: Error) => err.message,
  );
  return { outcome, cancel: () => controller.abort() };
}

describe('giving up a connection that hangs', () => {
  const servers: net.Server[] = [];
  let manager: SshConnectionManager | undefined;

  afterEach(async () => {
    manager?.closeAll();
    manager = undefined;
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  });

  async function host() {
    const started = await silentHost();
    servers.push(started.server);
    return started;
  }

  function newManager(): SshConnectionManager {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    manager = new SshConnectionManager(log as never, {
      knownHosts: new KnownHostsStore(path.join(tmp, 'known_hosts'), path.join(tmp, 'none')),
      loadConfig: () => loadConfigDocument(configFile),
    });
    return manager;
  }

  const direct = (port: number): SshProfile => ({ kind: 'ssh', target: `root@127.0.0.1:${port}`, useConfig: false });

  it('hangs up at once, and the next attempt dials anew', async () => {
    const { port, live, dials } = await host();
    const connections = newManager();
    const first = attempt(connections, direct(port));
    await vi.waitFor(() => expect(live.size).toBe(1));

    first.cancel();
    const second = attempt(connections, direct(port));
    expect(await first.outcome).toBe('connection cancelled');
    await vi.waitFor(() => expect(dials()).toBe(2));
    await vi.waitFor(() => expect(live.size).toBe(1));
    second.cancel();
    expect(await second.outcome).toBe('connection cancelled');
  });

  it('goes on dialing for another terminal that waits for the same connection', async () => {
    const { port, live, dials } = await host();
    const connections = newManager();
    const first = attempt(connections, direct(port));
    await vi.waitFor(() => expect(live.size).toBe(1));
    const second = attempt(connections, direct(port));

    first.cancel();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(live.size).toBe(1);
    second.cancel();
    expect(await second.outcome).toBe('connection cancelled');
    await vi.waitFor(() => expect(live.size).toBe(0));
    expect(dials()).toBe(1);
  });

  it('does not move on to the next jump route', async () => {
    const primary = await host();
    const fallback = await host();
    const connections = newManager();
    const dial = attempt(connections, {
      kind: 'ssh',
      target: 'root@db.invalid',
      useConfig: false,
      proxyJump: [`127.0.0.1:${primary.port}`],
      proxyJumpFallbacks: [[`127.0.0.1:${fallback.port}`]],
    });
    await vi.waitFor(() => expect(primary.live.size).toBe(1));

    dial.cancel();
    expect(await dial.outcome).toBe('connection cancelled');
    expect(fallback.dials()).toBe(0);
  });

  it('ends a Telnet attempt', async () => {
    const { port } = await host();
    const controller = new AbortController();
    const dial = TelnetTransport.connect({ kind: 'telnet', host: '127.0.0.1', port }, 80, 24, controller.signal);
    controller.abort();
    await expect(dial).rejects.toThrow('connection cancelled');
  });
});
