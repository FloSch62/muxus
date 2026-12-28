import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pty from 'node-pty';
import { environmentArgv, wslLaunch, wslOptionsIn, wslWindowsPath, type LocalProfile } from '@muxus/shared';
import { REX_APP_CLI_DIR } from '../environments/probe-runner.js';
import { TERMINAL_DEFAULTS } from '../terminal-environment.js';
import { integrationRoot, shellIntegration, type ShellIntegration } from './shell-integration.js';
import { ptyEndings } from './pty-endings.js';
import { terminalLocale } from './terminal-locale.js';
import { resolveWindowsExecutable } from './windows-executable.js';
import { wslTerminalEnvironment, type WslSession } from './wsl.js';

export const DEFAULT_TERM = 'xterm-256color';

/** The login shell a local terminal spawns when the profile has no override. */
export function defaultShell(): string {
  if (process.platform === 'win32') return process.env.COMSPEC ?? 'powershell.exe';
  const fromEnv = process.env.SHELL;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash';
}

/** Vars describing whatever terminal launched the Muxus server itself —
 *  wrong and misleading inside PTYs that Muxus owns. */
const HOST_TERMINAL_ENV =
  /^(TERMINFO|TERM_PROGRAM|TERM_PROGRAM_VERSION|VTE_VERSION|WT_SESSION|WT_PROFILE_ID|KONSOLE_VERSION|KONSOLE_DBUS_\w+|ITERM_SESSION_ID|GNOME_TERMINAL_\w+|KITTY_\w+|WEZTERM_\w+|ALACRITTY_\w+)$/;

export interface LocalPty {
  pty: pty.IPty;
  shell: string;
}

/** The environment of a program running in a terminal Muxus owns. */
export function ptyEnvironment(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...TERMINAL_DEFAULTS };
  for (const [key, value] of Object.entries(process.env)) {
    if (!HOST_TERMINAL_ENV.test(key)) env[key] = value;
  }
  env.TERM = DEFAULT_TERM;
  return env;
}

/**
 * The macOS Rex app keeps its `rex` in its own support folder and puts it on
 * no PATH. Its terminals can still run `rex`, so Muxus's local shells get that
 * folder too, last, so a `rex` the user installed elsewhere is found first.
 */
export function withRexAppCli(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
  exists: (file: string) => boolean = existsSync,
): Record<string, string | undefined> {
  if (platform !== 'darwin') return env;
  const dir = path.posix.join(home, REX_APP_CLI_DIR);
  if (env.PATH?.split(':').includes(dir) || !exists(path.posix.join(dir, 'rex'))) return env;
  return { ...env, PATH: env.PATH === undefined ? dir : `${env.PATH}:${dir}` };
}

/** The file a PTY starts, found here rather than left to node-pty's own lookup on Windows. */
function ptyExecutable(program: string): string {
  if (process.platform !== 'win32') return program;
  const file = resolveWindowsExecutable(program);
  if (!file) throw new Error(`“${program}” was not found on this computer.`);
  return file;
}

/** Windows' status for a working folder that is no folder. */
const ERROR_DIRECTORY = 267;

/**
 * Why a terminal that has exited never ran, or nothing for one that did run.
 *
 * On Windows node-pty starts the shell a moment after `spawn` has returned.
 * A start that fails there is not an error it throws: the terminal exits
 * without ever having had a process, and its status is Windows' error code.
 */
export function ptyStartFailure(
  terminal: { pid: number; exitCode: number; shell: string; cwd?: string },
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform !== 'win32' || terminal.pid > 0) return undefined;
  const cwd = terminal.cwd?.trim();
  if (terminal.exitCode === ERROR_DIRECTORY && cwd) return `The folder “${cwd}” does not exist.`;
  const code = terminal.exitCode > 0 ? ` (Windows error ${terminal.exitCode})` : '';
  return `“${terminal.shell}” could not be started${code}.`;
}

