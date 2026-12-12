import type { EditorFileResponse } from '@muxus/shared';
import { apiFetch } from './api/http.js';

export type EditorSourceKind = 'local' | 'sftp';

/** Where the editor reads and saves a file. */
export function editorFileUrl(sourceKind: EditorSourceKind, connId: string | undefined, path: string): string {
  const root = sourceKind === 'local' ? '/api/local-files' : `/api/sftp/${connId}`;
  return `${root}/file?path=${encodeURIComponent(path)}`;
}

// A file asked for ahead of the editor: at the press of the mouse button
// rather than at its release, and while the editor's own code may still be on
// its way. On a slow link that head start is most of what a click costs.

/** How long a read nobody asked for is kept: a press that became a drag, or a file open already. */
const READ_AHEAD_KEPT_MS = 2_000;
/** A larger file takes longer to arrive than the head start is worth, and costs more when it is not wanted. */
export const READ_AHEAD_MAX_BYTES = 512 * 1024;

const ahead = new Map<string, { file: Promise<EditorFileResponse>; claim: () => void }>();

/** Start reading a file the editor is about to be asked for. */
export function readEditorFileAhead(url: string): void {
  if (ahead.has(url)) return;
  const controller = new AbortController();
  const file = apiFetch<EditorFileResponse>(url, { signal: controller.signal });
  // Whoever takes the read hears how it ended; a read nobody takes fails to no one.
  file.catch(() => undefined);
  const drop = setTimeout(() => {
    ahead.delete(url);
    controller.abort();
  }, READ_AHEAD_KEPT_MS);
  ahead.set(url, { file, claim: () => clearTimeout(drop) });
}

/** Read a file for the editor, taking over the read already under way for it. */
export function readEditorFile(url: string): Promise<EditorFileResponse> {
  const started = ahead.get(url);
  if (!started) return apiFetch<EditorFileResponse>(url);
  ahead.delete(url);
  started.claim();
  return started.file;
}
