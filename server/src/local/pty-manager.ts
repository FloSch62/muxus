import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pty from 'node-pty';
import { environmentArgv, type LocalProfile } from '@muxus/shared';
import { REX_APP_CLI_DIR } from '../environments/probe-runner.js';
import { TERMINAL_DEFAULTS } from '../terminal-environment.js';
import { shellIntegration } from './shell-integration.js';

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
  const dir = path.join(home, REX_APP_CLI_DIR);
  const entries = (env.PATH ?? '').split(':').filter(Boolean);
  if (entries.includes(dir) || !exists(path.join(dir, 'rex'))) return env;
  return { ...env, PATH: [...entries, dir].join(':') };
}

export function spawnLocalPty(profile: LocalProfile, cols: number, rows: number): LocalPty {
  // A container, pod or console session runs its tool directly, with no
  // shell integration: the shell it ends up in belongs to the container.
  const environment = profile.environment ? environmentArgv(profile.environment) : undefined;
  const shell = environment?.[0] ?? (profile.shell?.trim() || defaultShell());
  const integration = environment ? { args: [], env: {} } : shellIntegration(shell, process.env);
  const args = environment ? environment.slice(1) : localPtyArgs(profile, integration.args);
  const env = { ...(environment ? ptyEnvironment() : withRexAppCli(ptyEnvironment())), ...integration.env };
  const spawned = pty.spawn(shell, args, {
    name: DEFAULT_TERM,
    cols,
    rows,
    cwd: profile.cwd?.trim() || os.homedir(),
    env,
  });
  return { pty: spawned, shell };
}

export function localPtyArgs(
  profile: LocalProfile,
  integrationArgs: readonly string[],
): string[] {
  return [...integrationArgs, ...(profile.args ?? [])];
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
