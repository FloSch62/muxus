import { execFile, spawn, type SpawnOptions } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { WslDistribution, WslLaunch } from '@muxus/shared';
import { HOST_TOOL_PATH } from '../environments/probe-runner.js';
import { integrationRoot } from './shell-integration.js';

/** Where WSL registers each distribution for the current user, one subkey per
 * distribution. Windows Terminal discovers its WSL profiles from here too. */
const LXSS_PATH = 'Software\\Microsoft\\Windows\\CurrentVersion\\Lxss';
const LXSS_ROOT = `HKEY_CURRENT_USER\\${LXSS_PATH}`.toLowerCase();

/** Docker Desktop and Rancher Desktop keep their engines in WSL distributions
 * that are not meant to be entered, and Windows Terminal hides them as well. */
const UTILITY_DISTRIBUTION = /^(?:docker-desktop|rancher-desktop)/i;

const REG_KEY_LINE = /^HKEY_[A-Z_]+\\/;
const REG_VALUE_LINE = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/;
// A name that did not survive the console code page, or could not be passed
// to wsl.exe intact, is left out rather than listed and failing to launch.
// oxlint-disable-next-line no-control-regex
const UNUSABLE_NAME = /[\u0000-\u001f\u007f\ufffd]/;

/** Where WSL keeps the icon a distribution ships for its Start menu shortcut
 * and Windows Terminal profile, inside the distribution's own folder. */
const ICON_FILE = 'shortcut.ico';
/** Distribution icons are tens of kilobytes; anything far larger is not one. */
const MAX_ICON_BYTES = 256 * 1024;
const ICO_HEADER = Buffer.from([0, 0, 1, 0]);

/** One registered distribution, with the folder WSL keeps its files in. */
export interface WslRegistration extends Omit<WslDistribution, 'icon'> {
  basePath?: string;
}

/**
 * Parse `reg query <Lxss> /s` output into launchable distributions: the
 * default first, then by name.
 */
export function parseWslRegistry(output: string): WslRegistration[] {
  // Values belong to the Lxss key itself or to one distribution subkey,
  // named by the distribution's GUID; anything else is skipped.
  let id: string | null = null;
  let defaultId: string | undefined;
  const names = new Map<string, string>();
  const basePaths = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    if (REG_KEY_LINE.test(line)) {
      const key = line.trim().toLowerCase();
      const child = key.startsWith(`${LXSS_ROOT}\\`) ? key.slice(LXSS_ROOT.length + 1) : null;
      id = key === LXSS_ROOT ? '' : child && !child.includes('\\') ? child : null;
      continue;
    }
    const match = REG_VALUE_LINE.exec(line);
    if (id === null || !match || match[2] !== 'REG_SZ') continue;
    const [, valueName, , data = ''] = match;
    if (!id && valueName === 'DefaultDistribution') defaultId = data.trim().toLowerCase();
    else if (id && valueName === 'DistributionName') names.set(id, data.trim());
    else if (id && valueName === 'BasePath' && data.trim()) basePaths.set(id, data.trim());
  }

  const seen = new Set<string>();
  const distributions: WslRegistration[] = [];
  for (const [guid, name] of names) {
    const folded = name.toLowerCase();
    if (!name || name.length > 256 || UNUSABLE_NAME.test(name)) continue;
    if (UTILITY_DISTRIBUTION.test(name) || seen.has(folded)) continue;
    seen.add(folded);
    distributions.push({ name, isDefault: guid === defaultId, basePath: basePaths.get(guid) });
  }
  return distributions.sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
}

function queryLxssKey(): Promise<string> {
  // An absolute path, so a reg.exe in the working directory or on PATH is never run.
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const reg = path.win32.join(systemRoot, 'System32', 'reg.exe');
  return new Promise((resolve, reject) => {
    execFile(
      reg,
      ['query', `HKCU\\${LXSS_PATH}`, '/s'],
      { encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 5_000, windowsHide: true },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      },
    );
  });
}

/**
 * The icon a distribution in WSL's own package format ships, as a data
 * URL. WSL copies it into the distribution's folder and points its Start menu
 * shortcut and Windows Terminal profile at it; Store-packaged distributions
 * keep theirs inside the app package and have none here.
 */
