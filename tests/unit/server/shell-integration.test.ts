import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  POWERSHELL_CWD_REPORT,
  powershellTakesStartupCommand,
  shellIntegration,
  writeIntegrationFiles,
} from '../../../server/src/local/shell-integration.js';

let root: string;

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'muxus-shellint-'));
  writeIntegrationFiles(root);
});

describe('writeIntegrationFiles', () => {
  it('emits OSC 133 command reports from the zsh shim', () => {
    const zshrc = readFileSync(path.join(root, 'zsh/.zshrc'), 'utf8');
    expect(zshrc).toContain(String.raw`\e]133;D;%s\a`);
    expect(zshrc).toContain(String.raw`\e]133;C\a`);
    expect(zshrc).toContain(String.raw`\e]133;P;Cwd=%s\a`);
    expect(zshrc).toContain('__muxus_report_cwd');
    expect(zshrc).toContain('add-zsh-hook precmd');
    expect(zshrc).toContain('add-zsh-hook preexec');
  });

  it('sources the user zsh startup files before hooking', () => {
    const zshenv = readFileSync(path.join(root, 'zsh/.zshenv'), 'utf8');
    const zshrc = readFileSync(path.join(root, 'zsh/.zshrc'), 'utf8');
    expect(zshenv).toContain('${ZDOTDIR:-$HOME}/.zshenv');
    expect(zshrc).toContain('${ZDOTDIR:-$HOME}/.zshrc');
  });

  it('reports via PS0 and PROMPT_COMMAND in the bash shim', () => {
    const bash = readFileSync(path.join(root, 'bash-init.bash'), 'utf8');
    expect(bash).toContain('"$HOME/.bashrc"');
    expect(bash).toContain('PS0="\\[\\e]133;C\\a\\]${PS0-}"');
    expect(bash).toContain('PROMPT_COMMAND="__muxus_prompt_mark${PROMPT_COMMAND:+;$PROMPT_COMMAND}"');
    expect(bash).toContain(String.raw`\e]133;P;Cwd=%s\a`);
  });
});

