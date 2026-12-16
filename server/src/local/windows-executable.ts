import { lstatSync } from 'node:fs';
import path from 'node:path';

/** Tried for a name without one, in the order Windows itself prefers them. */
const EXTENSIONS = ['.com', '.exe'];

function isFile(file: string): boolean {
  try {
    // Not stat: an app execution alias, as the Store's pwsh.exe is, can be
    // started but not followed.
    return !lstatSync(file).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The full path of a program named without a folder, such as `wsl.exe`, or
 * undefined when Windows has none of that name. A name with a folder is
 * returned as it is.
 *
 * node-pty looks names up itself, but finds nothing when the file is in the
 * working directory or in the last folder of the PATH. An app installed from
 * the Microsoft Store is started in System32, where wsl.exe and cmd.exe are.
 */
export function resolveWindowsExecutable(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = isFile,
): string | undefined {
  const program = name.trim().replace(/^"(.*)"$/, '$1');
  if (/[\\/:]/.test(program)) return program;
  const systemRoot = env.SystemRoot || env.windir || 'C:\\Windows';
  const folders = [
    ...(env.PATH ?? env.Path ?? '').split(';').map((folder) => folder.trim().replace(/^"(.*)"$/, '$1')),
    path.win32.join(systemRoot, 'System32'),
    systemRoot,
  ].filter((folder) => path.win32.isAbsolute(folder));
  const names = path.win32.extname(program)
    ? [program]
    : EXTENSIONS.map((extension) => `${program}${extension}`);
  for (const folder of folders) {
    for (const candidate of names) {
      const file = path.win32.join(folder, candidate);
      if (exists(file)) return file;
    }
  }
  return undefined;
}
