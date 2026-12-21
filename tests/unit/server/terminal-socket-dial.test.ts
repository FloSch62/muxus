import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TERMINAL_SESSION_CLOSE_REASON } from '@muxus/shared/ws-protocol';
import {
  registerTerminalSocket,
  TERMINAL_REATTACH_GRACE_MS,
  TransferableTerminalSocket,
} from '../../../server/src/ws/terminal-socket.js';
import { TerminalInputs } from '../../../server/src/ws/terminal-inputs.js';

afterEach(() => vi.useRealTimers());

class TestSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = this.OPEN;
  bufferedAmount = 0;
  readonly send = vi.fn();
  readonly ping = vi.fn();

  close(code?: number, reason?: string): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.emit('close', code ?? 1005, Buffer.from(reason ?? ''));
  }
}

describe('transferable terminal sockets', () => {
  it('buffers handoff output until attach and resumes it when cancelled', () => {
    const source = new TestSocket();
    const destination = new TestSocket();
    const terminal = new TransferableTerminalSocket('terminal-1', source as never);
    const onClose = vi.fn();
    const onMessage = vi.fn();
    terminal.on('close', onClose);
    terminal.on('message', onMessage);
    terminal.send(JSON.stringify({ op: 'session', terminalId: 'terminal-1' }));
    terminal.send(JSON.stringify({ op: 'ready', connId: 'connection-1' }));
    source.send.mockClear();

    source.emit('message', Buffer.from(JSON.stringify({ op: 'prepare-transfer' })), false);
    expect(source.send).toHaveBeenCalledWith(JSON.stringify({ op: 'transfer-ready' }));
    source.send.mockClear();
    terminal.send(Buffer.from('cancelled output'), { binary: true });
    expect(source.send).not.toHaveBeenCalled();

    source.emit('message', Buffer.from(JSON.stringify({ op: 'cancel-transfer' })), false);
    expect(source.send).toHaveBeenCalledWith(Buffer.from('cancelled output'), { binary: true });
    source.send.mockClear();

    source.emit('message', Buffer.from(JSON.stringify({ op: 'prepare-transfer' })), false);
    source.send.mockClear();
    terminal.send(Buffer.from('handoff output'), { binary: true });
    expect(source.send).not.toHaveBeenCalled();

    expect(terminal.attach(destination as never, 132, 43)).toBe(true);

    expect(source.readyState).toBe(3);
    expect(onClose).not.toHaveBeenCalled();
    expect(destination.send).toHaveBeenNthCalledWith(
      1,
      JSON.stringify({ op: 'session', terminalId: 'terminal-1' }),
    );
    expect(destination.send).toHaveBeenNthCalledWith(
      2,
      JSON.stringify({ op: 'ready', connId: 'connection-1' }),
    );
    expect(destination.send).toHaveBeenNthCalledWith(
      3,
      Buffer.from('handoff output'),
      { binary: true },
    );
    expect(onMessage).toHaveBeenCalledWith(
      Buffer.from(JSON.stringify({ op: 'resize', cols: 132, rows: 43 })),
      false,
    );

    destination.emit('message', Buffer.from('hello'), true);
    expect(onMessage).toHaveBeenLastCalledWith(Buffer.from('hello'), true);
    destination.close();
    expect(onClose).not.toHaveBeenCalled();
    terminal.close();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('retains and reattaches a session after an unexpected renderer close', () => {
    vi.useFakeTimers();
    const source = new TestSocket();
    const destination = new TestSocket();
    const terminal = new TransferableTerminalSocket('terminal-1', source as never);
    const onClose = vi.fn();
    terminal.on('close', onClose);
    terminal.send(JSON.stringify({ op: 'session', terminalId: 'terminal-1' }));
    terminal.send(JSON.stringify({ op: 'ready', connId: 'connection-1' }));
    source.send.mockClear();

    source.close();
    terminal.send(Buffer.from('output while asleep'), { binary: true });
    vi.advanceTimersByTime(TERMINAL_REATTACH_GRACE_MS - 1);

    expect(onClose).not.toHaveBeenCalled();
    expect(terminal.attach(destination as never, 120, 40)).toBe(true);
    expect(destination.send).toHaveBeenCalledWith(
      Buffer.from('output while asleep'),
      { binary: true },
    );

    vi.advanceTimersByTime(TERMINAL_REATTACH_GRACE_MS);
    expect(onClose).not.toHaveBeenCalled();
    terminal.close();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('tells a window that returns the folder its terminal was last said to be in', () => {
    const source = new TestSocket();
    const destination = new TestSocket();
    const terminal = new TransferableTerminalSocket('terminal-1', source as never);
    terminal.send(JSON.stringify({ op: 'ready', connId: 'connection-1' }));
    terminal.send(JSON.stringify({ op: 'terminal-cwd', cwd: '/home/alice' }));
    terminal.send(JSON.stringify({ op: 'terminal-cwd', cwd: '/srv/app' }));

    expect(terminal.attach(destination as never, 80, 24)).toBe(true);

    const sent = destination.send.mock.calls.map(([frame]) => String(frame));
    // After `ready`, which is when a window starts over, and only the newest.
    expect(sent).toEqual([
      JSON.stringify({ op: 'ready', connId: 'connection-1' }),
      JSON.stringify({ op: 'terminal-cwd', cwd: '/srv/app' }),
    ]);
  });

  it('ends a detached session after its reattachment grace expires', () => {
    vi.useFakeTimers();
    const source = new TestSocket();
    const terminal = new TransferableTerminalSocket('terminal-1', source as never);
    const onClose = vi.fn();
    terminal.on('close', onClose);

    source.close();
    vi.advanceTimersByTime(TERMINAL_REATTACH_GRACE_MS);

    expect(onClose).toHaveBeenCalledOnce();
    expect(terminal.attach(new TestSocket() as never, 80, 24)).toBe(false);
  });

  it('ends immediately when the renderer explicitly closes the session', () => {
    vi.useFakeTimers();
    const source = new TestSocket();
    const terminal = new TransferableTerminalSocket('terminal-1', source as never);
    const onClose = vi.fn();
    terminal.on('close', onClose);

    source.close(1000, TERMINAL_SESSION_CLOSE_REASON);

    expect(onClose).toHaveBeenCalledOnce();
    expect(terminal.attach(new TestSocket() as never, 80, 24)).toBe(false);
    vi.advanceTimersByTime(TERMINAL_REATTACH_GRACE_MS);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('terminal socket dial mode', () => {
  it('does not announce readiness until post-auth password saving finishes', async () => {
    let route!: (socket: TestSocket) => void;
    let finishPostAuth!: () => void;
    const postAuth = new Promise<void>((resolve) => {
      finishPostAuth = resolve;
    });
    const resolveProfile = vi.fn((profile: unknown) => profile);
    const release = vi.fn();
    const connect = vi.fn().mockResolvedValue({
      connection: {
        id: 'connection-1',
        host: 'router.example',
        user: 'alice',
        onClose: () => () => undefined,
        waitForPostAuth: () => postAuth,
      },
      release,
      reused: false,
    });
    const app = {
      get: (
        _path: string,
        _options: unknown,
        handler: (socket: TestSocket) => void,
      ) => {
        route = handler;
      },
      log: {
        info: vi.fn(),
        warn: vi.fn(),
      },
    };
    const ctx = {
      connections: { connect, resolveProfile },
      database: { recordOpenSshConnection: vi.fn() },
    };
    registerTerminalSocket(app as never, ctx as never);

    const socket = new TestSocket();
    route(socket);
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          op: 'dial',
          profile: { kind: 'ssh', target: 'router.example' },
        }),
      ),
      false,
    );

    await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
    expect(socket.send).not.toHaveBeenCalledWith(
      JSON.stringify({
        op: 'ready',
        connId: 'connection-1',
        host: 'router.example',
        user: 'alice',
      }),
    );

    finishPostAuth();
    await vi.waitFor(() =>
      expect(socket.send).toHaveBeenCalledWith(
        JSON.stringify({
          op: 'ready',
          connId: 'connection-1',
          host: 'router.example',
          user: 'alice',
        }),
      ),
    );
    const sessionFrame = socket.send.mock.calls
      .map(([frame]) => JSON.parse(String(frame)) as { op: string; terminalId?: string })
      .find((frame) => frame.op === 'session');
    expect(sessionFrame?.terminalId).toBeTruthy();

    const destination = new TestSocket();
    route(destination);
    destination.emit(
      'message',
      Buffer.from(JSON.stringify({
        op: 'attach',
        terminalId: sessionFrame!.terminalId,
        cols: 100,
        rows: 30,
      })),
      false,
    );

    expect(socket.readyState).toBe(3);
    expect(release).not.toHaveBeenCalled();
    expect(destination.send).toHaveBeenCalledWith(
      JSON.stringify({
        op: 'ready',
        connId: 'connection-1',
        host: 'router.example',
        user: 'alice',
      }),
    );
    destination.close(1000, TERMINAL_SESSION_CLOSE_REASON);
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('a quiet dial', () => {
  type Io = {
    status(message: string, options?: { transient?: boolean }): void;
    prompt(info: unknown): Promise<unknown>;
    hostKey(challenge: unknown): Promise<boolean>;
    unattended?(): boolean;
  };
  const PROMPT = { name: 'Password', instructions: '', prompts: [{ prompt: 'Password:', echo: false }] };

  /** One dial over a socket, with the login played by `login`. */
  async function dial(login: (io: Io) => Promise<unknown>, quiet = true) {
    let route!: (socket: TestSocket) => void;
    const connect = vi.fn((_profile: unknown, io: Io, _owner: string, _opts: unknown) => login(io));
    const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const app = {
      get: (_path: string, _options: unknown, handler: (socket: TestSocket) => void) => {
        route = handler;
      },
      log,
    };
    const ctx = {
      connections: { connect, resolveProfile: (profile: unknown) => profile },
      database: { recordOpenSshConnection: vi.fn() },
    };
    registerTerminalSocket(app as never, ctx as never);
    const socket = new TestSocket();
    route(socket);
    socket.emit(
      'message',
      Buffer.from(JSON.stringify({ op: 'dial', profile: { kind: 'ssh', target: 'router.example' }, ...(quiet ? { quiet: true } : {}) })),
      false,
    );
    await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
    const frames = () =>
      socket.send.mock.calls.map(([frame]) => JSON.parse(String(frame)) as { op: string; [key: string]: unknown });
    return { socket, connect, log, frames };
  }
  const established = () => ({
    connection: {
      id: 'connection-1',
      host: 'router.example',
      user: 'alice',
      onClose: () => () => undefined,
      waitForPostAuth: () => Promise.resolve(),
    },
    release: vi.fn(),
    reused: false,
  });

  it('releases a background login immediately when its window reloads', async () => {
    const lease = established();
    const { socket, frames } = await dial(() => Promise.resolve(lease));
    await vi.waitFor(() => expect(frames().some((frame) => frame.op === 'ready')).toBe(true));
    socket.close(1001);
    expect(lease.release).toHaveBeenCalledOnce();
  });

  it('is told apart for the connection manager, and gets through where nothing is asked', async () => {
    const { connect, frames } = await dial(() => Promise.resolve(established()));
    expect(connect.mock.calls[0]![2]).toBe('dial');
    expect(connect.mock.calls[0]![3]).toEqual({ unattended: true });
    expect(connect.mock.calls[0]![1].unattended?.()).toBe(true);
    await vi.waitFor(() => expect(frames().some((frame) => frame.op === 'ready')).toBe(true));
    expect(frames().find((frame) => frame.op === 'ready')).toMatchObject({ connId: 'connection-1' });
  });

  it('puts no question to anybody and says that an answer was wanted', async () => {
    const { socket, log, frames } = await dial(async (io) => {
      await io.prompt(PROMPT);
      return established();
    });
    await vi.waitFor(() => expect(socket.readyState).toBe(3));
    expect(frames().some((frame) => frame.op === 'auth-prompt')).toBe(false);
    expect(frames().at(-1)).toEqual({
      op: 'exit',
      code: 1,
      message: 'The login asks for something only you can give.',
      reason: 'failed',
      unanswered: true,
    });
    // Tried again and again for a host on screen: not a warning each time.
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.error).not.toHaveBeenCalled();
  });

  it('trusts no host key by itself', async () => {
    const { socket, frames } = await dial(async (io) => {
      if (!(await io.hostKey({ host: 'router.example', port: 22 }))) throw new Error('Host key verification failed.');
      return established();
    });
    await vi.waitFor(() => expect(socket.readyState).toBe(3));
    expect(frames().some((frame) => frame.op === 'host-key')).toBe(false);
    expect(frames().at(-1)).toMatchObject({ op: 'exit', reason: 'failed', unanswered: true });
  });

  it('counts a security key that wants a touch as a question', async () => {
    const { socket, frames } = await dial(async (io) => {
      if (io.unattended?.()) throw new Error('A security key is not used for a background connection.');
      return established();
    });
    await vi.waitFor(() => expect(socket.readyState).toBe(3));
    expect(frames().at(-1)).toMatchObject({ op: 'exit', unanswered: true });
  });

  it('says why a host could not be reached, which is not a question of answers', async () => {
    const { socket, log, frames } = await dial(() => Promise.reject(new Error('Timed out connecting to router.example:22.')));
    await vi.waitFor(() => expect(socket.readyState).toBe(3));
    expect(frames().at(-1)).toEqual({
      op: 'exit',
      code: 1,
      message: 'Timed out connecting to router.example:22.',
      reason: 'failed',
    });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('is not what a person’s dial is: that one is asked', async () => {
    const { socket, connect, frames } = await dial(async (io) => {
      await io.prompt(PROMPT);
      return established();
    }, false);
    expect(connect.mock.calls[0]![3]).toEqual({ unattended: false });
    expect('unattended' in connect.mock.calls[0]![1]).toBe(false);
    await vi.waitFor(() => expect(frames().some((frame) => frame.op === 'auth-prompt')).toBe(true));
    socket.emit('message', Buffer.from(JSON.stringify({ op: 'auth-response', answers: ['secret'] })), false);
    await vi.waitFor(() => expect(frames().some((frame) => frame.op === 'ready')).toBe(true));
  });
});

describe('terminal socket connect mode', () => {
  it.each([0, 1])('cleans up session forwards only after the last terminal (%i others, one background login)', async (others) => {
    let route!: (socket: TestSocket) => void;
    const stream = Object.assign(new EventEmitter(), {
      close: vi.fn(),
      write: vi.fn(),
      resize: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
    });
    const summary = {
      user: 'alice',
      host: 'router.example',
      port: 22,
      jumpHosts: [],
      proxyCommand: false,
      shared: false,
      authMethods: ['password'],
      compression: 'off',
      sftp: true,
      x11: 'off',
      agentForwarding: 'off',
    };
    const connectShell = vi.fn().mockResolvedValue({
      lease: {
        connection: {
          id: 'connection-1',
          host: 'router.example',
          user: 'alice',
          sftpAvailable: true,
          configForwards: [
            { type: 'local', bindPort: 8080, targetHost: 'db', targetPort: 5432 },
            { type: 'dynamic', bindPort: 1080 },
          ],
          onHealth: () => () => undefined,
          onClose: () => () => undefined,
        },
        release: vi.fn(),
      },
      stream,
      transport: 'new',
      summary,
    });
    const startConfig = vi
      .fn()
      .mockResolvedValueOnce({ info: { id: 'forward-1' }, started: true })
      .mockRejectedValueOnce(new Error('address already in use'));
    const app = {
      get: (_path: string, _options: unknown, handler: (socket: TestSocket) => void) => {
        route = handler;
      },
      log: { info: vi.fn(), warn: vi.fn() },
    };
    const ctx = {
      connections: {
        usesSystemOpenSsh: () => false,
        connectShell,
        resolveProfile: (profile: unknown) => profile,
        leaseCount: (_id: string, owners: string[]) => others + Number(owners.includes('dial')),
      },
      forwards: { startConfig, stop: vi.fn(), stopSessionForConnection: vi.fn() },
      database: {
        sessionLoggingPolicy: () => ({ enabled: false, logToFile: false, captureInput: false }),
      },
      terminalInputs: new TerminalInputs(),
    };
    registerTerminalSocket(app as never, ctx as never);

    const socket = new TestSocket();
    route(socket);
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          op: 'connect',
          profile: { kind: 'ssh', target: 'router.example' },
          cols: 80,
          rows: 24,
        }),
      ),
      false,
    );

    const frames = () =>
      socket.send.mock.calls
        .filter(([frame]) => typeof frame === 'string')
        .map(([frame]) => JSON.parse(String(frame)) as { op: string; summary?: unknown });
    await vi.waitFor(() => expect(frames().some((frame) => frame.op === 'ready')).toBe(true));
    expect(frames().find((frame) => frame.op === 'ready')?.summary).toEqual({
      ...summary,
      forwards: [{ type: 'local', bindPort: 8080, targetHost: 'db', targetPort: 5432 }],
    });
    socket.close(1000, TERMINAL_SESSION_CLOSE_REASON);
    expect(ctx.forwards.stopSessionForConnection).toHaveBeenCalledTimes(others === 0 ? 1 : 0);
  });

  it('runs a host set to system OpenSSH through its own transport', async () => {
    let route!: (socket: TestSocket) => void;
    const app = {
      get: (_path: string, _options: unknown, handler: (socket: TestSocket) => void) => {
        route = handler;
      },
      log: { info: vi.fn(), warn: vi.fn() },
    };
    const session = {
      id: 'system-ssh-1',
      sftpAvailable: true,
      write: vi.fn(),
      drain: vi.fn(async () => undefined),
      resize: vi.fn(),
      sendBreak: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      close: vi.fn(),
      onData: vi.fn(() => () => undefined),
      onClose: vi.fn(() => () => undefined),
      onError: vi.fn(() => () => undefined),
    };
    const start = vi.fn(() => session);
    const connectShell = vi.fn();
    const recordOpenSshConnection = vi.fn();
    const ctx = {
      connections: {
        usesSystemOpenSsh: () => true,
        sftpAllowedFor: () => true,
        listedMetadataAliasFor: () => 'krb',
        connectShell,
        resolveProfile: (profile: unknown) => profile,
      },
      systemOpenSsh: { start },
      database: {
        sessionLoggingPolicy: () => ({ enabled: false, logToFile: false, captureInput: false }),
        hostAntiIdle: () => undefined,
        hostLoginSequence: () => undefined,
        recordOpenSshConnection,
      },
      terminalInputs: new TerminalInputs(),
    };
    registerTerminalSocket(app as never, ctx as never);

    const socket = new TestSocket();
    route(socket);
    socket.emit(
      'message',
      Buffer.from(
        JSON.stringify({
          op: 'connect',
          profile: { kind: 'ssh', target: 'krb' },
          cols: 100,
          rows: 30,
        }),
      ),
      false,
    );

    const frames = () =>
      socket.send.mock.calls
        .filter(([frame]) => typeof frame === 'string')
        .map(([frame]) => JSON.parse(String(frame)) as { op: string });
    await vi.waitFor(() => expect(frames().some((frame) => frame.op === 'ready')).toBe(true));
    expect(frames().find((frame) => frame.op === 'ready')).toEqual({
      op: 'ready',
      connId: 'system-ssh-1',
      sftpAvailable: true,
      systemOpenSsh: true,
    });
    expect(start).toHaveBeenCalledWith({ kind: 'ssh', target: 'krb' }, 100, 30, true);
    expect(connectShell).not.toHaveBeenCalled();
    expect(recordOpenSshConnection).toHaveBeenCalledWith('krb');

    socket.close(1000, TERMINAL_SESSION_CLOSE_REASON);
    expect(session.close).toHaveBeenCalled();
  });
});
