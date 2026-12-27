import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  importLoginShellEnvironment,
  importLoginShellEnvironmentInBackground,
  readShellEnvironment,
} from '../../../electron/src/login-shell-environment.js';

describe('login shell environment', () => {
  it('imports PATH and SSH_AUTH_SOCK for a Finder-launched macOS app', () => {
    const environment = {
      PATH: '/usr/bin',
      SSH_AUTH_SOCK: '/private/tmp/com.apple.launchd/default-agent',
    };

    importLoginShellEnvironment(
      'darwin',
      environment,
      () => ({
        PATH: '/opt/homebrew/bin:/usr/bin',
        SSH_AUTH_SOCK: '/Users/alice/Library/Group Containers/1password/agent.sock',
      }),
    );

    expect(environment).toEqual({
      PATH: '/opt/homebrew/bin:/usr/bin',
      SSH_AUTH_SOCK: '/Users/alice/Library/Group Containers/1password/agent.sock',
    });
  });

  it('does not replace the launch environment when the shell has no agent socket', () => {
    const environment = {
      PATH: '/usr/bin',
      SSH_AUTH_SOCK: '/private/tmp/com.apple.launchd/default-agent',
    };

    importLoginShellEnvironment(
      'darwin',
      environment,
      () => ({ PATH: '/opt/homebrew/bin:/usr/bin' }),
    );

    expect(environment.SSH_AUTH_SOCK).toBe('/private/tmp/com.apple.launchd/default-agent');
  });

  it('keeps SSH_AUTH_SOCK unchanged on Linux and skips shell startup on Windows', () => {
    const linuxEnvironment = { PATH: '/usr/bin', SSH_AUTH_SOCK: '/run/user/1000/agent.sock' };
    importLoginShellEnvironment(
      'linux',
      linuxEnvironment,
      () => ({ PATH: '/home/alice/bin:/usr/bin', SSH_AUTH_SOCK: '/tmp/other.sock' }),
    );
    expect(linuxEnvironment).toEqual({
      PATH: '/home/alice/bin:/usr/bin',
      SSH_AUTH_SOCK: '/run/user/1000/agent.sock',
    });

    const readLoginEnvironment = vi.fn(() => ({ PATH: 'ignored' }));
    const windowsEnvironment = { PATH: 'C:\\Windows\\System32' };
    importLoginShellEnvironment('win32', windowsEnvironment, readLoginEnvironment);
    expect(readLoginEnvironment).not.toHaveBeenCalled();
    expect(windowsEnvironment.PATH).toBe('C:\\Windows\\System32');
  });

  it('leaves the current environment intact when shell startup fails', () => {
    const environment = { PATH: '/usr/bin', SSH_AUTH_SOCK: '/tmp/current.sock' };
    importLoginShellEnvironment(
      'darwin',
      environment,
      () => {
        throw new Error('shell failed');
      },
    );
    expect(environment).toEqual({ PATH: '/usr/bin', SSH_AUTH_SOCK: '/tmp/current.sock' });
  });

  it('reports a failed shell startup to the diagnostics hook', () => {
    const failure = new Error('shell failed');
    const onError = vi.fn();
    importLoginShellEnvironment(
      'darwin',
      { PATH: '/usr/bin' },
      () => {
        throw failure;
      },
      onError,
    );
    expect(onError).toHaveBeenCalledWith(failure);
  });
});

describe('reading the login shell while the app starts', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const setPlatform = (value: NodeJS.Platform) =>
    Object.defineProperty(process, 'platform', { ...platform, value });

  beforeEach(() => {
    vi.stubEnv('PATH', '/usr/bin');
    setPlatform('linux');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(process, 'platform', platform);
  });

  it('settles once PATH is the one of the shell', async () => {
    const shell = Promise.withResolvers<Record<string, string>>();
    const onError = vi.fn();
    const ready = importLoginShellEnvironmentInBackground(onError, () => shell.promise);
    expect(process.env.PATH).toBe('/usr/bin');
    shell.resolve({ PATH: '/home/alice/bin:/usr/bin' });
    await ready;
    expect(process.env.PATH).toBe('/home/alice/bin:/usr/bin');
    expect(onError).not.toHaveBeenCalled();
  });

  it('settles with the environment as it was when the shell fails', async () => {
    const failure = new Error('shell failed');
    const onError = vi.fn();
    await importLoginShellEnvironmentInBackground(onError, () => Promise.reject(failure));
    expect(process.env.PATH).toBe('/usr/bin');
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('starts no shell on Windows', async () => {
    setPlatform('win32');
    const read = vi.fn(() => Promise.resolve({ PATH: 'ignored' }));
    await importLoginShellEnvironmentInBackground(vi.fn(), read);
    expect(read).not.toHaveBeenCalled();
  });
});

describe.skipIf(process.platform === 'win32')('the environment of a shell', () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'muxus-shell-'));
    vi.stubEnv('HOME', home);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  it('is what its startup file leaves, whatever that prints or asks', async () => {
    await writeFile(
      path.join(home, '.bash_profile'),
      `echo "Welcome PATH=/wrong"\nread answer\nenv() { echo PATH=/function; }\nexport PATH="/from/profile:$PATH" OPTIONS="a=b"\n`,
    );
    const environment = await readShellEnvironment('/bin/bash');
    expect(environment.PATH).toMatch(/^\/from\/profile:/);
    expect(environment.OPTIONS).toBe('a=b');
  });

  it('is given up when the startup file hangs, with what that started', async () => {
    const pidFile = path.join(home, 'pid');
    await writeFile(path.join(home, '.bash_profile'), `sleep 60 &\necho $! > "${pidFile}"\nwait\n`);
    await expect(readShellEnvironment('/bin/bash', 1000)).rejects.toThrow('SIGKILL');
    const pid = Number(await readFile(pidFile, 'utf8'));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow('ESRCH'));
  });

  it('is read when the startup file leaves something running', async () => {
    await writeFile(path.join(home, '.bash_profile'), 'sleep 60 &\nexport FROM_PROFILE=1\n');
    expect((await readShellEnvironment('/bin/bash', 1000)).FROM_PROFILE).toBe('1');
  });

  it('fails for a shell that takes no such command', async () => {
    const shell = path.join(home, 'shell');
    await writeFile(shell, '#!/bin/sh\nexit 3\n');
    await chmod(shell, 0o755);
    await expect(readShellEnvironment(shell)).rejects.toThrow();
    await expect(readShellEnvironment(path.join(home, 'missing'))).rejects.toThrow('ENOENT');
  });
});
