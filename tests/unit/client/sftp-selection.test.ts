import { describe, expect, it } from 'vitest';
import type { SftpEntry } from '@muxus/shared';
import {
  doubleClickOpensFile,
  EMPTY_SFTP_SELECTION,
  fileClickOutcome,
  selectAllSftpEntries,
  selectedSftpEntries,
  selectSftpEntry,
  sftpContextSelection,
  sftpEntryCount,
  sftpSelectGesture,
  visibleSftpSelection,
  type SftpSelection,
} from '../../../client/src/sftp-selection.js';

const ORDER = ['logs', 'a.txt', 'b.txt', 'c.txt', 'd.txt'];

const names = (selection: SftpSelection) => [...selection.names].sort();

describe('sftpSelectGesture', () => {
  const click = (modifiers: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...modifiers,
  });

  it('toggles with Ctrl on Windows and Linux and with Command on macOS', () => {
    expect(sftpSelectGesture(click({ ctrlKey: true }), false)).toBe('toggle');
    expect(sftpSelectGesture(click({ metaKey: true }), true)).toBe('toggle');
    // Ctrl-click is the secondary click on macOS, and Command is not a selection key elsewhere.
    expect(sftpSelectGesture(click({ ctrlKey: true }), true)).toBe('only');
    expect(sftpSelectGesture(click({ metaKey: true }), false)).toBe('only');
  });

  it('extends with Shift and selects one entry otherwise', () => {
    expect(sftpSelectGesture(click({ shiftKey: true }), false)).toBe('extend');
    expect(sftpSelectGesture(click({ shiftKey: true, ctrlKey: true }), false)).toBe('extend');
    expect(sftpSelectGesture(click(), true)).toBe('only');
  });
});

describe('selectSftpEntry', () => {
  it('selects only the clicked entry on a plain click', () => {
    const toggled = selectSftpEntry(EMPTY_SFTP_SELECTION, 'a.txt', 'toggle', ORDER);
    expect(names(selectSftpEntry(toggled, 'c.txt', 'only', ORDER))).toEqual(['c.txt']);
  });

  it('adds and removes entries with Ctrl/Cmd-click', () => {
    const one = selectSftpEntry(EMPTY_SFTP_SELECTION, 'a.txt', 'only', ORDER);
    const two = selectSftpEntry(one, 'c.txt', 'toggle', ORDER);
    expect(names(two)).toEqual(['a.txt', 'c.txt']);
    expect(names(selectSftpEntry(two, 'a.txt', 'toggle', ORDER))).toEqual(['c.txt']);
  });

  it('selects the run from the last click with Shift, in either direction', () => {
    const anchored = selectSftpEntry(EMPTY_SFTP_SELECTION, 'b.txt', 'only', ORDER);
    expect(names(selectSftpEntry(anchored, 'd.txt', 'extend', ORDER))).toEqual(['b.txt', 'c.txt', 'd.txt']);
    expect(names(selectSftpEntry(anchored, 'logs', 'extend', ORDER))).toEqual(['a.txt', 'b.txt', 'logs']);
  });

  it('shrinks the run again when the Shift-click moves back', () => {
    const anchored = selectSftpEntry(EMPTY_SFTP_SELECTION, 'a.txt', 'only', ORDER);
    const long = selectSftpEntry(anchored, 'd.txt', 'extend', ORDER);
    expect(names(selectSftpEntry(long, 'b.txt', 'extend', ORDER))).toEqual(['a.txt', 'b.txt']);
  });

  it('keeps what was Ctrl/Cmd-selected before the run', () => {
    const first = selectSftpEntry(EMPTY_SFTP_SELECTION, 'logs', 'only', ORDER);
    const anchored = selectSftpEntry(first, 'c.txt', 'toggle', ORDER);
    expect(names(selectSftpEntry(anchored, 'd.txt', 'extend', ORDER))).toEqual(['c.txt', 'd.txt', 'logs']);
  });

  it('treats Shift-click without an anchor, or on an anchor gone since, as a fresh start', () => {
    expect(names(selectSftpEntry(EMPTY_SFTP_SELECTION, 'c.txt', 'extend', ORDER))).toEqual(['c.txt']);
    const anchored = selectSftpEntry(EMPTY_SFTP_SELECTION, 'gone.txt', 'only', [...ORDER, 'gone.txt']);
    expect(names(selectSftpEntry(anchored, 'c.txt', 'extend', ORDER))).toEqual(['c.txt']);
  });
});

