import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';
import { registerLocalFileRoutes } from '../../../server/src/routes/local-files.js';

let root: string;
const TEMP_ENV = ['TMPDIR', 'TMP', 'TEMP'] as const;
let savedTempEnv: Partial<Record<(typeof TEMP_ENV)[number], string>>;
type RouteHandler = (request: unknown, reply: unknown) => Promise<unknown>;

function captureHandlers(): { read: RouteHandler; save: RouteHandler; clipboardImage: RouteHandler } {
  const gets = new Map<string, RouteHandler>();
  const puts = new Map<string, RouteHandler>();
  const posts = new Map<string, RouteHandler>();
  const app = {
    get: (route: string, handler: RouteHandler) => gets.set(route, handler),
    put: (route: string, _options: unknown, handler: RouteHandler) => puts.set(route, handler),
    post: (route: string, handler: RouteHandler) => posts.set(route, handler),
  };
  registerLocalFileRoutes(app as never);
  return {
    read: gets.get('/api/local-files/file')!,
    save: puts.get('/api/local-files/file')!,
    clipboardImage: posts.get('/api/local-files/clipboard-image')!,
  };
}

async function invoke(
  handler: RouteHandler,
  input: { path: string; body?: unknown },
): Promise<{ status: number; body: unknown }> {
  let status = 200;
  let sent: unknown;
  const reply = {
    code(nextStatus: number) {
      status = nextStatus;
      return this;
    },
    send(body: unknown) {
      sent = body;
    },
  };
  const result = await handler({ query: { path: input.path }, body: input.body }, reply);
  return { status, body: sent ?? result };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'muxus-local-editor-test-'));
  // Pasted images land in os.tmpdir(); point it at the test directory.
  savedTempEnv = {};
  for (const name of TEMP_ENV) {
    savedTempEnv[name] = process.env[name];
    process.env[name] = root;
  }
});

afterEach(async () => {
  for (const name of TEMP_ENV) {
    const value = savedTempEnv[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(root, { recursive: true, force: true });
});

describe('local file editor routes', () => {
  it('is registered behind the API bearer-token guard', async () => {
    const token = 'local-editor-route-test-token';
    const built = await buildApp(
      resolveConfig({
        token,
        databasePath: ':memory:',
        openBrowser: false,
        prettyLogs: false,
        staticRoot: '/path/that/does/not/exist',
      }),
    );
    try {
      const unauthorized = await built.app.inject({
        method: 'GET',
        url: `/api/local-files/file?path=${encodeURIComponent(path.join(root, 'notes.txt'))}`,
      });
      const registered = await built.app.inject({
        method: 'GET',
        url: '/api/local-files/file?path=relative.txt',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(unauthorized.statusCode).toBe(401);
      expect(registered.statusCode).toBe(400);
    } finally {
      await built.app.close();
    }
  });

  it('reads UTF-8 text and saves it atomically without changing its bytes', async () => {
    const file = path.join(root, 'notes.txt');
    await writeFile(file, 'before');
    if (process.platform !== 'win32') await chmod(file, 0o674);
    const { read, save } = captureHandlers();

    const opened = await invoke(read, { path: file });

    expect(opened.status).toBe(200);
    const metadata = opened.body as { content: string; mtimeMs: number; mode: number };
    expect(metadata.content).toBe('before');
    if (process.platform !== 'win32') expect(metadata.mode).toBe(0o674);

    const saved = await invoke(save, {
      path: file,
      body: { content: 'https://example.test', expectedMtimeMs: metadata.mtimeMs },
    });

    expect(saved.status).toBe(200);
    expect(await readFile(file, 'utf8')).toBe('https://example.test');
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o7777).toBe(0o674);
    expect((await readdir(root)).filter((name) => name.includes('.muxus-'))).toEqual([]);
  });

  it('rejects a save when the file changed after it was opened', async () => {
    const file = path.join(root, 'config.yaml');
    await writeFile(file, 'first');
    const { read, save } = captureHandlers();
    const opened = await invoke(read, { path: file });
    const originalMtime = (opened.body as { mtimeMs: number }).mtimeMs;
    await writeFile(file, 'external');
    await utimes(file, new Date(), new Date(originalMtime + 5_000));

    const response = await invoke(save, {
      path: file,
      body: { content: 'editor', expectedMtimeMs: originalMtime },
    });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'LOCAL_FILE_CHANGED' });
    expect(await readFile(file, 'utf8')).toBe('external');
  });

  it('rejects binary data, directories, and relative paths', async () => {
    const binary = path.join(root, 'binary.dat');
    await writeFile(binary, Buffer.from([0x61, 0x00, 0x62]));
    const { read } = captureHandlers();

    const binaryResponse = await invoke(read, { path: binary });
    const directoryResponse = await invoke(read, { path: root });
    const relativeResponse = await invoke(read, { path: 'notes.txt' });

    expect(binaryResponse.status).toBe(415);
    expect(directoryResponse.status).toBe(400);
    expect(relativeResponse.status).toBe(400);
  });

  it('says with a code why a file is not one for the editor', async () => {
    const binary = path.join(root, 'shot.png');
    const latin1 = path.join(root, 'latin1.txt');
    const large = path.join(root, 'big.log');
    await writeFile(binary, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));
    await writeFile(latin1, Buffer.from([0x63, 0x61, 0x66, 0xe9]));
    // Sparse: just over the most the editor opens.
    await writeFile(large, '');
    await truncate(large, 8 * 1024 * 1024 + 1);
    const { read } = captureHandlers();

    expect(await invoke(read, { path: binary })).toMatchObject({
      status: 415,
      body: { code: 'EDITOR_BINARY_FILE', message: 'this appears to be a binary file and cannot be opened as text' },
    });
    expect(await invoke(read, { path: latin1 })).toMatchObject({ status: 415, body: { code: 'EDITOR_NOT_UTF8' } });
    expect(await invoke(read, { path: large })).toMatchObject({
      status: 413,
      body: { code: 'EDITOR_FILE_TOO_LARGE' },
    });
    // A folder is not such a refusal: it carries no code of them.
    expect((await invoke(read, { path: root })).body).not.toHaveProperty('code');
  });

  it('stores a pasted clipboard image as an owner-only temporary file', async () => {
    const { clipboardImage } = captureHandlers();

    const response = await invoke(clipboardImage, {
      path: '',
      body: Readable.from([Buffer.from([0x89, 0x50]), Buffer.from([0x4e, 0x47])]),
    });

    expect(response.status).toBe(200);
    const stored = (response.body as { path: string }).path;
    expect(path.dirname(stored)).toBe(root);
    expect(path.basename(stored)).toMatch(/^muxus-paste-\d+-[a-f0-9]+\.png$/);
    expect([...(await readFile(stored))]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    if (process.platform !== 'win32') expect((await stat(stored)).mode & 0o7777).toBe(0o600);
  });

  it('rejects an oversized clipboard image without leaving a file behind', async () => {
    const { clipboardImage } = captureHandlers();
    const chunk = Buffer.alloc(1024 * 1024);

    const response = await invoke(clipboardImage, {
      path: '',
      body: Readable.from(Array.from({ length: 19 }, () => chunk)),
    });

    expect(response.status).toBe(413);
    expect(await readdir(root)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('refuses to follow a symbolic link', async () => {
    const target = path.join(root, 'target.txt');
    const link = path.join(root, 'link.txt');
    await writeFile(target, 'secret');
    await symlink(target, link);
    const { read } = captureHandlers();

    const response = await invoke(read, { path: link });

    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ code: 'LOCAL_EDITOR_SYMLINK' });
  });
});
