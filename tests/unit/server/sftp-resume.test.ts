import { RouteHandler, captureUploadHandler, noSuchFile, denied, invoke, regularFile } from './sftp-routes.js';
import { createHash, randomBytes } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { SshError } from '../../../server/src/ssh/engine.js';

/**
 * An SFTP server in memory with what staged uploads use: files and symbolic
 * links by path, files opened by handle. `truncateOnOpen` empties a file opened
 * for writing, as hack/demo-env.mjs does; `stuck` entries belong to someone
 * else, who neither lets them be opened nor removed. `modes` holds the mode
 * each file was created with, or was given since.
 */
function memorySftp(
  options: { truncateOnOpen?: boolean; stuck?: string[]; failWrites?: boolean; fifos?: string[] } = {},
) {
  const files = new Map<string, Buffer>();
  const links = new Map<string, string>();
  const fifos = new Set(options.fifos);
  const modes = new Map<string, number>();
  // By handle: the name it was opened under, and the file that name led to.
  const handles = new Map<string, { path: string; target: string }>();
  const writes: Array<{ path: string; start: number; bytes: number }> = [];
  const opens: Array<{ path: string; flags: string; handle: string }> = [];
  const closes: string[] = [];
  const attrs = (bytes: Buffer) => ({ ...regularFile, size: bytes.length, mode: 0o100644 });
  const opened = (handle: Buffer) => handles.get(handle.toString())!;
  const sftp = {
    async lstat(file: string) {
      const bytes = files.get(file);
      if (links.has(file)) return { isDirectory: () => false, isSymbolicLink: () => true, mode: 0o120777 };
      if (fifos.has(file)) return { isDirectory: () => false, isSymbolicLink: () => false, mode: 0o010644 };
      if (bytes) return attrs(bytes);
      throw noSuchFile();
    },
    async stat(file: string) {
      const bytes = files.get(links.get(file) ?? file);
      if (!bytes) throw noSuchFile();
      return attrs(bytes);
    },
    async open(file: string, flags: string, mode?: number) {
      if (options.stuck?.includes(file)) throw denied();
      if (fifos.has(file)) throw new Error('a FIFO was opened');
      // A new file is only made under a name that nothing holds.
      if (flags === 'wx' && (files.has(file) || links.has(file))) throw new SshError('Failure', 'SFTP_STATUS', 4);
      const target = links.get(file) ?? file;
      if (flags === 'wx') {
        files.set(target, Buffer.alloc(0));
        modes.set(target, mode ?? 0o666);
      }
      if (!files.has(target)) throw noSuchFile();
      if (options.truncateOnOpen) files.set(target, Buffer.alloc(0));
      const handle = Buffer.from(`handle-${opens.length}`);
      handles.set(handle.toString(), { path: file, target });
      opens.push({ path: file, flags, handle: handle.toString() });
      return handle;
    },
    async fstat(handle: Buffer) {
      return attrs(files.get(opened(handle).target)!);
    },
    async fchmod(handle: Buffer, mode: number) {
      modes.set(opened(handle).target, mode);
    },
    async read(handle: Buffer, offset: number, length: number) {
      const bytes = files.get(opened(handle).target)!.subarray(offset, offset + length);
      // The end of a file is reported as nothing, not as an empty read.
      return bytes.length ? Buffer.from(bytes) : undefined;
    },
    async closeHandle(handle: Buffer) {
      closes.push(handle.toString());
      handles.delete(handle.toString());
    },
    async unlink(file: string) {
      if (options.stuck?.includes(file)) throw denied();
      if (!links.delete(file) && !fifos.delete(file) && !files.delete(file)) throw noSuchFile();
    },
    async rename(from: string, to: string) {
      const bytes = files.get(from);
      if (!bytes) throw noSuchFile();
      files.delete(from);
      files.set(to, bytes);
      if (modes.has(from)) modes.set(to, modes.get(from)!);
    },
    // Replaces what holds the new name, as this server's plain rename does too.
    posixRename(from: string, to: string) {
      return sftp.rename(from, to);
    },
    createWriteStream(handle: Buffer, streamOptions: { start?: number; autoClose?: boolean } = {}) {
      const { path: file, target } = opened(handle);
      let position = streamOptions.start ?? 0;
      const write = { path: file, start: position, bytes: 0 };
      writes.push(write);
      return new Writable({
        write(chunk: Buffer, _encoding, callback) {
          if (options.failWrites) return callback(new SshError('Failure', 'SFTP_STATUS', 4));
          const current = files.get(target)!;
          const grown = Buffer.alloc(Math.max(current.length, position + chunk.length));
          current.copy(grown);
          chunk.copy(grown, position);
          files.set(target, grown);
          position += chunk.length;
          write.bytes += chunk.length;
          callback();
        },
        // As in the engine: the stream closes its handle when it ends, unless told to leave it.
        destroy(error, callback) {
          if (streamOptions.autoClose === false) return callback(error);
          void sftp.closeHandle(handle).then(() => callback(error));
        },
      });
    },
  };
  return { sftp, files, links, modes, writes, opens, closes };
}

