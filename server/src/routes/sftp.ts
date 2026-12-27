import path from 'node:path/posix';
import { createHash, randomBytes } from 'node:crypto';
import { PassThrough, Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  LOCAL_FILES_CONNECTION,
  type SftpCopyEvent,
  type SftpCopyRequest,
  type SftpEntry,
  type SftpFileResponse,
  type SftpFileSaveRequest,
  type SftpFileSaveResponse,
  type SftpListResponse,
  type SftpUploadResponse,
} from '@muxus/shared';
import type { AppContext } from '../app.js';
import { localFilesConnection } from '../local/local-files.js';
import type { FileClient as SftpClient, SftpDirEntry } from '../ssh/engine.js';
import type { SftpConnection } from '../ssh/system-openssh.js';
import { HttpProblem, sendError } from '../util/errors.js';
import { deleteTree } from './sftp-delete.js';
import {
  atomicTextSave,
  atomicStreamUpload,
  type UploadSource,
  sourceKey,
  stagedPath,
  resumableUpload,
  lstatIfPresent,
  entryType,
} from './sftp-upload.js';

/** Monaco is a text editor, not a way to accidentally buffer huge remote artifacts. */
const MAX_EDITOR_BYTES = 8 * 1024 * 1024;
const CLIPBOARD_IMAGE_MODE = 0o600;
const CLIPBOARD_IMAGE_TEMP_DIR = '/tmp';
/** How many links of a listing are followed at once to see what they lead to. */
const LINK_TARGET_CONCURRENCY = 16;
/** How often a copy between two connections says how far it is. */
const COPY_PROGRESS_INTERVAL_MS = 100;

interface ConnParams {
  connId: string;
}

/**
 * SFTP file operations on a live SSH connection. The connId comes from the
 * terminal's `ready` message, so the file panel shares the session's single
 * SSH connection (MobaXterm-style) instead of dialing a second one.
 *
 * The connection `local` is this computer's own files, served by the same
 * routes: a local session's browser, and the local side of a transfer.
 */
