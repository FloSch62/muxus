import { describe, expect, it } from 'vitest';
import type { SftpEntry } from '@muxus/shared';
import { DEFAULT_SFTP_SORT } from '../../../client/src/sftp-sort.js';
import {
  expandedFolderPaths,
  fileRows,
  gridColumns,
  isFileBrowserView,
  movedCursor,
  rowParentPath,
  typeAheadIndex,
  windowRange,
} from '../../../client/src/sftp-view.js';

const dir = (name: string): SftpEntry => ({ name, type: 'dir' });
const file = (name: string, size = 1): SftpEntry => ({ name, type: 'file', size });

const HOME = [file('notes.txt'), dir('logs'), file('.profile'), dir('conf'), file('Build.log')];
const options = { sort: DEFAULT_SFTP_SORT, showHidden: false, filter: '' };
const keys = (rows: ReturnType<typeof fileRows>) => rows.map((row) => row.key);

describe('the rows a view shows', () => {
  it('lists a folder sorted, without dotfiles unless they are asked for', () => {
    expect(keys(fileRows('/home/me', HOME, options))).toEqual(['conf', 'logs', 'Build.log', 'notes.txt']);
    expect(keys(fileRows('/home/me', HOME, { ...options, showHidden: true }))).toContain('.profile');
  });

  it('gives every row its whole path and the folder it is in', () => {
    const [conf] = fileRows('/home/me', HOME, options);
    expect(conf).toMatchObject({ key: 'conf', path: '/home/me/conf', depth: 0 });
    expect(rowParentPath(conf!)).toBe('/home/me');
    expect(rowParentPath({ path: '/etc' })).toBe('/');
  });

  it('keeps the names containing the filter, whatever their case', () => {
    expect(keys(fileRows('/home/me', HOME, { ...options, filter: ' LOG ' }))).toEqual(['logs', 'Build.log']);
  });

  it('follows an opened folder with what it holds, one level in', () => {
    const rows = fileRows('/home/me', HOME, {
      ...options,
      expanded: new Set(['logs', 'logs/nginx']),
      children: (key) =>
        key === 'logs' ? [file('error.log'), dir('nginx')] : key === 'logs/nginx' ? [file('access.log')] : undefined,
    });

    expect(rows.map((row) => [row.key, row.depth])).toEqual([
      ['conf', 0],
      ['logs', 0],
      ['logs/nginx', 1],
      ['logs/nginx/access.log', 2],
      ['logs/error.log', 1],
      ['Build.log', 0],
      ['notes.txt', 0],
    ]);
    expect(rows[3]!.path).toBe('/home/me/logs/nginx/access.log');
    expect(rows[1]).toMatchObject({ expanded: true });
    expect(rows[1]!.loading).toBeUndefined();
  });

  it('marks an opened folder as loading until it is listed', () => {
    const rows = fileRows('/home/me', HOME, { ...options, expanded: new Set(['conf']), children: () => undefined });
    expect(rows[0]).toMatchObject({ key: 'conf', expanded: true, loading: true });
  });

  it('never opens a file, even one named as opened', () => {
    const rows = fileRows('/home/me', HOME, { ...options, expanded: new Set(['notes.txt']), children: () => [] });
    expect(rows.find((row) => row.key === 'notes.txt')!.expanded).toBeUndefined();
  });

  it('opens a link that leads to a folder', () => {
    const rows = fileRows('/srv', [{ name: 'current', type: 'link', target: 'dir' }], {
      ...options,
      expanded: new Set(['current']),
      children: () => [file('index.html')],
    });
    expect(keys(rows)).toEqual(['current', 'current/index.html']);
  });

  it('keeps a folder that matches nothing while something inside it matches', () => {
    const rows = fileRows('/home/me', HOME, {
      ...options,
      filter: 'access',
      expanded: new Set(['logs']),
      children: () => [file('access.log'), file('error.log')],
    });
    expect(keys(rows)).toEqual(['logs', 'logs/access.log']);
  });
});

describe('the folders the tree lists', () => {
  it('are the opened ones whose parents are all open', () => {
    const expanded = new Set(['logs', 'logs/nginx', 'conf/ssl', 'a/b/c', 'a', 'a/b']);
    expect(expandedFolderPaths('/srv', expanded)).toEqual([
      { key: 'a', path: '/srv/a' },
      { key: 'a/b', path: '/srv/a/b' },
      { key: 'a/b/c', path: '/srv/a/b/c' },
      { key: 'logs', path: '/srv/logs' },
      { key: 'logs/nginx', path: '/srv/logs/nginx' },
    ]);
  });
});