// Send the same 64 KiB chunks a browser request would deliver.
function upload(handler: RouteHandler, query: Record<string, unknown>, body: Buffer | Readable) {
  if (!Buffer.isBuffer(body)) return invoke(handler, query, body);
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < body.length; offset += 64 * 1024) chunks.push(body.subarray(offset, offset + 64 * 1024));
  return invoke(handler, query, Readable.from(chunks));
}

describe('SFTP upload resume', () => {
  const MiB = 1024 * 1024;
  const lastModified = '1760000000000';
  const fingerprint = 'ab'.repeat(32);
  const source = randomBytes(MiB + 300);
  const query = { path: '/remote/image.bin', size: String(source.length), lastModified, fingerprint };
  const staged = `/remote/image.bin.muxus-${createHash('sha256')
    .update(`${source.length}:${lastModified}:${fingerprint}`)
    .digest('hex')
    .slice(0, 12)}.upload`;

  it('stages an upload under a name made of the local file\'s size, time and fingerprint', async () => {
    const remote = memorySftp();
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, query, source)).result).toEqual({ ok: true });
    await upload(handler, { ...query, lastModified: '1760000000001', overwrite: 'true' }, source);
    await upload(handler, { ...query, fingerprint: 'cd'.repeat(32), overwrite: 'true' }, source);

    const names = remote.writes.map(({ path }) => path);
    expect(names[0]).toBe(staged);
    expect(new Set(names).size).toBe(3);
    for (const name of names) expect(name).toMatch(/^\/remote\/image\.bin\.muxus-[a-f0-9]{12}\.upload$/);
    expect(remote.files.get('/remote/image.bin')).toEqual(source);
    expect([...remote.files.keys()]).toEqual(['/remote/image.bin']);
  });

  it('continues a staged file whose last bytes match the upload, sending only the rest', async () => {
    const remote = memorySftp();
    remote.files.set(staged, source.subarray(0, 700_000));
    const handler = captureUploadHandler(remote.sftp);

    const response = await upload(handler, query, source);

    expect(response.result).toEqual({ ok: true });
    expect(remote.writes).toEqual([{ path: staged, start: 700_000, bytes: source.length - 700_000 }]);
    expect(remote.files.get('/remote/image.bin')).toEqual(source);
    expect(remote.files.has(staged)).toBe(false);
  });

  it('creates a new staged file with 0644, which the server\'s umask may narrow', async () => {
    const remote = memorySftp();
    const open = vi.spyOn(remote.sftp, 'open');
    const fchmod = vi.spyOn(remote.sftp, 'fchmod');
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, query, source)).result).toEqual({ ok: true });
    expect(open).toHaveBeenCalledWith(staged, 'wx', 0o644);
    // A mode set on the open file would give back what the umask took away.
    expect(fchmod).not.toHaveBeenCalled();
    expect(remote.modes.get('/remote/image.bin')).toBe(0o644);
  });

  it('keeps the mode a continued staged file was created with', async () => {
    const remote = memorySftp();
    remote.files.set(staged, source.subarray(0, 700_000));
    remote.modes.set(staged, 0o600);
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, query, source)).result).toEqual({ ok: true });
    expect(remote.modes.get('/remote/image.bin')).toBe(0o600);
  });

  it('writes nothing into a staged file that differs, and has the file sent again', async () => {
    const remote = memorySftp();
    const other = Buffer.concat([source.subarray(0, 600_000), randomBytes(100_000)]);
    remote.files.set(staged, other);
    const handler = captureUploadHandler(remote.sftp);

    const response = await upload(handler, query, source);

    expect(response).toMatchObject({
      status: 409,
      body: { message: 'the upload kept on the server does not match this file', code: 'SFTP_UPLOAD_MISMATCH' },
    });
    expect(remote.writes.every(({ bytes }) => bytes === 0)).toBe(true);
    expect([...remote.files.keys()]).toEqual([]);
  });

  it('never opens what holds the staged name unless it is a regular file', async () => {
    const remote = memorySftp({ fifos: [staged] });
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, query, source)).result).toEqual({ ok: true });
    // Only the staged file it creates itself is opened.
    expect(remote.opens).toEqual([expect.objectContaining({ path: staged, flags: 'wx' })]);
    expect(remote.files.get('/remote/image.bin')).toEqual(source);

    const linked = memorySftp();
    const keys = Buffer.from('ssh-ed25519 AAAA admin@laptop\n');
    linked.files.set('/home/admin/.ssh/authorized_keys', keys);
    linked.links.set(staged, '/home/admin/.ssh/authorized_keys');

    expect((await upload(captureUploadHandler(linked.sftp), query, source)).result).toEqual({ ok: true });
    expect(linked.opens).toEqual([expect.objectContaining({ path: staged, flags: 'wx' })]);
    expect(linked.files.get('/home/admin/.ssh/authorized_keys')).toEqual(keys);
    expect(linked.files.get('/remote/image.bin')).toEqual(source);
  });

  it('never writes through a staged name swapped for a link just before it is opened', async () => {
    const remote = memorySftp();
    const keys = Buffer.from('ssh-ed25519 AAAA admin@laptop\n');
    remote.files.set('/home/admin/.ssh/authorized_keys', keys);
    remote.files.set(staged, source.subarray(0, 700_000));
    const open = remote.sftp.open.bind(remote.sftp);
    remote.sftp.open = (file, flags, mode) => {
      remote.links.set(file, '/home/admin/.ssh/authorized_keys');
      return open(file, flags, mode);
    };
    const handler = captureUploadHandler(remote.sftp);

    const response = await upload(handler, query, source);

    expect(response.status).toBe(409);
    expect(remote.files.get('/home/admin/.ssh/authorized_keys')).toEqual(keys);
    expect(remote.links.has(staged)).toBe(false);
    expect(remote.files.has('/remote/image.bin')).toBe(false);
  });

  it('closes the staged file once, however a continued upload ends', async () => {
    // A second close could close another file: OpenSSH hands a freed handle out again.
    const cancelled = Readable.from(
      (async function* () {
        yield source.subarray(0, 800_000);
        throw new Error('aborted by the browser');
      })(),
    );
    const other = Buffer.concat([source.subarray(0, 600_000), randomBytes(100_000)]);
    for (const [remote, partial, body] of [
      [memorySftp(), source.subarray(0, 700_000), source],
      [memorySftp(), other, source],
      [memorySftp(), source.subarray(0, 700_000), cancelled],
      [memorySftp({ failWrites: true }), source.subarray(0, 700_000), source],
    ] as const) {
      remote.files.set(staged, partial);
      const handler = captureUploadHandler(remote.sftp);

      await upload(handler, query, body);

      const opened = remote.opens.find(({ path }) => path === staged)?.handle;
      expect(remote.closes.filter((handle) => handle === opened)).toHaveLength(1);
    }
  });

  it('starts over from a staged file it cannot continue', async () => {
    for (const [remote, partial] of [
      // The server empties what it opens for writing.
      [memorySftp({ truncateOnOpen: true }), source.subarray(0, 700_000)],
      [memorySftp(), randomBytes(source.length + 1)],
      [memorySftp(), Buffer.alloc(0)],
    ] as const) {
      remote.files.set(staged, partial);
      const handler = captureUploadHandler(remote.sftp);

      expect((await upload(handler, query, source)).result).toEqual({ ok: true });
      expect(remote.writes).toEqual([{ path: staged, start: 0, bytes: source.length }]);
      expect(remote.files.get('/remote/image.bin')).toEqual(source);
    }
  });

  it('uploads under a random name when what holds the staged name cannot be removed', async () => {
    const remote = memorySftp({ stuck: [staged] });
    remote.files.set(staged, Buffer.from('another user\'s file'));
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, query, source)).result).toEqual({ ok: true });
    expect(remote.writes[0]?.path).toMatch(/^\/remote\/image\.bin\.muxus-[a-f0-9]{12}\.upload$/);
    expect(remote.writes[0]?.path).not.toBe(staged);
    expect(remote.files.get(staged)?.toString()).toBe('another user\'s file');
    expect(remote.files.get('/remote/image.bin')).toEqual(source);
  });

  it('sends the same file a second time at once under a name of its own', async () => {
    const remote = memorySftp();
    const handler = captureUploadHandler(remote.sftp);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = Readable.from(
      (async function* () {
        yield source.subarray(0, MiB);
        await held;
        yield source.subarray(MiB);
      })(),
    );

    const first = upload(handler, query, slow);
    await vi.waitFor(() => expect(remote.writes).toHaveLength(1));
    expect((await upload(handler, query, source)).result).toEqual({ ok: true });
    release();
    await first;

    expect(remote.writes[0]?.path).toBe(staged);
    expect(remote.writes[1]?.path).toMatch(/^\/remote\/image\.bin\.muxus-[a-f0-9]{12}\.upload$/);
    expect(remote.writes[1]?.path).not.toBe(staged);
    expect(remote.files.get('/remote/image.bin')).toEqual(source);
  });

  it('leaves an upload that does not describe the local file as it was', async () => {
    const remote = memorySftp();
    const lstat = vi.spyOn(remote.sftp, 'lstat');
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, { path: '/remote/image.bin' }, source)).result).toEqual({ ok: true });
    expect(lstat.mock.calls.map(([file]) => file)).toEqual(['/remote/image.bin', '/remote/image.bin']);
    expect(remote.opens.map(({ path }) => path)).not.toContain(staged);
    expect(remote.writes[0]?.path).not.toBe(staged);
    expect(remote.files.get('/remote/image.bin')).toEqual(source);
  });

  it('rejects a size, time or fingerprint that cannot describe a file', async () => {
    const remote = memorySftp();
    const handler = captureUploadHandler(remote.sftp);

    expect((await upload(handler, { ...query, size: '-1' }, source)).status).toBe(400);
    expect((await upload(handler, { path: query.path, size: query.size, lastModified }, source)).status).toBe(400);
    expect((await upload(handler, { ...query, lastModified: 'yesterday' }, source)).status).toBe(400);
    expect((await upload(handler, { ...query, fingerprint: '../../etc/passwd' }, source)).status).toBe(400);
    expect(remote.writes).toEqual([]);
  });
});