export function registerSftpRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  localFiles: SftpConnection = localFilesConnection(),
): void {
  // A listing can stay on screen long before a file is dragged out of it, and
  // a drag whose download fails leaves the file manager with an empty file.
  // So a ticket lasts as long as its connection: each remote file keeps one
  // ticket across listings, and all of them go when the connection closes.
  const downloadTickets = new Map<string, { connId: string; path: string }>();
  const ticketsByConnection = new Map<string, Map<string, string>>();
  const issueDownloadTicket = (connection: SftpConnection, file: string): string => {
    const connId = connection.id;
    let tickets = ticketsByConnection.get(connId);
    if (!tickets) {
      const issued = new Map<string, string>();
      tickets = issued;
      ticketsByConnection.set(connId, issued);
      connection.onClose(() => {
        for (const ticket of issued.values()) downloadTickets.delete(ticket);
        ticketsByConnection.delete(connId);
      });
    }
    const existing = tickets.get(file);
    if (existing) return existing;
    const ticket = randomBytes(18).toString('base64url');
    tickets.set(file, ticket);
    downloadTickets.set(ticket, { connId, path: file });
    return ticket;
  };

  const acquireConnection = async (connId: string) => {
    if (connId === LOCAL_FILES_CONNECTION) {
      return { sftp: await localFiles.sftp(), connection: localFiles, release: () => undefined };
    }
    const lease = ctx.systemOpenSsh.acquire(connId) ?? ctx.connections.acquire(connId, 'sftp');
    if (!lease) throw new HttpProblem(404, 'connection not found');
    try {
      return {
        sftp: await lease.connection.sftp(),
        connection: lease.connection as SftpConnection,
        release: () => lease.release(),
      };
    } catch (err) {
      lease.release();
      throw err;
    }
  };

  const acquireSftp = (req: FastifyRequest) => acquireConnection((req.params as ConnParams).connId);

  const withSftp = async <T>(
    req: FastifyRequest,
    operation: (sftp: SftpClient, connection: SftpConnection) => Promise<T> | T,
  ): Promise<T> => {
    const lease = await acquireSftp(req);
    try {
      return await operation(lease.sftp, lease.connection);
    } finally {
      lease.release();
    }
  };

  // Kept for API compatibility; the client now resolves "." through /list so
  // its initial directory load only needs one round trip.
  app.get('/api/sftp/:connId/home', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp) => {
        const home = await sftp.realpath('.');
        return { path: home };
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/sftp/:connId/list', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp, connection) => {
        const dir = requirePath(req);
        const [resolved, listing] = await listResolved(sftp, dir);
        // A file of this computer is not dragged out of the window to download it.
        const tickets = connection.id !== LOCAL_FILES_CONNECTION;
        const entries: SftpEntry[] = [];
        for (const { filename, attrs, longname } of listing) {
          if (filename === '.' || filename === '..') continue;
          const type = entryType(attrs.mode ?? 0);
          entries.push({
            name: filename,
            type,
            size: attrs.size,
            mtimeMs: attrs.mtime ? attrs.mtime * 1000 : undefined,
            mode: (attrs.mode ?? 0) & 0o7777,
            ...ownerFromLongname(longname),
            ...(tickets && type === 'file'
              ? { downloadTicket: issueDownloadTicket(connection, path.join(resolved, filename)) }
              : {}),
          });
        }
        await resolveLinkTargets(sftp, resolved, entries);
        const response: SftpListResponse = { path: resolved, entries };
        return response;
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.get('/api/sftp/:connId/download', async (req, reply) => {
    let releaseLease: (() => void) | undefined;
    try {
      const lease = await acquireSftp(req);
      releaseLease = once(lease.release);
      const file = requirePath(req);
      // Opened before anything is sent, so a file the user may not read is
      // answered with that error instead of a dropped connection.
      const [stated, opened] = await statAndOpen(lease.sftp, file, 'stat');
      if (stated.status === 'rejected' || opened.status === 'rejected') {
        if (opened.status === 'fulfilled') {
          // The session is kept until the file is closed again.
          closeUnread(lease.sftp, opened.value, releaseLease);
          releaseLease = undefined;
        }
        throw stated.status === 'rejected' ? stated.reason : (opened as PromiseRejectedResult).reason;
      }
      const stat = stated.value;
      const handle = opened.value;
      const etag = downloadEtag(lease.connection, file, stat);
      const start = etag && stat.size !== undefined ? rangeStart(req, etag, stat.size) : 0;
      const stream = lease.sftp.createReadStream(handle, { start });
      // Streaming outlives the route handler. Keep the SFTP lease until the
      // remote stream or HTTP response closes so a closed terminal tab cannot
      // tear the shared transport out from under an active download.
      stream.once('close', releaseLease);
      reply.raw.once('close', releaseLease);
      // A read error after headers are out can only abort the transfer; the
      // client sees a truncated download rather than a JSON error.
      stream.once('error', () => reply.raw.destroy());
      // Last-Modified alone lets the browser cache serve a stale copy of a
      // file rewritten under the same path.
      void reply
        .header('content-type', 'application/octet-stream')
        .header('content-disposition', `attachment; filename="${encodeURIComponent(path.basename(file))}"`)
        .header('cache-control', 'no-store');
      if (stat.size !== undefined) {
        void reply.header('content-length', stat.size - start);
        if (start > 0) void reply.code(206).header('content-range', `bytes ${start}-${stat.size - 1}/${stat.size}`);
      }
      if (etag) void reply.header('accept-ranges', 'bytes').header('etag', etag);
      // Lets a client that opens the file locally upload it back with a
      // check that nobody changed the remote file in between.
      if (stat.mtime) void reply.header('last-modified', new Date(stat.mtime * 1000).toUTCString());
      return reply.send(stream);
    } catch (err) {
      releaseLease?.();
      return sendError(reply, err);
    }
  });

  app.get('/api/sftp/:connId/drag-download', async (req, reply) => {
    let releaseLease: (() => void) | undefined;
    try {
      const { connId } = req.params as ConnParams;
      const ticketValue = (req.query as { ticket?: unknown }).ticket;
      const ticket = typeof ticketValue === 'string' ? downloadTickets.get(ticketValue) : undefined;
      if (!ticket || ticket.connId !== connId) {
        throw new HttpProblem(401, 'download ticket is missing or expired');
      }
      const lease = await acquireSftp(req);
      releaseLease = once(lease.release);
      const stat = await lease.sftp.stat(ticket.path);
      const stream = lease.sftp.createReadStream(await lease.sftp.open(ticket.path, 'r'));
      stream.once('close', releaseLease);
      reply.raw.once('close', releaseLease);
      stream.once('error', () => reply.raw.destroy());
      void reply
        .header('content-type', 'application/octet-stream')
        .header('content-disposition', `attachment; filename="${encodeURIComponent(path.basename(ticket.path))}"`)
        .header('cache-control', 'no-store');
      if (stat.size !== undefined) void reply.header('content-length', stat.size);
      return reply.send(stream);
    } catch (err) {
      releaseLease?.();
      return sendError(reply, err);
    }
  });

  app.get('/api/sftp/:connId/file', async (req, reply) => {
    let lease: Awaited<ReturnType<typeof acquireSftp>> | undefined;
    let handle: Buffer | undefined;
    try {
      lease = await acquireSftp(req);
      const { sftp } = lease;
      const file = requirePath(req);
      const [stated, opened] = await statAndOpen(sftp, file, 'lstat');
      if (opened.status === 'fulfilled') handle = opened.value;
      // What the file is decides first, as it did when it was asked about before it was opened.
      if (stated.status === 'rejected') throw stated.reason;
      const attrs = stated.value;
      if (attrs.isDirectory()) throw new HttpProblem(400, 'cannot edit a directory');
      if (attrs.isSymbolicLink()) {
        throw new HttpProblem(409, 'open the symbolic link target explicitly', 'SFTP_EDITOR_SYMLINK');
      }
      if ((attrs.size ?? 0) > MAX_EDITOR_BYTES) {
        throw new HttpProblem(
          413,
          `files larger than ${formatBytes(MAX_EDITOR_BYTES)} cannot be opened in the editor`,
          'EDITOR_FILE_TOO_LARGE',
        );
      }
      if (opened.status === 'rejected') throw opened.reason;
      const bytes = await readBounded(sftp, opened.value, MAX_EDITOR_BYTES);
      if (bytes.includes(0)) {
        throw new HttpProblem(
          415,
          'this appears to be a binary file and cannot be opened as text',
          'EDITOR_BINARY_FILE',
        );
      }
      let content: string;
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new HttpProblem(415, 'the remote editor currently supports UTF-8 text files', 'EDITOR_NOT_UTF8');
      }
      const response: SftpFileResponse = {
        path: file,
        content,
        size: bytes.length,
        mtimeMs: attrs.mtime ? attrs.mtime * 1000 : undefined,
        mode: attrs.mode === undefined ? undefined : attrs.mode & 0o7777,
      };
      return response;
    } catch (err) {
      return sendError(reply, err);
    } finally {
      // The editor has its answer: closing the file is a round trip it does
      // not wait for, and the session is kept until that is done.
      if (lease && handle) closeUnread(lease.sftp, handle, lease.release);
      else lease?.release();
    }
  });

  app.put(
    '/api/sftp/:connId/file',
    { bodyLimit: MAX_EDITOR_BYTES + 64 * 1024 },
    async (req, reply) => {
      try {
        return await withSftp(req, async (sftp) => {
          const file = requirePath(req);
          const body = (req.body ?? {}) as Partial<SftpFileSaveRequest>;
          if (typeof body.content !== 'string') throw new HttpProblem(400, 'content must be a string');
          const bytes = Buffer.from(body.content, 'utf8');
          if (bytes.length > MAX_EDITOR_BYTES) {
            throw new HttpProblem(413, `files larger than ${formatBytes(MAX_EDITOR_BYTES)} cannot be saved from the editor`);
          }

          const attrs = await sftp.lstat(file);
          if (attrs.isDirectory()) throw new HttpProblem(400, 'cannot overwrite a directory');
          if (attrs.isSymbolicLink()) {
            throw new HttpProblem(409, 'refusing to overwrite a symbolic link', 'SFTP_DESTINATION_IS_SYMLINK');
          }
          const currentMtimeMs = attrs.mtime ? attrs.mtime * 1000 : undefined;
          if (
            !body.force &&
            body.expectedMtimeMs !== undefined &&
            currentMtimeMs !== body.expectedMtimeMs
          ) {
            throw new HttpProblem(409, 'the remote file changed since it was opened', 'SFTP_FILE_CHANGED');
          }

          await atomicTextSave(sftp, file, bytes, attrs.mode);
          const saved = await sftp.stat(file);
          const response: SftpFileSaveResponse = {
            ok: true,
            size: saved.size ?? bytes.length,
            mtimeMs: saved.mtime ? saved.mtime * 1000 : undefined,
          };
          return response;
        });
      } catch (err) {
        return sendError(reply, err);
      }
    },
  );

  // Staged uploads in progress, by connection: the same file sent twice at once
  // goes under a random name the second time instead of into the same file.
  const stagedUploads = new Set<string>();

  app.post('/api/sftp/:connId/upload', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp, connection) => {
        const file = requirePath(req);
        const overwrite = requireOverwrite(req);
        const expectedMtimeMs = optionalMtime(req);
        const source = optionalSource(req);
        const body = req.body;
        if (!body || typeof (body as NodeJS.ReadableStream).pipe !== 'function') {
          throw new HttpProblem(400, 'expected an application/octet-stream body');
        }

        // What an earlier attempt left does not depend on what is at the destination.
        const leftOver = source && lstatIfPresent(sftp, stagedPath(file, source));
        leftOver?.catch(() => undefined);
        const existing = await lstatIfPresent(sftp, file);
        if (
          expectedMtimeMs !== undefined &&
          (existing?.mtime === undefined ? undefined : existing.mtime * 1000) !== expectedMtimeMs
        ) {
          throw new HttpProblem(409, 'the remote file changed since it was downloaded', 'SFTP_FILE_CHANGED');
        }
        if (existing?.isDirectory()) {
          throw new HttpProblem(409, 'a directory already exists at the upload destination', 'SFTP_DESTINATION_IS_DIRECTORY');
        }
        if (existing?.isSymbolicLink()) {
          throw new HttpProblem(409, 'refusing to overwrite a symbolic link', 'SFTP_DESTINATION_IS_SYMLINK');
        }
        if (existing && !overwrite) {
          throw new HttpProblem(409, 'a file already exists at the upload destination', 'SFTP_DESTINATION_EXISTS');
        }

        const staging = source && leftOver && { source, leftOver, key: `${connection.id}\0${file}\0${sourceKey(source)}` };
        const resumable = staging && !stagedUploads.has(staging.key) ? staging : undefined;
        if (resumable) stagedUploads.add(resumable.key);
        try {
          if (resumable) {
            await resumableUpload(
              sftp,
              file,
              body as NodeJS.ReadableStream,
              overwrite,
              existing?.mode,
              resumable.source,
              resumable.leftOver,
            );
          } else {
            await atomicStreamUpload(
              sftp,
              file,
              body as NodeJS.ReadableStream,
              overwrite,
              existing?.mode,
            );
          }
        } catch (err) {
          // A different client may have created the destination while the
          // request was streaming into its temporary file. Return the same
          // actionable conflict response instead of a generic rename error.
          if (!overwrite && (await lstatIfPresent(sftp, file))) {
            throw new HttpProblem(409, 'a file already exists at the upload destination', 'SFTP_DESTINATION_EXISTS');
          }
          throw err;
        } finally {
          if (resumable) stagedUploads.delete(resumable.key);
        }
        // Only who replaces a file goes on comparing its time; a new file is not worth the question.
        const mtimeMs = overwrite
          ? await sftp.stat(file).then(
              (saved) => (saved.mtime ? saved.mtime * 1000 : undefined),
              () => undefined,
            )
          : undefined;
        const response: SftpUploadResponse = { ok: true, ...(mtimeMs === undefined ? {} : { mtimeMs }) };
        return response;
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/sftp/:connId/clipboard-image', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp) => {
        const body = req.body;
        if (!body || typeof (body as NodeJS.ReadableStream).pipe !== 'function') {
          throw new HttpProblem(400, 'expected an application/octet-stream body');
        }
        const file = path.join(
          CLIPBOARD_IMAGE_TEMP_DIR,
          `muxus-paste-${Date.now()}-${randomBytes(16).toString('hex')}.png`,
        );
        await atomicStreamUpload(
          sftp,
          file,
          body as NodeJS.ReadableStream,
          false,
          CLIPBOARD_IMAGE_MODE,
        );
        return { path: file };
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/sftp/:connId/mkdir', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp) => {
        const target = requirePath(req);
        const recursive = (req.body as { recursive?: unknown } | undefined)?.recursive === true;
        if (recursive) await mkdirRecursive(sftp, target);
        else await sftp.mkdir(target);
        return { ok: true };
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/sftp/:connId/rename', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp) => {
        const { from, to } = (req.body ?? {}) as { from?: string; to?: string };
        if (!from || !to) throw new HttpProblem(400, 'from and to are required');
        await sftp.rename(from, to);
        return { ok: true };
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/sftp/:connId/delete', async (req, reply) => {
    try {
      return await withSftp(req, async (sftp) => {
        const target = requirePath(req);
        const stat = await sftp.lstat(target);
        if (stat.isDirectory()) {
          await deleteTree(sftp, target);
        } else {
          await sftp.unlink(target);
        }
        return { ok: true };
      });
    } catch (err) {
      return sendError(reply, err);
    }
  });

  /**
   * Bring one file to this connection from another, or from another folder
   * of this one: from this computer to a host, back, or from host to host. The
   * bytes go from one to the other here, not through the window. What can be
   * refused up front is, as any other route refuses; after that the answer is
   * a stream of {@link SftpCopyEvent} lines. Closing the request stops the
   * copy and removes its temporary file.
   */
  app.post('/api/sftp/:connId/copy', async (req, reply) => {
    const releases: Array<() => void> = [];
    const releaseAll = once(() => {
      for (const release of releases) release();
    });
    try {
      const body = (req.body ?? {}) as Partial<SftpCopyRequest>;
      const from = body.from;
      const file = body.path;
      if (
        typeof from?.connId !== 'string' ||
        typeof from.path !== 'string' ||
        !from.path ||
        typeof file !== 'string' ||
        !file
      ) {
        throw new HttpProblem(400, 'from and path are required');
      }
      const overwrite = body.overwrite === true;
      const target = await acquireSftp(req);
      releases.push(target.release);
      const source = await acquireConnection(from.connId);
      releases.push(source.release);

      // Neither side's answer depends on the other's; the source's is the one that counts first.
      const destination = lstatIfPresent(target.sftp, file);
      destination.catch(() => undefined);
      const found = await source.sftp.stat(from.path);
      if (!found.isFile()) throw new HttpProblem(400, 'only files can be copied', 'SFTP_NOT_A_FILE');
      const existing = await destination;
      if (existing?.isDirectory()) {
        throw new HttpProblem(409, 'a directory already exists at the destination', 'SFTP_DESTINATION_IS_DIRECTORY');
      }
      if (existing?.isSymbolicLink()) {
        throw new HttpProblem(409, 'refusing to overwrite a symbolic link', 'SFTP_DESTINATION_IS_SYMLINK');
      }
      if (existing && !overwrite) {
        throw new HttpProblem(409, 'a file already exists at the destination', 'SFTP_DESTINATION_EXISTS');
      }
      if (
        existing &&
        source.connection.id === target.connection.id &&
        (await source.sftp.realpath(from.path)) === (await target.sftp.realpath(file))
      ) {
        throw new HttpProblem(409, 'a file cannot be copied onto itself', 'SFTP_SAME_FILE');
      }

      const stream = source.sftp.createReadStream(await source.sftp.open(from.path, 'r'));
      // Until the upload has opened its file and reads the stream, nothing else hears it fail.
      stream.once('error', () => undefined);
      const events = new PassThrough();
      const say = (event: SftpCopyEvent) => events.write(`${JSON.stringify(event)}\n`);
      let loaded = 0;
      let saidAt = 0;
      async function* counted() {
        for await (const chunk of stream) {
          loaded += (chunk as Buffer).length;
          const now = Date.now();
          if (now - saidAt >= COPY_PROGRESS_INTERVAL_MS) {
            saidAt = now;
            say({ loaded, ...(found.size === undefined ? {} : { total: found.size }) });
          }
          yield chunk as Buffer;
        }
      }
      let finished = false;
      const cancel = () => {
        if (!finished) stream.destroy(new Error('the copy was cancelled'));
      };
      // The request may have been closed while both sides were asked about the file.
      if (reply.raw.destroyed) cancel();
      else reply.raw.once('close', cancel);
      // An existing file keeps its permissions. A new one asks for the
      // source's, which the receiving side's umask may narrow, as `sftp put` does.
      const sourceBits = found.mode === undefined ? undefined : found.mode & 0o777;
      const portableBits =
        source.connection.id === LOCAL_FILES_CONNECTION && process.platform === 'win32' ? undefined : sourceBits;
      void (async () => {
        try {
          await atomicStreamUpload(
            target.sftp,
            file,
            Readable.from(counted()),
            overwrite,
            existing?.mode ?? portableBits,
            existing !== undefined,
          );
          say({ loaded, total: loaded });
          say({ done: true });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          say({ error: { message, ...(err instanceof HttpProblem && err.code ? { code: err.code } : {}) } });
        } finally {
          finished = true;
          stream.destroy();
          events.end();
          releaseAll();
        }
      })();
      return reply
        .type('application/x-ndjson')
        .header('cache-control', 'no-store')
        .send(events);
    } catch (err) {
      releaseAll();
      return sendError(reply, err);
    }
  });
}

