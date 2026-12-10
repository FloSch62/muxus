import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SftpCopyEvent, SftpListResponse } from '@muxus/shared';
import { localBrowserPath } from '../../../shared/src/local-files.js';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';
import { LocalFileClient } from '../../../server/src/local/local-files.js';

const WINDOWS = process.platform === 'win32';
const TOKEN = 'local-file-browser-test';
const authorization = { authorization: `Bearer ${TOKEN}` };

let root: string;
/** `root` as the file browser writes it. */
let here: string;

beforeEach(async () => {
  // The real path: a temp folder is often reached through a link, and a listing names where it leads.
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'muxus-local-browser-')));
  here = localBrowserPath(root, WINDOWS)!;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const statusOf = (work: Promise<unknown>) =>
  work.then(
    () => 'ok',
    (error: { code?: string; detail?: number; message: string }) => `${error.code}:${error.detail}:${error.message}`,
  );

describe("this computer's files as an SFTP session sees them", () => {
  it('lists a folder with what each entry is, its size and its time', async () => {
    await writeFile(path.join(root, 'notes.txt'), 'hello');
    await mkdir(path.join(root, 'logs'));
    const client = new LocalFileClient();

    const entries = await client.readdir(here);

    const byName = new Map(entries.map((entry) => [entry.filename, entry.attrs]));
    expect([...byName.keys()].toSorted()).toEqual(['logs', 'notes.txt']);
    expect(byName.get('notes.txt')!.isFile()).toBe(true);
    expect(byName.get('notes.txt')!.size).toBe(5);
    expect(byName.get('logs')!.isDirectory()).toBe(true);
    // Whole seconds, as a server reports them.
    expect(Number.isInteger(byName.get('notes.txt')!.mtime)).toBe(true);
    expect(byName.get('notes.txt')!.mtime).toBeGreaterThan(1_700_000_000);
  });

  it('starts in the home folder', async () => {
    const client = new LocalFileClient(WINDOWS, root);

    expect(await client.realpath('.')).toBe(here);
  });

  it('answers with the statuses a server gives', async () => {
    await writeFile(path.join(root, 'taken.txt'), 'a');
    await writeFile(path.join(root, 'moved.txt'), 'b');
    const client = new LocalFileClient();

    expect(await statusOf(client.stat(`${here}/missing.txt`))).toBe('SFTP_STATUS:2:No such file');
    expect(await statusOf(client.readdir(`${here}/taken.txt`))).toBe('SFTP_STATUS:4:Not a folder');
    expect(await statusOf(client.mkdir(`${here}/taken.txt`))).toBe(
      'SFTP_STATUS:4:A file or folder of that name already exists',
    );
    expect(await statusOf(client.stat(`${here}/nul\0l`))).toBe('SFTP_STATUS:2:No such file');
  });

  it('never replaces a file by renaming another onto it', async () => {
    await writeFile(path.join(root, 'taken.txt'), 'kept');
    await writeFile(path.join(root, 'moved.txt'), 'other');
    const client = new LocalFileClient();

    expect(await statusOf(client.rename(`${here}/moved.txt`, `${here}/taken.txt`))).toBe(
      'SFTP_STATUS:4:A file or folder of that name already exists',
    );
    expect(await readFile(path.join(root, 'taken.txt'), 'utf8')).toBe('kept');

    await client.posixRename(`${here}/moved.txt`, `${here}/taken.txt`);
    expect(await readFile(path.join(root, 'taken.txt'), 'utf8')).toBe('other');
  });

  it('reads and writes through handles', async () => {
    const client = new LocalFileClient();
    const written = await client.open(`${here}/data.bin`, 'wx', 0o600);
    await new Promise<void>((resolve, reject) => {
      const stream = client.createWriteStream(written);
      stream.once('error', reject);
      stream.once('close', resolve);
      stream.end(Buffer.from('0123456789'));
    });

    const handle = await client.open(`${here}/data.bin`, 'r');
    expect((await client.fstat(handle)).size).toBe(10);
    expect((await client.read(handle, 4, 3))?.toString()).toBe('456');
    expect(await client.read(handle, 10, 3)).toBeUndefined();
    await client.closeHandle(handle);
    // Closing twice is harmless, and a closed handle is no longer usable.
    await client.closeHandle(handle);
    expect(await statusOf(client.fstat(handle))).toBe('SFTP_STATUS:4:The file is no longer open');
  });

  it('has one root above the drives on Windows', async () => {
    const client = new LocalFileClient(true, 'C:\\Users\\me');

    expect(await client.realpath('/')).toBe('/');
    expect((await client.stat('/')).isDirectory()).toBe(true);
    // Not a drive, so not a place on a Windows computer.
    expect(await statusOf(client.stat('/Users/me'))).toBe('SFTP_STATUS:2:No such file');
  });
});

