import type {} from '../../../client/src/desktop.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../client/src/api/http.js';
import { useBackendStore } from '../../../client/src/state/backend.js';
import {
  copyWithProgress,
  downloadBlobWithProgress,
  downloadToStreamWithProgress,
  MAX_INTERRUPTED_DOWNLOAD_BYTES,
  uploadRawWithProgress,
} from '../../../client/src/api/transfers.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  useBackendStore.setState({ unreachable: false, authInvalid: false });
});

/** An upload whose connection fails while the file is sent. Returns the headers it was sent with. */
function failUploadConnections(): Map<string, string> {
  const headers = new Map<string, string>();
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      upload = {};
      status = 0;
      responseText = '';
      onerror?: () => void;
      onloadend?: () => void;
      open() {}
      setRequestHeader(name: string, value: string) {
        headers.set(name, value);
      }
      abort() {}
      send() {
        queueMicrotask(() => {
          this.onerror?.();
          this.onloadend?.();
        });
      }
    },
  );
  return headers;
}

describe('SFTP transfer progress', () => {
  it('does not send an upload that was cancelled before it started', async () => {
    const send = vi.fn();
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        upload = {};
        status = 200;
        responseText = '';
        onload?: () => void;
        open() {}
        setRequestHeader() {}
        abort() {}
        send() {
          send();
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const controller = new AbortController();
    controller.abort();

    await expect(
      uploadRawWithProgress('/upload', new Blob(['payload']), { signal: controller.signal, onProgress: vi.fn() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).not.toHaveBeenCalled();
  });

  it('asks what the server answered when the connection of an upload fails', async () => {
    const headers = failUploadConnections();
    const refusal = { message: 'a file already exists at the upload destination', code: 'SFTP_DESTINATION_EXISTS' };
    const fetch = vi.fn(async (_path: string, _init?: RequestInit) => Response.json({ status: 409, body: refusal }));
    vi.stubGlobal('fetch', fetch);

    const failure = await uploadRawWithProgress('/upload', new Blob(['payload']), { onProgress: vi.fn() }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 409, message: refusal.message, body: refusal });
    const id = headers.get('x-muxus-request-id');
    expect(id).toMatch(/^[\w-]{8,64}$/);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([`/api/early-answers/${id}`]);
    expect(useBackendStore.getState().unreachable).toBe(false);
  });

  it('gives each upload a name of its own', async () => {
    const headers = failUploadConnections();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 409, body: { message: 'refused' } })));

    await uploadRawWithProgress('/upload', new Blob(['payload']), { onProgress: vi.fn() }).catch(() => undefined);
    const first = headers.get('x-muxus-request-id');
    await uploadRawWithProgress('/upload', new Blob(['payload']), { onProgress: vi.fn() }).catch(() => undefined);

    expect(headers.get('x-muxus-request-id')).not.toBe(first);
  });

  it('still names an upload where the page has no randomUUID, as over plain HTTP from another machine', async () => {
    const headers = failUploadConnections();
    vi.stubGlobal('crypto', {});
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 409, body: { message: 'refused' } })));

    await expect(
      uploadRawWithProgress('/upload', new Blob(['payload']), { onProgress: vi.fn() }),
    ).rejects.toMatchObject({ status: 409 });
    // What the server accepts as a name.
    expect(headers.get('x-muxus-request-id')).toMatch(/^[\w-]{8,64}$/);
  });

  it('reports the backend as unreachable when it kept no answer for the failed upload', async () => {
    failUploadConnections();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: 'no answer is kept for this request' }, { status: 404 })));

    await expect(
      uploadRawWithProgress('/upload', new Blob(['payload']), { onProgress: vi.fn() }),
    ).rejects.toMatchObject({ status: 0, message: 'Cannot reach the Muxus backend' });
    expect(useBackendStore.getState().unreachable).toBe(true);
  });

  it('reports the backend as unreachable when it cannot be asked either', async () => {
    failUploadConnections();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));

    await expect(
      uploadRawWithProgress('/upload', new Blob(['payload']), { onProgress: vi.fn() }),
    ).rejects.toMatchObject({ status: 0, message: 'Cannot reach the Muxus backend' });
    expect(useBackendStore.getState().unreachable).toBe(true);
  });

  it('stops asking for the answer when the upload is cancelled', async () => {
    failUploadConnections();
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_path: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
            queueMicrotask(() => controller.abort());
          }),
      ),
    );

    await expect(
      uploadRawWithProgress('/upload', new Blob(['payload']), { signal: controller.signal, onProgress: vi.fn() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(useBackendStore.getState().unreachable).toBe(false);
  });

  it('streams downloads and reports their final byte count', async () => {
    const payload = new TextEncoder().encode('payload');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(payload.slice(0, 3));
              controller.enqueue(payload.slice(3));
              controller.close();
            },
          }),
          { headers: { 'content-length': String(payload.length) } },
        ),
      ),
    );
    const progress = vi.fn();

    const blob = await downloadBlobWithProgress('/download', { onProgress: progress });

    expect(await blob.text()).toBe('payload');
    expect(progress).toHaveBeenLastCalledWith({
      loaded: payload.length,
      total: payload.length,
      bytesPerSecond: expect.any(Number),
    });
  });

  it('asks for the rest of an interrupted download and adds it to what was received', async () => {
    const fetch = vi.fn(
      async (_path: string, _init?: RequestInit) =>
        new Response('load', { status: 206, headers: { 'content-length': '4', etag: '"v1"' } }),
    );
    vi.stubGlobal('fetch', fetch);
    const progress = vi.fn();
    const onInterrupted = vi.fn();

    const blob = await downloadBlobWithProgress('/download', {
      onProgress: progress,
      resume: { partial: { blob: new Blob(['pay']), etag: '"v1"' }, onInterrupted },
    });

    expect(await blob.text()).toBe('payload');
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get('range')).toBe('bytes=3-');
    expect(headers.get('if-range')).toBe('"v1"');
    expect(progress).toHaveBeenNthCalledWith(1, { loaded: 3, total: 7, bytesPerSecond: 0 });
    expect(progress).toHaveBeenLastCalledWith({ loaded: 7, total: 7, bytesPerSecond: expect.any(Number) });
    expect(onInterrupted).not.toHaveBeenCalled();
  });

  it('takes the whole file when it changed since the interrupted download', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('changed', { headers: { 'content-length': '7', etag: '"v2"' } })),
    );

    const blob = await downloadBlobWithProgress('/download', {
      onProgress: vi.fn(),
      resume: { partial: { blob: new Blob(['pay']), etag: '"v1"' }, onInterrupted: vi.fn() },
    });

    expect(await blob.text()).toBe('changed');
  });

  it('hands over what it received when the download breaks off', async () => {
    let sent = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull(controller) {
                if (sent) controller.error(new TypeError('network error'));
                else controller.enqueue(new TextEncoder().encode('pay'));
                sent = true;
              },
            }),
            { headers: { 'content-length': '7', etag: '"v1"' } },
          ),
      ),
    );
    const onInterrupted = vi.fn();

    await expect(
      downloadBlobWithProgress('/download', { onProgress: vi.fn(), resume: { onInterrupted } }),
    ).rejects.toThrow('network error');

    expect(onInterrupted).toHaveBeenCalledOnce();
    const [partial] = onInterrupted.mock.calls[0]!;
    expect(partial.etag).toBe('"v1"');
    expect(await partial.blob.text()).toBe('pay');
  });
});

