import type {} from '../../../client/src/desktop.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../client/src/api/http.js';
import {
  copyWithProgress,
  downloadBlobWithProgress,
  uploadRawWithProgress,
} from '../../../client/src/api/transfers.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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

    const blob = await downloadBlobWithProgress('/download', progress);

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

    const blob = await downloadBlobWithProgress('/download', progress, undefined, undefined, {
      partial: { blob: new Blob(['pay']), etag: '"v1"' },
      onInterrupted,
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

    const blob = await downloadBlobWithProgress('/download', vi.fn(), undefined, undefined, {
      partial: { blob: new Blob(['pay']), etag: '"v1"' },
      onInterrupted: vi.fn(),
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
      downloadBlobWithProgress('/download', vi.fn(), undefined, undefined, { onInterrupted }),
    ).rejects.toThrow('network error');

    expect(onInterrupted).toHaveBeenCalledOnce();
    const [partial] = onInterrupted.mock.calls[0]!;
    expect(partial.etag).toBe('"v1"');
    expect(await partial.blob.text()).toBe('pay');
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
