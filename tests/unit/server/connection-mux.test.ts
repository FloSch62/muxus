import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Server } from 'ssh2';
import { afterEach, afterAll, describe, expect, it, vi } from 'vitest';
import type { SshProfile } from '@muxus/shared/ws-protocol';
import { SshConnectionManager, type ConnectIo } from '../../../server/src/ssh/connection-manager.js';
import { KnownHostsStore } from '../../../server/src/ssh/known-hosts.js';
import { loadConfigDocument } from '../../../server/src/ssh/ssh-config.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'muxus-mux-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const PASSWORD = 'secret';
const TERMINAL_ENV = ['COLORTERM=truecolor', 'TERM_PROGRAM=muxus-kitty', 'PI_IMAGE_PROTOCOL=kitty', 'PI_HYPERLINKS=1'];

// One host key for every fake server in the suite; generating RSA keys is the
// slow part of setup.
const HOST_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
}).privateKey;

const emptyConfig = path.join(tmp, 'ssh_config');
writeFileSync(emptyConfig, '');

interface ServerStats {
  connections: number;
  auths: number;
  envRequests: number;
  /** Every env request as NAME=value, in arrival order. */
  env: string[];
  execs: number;
  ptyRequests: number;
  sftpRequests: number;
  shells: number;
}

/**
 * Minimal sshd stand-in: password auth, PTY + shell sessions with an optional
 * per-connection shell cap (the MaxSessions failure mode), and rejected
 * exec/sftp probes so the manager falls back to plain shells.
 */
function startServer(opts: {
  maxShellsPerConnection?: number;
  /** Read at each exec, so a test can turn it on for a later connection. */
  disconnectOnExec?: boolean;
  /** What an exec prints before it ends, as a host that runs the shell probe does. */
  execOutput?: string;
  /** SFTP with the shell integration installed, instead of none. */
  integrationInstalled?: boolean;
  /** The first exec of a connection ends only once SFTP has been asked for too. */
  probeWaitsForSftp?: boolean;
  rejectPty?: boolean;
  /** Console servers that only serve interactive terminals reject shells with no pty. */
  requirePty?: boolean;
} = {}): Promise<{
  server: Server;
  port: number;
  stats: ServerStats;
}> {
  const stats: ServerStats = {
    connections: 0,
    auths: 0,
    envRequests: 0,
    env: [],
    execs: 0,
    ptyRequests: 0,
    sftpRequests: 0,
    shells: 0,
  };
  const server = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    stats.connections += 1;
    let shells = 0;
    let probe: (() => void) | undefined;
    let askedForSftp = false;
    conn.on('error', () => undefined);
    conn.on('authentication', (authCtx) => {
      if (authCtx.method === 'password' && authCtx.password === PASSWORD) {
        stats.auths += 1;
        authCtx.accept();
      } else {
        authCtx.reject(['password']);
      }
    });
    conn.on('ready', () => {
      conn.on('session', (acceptSession) => {
        const session = acceptSession();
        let hasPty = false;
        session.on('pty', (acceptPty, rejectPty) => {
          stats.ptyRequests += 1;
          if (opts.rejectPty) {
            rejectPty?.();
            return;
          }
          hasPty = true;
          acceptPty?.();
        });
        session.on('env', (acceptEnv, _rejectEnv, info) => {
          stats.envRequests += 1;
          stats.env.push(`${info.key}=${info.val}`);
          acceptEnv?.();
        });
        // Empty probe output means "no integrated shell" — the manager then
        // opens a plain shell, which is what these tests exercise.
        session.on('exec', (acceptExec) => {
          stats.execs += 1;
          if (opts.disconnectOnExec) {
            conn.end();
            return;
          }
          const stream = acceptExec();
          const answer = () => {
            if (opts.execOutput) stream.write(opts.execOutput);
            stream.exit(0);
            stream.end();
          };
          if (opts.probeWaitsForSftp && !hasPty && !askedForSftp) probe = answer;
          else answer();
        });
        session.on('sftp', (acceptSftp, rejectSftp) => {
          stats.sftpRequests += 1;
          if (!opts.integrationInstalled) {
            rejectSftp?.();
          } else {
            const sftp = acceptSftp();
            sftp.on('STAT', (id) => sftp.attrs(id, { mode: 0o100600, uid: 0, gid: 0, size: 12, atime: 0, mtime: 0 }));
          }
          askedForSftp = true;
          probe?.();
        });
        session.on('shell', (acceptShell, rejectShell) => {
          if (shells >= (opts.maxShellsPerConnection ?? Number.POSITIVE_INFINITY)) {
            rejectShell?.();
            return;
          }
          if (opts.requirePty && !hasPty) {
            rejectShell?.();
            return;
          }
          shells += 1;
          stats.shells += 1;
          acceptShell().write('ready\n');
        });
      });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: (server.address() as net.AddressInfo).port, stats });
    });
  });
}