export async function readWslDistributionIcon(basePath: string): Promise<string | undefined> {
  const iconPath = path.join(basePath, ICON_FILE);
  try {
    if ((await stat(iconPath)).size > MAX_ICON_BYTES) return undefined;
    const icon = await readFile(iconPath);
    if (!icon.subarray(0, ICO_HEADER.length).equals(ICO_HEADER)) return undefined;
    return `data:image/x-icon;base64,${icon.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/**
 * The WSL distributions installed for the server user. Reading the registry
 * never starts WSL, and on a system without it the key simply does not exist,
 * where the wsl.exe stub could offer to install WSL and wait for a key press.
 */
export async function listWslDistributions(
  platform: NodeJS.Platform = process.platform,
  query: () => Promise<string> = queryLxssKey,
  readIcon: (basePath: string) => Promise<string | undefined> = readWslDistributionIcon,
): Promise<WslDistribution[]> {
  if (platform !== 'win32') return [];
  let registrations: WslRegistration[];
  try {
    registrations = parseWslRegistry(await query());
  } catch {
    // reg.exe exits 1 when the Lxss key is missing: WSL has never been set up.
    return [];
  }
  return Promise.all(
    registrations.map(async ({ basePath, ...distribution }) => {
      const icon = basePath ? await readIcon(basePath) : undefined;
      return icon ? { ...distribution, icon } : distribution;
    }),
  );
}

/** A cold start boots a virtual machine and, often, systemd in it. */
const START_TIMEOUT_MS = 90_000;
const QUERY_TIMEOUT_MS = 10_000;
const MAX_WSL_OUTPUT = 64 * 1024;

export interface WslCommandResult {
  /** Null when it was stopped for taking too long, or could not be run. */
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface WslCommandOptions {
  input?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** A process that keeps a distribution running until it is released. */
export interface WslKeeper {
  release(): void;
  onExit(listener: () => void): void;
}

/** What Muxus asks of WSL itself, apart from the terminals it opens. */
export interface WslTools {
  run(args: readonly string[], options?: WslCommandOptions): Promise<WslCommandResult>;
  hold(distribution: string): WslKeeper;
  /**
   * Run a one-line `sh` script in a distribution that keeps it running for as
   * long as the script runs, whether or not Muxus is still there.
   */
  watch(distribution: string, script: string): WslKeeper;
}

/** By full path: the name alone could be another program on the PATH. */
export function wslExecutable(env: NodeJS.ProcessEnv = process.env): string {
  return path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'wsl.exe');
}

/** `WSL_UTF8` is unknown to the wsl.exe Windows itself ships, which writes UTF-16. */
export function decodeWslOutput(output: Buffer): string {
  return output.toString(output.includes(0) ? 'utf16le' : 'utf8').replace(/^\ufeff/, '');
}

const systemWslTools: WslTools = {
  run: (args, { input = '', env, timeoutMs = QUERY_TIMEOUT_MS } = {}) =>
    new Promise((resolve) => {
      const child = execFile(
        wslExecutable(),
        [...args],
        {
          encoding: 'buffer',
          env: { ...process.env, ...env, WSL_UTF8: '1' },
          maxBuffer: MAX_WSL_OUTPUT,
          timeout: timeoutMs,
          windowsHide: true,
        },
        (error, stdout, stderr) =>
          resolve({
            code: error ? (typeof error.code === 'number' ? error.code : null) : 0,
            stdout: decodeWslOutput(stdout),
            stderr: decodeWslOutput(stderr),
          }),
      );
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(input);
    }),
  hold: (distribution) => {
    // It waits on a pipe only Muxus holds, so it ends with Muxus however that ends.
    const child = spawn(wslExecutable(), ['-d', distribution, '--exec', 'cat'], {
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    });
    child.stdin.on('error', () => undefined);
    return {
      release: () => {
        child.stdin.end();
      },
      onExit: (listener) => {
        child.once('exit', listener);
        child.once('error', listener);
      },
    };
  },
  watch: (distribution, script) => {
    const { file, args, options } = wslWatchLaunch(distribution, script);
    const child = spawn(file, args, options);
    child.unref();
    return {
      release: () => {
        child.kill();
      },
      onExit: (listener) => {
        child.once('exit', listener);
        child.once('error', listener);
      },
    };
  },
};

/** How often the watcher looks, in seconds, and how many looks in a row must find nothing. */
const WATCH_SECONDS = 15;
const WATCH_EMPTY_LOOKS = 2;

/**
 * Stays for as long as Rex or tmux keeps a session in the distribution, and
 * leaves soon after the last one ended. WSL stops a distribution once nothing
 * that Windows started runs in it. It keeps one with a tmux server running,
 * but not one whose Rex server systemd started, so without this a Rex
 * session would end seconds after the last window on it closed.
 *
 * One watcher is enough however many Muxus ask for one: the others leave at
 * once. Asking Rex could start a server that is not running, where systemd
 * starts it for whoever connects, so Rex is only asked while a server runs.
 */
/** The variable a watcher's script travels in, past the command line of cmd.exe. */
const WATCH_SCRIPT_VARIABLE = 'MUXUS_WSL_WATCH';

/** The names WSL registers a distribution under: nothing cmd.exe reads as anything else. */
const PLAIN_DISTRIBUTION_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * How a watcher is started so that it outlives Muxus without a window.
 *
 * What Node starts ends with it, unless it is started detached, and a detached
 * wsl.exe has no console: it makes one of its own, which Windows shows as an
 * empty terminal window for as long as the watcher stays. So cmd.exe is started
 * instead, hidden, and wsl.exe by it: that one shares the hidden console, and
 * is no child of Muxus, so it stays when Muxus and cmd.exe are gone. The script
 * travels in the environment, which WSLENV hands on to the distribution, since
 * cmd.exe would read its quotes and its pipes as its own.
 *
 * A distribution whose name cmd.exe could misread is watched by a plain
 * wsl.exe, hidden as well, for as long as Muxus runs.
 */
export function wslWatchLaunch(
  distribution: string,
  script: string,
  env: NodeJS.ProcessEnv = process.env,
): { file: string; args: string[]; options: SpawnOptions } {
  const wsl = wslExecutable(env);
  if (!PLAIN_DISTRIBUTION_NAME.test(distribution) || wsl.includes('"') || wsl.includes('%')) {
    return {
      file: wsl,
      args: ['-d', distribution, '--cd', '~', '--exec', '/bin/sh', '-c', script],
      options: { stdio: 'ignore', windowsHide: true },
    };
  }
  const line = `"${wsl}" -d ${distribution} --cd ~ --exec /bin/sh -c "eval \\"$${WATCH_SCRIPT_VARIABLE}\\""`;
  return {
    file: path.win32.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'cmd.exe'),
    // /s: what is between the outer quotes is the command line, as written.
    args: ['/d', '/s', '/c', `"${line}"`],
    options: {
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
      env: {
        ...env,
        [WATCH_SCRIPT_VARIABLE]: script,
        WSLENV: [env.WSLENV, `${WATCH_SCRIPT_VARIABLE}/u`].filter(Boolean).join(':'),
      },
    },
  };
}

export const WSL_SESSION_WATCH = [
  `${HOST_TOOL_PATH}; export PATH`,
  // The folder a session is given can be gone again once its last login ended: then /tmp, and
  // where no lock can be had, without one. A second watcher only looks as well.
  'if command -v flock >/dev/null 2>&1; then for d in "${XDG_RUNTIME_DIR:-}" /tmp; do f="$d/muxus-sessions-$(id -u).lock"',
  'if [ -n "$d" ] && (: >>"$f") 2>/dev/null; then exec 9>>"$f"; flock -n 9 || exit 0; break; fi; done; fi',
  'empty=0',
  `while [ "$empty" -lt ${WATCH_EMPTY_LOOKS} ]; do sleep ${WATCH_SECONDS} 9>&-; kept=0`,
  'if tmux list-sessions >/dev/null 2>&1 9>&-; then kept=1; fi',
  // Written so that the pattern does not find this script itself.
  'if [ "$kept" = 0 ] && { ! command -v pgrep >/dev/null 2>&1 || pgrep -u "$(id -u)" -f "rex server ru[n]" >/dev/null 2>&1; }',
  "then if rex --autostart=false --color never ls --json 2>/dev/null 9>&- | tr -d ' \\n\\t' | grep -q '\"sessions\":\\[[^]]'; then kept=1; fi; fi",
  'if [ "$kept" = 1 ]; then empty=0; else empty=$((empty+1)); fi; done',
].join('; ');

/** A watcher that left this soon found another one already there. */
const WATCH_SETTLE_MS = 5_000;
/** How long a distribution another watcher keeps is not given one of this Muxus. */
const WATCH_RETRY_MS = 60_000;
/** Which distributions run is asked this often at most: every list and every reading asks. */
const RUNNING_AGE_MS = 1_500;

/** WSL's own name for a failure. Its messages are in the language of Windows, these are not. */
const WSL_ERROR = /\bWsl\/[\w/]+/;

/** What a failure to start a distribution means, and what to do about it. */
export function wslFailureMessage(output: string, distribution?: string): string {
  const code = WSL_ERROR.exec(output)?.[0];
  const reason = code?.split('/').at(-1);
  const name = distribution ? `“${distribution}”` : 'the default distribution';
  switch (reason) {
    case 'WSL_E_DISTRO_NOT_FOUND':
      return `WSL has no distribution named ${name}. It may have been renamed or removed.`;
    case 'WSL_E_DEFAULT_DISTRO_NOT_FOUND':
      return 'WSL has no distribution installed. Run "wsl --install" in PowerShell to install one.';
    case 'WSL_E_USER_NOT_FOUND':
      return `The user this shell starts as does not exist in ${name}.`;
    case 'WSL_E_WSL_OPTIONAL_COMPONENT_REQUIRED':
    case 'WSL_E_VIRTUAL_MACHINE_PLATFORM_REQUIRED':
    case 'HCS_E_HYPERV_NOT_INSTALLED':
    case 'HCS_E_SERVICE_NOT_AVAILABLE':
      return `Windows cannot run WSL yet. Run "wsl --install --no-distribution" as administrator, restart, and check that virtualization is on in the firmware. (${code})`;
    case 'ERROR_SHARING_VIOLATION':
      return `The disk of ${name} is in use by another program. Close it, or run "wsl --shutdown", and try again. (${code})`;
    default: {
      const message = output.replace(/\s+/g, ' ').trim().slice(0, 500);
      return `WSL could not start ${name}${message ? `: ${message}` : '.'}`;
    }
  }
}

/** Where a terminal in a distribution starts, and what its shell can be given. */
export interface WslSession {
  distribution: string;
  home: string;
  cwd: string;
  /** Environment that has its login shell report its folder and commands. */
  integration: Record<string, string>;
}

const PROBE_MARK = 'muxus:';
const PROBE_SCRIPT = `printf '${PROBE_MARK}%s\\n' "$WSL_DISTRO_NAME" "$HOME" "$PWD" "$SHELL"
if [ -r "$MUXUS_SHIM/.zprofile" ]; then printf '${PROBE_MARK}shim\\n'; fi
`;

/**
 * Bash takes its prompt hook from the environment, so its startup files stay
 * as they are. One that sets PROMPT_COMMAND itself wins, and reports nothing.
 */
const BASH_INTEGRATION = {
  PROMPT_COMMAND:
    '__muxus_status=$?; __muxus_cwd=${PWD//\\\\/\\\\\\\\}; __muxus_cwd=${__muxus_cwd//;/\\\\x3b}; ' +
    "printf '\\e]133;D;%s\\a\\e]133;P;Cwd=%s\\a\\e]133;A\\a' \"$__muxus_status\" \"$__muxus_cwd\"",
  PS0: '\\[\\e]133;C\\a\\]',
};

/** Variables that tell programs what the terminal can do. */
const TERMINAL_VARIABLES = ['COLORTERM', 'TERM_PROGRAM', 'PI_IMAGE_PROTOCOL', 'PI_HYPERLINKS'];

/**
 * The environment of a terminal in WSL. A distribution sees only the Windows
 * variables that WSLENV names, so without this its programs would find a
 * terminal without true color or images.
 */
export function wslTerminalEnvironment(
  env: Record<string, string | undefined>,
  session?: WslSession,
): Record<string, string | undefined> {
  const integration = session?.integration ?? {};
  const shared = [
    ...TERMINAL_VARIABLES.filter((name) => env[name] !== undefined),
    // `p` rewrites a Windows path to where the distribution sees it.
    ...Object.keys(integration).map((name) => (name === 'ZDOTDIR' ? `${name}/p` : name)),
  ];
  const names = new Set(shared.map((entry) => entry.split('/')[0]));
  const existing = (env.WSLENV ?? '')
    .split(':')
    .filter((entry) => entry && !names.has(entry.split('/')[0]!));
  return { ...env, ...integration, WSLENV: [...existing, ...shared].join(':') };
}

/** Starting, stopping and entering the distributions of this computer. */
export class WslDistributions {
  private readonly keepers = new Map<string, WslKeeper>();
  /** The watchers of this Muxus, by distribution: each stays while sessions do. */
  private readonly watchers = new Map<string, WslKeeper>();
  /** Until when a distribution that another watcher keeps gets none from here. */
  private readonly watchedElsewhere = new Map<string, number>();
  /** How many Rex and tmux sessions each distribution had when it was last read. */
  private readonly sessions = new Map<string, number>();
  /** How many terminals of Muxus are open in each distribution. */
  private readonly uses = new Map<string, number>();
  private runningNow: { at: number; names: Promise<Set<string> | undefined> } | undefined;

  constructor(
    private readonly tools: WslTools = systemWslTools,
    private readonly installed: () => Promise<WslDistribution[]> = listWslDistributions,
    private readonly shimFolder: () => string | null = integrationRoot,
  ) {}

  /** The installed distributions, and which of them are running. */
  async list(): Promise<WslDistribution[]> {
    const distributions = await this.installed();
    if (distributions.length === 0) return [];
    const running = await this.running();
    return distributions.map((distribution) => {
      const key = distribution.name.toLowerCase();
      // Nothing outlives a distribution that stopped.
      if (running && !running.has(key)) this.sessions.delete(key);
      const sessions = this.sessions.get(key) ?? 0;
      return {
        ...distribution,
        ...(running ? { running: running.has(key) } : {}),
        ...(this.keepers.has(key) ? { kept: true } : {}),
        ...(sessions > 0 ? { sessions } : {}),
      };
    });
  }

  /**
   * The name WSL registered a distribution under, or that of the default one
   * when none is asked for. Throws for a name WSL does not know.
   */
  async resolve(name?: string): Promise<string> {
    if (name) return this.known(name);
    const installed = await this.installed();
    const found = installed.find((distribution) => distribution.isDefault) ?? installed[0];
    if (!found) throw new Error(wslFailureMessage('Wsl/Service/WSL_E_DEFAULT_DISTRO_NOT_FOUND'));
    return found.name;
  }

  /**
   * A terminal of Muxus is open in a distribution until the returned function
   * is called. While one is, the distribution runs anyway, and what it keeps
   * is read as often as anyone asks.
   */
  use(name: string): () => void {
    const key = name.toLowerCase();
    this.uses.set(key, (this.uses.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.uses.get(key) ?? 1) - 1;
      if (left > 0) this.uses.set(key, left);
      else this.uses.delete(key);
    };
  }

  /**
   * Whether something of Muxus keeps a distribution running: a terminal in
   * it, the person's wish, or sessions in it. Every command run in a
   * distribution puts off the moment WSL stops it, so one that nothing of
   * Muxus keeps is asked seldom and briefly, and stops when its time comes.
   */
  held(name: string): boolean {
    const key = name.toLowerCase();
    return this.keepers.has(key) || this.uses.has(key) || (this.sessions.get(key) ?? 0) > 0;
  }

  /**
   * What a reading of a distribution found: how many sessions Rex and tmux
   * keep in it. While there are any, a watcher keeps the distribution
   * running, also after Muxus is closed: the sessions are meant to outlive it.
   */
  noteSessions(name: string, count: number): void {
    const key = name.toLowerCase();
    if (count <= 0) {
      this.sessions.delete(key);
      return;
    }
    this.sessions.set(key, count);
    if (this.watchers.has(key) || (this.watchedElsewhere.get(key) ?? 0) > Date.now()) return;
    const started = Date.now();
    const watcher = this.tools.watch(name, WSL_SESSION_WATCH);
    this.watchers.set(key, watcher);
    watcher.onExit(() => {
      if (this.watchers.get(key) !== watcher) return;
      this.watchers.delete(key);
      if (Date.now() - started < WATCH_SETTLE_MS) this.watchedElsewhere.set(key, Date.now() + WATCH_RETRY_MS);
    });
  }

  /** Whether it runs, without starting it; assumed when WSL does not say. */
  async isRunning(name: string): Promise<boolean> {
    return (await this.running())?.has(name.toLowerCase()) ?? true;
  }

  /** A session was just started in a distribution, by Muxus: there is at least one now. */
  sessionStarted(name: string): void {
    this.noteSessions(name, Math.max(1, this.sessions.get(name.toLowerCase()) ?? 0));
  }

  /** The names of the running ones in lower case; undefined when WSL did not answer. */
  private running(): Promise<Set<string> | undefined> {
    const now = Date.now();
    if (this.runningNow && now - this.runningNow.at < RUNNING_AGE_MS) return this.runningNow.names;
    const names = this.tools.run(['--list', '--running', '--quiet']).then(({ code, stdout }) => {
      if (code === null) return undefined;
      // With nothing running it fails and says so in a sentence.
      if (code !== 0) return new Set<string>();
      return new Set(
        stdout
          .split(/\r?\n/)
          .map((line) => line.trim().toLowerCase())
          .filter(Boolean),
      );
    });
    this.runningNow = { at: now, names };
    return names;
  }

  /**
   * Start what a shell launch enters and ask where it lands. Throws with a
   * reason when WSL cannot start it; undefined when it did start but said
   * nothing useful, where the terminal can be opened all the same.
   */
  async prepare(launch: Pick<WslLaunch, 'distribution' | 'options' | 'command'>): Promise<WslSession | undefined> {
    const root = this.shimFolder();
    const shim = root ? path.join(root, 'zsh') : '';
    const { code, stdout, stderr } = await this.tools.run(
      [...launch.options, '--exec', '/bin/sh', '-s'],
      {
        input: PROBE_SCRIPT,
        env: shim ? { MUXUS_SHIM: shim, WSLENV: 'MUXUS_SHIM/p' } : {},
        timeoutMs: START_TIMEOUT_MS,
      },
    );
    const output = `${stdout}\n${stderr}`;
    if (code !== 0) {
      if (WSL_ERROR.test(output)) throw new Error(wslFailureMessage(output, launch.distribution));
      return undefined;
    }
    this.runningNow = undefined;
    const [distribution, home, cwd, shell, readsShim] = stdout
      .split(/\r?\n/)
      .filter((line) => line.startsWith(PROBE_MARK))
      .map((line) => line.slice(PROBE_MARK.length));
    if (!distribution || !home?.startsWith('/') || !cwd?.startsWith('/')) return undefined;
    return {
      distribution,
      home,
      cwd,
      integration: launch.command ? {} : loginShellIntegration(shell, readsShim ? shim : undefined),
    };
  }

  /** Start a distribution and keep it running until it is stopped or Muxus ends. */
  async start(name: string): Promise<void> {
    const distribution = await this.known(name);
    const key = distribution.toLowerCase();
    if (this.keepers.has(key)) return;
    await this.prepare({ distribution, options: ['-d', distribution], command: true });
    if (this.keepers.has(key)) return;
    const keeper = this.tools.hold(distribution);
    this.keepers.set(key, keeper);
    keeper.onExit(() => {
      if (this.keepers.get(key) === keeper) this.keepers.delete(key);
    });
  }

  /** Stop a distribution, and with it every terminal and program in it. */
  async stop(name: string): Promise<void> {
    const distribution = await this.known(name);
    const { code, stdout, stderr } = await this.tools.run(['--terminate', distribution], {
      timeoutMs: START_TIMEOUT_MS,
    });
    if (code !== 0) {
      const detail = `${stdout} ${stderr}`.replace(/\s+/g, ' ').trim().slice(0, 500);
      throw new Error(`WSL could not stop “${distribution}”${detail ? `: ${detail}` : '.'}`);
    }
    const key = distribution.toLowerCase();
    this.runningNow = undefined;
    this.keepers.get(key)?.release();
    this.keepers.delete(key);
    // The watcher ended with the distribution.
    this.watchers.delete(key);
    this.watchedElsewhere.delete(key);
    this.sessions.delete(key);
  }

  /** The watchers stay: the sessions they keep a distribution running for outlive Muxus. */
  close(): void {
    for (const keeper of this.keepers.values()) keeper.release();
    this.keepers.clear();
  }

  /** Only a name WSL itself registered is passed on to it. */
  private async known(name: string): Promise<string> {
    const found = (await this.installed()).find(
      (distribution) => distribution.name.toLowerCase() === name.toLowerCase(),
    );
    if (!found) throw new Error(wslFailureMessage('Wsl/Service/WSL_E_DISTRO_NOT_FOUND', name));
    return found.name;
  }
}

function loginShellIntegration(shell: string | undefined, zshShim: string | undefined): Record<string, string> {
  const name = path.posix.basename(shell ?? '');
  if (name === 'bash') return BASH_INTEGRATION;
  // Without the shim zsh would start with none of the user's files, so it is
  // only pointed there when the distribution can read it.
  if (name === 'zsh' && zshShim) return { ZDOTDIR: zshShim };
  return {};
}
