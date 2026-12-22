import { PassThrough, Readable, Writable } from 'node:stream';
import { vi } from 'vitest';
import { registerSftpRoutes } from '../../../server/src/routes/sftp.js';
import { SshError } from '../../../server/src/ssh/engine.js';

export type RouteHandler = (request: unknown, reply: unknown) => Promise<unknown>;

export interface FakeSftp {
  lstat(path: string): Promise<unknown>;
  open?(path: string, flags: string, mode?: number): Promise<Buffer>;
  fchmod?(handle: Buffer, mode: number): Promise<void>;
  createWriteStream(handle: Buffer, options?: { start?: number; autoClose?: boolean }): Writable;
  rename?(from: string, to: string): Promise<void>;
  posixRename?(from: string, to: string): Promise<void>;
  unlink?(path: string): Promise<void>;
  stat?(path: string): Promise<unknown>;
}

/** The server's answers as the engine reports them: an SFTP status, by its number. */
export const noSuchFile = () => new SshError('No such file', 'SFTP_STATUS', 2);
export const denied = () => new SshError('Permission denied', 'SFTP_STATUS', 3);

function routes(sftp: object) {
  const gets = new Map<string, RouteHandler>();
  const posts = new Map<string, RouteHandler>();
  const puts = new Map<string, RouteHandler>();
  const release = vi.fn();
  const app = {
    get: (route: string, handler: RouteHandler) => gets.set(route, handler),
    post: (route: string, handler: RouteHandler) => posts.set(route, handler),
    put: (route: string, _options: unknown, handler: RouteHandler) => puts.set(route, handler),
  };
  const ctx = {
    systemOpenSsh: { acquire: () => undefined },
    connections: {
      acquire: () => ({
        connection: { sftp: async () => sftp },
        owner: 'sftp',
        release,
      }),
    },
  };
  registerSftpRoutes(app as never, ctx as never);
  return { gets, posts, puts, release };
}

export function captureUploadHandler(sftp: FakeSftp, route = '/api/sftp/:connId/upload'): RouteHandler {
  return routes(sftp).posts.get(route)!;
}

export function captureDownloadHandler(stream: PassThrough, sftp: object = {}) {
  const { gets, release } = routes({
    stat: async () => ({ size: 7, mtime: 1_760_000_000 }),
    open: async () => Buffer.from('handle'),
    createReadStream: () => stream,
    ...sftp,
  });
  return { handler: gets.get('/api/sftp/:connId/download')!, release };
}

export function captureEditorHandlers(sftp: object) {
  const { gets, puts, release } = routes(sftp);
  return {
    read: gets.get('/api/sftp/:connId/file')!,
    save: puts.get('/api/sftp/:connId/file')!,
    release,
  };
}

export async function invoke(
  handler: RouteHandler,
  query: Record<string, unknown>,
  body = Readable.from([Buffer.from('payload')]),
): Promise<{ result: unknown; status?: number; body?: unknown }> {
  const response: { status?: number; body?: unknown } = {};
  const reply = {
    code(status: number) {
      response.status = status;
      return this;
    },
    async send(body: unknown) {
      response.body = body;
    },
  };
  const result = await handler(
    {
      params: { connId: 'connection-1' },
      query,
      body,
    },
    reply,
  );
  return { result, ...response };
}

export const regularFile = {
  isDirectory: () => false,
  isSymbolicLink: () => false,
};

/** Creates the file it is asked for, as in a folder the user may write to. */
export const openNewFile: NonNullable<FakeSftp['open']> = async () => Buffer.from('handle');

/** The uploaded file as a server that reports no modification time describes it. */
export const statWithoutTime: NonNullable<FakeSftp['stat']> = async () => regularFile;

export function captureFolderHandlers(sftp: object) {
  const { gets, posts } = routes(sftp);
  return { list: gets.get('/api/sftp/:connId/list')!, mkdir: posts.get('/api/sftp/:connId/mkdir')! };
}
