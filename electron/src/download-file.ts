import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { open, realpath, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

// A download saved to a file the user picked is written beside it under a
// temporary name and takes the picked name only once every byte is on disk.
// Until then a file of that name stays as it was, so a download that fails or
// is cancelled costs nothing.

export interface PendingDownload {
  /** Where the download ends up. */
  target: string;
  /** The file beside it that takes the bytes until then. */
  partial: string;
  handle: FileHandle;
}

/** Start a download to `picked` without touching a file of that name. */
export async function beginDownload(picked: string): Promise<PendingDownload> {
  // A picked link is written through, as saving over it would.
  const target = await realpath(picked).catch(() => picked);
  const existing = await stat(target).catch(() => undefined);
  // A replaced file keeps its permissions: a private file stays private.
  const mode = existing?.isFile() ? existing.mode & 0o777 : undefined;
  const suffix = `.${randomBytes(4).toString('hex')}.part`;
  let partial = `${target}${suffix}`;
  let handle: FileHandle;
  try {
    handle = await open(partial, 'wx', mode ?? 0o666);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENAMETOOLONG') throw error;
    // The picked name already fills what the file system allows.
    partial = path.join(path.dirname(target), `download${suffix}`);
    handle = await open(partial, 'wx', mode ?? 0o666);
  }
  try {
    // open() applied the umask, which the replaced file may not have had.
    if (mode !== undefined) await handle.chmod(mode);
  } catch {
    // File systems without permissions keep their own.
  }
  return { target, partial, handle };
}

export async function writeDownload({ handle }: Pick<PendingDownload, 'handle'>, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
    if (!bytesWritten) throw new Error('The download could not be written.');
    offset += bytesWritten;
  }
}

/** Give a complete download its picked name, replacing a file of that name. */
export async function commitDownload({ target, partial, handle }: PendingDownload): Promise<void> {
  try {
    // On disk before it takes the name, so a crash cannot leave the name on an empty file.
    await handle.sync().catch((error: NodeJS.ErrnoException) => {
      // Some network and virtual file systems cannot flush a file.
      if (!['EINVAL', 'ENOTSUP', 'ENOSYS'].includes(error.code ?? '')) throw error;
    });
    await handle.close();
    await rename(partial, target);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(partial, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Drop what a download received; a file of the picked name stays as it was. */
export async function discardDownload({ partial, handle }: PendingDownload): Promise<void> {
  // close() waits for a write still under way.
  await handle.close().catch(() => undefined);
  await rm(partial, { force: true }).catch(() => undefined);
}

interface PickedDownload {
  target: string;
  owner: number;
  /** Created with the first bytes, so a download the host refuses creates nothing. */
  file?: PendingDownload;
}

const GONE = 'The download is no longer open.';

/**
 * Downloads whose destination was picked in the save dialog, by the id handed
 * to the window that picked it. A window only reaches its own downloads, and
 * never names a path itself.
 */
export class PickedDownloads {
  private readonly downloads = new Map<string, PickedDownload>();
  /** Temporary files that exist, for the sweep when the app quits. */
  private readonly partials = new Set<string>();

  /** Remember the path picked by `owner`. Nothing is created yet. */
  add(target: string, owner: number): string {
    const id = randomUUID();
    this.downloads.set(id, { target, owner });
    return id;
  }

  private owned(id: unknown, owner: number): PickedDownload | undefined {
    const download = typeof id === 'string' ? this.downloads.get(id) : undefined;
    return download?.owner === owner ? download : undefined;
  }

  private async fileOf(id: string, download: PickedDownload): Promise<PendingDownload> {
    if (download.file) return download.file;
    const file = await beginDownload(download.target);
    this.partials.add(file.partial);
    // Cancelled, or its window closed, while the file was being created.
    if (this.downloads.get(id) !== download) {
      await this.discard(file);
      throw new Error(GONE);
    }
    download.file = file;
    return file;
  }

  private async discard(file: PendingDownload): Promise<void> {
    await discardDownload(file);
    this.partials.delete(file.partial);
  }

  async write(id: unknown, owner: number, chunk: Uint8Array): Promise<void> {
    const download = this.owned(id, owner);
    if (!download) throw new Error(GONE);
    await writeDownload(await this.fileOf(id as string, download), chunk);
  }

  /** Every byte has arrived: put the file in place and resolve to its path. */
  async finish(id: unknown, owner: number): Promise<string> {
    const download = this.owned(id, owner);
    if (!download) throw new Error(GONE);
    // An empty remote file arrives without a single write.
    const file = await this.fileOf(id as string, download);
    this.downloads.delete(id as string);
    try {
      await commitDownload(file);
    } finally {
      // Renamed on success, removed on failure.
      this.partials.delete(file.partial);
    }
    return file.target;
  }

  async cancel(id: unknown, owner: number): Promise<void> {
    const download = this.owned(id, owner);
    if (!download) return;
    this.downloads.delete(id as string);
    if (download.file) await this.discard(download.file);
  }

  /** A closed window leaves no half-written file behind. */
  async cancelAll(owner: number): Promise<void> {
    const ids = [...this.downloads].filter(([, download]) => download.owner === owner).map(([id]) => id);
    await Promise.all(ids.map((id) => this.cancel(id, owner)));
  }

  /** When the app quits there is no time left to wait for the files to close. */
  removePartialsSync(): void {
    for (const partial of this.partials) {
      try {
        rmSync(partial, { force: true });
      } catch {
        // Left behind under its temporary name.
      }
    }
    this.partials.clear();
  }
}
