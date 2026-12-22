import { describe, expect, it } from 'vitest';
import { deleteTree } from '../../../server/src/routes/sftp-delete.js';
import type { FileClient } from '../../../server/src/ssh/engine.js';
import { denied, noSuchFile } from './sftp-routes.js';

const DIR = 0o040755;
const FILE = 0o100644;
const LINK = 0o120777;

/** A tree in memory that answers after a moment, as a host does, and keeps what is still there. */
function host(entries: Record<string, number>, refuse: (request: string, underWay: number) => unknown = () => undefined) {
  const tree = new Map(Object.entries(entries));
  const log = { requests: [] as string[], underWay: 0, most: 0, listing: 0, mostListing: 0 };
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
  const request = async <T>(name: string, answer: () => T): Promise<T> => {
    log.requests.push(name);
    log.underWay++;
    log.most = Math.max(log.most, log.underWay);
    if (name.startsWith('list')) log.mostListing = Math.max(log.mostListing, ++log.listing);
    const refused = refuse(name, log.underWay);
    await new Promise((resolve) => setImmediate(resolve));
    log.underWay--;
    if (name.startsWith('list')) log.listing--;
    if (refused) throw refused;
    return answer();
  };
  const inside = Map.groupBy(tree.keys(), parentOf);
  const children = (dir: string) => (inside.get(dir) ?? []).filter((path) => tree.has(path));
  const sftp = {
    readdir: (dir: string) =>
      request(`list ${dir}`, () => {
        if (tree.get(dir) !== DIR) throw noSuchFile();
        return [
          { filename: '.', attrs: { mode: DIR } },
          { filename: '..', attrs: { mode: DIR } },
          ...children(dir).map((path) => ({ filename: path.slice(dir.length + 1), attrs: { mode: tree.get(path) } })),
        ];
      }),
    unlink: (path: string) =>
      request(`unlink ${path}`, () => {
        if (!tree.has(path) || tree.get(path) === DIR) throw noSuchFile();
        tree.delete(path);
      }),
    rmdir: (path: string) =>
      request(`rmdir ${path}`, () => {
        if (children(path).length > 0) throw new Error('not empty');
        tree.delete(path);
      }),
  } as unknown as FileClient;
  return { sftp, tree, log };
}

function files(dir: string, count: number): Record<string, number> {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`${dir}/f${index}`, FILE]));
}

describe('deleting a folder', () => {
  it('removes everything, several at a time, children before their folder', async () => {
    const { sftp, tree, log } = host({
      '/srv': DIR, '/srv/old': DIR, ...files('/srv/old', 50),
      '/srv/old/a': DIR, ...files('/srv/old/a', 30), '/srv/old/a/b': DIR, '/srv/old/a/b/c': DIR, '/srv/old/empty': DIR,
    });
    await deleteTree(sftp, '/srv/old');
    expect([...tree.keys()]).toEqual(['/srv']);
    expect(log.most).toBeGreaterThan(8);
    expect(log.most).toBeLessThanOrEqual(32);
  });

  it('walks a few branches of a wide or deep tree at once', async () => {
    const entries: Record<string, number> = { '/old': DIR };
    for (let index = 0; index < 20; index++) Object.assign(entries, { [`/old/d${index}`]: DIR, [`/old/d${index}/e`]: DIR, [`/old/d${index}/e/f`]: FILE });
    const { sftp, tree, log } = host(entries);
    await deleteTree(sftp, '/old');
    expect(tree.size).toBe(0);
    expect(log.mostListing).toBeGreaterThan(1);
    expect(log.mostListing).toBeLessThanOrEqual(4);
  });

  it('removes links without following them', async () => {
    const { sftp, tree, log } = host({ '/srv': DIR, ...files('/srv', 2), '/old': DIR, '/old/current': LINK });
    await deleteTree(sftp, '/old');
    expect([...tree.keys()]).toEqual(['/srv', '/srv/f0', '/srv/f1']);
    expect(log.requests).toEqual(['list /old', 'unlink /old/current', 'rmdir /old']);
  });

  it('removes 10,000 entries and refuses more, so that a second try goes on', async () => {
    const within = host({ '/old': DIR, '/old/a': DIR, ...files('/old/a', 9_999) });
    await deleteTree(within.sftp, '/old');
    expect(within.tree.size).toBe(0);

    const beyond = host({ '/old': DIR, '/old/a': DIR, ...files('/old/a', 10_004) });
    await expect(deleteTree(beyond.sftp, '/old')).rejects.toMatchObject({
      status: 400,
      message: 'refusing to delete more than 10000 entries',
    });
    // The folder counts, and stays with what is left in it.
    expect(beyond.log.requests.filter((request) => request.startsWith('unlink'))).toHaveLength(9_999);
    expect(beyond.log.requests.some((request) => request.startsWith('rmdir'))).toBe(false);
    expect(beyond.tree.size).toBe(7);
    await deleteTree(beyond.sftp, '/old');
    expect(beyond.tree.size).toBe(0);
  });

  it('gets on with a tree of more folders than it may delete', async () => {
    const entries: Record<string, number> = { '/old': DIR };
    for (let index = 0; index < 10_100; index++) entries[`/old/d${index}`] = DIR;
    const { sftp, tree } = host(entries);
    await expect(deleteTree(sftp, '/old')).rejects.toThrow('refusing to delete');
    expect(tree.size).toBe(101);
  });

  it('stops at an error, once the requests under way are answered, and keeps the folders above it', async () => {
    const error = denied();
    const { sftp, tree, log } = host(
      { '/old': DIR, ...files('/old', 200), '/old/z': DIR },
      (request) => (request === 'unlink /old/f3' ? error : undefined),
    );
    await expect(deleteTree(sftp, '/old')).rejects.toBe(error);
    expect(log.underWay).toBe(0);
    expect(tree.has('/old')).toBe(true);
    expect(tree.has('/old/f3')).toBe(true);
    expect(tree.has('/old/f199')).toBe(true);
    const settled = log.requests.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log.requests).toHaveLength(settled);
  });

  it('reports a folder that cannot be listed or removed', async () => {
    await expect(deleteTree(host({}).sftp, '/old')).rejects.toMatchObject({ detail: 2 });
    const busy = host({ '/old': DIR, '/old/a': DIR }, (request) => (request === 'rmdir /old/a' ? denied() : undefined));
    await expect(deleteTree(busy.sftp, '/old')).rejects.toMatchObject({ detail: 3 });
    expect([...busy.tree.keys()]).toEqual(['/old', '/old/a']);
  });

  it('works on a server that answers one request at a time, and stops trying more', async () => {
    const { sftp, tree, log } = host(
      { '/old': DIR, ...files('/old', 100), '/old/a': DIR, '/old/b': DIR, ...files('/old/b', 20) },
      (_request, underWay) => (underWay > 1 ? new Error('busy') : undefined),
    );
    await deleteTree(sftp, '/old');
    expect(tree.size).toBe(0);
    // Each entry once, and the ones that were first sent together once more.
    expect(log.requests.length).toBeLessThan(126 + 40);
  });
});
