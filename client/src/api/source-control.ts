import type {
  GitFileVersion,
  SourceControlAction,
  SourceControlActionResponse,
  SourceControlCommitResponse,
  SourceControlFileRequest,
  SourceControlFileResponse,
  SourceControlStatusResponse,
  SourceControlTarget,
} from '@muxus/shared';
import { binaryPreviewFormat, type FilePreviewFormat } from '../file-preview.js';
import { apiFetch, apiFetchRaw } from './http.js';

function postOptions(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function post<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, postOptions(body));
}

export function fetchSourceControlStatus(
  target: SourceControlTarget,
  folders: readonly string[],
  changesOnly?: boolean,
): Promise<SourceControlStatusResponse> {
  return post('/api/source-control/status', { target, folders, changesOnly });
}

export type SourceControlFile =
  | SourceControlFileResponse
  | { status: 'preview'; format: FilePreviewFormat; blob: Blob };

export async function fetchSourceControlFile(
  target: SourceControlTarget,
  root: string,
  path: string,
  version: GitFileVersion,
  signal?: AbortSignal,
): Promise<SourceControlFile> {
  const format = binaryPreviewFormat(path);
  const request: SourceControlFileRequest = { target, root, path, version, preview: !!format };
  const response = await apiFetchRaw('/api/source-control/file', { ...postOptions(request), signal });
  if (response.headers.get('content-type') !== 'application/octet-stream') return response.json();
  if (!format) return { status: 'binary' };
  const blob = new Blob([await response.blob()], { type: format.mime });
  return { status: 'preview', format, blob };
}

export function fetchSourceControlCommit(
  target: SourceControlTarget,
  root: string,
  hash: string,
): Promise<SourceControlCommitResponse> {
  return post('/api/source-control/commit', { target, root, hash });
}

/** Does `action` in the repository at `root`, then reads `folders` again. */
export function runSourceControlAction(
  target: SourceControlTarget,
  root: string,
  action: SourceControlAction,
  folders: readonly string[],
): Promise<SourceControlActionResponse> {
  return post('/api/source-control/action', { target, root, action, folders });
}
