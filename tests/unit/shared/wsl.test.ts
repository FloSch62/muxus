import { describe, expect, it } from 'vitest';
import { localBrowserPath, localNativePath } from '../../../shared/src/local-files.js';
import { wslDistributionOf, wslLaunch, wslOptionsIn, wslShareParts, wslWindowsPath } from '../../../shared/src/wsl.js';

describe('WSL shell launches', () => {
  it('reads the distribution and where the shell starts', () => {
    expect(wslLaunch({ shell: 'wsl.exe', args: ['-d', 'Ubuntu', '--cd', '~'] })).toEqual({
      distribution: 'Ubuntu',
      options: ['-d', 'Ubuntu', '--cd', '~'],
      command: false,
    });
    expect(wslLaunch({ shell: '"C:\\Windows\\System32\\WSL.EXE"', args: ['~'] })).toEqual({
      distribution: undefined,
      options: ['~'],
      command: false,
    });
    expect(wslLaunch({ shell: 'wsl' })).toEqual({ options: [], command: false });
  });

  it('starts a launch in another folder, in place of the one it names', () => {
    const inFolder = (args: string[]) => wslOptionsIn(wslLaunch({ shell: 'wsl.exe', args })!, '/srv/my app');
    expect(inFolder(['-d', 'Ubuntu', '--cd', '~'])).toEqual(['-d', 'Ubuntu', '--cd', '/srv/my app']);
    expect(inFolder(['~', '-u', 'root'])).toEqual(['-u', 'root', '--cd', '/srv/my app']);
    expect(inFolder(['--cd', 'C:\\Users', '--system'])).toEqual(['--system', '--cd', '/srv/my app']);
    expect(inFolder([])).toEqual(['--cd', '/srv/my app']);
  });

  it('separates a command from the options before it', () => {
    for (const command of [['-e', 'tmux'], ['--exec', 'tmux'], ['--', 'tmux'], ['tmux', '-d', 'x']]) {
      expect(wslLaunch({ shell: 'wsl.exe', args: ['-u', 'root', ...command] })).toEqual({
        distribution: undefined,
        options: ['-u', 'root'],
        command: true,
      });
    }
  });

  it('is not a session for another program or a management command', () => {
    expect(wslLaunch({ shell: 'pwsh.exe', args: ['-d', 'Ubuntu'] })).toBeUndefined();
    expect(wslLaunch({})).toBeUndefined();
    expect(wslLaunch({ shell: 'wsl.exe', args: ['--shutdown'] })).toBeUndefined();
    expect(wslLaunch({ shell: 'wsl.exe', args: ['--list', '--verbose'] })).toBeUndefined();
    expect(wslLaunch({ shell: 'wsl.exe', args: ['-d'] })).toBeUndefined();
  });
});

describe('the distribution a launch stands for', () => {
  it('is the one it names, entered by its login shell as its own user', () => {
    expect(wslDistributionOf({ shell: 'wsl.exe', args: ['-d', 'Ubuntu'] })).toBe('Ubuntu');
    expect(wslDistributionOf({ shell: 'wsl.exe', args: ['--distribution', 'Ubuntu', '--cd', '~'] })).toBe('Ubuntu');
  });

  it('is none for a launch that is only something in a distribution', () => {
    expect(wslDistributionOf({ shell: 'wsl.exe', args: ['-d', 'Ubuntu', '-u', 'root'] })).toBeUndefined();
    expect(wslDistributionOf({ shell: 'wsl.exe', args: ['-d', 'Ubuntu', '--user', 'root'] })).toBeUndefined();
    expect(wslDistributionOf({ shell: 'wsl.exe', args: ['-d', 'Ubuntu', '--system'] })).toBeUndefined();
    expect(wslDistributionOf({ shell: 'wsl.exe', args: ['-d', 'Ubuntu', '--exec', 'top'] })).toBeUndefined();
    // The default distribution has no name here.
    expect(wslDistributionOf({ shell: 'wsl.exe', args: [] })).toBeUndefined();
    expect(wslDistributionOf({ shell: 'pwsh.exe', args: ['-d', 'Ubuntu'] })).toBeUndefined();
  });
});

describe('paths in WSL', () => {
  it('names a file of a distribution as Windows does', () => {
    expect(wslWindowsPath('/home/me/a b', 'Ubuntu')).toBe('\\\\wsl.localhost\\Ubuntu\\home\\me\\a b');
    expect(wslWindowsPath('/', 'Ubuntu')).toBe('\\\\wsl.localhost\\Ubuntu');
    expect(wslWindowsPath('/mnt/c/Users/me', 'Ubuntu')).toBe('C:\\Users\\me');
    expect(wslWindowsPath('/mnt/d', 'Ubuntu')).toBe('D:\\');
    expect(wslWindowsPath('/mnt/wsl/x', 'Ubuntu')).toBe('\\\\wsl.localhost\\Ubuntu\\mnt\\wsl\\x');
  });

  it('reads the distribution out of a share path', () => {
    expect(wslShareParts('\\\\wsl$\\Ubuntu\\home\\me')).toEqual({ distribution: 'Ubuntu', path: '/home/me' });
    expect(wslShareParts('//wsl.localhost/Ubuntu/')).toEqual({ distribution: 'Ubuntu', path: '/' });
    expect(wslShareParts('\\\\server\\share\\home')).toBeUndefined();
    expect(wslShareParts('C:\\Users')).toBeUndefined();
  });

  it('shows distributions in the file browser beside the drives', () => {
    expect(localBrowserPath('\\\\wsl$\\Ubuntu\\home\\me', true)).toBe('/wsl.localhost/Ubuntu/home/me');
    expect(localBrowserPath('\\\\wsl.localhost\\Ubuntu\\', true)).toBe('/wsl.localhost/Ubuntu');
    expect(localNativePath('/wsl.localhost/Ubuntu/home/me', true)).toBe(
      '\\\\wsl.localhost\\Ubuntu\\home\\me',
    );
    expect(localNativePath('/wsl.localhost/Ubuntu', true)).toBe('\\\\wsl.localhost\\Ubuntu\\');
    expect(localNativePath('/wsl.localhost', true)).toBeUndefined();
    expect(localNativePath('/wsl.localhost/', true)).toBeUndefined();
    expect(localBrowserPath('/wsl.localhost/x', false)).toBe('/wsl.localhost/x');
  });
});
