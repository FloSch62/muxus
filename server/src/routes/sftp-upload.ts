import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { SftpEntryType } from '@muxus/shared';
import {
  isSshError,
  SFTP_NO_SUCH_FILE,
  SFTP_OP_UNSUPPORTED,
  type FileClient as SftpClient,
  type SftpStats,
} from '../ssh/engine.js';
import { HttpProblem } from '../util/errors.js';

/** A new file's mode, less the server's umask: what `sftp put` gives a typical file. */
const NEW_FILE_MODE = 0o644;
/** How many bytes just before where an upload continues must match the staged file. */
const RESUME_CHECK_BYTES = 64 * 1024;

/**
 * Write a complete temporary file before replacing the destination. The
 * shared commit path prefers OpenSSH's atomic POSIX rename extension.
 */
export async function atomicTextSave(
  sftp: SftpClient,
  file: string,
  bytes: Buffer,
  mode: number | undefined,
): Promise<void> {
  const temp = `${file}.muxus-${randomBytes(6).toString('hex')}.tmp`;
  return writeAndCommit(sftp, file, temp, true, (written) =>
    writeTempFile(sftp, temp, Readable.from(bytes), mode, true, written),
  );
}

/**
 * Write `body` into a new temporary file. It gets `mode`, the mode of the
 * file it replaces, exactly: the server's umask narrows the mode a file is
 * opened with, so it is set again on the open file. A new file is opened with
 * NEW_FILE_MODE and keeps what the umask leaves of it; so does a mode that is
 * only asked for, not `exact`. `written` is called once the server has taken
 * every byte, before the file is closed.
 */
async function writeTempFile(
  sftp: SftpClient,
  temp: string,
  body: NodeJS.ReadableStream,
  mode: number | undefined,
  exact: boolean,
  written: () => void,
): Promise<void> {
  const bits = mode === undefined ? NEW_FILE_MODE : mode & 0o7777;
  const handle = await sftp.open(temp, 'wx', bits);
  // Not every server lets a client change modes; the file is still written.
  // The bytes need not wait for the answer: it is due before the rename.
  const moded = mode !== undefined && exact ? sftp.fchmod(handle, bits).catch(() => undefined) : undefined;
  const target = sftp.createWriteStream(handle);
  target.once('finish', written);
  await pipeline(body, target);
  await moded;
}

/**
 * Upload into a sibling temporary file. If the browser disconnects or the
 * SFTP stream fails, only that temporary file is removed; an existing
 * destination is never left truncated.
 */
export async function atomicStreamUpload(
  sftp: SftpClient,
  file: string,
  body: NodeJS.ReadableStream,
  overwrite: boolean,
  mode: number | undefined,
  exactMode = true,
): Promise<void> {
  const temp = `${file}.muxus-${randomBytes(6).toString('hex')}.upload`;
  return writeAndCommit(sftp, file, temp, overwrite, (written) =>
    writeTempFile(sftp, temp, body, mode, exactMode, written),
  );
}

async function writeAndCommit(
  sftp: SftpClient,
  file: string,
  temp: string,
  overwrite: boolean,
  write: (written: () => void) => Promise<void>,
): Promise<void> {
  // Whether something took the destination meanwhile. It is asked while the
  // temporary file is being closed, which its answer has nothing to do with.
  let taken: Promise<SftpStats | undefined> | undefined;
  try {
    await write(() => {
      if (overwrite) return;
      taken = lstatIfPresent(sftp, file);
      taken.catch(() => undefined);
    });
    await commitTempFile(sftp, temp, file, overwrite, taken);
  } catch (error) {
    await unlinkIfPresent(sftp, temp);
    throw error;
  }
}

/** The local file an upload sends, as the browser describes it. */
export interface UploadSource {
  size: number;
  lastModified: number;
  /** SHA-256 of samples from the start, middle and end of the file. */
  fingerprint: string;
}

export function sourceKey({ size, lastModified, fingerprint }: UploadSource): string {
  return createHash('sha256').update(`${size}:${lastModified}:${fingerprint}`).digest('hex').slice(0, 12);
}

/** Where {@link resumableUpload} stages the upload of `source` to `file`. */
export function stagedPath(file: string, source: UploadSource): string {
  return `${file}.muxus-${sourceKey(source)}.upload`;
}

/** What an interrupted attempt left in a staged file: open where it ends, with its last bytes. */
interface StagedPart {
  handle: Buffer;
  offset: number;
  tail: Buffer;
}

/**
 * {@link atomicStreamUpload} into a temporary file named after the local file,
 * so that the next upload of it continues one a lost connection cut short. A
 * staged file that does not match the body is never written to: the client
 * sends the file again as a new upload. Anything else under that name is
 * removed, or left alone when it cannot be, and the upload goes under a random
 * name. `leftOver` is what holds that name so far.
 */
export async function resumableUpload(
  sftp: SftpClient,
  file: string,
  body: NodeJS.ReadableStream,
  overwrite: boolean,
  mode: number | undefined,
  source: UploadSource,
  leftOver: Promise<SftpStats | undefined>,
): Promise<void> {
  const staged = stagedPath(file, source);
  const found = await leftOver;
  // Only a regular file is opened: opening a FIFO or a device can block, or act on it.
  const part = found && entryType(found.mode ?? 0) === 'file'
    ? await openStaged(sftp, staged, source.size)
    : undefined;
  const temp = !found || part || (await removed(sftp, staged))
    ? staged
    : `${file}.muxus-${randomBytes(6).toString('hex')}.upload`;
  return writeAndCommit(sftp, file, temp, overwrite, async (written) => {
    if (part) await continueUpload(sftp, temp, body, part, source.size);
    else await writeTempFile(sftp, temp, body, mode, true, written);
  });
}