async function isFolder(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The profile of a shell that starts in `folder`: the folder of the terminal
 * it was split from, as the shell there names it. A shell of this computer is
 * started in it. One in WSL has `wsl.exe` take it there, in place of what the
 * profile says about its folder, because the folder is one of the
 * distribution, which Windows knows by another name. `distribution` is the
 * one the profile enters, as `WslDistributions.prepare` named it.
 *
 * The profile stays as it is without a folder, for a folder that is gone,
 * and for a container, pod, console or command, which is no shell to place.
 */
export async function profileStartingIn(
  profile: LocalProfile,
  folder: string | undefined,
  distribution?: string,
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => Promise<boolean> = isFolder,
): Promise<LocalProfile> {
  if (!folder || profile.environment) return profile;
  const launch = platform === 'win32' ? wslLaunch(profile) : undefined;
  if (launch) {
    if (launch.command || !distribution || !folder.startsWith('/')) return profile;
    if (!(await exists(wslWindowsPath(folder, distribution)))) return profile;
    return { ...profile, args: wslOptionsIn(launch, folder) };
  }
  const absolute = platform === 'win32' ? path.win32.isAbsolute(folder) : path.posix.isAbsolute(folder);
  return absolute && (await exists(folder)) ? { ...profile, cwd: folder } : profile;
}

/**
 * `wsl` is what `WslDistributions.prepare` said of the distribution the profile enters.
 * `systemLocale` is the locale of this computer, such as `de-DE`, for a
 * terminal that would start without one.
 */
export function spawnLocalPty(
  profile: LocalProfile,
  cols: number,
  rows: number,
  wsl: WslSession | undefined,
  systemLocale: string | undefined,
): LocalPty {
  // A container, pod or console session runs its tool directly, with no
  // shell integration: the shell it ends up in belongs to the container.
  const environment = profile.environment ? wslEnvironmentArgv(profile, environmentArgv(profile.environment)) : undefined;
  const shell = environment?.[0] ?? (profile.shell?.trim() || defaultShell());
  const integration: ShellIntegration = environment
    ? { args: [], env: {} }
    : shellIntegration(shell, process.env, integrationRoot(), process.platform, profile.args);
  const args = environment
    ? environment.slice(1)
    : localPtyArgs(profile, integration.args, integration.lastArgs);
  const inherited = environment ? ptyEnvironment() : withRexAppCli(ptyEnvironment());
  const own = { ...inherited, ...terminalLocale(inherited, systemLocale), ...integration.env };
  const env = wslLaunch({ shell, args }) ? wslTerminalEnvironment(own, environment ? undefined : wsl) : own;
  const spawned = pty.spawn(ptyExecutable(shell), args, {
    name: DEFAULT_TERM,
    cols,
    rows,
    cwd: profile.cwd?.trim() || os.homedir(),
    env,
  });
  return { pty: ptyEndings.track(spawned), shell };
}

/**
 * The command that enters a container, pod or console. One that a WSL
 * distribution runs is entered from inside it: the profile names the
 * distribution the way a shell profile does, and the tool is the
 * distribution's own.
 */
export function wslEnvironmentArgv(
  profile: Pick<LocalProfile, 'shell' | 'args'>,
  argv: string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  const launch = platform === 'win32' ? wslLaunch(profile) : undefined;
  if (!launch) return argv;
  const home = launch.options.includes('--cd') ? [] : ['--cd', '~'];
  return [profile.shell!.trim(), ...launch.options, ...home, '--exec', ...argv];
}

export function localPtyArgs(
  profile: LocalProfile,
  integrationArgs: readonly string[],
  integrationLastArgs: readonly string[] = [],
): string[] {
  return [...integrationArgs, ...(profile.args ?? []), ...integrationLastArgs];
}

/** Normalize a saved startup action to terminal input. A PTY Enter is CR on
 * every supported platform; embedded newlines become separate Enter presses. */
export function localStartupInput(command: string | undefined): string | undefined {
  const trimmed = command?.trim();
  if (!trimmed) return undefined;
  return `${trimmed.replace(/\r?\n/g, '\r')}\r`;
}

// Terminal control bytes are the protocol delimiters these expressions parse.
// oxlint-disable-next-line no-control-regex
const SHELL_PROMPT_OSC = /\x1b\](?:133|633);A(?:;[^\x07\x1b]*)?(?:\x07|\x1b\\)/;
// oxlint-disable-next-line no-control-regex
const ANSI_OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// oxlint-disable-next-line no-control-regex
const ANSI_CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const COMMON_PROMPT_END = /(?:[$#>]|❯|➜)\s*$/u;

/** Detect the first interactive prompt without feeding startup text into shell
 * initialization. OSC 133/633 is authoritative; the visible fallback covers
 * default cmd, PowerShell, POSIX, fish, and common themed prompts. */
export function localShellPromptReady(output: string): boolean {
  if (SHELL_PROMPT_OSC.test(output)) return true;
  const visible = output.replace(ANSI_OSC, '').replace(ANSI_CSI, '');
  const line = visible.split(/[\r\n]/).at(-1) ?? '';
  return COMMON_PROMPT_END.test(line);
}
