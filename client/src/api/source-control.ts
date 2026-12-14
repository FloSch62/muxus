import type {
  GitFileVersion,
  SourceControlAction,
  SourceControlActionResponse,
  SourceControlCommitResponse,
  SourceControlFileResponse,
  SourceControlStatusResponse,
  SourceControlTarget,
} from '@muxus/shared';
import { apiFetch } from './http.js';

function post<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function fetchSourceControlStatus(
  target: SourceControlTarget,
  folders: readonly string[],
  changesOnly?: boolean,
): Promise<SourceControlStatusResponse> {
  return post('/api/source-control/status', { target, folders, changesOnly });
}

export function fetchSourceControlFile(
  target: SourceControlTarget,
  root: string,
  path: string,
  version: GitFileVersion,
): Promise<SourceControlFileResponse> {
  return post('/api/source-control/file', { target, root, path, version });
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
