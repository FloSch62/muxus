import { REQUEST_ID_HEADER } from '@muxus/shared';
import type { ApiErrorBody, EarlyAnswer, SftpCopyEvent, SftpCopyRequest } from '@muxus/shared';
import { reportAuthInvalid, reportBackendDown, reportBackendUp } from '../state/backend.js';
import { ApiError, apiFetch, apiFetchRaw, authToken } from './http.js';

export interface ByteProgress {
  loaded: number;
  total?: number;
  bytesPerSecond: number;
}

/** What a download that stopped early received, and the version of the file it came from. */
export interface PartialDownload {
  blob: Blob;
  etag: string;
}

export interface DownloadResume {
  /** Bytes an earlier attempt received: only the rest is asked for, unless the file changed. */
  partial?: PartialDownload;
  /** Receives the prefix if the download stops within the resume limit. */
  onInterrupted: (partial: PartialDownload) => void;
}

export const MAX_INTERRUPTED_DOWNLOAD_BYTES = 256 * 1024 * 1024;

export interface DownloadOptions {
  onProgress: (progress: ByteProgress) => void;
  /** All bytes have arrived. Closing the destination can still take time. */
  onFinalizing?: () => void;
  signal?: AbortSignal;
  onHeaders?: (headers: Headers) => void;
  resume?: DownloadResume;
}

/** Used to detect remote edits before uploading a local copy back to its host. */
export function downloadMtimeMs(headers: Headers): number | undefined {
  const modified = Date.parse(headers.get('last-modified') ?? '');
  return Number.isNaN(modified) ? undefined : modified;
}

/**
 * Smooth and throttle noisy browser progress events. Ten UI updates per
 * second look continuous without rerendering the SFTP table for every chunk.
 */
function progressReporter(onProgress: (progress: ByteProgress) => void, startBytes = 0) {
  const startedAt = performance.now();
  let sampledAt = startedAt;
  let sampledBytes = startBytes;
  let emittedAt = 0;
  let smoothedSpeed = 0;

  return (loaded: number, total?: number, force = false) => {
    const now = performance.now();
    const sampleDuration = now - sampledAt;
    if (sampleDuration >= 250 || force) {
      const instantSpeed =
        sampleDuration > 0 ? ((loaded - sampledBytes) * 1000) / sampleDuration : smoothedSpeed;
      smoothedSpeed =
        smoothedSpeed > 0 ? smoothedSpeed * 0.72 + Math.max(0, instantSpeed) * 0.28 : Math.max(0, instantSpeed);
      sampledAt = now;
      sampledBytes = loaded;
    }
    if (force || now - emittedAt >= 100 || loaded === 0) {
      emittedAt = now;
      onProgress({ loaded, total, bytesPerSecond: smoothedSpeed });
    }
  };
}

function xhrError(xhr: XMLHttpRequest): ApiError {
  let body: ApiErrorBody | undefined;
  try {
    body = xhr.responseText ? (JSON.parse(xhr.responseText) as ApiErrorBody) : undefined;
  } catch {
    /* non-JSON error response */
  }
  return new ApiError(
    xhr.status,
    body?.message || `${xhr.status || 'Network error'} ${xhr.statusText}`.trim(),
    body,
  );
}

/**
 * What the server answered the upload `id` before its body had arrived, if
 * anything. It closes the connection with such an answer, and on Windows the
 * browser then reports only the failed send, not the answer.
 */
async function earlyAnswer(id: string, signal?: AbortSignal): Promise<ApiError | undefined> {
  try {
    const { status, body } = await apiFetch<EarlyAnswer>(`/api/early-answers/${id}`, { signal });
    return new ApiError(status, body?.message || `${status}`, body);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return undefined;
  }
}

/**
 * XMLHttpRequest remains the browser API that exposes upload byte progress.
 * Resolves with the parsed JSON response, if there is one.
 */
export function uploadRawWithProgress(
  path: string,
  file: Blob,
  options: {
    onProgress: (progress: ByteProgress) => void;
    onUploadComplete?: () => void;
    signal?: AbortSignal;
  },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // The abort listener below only hears aborts still to come.
    options.signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const report = progressReporter(options.onProgress);
    report(0, file.size, true);
    xhr.open('POST', path);
    xhr.setRequestHeader('authorization', `Bearer ${authToken()}`);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    // A page served over plain HTTP from another machine has no randomUUID.
    const id =
      globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    xhr.setRequestHeader(REQUEST_ID_HEADER, id);
    xhr.upload.onprogress = (event) => report(event.loaded, file.size, event.loaded >= file.size);
    xhr.upload.onload = () => options.onUploadComplete?.();
    xhr.onerror = () => {
      // A refusal, such as a file that already exists, can end like this too.
      earlyAnswer(id, options.signal).then((answer) => {
        if (!answer) reportBackendDown();
        reject(answer ?? new ApiError(0, 'Cannot reach the Muxus backend'));
      }, reject);
    };
    xhr.onabort = () => reject(new DOMException('Transfer cancelled', 'AbortError'));
    xhr.onload = () => {
      reportBackendUp();
      if (xhr.status === 401) reportAuthInvalid();
      if (xhr.status >= 200 && xhr.status < 300) {
        report(file.size, file.size, true);
        let body: unknown;
        try {
          body = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
        } catch {
          body = undefined;
        }
        resolve(body);
      } else {
        reject(xhrError(xhr));
      }
    };
    const abort = () => xhr.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    xhr.onloadend = () => options.signal?.removeEventListener('abort', abort);
    xhr.send(file);
  });
}

