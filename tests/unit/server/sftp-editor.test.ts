import { captureEditorHandlers, invoke, openNewFile } from './sftp-routes.js';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

describe('SFTP remote editor', () => {
  const textFile = { isDirectory: () => false, isSymbolicLink: () => false, size: 12, mtime: 123, mode: 0o100640 };
  /** A session that answers each question when the test lets it, to see what is asked before what. */
  function slowSession(overrides: object = {}) {
    const asked: string[] = [];
    const answers = new Map<string, () => void>();
    const answer = <Value,>(question: string, value: Value) =>
      new Promise<Value>((resolve) => {
        asked.push(question);
        answers.set(question, () => resolve(value));
      });
    const closeHandle = vi.fn((_handle: Buffer) => answer('close', undefined));
    const createReadStream = vi.fn((_handle: Buffer, _options?: { autoClose?: boolean }) =>
      Readable.from([Buffer.from('hello remote')]),
    );
    const sftp = {
      lstat: () => answer('lstat', textFile),
      open: () => answer('open', Buffer.from('handle')),
      createReadStream,
      closeHandle,
      ...overrides,
    };
    return { sftp, asked, closeHandle, createReadStream, let: (question: string) => answers.get(question)!() };
  }

  it('reads bounded UTF-8 text with its optimistic concurrency metadata', async () => {
    const closeHandle = vi.fn(async (_handle: Buffer) => undefined);
    const createReadStream = vi.fn((_handle: Buffer, _options?: { autoClose?: boolean }) =>
      Readable.from([Buffer.from('hello remote')]),
    );
    const { read } = captureEditorHandlers({
      lstat: async () => textFile,
      open: async () => Buffer.from('handle'),
      createReadStream,
      closeHandle,
    });

    const response = await invoke(read, { path: '/etc/example.conf' });

    expect(response.result).toEqual({
      path: '/etc/example.conf',
      content: 'hello remote',
      size: 12,
      mtimeMs: 123_000,
      mode: 0o640,
    });
    // The route closes the file itself, once, whatever became of the read.
    expect(createReadStream).toHaveBeenCalledWith(Buffer.from('handle'), { autoClose: false });
    expect(closeHandle).toHaveBeenCalledTimes(1);
    expect(closeHandle).toHaveBeenCalledWith(Buffer.from('handle'));
  });

  it('asks what the file is and opens it in one go, not one after the other', async () => {
    const session = slowSession();
    const { read } = captureEditorHandlers(session.sftp);

    const response = invoke(read, { path: '/etc/example.conf' });
    await vi.waitFor(() => expect(session.asked).toEqual(['lstat', 'open']));
    session.let('lstat');
    session.let('open');
    await vi.waitFor(() => expect(session.asked).toContain('close'));
    session.let('close');

    expect((await response).result).toMatchObject({ content: 'hello remote' });
  });

  it('answers without waiting for the file to be closed, and keeps the session until it is', async () => {
    const session = slowSession();
    const { read, release } = captureEditorHandlers(session.sftp);

    const response = invoke(read, { path: '/etc/example.conf' });
    await vi.waitFor(() => expect(session.asked).toEqual(['lstat', 'open']));
    session.let('lstat');
    session.let('open');

    // The close is still unanswered, and the editor has its text.
    expect((await response).result).toMatchObject({ content: 'hello remote' });
    expect(session.asked).toEqual(['lstat', 'open', 'close']);
    expect(release).not.toHaveBeenCalled();

    session.let('close');
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  it('lets the session go when closing the file fails', async () => {
    const closeHandle = vi.fn(async (_handle: Buffer) => {
      throw new Error('connection lost');
    });
    const { read, release } = captureEditorHandlers({
      lstat: async () => textFile,
      open: async () => Buffer.from('handle'),
      createReadStream: () => Readable.from([Buffer.from('hello remote')]),
      closeHandle,
    });

    const response = await invoke(read, { path: '/etc/example.conf' });

    expect(response.result).toMatchObject({ content: 'hello remote' });
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
  });

  it('says with a code why a file is not one for the editor, and closes it', async () => {
    const refusal = async (bytes: Buffer, attrs: object = textFile) => {
      const closeHandle = vi.fn(async (_handle: Buffer) => undefined);
      const createReadStream = vi.fn(() => Readable.from([bytes]));
      const { read, release } = captureEditorHandlers({
        lstat: async () => attrs,
        open: async () => Buffer.from('handle'),
        createReadStream,
        closeHandle,
      });
      const response = await invoke(read, { path: '/srv/file' });
      await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1));
      return { status: response.status, body: response.body, closed: closeHandle.mock.calls.length, createReadStream };
    };

    expect(await refusal(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]))).toMatchObject({
      status: 415,
      body: { code: 'EDITOR_BINARY_FILE', message: 'this appears to be a binary file and cannot be opened as text' },
      closed: 1,
    });
    expect(await refusal(Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toMatchObject({
      status: 415,
      body: { code: 'EDITOR_NOT_UTF8' },
      closed: 1,
    });
    // Too large by what the server says of it: closed without a byte read.
    const large = await refusal(Buffer.from('x'), { ...textFile, size: 8 * 1024 * 1024 + 1 });
    expect(large).toMatchObject({ status: 413, body: { code: 'EDITOR_FILE_TOO_LARGE' }, closed: 1 });
    expect(large.createReadStream).not.toHaveBeenCalled();
    // Too large although the server said otherwise, as a file that is still growing.
    const grown = await refusal(Buffer.alloc(8 * 1024 * 1024 + 1, 0x61));
    expect(grown).toMatchObject({ status: 413, body: { code: 'EDITOR_FILE_TOO_LARGE' }, closed: 1 });
  });

  it('closes a folder or a link that opened like a file, and reads neither', async () => {
    for (const [attrs, status] of [
      [{ ...textFile, isDirectory: () => true }, 400],
      [{ ...textFile, isSymbolicLink: () => true }, 409],
    ] as const) {
      const closeHandle = vi.fn(async (_handle: Buffer) => undefined);
      const createReadStream = vi.fn();
      const { read } = captureEditorHandlers({
        lstat: async () => attrs,
        open: async () => Buffer.from('handle'),
        createReadStream,
        closeHandle,
      });

      const response = await invoke(read, { path: '/srv/entry' });

      expect(response.status).toBe(status);
      expect(createReadStream).not.toHaveBeenCalled();
      expect(closeHandle).toHaveBeenCalledTimes(1);
    }
  });

  it('answers with what went wrong first: what the file is, then opening it', async () => {
    const gone = Object.assign(new Error('No such file'), { code: 'SFTP_STATUS', detail: 2 });
    const denied = Object.assign(new Error('Permission denied'), { code: 'SFTP_STATUS', detail: 3 });
    const closeHandle = vi.fn(async (_handle: Buffer) => undefined);

    // Asking failed though the open went through: the file is closed again.
    const missing = captureEditorHandlers({
      lstat: async () => Promise.reject(gone),
      open: async () => Buffer.from('handle'),
      closeHandle,
    });
    expect((await invoke(missing.read, { path: '/srv/gone' })).body).toMatchObject({ message: 'No such file' });
    expect(closeHandle).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(missing.release).toHaveBeenCalledTimes(1));

    // A file that may not be read: nothing was opened, so nothing is closed.
    const unreadable = captureEditorHandlers({
      lstat: async () => textFile,
      open: async () => Promise.reject(denied),
      closeHandle,
    });
    expect((await invoke(unreadable.read, { path: '/srv/secret' })).body).toMatchObject({
      message: 'Permission denied',
    });
    expect(closeHandle).toHaveBeenCalledTimes(1);
    expect(unreadable.release).toHaveBeenCalledTimes(1);
  });

  it('rejects a save when the remote file changed', async () => {
    const open = vi.fn();
    const createWriteStream = vi.fn();
    const { save } = captureEditorHandlers({
      lstat: async () => ({
        isDirectory: () => false,
        isSymbolicLink: () => false,
        mtime: 124,
        mode: 0o100640,
      }),
      open,
      createWriteStream,
    });
    const response: { status?: number; body?: unknown } = {};
    const reply = {
      code(status: number) {
        response.status = status;
        return this;
      },
      send(body: unknown) {
        response.body = body;
      },
    };

    await save(
      {
        params: { connId: 'connection-1' },
        query: { path: '/etc/example.conf' },
        body: { content: 'new value', expectedMtimeMs: 123_000 },
      },
      reply,
    );

    expect(response).toEqual({
      status: 409,
      body: {
        message: 'the remote file changed since it was opened',
        code: 'SFTP_FILE_CHANGED',
      },
    });
    expect(open).not.toHaveBeenCalled();
    expect(createWriteStream).not.toHaveBeenCalled();
  });

  it('atomically replaces the remote text when the version still matches', async () => {
    const written: Buffer[] = [];
    const open = vi.fn(openNewFile);
    const fchmod = vi.fn(async (_handle: Buffer, _mode: number) => undefined);
    const createWriteStream = vi.fn(
      (_handle: Buffer) =>
        new Writable({
          write(chunk, _encoding, callback) {
            written.push(Buffer.from(chunk));
            callback();
          },
        }),
    );
    const rename = vi.fn(async (_from: string, _to: string) => undefined);
    const { save } = captureEditorHandlers({
      lstat: async () => ({
        isDirectory: () => false,
        isSymbolicLink: () => false,
        mtime: 123,
        mode: 0o100640,
      }),
      stat: async () => ({ size: 9, mtime: 125 }),
      open,
      fchmod,
      createWriteStream,
      posixRename: rename,
      unlink: vi.fn(),
    });

    const response = await save(
      {
        params: { connId: 'connection-1' },
        query: { path: '/etc/example.conf' },
        body: { content: 'new value', expectedMtimeMs: 123_000 },
      },
      {},
    );

    expect(response).toEqual({ ok: true, size: 9, mtimeMs: 125_000 });
    expect(Buffer.concat(written).toString()).toBe('new value');
    expect(open.mock.calls[0]).toEqual([
      expect.stringMatching(/^\/etc\/example\.conf\.muxus-[a-f0-9]+\.tmp$/),
      'wx',
      0o640,
    ]);
    expect(fchmod).toHaveBeenCalledWith(Buffer.from('handle'), 0o640);
    expect(createWriteStream.mock.calls[0]).toEqual([Buffer.from('handle')]);
    expect(rename).toHaveBeenCalledWith(
      expect.stringMatching(/^\/etc\/example\.conf\.muxus-[a-f0-9]+\.tmp$/),
      '/etc/example.conf',
    );
  });
});
