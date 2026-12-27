import {
  type FakeSftp,
  captureUploadHandler,
  captureEditorHandlers,
  noSuchFile,
  invoke,
  regularFile,
  openNewFile,
  statWithoutTime,
} from './sftp-routes.js';
import { generateKeyPairSync } from 'node:crypto';
import net from 'node:net';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { Server, type SFTPWrapper } from 'ssh2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SshError, SshTransport } from '../../../server/src/ssh/engine.js';

describe('SFTP upload overwrite policy', () => {
  it('returns a conflict without opening an existing destination', async () => {
    const open = vi.fn();
    const createWriteStream = vi.fn();
    const handler = captureUploadHandler({
      lstat: async () => regularFile,
      open,
      createWriteStream,
    });

    const response = await invoke(handler, { path: '/remote/report.txt' });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      message: 'a file already exists at the upload destination',
      code: 'SFTP_DESTINATION_EXISTS',
    });
    expect(open).not.toHaveBeenCalled();
    expect(createWriteStream).not.toHaveBeenCalled();
  });

  it('stages a new destination before renaming it into place', async () => {
    const chunks: Buffer[] = [];
    const open = vi.fn(openNewFile);
    const createWriteStream = vi.fn((_handle: Buffer) =>
      new Writable({
        write(chunk, _encoding, callback) {
          chunks.push(Buffer.from(chunk));
          callback();
        },
      }),
    );
    const rename = vi.fn(async (_from: string, _to: string) => undefined);
    const handler = captureUploadHandler({
      lstat: () => Promise.reject(noSuchFile()),
      stat: statWithoutTime,
      open,
      createWriteStream,
      rename,
      unlink: vi.fn(),
    });

    const response = await invoke(handler, { path: '/remote/report.txt' });

    expect(response.result).toEqual({ ok: true });
    expect(open.mock.calls[0]?.[0]).toMatch(
      /^\/remote\/report\.txt\.muxus-[a-f0-9]+\.upload$/,
    );
    expect(createWriteStream.mock.calls[0]).toEqual([Buffer.from('handle')]);
    expect(Buffer.concat(chunks).toString()).toBe('payload');
    expect(rename).toHaveBeenCalledWith(
      expect.stringMatching(/^\/remote\/report\.txt\.muxus-[a-f0-9]+\.upload$/),
      '/remote/report.txt',
    );
  });

  it('refuses a destination that somebody else took while the bytes were travelling', async () => {
    const events: string[] = [];
    let arrived = false;
    const lstat = vi.fn(async (path: string) => {
      events.push(`lstat ${path}`);
      if (!arrived) throw noSuchFile();
      return regularFile;
    });
    const rename = vi.fn(async (_from: string, _to: string) => undefined);
    const unlink = vi.fn(async (_path: string) => undefined);
    const handler = captureUploadHandler({
      lstat,
      open: openNewFile,
      createWriteStream: () => new Writable({
        write(_chunk, _encoding, callback) {
          arrived = true;
          events.push('written');
          setTimeout(callback, 2);
        },
        destroy(error, callback) {
          events.push('close');
          callback(error);
        },
      }),
      rename,
      unlink,
    });

    const response = await invoke(handler, { path: '/remote/report.txt' });

    expect(response).toMatchObject({ status: 409, body: { code: 'SFTP_DESTINATION_EXISTS' } });
    // Asked only once every byte is there.
    expect(events.slice(0, 4)).toEqual(['lstat /remote/report.txt', 'written', 'lstat /remote/report.txt', 'close']);
    expect(rename).not.toHaveBeenCalled();
    expect(unlink).toHaveBeenCalledWith(expect.stringMatching(/\.upload$/));
  });

  it('creates clipboard images with owner-only permissions', async () => {
    const open = vi.fn(openNewFile);
    const fchmod = vi.fn(async (_handle: Buffer, _mode: number) => undefined);
    const createWriteStream = vi.fn(
      (_handle: Buffer) => new Writable({ write: (_chunk, _encoding, callback) => callback() }),
    );
    const rename = vi.fn(async (_from: string, _to: string) => undefined);
    const handler = captureUploadHandler(
      {
        lstat: () => Promise.reject(noSuchFile()),
        open,
        fchmod,
        createWriteStream,
        rename,
        unlink: vi.fn(),
      },
      '/api/sftp/:connId/clipboard-image',
    );

    const response = await invoke(handler, {});

    expect(response.result).toEqual({
      path: expect.stringMatching(/^\/tmp\/muxus-paste-\d+-[a-f0-9]+\.png$/),
    });
    if (
      !response.result ||
      typeof response.result !== 'object' ||
      !('path' in response.result) ||
      typeof response.result.path !== 'string'
    ) {
      throw new Error('clipboard image route did not return a path');
    }
    const remotePath = response.result.path;
    expect(open.mock.calls[0]).toEqual([
      expect.stringMatching(new RegExp(`^${remotePath.replaceAll('.', '\\.')}\\.muxus-[a-f0-9]+\\.upload$`)),
      'wx',
      0o600,
    ]);
    // Set on the open file as well, so that it is exactly this mode whatever the umask.
    expect(fchmod).toHaveBeenCalledWith(Buffer.from('handle'), 0o600);
    expect(createWriteStream.mock.calls[0]).toEqual([Buffer.from('handle')]);
    expect(rename).toHaveBeenCalledWith(
      expect.stringMatching(/\.muxus-[a-f0-9]+\.upload$/),
      remotePath,
    );
  });

  it('atomically replaces an existing regular file after explicit overwrite consent', async () => {
    const open = vi.fn(openNewFile);
    const createWriteStream = vi.fn((_handle: Buffer) => new Writable({ write: (_c, _e, cb) => cb() }));
    const atomicRename = vi.fn(async (_from: string, _to: string) => undefined);
    const handler = captureUploadHandler({
      lstat: async () => regularFile,
      stat: statWithoutTime,
      open,
      createWriteStream,
      posixRename: atomicRename,
      unlink: vi.fn(),
    });

    const response = await invoke(handler, { path: '/remote/report.txt', overwrite: 'true' });

    expect(response.result).toEqual({ ok: true });
    expect(open.mock.calls[0]?.[0]).toMatch(
      /^\/remote\/report\.txt\.muxus-[a-f0-9]+\.upload$/,
    );
    expect(createWriteStream.mock.calls[0]).toEqual([Buffer.from('handle')]);
    expect(atomicRename).toHaveBeenCalledWith(
      expect.stringMatching(/^\/remote\/report\.txt\.muxus-[a-f0-9]+\.upload$/),
      '/remote/report.txt',
    );
  });

  it('replaces a file only while it keeps the modification time the client downloaded', async () => {
    const createWriteStream = vi.fn((_handle: Buffer) => new Writable({ write: (_c, _e, cb) => cb() }));
    const handler = captureUploadHandler({
      lstat: async () => ({ ...regularFile, mtime: 1_700_000_000 }),
      stat: async () => ({ ...regularFile, mtime: 1_700_000_050 }),
      open: openNewFile,
      createWriteStream,
      posixRename: async () => undefined,
      unlink: vi.fn(),
    });

    const stale = await invoke(handler, {
      path: '/remote/plan.drawio',
      overwrite: 'true',
      expectedMtimeMs: '1699999999000',
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({
      message: 'the remote file changed since it was downloaded',
      code: 'SFTP_FILE_CHANGED',
    });
    expect(createWriteStream).not.toHaveBeenCalled();

    const current = await invoke(handler, {
      path: '/remote/plan.drawio',
      overwrite: 'true',
      expectedMtimeMs: '1700000000000',
    });
    expect(current.result).toEqual({ ok: true, mtimeMs: 1_700_000_050_000 });
    expect(createWriteStream).toHaveBeenCalledOnce();
  });

  it('treats a removed remote file as changed when a version was expected', async () => {
    const open = vi.fn();
    const createWriteStream = vi.fn();
    const handler = captureUploadHandler({
      lstat: () => Promise.reject(noSuchFile()),
      open,
      createWriteStream,
    });

    const response = await invoke(handler, {
      path: '/remote/plan.drawio',
      overwrite: 'true',
      expectedMtimeMs: '1700000000000',
    });

    expect(response.status).toBe(409);
    expect(open).not.toHaveBeenCalled();
    expect(createWriteStream).not.toHaveBeenCalled();
    expect((await invoke(handler, { path: '/remote/plan.drawio', expectedMtimeMs: 'soon' })).status).toBe(400);
  });

  it('replaces a file on servers without the posix-rename extension', async () => {
    const unlink = vi.fn(async (_path: string) => undefined);
    let renamed = 0;
    const rename = vi.fn(async (_from: string, _to: string) => {
      // Plain SFTP v3 rename refuses an existing destination.
      if (renamed++ === 0) throw new SshError('Failure', 'SFTP_STATUS', 4);
    });
    const handler = captureUploadHandler({
      lstat: async () => regularFile,
      stat: statWithoutTime,
      open: openNewFile,
      createWriteStream: () => new Writable({ write: (_c, _e, cb) => cb() }),
      // The engine refuses by itself when the server never announced the extension.
      posixRename: () =>
        Promise.reject(new SshError('Server does not support this extended request', 'SFTP_UNSUPPORTED')),
      rename,
      unlink,
    });

    const response = await invoke(handler, { path: '/remote/report.txt', overwrite: 'true' });

    expect(response.result).toEqual({ ok: true });
    expect(unlink).toHaveBeenCalledWith('/remote/report.txt');
    expect(rename).toHaveBeenCalledTimes(2);
  });

  it('refuses to follow a destination symlink even with overwrite consent', async () => {
    const open = vi.fn();
    const createWriteStream = vi.fn();
    const handler = captureUploadHandler({
      lstat: async () => ({
        isDirectory: () => false,
        isSymbolicLink: () => true,
      }),
      open,
      createWriteStream,
    });

    const response = await invoke(handler, { path: '/remote/report.txt', overwrite: 'true' });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      message: 'refusing to overwrite a symbolic link',
      code: 'SFTP_DESTINATION_IS_SYMLINK',
    });
    expect(open).not.toHaveBeenCalled();
    expect(createWriteStream).not.toHaveBeenCalled();
  });

  it('removes the staged file when an upload is interrupted', async () => {
    const interrupted = new Error('request aborted');
    const body = new Readable({
      read() {
        this.push(Buffer.from('partial'));
        this.destroy(interrupted);
      },
    });
    const unlink = vi.fn(async (_path: string) => undefined);
    const rename = vi.fn();
    const handler = captureUploadHandler({
      lstat: () => Promise.reject(noSuchFile()),
      open: openNewFile,
      createWriteStream: () => new Writable({ write: (_chunk, _encoding, callback) => callback() }),
      rename,
      unlink,
    });
    const reply = {
      code() {
        return this;
      },
      send: vi.fn(),
    };

    await handler(
      {
        params: { connId: 'connection-1' },
        query: { path: '/remote/report.txt' },
        body,
      },
      reply,
    );

    expect(unlink).toHaveBeenCalledWith(
      expect.stringMatching(/^\/remote\/report\.txt\.muxus-[a-f0-9]+\.upload$/),
    );
    expect(rename).not.toHaveBeenCalled();
  });
});

