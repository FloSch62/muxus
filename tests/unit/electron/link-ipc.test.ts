import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerLinkHandlers } from '../../../electron/src/link-ipc.js';

type Handler = (event: object, ...args: unknown[]) => Promise<unknown>;
const { handlers, linkEnvironments, openExternal } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  linkEnvironments: [] as (string | undefined)[],
  openExternal: vi.fn(async () => undefined),
}));

vi.mock('../../../electron/node_modules/electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => tmpdir(),
    getApplicationNameForProtocol: () => '',
    on: vi.fn(),
  },
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  shell: { openExternal },
}));
vi.mock('../../../electron/src/main-log.js', () => ({ mainLog: vi.fn() }));
vi.mock('../../../electron/src/managed-windows.js', () => ({ isManagedWindowSender: () => true }));
vi.mock('../../../electron/src/web-pages.js', () => ({
  forwardOfRequest: () => undefined,
  handleWebCertificateError: () => false,
  isPageKey: () => true,
  isPageProxy: () => true,
  isWebUrl: () => true,
  registerWebPages: vi.fn(),
}));
vi.mock('../../../electron/src/link-handlers.js', () => {
  class Handlers {
    constructor(options: { env?: { PATH?: string } }) { linkEnvironments.push(options.env?.PATH); }
    async state() { return { ssh: false, telnet: false }; }
  }
  return {
    LinuxLinkHandlers: Handlers,
    SystemLinkHandlers: Handlers,
    withoutAppImagePaths: (environment: object) => environment,
  };
});

let folder: string;
let settle: () => void;
const launchPath = process.env.PATH;
const settled = vi.fn();

function ask(channel: string, ...args: unknown[]): Promise<unknown> {
  const answer = handlers.get(channel)!({}, ...args);
  void answer.then(settled);
  return answer;
}

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'muxus-link-ipc-'));
  process.env.PATH = '/nowhere';
  registerLinkHandlers(() => false, vi.fn(), new Promise((resolve) => { settle = resolve; }));
});
afterEach(async () => {
  process.env.PATH = launchPath;
  vi.clearAllMocks();
  await rm(folder, { recursive: true, force: true });
});

/** What a window asked for has no answer yet; then the login shell's PATH is there. */
async function finishLoginShell(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(settled).not.toHaveBeenCalled();
  process.env.PATH = folder;
  settle();
}

describe('a window that asks while the login shell is still being read', () => {
  it.runIf(process.platform === 'linux')('hears of a browser only the login shell knows', async () => {
    await writeFile(path.join(folder, 'google-chrome'), '#!/bin/sh\n', { mode: 0o755 });
    const answer = ask('muxus:web:browsers', 'page');
    await finishLoginShell();
    expect(await answer).toEqual({ gatewayName: 'Chrome', running: false });
  });

  it('has its page opened once the browser can be found', async () => {
    const answer = ask('muxus:web:open-browser', { key: 'page', url: 'https://router.example' });
    await finishLoginShell();
    expect(await answer).toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://router.example');
  });

  it.runIf(process.platform === 'linux')('has links registered with the PATH that lasts', async () => {
    const answer = ask('muxus:link-handlers:get');
    await finishLoginShell();
    expect(await answer).toEqual({ ssh: false, telnet: false });
    expect(linkEnvironments).toEqual([folder]);
  });
});
