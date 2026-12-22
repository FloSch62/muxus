import { describe, expect, it, vi } from 'vitest';
import { captureFolderHandlers, denied, invoke, noSuchFile } from './sftp-routes.js';

const attrs = (kind: 'dir' | 'link' | 'file') => ({
  mode: { dir: 0o040755, link: 0o120777, file: 0o100644 }[kind],
  isDirectory: () => kind === 'dir',
  isSymbolicLink: () => kind === 'link',
});

describe('listing a folder', () => {
  const entry = { filename: 'app.log', longname: '', attrs: attrs('link') };

  it('asks for the real path and the content at once', async () => {
    const asked: string[] = [];
    const { list } = captureFolderHandlers({
      realpath: async (path: string) => (asked.push(`realpath ${path}`), await new Promise((resolve) => setTimeout(resolve, 5)), '/srv/v2'),
      readdir: async (path: string) => (asked.push(`readdir ${path}`), [entry]),
      stat: async () => attrs('file'),
    });
    const { result } = await invoke(list, { path: '/srv/current' });
    expect(asked.toSorted()).toEqual(['readdir /srv/current', 'realpath /srv/current']);
    expect(result).toMatchObject({ path: '/srv/v2', entries: [{ name: 'app.log', type: 'link', target: 'file' }] });
  });

  it('reads the real path on a server that takes no other', async () => {
    const readdir = vi.fn(async (path: string) => {
      if (path === '.') throw new Error('bad path');
      return [entry];
    });
    const { list } = captureFolderHandlers({ realpath: async () => '/flash', readdir, stat: async () => attrs('file') });
    expect((await invoke(list, { path: '.' })).result).toMatchObject({ path: '/flash' });
    expect(readdir.mock.calls).toEqual([['.'], ['/flash']]);
  });

  it('reports a folder that is missing or may not be read', async () => {
    const missing = captureFolderHandlers({
      realpath: () => Promise.reject(noSuchFile()),
      readdir: () => Promise.reject(denied()),
    });
    expect((await invoke(missing.list, { path: '/gone' })).body).toMatchObject({ message: 'No such file' });
    const closed = captureFolderHandlers({ realpath: async (path: string) => path, readdir: () => Promise.reject(denied()) });
    expect((await invoke(closed.list, { path: '/root' })).body).toMatchObject({ message: 'Permission denied' });
  });
});

describe('creating a folder path', () => {
  function remote(entries: Record<string, 'dir' | 'link' | 'file'>) {
    const tree = new Map(Object.entries(entries));
    const mkdir = vi.fn(async (path: string) => {
      const parent = path.slice(0, path.lastIndexOf('/'));
      if (tree.has(path) || (parent && tree.get(parent) === undefined)) throw denied();
      tree.set(path, 'dir');
    });
    const lstat = vi.fn(async (path: string) => {
      const kind = tree.get(path);
      if (!kind) throw noSuchFile();
      return attrs(kind);
    });
    const create = (path: string) => invoke(captureFolderHandlers({ mkdir, lstat }).mkdir, { path }, { recursive: true } as never);
    return { tree, mkdir, lstat, create };
  }

  it('creates only what is missing, parents first', async () => {
    const { create, mkdir } = remote({ '/srv': 'dir', '/srv/app': 'dir' });
    expect((await create('/srv/app/site/css')).result).toEqual({ ok: true });
    expect(mkdir.mock.calls).toEqual([['/srv/app/site'], ['/srv/app/site/css']]);
    expect((await create('/srv/app/site')).result).toEqual({ ok: true });
    expect(mkdir).toHaveBeenCalledTimes(2);
  });

  it('refuses to go through a link or a file', async () => {
    for (const kind of ['link', 'file'] as const) {
      const { create, tree } = remote({ '/srv': 'dir', '/srv/site': kind });
      expect((await create('/srv/site/css')).status).toBe(500);
      expect([...tree.keys()]).toEqual(['/srv', '/srv/site']);
    }
  });

  it('accepts a folder that somebody else creates meanwhile', async () => {
    const { create, tree, mkdir } = remote({ '/srv': 'dir' });
    mkdir.mockImplementationOnce(async (path) => {
      tree.set(path, 'dir');
      throw denied();
    });
    expect((await create('/srv/a/b')).result).toEqual({ ok: true });
    expect([...tree.keys()]).toEqual(['/srv', '/srv/a', '/srv/a/b']);
  });
});
