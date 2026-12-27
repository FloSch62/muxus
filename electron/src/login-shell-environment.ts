import { spawn } from 'node:child_process';
import os from 'node:os';
import process from 'node:process';
import { stripVTControlCharacters } from 'node:util';

type Environment = Record<string, string | undefined>;
type ReadLoginEnvironment = () => Readonly<Record<string, string>>;

/**
 * GUI launches do not inherit shell startup files. Keep PATH aligned on Unix
 * and, on macOS, import the selected SSH agent socket for 1Password,
 * Secretive, and other agents configured by the user's login shell.
 */
export function importLoginShellEnvironment(
  platform: NodeJS.Platform,
  environment: Environment,
  readLoginEnvironment: ReadLoginEnvironment,
  onError?: (err: unknown) => void,
): void {
  if (platform === 'win32') return;

  let loginEnvironment: Readonly<Record<string, string>>;
  try {
    loginEnvironment = readLoginEnvironment();
  } catch (err) {
    // A broken login shell means PATH and SSH_AUTH_SOCK stay at launch values
    // — connections may fail later; leave a trace of why.
    onError?.(err);
    return;
  }

  if (loginEnvironment.PATH) environment.PATH = loginEnvironment.PATH;
  if (platform === 'darwin' && loginEnvironment.SSH_AUTH_SOCK) {
    environment.SSH_AUTH_SOCK = loginEnvironment.SSH_AUTH_SOCK;
  }
}

const MARK = '_SHELL_ENV_DELIMITER_';
/** Terminals and links wait for the shell, so one whose startup hangs is given up. */
const SHELL_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_LENGTH = 100 * 1024 * 1024;

function defaultShell(): string {
  try {
    const { shell } = os.userInfo();
    if (shell) return shell;
  } catch {
    // An account the system does not know.
  }
  return process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
}

/** The environment a login shell sets up, which `env` prints between two marks. */
export function readShellEnvironment(shell: string, timeoutMs = SHELL_TIMEOUT_MS): Promise<Record<string, string>> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      shell,
      // `command` passes by aliases and functions named env.
      ['-ilc', `echo -n "${MARK}"; command env; echo -n "${MARK}"; exit`],
      {
        // An interactive shell takes over the terminal the app was started from, and one
        // that is killed does not give it back. In its own session it has no terminal.
        detached: true,
        // Oh My Zsh would ask about its update, or start tmux.
        env: {
          ...process.env,
          DISABLE_AUTO_UPDATE: 'true',
          ZSH_TMUX_AUTOSTARTED: 'true',
          ZSH_TMUX_AUTOSTART: 'false',
        },
      },
    );
    let stdout = '';
    let stderr = '';
    let ended = false;
    const printedAll = () => stdout.lastIndexOf(MARK) > stdout.indexOf(MARK);
    const stopReading = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const giveUp = () => {
      // Only a shell that still runs is stopped, with what it started. One that has ended
      // may have left something running on purpose, which merely holds its output open.
      if (!ended && child.pid) {
        try {
          // An interactive shell ignores SIGTERM.
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // Gone this moment.
        }
      }
      stopReading();
    };
    const timer = setTimeout(giveUp, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT_LENGTH) giveUp();
      else if (ended && printedAll()) stopReading();
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > MAX_OUTPUT_LENGTH) giveUp();
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', () => {
      ended = true;
      // Nothing more is to come from the shell, whatever else still writes there.
      if (printedAll()) stopReading();
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const printed = stdout.split(MARK)[1];
      if (code !== 0 || printed === undefined) {
        reject(new Error(`${shell} printed no environment (${signal ?? `exit code ${code}`})\n${stderr}`));
        return;
      }
      resolve(Object.fromEntries(
        stripVTControlCharacters(printed).split('\n').filter(Boolean).map((line) => {
          const [name, ...value] = line.split('=');
          return [name!, value.join('=')];
        }),
      ));
    });
    // A startup file that asks something gets no answer, and goes on.
    child.stdin.on('error', () => undefined);
    child.stdin.end();
  });
}

/**
 * The environment of the first of these shells that can be read. They share one wait, so
 * a shell that hangs leaves none of it for the next.
 */
export async function readFirstShellEnvironment(
  shells: Iterable<string>,
  timeoutMs = SHELL_TIMEOUT_MS,
): Promise<Record<string, string>> {
  const deadline = Date.now() + timeoutMs;
  let failure: unknown;
  for (const shell of new Set(shells)) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    try {
      return await readShellEnvironment(shell, left);
    } catch (err) {
      failure ??= err;
    }
  }
  throw failure;
}

/** Falls back to a common shell where the default one takes no such command, as Nushell. */
function readLoginEnvironment(): Promise<Record<string, string>> {
  return readFirstShellEnvironment([defaultShell(), '/bin/zsh', '/bin/bash']);
}

/**
 * The same for this process, without waiting: a login shell with a long
 * startup file can take a second, in which the app gets on with starting.
 * Settles once `process.env` is final, also when the shell could not be read.
 */
export async function importLoginShellEnvironmentInBackground(
  onError: (err: unknown) => void,
  read: () => Promise<Readonly<Record<string, string>>> = readLoginEnvironment,
): Promise<void> {
  if (process.platform === 'win32') return;
  try {
    const loginEnvironment = await read();
    importLoginShellEnvironment(process.platform, process.env, () => loginEnvironment);
  } catch (err) {
    onError(err);
  }
}
