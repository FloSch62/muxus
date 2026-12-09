import { describe, expect, it } from 'vitest';
import { plainTitle, programName, titleByProgram } from '../../../server/src/rex/names.js';

describe('what a program in a Rex terminal is called', () => {
  it('is the name it was started by, not the file a link led to', () => {
    // A tool kept under its version number, started through a link in a bin directory.
    expect(
      programName({
        name: '2.1.340',
        path: '/home/alice/.local/share/tool/versions/2.1.340',
        invoked_path: '/home/alice/.local/bin/tool',
        argv0: 'tool',
      }),
    ).toBe('tool');
    expect(programName({ name: '2.1.340', argv0: '/home/alice/.local/bin/tool' })).toBe('tool');
    expect(programName({ name: 'vim.basic', argv0: 'vim' })).toBe('vim');
    expect(programName({ name: 'python3.12', argv0: 'python3' })).toBe('python3');
    expect(programName({ name: 'busybox', argv0: 'ls' })).toBe('ls');
  });

  it('is the shell without the dash of a login shell', () => {
    expect(programName({ name: 'zsh', argv0: '-zsh', invoked_path: '/usr/bin/zsh' })).toBe('zsh');
    expect(programName({ name: 'bash', argv0: '-bash' })).toBe('bash');
  });

  it('is the script an interpreter runs, as the person named it', () => {
    expect(programName({ name: 'node', argv0: 'node', script: '/usr/local/bin/tool' })).toBe('tool');
    expect(programName({ name: 'python3.12', argv0: 'python3', script: '/srv/app/manage.py' })).toBe('manage.py');
  });

  it('does not take what a program wrote over its arguments for a name', () => {
    expect(programName({ name: 'sshd', argv0: 'sshd: alice@pts/0' })).toBe('sshd');
    expect(programName({ name: 'node', argv0: 'worker 3 of 8', invoked_path: '/usr/bin/nodejs' })).toBe('nodejs');
    expect(programName({ name: 'postgres', argv0: 'postgres: checkpointer ' })).toBe('postgres');
    expect(programName({ name: 'tool', argv0: `/opt/${'x'.repeat(80)}` })).toBe('tool');
    expect(programName({ name: 'tool', argv0: '-' })).toBe('tool');
  });

  it('is the file’s name where a server says nothing more, and nothing without one', () => {
    expect(programName({ name: 'htop' })).toBe('htop');
    expect(programName({ name: ' ' })).toBeUndefined();
    expect(programName({})).toBeUndefined();
    expect(programName(null)).toBeUndefined();
    expect(programName(undefined)).toBeUndefined();
  });
});

describe('the title of a Rex terminal', () => {
  it('is shown without the mark a program puts ahead of it', () => {
    expect(plainTitle('✳ Fix the login redirect')).toBe('Fix the login redirect');
    // The frames of a spinner are one title.
    for (const frame of ['⠂', '⠐', '⡇', '●', '·', '*', '•']) {
      expect(plainTitle(`${frame} Fix the login redirect`), frame).toBe('Fix the login redirect');
    }
    expect(plainTitle('  ✳  Fix the login redirect  ')).toBe('Fix the login redirect');
  });

  it('is left alone where it starts with anything else', () => {
    for (const title of [
      'vim notes.md',
      'alice@box: ~/src',
      '~/src/edge',
      '[1] make',
      '*scratch*',
      '✳',
      '\u{1F680} deploy',
      '- notes',
      '·· two marks',
    ]) {
      expect(plainTitle(title), title).toBe(title);
    }
  });

  it('is nothing when it is empty or not text', () => {
    expect(plainTitle('')).toBeUndefined();
    expect(plainTitle('   ')).toBeUndefined();
    expect(plainTitle(undefined)).toBeUndefined();
    expect(plainTitle(7)).toBeUndefined();
    expect(plainTitle('x'.repeat(500))).toHaveLength(300);
  });

  it('is a program’s own unless a shell set it', () => {
    expect(titleByProgram({ pid: 323, name: '2.1.340' })).toBe(true);
    expect(titleByProgram({ pid: 400, name: 'ssh' })).toBe(true);
    expect(titleByProgram({ pid: 401, name: 'vim.basic' })).toBe(true);
    for (const name of ['bash', 'zsh', 'zsh-5.9', 'fish', 'dash', 'sh', 'busybox', 'ksh93', 'tcsh', 'pwsh', 'nu', 'Bash']) {
      expect(titleByProgram({ pid: 127, name }), name).toBe(false);
    }
  });

  it('is nobody’s where the server does not say who set it', () => {
    expect(titleByProgram(undefined)).toBe(false);
    expect(titleByProgram(null)).toBe(false);
    expect(titleByProgram({ pid: 1 })).toBe(false);
    expect(titleByProgram({ pid: 1, name: ' ' })).toBe(false);
  });
});