describe('SFTP file modes', () => {
  const sink = () => vi.fn((_handle: Buffer) => new Writable({ write: (_c, _e, cb) => cb() }));
  const chmod = () => vi.fn(async (_handle: Buffer, _mode: number) => undefined);

  it('opens a new file with 0644 less the umask, and does not set its mode again', async () => {
    const open = vi.fn(openNewFile);
    const fchmod = chmod();
    const createWriteStream = sink();
    const handler = captureUploadHandler({
      lstat: () => Promise.reject(noSuchFile()),
      stat: statWithoutTime,
      open,
      fchmod,
      createWriteStream,
      rename: async () => undefined,
      unlink: vi.fn(),
    });

    expect((await invoke(handler, { path: '/remote/report.txt' })).result).toEqual({ ok: true });

    expect(open).toHaveBeenCalledWith(
      expect.stringMatching(/^\/remote\/report\.txt\.muxus-[a-f0-9]+\.upload$/),
      'wx',
      0o644,
    );
    // A mode set on the open file would give back what the umask took away.
    expect(fchmod).not.toHaveBeenCalled();
    expect(createWriteStream).toHaveBeenCalledWith(Buffer.from('handle'));
  });

  it('gives a replaced file the mode it had', async () => {
    const open = vi.fn(openNewFile);
    const fchmod = chmod();
    const createWriteStream = sink();
    const handler = captureUploadHandler({
      lstat: async () => ({ ...regularFile, mode: 0o100750 }),
      stat: statWithoutTime,
      open,
      fchmod,
      createWriteStream,
      posixRename: async () => undefined,
      unlink: vi.fn(),
    });

    await invoke(handler, { path: '/remote/run.sh', overwrite: 'true' });

    expect(open).toHaveBeenCalledWith(
      expect.stringMatching(/^\/remote\/run\.sh\.muxus-[a-f0-9]+\.upload$/),
      'wx',
      0o750,
    );
    // The umask narrows the mode a file is opened with, so the open file is given it exactly.
    expect(fchmod).toHaveBeenCalledWith(Buffer.from('handle'), 0o750);
    expect(createWriteStream).toHaveBeenCalledWith(Buffer.from('handle'));
  });

  it('puts a replaced file in place only once its mode is set', async () => {
    let moded = false;
    const posixRename = vi.fn(async () => {
      expect(moded).toBe(true);
    });
    const handler = captureUploadHandler({
      lstat: async () => ({ ...regularFile, mode: 0o100600 }),
      stat: statWithoutTime,
      open: openNewFile,
      fchmod: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        moded = true;
      },
      createWriteStream: sink(),
      posixRename,
      unlink: vi.fn(),
    });

    expect((await invoke(handler, { path: '/remote/id_key', overwrite: 'true' })).result).toEqual({ ok: true });
    expect(posixRename).toHaveBeenCalledOnce();
  });

  it('saves from the editor as a new file when the server reports no mode', async () => {
    const open = vi.fn(openNewFile);
    const fchmod = chmod();
    const createWriteStream = sink();
    const { save } = captureEditorHandlers({
      lstat: async () => ({ ...regularFile, mtime: 123 }),
      stat: async () => ({ size: 9, mtime: 125 }),
      open,
      fchmod,
      createWriteStream,
      posixRename: async () => undefined,
      unlink: vi.fn(),
    });

    await save({ params: { connId: 'connection-1' }, query: { path: '/etc/motd' }, body: { content: 'hello' } }, {});

    expect(open).toHaveBeenCalledWith(expect.stringMatching(/\.tmp$/), 'wx', 0o644);
    expect(fchmod).not.toHaveBeenCalled();
    expect(createWriteStream).toHaveBeenCalledWith(Buffer.from('handle'));
  });
});

