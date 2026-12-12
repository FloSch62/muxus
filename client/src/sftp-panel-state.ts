import type { SftpEntry } from '@muxus/shared';

/** Where a file browser is, kept so it is there again after showing another session's files. */
export interface SftpPlace {
  path: string;
  /** Folders open in the tree, by their names within `path`. */
  expanded?: readonly string[];
  /** The terminal folder it last went to; absent while it does not follow the terminal. */
  followedPath?: string;
}

/**
 * Where a file browser opens: where it was left, unless it follows a terminal
 * that is in another folder by now.
 */
export function startingSftpPlace(
  initialPath: string,
  terminalPath: string | undefined,
  followTerminalFolder: boolean,
  left?: SftpPlace,
): SftpPlace {
  const followedPath = followTerminalFolder ? terminalPath : undefined;
  if (left && (!followedPath || followedPath === left.followedPath)) return left;
  return followedPath ? { path: followedPath, followedPath } : { path: initialPath };
}

/** `name` in the folder `dir`, as every file browser path is written: with `/`, whatever the system. */
export function joinRemotePath(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`;
}

/** A folder, or a symbolic link that leads to one: what a double-click opens as a folder. */
export function isFolderEntry(entry: Pick<SftpEntry, 'type' | 'target'>): boolean {
  return entry.type === 'dir' || (entry.type === 'link' && entry.target === 'dir');
}

/** A file, or a symbolic link that leads to one. */
export function isFileEntry(entry: Pick<SftpEntry, 'type' | 'target'>): boolean {
  return entry.type === 'file' || (entry.type === 'link' && entry.target === 'file');
}

/** What a listing is called, for whoever cannot see which side it is on. */
export function filesListLabel(local: boolean): string {
  return local ? 'Local files' : 'Remote files';
}

/** The rows on show: dotfiles only when asked for, and names containing `filter`, ignoring case. */
export function visibleSftpEntries(
  entries: readonly SftpEntry[],
  showHidden: boolean,
  filter: string,
): SftpEntry[] {
  const needle = filter.trim().toLowerCase();
  return entries.filter(
    (entry) =>
      (showHidden || !entry.name.startsWith('.')) && entry.name.toLowerCase().includes(needle),
  );
}

/**
 * What the listing says once no row is on show, so a filter or hidden files
 * never pass for an empty folder; any name still matching is then hidden.
 */
export function emptySftpListingLabel(entries: readonly SftpEntry[], filter: string): string {
  if (entries.length === 0) return 'Empty directory';
  if (visibleSftpEntries(entries, true, filter).length === 0) return 'No files match';
  return filter.trim() ? 'Only hidden files match' : 'Only hidden files';
}
