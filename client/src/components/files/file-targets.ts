import type { SftpEntry } from '@muxus/shared';
import { isFolderEntry } from '../../sftp-panel-state.js';
import type { FileRow } from '../../sftp-view.js';
import { eachInTurn } from '../../transfer-queue.js';

/** One entry and where it is, as transfers take them. */
export interface FileTarget {
  entry: SftpEntry;
  path: string;
}

/** Delete a selected tree only once, even when children were selected first. */
export function deletionRoots(targets: readonly FileRow[]): FileRow[] {
  const folders = new Set<string>();
  for (const row of targets) if (isFolderEntry(row.entry)) folders.add(row.key);
  return targets.filter(({ key }) => {
    for (let slash = key.indexOf('/'); slash >= 0; slash = key.indexOf('/', slash + 1)) {
      if (folders.has(key.slice(0, slash))) return false;
    }
    return true;
  });
}

/**
 * Delete files and folders, the files a few at a time. What fails beside
 * others is tried again, which a folder must never be: what a limit or an
 * error kept of it would be deleted after all. So a folder goes alone.
 */
export function deleteInTurn(
  rows: readonly FileRow[],
  remove: (path: string) => Promise<unknown>,
): Promise<void> {
  return eachInTurn(rows, (row) => remove(row.path), { beside: (row) => !isFolderEntry(row.entry) });
}
