import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  localPtyArgs,
  localShellPromptReady,
  localStartupInput,
  ptyEnvironment,
  withRexAppCli,
} from '../../../server/src/local/pty-manager.js';

describe('local shell profiles', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('advertises graphics and links without inheriting the launching terminal identity', () => {
    vi.stubEnv('TERM_PROGRAM', 'rex');
    vi.stubEnv('TERM_PROGRAM_VERSION', '1');
    vi.stubEnv('KITTY_WINDOW_ID', '123');
    vi.stubEnv('COLORTERM', undefined);
    vi.stubEnv('PI_IMAGE_PROTOCOL', undefined);
    vi.stubEnv('PI_HYPERLINKS', undefined);
    const env = ptyEnvironment();
    expect(env).toMatchObject({
      TERM: 'xterm-256color',
      TERM_PROGRAM: 'muxus-kitty',
      COLORTERM: 'truecolor',
      PI_IMAGE_PROTOCOL: 'kitty',
      PI_HYPERLINKS: '1',
    });
    expect(env.TERM_PROGRAM_VERSION).toBeUndefined();
    expect(env.KITTY_WINDOW_ID).toBeUndefined();
  });

  it('keeps explicit capability overrides for local shells', () => {
    vi.stubEnv('PI_IMAGE_PROTOCOL', 'none');
    vi.stubEnv('PI_HYPERLINKS', '0');
    vi.stubEnv('COLORTERM', '24bit');
    expect(ptyEnvironment()).toMatchObject({
      PI_IMAGE_PROTOCOL: 'none', PI_HYPERLINKS: '0', COLORTERM: '24bit',
    });
  });

  it('puts the macOS Rex app\'s rex on a local shell\'s PATH, after the rest', () => {
    const dir = '/Users/alice/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS';
    const installed = (file: string) => file === `${dir}/rex`;
    expect(withRexAppCli({ PATH: '/usr/bin:/bin' }, 'darwin', '/Users/alice', installed).PATH).toBe(`/usr/bin:/bin:${dir}`);
    expect(withRexAppCli({ PATH: ':/bin::/usr/bin:' }, 'darwin', '/Users/alice', installed).PATH).toBe(`:/bin::/usr/bin::${dir}`);
    expect(withRexAppCli({}, 'darwin', '/Users/alice', installed).PATH).toBe(dir);
    expect(withRexAppCli({ PATH: `/bin:${dir}` }, 'darwin', '/Users/alice', installed).PATH).toBe(`/bin:${dir}`);
    expect(withRexAppCli({ PATH: '/bin' }, 'darwin', '/Users/alice', () => false).PATH).toBe('/bin');
    expect(withRexAppCli({ PATH: '/bin' }, 'linux', '/Users/alice', installed).PATH).toBe('/bin');
  });

  it('keeps shell integration arguments and appends configured arguments', () => {
    expect(
      localPtyArgs(
        { kind: 'local', shell: 'wsl.exe', args: ['-d', 'Ubuntu'] },
        ['--integration'],
      ),
    ).toEqual(['--integration', '-d', 'Ubuntu']);
  });

  it('turns multiline startup commands into PTY Enter presses', () => {
    expect(localStartupInput('  cd project\nnpm run dev  ')).toBe(
      'cd project\rnpm run dev\r',
    );
    expect(localStartupInput('  ')).toBeUndefined();
    expect(localStartupInput(undefined)).toBeUndefined();
  });

  it('waits for an integrated or visible interactive prompt', () => {
    expect(localShellPromptReady('Loading profile...\r\n')).toBe(false);
    expect(localShellPromptReady('Password: ')).toBe(false);
    expect(localShellPromptReady('\x1b]133;A\x07')).toBe(true);
    expect(localShellPromptReady('\x1b]633;A;Prompt\x1b\\')).toBe(true);
    expect(localShellPromptReady('\x1b[32muser@host\x1b[0m $ ')).toBe(true);
    expect(localShellPromptReady('PS C:\\work> ')).toBe(true);
  });
});