describe('the lines kept mounted', () => {
  it('are those in view and a few either side', () => {
    expect(windowRange(0, 260, 1000, 26, 5)).toEqual({ start: 0, end: 16 });
    expect(windowRange(2600, 260, 1000, 26, 5)).toEqual({ start: 95, end: 116 });
  });

  it('stop at the last line', () => {
    expect(windowRange(26_000, 260, 1000, 26, 5)).toEqual({ start: 995, end: 1000 });
    expect(windowRange(999_999, 260, 10, 26, 5)).toEqual({ start: 10, end: 10 });
  });

  it('are none for an empty folder or before the listing has a size', () => {
    expect(windowRange(0, 260, 0, 26, 5)).toEqual({ start: 0, end: 0 });
    expect(windowRange(0, 0, 100, 26, 0)).toEqual({ start: 0, end: 1 });
    expect(windowRange(0, 260, 100, 0, 5)).toEqual({ start: 0, end: 0 });
  });
});

describe('the grid', () => {
  it('fits as many cells as the width has room for, and always one', () => {
    expect(gridColumns(300, 84)).toBe(3);
    expect(gridColumns(1380, 132)).toBe(10);
    expect(gridColumns(40, 84)).toBe(1);
  });
});

describe('moving through the entries with the keyboard', () => {
  it('goes a row at a time in a list', () => {
    expect(movedCursor(3, 10, 'ArrowDown', 1, 5)).toBe(4);
    expect(movedCursor(3, 10, 'ArrowUp', 1, 5)).toBe(2);
    expect(movedCursor(9, 10, 'ArrowDown', 1, 5)).toBe(9);
    expect(movedCursor(0, 10, 'ArrowUp', 1, 5)).toBe(0);
  });

  it('goes a page at a time, and to either end', () => {
    expect(movedCursor(1, 100, 'PageDown', 1, 20)).toBe(21);
    expect(movedCursor(95, 100, 'PageDown', 1, 20)).toBe(99);
    expect(movedCursor(5, 100, 'PageUp', 1, 20)).toBe(0);
    expect(movedCursor(50, 100, 'Home', 1, 20)).toBe(0);
    expect(movedCursor(50, 100, 'End', 1, 20)).toBe(99);
  });

  it('leaves left and right to the tree in a list', () => {
    expect(movedCursor(3, 10, 'ArrowRight', 1, 5)).toBeUndefined();
    expect(movedCursor(3, 10, 'ArrowLeft', 1, 5)).toBeUndefined();
  });

  it('moves by cell and by line in a grid', () => {
    expect(movedCursor(5, 10, 'ArrowRight', 4, 3)).toBe(6);
    expect(movedCursor(5, 10, 'ArrowLeft', 4, 3)).toBe(4);
    expect(movedCursor(5, 10, 'ArrowDown', 4, 3)).toBe(9);
    expect(movedCursor(5, 10, 'ArrowUp', 4, 3)).toBe(1);
  });

  it('stays put in a grid when no cell is above or below', () => {
    // Ten cells, four to a line: the last line holds two.
    expect(movedCursor(7, 10, 'ArrowDown', 4, 3)).toBe(7);
    expect(movedCursor(2, 10, 'ArrowUp', 4, 3)).toBe(2);
  });

  it('starts at the first entry, or at the last when going up', () => {
    expect(movedCursor(-1, 10, 'ArrowDown', 1, 5)).toBe(0);
    expect(movedCursor(-1, 10, 'ArrowUp', 1, 5)).toBe(9);
    expect(movedCursor(-1, 10, 'ArrowRight', 4, 5)).toBe(0);
  });

  it('ignores other keys and an empty folder', () => {
    expect(movedCursor(3, 10, 'a', 1, 5)).toBeUndefined();
    expect(movedCursor(-1, 0, 'ArrowDown', 1, 5)).toBeUndefined();
  });
});

describe('typing a name', () => {
  const names = ['conf', 'logs', 'Build.log', 'backup.tar', 'notes.txt'];

  it('finds the next entry starting with what was typed, ignoring case', () => {
    expect(typeAheadIndex(names, 'b', 0)).toBe(2);
    expect(typeAheadIndex(names, 'B', 3)).toBe(3);
    expect(typeAheadIndex(names, 'ba', 0)).toBe(3);
  });

  it('wraps round to the top', () => {
    expect(typeAheadIndex(names, 'c', 3)).toBe(0);
  });

  it('finds nothing for a name that is not there', () => {
    expect(typeAheadIndex(names, 'zz', 0)).toBe(-1);
    expect(typeAheadIndex(names, '', 0)).toBe(-1);
    expect(typeAheadIndex([], 'a', 0)).toBe(-1);
  });
});

describe('a stored view', () => {
  it('is one of the four', () => {
    expect(isFileBrowserView('tree')).toBe(true);
    expect(isFileBrowserView('large-icons')).toBe(true);
    expect(isFileBrowserView('list')).toBe(false);
    expect(isFileBrowserView(undefined)).toBe(false);
  });
});