let knownHostsCounter = 0;
function makeManager(
  configFile = emptyConfig,
  options: {
    disableSftpForHost?: (alias: string) => boolean;
    consoleCompatibilityForHost?: (alias: string) => boolean;
    systemOpenSshForHost?: (alias: string) => boolean;
  } = {},
): SshConnectionManager {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return new SshConnectionManager(log as never, {
    knownHosts: new KnownHostsStore(
      path.join(tmp, `known_hosts-${knownHostsCounter++}`),
      path.join(tmp, 'no-global-known-hosts'),
    ),
    loadConfig: () => loadConfigDocument(configFile),
    ...options,
  });
}

function makeIo(): { io: ConnectIo; prompts: string[]; hostKeyAsks: number[] } {
  const prompts: string[] = [];
  const hostKeyAsks: number[] = [];
  const io: ConnectIo = {
    status: () => undefined,
    prompt: (info) => {
      prompts.push(...info.prompts.map((p) => p.prompt));
      return Promise.resolve({
        answers: info.prompts.map(() => PASSWORD),
      });
    },
    hostKey: (challenge) => {
      hostKeyAsks.push(challenge.port);
      return Promise.resolve(true);
    },
  };
  return { io, prompts, hostKeyAsks };
}

function profile(port: number): SshProfile {
  return { kind: 'ssh', target: '127.0.0.1', user: 'tester', port, passwordOnly: true, useConfig: false };
}

/** ConnectIo that parks its dial at the auth prompt until released. */
function hangingIo(): { io: ConnectIo; prompted: Promise<void>; release: () => void } {
  let release: (() => void) | undefined;
  let shown!: () => void;
  const prompted = new Promise<void>((resolve) => {
    shown = resolve;
  });
  const io: ConnectIo = {
    status: () => undefined,
    prompt: () =>
      new Promise((resolve) => {
        release = () => resolve({ answers: [PASSWORD] });
        shown();
      }),
    hostKey: () => Promise.resolve(true),
  };
  return { io, prompted, release: () => release?.() };
}

describe('hosts set to system OpenSSH', () => {
  it('are not dialed by the built-in client', async () => {
    const configFile = path.join(tmp, 'system-openssh-config');
    writeFileSync(configFile, 'Host krb\n  HostName 127.0.0.1\n');
    const manager = makeManager(configFile, { systemOpenSshForHost: (alias) => alias === 'krb' });
    const profile: SshProfile = { kind: 'ssh', target: 'krb' };

    expect(manager.usesSystemOpenSsh(profile)).toBe(true);
    expect(manager.usesSystemOpenSsh({ kind: 'ssh', target: 'other' })).toBe(false);
    await expect(manager.connect(profile, makeIo().io)).rejects.toThrow('uses system OpenSSH');
  });
});