describe('sftpContextSelection', () => {
  it('keeps a selection the right-click lands in and replaces one it misses', () => {
    const selection = selectSftpEntry(
      selectSftpEntry(EMPTY_SFTP_SELECTION, 'a.txt', 'only', ORDER),
      'b.txt',
      'toggle',
      ORDER,
    );
    expect(sftpContextSelection(selection, 'b.txt')).toBe(selection);
    expect(names(sftpContextSelection(selection, 'd.txt'))).toEqual(['d.txt']);
  });
});

describe('visibleSftpSelection', () => {
  const LISTED = ['.ssh', 'logs', '.bashrc', 'a.txt', 'b.txt'];
  const SHOWN = ['logs', 'a.txt', 'b.txt'];

  it('drops selected entries the listing no longer shows', () => {
    expect(names(visibleSftpSelection(selectAllSftpEntries(LISTED), SHOWN))).toEqual(['a.txt', 'b.txt', 'logs']);
  });

  it('returns the same selection while every selected entry is shown', () => {
    const selection = selectSftpEntry(EMPTY_SFTP_SELECTION, 'a.txt', 'only', LISTED);
    expect(visibleSftpSelection(selection, SHOWN)).toBe(selection);
    expect(visibleSftpSelection(EMPTY_SFTP_SELECTION, [])).toBe(EMPTY_SFTP_SELECTION);
  });

  it('keeps a hidden entry out of a later Shift-click run', () => {
    const first = selectSftpEntry(EMPTY_SFTP_SELECTION, 'a.txt', 'only', LISTED);
    const anchored = selectSftpEntry(first, '.bashrc', 'toggle', LISTED);
    const visible = visibleSftpSelection(anchored, SHOWN);
    expect(names(visible)).toEqual(['a.txt']);
    expect(names(selectSftpEntry(visible, 'b.txt', 'extend', SHOWN))).toEqual(['a.txt', 'b.txt']);
  });
});

describe('where a single click opens', () => {
  it('opens a folder, or a file the editor takes, on a plain click', () => {
    expect(fileClickOutcome(1, 'only', true)).toBe('open');
  });

  it('only selects what a click does not open', () => {
    expect(fileClickOutcome(1, 'only', false)).toBe('select');
    expect(fileClickOutcome(2, 'only', false)).toBe('select');
  });

  it('selects with Ctrl/Cmd and Shift, as where a double-click opens', () => {
    expect(fileClickOutcome(1, 'toggle', true)).toBe('select');
    expect(fileClickOutcome(1, 'extend', true)).toBe('select');
    expect(fileClickOutcome(2, 'toggle', true)).toBe('select');
  });

  it('does nothing on the rest of a double-click: the pointer may be over another entry by then', () => {
    expect(fileClickOutcome(2, 'only', true)).toBe('ignore');
    expect(fileClickOutcome(3, 'only', true)).toBe('ignore');
  });

  it('opens a file for good on a double-click, which keeps the one the first click showed', () => {
    expect(doubleClickOpensFile(false, true)).toBe(true);
  });

  it('opens nothing more on a double-click on a folder: its first click opened it', () => {
    expect(doubleClickOpensFile(true, true)).toBe(false);
  });

  it('leaves alone a file that only the second click landed on', () => {
    // The first click opened a folder, and this file is where the pointer then was.
    expect(doubleClickOpensFile(false, false)).toBe(false);
    expect(doubleClickOpensFile(true, false)).toBe(false);
  });
});

describe('selected entries', () => {
  const entry = (name: string, type: SftpEntry['type']): SftpEntry => ({ name, type });
  const entries = [entry('logs', 'dir'), entry('a.txt', 'file'), entry('b.txt', 'file')];

  it('selects everything with Ctrl/Cmd+A and lists entries in listing order', () => {
    const all = selectAllSftpEntries(entries.map((candidate) => candidate.name));
    expect(selectedSftpEntries(entries, all).map((candidate) => candidate.name)).toEqual(['logs', 'a.txt', 'b.txt']);
  });

  it('drops names that are no longer listed', () => {
    const selection = { names: new Set(['b.txt', 'deleted.txt']) };
    expect(selectedSftpEntries(entries, selection)).toEqual([entry('b.txt', 'file')]);
  });

  it('counts files and folders for confirmations', () => {
    expect(sftpEntryCount(entries)).toBe('2 files and 1 folder');
    expect(sftpEntryCount([entry('a.txt', 'file')])).toBe('1 file');
    expect(sftpEntryCount([entry('logs', 'dir'), entry('tmp', 'dir')])).toBe('2 folders');
  });
});