describe("the file routes on this computer's files", () => {
  async function app() {
    const built = await buildApp(
      resolveConfig({
        token: TOKEN,
        databasePath: ':memory:',
        openBrowser: false,
        prettyLogs: false,
        staticRoot: '/path/that/does/not/exist',
      }),
    );
    const post = (route: string, body: unknown) =>
      built.app.inject({ method: 'POST', url: `/api/sftp/${route}`, headers: authorization, payload: body as object });
    const copy = async (connId: string, body: unknown) => {
      const response = await post(`${connId}/copy`, body);
      const events =
        response.statusCode === 200
          ? response.body
              .split('\n')
              .filter(Boolean)
              .map((line) => JSON.parse(line) as SftpCopyEvent)
          : [];
      return { response, events };
    };
    return { ...built, post, copy };
  }

  it('are behind the API token', async () => {
    const { app: server } = await app();
    try {
      const response = await server.inject({
        method: 'GET',
        url: `/api/sftp/local/list?path=${encodeURIComponent(here)}`,
      });

      expect(response.statusCode).toBe(401);
    } finally {
      await server.close();
    }
  });

  it('list a folder, saying what each link leads to', async () => {
    await writeFile(path.join(root, 'notes.txt'), 'hello');
    await mkdir(path.join(root, 'logs'));
    // Making a link needs a privilege on Windows.
    if (!WINDOWS) {
      await symlink(path.join(root, 'logs'), path.join(root, 'to-logs'));
      await symlink(path.join(root, 'notes.txt'), path.join(root, 'to-notes'));
      await symlink(path.join(root, 'nowhere'), path.join(root, 'broken'));
    }
    const { app: server } = await app();
    try {
      const response = await server.inject({
        method: 'GET',
        url: `/api/sftp/local/list?path=${encodeURIComponent(here)}`,
        headers: authorization,
      });

      expect(response.statusCode).toBe(200);
      const listing = response.json<SftpListResponse>();
      expect(listing.path).toBe(here);
      const byName = new Map(listing.entries.map((entry) => [entry.name, entry]));
      expect(byName.get('notes.txt')).toMatchObject({ type: 'file', size: 5 });
      expect(byName.get('logs')).toMatchObject({ type: 'dir' });
      // A file of this computer is opened in place, never dragged out to download.
      expect(listing.entries.every((entry) => entry.downloadTicket === undefined)).toBe(true);
      if (!WINDOWS) {
        expect(byName.get('to-logs')).toMatchObject({ type: 'link', target: 'dir' });
        expect(byName.get('to-notes')).toMatchObject({ type: 'link', target: 'file' });
        expect(byName.get('broken')).toMatchObject({ type: 'link' });
        expect(byName.get('broken')!.target).toBeUndefined();
      }
    } finally {
      await server.close();
    }
  });

  it('answer a folder that is not there like a remote one', async () => {
    const { app: server } = await app();
    try {
      const response = await server.inject({
        method: 'GET',
        url: `/api/sftp/local/list?path=${encodeURIComponent(`${here}/missing`)}`,
        headers: authorization,
      });

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.json()).toMatchObject({ message: 'No such file' });
    } finally {
      await server.close();
    }
  });

  it('create, rename and delete', async () => {
    const { app: server, post } = await app();
    try {
      const made = await post(`local/mkdir?path=${encodeURIComponent(`${here}/a/b/c`)}`, { recursive: true });
      expect(made.statusCode).toBe(200);
      await writeFile(path.join(root, 'a', 'b', 'c', 'deep.txt'), 'x');

      const renamed = await post('local/rename', { from: `${here}/a`, to: `${here}/z` });
      expect(renamed.statusCode).toBe(200);
      expect(await readFile(path.join(root, 'z', 'b', 'c', 'deep.txt'), 'utf8')).toBe('x');

      const removed = await post(`local/delete?path=${encodeURIComponent(`${here}/z`)}`, {});
      expect(removed.statusCode).toBe(200);
      expect(await readdir(root)).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it('copy a file, reporting its progress and then that it is done', async () => {
    const bytes = Buffer.alloc(3 * 1024 * 1024, 'muxus');
    await writeFile(path.join(root, 'source.bin'), bytes);
    await mkdir(path.join(root, 'out'));
    const { app: server, copy } = await app();
    try {
      const { response, events } = await copy('local', {
        from: { connId: 'local', path: `${here}/source.bin` },
        path: `${here}/out/copy.bin`,
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('application/x-ndjson');
      expect(events.at(-1)).toEqual({ done: true });
      expect(events.at(-2)).toEqual({ loaded: bytes.length, total: bytes.length });
      expect((await readFile(path.join(root, 'out', 'copy.bin'))).equals(bytes)).toBe(true);
      // Written beside the file under another name, and nothing of that is left.
      expect(await readdir(path.join(root, 'out'))).toEqual(['copy.bin']);
    } finally {
      await server.close();
    }
  });

  it('keep an existing file until told to replace it', async () => {
    await writeFile(path.join(root, 'new.txt'), 'new');
    await writeFile(path.join(root, 'old.txt'), 'old');
    const { app: server, copy } = await app();
    const request = { from: { connId: 'local', path: `${here}/new.txt` }, path: `${here}/old.txt` };
    try {
      const refused = await copy('local', request);
      expect(refused.response.statusCode).toBe(409);
      expect(refused.response.json()).toMatchObject({ code: 'SFTP_DESTINATION_EXISTS' });
      expect(await readFile(path.join(root, 'old.txt'), 'utf8')).toBe('old');

      const replaced = await copy('local', { ...request, overwrite: true });
      expect(replaced.events.at(-1)).toEqual({ done: true });
      expect(await readFile(path.join(root, 'old.txt'), 'utf8')).toBe('new');
    } finally {
      await server.close();
    }
  });

  it('refuse what is not a copy of one file onto another', async () => {
    await writeFile(path.join(root, 'a.txt'), 'a');
    await mkdir(path.join(root, 'folder'));
    const { app: server, copy } = await app();
    const code = async (body: unknown) => {
      const { response } = await copy('local', body);
      return [response.statusCode, response.json<{ code?: string }>().code];
    };
    try {
      expect(await code({ from: { connId: 'local', path: `${here}/folder` }, path: `${here}/b` })).toEqual([
        400,
        'SFTP_NOT_A_FILE',
      ]);
      expect(await code({ from: { connId: 'local', path: `${here}/a.txt` }, path: `${here}/folder` })).toEqual([
        409,
        'SFTP_DESTINATION_IS_DIRECTORY',
      ]);
      // Replacing a file with itself would empty it.
      expect(
        await code({ from: { connId: 'local', path: `${here}/a.txt` }, path: `${here}/a.txt`, overwrite: true }),
      ).toEqual([409, 'SFTP_SAME_FILE']);
      expect(await readFile(path.join(root, 'a.txt'), 'utf8')).toBe('a');
      expect((await copy('local', { path: `${here}/b` })).response.statusCode).toBe(400);
      expect(
        (await copy('local', { from: { connId: 'gone', path: '/a' }, path: `${here}/b` })).response.statusCode,
      ).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('copy between this computer and a session, and let the session go afterwards', async () => {
    await mkdir(path.join(root, 'local'));
    await mkdir(path.join(root, 'remote'));
    await writeFile(path.join(root, 'local', 'up.txt'), 'going up');
    await writeFile(path.join(root, 'remote', 'down.txt'), 'coming down');
    const { app: server, ctx, copy } = await app();
    const release = vi.fn();
    // A session whose files happen to be a folder here.
    vi.spyOn(ctx.systemOpenSsh, 'acquire').mockImplementation((connId: string) =>
      connId === 'connection-1'
        ? ({
            connection: { id: 'connection-1', muxKey: 'deploy@web-01:22', sftp: async () => new LocalFileClient() },
            release,
          } as never)
        : undefined,
    );
    try {
      const up = await copy('connection-1', {
        from: { connId: 'local', path: `${here}/local/up.txt` },
        path: `${here}/remote/up.txt`,
      });
      expect(up.events.at(-1)).toEqual({ done: true });
      expect(await readFile(path.join(root, 'remote', 'up.txt'), 'utf8')).toBe('going up');
      expect(release).toHaveBeenCalledTimes(1);

      const down = await copy('local', {
        from: { connId: 'connection-1', path: `${here}/remote/down.txt` },
        path: `${here}/local/down.txt`,
      });
      expect(down.events.at(-1)).toEqual({ done: true });
      expect(await readFile(path.join(root, 'local', 'down.txt'), 'utf8')).toBe('coming down');
      expect(release).toHaveBeenCalledTimes(2);
    } finally {
      await server.close();
    }
  });

  it.skipIf(WINDOWS)('give a new copy the permissions of its source', async () => {
    await writeFile(path.join(root, 'run.sh'), '#!/bin/sh\n', { mode: 0o700 });
    const { app: server, copy } = await app();
    try {
      await copy('local', { from: { connId: 'local', path: `${here}/run.sh` }, path: `${here}/copy.sh` });

      // What was asked for, narrowed by the umask as for any new file.
      const expected = 0o700 & ~process.umask();
      expect((await stat(path.join(root, 'copy.sh'))).mode & 0o777).toBe(expected);
    } finally {
      await server.close();
    }
  });
});
