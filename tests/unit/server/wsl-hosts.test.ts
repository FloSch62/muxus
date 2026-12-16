import { describe, expect, it } from 'vitest';
import {
  WSL_SOCKET_RELAYS,
  wslExecArgs,
  wslHostKey,
  wslRelayScript,
  wslTargetOf,
} from '../../../server/src/local/wsl-hosts.js';
import { wslEnvironmentArgv } from '../../../server/src/local/pty-manager.js';
import { WSL_SESSION_WATCH } from '../../../server/src/local/wsl.js';

describe('a WSL distribution as a host', () => {
  it('is keyed by its name in any case, and by the user acted as', () => {
    expect(wslHostKey({ distribution: 'Ubuntu' })).toBe('wsl:ubuntu');
    expect(wslHostKey({ distribution: 'Ubuntu', user: 'root' })).toBe('wsl:ubuntu:root');
  });

  it('is read from the way a shell profile names it', () => {
    expect(wslTargetOf({ shell: 'wsl.exe', args: ['-d', 'Ubuntu'] })).toEqual({ distribution: 'Ubuntu' });
    expect(wslTargetOf({ shell: 'C:\\Windows\\System32\\wsl.exe', args: ['-d', 'Lab', '-u', 'root'] })).toEqual({
      distribution: 'Lab',
      user: 'root',
    });
    // Plain wsl.exe is the default distribution: the profile does not say which.
    expect(wslTargetOf({ shell: 'wsl.exe', args: [] })).toEqual({});
    expect(wslTargetOf({ shell: 'pwsh.exe', args: ['-d', 'Ubuntu'] })).toBeUndefined();
    expect(wslTargetOf({})).toBeUndefined();
  });

  it('runs one program in it, from the home folder, with its arguments as they are', () => {
    expect(wslExecArgs({ distribution: 'Ubuntu' }, ['tmux', 'new', '-s', 'a b', '$HOME;"x"'])).toEqual([
      '-d', 'Ubuntu', '--cd', '~', '--exec', 'tmux', 'new', '-s', 'a b', '$HOME;"x"',
    ]);
    expect(wslExecArgs({ distribution: 'Lab', user: 'root' }, ['id'])).toEqual([
      '-d', 'Lab', '-u', 'root', '--cd', '~', '--exec', 'id',
    ]);
  });
});

describe('reaching a Unix socket in a distribution', () => {
  it('takes the first tool the distribution has, and says what is missing where it has none', () => {
    const script = wslRelayScript();
    expect(script).not.toContain('\n');
    const order = (['socat', 'rex', 'python3', 'perl'] as const).map((relay) => script.indexOf(WSL_SOCKET_RELAYS[relay]));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(script).toMatch(/install socat, python3 or perl" >&2; exit 127$/);
  });

  it('can be held to one tool', () => {
    const script = wslRelayScript(['perl']);
    expect(script).toContain(WSL_SOCKET_RELAYS.perl);
    expect(script).not.toContain(WSL_SOCKET_RELAYS.socat);
    expect(script).not.toContain('python3 -c');
  });

  it('never starts a Rex server to reach one', () => {
    expect(WSL_SOCKET_RELAYS.rex).toContain('--autostart=false');
  });
});

describe('the watcher that keeps a distribution running for its sessions', () => {
  it('is one line of sh, and one watcher per user', () => {
    expect(WSL_SESSION_WATCH).not.toContain('\n');
    expect(WSL_SESSION_WATCH).toContain('muxus-sessions-$(id -u).lock');
    expect(WSL_SESSION_WATCH).toContain('flock -n 9 || exit 0');
  });

  it('asks Rex only while a server runs, without starting one, and does not find itself', () => {
    expect(WSL_SESSION_WATCH).toContain('pgrep -u "$(id -u)" -f "rex server ru[n]"');
    expect(WSL_SESSION_WATCH).toContain('rex --autostart=false --color never ls --json');
    expect(WSL_SESSION_WATCH).not.toContain('rex server run"');
  });

  it('keeps its lock to itself', () => {
    // A tmux or Rex server started while it looks must not inherit the lock.
    for (const command of ['sleep 15', 'tmux list-sessions >/dev/null 2>&1', 'ls --json 2>/dev/null']) {
      expect(WSL_SESSION_WATCH).toContain(`${command} 9>&-`);
    }
  });
});

describe('entering a container from inside a distribution', () => {
  const profile = { shell: 'wsl.exe', args: ['-d', 'Lab'] };
  const argv = ['docker', 'exec', '-it', 'node 1', 'sh'];

  it('runs the distribution’s own tool', () => {
    expect(wslEnvironmentArgv(profile, argv, 'win32')).toEqual([
      'wsl.exe', '-d', 'Lab', '--cd', '~', '--exec', 'docker', 'exec', '-it', 'node 1', 'sh',
    ]);
    expect(wslEnvironmentArgv({ shell: 'wsl.exe', args: ['-d', 'Lab', '-u', 'root', '--cd', '/srv'] }, argv, 'win32')).toEqual([
      'wsl.exe', '-d', 'Lab', '-u', 'root', '--cd', '/srv', '--exec', ...argv,
    ]);
  });

  it('leaves every other command as it is', () => {
    expect(wslEnvironmentArgv({ shell: 'pwsh.exe', args: [] }, argv, 'win32')).toBe(argv);
    expect(wslEnvironmentArgv({}, argv, 'win32')).toBe(argv);
    // Off Windows a program called wsl.exe is nothing special.
    expect(wslEnvironmentArgv(profile, argv, 'linux')).toBe(argv);
  });
});
