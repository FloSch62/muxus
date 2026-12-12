import type {
  GitFileVersion,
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
): Promise<SourceControlStatusResponse> {
  return post('/api/source-control/status', { target, folders });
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
