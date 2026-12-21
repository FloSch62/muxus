import type { SftpEntry } from '@muxus/shared';
import { isFolderEntry } from '../../sftp-panel-state.js';
import type { FileRow } from '../../sftp-view.js';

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
