import type { SftpEntry } from '@muxus/shared';

/**
 * Multi-selection in the file browser, kept free of React so it can be
 * tested. It works like a file manager: a click selects one entry (and opens
 * it, where a single click opens), Ctrl-click (Command-click on macOS) adds
 * or removes one, and Shift-click selects the run from the entry clicked last. As in the host tree, the run is re-derived
 * from what was selected around that anchor, so moving the Shift-click back
 * shrinks it again.
 */
export interface SftpSelection {
  names: ReadonlySet<string>;
  anchor?: { name: string; base: ReadonlySet<string> };
}

export const EMPTY_SFTP_SELECTION: SftpSelection = { names: new Set() };

export type SftpSelectGesture = 'only' | 'toggle' | 'extend';

/** What a click with these modifiers does to the selection. */
export function sftpSelectGesture(
  event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  isMac: boolean,
): SftpSelectGesture {
  if (event.shiftKey) return 'extend';
  // Ctrl-click is the secondary click on macOS.
  if (isMac ? event.metaKey : event.ctrlKey) return 'toggle';
  return 'only';
}

/** What a click does to an entry: open it, only select it, or nothing at all. */
export type FileClickOutcome = 'open' | 'select' | 'ignore';

/**
 * What a click does where a single click opens. `clicks` is the click
 * event's `detail`: 1 and 2 for the two clicks of a double-click. `opens` is
 * whether a click opens this entry at all: a folder, or a file the editor in
 * reach takes.
 *
 * Ctrl/Cmd-click and Shift-click select, as they do where a double-click
 * opens. The rest of a double-click does nothing: the entry is open already,
 * and once a folder has opened, the pointer is over an entry of that folder.
 */
export function fileClickOutcome(
  clicks: number,
  gesture: SftpSelectGesture,
  opens: boolean,
): FileClickOutcome {
  if (gesture !== 'only' || !opens) return 'select';
  return clicks > 1 ? 'ignore' : 'open';
}

/**
 * Whether a double-click opens an entry where a single click opens. A folder
 * was opened by the first of the two clicks. A file is opened for good, which
 * keeps the one the first click only showed, but only when both clicks were on
 * it: the first may have opened the folder it is in.
 */
export function doubleClickOpensFile(folder: boolean, bothClicksOnIt: boolean): boolean {
  return !folder && bothClicksOnIt;
}

/** Apply a click on `name`; `order` is the listing as shown. */
export function selectSftpEntry(
  selection: SftpSelection,
  name: string,
  gesture: SftpSelectGesture,
  order: readonly string[],
): SftpSelection {
  if (gesture === 'toggle') {
    const names = new Set(selection.names);
    if (names.has(name)) names.delete(name);
    else names.add(name);
    return { names, anchor: { name, base: names } };
  }
  const { anchor } = selection;
  if (gesture === 'extend' && anchor) {
    const to = order.indexOf(name);
    const anchorIndex = order.indexOf(anchor.name);
    // An anchor no longer listed, such as a file deleted since, starts the run at the click.
    const from = anchorIndex >= 0 ? anchorIndex : to;
    const names = new Set(anchor.base);
    if (to >= 0) {
      for (const entry of order.slice(Math.min(from, to), Math.max(from, to) + 1)) names.add(entry);
    }
    return { names, anchor };
  }
  return { names: new Set([name]), anchor: { name, base: new Set() } };
}

/** A right-click keeps a selection it lands in, and otherwise selects just that entry. */
export function sftpContextSelection(selection: SftpSelection, name: string): SftpSelection {
  return selection.names.has(name)
    ? selection
    : { names: new Set([name]), anchor: { name, base: new Set() } };
}

/** Every listed entry, for Ctrl/Cmd+A. */
export function selectAllSftpEntries(order: readonly string[]): SftpSelection {
  return { names: new Set(order) };
}

/**
 * The selection without names the listing no longer shows, such as rows a
 * filter hides, so a later Shift-click run cannot bring them back either.
 */
export function visibleSftpSelection(
  selection: SftpSelection,
  order: readonly string[],
): SftpSelection {
  const shown = new Set(order);
  const allShown = (names: ReadonlySet<string>) => [...names].every((name) => shown.has(name));
  const { names, anchor } = selection;
  if (allShown(names) && (!anchor || allShown(anchor.base))) return selection;
  const keep = (from: ReadonlySet<string>) => new Set([...from].filter((name) => shown.has(name)));
  return { names: keep(names), ...(anchor ? { anchor: { ...anchor, base: keep(anchor.base) } } : {}) };
}

/** The selected entries in listing order; names gone since the last refresh drop out. */
export function selectedSftpEntries(
  entries: readonly SftpEntry[],
  selection: SftpSelection,
): SftpEntry[] {
  return entries.filter((entry) => selection.names.has(entry.name));
}

/** "3 files and 1 folder" — what a bulk action is about to touch. */
export function sftpEntryCount(entries: readonly SftpEntry[]): string {
  const folders = entries.filter((entry) => entry.type === 'dir').length;
  const others = entries.length - folders;
  const parts = [
    others ? `${others} ${others === 1 ? 'file' : 'files'}` : '',
    folders ? `${folders} ${folders === 1 ? 'folder' : 'folders'}` : '',
  ].filter(Boolean);
  return parts.join(' and ');
}
