import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decodeWslOutput,
  WSL_SESSION_WATCH,
  wslWatchLaunch,
  WslDistributions,
  wslFailureMessage,
  wslTerminalEnvironment,
  type WslCommandOptions,
  type WslCommandResult,
  type WslKeeper,
} from '../../../server/src/local/wsl.js';

type FakeKeeper = { name: string; release: ReturnType<typeof vi.fn>; exit: () => void };
const fakeKeepers = () => {
  const made: FakeKeeper[] = [];
  const make = vi.fn((name: string, _script?: string): WslKeeper => {
    let exit = () => {};
    const release = vi.fn();
    made.push({ name, release, exit: () => exit() });
    return { release, onExit: (listener) => { exit = listener; } };
  });
  return { made, make };
};

const INSTALLED = [
  { name: 'Containerlab', isDefault: true },
  { name: 'Ubuntu', isDefault: false },
];
const ok = (stdout = ''): WslCommandResult => ({ code: 0, stdout, stderr: '' });
const failed = (stdout: string): WslCommandResult => ({ code: 4294967295, stdout, stderr: '' });
const NOT_FOUND = 'Keine Distribution mit diesem Namen.\r\nFehlercode: Wsl/Service/WSL_E_DISTRO_NOT_FOUND\r\n';

function setup(
  answer: (args: readonly string[]) => WslCommandResult,
  { shim = '/shims' as string | null, installed = INSTALLED } = {},
) {
  const run = vi.fn(async (args: readonly string[], _options?: WslCommandOptions) => answer(args));
  const { made: keepers, make: hold } = fakeKeepers();
  const { made: watchers, make: watch } = fakeKeepers();
  const wsl = new WslDistributions({ run, hold, watch }, async () => installed, () => shim);
  return { wsl, run, hold, keepers, watch, watchers };
}

const probe = (...lines: string[]) => ok(`a banner\n${lines.map((line) => `muxus:${line}`).join('\n')}\n`);
const enter = { distribution: 'Containerlab', options: ['-d', 'Containerlab', '--cd', '~'], command: false };

