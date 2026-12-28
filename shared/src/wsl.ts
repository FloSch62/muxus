/**
 * Windows Subsystem for Linux: which distribution a shell launch starts, and
 * how Windows and that distribution each name the same file.
 */

/** Options of `wsl.exe` that say where a session starts, each followed by a value. */
const VALUE_OPTIONS = new Set([
  '-d',
  '--distribution',
  '--distribution-id',
  '-u',
  '--user',
  '--cd',
  '--shell-type',
]);
const DISTRIBUTION_OPTIONS = new Set(['-d', '--distribution']);
/** What follows these is a command to run instead of the login shell. */
const COMMAND_OPTIONS = new Set(['-e', '--exec', '--']);

export interface WslLaunch {
  /** Undefined for the default distribution. */
  distribution?: string;
  /** The arguments that choose the distribution, user and folder. */
  options: string[];
  /** It runs a command rather than the user's login shell. */
  command: boolean;
}

/**
 * The WSL session a shell launch opens. Undefined for another program, and
 * for `wsl.exe` asked to manage WSL (`--list`, `--shutdown`) rather than to
 * enter a distribution.
 */
export function wslLaunch(launch: {
  shell?: string;
  args?: readonly string[];
}): WslLaunch | undefined {
  const executable = launch.shell
    ?.trim()
    .replace(/^"(.*)"$/, '$1')
    .split(/[\\/]/)
    .at(-1)
    ?.toLowerCase();
  if (executable !== 'wsl' && executable !== 'wsl.exe') return undefined;

  const args = launch.args ?? [];
  const options: string[] = [];
  let distribution: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    if (VALUE_OPTIONS.has(argument)) {
      const value = args[++index];
      // wsl.exe explains a missing value better than a guess would.
      if (value === undefined) return undefined;
      if (DISTRIBUTION_OPTIONS.has(argument)) distribution = value;
      options.push(argument, value);
    } else if (argument === '~' || argument === '--system') {
      options.push(argument);
    } else if (COMMAND_OPTIONS.has(argument) || !argument.startsWith('-')) {
      return { distribution, options, command: true };
    } else {
      return undefined;
    }
  }
  return { distribution, options, command: false };
}

/**
 * The options of a launch with the folder it starts in replaced by `folder`,
 * an absolute path in the distribution. Whatever the launch said about its
 * folder itself, `~` or a `--cd`, is left out.
 */
export function wslOptionsIn(launch: Pick<WslLaunch, 'options'>, folder: string): string[] {
  const options: string[] = [];
  for (let index = 0; index < launch.options.length; index++) {
    const option = launch.options[index]!;
    if (option === '~') continue;
    if (VALUE_OPTIONS.has(option)) {
      const value = launch.options[++index];
      if (option !== '--cd' && value !== undefined) options.push(option, value);
    } else options.push(option);
  }
  return [...options, '--cd', folder];
}

/** Options that make a session another one than the distribution's own: another user's, or the system distribution's. */
const OTHER_SESSION_OPTIONS = new Set(['-u', '--user', '--system']);

/**
 * The distribution a shell launch stands for: the one it names, where it
 * opens that distribution's login shell as its default user. A launch that
 * runs a command there, or acts as another user, is something in the
 * distribution and not the distribution.
 */
export function wslDistributionOf(launch: { shell?: string; args?: readonly string[] }): string | undefined {
  const found = wslLaunch(launch);
  if (!found?.distribution || found.command) return undefined;
  return found.options.some((option) => OTHER_SESSION_OPTIONS.has(option)) ? undefined : found.distribution;
}

/** The server name Windows shares the distributions' files under. */
export const WSL_SHARE = 'wsl.localhost';

const SHARE_PATH = /^[\\/]{2}(?:wsl\$|wsl\.localhost)[\\/]+([^\\/]+)([\\/].*)?$/i;
const MOUNTED_DRIVE = /^\/mnt\/([a-z])(?:\/(.*))?$/;

/** The distribution and its own path behind `\\wsl.localhost\<name>\…`; undefined for any other path. */
export function wslShareParts(
  nativePath: string,
): { distribution: string; path: string } | undefined {
  const share = SHARE_PATH.exec(nativePath);
  if (!share) return undefined;
  const parts = (share[2] ?? '').split(/[\\/]+/).filter(Boolean);
  return { distribution: share[1]!, path: `/${parts.join('/')}` };
}

/**
 * The path Windows knows a distribution's path by: the drive itself for one
 * below `/mnt`, else the share Windows serves the distribution's files on.
 */
export function wslWindowsPath(linuxPath: string, distribution: string): string {
  const drive = MOUNTED_DRIVE.exec(linuxPath);
  if (drive) {
    return `${drive[1]!.toUpperCase()}:\\${(drive[2] ?? '').split('/').filter(Boolean).join('\\')}`;
  }
  return ['\\', WSL_SHARE, distribution, ...linuxPath.split('/').filter(Boolean)].join('\\');
}