const HOST_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
}).privateKey;

/**
 * An sshd stand-in whose SFTP requests `serve` answers, and the engine's SFTP
 * client on a connection to it. `cut` drops the connection the way a dying
 * network does: the socket goes without a word of SSH. `close` ends both sides.
 */
async function sftpSession(serve: (sftp: SFTPWrapper, cut: () => void) => void) {
  // The sockets are accepted here, so that `cut` can take them from under the SSH server.
  const sockets = new Set<net.Socket>();
  const cut = () => {
    for (const socket of sockets) socket.destroy();
  };
  const sshd = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    conn.on('error', () => undefined);
    conn.on('authentication', (ctx) => ctx.accept());
    conn.on('ready', () => {
      conn.on('session', (accept) => {
        accept().on('sftp', (acceptSftp) => serve(acceptSftp(), cut));
      });
    });
  });
  const listener = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    sshd.injectSocket(socket);
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const transport = new SshTransport({
    host: '127.0.0.1',
    port: (listener.address() as net.AddressInfo).port,
    verifyHostKey: async () => true,
  });
  const close = async () => {
    transport.close();
    cut();
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  };
  try {
    await transport.connect();
    await transport.authNone('deploy');
    return { client: await transport.sftp(), close };
  } catch (err) {
    await close();
    throw err;
  }
}

