import { once } from 'node:events';
import net, { type AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';
import { SshError } from '../../../server/src/ssh/engine.js';

const TOKEN = 'upload-early-reply-test-token';
let built: Awaited<ReturnType<typeof buildApp>>;
let socket: net.Socket | undefined;

beforeEach(async () => {
  built = await buildApp(
    resolveConfig({
      token: TOKEN,
      databasePath: ':memory:',
      openBrowser: false,
      prettyLogs: false,
      staticRoot: '/path/that/does/not/exist',
    }),
  );
  await built.app.listen({ host: '127.0.0.1', port: 0 });
});

afterEach(async () => {
  socket?.destroy();
  vi.restoreAllMocks();
  built.app.server.closeAllConnections();
  await built.app.close();
});

/** Uploads into a folder the user may write to, or into one they may not. The file is new unless `exists`. */
function useSftp(writable: boolean, exists = false): void {
  const sftp = {
    lstat: () =>
      exists
        ? Promise.resolve({ isDirectory: () => false, isSymbolicLink: () => false })
        : Promise.reject(new SshError('No such file', 'SFTP_STATUS', 2)),
    open: () =>
      writable ? Promise.resolve(Buffer.from('handle')) : Promise.reject(new SshError('Permission denied', 'SFTP_STATUS', 3)),
    createWriteStream: () => new Writable({ write: (_chunk, _encoding, callback) => callback() }),
    rename: async () => undefined,
    stat: async () => ({}),
    unlink: async () => undefined,
  };
  vi.spyOn(built.ctx.connections, 'acquire').mockReturnValue({
    connection: { sftp: async () => sftp },
    release: () => undefined,
  } as never);
}

/** Send a request's header lines over a raw connection, then `body`. */
async function request(head: string[], body?: Buffer) {
  const { port } = built.app.server.address() as AddressInfo;
  const client = net.connect(port, '127.0.0.1');
  socket = client;
  client.on('error', () => undefined);
  let answer = '';
  client.on('data', (data: Buffer) => {
    answer += data.toString('latin1');
  });
  await once(client, 'connect');
  const closed = new Promise((resolve) => client.once('close', () => resolve('closed')));
  client.write([...head, '', ''].join('\r\n'));
  if (body) client.write(body);
  return { closed, answer: () => answer };
}

/** Start an upload of `size` bytes and send `sent` of them. `id` is the name it gives itself. */
function upload(size: number, sent: number, id?: string) {
  return request(
    [
      'POST /api/sftp/connection-1/upload?path=%2Fsrv%2Ffiles%2Fimage.bin HTTP/1.1',
      'Host: 127.0.0.1',
      `Authorization: Bearer ${TOKEN}`,
      'Content-Type: application/octet-stream',
      `Content-Length: ${size}`,
      ...(id ? [`X-Muxus-Request-Id: ${id}`] : []),
    ],
    Buffer.alloc(sent),
  );
}

/** Ask for what the upload `id` was answered, over a connection of its own. */
async function earlyAnswer(id: string) {
  const { port } = built.app.server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/api/early-answers/${id}`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

describe('an upload that fails before its body has arrived', () => {
  it('closes the connection once it has answered', async () => {
    // A folder the user may not write to: the remote file cannot be created.
    useSftp(false);

    // The start of a large file has arrived when the answer comes.
    const { closed, answer } = await upload(512 * 1024 * 1024, 64 * 1024);

    expect(await Promise.race([closed, delay(3_000, 'still open')])).toBe('closed');
    expect(answer()).toMatch(/^HTTP\/1\.1 500 /);
    expect(answer()).toMatch(/\r\nconnection: close\r\n/i);
    expect(answer()).toContain('Permission denied');
  });

  it('keeps its answer for a client that could not read it, and hands it out once', async () => {
    // The file is already there, and the upload does not say to replace it.
    useSftp(true, true);

    const { closed, answer } = await upload(512 * 1024 * 1024, 64 * 1024, 'upload-1');
    await closed;
    expect(answer()).toMatch(/^HTTP\/1\.1 409 /);

    expect(await earlyAnswer('upload-1')).toEqual({
      status: 200,
      body: {
        status: 409,
        body: { message: 'a file already exists at the upload destination', code: 'SFTP_DESTINATION_EXISTS' },
      },
    });
    expect((await earlyAnswer('upload-1')).status).toBe(404);
  });

  it('leaves the connection of a finished upload open for the next request', async () => {
    useSftp(true);

    const { closed, answer } = await upload(64 * 1024, 64 * 1024, 'upload-2');

    expect(await Promise.race([closed, delay(500, 'still open')])).toBe('still open');
    expect(answer()).toMatch(/^HTTP\/1\.1 200 /);
    expect(answer()).toMatch(/\r\nconnection: keep-alive\r\n/i);
    expect((await earlyAnswer('upload-2')).status).toBe(404);
  });

  it('leaves the connection of a request without a body open when it is answered at once', async () => {
    // The token check answers while the request is still being parsed.
    const { closed, answer } = await request(['GET /api/app/info HTTP/1.1', 'Host: 127.0.0.1']);

    expect(await Promise.race([closed, delay(500, 'still open')])).toBe('still open');
    expect(answer()).toMatch(/^HTTP\/1\.1 401 /);
    expect(answer()).toMatch(/\r\nconnection: keep-alive\r\n/i);
  });
});