describe('shellIntegration', () => {
  it('redirects zsh through the shim ZDOTDIR', () => {
    const result = shellIntegration('/usr/bin/zsh', {}, root, 'linux');
    expect(result.args).toEqual([]);
    expect(result.env).toEqual({ ZDOTDIR: path.join(root, 'zsh') });
  });

  it('carries the user ZDOTDIR through for the shim to restore', () => {
    const result = shellIntegration('/bin/zsh', { ZDOTDIR: '/home/u/.config/zsh' }, root, 'linux');
    expect(result.env).toEqual({
      ZDOTDIR: path.join(root, 'zsh'),
      MUXUS_USER_ZDOTDIR: '/home/u/.config/zsh',
    });
  });

  it('starts bash with the init-file shim', () => {
    const result = shellIntegration('/bin/bash', {}, root, 'linux');
    expect(result.args).toEqual(['--init-file', path.join(root, 'bash-init.bash')]);
    expect(result.env).toEqual({});
  });

  it('prefixes the native cmd prompt with a live Windows cwd report', () => {
    const result = shellIntegration(
      String.raw`C:\Windows\System32\cmd.exe`,
      { PROMPT: '$S$P$G' },
      null,
      'win32',
    );

    expect(result.args).toEqual([]);
    expect(result.env).toEqual({ PROMPT: String.raw`$E]133;P;CwdRaw=$P$E\$S$P$G` });
  });

  it('uses the standard visible cmd prompt when none was configured', () => {
    expect(shellIntegration('cmd.exe', {}, null, 'win32').env).toEqual({
      PROMPT: String.raw`$E]133;P;CwdRaw=$P$E\$P$G`,
    });
  });

  it('starts PowerShell with a startup command that reports its folder', () => {
    for (const shell of [
      'pwsh.exe',
      'powershell',
      String.raw`C:\Program Files\PowerShell\7\pwsh.exe`,
      String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\PowerShell.EXE`,
    ]) {
      expect(shellIntegration(shell, { PROMPT: '$P$G' }, null, 'win32')).toEqual({
        args: [],
        lastArgs: ['-NoExit', '-Command', POWERSHELL_CWD_REPORT],
        env: {},
      });
    }
  });

  it('puts the PowerShell startup command after arguments that leave the shell interactive', () => {
    for (const ownArgs of [
      ['-NoLogo'],
      ['-nol', '-NoProfile', '-noe'],
      ['/NoLogo', '--noprofile'],
      ['-ExecutionPolicy', 'Bypass', '-NoLogo'],
      ['-ep', 'RemoteSigned', '-WorkingDirectory', String.raw`C:\work`, '-wd', '~'],
      ['-Login', '-Interactive', '-NoProfileLoadTime', '-STA'],
    ]) {
      expect(powershellTakesStartupCommand(ownArgs), ownArgs.join(' ')).toBe(true);
      expect(shellIntegration('pwsh.exe', {}, null, 'win32', ownArgs).lastArgs?.[1]).toBe('-Command');
    }
  });

  it('leaves a PowerShell profile that runs something of its own, or is not understood, as written', () => {
    for (const ownArgs of [
      ['-Command', 'Get-Date'],
      ['-NoExit', '-c', 'Import-Module posh-git'],
      ['-File', 'setup.ps1'],
      ['-NoLogo', 'setup.ps1'],
      ['-EncodedCommand', 'RwBlAHQALQBEAGEAdABlAA=='],
      ['-e', 'RwBlAHQALQBEAGEAdABlAA=='],
      ['-CommandWithArgs', '$args', 'one'],
      ['-NonInteractive'],
      ['-Version', '2'],
      ['-Help'],
      ['-n'],
      ['-NoLogoo'],
      ['-ExecutionPolicy'],
      ['-'],
    ]) {
      expect(powershellTakesStartupCommand(ownArgs), ownArgs.join(' ')).toBe(false);
      expect(shellIntegration('powershell.exe', {}, null, 'win32', ownArgs)).toEqual({ args: [], env: {} });
    }
  });

  it('keeps the PowerShell startup command one command-line argument that needs no escaping', () => {
    expect(POWERSHELL_CWD_REPORT).not.toMatch(/["\r\n]/);
    expect(POWERSHELL_CWD_REPORT.endsWith('\\')).toBe(false);
    expect(POWERSHELL_CWD_REPORT).toContain("']133;P;Cwd='");
    expect(POWERSHELL_CWD_REPORT).toContain('function global:prompt {');
    expect(POWERSHELL_CWD_REPORT).toContain('function global:PSConsoleHostReadLine {');
  });

  it('leaves PowerShell elsewhere untouched', () => {
    expect(shellIntegration('/usr/bin/pwsh', {}, root, 'linux')).toEqual({ args: [], env: {} });
    expect(shellIntegration('/usr/local/bin/pwsh', {}, root, 'darwin')).toEqual({ args: [], env: {} });
  });

  it('leaves other Windows shells untouched', () => {
    expect(shellIntegration('nu.exe', {}, null, 'win32')).toEqual({ args: [], env: {} });
    expect(shellIntegration(String.raw`C:\Program Files\Git\bin\bash.exe`, {}, root, 'win32')).toEqual({
      args: [],
      env: {},
    });
  });

  it('leaves other shells untouched', () => {
    expect(shellIntegration('/usr/bin/fish', {}, root, 'linux')).toEqual({ args: [], env: {} });
  });

  it('degrades to no integration when the shim dir is unavailable', () => {
    expect(shellIntegration('/bin/zsh', {}, null, 'linux')).toEqual({ args: [], env: {} });
  });
});

const WINDOWS_POWERSHELL = path.join(
  process.env.SystemRoot ?? String.raw`C:\Windows`,
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

interface StartedShell {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: () => void): unknown;
  write(data: string): void;
  kill(): void;
}

describe.skipIf(process.platform !== 'win32' || !existsSync(WINDOWS_POWERSHELL))(
  'the PowerShell startup command in Windows PowerShell',
  () => {
    let parent: string | undefined;
    let shell: StartedShell | undefined;

    afterEach(async () => {
      // The shell holds its folder until it is gone.
      if (shell) {
        const gone = new Promise<void>((resolve) => shell!.onExit(resolve));
        shell.kill();
        await gone;
      }
      if (parent) await rm(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    });

    it('reports the folder beside a prompt of the profile, follows it, and outlives that prompt', async () => {
      const pty = createRequire(new URL('../../../server/package.json', import.meta.url))('node-pty') as {
        spawn(file: string, args: string[], options: object): StartedShell;
      };
      parent = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'muxus-pwsh-')));
      // Not in any console code page, and with the separator of the report in it.
      const folder = path.join(parent, 'ä;日本');
      mkdirSync(folder);
      // What a profile would have done first. The prompt shows the `$?` it was
      // called with, as a theme's status does. The lines typed here stay out of
      // the history PSReadLine keeps for the user.
      const profile =
        "Set-PSReadLineOption -HistorySaveStyle SaveNothing; function global:prompt { 'theme' + [int]$? + '> ' }; ";
      shell = pty.spawn(WINDOWS_POWERSHELL, ['-NoProfile', '-NoExit', '-Command', profile + POWERSHELL_CWD_REPORT], {
        name: 'xterm-256color',
        cols: 120,
        rows: 30,
        cwd: folder,
        env: process.env,
      });
      let output = '';
      shell.onData((data) => {
        output += data;
      });
      let read = 0;
      /** Waits for `text` in what the shell wrote after everything waited for before. */
      const shows = async (text: string) => {
        await vi.waitFor(() => expect(output.slice(read)).toContain(text), { timeout: 30_000, interval: 50 });
        read = output.indexOf(text, read) + text.length;
      };
      const report = (cwd: string) =>
        `\x1b]133;P;Cwd=${cwd.replaceAll('\\', '\\\\').replaceAll(';', String.raw`\x3b`)}\x07`;

      await shows(report(folder));
      await shows('theme1> ');

      shell.write('cd ..\r');
      await shows(report(parent));
      await shows('theme1> ');

      shell.write('Get-Item nothing-here\r');
      await shows('theme0> ');

      // A prompt theme started later replaces the prompt; the line reader still reports.
      shell.write("function global:prompt { 'la' + 'ter> ' }\r");
      await shows('later> ');
      shell.write('cd ..\r');
      await shows(report(path.dirname(parent)));
    }, 90_000);
  },
);
