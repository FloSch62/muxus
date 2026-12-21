import { EventEmitter } from 'node:events';
import { mkdtemp, open, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalCopy } from '../../../electron/src/local-open.js';
import { localCopyRoot, registerFileHandlers } from '../../../electron/src/file-ipc.js';

type Handler = (event: { sender: Renderer }, ...args: unknown[]) => Promise<unknown>;
const { handlers, launch, watch } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  launch: vi.fn(async () => ''),
  watch: vi.fn(),
}));

let root: string;
let copy: LocalCopy;

vi.mock('../../../electron/node_modules/electron', () => ({
  app: { getPath: () => root, on: vi.fn() },
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  shell: { openPath: launch },
}));
vi.mock('../../../electron/src/main-log.js', () => ({ mainLog: vi.fn() }));
vi.mock('../../../electron/src/managed-windows.js', () => ({ isManagedWindowSender: () => true }));
vi.mock('../../../electron/src/local-open.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../electron/src/local-open.js')>();
  return {
    ...actual,
    async createLocalCopy(directory: string, name: string) {
      copy = await actual.createLocalCopy(directory, name);
      return copy;
    },
    markAsDownloaded: vi.fn(),
    runOpener: launch,
    LocalCopyWatcher: class {
      close = vi.fn();
      constructor() { watch(); }
    },
  };
});
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, open: vi.fn(actual.open) };
});

class Renderer extends EventEmitter {
  readonly id = 1;
  private destroyed = false;
  isDestroyed() { return this.destroyed; }
  destroy() {
    this.destroyed = true;
    this.emit('destroyed');
  }
  invoke(operation: string, ...args: unknown[]) {
    return handlers.get(`muxus:local-open:${operation}`)!({ sender: this }, ...args);
  }
}

registerFileHandlers();
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'muxus-file-ipc-'));
});
afterEach(async () => {
  vi.clearAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe('local copies when a window closes', () => {
  it('closes the handle and removes the private folder if the window closes during creation', async () => {
    const sender = new Renderer();
    const pending = sender.invoke('begin', 'notes.txt');
    sender.destroy();
    expect(await pending).toBeUndefined();
    expect(copy.handle.fd).toBe(-1);
    expect(await readdir(localCopyRoot())).toEqual([]);
  });

  it('leaves the opened file for the program without watching it for a closed window', async () => {
    const sender = new Renderer();
    const id = await sender.invoke('begin', 'notes.txt');
    await sender.invoke('write', id, Buffer.from('notes'));
    launch.mockImplementationOnce(async () => {
      sender.destroy();
      return '';
    });
    expect(await sender.invoke('finish', id, { kind: 'default' })).toEqual({ ok: true });
    expect(launch).toHaveBeenCalledOnce();
    expect(watch).not.toHaveBeenCalled();
    expect(await readFile(copy.file, 'utf8')).toBe('notes');
  });

  it('closes a reader that finishes opening after its window closes', async () => {
    const sender = new Renderer();
    const id = await sender.invoke('begin', 'notes.txt');
    await sender.invoke('write', id, Buffer.from('notes'));
    await sender.invoke('finish', id, { kind: 'default' });
    const pending = sender.invoke('read', id, 0);
    sender.destroy();
    expect(await pending).toBeUndefined();
    expect(open).toHaveBeenLastCalledWith(copy.file, 'r');
    const reader = await vi.mocked(open).mock.results.at(-1)!.value;
    expect(reader.fd).toBe(-1);
  });
});
