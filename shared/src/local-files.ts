/**
 * The id the file routes know this computer's own files by, beside the ids of
 * live SSH connections. A connection id is ten characters, so the two never
 * meet.
 */
export const LOCAL_FILES_CONNECTION = 'local';

const WINDOWS_DRIVE = /^([A-Za-z]):(?:[\\/]|$)/;
const BROWSER_DRIVE = /^\/([A-Za-z]):(?:\/|$)/;

/**
 * A path of this computer as the file browser writes it: always with `/`
 * separators and one root. On Windows `C:\Users\me` is `/C:/Users/me`, a drive
 * is `/C:` and `/` lists the drives. Undefined for a path the browser cannot
 * show: a relative one, a network share, or, on Windows, a path inside WSL.
 */
export function localBrowserPath(nativePath: string, windows: boolean): string | undefined {
  if (!windows) return nativePath.startsWith('/') ? nativePath : undefined;
  const drive = WINDOWS_DRIVE.exec(nativePath);
  if (!drive) return undefined;
  const rest = nativePath
    .slice(2)
    .split(/[\\/]+/)
    .filter(Boolean);
  return `/${[`${drive[1]!.toUpperCase()}:`, ...rest].join('/')}`;
}

/**
 * The path the operating system knows a browser path by. Undefined on Windows
 * for a path that names no drive, the list of drives included.
 */
export function localNativePath(browserPath: string, windows: boolean): string | undefined {
  if (!windows) return browserPath;
  const drive = BROWSER_DRIVE.exec(browserPath);
  if (!drive) return undefined;
  const rest = browserPath
    .slice(3)
    .split('/')
    .filter(Boolean);
  return `${drive[1]!.toUpperCase()}:\\${rest.join('\\')}`;
}
