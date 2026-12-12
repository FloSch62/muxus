import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../../client/src/api/http.js';
import {
  editorFileUrl,
  READ_AHEAD_MAX_BYTES,
  readEditorFile,
  readEditorFileAhead,
} from '../../../client/src/editor-files.js';

vi.mock('../../../client/src/api/http.js', () => ({
  apiFetch: vi.fn(),
}));

const apiFetchMock = vi.mocked(apiFetch);
const file = (content: string) => ({ path: '/etc/hosts', content, size: content.length });

/** Each test reads a file of its own: a read ahead is remembered by its address. */
let url: string;
let serial = 0;

beforeEach(() => {
  vi.useFakeTimers();
  apiFetchMock.mockReset();
  url = editorFileUrl('sftp', 'conn-1', `/etc/hosts-${serial++}`);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('where the editor reads a file', () => {
  it('asks the session a remote file is on, and this computer for its own', () => {
    expect(editorFileUrl('sftp', 'conn-1', '/etc/my hosts')).toBe('/api/sftp/conn-1/file?path=%2Fetc%2Fmy%20hosts');
    expect(editorFileUrl('local', undefined, 'C:\\notes.txt')).toBe('/api/local-files/file?path=C%3A%5Cnotes.txt');
  });
});

describe('a file read ahead of the editor', () => {
  it('is handed to the editor, which then does not ask again', async () => {
    apiFetchMock.mockResolvedValueOnce(file('ahead'));

    readEditorFileAhead(url);
    const read = await readEditorFile(url);

    expect(read).toEqual(file('ahead'));
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('is asked for once, however often the button is pressed', async () => {
    apiFetchMock.mockResolvedValue(file('once'));

    readEditorFileAhead(url);
    readEditorFileAhead(url);

    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    await readEditorFile(url);
  });

  it('is used once: a later open or a reload reads the file afresh', async () => {
    apiFetchMock.mockResolvedValueOnce(file('ahead')).mockResolvedValueOnce(file('afresh'));

    readEditorFileAhead(url);
    await readEditorFile(url);

    expect(await readEditorFile(url)).toEqual(file('afresh'));
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('is given up when the editor does not ask for it', async () => {
    apiFetchMock.mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValueOnce(file('later'));

    readEditorFileAhead(url);
    const signal = (apiFetchMock.mock.calls[0]![1] as RequestInit).signal!;
    await vi.advanceTimersByTimeAsync(1_999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(signal.aborted).toBe(true);
    // What is opened after that is read afresh.
    expect(await readEditorFile(url)).toEqual(file('later'));
  });

  it('is not given up once the editor has it, however long it takes', async () => {
    let arrive!: (value: unknown) => void;
    apiFetchMock.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));

    readEditorFileAhead(url);
    const signal = (apiFetchMock.mock.calls[0]![1] as RequestInit).signal!;
    const read = readEditorFile(url);
    await vi.advanceTimersByTimeAsync(10_000);
    arrive(file('slow'));

    expect(signal.aborted).toBe(false);
    expect(await read).toEqual(file('slow'));
  });

  it('fails for the editor that took it, and for nobody when nobody did', async () => {
    const refusal = Object.assign(new Error('this appears to be a binary file'), { status: 415 });
    apiFetchMock.mockRejectedValue(refusal);

    readEditorFileAhead(url);
    await expect(readEditorFile(url)).rejects.toBe(refusal);

    // Not taken: the failure must not surface as an unhandled rejection.
    readEditorFileAhead(url);
    await vi.advanceTimersByTimeAsync(2_000);
  });

  it('reads without one when the editor is asked first', async () => {
    apiFetchMock.mockResolvedValueOnce(file('plain'));

    expect(await readEditorFile(url)).toEqual(file('plain'));
    expect(apiFetchMock).toHaveBeenCalledWith(url);
  });

  it('is for files that arrive within the head start', () => {
    expect(READ_AHEAD_MAX_BYTES).toBe(512 * 1024);
  });
});
