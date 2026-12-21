import { RouteHandler, captureDownloadHandler, denied } from './sftp-routes.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';
import { registerSftpRoutes } from '../../../server/src/routes/sftp.js';

describe('SFTP download of a file that cannot be had', () => {
  const request = { params: { connId: 'connection-1' }, query: { path: '/remote/report.txt' }, headers: {} };
  function answer() {
    const response: { status?: number; body?: unknown } = {};
    const reply = {
      raw: new EventEmitter(),
      header() {
        return this;
      },
      code(status: number) {
        response.status = status;
        return this;
      },
      async send(body: unknown) {
        response.body = body;
      },
    };
    return { reply, response };
  }

  it('closes the file again when asking about it failed, and lets the session go', async () => {
    const closeHandle = vi.fn(async (_handle: Buffer) => undefined);
    const createReadStream = vi.fn();
    const { handler, release } = captureDownloadHandler(new PassThrough(), {
      stat: async () => Promise.reject(new Error('No such file')),
      createReadStream,
      closeHandle,
    });
    const { reply, response } = answer();

    await handler(request, reply);

    expect(response.body).toMatchObject({ message: 'No such file' });
    expect(closeHandle).toHaveBeenCalledWith(Buffer.from('handle'));
    expect(createReadStream).not.toHaveBeenCalled();
    // Kept until the file is closed again.
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  it('answers a file that may not be read with that, before anything is sent', async () => {
    const closeHandle = vi.fn(async (_handle: Buffer) => undefined);
    const { handler, release } = captureDownloadHandler(new PassThrough(), {
      open: async () => Promise.reject(new Error('Permission denied')),
      closeHandle,
    });
    const { reply, response } = answer();

    await handler(request, reply);

    expect(response.body).toMatchObject({ message: 'Permission denied' });
    expect(closeHandle).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('SFTP download transport ownership', () => {
  it('holds its connection lease until the stream or HTTP response closes', async () => {
    const stream = new PassThrough();
    const { handler, release } = captureDownloadHandler(stream);
    const raw = new EventEmitter() as EventEmitter & { destroy: ReturnType<typeof vi.fn> };
    raw.destroy = vi.fn(() => raw.emit('close'));
    const headers = new Map<string, unknown>();
    const reply = {
      raw,
      header(name: string, value: unknown) {
        headers.set(name, value);
        return this;
      },
      send(value: unknown) {
        return value;
      },
    };

    const result = await handler(
      {
        params: { connId: 'connection-1' },
        query: { path: '/remote/report.txt' },
        headers: {},
      },
      reply,
    );

    expect(result).toBe(stream);
    expect(headers.get('content-length')).toBe(7);
    expect(headers.get('last-modified')).toBe('Thu, 09 Oct 2025 08:53:20 GMT');
    expect(headers.get('cache-control')).toBe('no-store');
    expect(release).not.toHaveBeenCalled();

    raw.emit('close');
    expect(release).toHaveBeenCalledOnce();

    stream.destroy();
    expect(release).toHaveBeenCalledOnce();
  });
});

/** The download route for a 7-byte file on the host that `muxKey` names. */
function captureResumableDownload(muxKey = 'deploy@web-01:22') {
  const gets = new Map<string, RouteHandler>();
  const app = {
    get: (route: string, handler: RouteHandler) => gets.set(route, handler),
    post: vi.fn(),
    put: vi.fn(),
  };
  const reads: Array<{ start?: number }> = [];
  const ctx = {
    systemOpenSsh: { acquire: () => undefined },
    connections: {
      acquire: () => ({
        connection: {
          muxKey,
          sftp: async () => ({
            stat: async () => ({ size: 7, mtime: 1_760_000_000 }),
            open: async () => Buffer.from('handle'),
            createReadStream: (_handle: Buffer, { start }: { start?: number }) => {
              reads.push({ start });
              return new PassThrough();
            },
          }),
        },
        owner: 'sftp',
        release: vi.fn(),
      }),
    },
  };
  registerSftpRoutes(app as never, ctx as never);
  const handler = gets.get('/api/sftp/:connId/download')!;
  const download = async (headers: Record<string, string> = {}) => {
    const response = { status: 200, headers: new Map<string, unknown>() };
    const reply = {
      raw: new EventEmitter(),
      header(name: string, value: unknown) {
        response.headers.set(name, value);
        return this;
      },
      code(status: number) {
        response.status = status;
        return this;
      },
      send(body: unknown) {
        return body;
      },
    };
    await handler({ params: { connId: 'connection-1' }, query: { path: '/srv/image.bin' }, headers }, reply);
    return response;
  };
  return { download, reads };
}

describe('SFTP download resume', () => {
  it('sends only the rest of a file that is unchanged since the first attempt', async () => {
    const { download, reads } = captureResumableDownload();

    const first = await download();
    const etag = first.headers.get('etag');
    expect(first.status).toBe(200);
    expect(first.headers.get('accept-ranges')).toBe('bytes');
    expect(etag).toMatch(/^"[\w-]+"$/);

    const rest = await download({ range: 'bytes=3-', 'if-range': String(etag) });
    expect(rest.status).toBe(206);
    expect(rest.headers.get('content-range')).toBe('bytes 3-6/7');
    expect(rest.headers.get('content-length')).toBe(4);
    expect(reads).toEqual([{ start: 0 }, { start: 3 }]);
  });

  it('sends the whole file once it changed, without a validator, or for any other range', async () => {
    const { download, reads } = captureResumableDownload();
    const etag = String((await download()).headers.get('etag'));

    const responses = [
      await download({ range: 'bytes=3-', 'if-range': '"an older version"' }),
      await download({ range: 'bytes=3-' }),
      await download({ range: 'bytes=7-', 'if-range': etag }),
      await download({ range: 'bytes=1-2', 'if-range': etag }),
    ];

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(responses.map(({ headers }) => headers.get('content-length'))).toEqual([7, 7, 7, 7]);
    expect(reads.every(({ start }) => start === 0)).toBe(true);
  });

  it('gives the same file on another host another validator', async () => {
    const here = await captureResumableDownload('deploy@web-01:22').download();
    const there = await captureResumableDownload('deploy@web-02:22').download();

    expect(here.headers.get('etag')).not.toBe(there.headers.get('etag'));
  });

  it('answers a file that cannot be opened with the error instead of dropping the connection', async () => {
    const token = 'sftp-download-test';
    const { app, ctx } = await buildApp(
      resolveConfig({
        token,
        databasePath: ':memory:',
        openBrowser: false,
        prettyLogs: false,
        staticRoot: '/path/that/does/not/exist',
      }),
    );
    const sftp = {
      stat: async () => ({ size: 7, mtime: 1_760_000_000 }),
      open: () => new Promise<Buffer>((_resolve, reject) => setImmediate(() => reject(denied()))),
      // A stream on a file that was never opened fails once headers may be out.
      createReadStream: (handle?: Buffer) => {
        const stream = new PassThrough();
        if (!handle) setImmediate(() => stream.destroy(denied()));
        return stream;
      },
    };
    vi.spyOn(ctx.systemOpenSsh, 'acquire').mockReturnValue({
      connection: { id: 'connection-1', muxKey: 'deploy@web-01:22', sftp: async () => sftp },
      release: () => undefined,
    } as never);
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/sftp/connection-1/download?path=%2Fsrv%2Fsecret.key',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(500);
      expect(response.json()).toMatchObject({ message: 'Permission denied' });
    } finally {
      await app.close();
    }
  });
});

/** The listing and drag-download routes on one connection that the test can close. */
function captureDragDownloadRoutes() {
  const gets = new Map<string, RouteHandler>();
  const app = {
    get: (route: string, handler: RouteHandler) => gets.set(route, handler),
    post: vi.fn(),
    put: vi.fn(),
  };
  const closeListeners: Array<() => void> = [];
  const opened: string[] = [];
  const sftp = {
    realpath: async (dir: string) => (dir === '.' ? '/home/deploy' : dir),
    readdir: async () => [
      {
        filename: 'report.txt',
        longname: '-rw-r--r--    1 deploy   deploy          7 Oct  9 08:53 report.txt',
        attrs: { size: 7, mtime: 1_760_000_000, mode: 0o100644 },
      },
    ],
    stat: async () => ({ size: 7 }),
    open: async (file: string) => {
      opened.push(file);
      return Buffer.from('handle');
    },
    createReadStream: () => new PassThrough(),
  };
  let closed = false;
  const connection = {
    id: 'connection-1',
    sftp: async () => sftp,
    onClose: (listener: () => void) => {
      closeListeners.push(listener);
      return () => undefined;
    },
  };
  const ctx = {
    systemOpenSsh: { acquire: () => undefined },
    connections: {
      acquire: () =>
        closed ? undefined : { connection, owner: 'sftp', release: vi.fn() },
    },
  };
  registerSftpRoutes(app as never, ctx as never);
  const list = gets.get('/api/sftp/:connId/list')!;
  const drag = gets.get('/api/sftp/:connId/drag-download')!;

  const ticket = async (): Promise<string | undefined> => {
    const listing = (await list(
      { params: { connId: 'connection-1' }, query: { path: '.' } },
      {},
    )) as { entries: Array<{ downloadTicket?: string }> };
    return listing.entries[0]?.downloadTicket;
  };
  const download = async (value: string | undefined, connId = 'connection-1') => {
    const response: { status?: number; body?: unknown } = {};
    const reply = {
      raw: new EventEmitter(),
      header() {
        return this;
      },
      code(status: number) {
        response.status = status;
        return this;
      },
      send(body: unknown) {
        response.body = body;
        return body;
      },
    };
    await drag({ params: { connId }, query: { ticket: value } }, reply);
    return response;
  };
  const closeConnection = () => {
    closed = true;
    for (const listener of closeListeners) listener();
  };
  return { ticket, download, closeConnection, opened, closeListeners };
}

describe('SFTP drag-out download tickets', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('still download a file dragged out long after its folder was listed', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-24T09:00:00Z') });
    const routes = captureDragDownloadRoutes();
    const ticket = await routes.ticket();
    expect(ticket).toBeTruthy();

    // A listing left on screen: finding the file and dragging it can take a while.
    vi.setSystemTime(Date.parse('2026-10-24T12:00:00Z'));
    const response = await routes.download(ticket);

    expect(response.status).toBeUndefined();
    expect(response.body).toBeInstanceOf(PassThrough);
    expect(routes.opened).toEqual(['/home/deploy/report.txt']);
  });

  it('keep one ticket per file across listings of the same connection', async () => {
    const routes = captureDragDownloadRoutes();
    const first = await routes.ticket();

    expect(await routes.ticket()).toBe(first);
    expect(routes.closeListeners).toHaveLength(1);
  });

  it('stop working once the connection closes', async () => {
    const routes = captureDragDownloadRoutes();
    const ticket = await routes.ticket();

    routes.closeConnection();

    expect(await routes.download(ticket)).toMatchObject({
      status: 401,
      body: { message: 'download ticket is missing or expired' },
    });
    expect(routes.opened).toEqual([]);
  });

  it('only download through the connection they were issued for', async () => {
    const routes = captureDragDownloadRoutes();
    const ticket = await routes.ticket();

    expect((await routes.download(ticket, 'connection-2')).status).toBe(401);
    expect((await routes.download('forged')).status).toBe(401);
    expect((await routes.download(undefined)).status).toBe(401);
    expect(routes.opened).toEqual([]);
  });
});
