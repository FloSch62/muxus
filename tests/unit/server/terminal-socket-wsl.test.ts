import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TERMINAL_SESSION_CLOSE_REASON } from '@muxus/shared/ws-protocol';
import { MuxusDatabase } from '../../../server/src/persistence/database.js';
import { TerminalInputs } from '../../../server/src/ws/terminal-inputs.js';
import { registerTerminalSocket } from '../../../server/src/ws/terminal-socket.js';

/** Counts the shells that were started; none of them is a real one. */
const shells = vi.hoisted(() => ({ started: 0 }));

vi.mock('../../../server/src/local/pty-manager.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/src/local/pty-manager.js')>()),
  spawnLocalPty: () => {
    shells.started += 1;
    return {
      shell: 'wsl.exe',
      pty: {
        pid: process.pid,
        onData: () => ({ dispose: () => undefined }),
        onExit: () => ({ dispose: () => undefined }),
        pause: vi.fn(),
        resume: vi.fn(),
        write: vi.fn(),
        resize: vi.fn(),
        kill: vi.fn(),
      },
    };
  },
}));

const platform = process.platform;
beforeEach(() => {
  shells.started = 0;
  // WSL is part of Windows, wherever the tests run.
  Object.defineProperty(process, 'platform', { value: 'win32' });
});
const databases: MuxusDatabase[] = [];
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  for (const database of databases.splice(0)) database.close();
});

class TestSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = this.OPEN;
  bufferedAmount = 0;
  readonly send = vi.fn();
  readonly ping = vi.fn();

  /** The tab was closed for good, as opposed to a window that lost its connection. */
  close(): void {
    if (this.readyState !== this.OPEN) return;
    this.readyState = 3;
    this.emit('close', 1000, Buffer.from(TERMINAL_SESSION_CLOSE_REASON));
  }

  control(message: unknown): void {
    this.emit('message', Buffer.from(JSON.stringify(message)), false);
  }

  frames(): Array<{ op: string; [key: string]: unknown }> {
    return this.send.mock.calls
      .filter(([frame]) => typeof frame === 'string')
      .map(([frame]) => JSON.parse(String(frame)) as { op: string });
  }
}

/** The WSL of a computer with one distribution, running or not. */
function fakeWsl(running: boolean) {
  return {
    resolve: vi.fn(async (name?: string) => name ?? 'Ubuntu'),
    isRunning: vi.fn(async () => running),
    prepare: vi.fn(async () => ({ distribution: 'Ubuntu' })),
    use: vi.fn((_name: string) => (): void => undefined),
  };
}

/** Ask for a shell in a distribution, the way a tab does. */
async function open(wsl: ReturnType<typeof fakeWsl>, args: string[], unattended: boolean): Promise<TestSocket> {
  const database = new MuxusDatabase(':memory:');
  databases.push(database);
  const socket = new TestSocket();
  let route!: (socket: TestSocket) => void;
  const app = {
    get: (_path: string, _options: unknown, handler: (socket: TestSocket) => void) => {
      route = handler;
    },
    log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  };
  const history = {
    beginSession: () => 'session-1',
    onSessionFailure: () => () => undefined,
    setSessionState: vi.fn(),
    setSessionTitle: vi.fn(),
    finishSession: vi.fn(),
    append: () => true,
    behind: false,
    stalledFor: () => false,
  };
  registerTerminalSocket(app as never, {
    config: {},
    vault: { secrets: () => [] },
    terminalInputs: new TerminalInputs(),
    database,
    history,
    wsl,
  } as never);
  route(socket);
  socket.control({
    op: 'connect',
    profile: { kind: 'local', shell: 'wsl.exe', args },
    cols: 80,
    rows: 24,
    ...(unattended ? { unattended: true } : {}),
  });
  await vi.waitFor(() => expect(socket.frames().some((frame) => frame.op === 'ready' || frame.op === 'exit')).toBe(true));
  return socket;
}

describe('a shell in a WSL distribution', () => {
  it('starts a stopped distribution when the person opens the tab', async () => {
    const wsl = fakeWsl(false);
    const socket = await open(wsl, ['-d', 'Ubuntu'], false);
    expect(wsl.prepare).toHaveBeenCalledTimes(1);
    expect(socket.frames().some((frame) => frame.op === 'ready')).toBe(true);
    expect(shells.started).toBe(1);
    socket.close();
  });

  it('starts it for a tab that comes back with the window too: what was open is open again', async () => {
    const wsl = fakeWsl(false);
    const socket = await open(wsl, ['-d', 'Ubuntu'], true);
    expect(wsl.prepare).toHaveBeenCalledTimes(1);
    expect(socket.frames().some((frame) => frame.op === 'exit')).toBe(false);
    expect(socket.frames().some((frame) => frame.op === 'ready')).toBe(true);
    expect(shells.started).toBe(1);
    socket.close();
  });

  it('keeps the distribution in use for as long as the tab is open', async () => {
    const wsl = fakeWsl(true);
    const release = vi.fn();
    wsl.use.mockReturnValue(release);
    const socket = await open(wsl, [], true);
    expect(wsl.use).toHaveBeenCalledWith('Ubuntu');
    expect(release).not.toHaveBeenCalled();
    socket.close();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
