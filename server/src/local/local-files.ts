import { promises as fs, type Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import os from 'node:os';
import nodePath from 'node:path';
import type { Readable, Writable } from 'node:stream';
import {
  hasWindowsPathSyntax,
  LOCAL_FILES_CONNECTION,
  localBrowserPath,
  localNativePath,
  WSL_BROWSER_ROOT,
  WSL_SHARE,
} from '@muxus/shared';
import {
  fileStats,
  SFTP_NO_SUCH_FILE,
  SshError,
  type FileClient,
  type SftpDirEntry,
  type SftpOpenFlags,
  type SftpStats,
} from '../ssh/engine.js';
import type { SftpConnection } from '../ssh/system-openssh.js';
import { listWslDistributions } from './wsl.js';

const SFTP_PERMISSION_DENIED = 3;
const SFTP_FAILURE = 4;
const DIRECTORY_MODE = 0o040755;
/** How many entries of a folder are examined at once. */
const STAT_CONCURRENCY = 64;

/**
 * This computer's files behind the surface of an SFTP session, so the file
 * routes list, read and write them with the code that serves a remote host.
 * Paths are the file browser's (see `localBrowserPath`), and failures are the
 * SFTP statuses those routes already tell apart.
 */
export class LocalFileClient implements FileClient {
  private readonly handles = new Map<number, FileHandle>();
  private nextHandle = 1;

  constructor(
    private readonly windows = process.platform === 'win32',
    private readonly home = os.homedir(),
    private readonly distributions = async (): Promise<string[]> =>
      (await listWslDistributions()).map(({ name }) => name),
  ) {}

  async realpath(path: string): Promise<string> {
    if (this.isDriveList(path)) return '/';
    if (this.isDistributionList(path)) return WSL_BROWSER_ROOT;
    const resolved = await coded(fs.realpath(this.native(path, 'browse')));
    return localBrowserPath(resolved, this.windows) ?? fail('No such file', SFTP_NO_SUCH_FILE);
  }

  async stat(path: string): Promise<SftpStats> {
    if (this.isDriveList(path) || this.isDistributionList(path)) return fileStats({ mode: DIRECTORY_MODE });
    return attributes(await coded(fs.stat(this.native(path))));
  }

  async lstat(path: string): Promise<SftpStats> {
    if (this.isDriveList(path) || this.isDistributionList(path)) return fileStats({ mode: DIRECTORY_MODE });
    return attributes(await coded(fs.lstat(this.native(path))));
  }

  async fstat(handle: Buffer): Promise<SftpStats> {
    return attributes(await coded(this.handle(handle).stat()));
  }

  async open(path: string, flags: SftpOpenFlags, mode?: number): Promise<Buffer> {
    const file = await coded(fs.open(this.native(path), flags, mode));
    const id = this.nextHandle++;
    this.handles.set(id, file);
    const handle = Buffer.alloc(4);
    handle.writeUInt32BE(id);
    return handle;
  }

  async closeHandle(handle: Buffer): Promise<void> {
    const id = handle.readUInt32BE();
    const file = this.handles.get(id);
    if (!file) return;
    this.handles.delete(id);
    await coded(file.close());
  }

  async fchmod(handle: Buffer, mode: number): Promise<void> {
    await coded(this.handle(handle).chmod(mode));
  }

  async read(handle: Buffer, offset: number, length: number): Promise<Buffer | undefined> {
    const bytes = Buffer.alloc(length);
    const { bytesRead } = await coded(this.handle(handle).read(bytes, 0, length, offset));
    return bytesRead === 0 ? undefined : bytes.subarray(0, bytesRead);
  }

  async readdir(path: string): Promise<SftpDirEntry[]> {
    if (this.isDriveList(path)) return this.drives();
    if (this.isDistributionList(path)) return (await this.distributions()).map(folderEntry);
    const directory = this.native(path, 'browse');
    const names = await coded(fs.readdir(directory));
    const entries: SftpDirEntry[] = Array.from({ length: names.length });
    let next = 0;
    const examine = async () => {
      while (next < names.length) {
        const index = next++;
        const filename = names[index]!;
        // An entry removed since it was listed still shows, without its details.
        const found = await fs.lstat(nodePath.join(directory, filename)).catch(() => undefined);
        entries[index] = { filename, longname: '', attrs: found ? attributes(found) : fileStats({}) };
      }
    };
    await Promise.all(Array.from({ length: Math.min(STAT_CONCURRENCY, names.length) }, examine));
    return entries;
  }

  async mkdir(path: string, mode?: number): Promise<void> {
    await coded(fs.mkdir(this.native(path), mode));
  }

  async rmdir(path: string): Promise<void> {
    await coded(fs.rmdir(this.native(path)));
  }

  async unlink(path: string): Promise<void> {
    await coded(fs.unlink(this.native(path)));
  }

  /** Like the protocol's rename, it never replaces what is at `to`. */
  async rename(from: string, to: string): Promise<void> {
    const target = this.native(to);
    const taken = await fs.lstat(target).then(
      () => true,
      () => false,
    );
    if (taken) fail('A file or folder of that name already exists', SFTP_FAILURE);
    await coded(fs.rename(this.native(from), target));
  }

  async posixRename(from: string, to: string): Promise<void> {
    await coded(fs.rename(this.native(from), this.native(to)));
  }

  createReadStream(handle: Buffer, options: { start?: number; autoClose?: boolean } = {}): Readable {
    const autoClose = options.autoClose ?? true;
    const stream = this.handle(handle).createReadStream({ start: options.start ?? 0, autoClose });
    if (autoClose) stream.once('close', () => this.handles.delete(handle.readUInt32BE()));
    return stream;
  }

  createWriteStream(handle: Buffer, options: { start?: number; autoClose?: boolean } = {}): Writable {
    const autoClose = options.autoClose ?? true;
    const stream = this.handle(handle).createWriteStream({ start: options.start ?? 0, autoClose });
    if (autoClose) stream.once('close', () => this.handles.delete(handle.readUInt32BE()));
    return stream;
  }

  private handle(handle: Buffer): FileHandle {
    return this.handles.get(handle.readUInt32BE()) ?? fail('The file is no longer open', SFTP_FAILURE);
  }

  /** Windows has no folder above its drives; the browser's `/` lists them. */
  private isDriveList(path: string): boolean {
    return this.windows && path === '/';
  }

  /** Beside the drives, the WSL distributions; Windows itself cannot list them as a folder. */
  private isDistributionList(path: string): boolean {
    return this.windows && path.replace(/\/+$/, '').toLowerCase() === WSL_BROWSER_ROOT;
  }

  private native(path: string, purpose: 'entry' | 'browse' = 'entry'): string {
    if (path.includes('\0')) fail('No such file', SFTP_NO_SUCH_FILE);
    if (!path.startsWith('/')) {
      // The address bar accepts native Windows paths. Entries copied into "."
      // before the home folder resolves still use browser separators.
      if (this.windows && purpose === 'entry' && hasWindowsPathSyntax(path)) {
        fail('No such file', SFTP_NO_SUCH_FILE);
      }
      return nodePath.resolve(this.home, path);
    }
    return localNativePath(path, this.windows) ?? fail('No such file', SFTP_NO_SUCH_FILE);
  }

  private async drives(): Promise<SftpDirEntry[]> {
    const letters = Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index));
    const distributions = this.distributions().catch(() => []);
    const present = await Promise.all(
      letters.map((letter) =>
        fs.stat(`${letter}:\\`).then(
          () => true,
          () => false,
        ),
      ),
    );
    return [
      ...letters.filter((_, index) => present[index]).map((letter) => `${letter}:`),
      ...((await distributions).length > 0 ? [WSL_SHARE] : []),
    ].map(folderEntry);
  }
}

