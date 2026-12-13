import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** The memory a program on this computer holds, in bytes, or undefined where it cannot be read. */
export async function processMemory(pid: number, platform: NodeJS.Platform = process.platform): Promise<number | undefined> {
  if (platform === 'linux') {
    try {
      const status = await readFile(`/proc/${pid}/status`, 'utf8');
      return kibibytes(/VmRSS:\s+(\d+)/.exec(status)?.[1]);
    } catch {
      return undefined;
    }
  }
  if (platform === 'darwin') {
    return kibibytes((await output('ps', ['-o', 'rss=', '-p', String(pid)]))?.trim());
  }
  if (platform === 'win32') {
    const listed = await output('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
    return listed === undefined ? undefined : tasklistMemory(listed);
  }
  return undefined;
}

/**
 * The memory column of `tasklist /FO CSV /NH`, as in
 * `"srpls.exe","4242","Console","1","432,104 K"`. Its digits are grouped the
 * way the system's language groups them; a process that is gone prints a
 * sentence instead of a row.
 */
export function tasklistMemory(listed: string): number | undefined {
  const column = /^"[^"]*","\d+","[^"]*","\d+","([^"]*)"/m.exec(listed)?.[1];
  return kibibytes(column?.replace(/\D/g, ''));
}

function kibibytes(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const kib = Number(value);
  return Number.isFinite(kib) && kib > 0 ? kib * 1024 : undefined;
}

function output(command: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 5_000, windowsHide: true }, (error, stdout) => resolve(error ? undefined : stdout));
  });
}