describe('WSL distribution state', () => {
  it('says which installed distributions run', async () => {
    const { wsl } = setup(() => ok('Containerlab\r\n'));
    expect(await wsl.list()).toEqual([
      { name: 'Containerlab', isDefault: true, running: true },
      { name: 'Ubuntu', isDefault: false, running: false },
    ]);
  });

  it('takes the failure WSL reports with nothing running for that', async () => {
    const { wsl } = setup(() => failed('There are no running distributions.'));
    expect((await wsl.list()).map(({ running }) => running)).toEqual([false, false]);
  });

  it('claims no state when WSL did not answer', async () => {
    const { wsl } = setup(() => ({ code: null, stdout: '', stderr: '' }));
    expect(await wsl.list()).toEqual(INSTALLED);
    expect(await wsl.isRunning('Ubuntu')).toBe(true);
  });

  it('does not run wsl.exe where nothing is installed', async () => {
    const { wsl, run } = setup(() => ok(), { installed: [] });
    expect(await wsl.list()).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('reads the UTF-16 an older wsl.exe writes', () => {
    expect(decodeWslOutput(Buffer.from('Ubuntu\r\n', 'utf16le'))).toBe('Ubuntu\r\n');
    expect(decodeWslOutput(Buffer.from('Übung\n', 'utf8'))).toBe('Übung\n');
  });
});

describe('entering a WSL distribution', () => {
  it('starts it as the terminal will and learns where that lands', async () => {
    const { wsl, run } = setup(() => probe('Containerlab', '/home/clab', '/home/clab', '/bin/zsh', 'shim'));
    const session = await wsl.prepare(enter);
    expect(run.mock.calls[0]![0]).toEqual([...enter.options, '--exec', '/bin/sh', '-s']);
    expect(session).toMatchObject({ distribution: 'Containerlab', home: '/home/clab', cwd: '/home/clab' });
    expect(Object.keys(session!.integration)).toEqual(['ZDOTDIR']);
  });

  it('never points zsh at startup files the distribution cannot read', async () => {
    const { wsl } = setup(() => probe('Containerlab', '/home/clab', '/home/clab', '/bin/zsh'));
    expect((await wsl.prepare(enter))!.integration).toEqual({});
  });

  it('gives bash a prompt hook, but not a command run in its place', async () => {
    const { wsl } = setup(() => probe('Ubuntu', '/home/me', '/srv', '/bin/bash'));
    expect(Object.keys((await wsl.prepare(enter))!.integration)).toEqual(['PROMPT_COMMAND', 'PS0']);
    expect((await wsl.prepare({ ...enter, command: true }))!.integration).toEqual({});
  });

  it('explains a failure whatever language Windows speaks', async () => {
    const { wsl } = setup(() => failed(NOT_FOUND));
    await expect(wsl.prepare(enter)).rejects.toThrow('WSL has no distribution named “Containerlab”.');
  });

  it('opens the terminal all the same when only the question failed', async () => {
    const { wsl } = setup(() => ({ code: 127, stdout: '', stderr: 'sh: not found' }));
    expect(await wsl.prepare(enter)).toBeUndefined();
  });

  it('keeps the message and code of a failure it does not know', () => {
    expect(wslFailureMessage('Etwas ging schief.\r\nFehlercode: Wsl/Service/E_FAIL\r\n', 'Ubuntu')).toBe(
      'WSL could not start “Ubuntu”: Etwas ging schief. Fehlercode: Wsl/Service/E_FAIL',
    );
  });
});

describe('starting and stopping WSL distributions', () => {
  it('keeps a started one running until it is stopped', async () => {
    const { wsl, run, hold, keepers } = setup((args) => (args[0] === '--list' ? ok('Ubuntu') : ok()));
    await wsl.start('ubuntu');
    await wsl.start('Ubuntu');
    expect(hold).toHaveBeenCalledExactlyOnceWith('Ubuntu');
    expect((await wsl.list())[1]).toMatchObject({ running: true, kept: true });

    await wsl.stop('Ubuntu');
    expect(run).toHaveBeenCalledWith(['--terminate', 'Ubuntu'], expect.anything());
    expect(keepers[0]!.release).toHaveBeenCalled();
    expect((await wsl.list())[1]!.kept).toBeUndefined();
  });

  it('notices one stopped elsewhere, and can start it again', async () => {
    const { wsl, hold, keepers } = setup(() => ok());
    await wsl.start('Ubuntu');
    keepers[0]!.exit();
    expect((await wsl.list())[1]!.kept).toBeUndefined();
    await wsl.start('Ubuntu');
    expect(hold).toHaveBeenCalledTimes(2);
  });

  it('lets go of them when Muxus closes', async () => {
    const { wsl, keepers } = setup(() => ok());
    await wsl.start('Ubuntu');
    wsl.close();
    expect(keepers[0]!.release).toHaveBeenCalled();
  });

  it('passes only installed names to wsl.exe', async () => {
    const { wsl, run } = setup(() => ok());
    await expect(wsl.stop('--shutdown')).rejects.toThrow('WSL has no distribution named');
    await expect(wsl.start('Debian')).rejects.toThrow('WSL has no distribution named');
    expect(run).not.toHaveBeenCalled();
  });

  it('reports a stop that failed', async () => {
    const { wsl } = setup(() => failed('Zugriff verweigert'));
    await expect(wsl.stop('Ubuntu')).rejects.toThrow('WSL could not stop “Ubuntu”: Zugriff verweigert');
  });
});

describe('what keeps a WSL distribution running', () => {
  afterEach(() => vi.useRealTimers());

  it('is a terminal open in it, the wish to keep it, or sessions in it', async () => {
    const { wsl } = setup(() => ok('Ubuntu\r\n'));
    expect(wsl.held('Ubuntu')).toBe(false);
    const first = wsl.use('Ubuntu');
    const second = wsl.use('ubuntu');
    first();
    first();
    expect(wsl.held('Ubuntu')).toBe(true);
    second();
    expect(wsl.held('Ubuntu')).toBe(false);
    wsl.noteSessions('Ubuntu', 2);
    expect(wsl.held('UBUNTU')).toBe(true);
    wsl.noteSessions('Ubuntu', 0);
    expect(wsl.held('Ubuntu')).toBe(false);
    await wsl.start('Ubuntu');
    expect(wsl.held('Ubuntu')).toBe(true);
  });

  it('watches a distribution with sessions, once', () => {
    const { wsl, watch, watchers } = setup(() => ok());
    wsl.noteSessions('Ubuntu', 0);
    expect(watch).not.toHaveBeenCalled();
    wsl.noteSessions('Ubuntu', 1);
    wsl.noteSessions('Ubuntu', 3);
    wsl.sessionStarted('Ubuntu');
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch).toHaveBeenCalledWith('Ubuntu', WSL_SESSION_WATCH);
    expect(watchers[0]!.release).not.toHaveBeenCalled();
  });

  it('counts a session it started itself before any reading found it', () => {
    const { wsl, watch } = setup(() => ok());
    wsl.sessionStarted('Ubuntu');
    expect(wsl.held('Ubuntu')).toBe(true);
    expect(watch).toHaveBeenCalledTimes(1);
  });

  it('watches again once the watcher left because the sessions had ended', () => {
    vi.useFakeTimers();
    const { wsl, watch, watchers } = setup(() => ok());
    wsl.noteSessions('Ubuntu', 1);
    vi.advanceTimersByTime(60_000);
    watchers[0]!.exit();
    wsl.noteSessions('Ubuntu', 1);
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it('leaves a distribution to the watcher that was there first', () => {
    vi.useFakeTimers();
    const { wsl, watch, watchers } = setup(() => ok());
    wsl.noteSessions('Ubuntu', 1);
    // It left at once: another Muxus already watches.
    watchers[0]!.exit();
    wsl.noteSessions('Ubuntu', 1);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(wsl.held('Ubuntu')).toBe(true);
    vi.advanceTimersByTime(61_000);
    wsl.noteSessions('Ubuntu', 1);
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it('says how many sessions a running distribution keeps, and forgets those of one that stopped', async () => {
    let running = 'Containerlab\r\nUbuntu\r\n';
    const { wsl } = setup(() => ok(running));
    wsl.noteSessions('Ubuntu', 2);
    expect((await wsl.list())[1]).toEqual({ name: 'Ubuntu', isDefault: false, running: true, sessions: 2 });
    running = 'Containerlab\r\n';
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect((await wsl.list())[1]).toEqual({ name: 'Ubuntu', isDefault: false, running: false });
    expect(wsl.held('Ubuntu')).toBe(false);
  });

  it('leaves the watchers running when Muxus closes, and forgets them when the distribution is stopped', async () => {
    const { wsl, watch, watchers } = setup(() => ok());
    wsl.noteSessions('Ubuntu', 1);
    wsl.close();
    expect(watchers[0]!.release).not.toHaveBeenCalled();
    await wsl.stop('Ubuntu');
    expect(wsl.held('Ubuntu')).toBe(false);
    wsl.noteSessions('Ubuntu', 1);
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it('names the distribution asked for as WSL registered it, or the default one', async () => {
    const { wsl } = setup(() => ok());
    expect(await wsl.resolve('ubuntu')).toBe('Ubuntu');
    expect(await wsl.resolve()).toBe('Containerlab');
    await expect(wsl.resolve('Debian')).rejects.toThrow('WSL has no distribution named');
  });
});

describe('the environment of a WSL terminal', () => {
  it('shares what the terminal can do, and keeps what was shared before', () => {
    const env = wslTerminalEnvironment(
      { COLORTERM: 'truecolor', TERM_PROGRAM: 'muxus-kitty', WSLENV: 'GOPATH/l:COLORTERM' },
      { distribution: 'Ubuntu', home: '/h', cwd: '/h', integration: { ZDOTDIR: 'C:\\shims\\zsh' } },
    );
    expect(env.WSLENV).toBe('GOPATH/l:COLORTERM:TERM_PROGRAM:ZDOTDIR/p');
    expect(env.ZDOTDIR).toBe('C:\\shims\\zsh');
  });
});

describe('how a session watcher is started', () => {
  const env = { SystemRoot: 'C:\\Windows', WSLENV: 'FOO/p' };

  it('starts wsl.exe by a hidden cmd.exe, so that it stays without a window when Muxus is gone', () => {
    const { file, args, options } = wslWatchLaunch('Ubuntu-24.04', WSL_SESSION_WATCH, env);
    expect(file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(args).toEqual([
      '/d',
      '/s',
      '/c',
      '""C:\\Windows\\System32\\wsl.exe" -d Ubuntu-24.04 --cd ~ --exec /bin/sh -c "eval \\"$MUXUS_WSL_WATCH\\"""',
    ]);
    // A detached wsl.exe makes a console of its own, which shows as an empty terminal window.
    expect(options.detached).toBeUndefined();
    expect(options).toMatchObject({ stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  });

  it('hands the script on in the environment, where cmd.exe does not read it', () => {
    const { args, options } = wslWatchLaunch('Ubuntu', WSL_SESSION_WATCH, env);
    expect(args.join(' ')).not.toContain('flock');
    expect(options.env).toMatchObject({
      MUXUS_WSL_WATCH: WSL_SESSION_WATCH,
      WSLENV: 'FOO/p:MUXUS_WSL_WATCH/u',
      SystemRoot: 'C:\\Windows',
    });
    expect(wslWatchLaunch('Ubuntu', 'true', { SystemRoot: 'C:\\Windows' }).options.env?.WSLENV).toBe('MUXUS_WSL_WATCH/u');
  });

  it('starts a distribution cmd.exe could misread by wsl.exe itself, hidden', () => {
    const { file, args, options } = wslWatchLaunch('My & Distro', 'true', env);
    expect(file).toBe('C:\\Windows\\System32\\wsl.exe');
    expect(args).toEqual(['-d', 'My & Distro', '--cd', '~', '--exec', '/bin/sh', '-c', 'true']);
    expect(options).toEqual({ stdio: 'ignore', windowsHide: true });
  });
});
