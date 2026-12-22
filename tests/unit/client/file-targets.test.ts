import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../client/src/api/http.js';
import { copiedPaths, deleteInTurn, deletionRoots, renamedPart } from '../../../client/src/components/files/file-targets.js';
import type { FileRow } from '../../../client/src/sftp-view.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

function row(key: string, type: FileRow['entry']['type'] = 'file'): FileRow {
  const parts = key.split('/');
  return {
    key,
    entry: { name: parts.at(-1)!, type, ...(type === 'link' ? { target: 'dir' } : {}) },
    depth: parts.length - 1,
    path: '/home/' + key,
  };
}

describe('file pane deletion targets', () => {
  it('keeps selection order and never removes a child twice, even if it was selected first', () => {
    const picked = [row('a/sub/report'), row('b'), row('a/sub', 'dir'), row('a', 'dir'), row('a2/report')];
    expect(deletionRoots(picked).map(({ key }) => key)).toEqual(['b', 'a', 'a2/report']);
  });

  it('treats a link to a folder like a folder and respects full path components', () => {
    const picked = [row('a/link/sub'), row('a/link', 'link'), row('b/link/sub'), row('a/links/sub')];
    expect(deletionRoots(picked).map(({ key }) => key)).toEqual(['a/link', 'b/link/sub', 'a/links/sub']);
  });

  it('preserves the previous pairwise result for overlapping selections', () => {
    const rows = ['a', 'aa', 'b/a'].flatMap((key) => [
      row(key, 'dir'), row(key + '/sub', 'dir'), row(key + '/sub/file'), row(key + '/sibling'),
    ]);
    for (let mask = 0; mask < 1 << rows.length; mask++) {
      const picked = rows.filter((_, n) => mask & (1 << n));
      const roots = picked.filter((candidate) =>
        !picked.some((other) => other.entry.type === 'dir' && candidate.key.startsWith(other.key + '/')),
      );
      expect(deletionRoots(picked)).toEqual(roots);
    }
  });
});

describe('copying paths', () => {
  it('puts one path on each line, spelled as on the system the files are on', () => {
    expect(copiedPaths([row('notes'), row('my files', 'dir')], false)).toBe('/home/notes\n/home/my files');
    expect(copiedPaths([{ path: '/C:/Users/me/my files' }, { path: '/D:' }], true)).toBe('C:\\Users\\me\\my files\nD:\\');
  });

  it('keeps the path of a place Windows has no path for', () => {
    expect(copiedPaths([{ path: '/wsl.localhost' }], true)).toBe('/wsl.localhost');
  });
});

describe('deleting what is selected', () => {
  /** The paths in the order their deletion began, and those that ran beside a folder's. */
  function host(refuse: string) {
    const log = { asked: [] as string[], besideFolder: [] as string[], underWay: new Set<string>() };
    const remove = async (path: string) => {
      log.asked.push(path);
      log.underWay.add(path);
      const folder = [...log.underWay].find((one) => one.endsWith('folder'));
      if (folder && log.underWay.size > 1) log.besideFolder.push(path);
      await new Promise((resolve) => setTimeout(resolve, 5));
      log.underWay.delete(path);
      if (path.endsWith(refuse)) throw new ApiError(500, 'Permission denied');
    };
    return { log, remove };
  }

  it('never asks twice for a folder, which would delete what it was stopped at', async () => {
    const rows = [row('a'), row('b'), row('c'), row('folder', 'dir'), row('d'), row('e')];
    const { log, remove } = host('folder');
    await expect(deleteInTurn(rows, remove)).rejects.toThrow('Permission denied');
    expect(log.asked).toEqual(['/home/a', '/home/b', '/home/c', '/home/folder']);
    expect(log.besideFolder).toEqual([]);
  });

  it('tries a file once more alone, as some devices manage one at a time', async () => {
    const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((key) => row(key));
    const { log, remove } = host('d');
    await expect(deleteInTurn(rows, remove)).rejects.toThrow('Permission denied');
    expect(log.asked.filter((path) => path === '/home/d')).toHaveLength(2);
    expect(log.asked).not.toContain('/home/h');
  });
});

describe('what Rename selects', () => {
  it('leaves the extension of a file alone', () => {
    expect(renamedPart(row('README.md').entry)).toBe('README');
    expect(renamedPart(row('backup.tar.gz').entry)).toBe('backup.tar');
  });

  it('takes the whole name of a folder, of a dotfile and of a file without an extension', () => {
    expect(renamedPart(row('release.d', 'dir').entry)).toBe('release.d');
    expect(renamedPart(row('current.d', 'link').entry)).toBe('current.d');
    expect(renamedPart(row('.bashrc').entry)).toBe('.bashrc');
    expect(renamedPart(row('Makefile').entry)).toBe('Makefile');
  });
});