describe('SFTP upload on a connection that drops', () => {
  let session: Awaited<ReturnType<typeof sftpSession>> | undefined;
  afterEach(async () => {
    await session?.close();
    session = undefined;
  });

  it('answers with an error instead of waiting for replies that cannot come', async () => {
    session = await sftpSession((server, cut) => {
      server.on('LSTAT', (id) => server.status(id, 2));
      server.on('OPEN', (id) => server.handle(id, Buffer.from('handle')));
      server.on('FSETSTAT', (id) => server.status(id, 0));
      // The connection drops while the first write waits for its reply.
      server.on('WRITE', () => cut());
    });
    const handler = captureUploadHandler(session.client);

    const response = await Promise.race([
      invoke(handler, { path: '/remote/report.txt' }),
      new Promise((resolve) => setTimeout(() => resolve('no answer'), 2_000)),
    ]);

    expect(response).toMatchObject({ status: 500, body: { message: 'The SFTP session has ended.' } });
  });
});

describe('copying between two connections', () => {
  it('copies nothing for a request closed while the file was being looked at', async () => {
    const written: Buffer[] = [];
    const rename = vi.fn(async () => undefined);
    const unlink = vi.fn(async () => undefined);
    const copy = captureUploadHandler(
      {
        lstat: () => Promise.reject(noSuchFile()),
        stat: async () => ({ ...regularFile, isFile: () => true, size: 7 }),
        // Slower than the cancel, as over a network.
        open: async (...args: Parameters<typeof openNewFile>) => {
          await delay(5);
          return openNewFile(...args);
        },
        createReadStream: () => Readable.from([Buffer.from('payload')]),
        createWriteStream: () =>
          new Writable({
            write(chunk: Buffer, _encoding, callback) {
              written.push(chunk);
              callback();
            },
          }),
        rename,
        unlink,
      } as FakeSftp,
      '/api/sftp/:connId/copy',
    );
    const reply = { raw: { destroyed: true, once: vi.fn() }, type: () => reply, header: () => reply, send: (body: unknown) => body };
    const body = { from: { connId: 'connection-1', path: '/srv/a' }, path: '/srv/b' };

    const events = (await copy({ params: { connId: 'connection-2' }, query: {}, body }, reply)) as Readable;

    expect(await events.setEncoding('utf8').toArray()).toEqual(['{"error":{"message":"the copy was cancelled"}}\n']);
    expect(written).toEqual([]);
    expect(rename).not.toHaveBeenCalled();
    expect(unlink).toHaveBeenCalledOnce();
  });
});
