import type { SftpEntry } from '@muxus/shared';
import type { CopySide } from './sftp-copy.js';

/**
 * Entries being dragged out of a file pane, for the pane they are dropped on.
 * A drag carries only strings, and only at the drop, so what is dragged is
 * kept here and the drag's type says that it is.
 */
export interface FilesDrag {
  /** The pane the drag started in, which does not take its own entries back. */
  paneId: string;
  from: CopySide;
  targets: Array<{ entry: SftpEntry; path: string }>;
}

/** The type a drag of entries announces itself with while it is over a pane. */
export const FILES_DRAG_TYPE = 'application/x-muxus-files';

let current: FilesDrag | undefined;

export function beginFilesDrag(drag: FilesDrag): void {
  current = drag;
}

export function endFilesDrag(): void {
  current = undefined;
}

/** The drag `types` belongs to, unless it started in the pane `paneId`. */
export function filesDragOver(types: readonly string[], paneId: string): FilesDrag | undefined {
  if (!current || current.paneId === paneId || !types.includes(FILES_DRAG_TYPE)) return undefined;
  return current;
}