function folderEntry(filename: string): SftpDirEntry {
  return { filename, longname: '', attrs: fileStats({ mode: DIRECTORY_MODE }) };
}

/** This computer's files as the connection the file routes expect. It never closes. */
export function localFilesConnection(client: FileClient = new LocalFileClient()): SftpConnection {
  return {
    id: LOCAL_FILES_CONNECTION,
    muxKey: LOCAL_FILES_CONNECTION,
    sftp: async () => client,
    onClose: () => () => undefined,
  };
}

function attributes(found: Stats): SftpStats {
  return fileStats({
    size: found.size,
    uid: found.uid,
    gid: found.gid,
    mode: found.mode,
    // Whole seconds, as SFTP reports them.
    atime: Math.floor(found.atimeMs / 1000),
    mtime: Math.floor(found.mtimeMs / 1000),
  });
}

function fail(message: string, status: number): never {
  throw new SshError(message, 'SFTP_STATUS', status);
}

/** A file system failure as the SFTP status a server would answer with. */
function fileError(error: unknown): Error {
  if (error instanceof SshError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') return new SshError('No such file', 'SFTP_STATUS', SFTP_NO_SUCH_FILE);
  if (code === 'EACCES' || code === 'EPERM') {
    return new SshError('Permission denied', 'SFTP_STATUS', SFTP_PERMISSION_DENIED);
  }
  const messages: Record<string, string> = {
    EEXIST: 'A file or folder of that name already exists',
    ENOTDIR: 'Not a folder',
    EISDIR: 'That is a folder',
    ENOTEMPTY: 'The folder is not empty',
    ENOSPC: 'No space left on the disk',
    EROFS: 'The file system is read-only',
    EXDEV: 'Cannot move between two disks',
  };
  const message = (code && messages[code]) || (error instanceof Error ? error.message : String(error));
  return new SshError(message, 'SFTP_STATUS', SFTP_FAILURE);
}

async function coded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    throw fileError(error);
  }
}