/** Say what each symbolic link of a listing leads to, so a link to a folder opens like one. */
async function resolveLinkTargets(sftp: SftpClient, directory: string, entries: SftpEntry[]): Promise<void> {
  const links = entries.filter((entry) => entry.type === 'link');
  let next = 0;
  const follow = async () => {
    while (next < links.length) {
      const entry = links[next++]!;
      try {
        entry.target = entryType((await sftp.stat(path.join(directory, entry.name))).mode ?? 0);
      } catch {
        // It leads nowhere, or somewhere this user may not look.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LINK_TARGET_CONCURRENCY, links.length) }, follow));
}

/**
 * Ask what a file is and open it at once. On a slow link every answer waited
 * for is a round trip, and neither question needs the other's answer. Both
 * outcomes are returned: the caller decides which failure counts, and closes
 * a file it then does not read.
 */
function statAndOpen(sftp: SftpClient, file: string, question: 'stat' | 'lstat') {
  return Promise.allSettled([sftp[question](file), sftp.open(file, 'r')] as const);
}

/** Close an open file without anybody waiting for it; `then` runs once that is settled. */
function closeUnread(sftp: SftpClient, handle: Buffer, then?: () => void): void {
  void sftp
    .closeHandle(handle)
    .catch(() => undefined)
    .finally(() => then?.());
}

/** Read an open file whole, up to `maxBytes`. The caller closes it. */
async function readBounded(sftp: SftpClient, handle: Buffer, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  const stream = sftp.createReadStream(handle, { autoClose: false });
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += bytes.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new HttpProblem(
        413,
        `files larger than ${formatBytes(maxBytes)} cannot be opened in the editor`,
        'EDITOR_FILE_TOO_LARGE',
      );
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, total);
}

/** The real path of a folder, and what is in it. */
async function listResolved(sftp: SftpClient, dir: string): Promise<[string, SftpDirEntry[]]> {
  // Both are asked at once: a server reads the folder under either name.
  const listing = sftp.readdir(dir);
  listing.catch(() => undefined);
  const resolved = await sftp.realpath(dir);
  // One that wants the real path gets it, and the error is the one it answers to that.
  return [resolved, await listing.catch((error: unknown) => {
    if (resolved === dir) throw error;
    return sftp.readdir(resolved);
  })];
}

async function mkdirRecursive(sftp: SftpClient, target: string): Promise<void> {
  const normalized = path.normalize(target);
  const folders: string[] = [];
  let current = normalized.startsWith('/') ? '/' : '.';
  for (const part of normalized.split('/').filter(Boolean)) {
    current = path.join(current, part);
    folders.push(current);
  }
  // Most of the path is there already, which one round trip tells for all of it.
  const found = await Promise.all(folders.map((folder) => sftp.lstat(folder).catch(() => undefined)));
  const missing = found.findIndex((existing) => !existing?.isDirectory() || existing.isSymbolicLink());
  for (const current of missing === -1 ? [] : folders.slice(missing)) {
    try {
      await sftp.mkdir(current);
    } catch (err) {
      const existing = await lstatIfPresent(sftp, current);
      if (!existing?.isDirectory() || existing.isSymbolicLink()) throw err;
    }
  }
}

/**
 * A download's validator: the host, path, size and modification time. A
 * download continues from a byte only while all of them still match.
 */
function downloadEtag(
  connection: SftpConnection,
  file: string,
  stat: { size?: number; mtime?: number },
): string | undefined {
  if (stat.size === undefined || stat.mtime === undefined) return undefined;
  const digest = createHash('sha256')
    .update(JSON.stringify([connection.muxKey, file, stat.size, stat.mtime]))
    .digest('base64url');
  return `"${digest.slice(0, 27)}"`;
}

/** Where a download starts: `Range: bytes=N-` counts only under an `If-Range` with the current validator. */
function rangeStart(req: FastifyRequest, etag: string, size: number): number {
  if (req.headers['if-range'] !== etag) return 0;
  const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0);
  return start < size ? start : 0;
}

function formatBytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

function requirePath(req: FastifyRequest): string {
  const fromQuery = (req.query as { path?: string }).path;
  const fromBody = ((req.body ?? {}) as { path?: string }).path;
  const p = fromQuery ?? fromBody;
  if (!p) throw new HttpProblem(400, 'path is required');
  return p;
}

/** `expectedMtimeMs`: upload only if the remote file still has this modification time. */
function optionalMtime(req: FastifyRequest): number | undefined {
  const value = (req.query as { expectedMtimeMs?: unknown }).expectedMtimeMs;
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new HttpProblem(400, 'expectedMtimeMs must be a timestamp');
  return parsed;
}

/** `size`, `lastModified` and `fingerprint` of the local file: an interrupted upload of the same file continues. */
function optionalSource(req: FastifyRequest): UploadSource | undefined {
  const { size, lastModified, fingerprint } = req.query as Record<string, unknown>;
  if (size === undefined && lastModified === undefined && fingerprint === undefined) return undefined;
  const source = { size: Number(size), lastModified: Number(lastModified), fingerprint: String(fingerprint) };
  if (
    !Number.isSafeInteger(source.size) ||
    source.size < 0 ||
    !Number.isSafeInteger(source.lastModified) ||
    !/^[0-9a-f]{64}$/.test(source.fingerprint)
  ) {
    throw new HttpProblem(400, 'size, lastModified and fingerprint must describe the local file');
  }
  return source;
}

function requireOverwrite(req: FastifyRequest): boolean {
  const value = (req.query as { overwrite?: unknown }).overwrite;
  if (value === undefined || value === 'false' || value === false) return false;
  if (value === 'true' || value === true) return true;
  throw new HttpProblem(400, 'overwrite must be true or false');
}

function ownerFromLongname(longname: string): { owner?: string; group?: string } {
  const fields = longname.trim().split(/\s+/);
  return fields.length >= 4 ? { owner: fields[2], group: fields[3] } : {};
}

function once(operation: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    operation();
  };
}