describe('streaming a download to disk', () => {
  it('keeps reads close to writes and reports the full 13 GiB byte count', async () => {
    // Reuse a single buffer so the test itself needs only 1 MiB.
    const chunk = new Uint8Array(1024 * 1024);
    const total = 13 * 1024 ** 3;
    let read = 0;
    let written = 0;
    const source = new ReadableStream({
      pull(controller) {
        if (read - written > 4 * chunk.length) throw new Error('Read ahead of the destination');
        if (read === total) return controller.close();
        controller.enqueue(chunk);
        read += chunk.length;
      },
    });
    const close = vi.fn();
    const open = async () => new WritableStream<Uint8Array>({
      write(bytes) { written += bytes.length; },
      close,
    });
    const onProgress = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(source, {
      headers: { 'content-length': String(total), etag: '"v1"' },
    })));

    const onFinalizing = vi.fn();
    const size = await downloadToStreamWithProgress('/download', open, {
      onProgress, onFinalizing, resume: { onInterrupted: vi.fn() },
    });

    expect(written).toBe(total);
    expect(size).toBe(total);
    expect(close).toHaveBeenCalledOnce();
    expect(onFinalizing).toHaveBeenCalledBefore(close);
    expect(onProgress).toHaveBeenLastCalledWith({ loaded: total, total, bytesPerSecond: expect.any(Number) });
  });

  it.each([
    [206, 'load', 'payload'],
    [200, 'changed', 'changed'],
  ] as const)('uses the saved prefix only when the server accepts the range (%i)', async (status, body, expected) => {
    const parts: string[] = [];
    const open = async () => new WritableStream<Uint8Array>({
      write(chunk) { parts.push(new TextDecoder().decode(chunk)); },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));

    const size = await downloadToStreamWithProgress('/download', open, {
      onProgress: vi.fn(),
      resume: { partial: { blob: new Blob(['pay']), etag: '"v1"' }, onInterrupted: vi.fn() },
    });

    expect(parts.join('')).toBe(expected);
    expect(size).toBe(expected.length);
  });

  it('aborts the output if a short response ends cleanly and keeps the prefix for retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('pay', { headers: { 'content-length': '7', etag: '"v1"' } })));
    const abort = vi.fn();
    const close = vi.fn();
    const onInterrupted = vi.fn();
    const open = async () => new WritableStream({ abort, close });

    await expect(downloadToStreamWithProgress('/download', open, {
      onProgress: vi.fn(),
      resume: { onInterrupted },
    })).rejects.toThrow('stopped before it finished');

    expect(abort).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(await onInterrupted.mock.calls[0]![0].blob.text()).toBe('pay');
  });

  it('does not assemble a partial file above the resume limit even with no content length', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let written = 0;
    const source = new ReadableStream({
      pull(controller) {
        if (written > MAX_INTERRUPTED_DOWNLOAD_BYTES) controller.error(new Error('interrupted'));
        else controller.enqueue(chunk);
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(source, { headers: { etag: '"v1"' } })));
    const abort = vi.fn();
    const open = async () => new WritableStream<Uint8Array>({
      write(bytes) { written += bytes.length; },
      abort,
    });
    const onInterrupted = vi.fn();

    await expect(downloadToStreamWithProgress('/download', open, {
      onProgress: vi.fn(),
      resume: { onInterrupted },
    })).rejects.toThrow('interrupted');

    expect(abort).toHaveBeenCalledOnce();
    expect(onInterrupted).not.toHaveBeenCalled();
  });

  it('cancels the response on a failed write', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([1])); },
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    const open = async () => new WritableStream({ write() { throw new Error('Disk full'); } });

    await expect(downloadToStreamWithProgress('/download', open, { onProgress: vi.fn() })).rejects.toThrow('Disk full');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('reports a failure to commit the output even after receiving every byte', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('done', { headers: { 'content-length': '4' } })));
    const open = async () => new WritableStream({ close() { throw new Error('Cannot save'); } });
    const onFinalizing = vi.fn();

    await expect(downloadToStreamWithProgress('/download', open, {
      onProgress: vi.fn(),
      onFinalizing,
    })).rejects.toThrow('Cannot save');
    expect(onFinalizing).toHaveBeenCalledOnce();
  });

  it('creates an empty file for a zero-byte download', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { headers: { 'content-length': '0' } })));
    const close = vi.fn();
    const open = async () => new WritableStream({ close });

    expect(await downloadToStreamWithProgress('/download', open, { onProgress: vi.fn() })).toBe(0);
    expect(close).toHaveBeenCalledOnce();
  });

  it('cancels a pending read and aborts the destination on Cancel', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const abort = vi.fn();
    const body = new ReadableStream({
      start(source) { source.enqueue(new Uint8Array([1])); },
      cancel,
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
    const open = async () => new WritableStream({ write() { controller.abort(); }, abort });

    await expect(downloadToStreamWithProgress('/download', open, {
      onProgress: vi.fn(),
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(abort).toHaveBeenCalledOnce();
  });
});

describe('a copy made by the server', () => {
  /** The server's answer, cut into chunks wherever the test likes. */
  function answer(chunks: string[], init?: ResponseInit) {
    const fetch = vi.fn(
      async (_path: string, _init?: RequestInit) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
              controller.close();
            },
          }),
          init,
        ),
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const request = { from: { connId: 'local', path: '/home/me/a.bin' }, path: '/srv/a.bin' };

  it('asks the receiving connection for it and follows the progress to the end', async () => {
    // Lines arrive split across chunks, and several to a chunk.
    const fetch = answer(['{"loaded":40,"total":100}\n{"loa', 'ded":100,"total":100}\n{"done":true}\n']);
    const progress = vi.fn();

    await copyWithProgress('conn web/01', request, progress);

    const [path, init] = fetch.mock.calls[0]!;
    expect(path).toContain('/api/sftp/conn%20web%2F01/copy');
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify(request) });
    expect(progress).toHaveBeenLastCalledWith({ loaded: 100, total: 100, bytesPerSecond: expect.any(Number) });
  });

  it('fails with the code of a refusal that ends the stream', async () => {
    answer(['{"loaded":10,"total":100}\n{"error":{"message":"Permission denied","code":"SFTP_DESTINATION_EXISTS"}}\n']);

    const failure = await copyWithProgress('conn-1', request, vi.fn()).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ message: 'Permission denied', body: { code: 'SFTP_DESTINATION_EXISTS' } });
  });

  it('fails with the code of a refusal before anything is copied', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { message: 'a file already exists at the destination', code: 'SFTP_DESTINATION_EXISTS' },
          { status: 409 },
        ),
      ),
    );

    await expect(copyWithProgress('conn-1', request, vi.fn())).rejects.toMatchObject({
      status: 409,
      body: { code: 'SFTP_DESTINATION_EXISTS' },
    });
  });

  it('does not take a stream that just stops for a finished copy', async () => {
    answer(['{"loaded":40,"total":100}\n']);

    await expect(copyWithProgress('conn-1', request, vi.fn())).rejects.toThrow(
      'The copy stopped before it finished',
    );
  });
});
