import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { SshError } from '../../../server/src/ssh/engine.js';
import { loginMessagesCommand } from '../../../server/src/ssh/login-messages.js';
import {
  openRemoteShell,
  parseShellProbe,
  RemoteShellTransportLostError,
  remoteShellCommand,
} from '../../../server/src/ssh/remote-shell-integration.js';

/** What every integrated shell's command starts with when no last login was read. */
const MESSAGES = loginMessagesCommand();

class StubChannel extends EventEmitter {
  destroy(): this {
    return this;
  }
}

/** The part of a transport that reports its own end, which a test brings about with `lose`. */
class StubTransport {
  closed = false;
  private readonly closeListeners = new Set<(reason?: string) => void>();

  onClose(listener: (reason?: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  closeListenerCount(): number {
    return this.closeListeners.size;
  }

  /** As the engine ends a connection: closed first, then the listeners hear of it. */
  lose(reason?: string): void {
    this.closed = true;
    for (const listener of this.closeListeners) listener(reason);
  }
}

function stubTransport(exec: unknown) {
  return Object.assign(new StubTransport(), { exec }) as never;
}

describe('remote shell integration', () => {
  it('probes, installs, and opens an integrated remote shell', async () => {
    const probeChannel = new StubChannel();
    const terminalChannel = new StubChannel();
    const commands: string[] = [];
    const setupOrder: string[] = [];
    // The probe runs without session options; only the terminal gets them.
    const exec = vi.fn(async (command: string, options?: unknown) => {
      commands.push(command);
      if (options) return terminalChannel;
      setupOrder.push('probe-start');
      setImmediate(() => {
        setupOrder.push('probe-finish');
        probeChannel.emit(
          'data',
          Buffer.from(
            '__MUXUS_SHELL__=/usr/bin/zsh\n' +
              '__MUXUS_ZDOTDIR__=\n' +
              '__MUXUS_HOME__=/home/u\n',
          ),
        );
        probeChannel.emit('close');
      });
      return probeChannel;
    });
    const writes: string[] = [];
    const directory = {
      isDirectory: () => true,
      isFile: () => false,
    };
    const sftp = {
      stat: async (remotePath: string) => {
        if (remotePath.endsWith('/.complete')) throw new Error('not found');
        return directory;
      },
      mkdir: async () => undefined,
      writeFile: async (remotePath: string) => {
        writes.push(remotePath);
      },
    };

    const result = await openRemoteShell(
      stubTransport(exec),
      async () => {
        setupOrder.push('sftp-start');
        return sftp as never;
      },
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
    );

    expect(result).toBe(terminalChannel);
    expect(setupOrder.slice(0, 3)).toEqual(['probe-start', 'probe-finish', 'sftp-start']);
    expect(commands[0]).toContain('"${SHELL-}" "${ZDOTDIR-}" "${HOME-}"');
    expect(commands[0]).not.toContain('\\${SHELL-}');
    expect(commands[1]).toMatch(
      /export ZDOTDIR='\/home\/u\/\.cache\/muxus\/shell-integration\/[a-f0-9]{12}\/zsh'/,
    );
    expect(writes).toHaveLength(4);
    expect(writes[0]).toMatch(/\/shell-integration\/[a-f0-9]{12}\/zsh\/\.zshenv$/);
    expect(writes[1]).toMatch(/\/shell-integration\/[a-f0-9]{12}\/zsh\/\.zprofile$/);
    expect(writes[2]).toMatch(/\/shell-integration\/[a-f0-9]{12}\/zsh\/\.zshrc$/);
    expect(writes[3]).toMatch(/\/shell-integration\/[a-f0-9]{12}\/\.complete$/);
  });

  it('reuses a completed content-addressed install without remote writes', async () => {
    const probeChannel = new StubChannel();
    const terminalChannel = new StubChannel();
    const commands: string[] = [];
    const exec = vi.fn(async (command: string, options?: unknown) => {
      commands.push(command);
      if (options) return terminalChannel;
      setImmediate(() => {
        probeChannel.emit(
          'data',
          Buffer.from(
            '__MUXUS_SHELL__=/bin/bash\n' +
              '__MUXUS_ZDOTDIR__=\n' +
              '__MUXUS_HOME__=/home/u\n',
          ),
        );
        probeChannel.emit('close');
      });
      return probeChannel;
    });
    const complete = { isFile: () => true };
    const sftp = {
      stat: vi.fn(async (_remotePath: string) => complete),
      mkdir: vi.fn(),
      writeFile: vi.fn(),
    };

    const result = await openRemoteShell(
      stubTransport(exec),
      async () => sftp as never,
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
    );

    expect(result).toBe(terminalChannel);
    expect(sftp.stat).toHaveBeenCalledOnce();
    expect(sftp.mkdir).not.toHaveBeenCalled();
    expect(sftp.writeFile).not.toHaveBeenCalled();
    expect(commands[1]).toMatch(
      /--rcfile '\/home\/u\/\.cache\/muxus\/shell-integration\/[a-f0-9]{12}\/bash-init\.bash'/,
    );
  });

  describe('further shells on a connection', () => {
    const options = { pty: { term: 'xterm-256color', cols: 80, rows: 24 } };

    /** A host whose integration folder is `installed` or not, and what it was asked. */
    function connectedHost(shellPath: string) {
      const host = { installed: true, writes: 0, probes: 0, made: [] as string[], shell: vi.fn(async () => new StubChannel()) };
      const exec = vi.fn(async (_command: string, sessionOptions?: unknown) => {
        const channel = new StubChannel();
        if (sessionOptions) return channel;
        host.probes++;
        setImmediate(() => {
          channel.emit(
            'data',
            Buffer.from(
              `__MUXUS_SHELL__=${shellPath}\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/home/u\n__MUXUS_UID__=\n__MUXUS_MACHINE__=\n`,
            ),
          );
          channel.emit('close');
        });
        return channel;
      });
      const present = new Set(['/home', '/home/u', '/home/u/.cache']);
      const sftp = {
        stat: async (path: string) => {
          if (path.endsWith('/.complete') && host.installed) return { isFile: () => true };
          if (!present.has(path)) throw new Error('No such file');
          return { isDirectory: () => true, isFile: () => false };
        },
        mkdir: async (path: string) => {
          if (!present.has(path.slice(0, path.lastIndexOf('/')))) throw new Error('No such file');
          present.add(path);
          host.made.push(path);
        },
        writeFile: async (path: string) => {
          if (!present.has(path.slice(0, path.lastIndexOf('/')))) throw new Error('No such file');
          host.writes++;
          if (path.endsWith('/.complete')) host.installed = true;
        },
      };
      const getSftp = vi.fn(async () => sftp as never);
      return Object.assign(host, { exec, getSftp, transport: Object.assign(stubTransport(exec), { shell: host.shell }) });
    }

    it('go by the first answer to the probe', async () => {
      const host = connectedHost('/bin/bash');
      const probe = { ranCommand: false, execRefused: false };
      await openRemoteShell(host.transport, host.getSftp, options, undefined, probe);
      await openRemoteShell(host.transport, host.getSftp, options, '/srv', probe);
      expect(host.probes).toBe(1);
      expect(host.exec).toHaveBeenCalledTimes(3);
      expect(host.exec.mock.calls[2]![0]).toBe(
        host.exec.mock.calls[1]![0].replace(MESSAGES, `${MESSAGES}export MUXUS_RESTORE_CWD='/srv'; `),
      );
      expect(host.writes).toBe(0);
    });

    it('install the scripts again when somebody has removed them meanwhile', async () => {
      const host = connectedHost('/usr/bin/zsh');
      const probe = { ranCommand: false, execRefused: false };
      await openRemoteShell(host.transport, host.getSftp, options, undefined, probe);
      expect(host.writes).toBe(0);

      host.installed = false;
      await openRemoteShell(host.transport, host.getSftp, options, undefined, probe);

      expect(host.probes).toBe(1);
      expect(host.made.map((path) => path.replace(/[a-f0-9]{12}/, 'version'))).toEqual([
        '/home/u/.cache/muxus',
        '/home/u/.cache/muxus/shell-integration',
        '/home/u/.cache/muxus/shell-integration/version',
        '/home/u/.cache/muxus/shell-integration/version/zsh',
      ]);
      expect(host.writes).toBe(4);
      expect(host.shell).not.toHaveBeenCalled();
    });

    it('stay plain, without another probe, where Muxus does not integrate the shell', async () => {
      const host = connectedHost('/usr/bin/fish');
      const probe = { ranCommand: false, execRefused: false };
      await openRemoteShell(host.transport, host.getSftp, options, undefined, probe);
      await openRemoteShell(host.transport, host.getSftp, options, undefined, probe);
      expect(host.probes).toBe(1);
      expect(host.shell).toHaveBeenCalledTimes(2);
      expect(host.getSftp).not.toHaveBeenCalled();
    });
  });

  it('creates folders one after the other on a server that does not take them in the order sent', async () => {
    const present = new Set(['/home', '/home/u']);
    const parent = (path: string) => path.slice(0, path.lastIndexOf('/'));
    const probeChannel = new StubChannel();
    const terminalChannel = new StubChannel();
    const exec = vi.fn(async (_command: string, options?: unknown) => {
      if (options) return terminalChannel;
      setImmediate(() => {
        probeChannel.emit('data', Buffer.from('__MUXUS_SHELL__=/bin/bash\n__MUXUS_HOME__=/home/u\n'));
        probeChannel.emit('close');
      });
      return probeChannel;
    });
    const written: string[] = [];
    let slower = 5;
    const sftp = {
      stat: async (path: string) => {
        if (!present.has(path)) throw new Error('No such file');
        return { isDirectory: () => true, isFile: () => false };
      },
      // What was sent last is dealt with first.
      mkdir: async (path: string) => {
        await new Promise((resolve) => setTimeout(resolve, slower--));
        if (!present.has(parent(path))) throw new Error('No such file');
        present.add(path);
      },
      writeFile: async (path: string) => {
        if (!present.has(parent(path))) throw new Error('No such file');
        written.push(path);
      },
    };

    const result = await openRemoteShell(
      stubTransport(exec),
      async () => sftp as never,
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
    );

    expect(result).toBe(terminalChannel);
    expect(written).toHaveLength(2);
  });

  it('reads the last login before the terminal session takes its place', async () => {
    const order: string[] = [];
    const probeChannel = new StubChannel();
    const exec = vi.fn(async (_command: string, options?: unknown) => {
      if (options) {
        order.push('terminal');
        return new StubChannel();
      }
      setImmediate(() => {
        probeChannel.emit(
          'data',
          Buffer.from(
            '__MUXUS_SHELL__=/bin/bash\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/root\n' +
              '__MUXUS_UID__=0\n__MUXUS_MACHINE__=arm-unknown-linux-gnueabihf\n',
          ),
        );
        probeChannel.emit('close');
      });
      return probeChannel;
    });
    // Root's record on a 32-bit Raspberry Pi: time, terminal, origin.
    const when = Date.UTC(2026, 11, 17, 22, 24, 10) / 1000;
    const record = Buffer.alloc(292);
    record.writeUInt32LE(when, 0);
    record.write('pts/0', 4);
    record.write('192.168.2.144', 36);
    const sftp = {
      stat: async () => ({ isFile: () => true }),
      open: async () => Buffer.from('handle'),
      fstat: async () => ({ size: record.length }),
      read: async (_handle: Buffer, offset: number, length: number) => {
        order.push('record');
        return record.subarray(offset, offset + length);
      },
      closeHandle: async () => undefined,
    };

    await openRemoteShell(
      stubTransport(exec),
      async () => sftp as never,
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
    );

    expect(exec.mock.calls[0]?.[0]).toContain('"${UID-}" "${MACHTYPE-}"');
    expect(order.at(-1)).toBe('terminal');
    expect(order).toContain('record');
    expect(exec.mock.calls.at(-1)?.[0]).toContain(
      ` muxus-login ${when} 192.168.2.144 2>/dev/null; exec '/bin/bash' --noprofile`,
    );
  });

  it('opens the integrated shell without the line when the last login cannot be read', async () => {
    const probeChannel = new StubChannel();
    const terminalChannel = new StubChannel();
    const exec = vi.fn(async (_command: string, options?: unknown) => {
      if (options) return terminalChannel;
      setImmediate(() => {
        probeChannel.emit(
          'data',
          Buffer.from(
            '__MUXUS_SHELL__=/bin/bash\n__MUXUS_HOME__=/home/u\n__MUXUS_UID__=1000\n__MUXUS_MACHINE__=x86_64-pc-linux-gnu\n',
          ),
        );
        probeChannel.emit('close');
      });
      return probeChannel;
    });
    const sftp = {
      stat: async () => ({ isFile: () => true }),
      open: async () => {
        throw new Error('No such file');
      },
    };

    const result = await openRemoteShell(
      stubTransport(exec),
      async () => sftp as never,
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
    );

    expect(result).toBe(terminalChannel);
    expect(exec.mock.calls.at(-1)?.[0]).toBe(
      `${MESSAGES}exec '/bin/bash' --noprofile --rcfile '/home/u/.cache/muxus/shell-integration/${
        /shell-integration\/([a-f0-9]{12})\//.exec(String(exec.mock.calls.at(-1)?.[0]))?.[1]
      }/bash-init.bash' -i`,
    );
  });

  it('does not request SFTP when the remote is not a supported Unix shell', async () => {
    const probeChannel = new StubChannel();
    const plainChannel = new StubChannel();
    const getSftp = vi.fn();
    const exec = vi.fn(async (_command: string) => {
      setImmediate(() => {
        probeChannel.emit('data', Buffer.from('console appliance\n'));
        probeChannel.emit('close');
      });
      return probeChannel;
    });

    const shell = vi.fn(async (_options: unknown) => plainChannel);
    const probe = { ranCommand: false, execRefused: false };
    const result = await openRemoteShell(
      Object.assign(stubTransport(exec), { shell }),
      getSftp,
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
      undefined,
      probe,
    );

    expect(result).toBe(plainChannel);
    expect(getSftp).not.toHaveBeenCalled();
    expect(shell).toHaveBeenCalledOnce();
    expect(probe).toEqual({ ranCommand: false, execRefused: false });
  });

  it('records a server that ran the probe, even in a shell it does not integrate', async () => {
    const probe = { ranCommand: false, execRefused: false };
    const exec = async (_command: string) => {
      const probeChannel = new StubChannel();
      setImmediate(() => {
        probeChannel.emit('data', Buffer.from('__MUXUS_SHELL__=/usr/bin/fish\n__MUXUS_HOME__=/home/u\n'));
        probeChannel.emit('close');
      });
      return probeChannel;
    };
    await openRemoteShell(
      Object.assign(stubTransport(exec), {
        shell: async (_options: unknown) => new StubChannel(),
      }),
      vi.fn(),
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
      undefined,
      probe,
    );
    expect(probe).toEqual({ ranCommand: true, execRefused: false, knownToAnswer: true });
  });

  describe('a probe that gets no answer', () => {
    const options = { pty: { term: 'xterm-256color', cols: 80, rows: 24 } };
    const BASH = '__MUXUS_SHELL__=/bin/bash\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/home/u\n';

    /** A host whose probe answers after `answerAfterMs`, or never. */
    function silentHost(answerAfterMs?: number) {
      const probeChannel = Object.assign(new StubChannel(), { destroy: vi.fn() });
      const terminalChannel = new StubChannel();
      const plainChannel = new StubChannel();
      const exec = vi.fn(async (_command: string, sessionOptions?: unknown) => {
        if (sessionOptions) return terminalChannel;
        if (answerAfterMs !== undefined) {
          setTimeout(() => {
            probeChannel.emit('data', Buffer.from(BASH));
            probeChannel.emit('close');
          }, answerAfterMs);
        }
        return probeChannel;
      });
      const shell = vi.fn(async (_options: unknown) => plainChannel);
      const sftp = { stat: async () => ({ isFile: () => true }) };
      return {
        transport: Object.assign(stubTransport(exec), { shell }),
        getSftp: async () => sftp as never,
        probeChannel,
        terminalChannel,
        plainChannel,
        shell,
      };
    }

    it('opens a plain shell after five seconds on a host nothing is known about', async () => {
      vi.useFakeTimers();
      try {
        const host = silentHost();
        const probe = { ranCommand: false, execRefused: false };
        const opening = openRemoteShell(host.transport, host.getSftp, options, undefined, probe);

        await vi.advanceTimersByTimeAsync(4_999);
        expect(host.shell).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(await opening).toBe(host.plainChannel);
        expect(host.probeChannel.destroy).toHaveBeenCalledOnce();
        expect(probe.ranCommand).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('waits out a stalled network on a host that answered before', async () => {
      // The answer is on its way: a shell opened now would come without
      // integration, and without the COLORTERM most servers only take from it.
      vi.useFakeTimers();
      try {
        const host = silentHost(24_000);
        const probe = { ranCommand: false, execRefused: false, knownToAnswer: true };
        const opening = openRemoteShell(host.transport, host.getSftp, options, undefined, probe);

        await vi.advanceTimersByTimeAsync(23_999);
        expect(host.shell).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(await opening).toBe(host.terminalChannel);
        expect(host.shell).not.toHaveBeenCalled();
        expect(probe).toEqual({ ranCommand: true, execRefused: false, knownToAnswer: true });
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops counting on a host that stays silent through the longer wait', async () => {
      vi.useFakeTimers();
      try {
        const host = silentHost();
        const probe = { ranCommand: false, execRefused: false, knownToAnswer: true };
        const opening = openRemoteShell(host.transport, host.getSftp, options, undefined, probe);

        await vi.advanceTimersByTimeAsync(59_999);
        expect(host.shell).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(await opening).toBe(host.plainChannel);
        expect(probe).toEqual({ ranCommand: false, execRefused: false, knownToAnswer: false });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('probes a transport that refused exec only once', async () => {
    // Nokia SR OS keeps a refused exec channel's slot until the connection
    // closes; a probe per shell would use up the few slots it allows.
    const probe = { ranCommand: false, execRefused: false };
    const exec = vi.fn(async (_command: string) => {
      throw new SshError('Unable to exec', 'EXEC_REFUSED');
    });
    const shell = vi.fn(async (_options: unknown) => new StubChannel());
    const transport = Object.assign(stubTransport(exec), { shell });
    const options = { pty: { term: 'xterm-256color', cols: 80, rows: 24 } };

    await openRemoteShell(transport, vi.fn(), options, undefined, probe);
    expect(probe).toEqual({ ranCommand: false, execRefused: true });
    await openRemoteShell(transport, vi.fn(), options, undefined, probe);

    expect(exec).toHaveBeenCalledOnce();
    expect(shell).toHaveBeenCalledTimes(2);
  });

  it('keeps probing after a channel open failure, such as a full MaxSessions', async () => {
    const probe = { ranCommand: false, execRefused: false };
    const exec = vi.fn(async (_command: string) => {
      throw new SshError('Channel open failure: administratively prohibited', 'CHANNEL_OPEN_FAILED', 1);
    });
    await openRemoteShell(
      Object.assign(stubTransport(exec), {
        shell: async (_options: unknown) => new StubChannel(),
      }),
      vi.fn(),
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
      undefined,
      probe,
    );
    expect(probe.execRefused).toBe(false);
  });

  it('surfaces a transport lost during the optional shell probe', async () => {
    const transport = new StubTransport() as StubTransport & {
      exec: (command: string) => Promise<StubChannel>;
    };
    const probeChannel = new StubChannel();
    transport.exec = async () => {
      setImmediate(() => {
        transport.lose('remote protocol disconnect');
        probeChannel.emit('close');
      });
      return probeChannel;
    };

    await expect(
      openRemoteShell(
        transport as never,
        vi.fn(),
        { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
      ),
    ).rejects.toBeInstanceOf(RemoteShellTransportLostError);
  });

  it('keeps watching for transport loss while the plain fallback opens', async () => {
    const transport = new StubTransport() as StubTransport & {
      exec: (command: string) => Promise<StubChannel>;
      shell: (options: unknown) => Promise<StubChannel>;
    };
    const probeChannel = new StubChannel();
    transport.exec = async () => {
      setImmediate(() => probeChannel.emit('close'));
      return probeChannel;
    };
    transport.shell = () => {
      expect(transport.closeListenerCount()).toBe(1);
      return new Promise((_resolve, reject) => {
        setImmediate(() => {
          transport.lose();
          reject(new SshError('Not connected', 'DISCONNECTED'));
        });
      });
    };

    await expect(
      openRemoteShell(
        transport as never,
        vi.fn(),
        { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
      ),
    ).rejects.toBeInstanceOf(RemoteShellTransportLostError);
  });

  it('detects supported shells among startup output', () => {
    expect(
      parseShellProbe(
        'banner\n' +
          '__MUXUS_SHELL__=/usr/bin/zsh\n' +
          '__MUXUS_ZDOTDIR__=/home/u/.config/zsh\n' +
          '__MUXUS_HOME__=/home/u\n',
      ),
    ).toEqual({
      path: '/usr/bin/zsh',
      kind: 'zsh',
      home: '/home/u',
      zdotdir: '/home/u/.config/zsh',
    });
    expect(
      parseShellProbe(
        '__MUXUS_SHELL__=/bin/bash\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/home/u\n',
      ),
    ).toEqual({
      path: '/bin/bash',
      kind: 'bash',
      home: '/home/u',
    });
  });

  it('reads the user id and the processor the last login is found with', () => {
    const probe = (uid: string, machine: string) =>
      parseShellProbe(
        `__MUXUS_SHELL__=/bin/bash\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/root\n__MUXUS_UID__=${uid}\n__MUXUS_MACHINE__=${machine}\n`,
      );
    expect(probe('0', 'arm-unknown-linux-gnueabihf')).toEqual({
      path: '/bin/bash',
      kind: 'bash',
      home: '/root',
      uid: 0,
      machine: 'arm-unknown-linux-gnueabihf',
    });
    expect(probe('1000', 'x86_64')).toMatchObject({ uid: 1000, machine: 'x86_64' });
    // Neither is needed to start the shell, so a strange value only costs the line.
    expect(probe('-1', 'x86_64; reboot')).toEqual({ path: '/bin/bash', kind: 'bash', home: '/root' });
  });

  it('rejects unsupported and missing shells', () => {
    expect(
      parseShellProbe(
        '__MUXUS_SHELL__=/usr/bin/fish\n__MUXUS_ZDOTDIR__=\n__MUXUS_HOME__=/home/u\n',
      ),
    ).toBeUndefined();
    expect(
      parseShellProbe('__MUXUS_SHELL__=/bin/bash\n__MUXUS_ZDOTDIR__=\n'),
    ).toBeUndefined();
    expect(parseShellProbe('')).toBeUndefined();
  });

  it('starts zsh through the cached shim and preserves a custom ZDOTDIR', () => {
    expect(
      remoteShellCommand(
        {
          path: '/usr/bin/zsh',
          kind: 'zsh',
          home: '/home/u',
          zdotdir: "/home/o'hara/.config/zsh",
        },
        '/home/u/.cache/muxus',
      ),
    ).toBe(
      MESSAGES +
        "export MUXUS_USER_ZDOTDIR='/home/o'\\''hara/.config/zsh'; " +
        "export ZDOTDIR='/home/u/.cache/muxus/zsh'; exec '/usr/bin/zsh' -l",
    );
  });

  it('starts interactive bash through its cached init file', () => {
    expect(
      remoteShellCommand(
        { path: '/bin/bash', kind: 'bash', home: '/home/u' },
        '/home/u/.cache/muxus',
      ),
    ).toBe(
      `${MESSAGES}exec '/bin/bash' --noprofile --rcfile '/home/u/.cache/muxus/bash-init.bash' -i`,
    );
  });

  it('hands a reconnect directory to the startup files as quoted data', () => {
    const cwd = "/srv/team's $(project)";
    expect(
      remoteShellCommand(
        { path: '/bin/bash', kind: 'bash', home: '/home/u' },
        '/home/u/.cache/muxus',
        cwd,
      ),
    ).toBe(
      MESSAGES +
        "export MUXUS_RESTORE_CWD='/srv/team'\\''s $(project)'; " +
        "exec '/bin/bash' --noprofile --rcfile '/home/u/.cache/muxus/bash-init.bash' -i",
    );
    expect(
      remoteShellCommand(
        { path: '/usr/bin/zsh', kind: 'zsh', home: '/home/u' },
        '/home/u/.cache/muxus',
        cwd,
      ),
    ).toBe(
      MESSAGES +
        "export MUXUS_RESTORE_CWD='/srv/team'\\''s $(project)'; unset MUXUS_USER_ZDOTDIR; " +
        "export ZDOTDIR='/home/u/.cache/muxus/zsh'; exec '/usr/bin/zsh' -l",
    );
  });

  it('exports only the requested terminal settings when AcceptEnv drops them', () => {
    expect(
      remoteShellCommand(
        { path: '/bin/bash', kind: 'bash', home: '/home/u' },
        '/home/u/.cache/muxus',
        '/srv',
        {
          COLORTERM: 'truecolor', TERM_PROGRAM: 'muxus-kitty',
          PI_IMAGE_PROTOCOL: 'kitty', PI_HYPERLINKS: '1', OTHER: 'private',
        },
      ),
    ).toBe(
      MESSAGES +
        "export MUXUS_RESTORE_CWD='/srv'; export COLORTERM=${COLORTERM-'truecolor'}; " +
        "export TERM_PROGRAM=${TERM_PROGRAM-'muxus-kitty'}; export PI_IMAGE_PROTOCOL=${PI_IMAGE_PROTOCOL-'kitty'}; " +
        "export PI_HYPERLINKS=${PI_HYPERLINKS-'1'}; " +
        "exec '/bin/bash' --noprofile --rcfile '/home/u/.cache/muxus/bash-init.bash' -i",
    );
    expect(
      remoteShellCommand(
        { path: '/usr/bin/zsh', kind: 'zsh', home: '/home/u' },
        '/home/u/.cache/muxus',
        undefined,
        { COLORTERM: "24'bit", TERM_PROGRAM: 'bad\0value', PI_IMAGE_PROTOCOL: 'none', PI_HYPERLINKS: '0' },
      ),
    ).toBe(
      MESSAGES +
        "export COLORTERM='24'\\''bit'; export PI_IMAGE_PROTOCOL='none'; export PI_HYPERLINKS='0'; " +
        'unset MUXUS_USER_ZDOTDIR; ' +
        "export ZDOTDIR='/home/u/.cache/muxus/zsh'; exec '/usr/bin/zsh' -l",
    );
  });

  it('only restores absolute Unix directories', () => {
    const bash = { path: '/bin/bash', kind: 'bash', home: '/home/u' } as const;
    const plain = remoteShellCommand(bash, '/home/u/.cache/muxus');
    expect(remoteShellCommand(bash, '/home/u/.cache/muxus', 'relative/path')).toBe(plain);
    expect(remoteShellCommand(bash, '/home/u/.cache/muxus', 'C:\\work')).toBe(plain);
    expect(remoteShellCommand(bash, '/home/u/.cache/muxus', '/srv/bad\0path')).toBe(plain);
  });

  it('changes into the reconnect directory at the end of shell startup', async () => {
    const contents = new Map<string, string>();
    const probeChannel = new StubChannel();
    const exec = vi.fn(async (_command: string, options?: unknown) => {
      if (options) return new StubChannel();
      setImmediate(() => {
        probeChannel.emit('data', Buffer.from('__MUXUS_SHELL__=/usr/bin/zsh\n__MUXUS_HOME__=/home/u\n'));
        probeChannel.emit('close');
      });
      return probeChannel;
    });
    const sftp = {
      stat: async (remotePath: string) => {
        if (remotePath.endsWith('/.complete')) throw new Error('not found');
        return { isDirectory: () => true, isFile: () => false };
      },
      mkdir: async () => undefined,
      writeFile: async (remotePath: string, content: string) => {
        contents.set(remotePath, content);
      },
    };

    await openRemoteShell(
      stubTransport(exec),
      async () => sftp as never,
      { pty: { term: 'xterm-256color', cols: 80, rows: 24 } },
      '/srv/project',
    );

    const zshrc = [...contents].find(([remotePath]) => remotePath.endsWith('/zsh/.zshrc'))?.[1];
    expect(exec.mock.calls.at(-1)?.[0]).toContain(`${MESSAGES}export MUXUS_RESTORE_CWD='/srv/project'; `);
    // After the user's .zshrc and the integration hooks, so neither undoes it.
    expect(zshrc?.indexOf('builtin cd -- "$MUXUS_RESTORE_CWD"')).toBeGreaterThan(
      zshrc!.indexOf('add-zsh-hook precmd'),
    );
    expect(zshrc?.trimEnd().endsWith('builtin unset MUXUS_RESTORE_CWD')).toBe(true);
  });
});