/**
 * Open the staged file of an interrupted attempt, if it is a regular file no
 * larger than the upload. Its type, size and last bytes are read again through
 * the handle that is written to, whatever the name pointed to by then.
 */
async function openStaged(sftp: SftpClient, staged: string, size: number): Promise<StagedPart | undefined> {
  let handle: Buffer;
  try {
    handle = await sftp.open(staged, 'r+');
  } catch {
    return undefined;
  }
  try {
    const attrs = await sftp.fstat(handle);
    const offset = attrs.size ?? 0;
    if (entryType(attrs.mode ?? 0) === 'file' && offset > 0 && offset <= size) {
      const tail = await readRange(sftp, handle, Math.max(0, offset - RESUME_CHECK_BYTES), offset);
      if (tail) return { handle, offset, tail };
    }
  } catch {
    // Unreadable: it starts over, like anything else that cannot be continued.
  }
  await sftp.closeHandle(handle).catch(() => undefined);
  return undefined;
}

/**
 * Write what the staged file lacks. The body's bytes before that point are
 * dropped, but the last of them must equal the file's; if they differ, the rest
 * is dropped too and the client is told to send the file again as a new upload.
 */
async function continueUpload(
  sftp: SftpClient,
  temp: string,
  body: NodeJS.ReadableStream,
  { handle, offset, tail }: StagedPart,
  size: number,
): Promise<void> {
  const tailStart = offset - tail.length;
  let diverged = false;
  async function* rest(chunks: AsyncIterable<string | Buffer>) {
    let position = 0;
    for await (const chunk of chunks) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const start = position;
      position += bytes.length;
      const from = Math.max(start, tailStart);
      const to = Math.min(position, offset);
      if (from < to && !bytes.subarray(from - start, to - start).equals(tail.subarray(from - tailStart, to - tailStart))) {
        diverged = true;
      }
      if (!diverged && position > offset) yield bytes.subarray(Math.max(0, offset - start));
    }
  }
  // The handle stays this function's: it is read again once the stream is done.
  const target = sftp.createWriteStream(handle, { start: offset, autoClose: false });
  try {
    await pipeline(body, rest, target);
    // A server that wrote anywhere but where it was asked shows in the size.
    const written = await sftp.fstat(handle);
    if (diverged || written.size !== size) {
      throw new HttpProblem(409, 'the upload kept on the server does not match this file', 'SFTP_UPLOAD_MISMATCH');
    }
  } finally {
    await sftp.closeHandle(handle).catch(() => undefined);
  }
}

/** Bytes `start` to `end` of an open file, or undefined when the file ends sooner. */
async function readRange(sftp: SftpClient, handle: Buffer, start: number, end: number): Promise<Buffer | undefined> {
  const bytes = Buffer.alloc(end - start);
  for (let filled = 0; filled < bytes.length;) {
    const read = await sftp.read(handle, start + filled, bytes.length - filled);
    if (!read?.length) return undefined;
    read.copy(bytes, filled);
    filled += read.length;
  }
  return bytes;
}

/** Whether nothing is left at `file`: removed now, or never there. */
async function removed(sftp: SftpClient, file: string): Promise<boolean> {
  try {
    await sftp.unlink(file);
    return true;
  } catch (err) {
    return isNoSuchFile(err);
  }
}

async function commitTempFile(
  sftp: SftpClient,
  temp: string,
  destination: string,
  overwrite: boolean,
  taken?: Promise<SftpStats | undefined>,
): Promise<void> {
  if (!overwrite) {
    if (await (taken ?? lstatIfPresent(sftp, destination))) {
      throw new HttpProblem(409, 'a file already exists at the upload destination', 'SFTP_DESTINATION_EXISTS');
    }
    await sftp.rename(temp, destination);
    return;
  }

  try {
    await sftp.posixRename(temp, destination);
    return;
  } catch (error) {
    if (!isUnsupportedSftpOperation(error)) throw error;
  }

  // Base SFTP v3 rename commonly refuses an existing destination. Try it
  // first for servers that replace, then use a short unlink/rename fallback.
  try {
    await sftp.rename(temp, destination);
  } catch {
    await sftp.unlink(destination);
    await sftp.rename(temp, destination);
  }
}

async function unlinkIfPresent(sftp: SftpClient, file: string): Promise<void> {
  try {
    await sftp.unlink(file);
  } catch {
    /* best-effort cleanup */
  }
}

function isUnsupportedSftpOperation(err: unknown): boolean {
  // The engine refuses locally when the server never announced the extension
  // (servers other than OpenSSH); one that announced it can still say no.
  if (isSshError(err, 'SFTP_UNSUPPORTED')) return true;
  return isSshError(err, 'SFTP_STATUS') && err.detail === SFTP_OP_UNSUPPORTED;
}

export async function lstatIfPresent(sftp: SftpClient, file: string): Promise<SftpStats | undefined> {
  try {
    return await sftp.lstat(file);
  } catch (err) {
    if (isNoSuchFile(err)) return undefined;
    throw err;
  }
}

function isNoSuchFile(err: unknown): boolean {
  return isSshError(err, 'SFTP_STATUS') && err.detail === SFTP_NO_SUCH_FILE;
}

export function entryType(mode: number): SftpEntryType {
  const fmt = mode & 0o170000;
  if (fmt === 0o040000) return 'dir';
  if (fmt === 0o100000) return 'file';
  if (fmt === 0o120000) return 'link';
  return 'other';
}

/** "drwxr-xr-x  2 alice staff 4096 …" → owner/group display hints. */
