import { describe, expect, it } from 'vitest';
import type { SftpEntry } from '@muxus/shared';
import {
  emptySftpListingLabel,
  filesListLabel,
  isFileEntry,
  isFolderEntry,
  joinRemotePath,
  startingSftpPlace,
  visibleSftpEntries,
} from '../../../client/src/sftp-panel-state.js';

describe('SFTP panel state', () => {
  it('starts at the terminal directory only while following is enabled', () => {
    expect(startingSftpPlace('.', '/srv/project', true)).toEqual({
      path: '/srv/project',
      followedPath: '/srv/project',
    });
    expect(startingSftpPlace('.', '/srv/project', false)).toEqual({ path: '.' });
  });

  it('falls back to the requested initial path before a terminal directory is reported', () => {
    expect(startingSftpPlace('/uploads', undefined, true)).toEqual({ path: '/uploads' });
  });

  it('opens where it was left while it does not follow the terminal', () => {
    const left = { path: '/var/log', expanded: ['/var/log/nginx'] };
    expect(startingSftpPlace('.', '/srv/project', false, left)).toBe(left);
    expect(startingSftpPlace('.', undefined, false, left)).toBe(left);
  });

  it('opens where it was left while the terminal it follows has not moved', () => {
    const left = { path: '/var/log', followedPath: '/srv/project' };
    expect(startingSftpPlace('.', '/srv/project', true, left)).toBe(left);
    // A session that is back from a lost connection has not reported its folder yet.
    expect(startingSftpPlace('.', undefined, true, left)).toBe(left);
  });

  it('goes to the terminal it follows when that has moved meanwhile', () => {
    const left = { path: '/var/log', followedPath: '/srv/project' };
    expect(startingSftpPlace('.', '/etc', true, left)).toEqual({ path: '/etc', followedPath: '/etc' });
  });
});

const entry = (name: string, type: SftpEntry['type'] = 'file'): SftpEntry => ({ name, type });
const listing = [
  entry('.ssh', 'dir'),
  entry('logs', 'dir'),
  entry('.bashrc'),
  entry('Report.TXT'),
  entry('notes.txt'),
];

describe('visible SFTP entries', () => {
  const names = (entries: readonly SftpEntry[]) => entries.map((candidate) => candidate.name);

  it('lists every entry, dotfiles included, by default', () => {
    expect(visibleSftpEntries(listing, true, '')).toEqual(listing);
  });

  it('leaves out names starting with a dot while hidden files are hidden', () => {
    expect(names(visibleSftpEntries(listing, false, ''))).toEqual(['logs', 'Report.TXT', 'notes.txt']);
  });

  it('keeps names containing the filter, ignoring case, in listing order', () => {
    expect(names(visibleSftpEntries(listing, true, 'TXT'))).toEqual(['Report.TXT', 'notes.txt']);
    expect(names(visibleSftpEntries(listing, true, ' rep '))).toEqual(['Report.TXT']);
  });

  it('filters only the entries on show', () => {
    expect(visibleSftpEntries(listing, false, 'bash')).toEqual([]);
    expect(names(visibleSftpEntries(listing, true, 'bash'))).toEqual(['.bashrc']);
  });
});

describe('empty SFTP listing label', () => {
  it('tells an empty folder from a filter that matches nothing', () => {
    expect(emptySftpListingLabel([], '')).toBe('Empty directory');
    expect(emptySftpListingLabel([], 'log')).toBe('Empty directory');
    expect(emptySftpListingLabel(listing, 'zzz')).toBe('No files match');
  });

  it('says when only hidden files are left, or only hidden files match', () => {
    expect(emptySftpListingLabel([entry('.ssh', 'dir'), entry('.bashrc')], ' ')).toBe('Only hidden files');
    expect(emptySftpListingLabel(listing, 'BASH')).toBe('Only hidden files match');
  });
});

describe('what an entry opens as', () => {
  it('is a folder for a folder and for a link that leads to one', () => {
    expect(isFolderEntry({ type: 'dir' })).toBe(true);
    expect(isFolderEntry({ type: 'link', target: 'dir' })).toBe(true);
    expect(isFolderEntry({ type: 'link', target: 'file' })).toBe(false);
    expect(isFolderEntry({ type: 'link' })).toBe(false);
    expect(isFolderEntry({ type: 'file' })).toBe(false);
  });

  it('is a file for a file and for a link that leads to one', () => {
    expect(isFileEntry({ type: 'file' })).toBe(true);
    expect(isFileEntry({ type: 'link', target: 'file' })).toBe(true);
    expect(isFileEntry({ type: 'link', target: 'dir' })).toBe(false);
    expect(isFileEntry({ type: 'link' })).toBe(false);
    expect(isFileEntry({ type: 'other' })).toBe(false);
  });
});

describe('paths in the file browser', () => {
  it('join a folder and a name with one separator', () => {
    expect(joinRemotePath('/srv/site', 'index.html')).toBe('/srv/site/index.html');
    expect(joinRemotePath('/', 'etc')).toBe('/etc');
  });

  it('name the listing by whose files it shows', () => {
    expect(filesListLabel(true)).toBe('Local files');
    expect(filesListLabel(false)).toBe('Remote files');
  });
});