describe('SSH connection multiplexing', () => {
  let manager: SshConnectionManager | undefined;
  let server: Server | undefined;

  afterEach(async () => {
    manager?.closeAll();
    manager = undefined;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('multiplexes a second terminal onto the existing transport', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    const first = makeIo();
    const a = await manager.connectShell(profile(started.port), first.io, 80, 24, 'xterm-256color');
    const second = makeIo();
    const b = await manager.connectShell(profile(started.port), second.io, 80, 24, 'xterm-256color');

    expect(a.transport).toBe('new');
    expect(b.transport).toBe('shared');
    expect(b.lease.connection.id).toBe(a.lease.connection.id);
    expect(started.stats).toMatchObject({ connections: 1, auths: 1, shells: 2 });
    // Attaching to an established transport needs no auth or host-key round-trips.
    expect(second.prompts).toHaveLength(0);
    expect(second.hostKeyAsks).toHaveLength(0);

    // The transport survives its first session and closes with its last one.
    b.stream.close();
    b.lease.release();
    expect(manager.list()).toHaveLength(1);
    a.stream.close();
    a.lease.release();
    await vi.waitFor(() => expect(manager!.list()).toHaveLength(0));
  }, 15_000);

  it('adds config forwards requested by another alias on a shared transport', async () => {
    const started = await startServer();
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-forwards-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host first',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  DynamicForward 1080',
        '',
        'Host second',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  DynamicForward 1081',
      ].join('\n'),
    );
    manager = makeManager(configFile);

    const a = await manager.connectShell(
      { kind: 'ssh', target: 'first', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );
    const b = await manager.connectShell(
      { kind: 'ssh', target: 'second', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(b.transport).toBe('shared');
    expect(b.lease.connection.id).toBe(a.lease.connection.id);
    expect(b.lease.connection.configForwards).toEqual([
      { type: 'dynamic', bindPort: 1080 },
      { type: 'dynamic', bindPort: 1081 },
    ]);
  }, 15_000);

  it('collapses concurrent dials into one connection and one auth round-trip', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    const first = makeIo();
    const second = makeIo();
    const [a, b] = await Promise.all([
      manager.connectShell(profile(started.port), first.io, 80, 24, 'xterm-256color'),
      manager.connectShell(profile(started.port), second.io, 80, 24, 'xterm-256color'),
    ]);

    expect(started.stats).toMatchObject({ connections: 1, auths: 1, shells: 2 });
    expect([a.transport, b.transport].sort()).toEqual(['new', 'shared']);
    expect(b.lease.connection.id).toBe(a.lease.connection.id);
    // Only the session that started the dial answered prompts.
    expect(first.prompts.length + second.prompts.length).toBe(1);
  }, 15_000);

  it('falls back to a dedicated transport when the shared one refuses another session', async () => {
    const started = await startServer({ maxShellsPerConnection: 1 });
    server = started.server;
    manager = makeManager();

    const first = makeIo();
    const a = await manager.connectShell(profile(started.port), first.io, 80, 24, 'xterm-256color');
    const second = makeIo();
    const b = await manager.connectShell(profile(started.port), second.io, 80, 24, 'xterm-256color');

    expect(a.transport).toBe('new');
    expect(b.transport).toBe('overflow');
    expect(b.lease.connection.id).not.toBe(a.lease.connection.id);
    expect(started.stats).toMatchObject({ connections: 2, shells: 2 });
    // A third pane multiplexes onto the overflow transport instead of dialing again.
    const third = makeIo();
    const c = await manager.connectShell(profile(started.port), third.io, 80, 24, 'xterm-256color');
    expect(c.transport).toBe('overflow');
    expect(started.stats.connections).toBe(3);
  }, 15_000);

  it('honors the freshTransport escape hatch and retires the replaced transport', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    const first = makeIo();
    const a = await manager.connect(profile(started.port), first.io);
    const second = makeIo();
    const b = await manager.connect(profile(started.port), second.io, 'terminal', {
      freshTransport: 'wave-a',
    });

    expect(a.reused).toBe(false);
    expect(b.reused).toBe(false);
    expect(b.connection.id).not.toBe(a.connection.id);
    expect(started.stats.connections).toBe(2);

    // Later sessions multiplex onto the replacement, never the replaced one.
    const third = await manager.connect(profile(started.port), makeIo().io);
    expect(third.reused).toBe(true);
    expect(third.connection.id).toBe(b.connection.id);
    expect(started.stats.connections).toBe(2);
  }, 15_000);

  it('deduplicates same-gesture fresh transports without reusing the old one', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    const old = await manager.connect(profile(started.port), makeIo().io);
    const [first, second] = await Promise.all([
      manager.connect(profile(started.port), makeIo().io, 'terminal', {
        freshTransport: 'wave-b',
      }),
      manager.connect(profile(started.port), makeIo().io, 'terminal', {
        freshTransport: 'wave-b',
      }),
    ]);

    expect(first.connection.id).not.toBe(old.connection.id);
    expect(second.connection.id).toBe(first.connection.id);
    expect(started.stats.connections).toBe(2);

    // A straggler from the same gesture reuses the established replacement
    // instead of dialing yet another transport.
    const straggler = await manager.connect(profile(started.port), makeIo().io, 'terminal', {
      freshTransport: 'wave-b',
    });
    expect(straggler.reused).toBe(true);
    expect(straggler.connection.id).toBe(first.connection.id);
    expect(started.stats.connections).toBe(2);
  }, 15_000);

  it('never joins an in-flight dial from before the force reconnect', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    // A dial stuck at an unanswered auth prompt used to capture the forced
    // reconnect, which then inherited the hang it was meant to escape.
    const stuck = hangingIo();
    const hung = manager.connect(profile(started.port), stuck.io);
    hung.catch(() => undefined);
    await stuck.prompted;

    const fresh = await manager.connect(profile(started.port), makeIo().io, 'terminal', {
      freshTransport: 'wave-c',
    });
    expect(fresh.reused).toBe(false);
    expect(started.stats.connections).toBe(2);

    // Unblock the abandoned dial so teardown can close its transport cleanly.
    stuck.release();
    (await hung).release();
  }, 15_000);

  it('lets nobody who can be asked wait on a background dial', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    // A background dial gives up at the first question; here it is parked at
    // one, as it is for the moment before it does.
    const quiet = hangingIo();
    const background = manager.connect(profile(started.port), quiet.io, 'dial', { unattended: true });
    background.catch(() => undefined);
    await quiet.prompted;

    // Another background request waits on it rather than dialing a second time.
    const waiting = makeIo();
    const second = manager.connect(profile(started.port), waiting.io, 'dial', { unattended: true });
    second.catch(() => undefined);

    // A person's session dials for itself and is asked.
    const asked = makeIo();
    const own = await manager.connect(profile(started.port), asked.io);
    expect(own.reused).toBe(false);
    expect(asked.prompts.length).toBeGreaterThan(0);
    expect(waiting.prompts).toEqual([]);
    expect(started.stats.connections).toBe(2);

    quiet.release();
    const [first, joined] = await Promise.all([background, second]);
    expect(joined.connection.id).toBe(first.connection.id);
    expect(joined.reused).toBe(true);
    expect(started.stats.connections).toBe(2);
  }, 15_000);

  it('lets a background request wait on a dial a person is answering', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    const person = hangingIo();
    const theirs = manager.connect(profile(started.port), person.io);
    theirs.catch(() => undefined);
    await person.prompted;

    const quiet = makeIo();
    const background = manager.connect(profile(started.port), quiet.io, 'dial', { unattended: true });
    person.release();
    const [first, joined] = await Promise.all([theirs, background]);

    expect(joined.connection.id).toBe(first.connection.id);
    expect(quiet.prompts).toEqual([]);
    expect(started.stats.connections).toBe(1);
  }, 15_000);

  it('keeps a background dial that fails out of the warnings', async () => {
    const started = await startServer();
    server = started.server;
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    manager = new SshConnectionManager(log as never, {
      knownHosts: new KnownHostsStore(
        path.join(tmp, `known_hosts-${knownHostsCounter++}`),
        path.join(tmp, 'no-global-known-hosts'),
      ),
      loadConfig: () => loadConfigDocument(emptyConfig),
    });
    const failed = (level: 'warn' | 'debug') => log[level].mock.calls.filter((call) => call[1] === 'ssh dial failed').length;
    const refuse = (unattended: boolean): ConnectIo => ({
      status: () => undefined,
      prompt: () => Promise.reject(new Error('authentication cancelled')),
      hostKey: () => Promise.resolve(true),
      ...(unattended ? { unattended: () => true } : {}),
    });

    // It is tried again and again while a host is out of reach.
    await expect(manager.connect(profile(started.port), refuse(true), 'dial', { unattended: true })).rejects.toThrow();
    expect(failed('warn')).toBe(0);
    expect(failed('debug')).toBe(1);

    // What a person asked for is worth a warning when it fails.
    await expect(manager.connect(profile(started.port), refuse(false))).rejects.toThrow();
    expect(failed('warn')).toBe(1);
  }, 15_000);

  it('keeps overlapping force-reconnect gestures joinable side by side', async () => {
    const started = await startServer();
    server = started.server;
    manager = makeManager();

    // Two gestures with in-flight dials: a straggler from the first gesture
    // must join its own gesture's dial, not the newer one's, and never start
    // a third transport.
    const slowA = hangingIo();
    const dialA = manager.connect(profile(started.port), slowA.io, 'terminal', {
      freshTransport: 'wave-a',
    });
    dialA.catch(() => undefined);
    await slowA.prompted;
    const slowB = hangingIo();
    const dialB = manager.connect(profile(started.port), slowB.io, 'terminal', {
      freshTransport: 'wave-b',
    });
    dialB.catch(() => undefined);
    await slowB.prompted;

    const straggler = manager.connect(profile(started.port), makeIo().io, 'terminal', {
      freshTransport: 'wave-a',
    });
    slowA.release();
    slowB.release();
    const [a, b, joined] = await Promise.all([dialA, dialB, straggler]);

    expect(joined.reused).toBe(true);
    expect(joined.connection.id).toBe(a.connection.id);
    expect(b.connection.id).not.toBe(a.connection.id);
    expect(started.stats.connections).toBe(2);
  }, 15_000);

  it('gives concurrent overflow fallbacks their own dedicated transports', async () => {
    const started = await startServer({ maxShellsPerConnection: 1 });
    server = started.server;
    manager = makeManager();

    const a = await manager.connectShell(profile(started.port), makeIo().io, 80, 24, 'xterm-256color');
    // Two panes overflowing at once must not share one fallback dial — on a
    // MaxSessions=1 host the second shell would be refused with no retry.
    const [b, c] = await Promise.all([
      manager.connectShell(profile(started.port), makeIo().io, 80, 24, 'xterm-256color'),
      manager.connectShell(profile(started.port), makeIo().io, 80, 24, 'xterm-256color'),
    ]);

    expect(a.transport).toBe('new');
    expect([b.transport, c.transport]).toEqual(['overflow', 'overflow']);
    expect(
      new Set([a.lease.connection.id, b.lease.connection.id, c.lease.connection.id]).size,
    ).toBe(3);
    expect(started.stats).toMatchObject({ connections: 3, shells: 3 });
  }, 15_000);

  it('opens a plain shell in console mode when the host rejects pty-req', async () => {
    // Some network consoles reject pty-req; the shell must still open, without
    // exec or SFTP probes.
    const started = await startServer({ rejectPty: true });
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-console-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host console',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
      ].join('\n'),
    );
    manager = makeManager(configFile, {
      consoleCompatibilityForHost: (alias) => alias === 'console',
    });

    const shell = await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(shell.lease.connection.sftpAvailable).toBe(false);
    // The rejected pty-req costs a channel, so the shell arrives on the retry.
    expect(started.stats).toMatchObject({
      execs: 0,
      ptyRequests: 1,
      sftpRequests: 0,
      shells: 1,
    });
    await expect(shell.lease.connection.sftp()).rejects.toThrow(
      'SFTP is disabled for this host.',
    );
    expect(started.stats.sftpRequests).toBe(0);
  }, 15_000);

  it('allocates a PTY in console mode for hosts that require one', async () => {
    // Serial console servers such as Lantronix answer a shell request with
    // CHANNEL_FAILURE unless the channel already has a pty.
    const started = await startServer({ requirePty: true });
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-console-needs-pty-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host console',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  SetEnv TERM=xterm-256color',
      ].join('\n'),
    );
    manager = makeManager(configFile, {
      consoleCompatibilityForHost: (alias) => alias === 'console',
    });

    const shell = await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(shell.lease.connection.sftpAvailable).toBe(false);
    // Console mode sends no env requests: a serial console has no environment,
    // and appliances behind console servers are the least sure what to do with one.
    expect(started.stats).toMatchObject({
      envRequests: 0,
      execs: 0,
      ptyRequests: 1,
      sftpRequests: 0,
      shells: 1,
    });
  }, 15_000);

  it('still applies SetEnv for hosts outside console mode', async () => {
    const started = await startServer();
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-setenv-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host regular',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  SetEnv TERM=xterm-256color',
      ].join('\n'),
    );
    manager = makeManager(configFile);

    await manager.connectShell(
      { kind: 'ssh', target: 'regular', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(started.stats.envRequests).toBeGreaterThan(0);
    expect(started.stats.shells).toBe(1);
  }, 15_000);

  it('advertises the terminal capabilities unless SSH config says otherwise', async () => {
    const started = await startServer();
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-colorterm-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host plain',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        'Host chosen',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  SetEnv COLORTERM=24bit TERM_PROGRAM=custom PI_IMAGE_PROTOCOL=none PI_HYPERLINKS=0',
      ].join('\n'),
    );
    manager = makeManager(configFile);

    await manager.connectShell(
      { kind: 'ssh', target: 'plain', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );
    await manager.connectShell(
      { kind: 'ssh', target: 'chosen', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(started.stats.env).toEqual([
      ...TERMINAL_ENV,
      'COLORTERM=24bit', 'TERM_PROGRAM=custom', 'PI_IMAGE_PROTOCOL=none', 'PI_HYPERLINKS=0',
    ]);
  }, 15_000);

  it('preserves env requests for existing disable-SFTP hosts', async () => {
    const started = await startServer();
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-disable-sftp-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host legacy',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  SetEnv MUXUS_TEST=from-config',
      ].join('\n'),
    );
    manager = makeManager(configFile, {
      disableSftpForHost: (alias) => alias === 'legacy',
    });

    const shell = await manager.connectShell(
      { kind: 'ssh', target: 'legacy', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(shell.lease.connection.sftpAvailable).toBe(false);
    expect(started.stats).toMatchObject({
      envRequests: TERMINAL_ENV.length + 1,
      env: [...TERMINAL_ENV, 'MUXUS_TEST=from-config'],
      execs: 0,
      ptyRequests: 1,
      sftpRequests: 0,
      shells: 1,
    });
  }, 15_000);

  it('applies console compatibility to RemoteCommand sessions', async () => {
    const started = await startServer({ rejectPty: true });
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-console-command-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host console',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  SetEnv MUXUS_TEST=from-config',
        '  RemoteCommand show version',
        '  RequestTTY yes',
      ].join('\n'),
    );
    manager = makeManager(configFile, {
      consoleCompatibilityForHost: (alias) => alias === 'console',
    });

    const shell = await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(shell.lease.connection.sftpAvailable).toBe(false);
    expect(started.stats).toMatchObject({
      envRequests: 0,
      execs: 1,
      ptyRequests: 1,
      sftpRequests: 0,
      shells: 0,
    });
  }, 15_000);

  it('honors an explicit RequestTTY yes in console mode', async () => {
    const started = await startServer();
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-console-tty-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host console',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  RequestTTY yes',
      ].join('\n'),
    );
    manager = makeManager(configFile, {
      consoleCompatibilityForHost: (alias) => alias === 'console',
    });

    await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(started.stats).toMatchObject({
      execs: 0,
      ptyRequests: 1,
      sftpRequests: 0,
      shells: 1,
    });
  }, 15_000);

  it('automatically redials in plain-console mode when integration drops the transport', async () => {
    const started = await startServer({ disconnectOnExec: true });
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-auto-console-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host console',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
      ].join('\n'),
    );
    manager = makeManager(configFile);

    const first = await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(first.transport).toBe('new');
    expect(first.lease.connection.sftpAvailable).toBe(false);
    expect(started.stats).toMatchObject({ connections: 2, execs: 1, sftpRequests: 0, shells: 1 });

    // The inference is remembered for this manager lifetime, so subsequent
    // sessions reuse the compatible transport without probing again.
    const second = await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );
    expect(second.transport).toBe('shared');
    expect(second.lease.connection.id).toBe(first.lease.connection.id);
    expect(started.stats).toMatchObject({ connections: 2, execs: 1, sftpRequests: 0, shells: 2 });
    await expect(second.lease.connection.sftp()).rejects.toThrow(
      'SFTP is disabled for this host.',
    );
  }, 15_000);

  it('keeps integration for a host that ran the probe when a later connection is lost in setup', async () => {
    // A host that answered the probe is no console server. When the network
    // cuts a later connection off, falling back to plain-console mode for
    // the rest of the run would cost every new shell its integration.
    const serverOptions = {
      disconnectOnExec: false,
      // A shell Muxus does not integrate: the probe is answered, the shell stays plain.
      execOutput: '__MUXUS_SHELL__=/usr/bin/fish\n__MUXUS_HOME__=/home/tester\n',
    };
    const started = await startServer(serverOptions);
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-known-host-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      ['Host box', '  HostName 127.0.0.1', '  User tester', `  Port ${started.port}`].join('\n'),
    );
    manager = makeManager(configFile);
    const target: SshProfile = { kind: 'ssh', target: 'box', passwordOnly: true };

    const first = await manager.connectShell(target, makeIo().io, 80, 24, 'xterm-256color');
    expect(first.lease.connection.ranCommand()).toBe(true);
    first.stream.close();
    first.lease.release();

    serverOptions.disconnectOnExec = true;
    await expect(
      manager.connectShell(target, makeIo().io, 80, 24, 'xterm-256color'),
    ).rejects.toThrow('The SSH connection was lost while the shell was starting');
    // No third connection: nothing was redialed in plain-console mode.
    expect(started.stats).toMatchObject({ connections: 2, shells: 1 });

    serverOptions.disconnectOnExec = false;
    const next = await manager.connectShell(target, makeIo().io, 80, 24, 'xterm-256color');
    expect(next.transport).toBe('new');
    expect(next.lease.connection.sftpAvailable).toBe(true);
    expect(next.lease.connection.ranCommand()).toBe(true);
    expect(started.stats).toMatchObject({ connections: 3, execs: 3, shells: 2 });
  }, 15_000);

  it('opens SFTP beside the probe only on a host that took both before', async () => {
    const serverOptions = {
      integrationInstalled: true,
      probeWaitsForSftp: false,
      execOutput: '__MUXUS_SHELL__=/bin/bash\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/home/tester\n__MUXUS_UID__=\n__MUXUS_MACHINE__=\n',
    };
    const started = await startServer(serverOptions);
    server = started.server;
    manager = makeManager();
    const connect = async () => {
      const shell = await manager!.connectShell(profile(started.port), makeIo().io, 80, 24, 'xterm-256color');
      shell.stream.close();
      shell.lease.release();
      await vi.waitFor(() => expect(shell.lease.connection.transport.closed).toBe(true));
    };
    // The probe, then the terminal's own command: an integrated shell.
    await connect();
    expect(started.stats).toMatchObject({ connections: 1, execs: 2, sftpRequests: 1, shells: 0 });

    // Now SFTP is asked for before the probe has answered; otherwise this waits in vain.
    serverOptions.probeWaitsForSftp = true;
    await connect();
    expect(started.stats).toMatchObject({ connections: 2, execs: 4, sftpRequests: 2, shells: 0 });
  }, 15_000);

  it('does not share transports between disable-SFTP and console modes', async () => {
    const started = await startServer();
    server = started.server;
    const configFile = path.join(tmp, `ssh_config-sftp-isolation-${knownHostsCounter}`);
    writeFileSync(
      configFile,
      [
        'Host legacy console',
        '  HostName 127.0.0.1',
        '  User tester',
        `  Port ${started.port}`,
        '  SetEnv MUXUS_TEST=from-config',
      ].join('\n'),
    );
    manager = makeManager(configFile, {
      disableSftpForHost: (alias) => alias === 'legacy',
      consoleCompatibilityForHost: (alias) => alias === 'console',
    });

    const legacy = await manager.connectShell(
      { kind: 'ssh', target: 'legacy', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );
    const consoleShell = await manager.connectShell(
      { kind: 'ssh', target: 'console', passwordOnly: true },
      makeIo().io,
      80,
      24,
      'xterm-256color',
    );

    expect(consoleShell.lease.connection.id).not.toBe(legacy.lease.connection.id);
    expect(started.stats.connections).toBe(2);
    expect(started.stats.env).toEqual([...TERMINAL_ENV, 'MUXUS_TEST=from-config']);
  }, 15_000);
});