/** Let the destination drive the read rate, including when the local disk is slow. */
async function downloadWithProgress<T>(
  path: string,
  { onProgress, onFinalizing, signal, onHeaders, resume }: DownloadOptions,
  consume: (body: ReadableStream<Uint8Array<ArrayBuffer>>, prefix: Blob | undefined, type: string) => Promise<T>,
): Promise<{ size: number; result: T }> {
  signal?.throwIfAborted();
  const partial = resume?.partial;
  const response = await apiFetchRaw(path, {
    signal,
    ...(partial ? { headers: { range: `bytes=${partial.blob.size}-`, 'if-range': partial.etag } } : {}),
  });
  // The server sends the rest with 206, or the whole file once it changed.
  const prefix = response.status === 206 ? partial?.blob : undefined;
  const offset = prefix?.size ?? 0;
  const etag = response.headers.get('etag');
  const headerValue = response.headers.get('content-length');
  const header = headerValue === null ? undefined : Number(headerValue);
  const total = header !== undefined && Number.isFinite(header) && header >= 0 ? offset + header : undefined;
  const report = progressReporter(onProgress, offset);
  // Only a resumable prefix needs to survive a failed read. Drop it as soon
  // as it would be too big to keep, before ever constructing a Blob.
  let kept: BlobPart[] | undefined = resume && etag ? (prefix ? [prefix] : []) : undefined;
  let loaded = offset;
  const body = (response.body ?? new Blob().stream()).pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        loaded += chunk.byteLength;
        if (loaded > MAX_INTERRUPTED_DOWNLOAD_BYTES) kept = undefined;
        kept?.push(chunk);
        report(loaded, total);
        controller.enqueue(chunk);
      },
      flush() {
        if (total !== undefined && loaded !== total) throw new Error('The download stopped before it finished');
        kept = undefined;
        report(loaded, total ?? loaded, true);
        onFinalizing?.();
      },
    }),
  );
  try {
    onHeaders?.(response.headers);
    report(offset, total, true);
    signal?.throwIfAborted();
    const result = await consume(body, prefix, response.headers.get('content-type') ?? 'application/octet-stream');
    return { size: loaded, result };
  } catch (error) {
    // The destination may fail to open before it has taken the stream.
    await body.cancel().catch(() => undefined);
    if (etag && kept && loaded > offset) resume?.onInterrupted({ blob: new Blob(kept), etag });
    throw error;
  }
}

/** Open the destination only after a successful response. pipeTo aborts it on cancellation or read failure. */
export async function downloadToStreamWithProgress(
  path: string,
  open: () => Promise<WritableStream<Uint8Array>>,
  options: DownloadOptions,
): Promise<number> {
  const { signal } = options;
  const { size } = await downloadWithProgress(path, options, async (body, prefix) => {
    const writable = await open();
    if (prefix) await prefix.stream().pipeTo(writable, { signal, preventClose: true });
    await body.pipeTo(writable, { signal });
  });
  return size;
}

/** Previews and browsers without file pickers need a Blob. Let the browser back it with its own storage. */
export async function downloadBlobWithProgress(path: string, options: DownloadOptions): Promise<Blob> {
  const { result } = await downloadWithProgress(path, options, async (body, prefix, type) => {
    const blob = await new Response(body, { headers: { 'content-type': type } }).blob();
    return prefix ? new Blob([prefix, blob], { type }) : blob;
  });
  return result;
}

/**
 * Have the server copy one file to the connection `connId` from another, and
 * follow the lines it answers with. A refusal up front and one that ends the
 * stream both reject with the server's code, so the caller treats them alike.
 */
export async function copyWithProgress(
  connId: string,
  request: SftpCopyRequest,
  onProgress: (progress: ByteProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetchRaw(`/api/sftp/${encodeURIComponent(connId)}/copy`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  const report = progressReporter(onProgress);
  report(0, undefined, true);
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!reader) throw new ApiError(0, 'The copy gave no answer');
  let pending = '';
  let total: number | undefined;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    pending += value;
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line) as SftpCopyEvent;
      if ('error' in event) throw new ApiError(event.error.code ? 409 : 500, event.error.message, event.error);
      if ('done' in event) {
        if (total !== undefined) report(total, total, true);
        return;
      }
      total = event.total ?? total;
      report(event.loaded, total);
    }
  }
  throw new ApiError(0, 'The copy stopped before it finished');
}
