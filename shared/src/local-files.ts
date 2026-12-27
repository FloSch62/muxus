import { WSL_SHARE, wslShareParts } from './wsl.js';

/**
 * The id the file routes know this computer's own files by, beside the ids of
 * live SSH connections. A connection id is ten characters, so the two never
 * meet.
 */
export const LOCAL_FILES_CONNECTION = 'local';

const WINDOWS_DRIVE = /^([A-Za-z]):(?:[\\/]|$)/;
const BROWSER_DRIVE = /^\/([A-Za-z]):(?:\/|$)/;
/** The folder beside the drives that holds the installed WSL distributions. */
export const WSL_BROWSER_ROOT = `/${WSL_SHARE}`;

/** In a browser entry, a backslash would start another Windows path component and a colon a data stream. */
export function hasWindowsPathSyntax(value: string): boolean {
  return value.includes('\\') || value.includes(':');
}

/**
 * A path of this computer as the file browser writes it: always with `/`
 * separators and one root. On Windows `C:\Users\me` is `/C:/Users/me`, a drive
 * is `/C:` and `/` lists the drives. The files of a WSL distribution are below
 * `/wsl.localhost/<name>`. Undefined for a path the browser cannot show: a
 * relative one or another network share.
 */
export function localBrowserPath(nativePath: string, windows: boolean): string | undefined {
  if (!windows) return nativePath.startsWith('/') ? nativePath : undefined;
  const drive = WINDOWS_DRIVE.exec(nativePath);
  if (!drive) {
    const share = wslShareParts(nativePath);
    if (!share) return undefined;
    return `${WSL_BROWSER_ROOT}/${share.distribution}${share.path === '/' ? '' : share.path}`;
  }
  const rest = nativePath
    .slice(2)
    .split(/[\\/]+/)
    .filter(Boolean);
  return `/${[`${drive[1]!.toUpperCase()}:`, ...rest].join('/')}`;
}

/**
 * The path the operating system knows a browser path by. Undefined on Windows
 * for a path without a drive or distribution, or a name Windows would reinterpret.
 */
export function localNativePath(browserPath: string, windows: boolean): string | undefined {
  if (!windows) return browserPath;
  const drive = BROWSER_DRIVE.exec(browserPath);
  if (!drive && !browserPath.startsWith(`${WSL_BROWSER_ROOT}/`)) return undefined;
  const rest = browserPath.slice(drive?.[0].length ?? WSL_BROWSER_ROOT.length);
  if (hasWindowsPathSyntax(rest)) return undefined;
  const parts = rest.split('/').filter(Boolean);
  if (drive) return `${drive[1]!.toUpperCase()}:\\${parts.join('\\')}`;
  const [distribution, ...inside] = parts;
  if (!distribution) return undefined;
  // The root of a share keeps its last separator, as the root of a drive does.
  return `\\\\${WSL_SHARE}\\${distribution}\\${inside.join('\\')}`;
}
