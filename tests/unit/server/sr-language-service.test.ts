import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SrLanguageServerMessage } from '@muxus/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { srplsBinaryPath } from '../../../server/src/sr-language/install.js';
import { SRPLS_VERSION } from '../../../server/src/sr-language/release.js';
import { SrLanguageService } from '../../../server/src/sr-language/service.js';

const FAKE_SRPLS = fileURLToPath(new URL('./fixtures/fake-srpls.mjs', import.meta.url));

let scratch: string;
let service: SrLanguageService | undefined;

beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'muxus-srpls-service-'));
});
afterEach(async () => {
  await service?.close();
  service = undefined;
  await rm(scratch, { recursive: true, force: true });
});

function fakeService(options: { idleMs?: number; command?: boolean } = {}): SrLanguageService {
  service = new SrLanguageService({
    dataDirectory: path.join(scratch, 'data'),
    home: scratch,
    idleMs: options.idleMs ?? 60_000,
    // No network in tests: the list of releases is empty.
    fetch: (async () => new Response('[]', { status: 200 })) as unknown as typeof fetch,
    ...(options.command === false ? {} : { command: () => ({ command: process.execPath, args: [FAKE_SRPLS] }) }),
  });
  return service;
}

function connect(target: SrLanguageService) {
  const messages: SrLanguageServerMessage[] = [];
  const session = target.openSession((message) => messages.push(message));
  const waitFor = async <T extends SrLanguageServerMessage>(match: (message: SrLanguageServerMessage) => message is T, timeout = 5_000): Promise<T> => {
    const started = Date.now();
    for (;;) {
      const found = messages.find(match);
      if (found) return found;
      if (Date.now() - started > timeout) throw new Error(`timed out; got ${JSON.stringify(messages.slice(-5))}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  let nextId = 1;
  const call = async (call: Parameters<typeof session.handle>[0] extends infer M ? M extends { op: 'call'; call: infer C } ? C : never : never) => {
    const id = nextId++;
    session.handle({ op: 'call', id, call });
    const result = await waitFor((message): message is Extract<SrLanguageServerMessage, { op: 'result' }> => message.op === 'result' && message.id === id);
    if (result.error) throw new Error(result.error);
    return result.result;
  };
  return { messages, session, waitFor, call };
}

const serverState = (language: 'sros' | 'srlinux', status: string) =>
  (message: SrLanguageServerMessage): message is Extract<SrLanguageServerMessage, { op: 'server' }> =>
    message.op === 'server' && message.language === language && message.state.status === status;

describe('srpls service', () => {
  it('says srpls must be set up before anything is downloaded', async () => {
    const target = fakeService({ command: false });
    const { session, waitFor } = connect(target);
    session.handle({ op: 'open', doc: 'file:///r1.cfg', language: 'sros', text: 'configure {\n}\n' });
    const missing = await waitFor(serverState('sros', 'missing'));
    expect(missing.state.serverVersion).toBe(SRPLS_VERSION);
    expect((await target.status()).serverInstalled).toBe(false);
  });

  it('starts srpls for an open file and passes on its checks, state and answers', async () => {
    const target = fakeService();
    const { session, waitFor, call, messages } = connect(target);
    session.handle({ op: 'open', doc: 'file:///r1.cfg', language: 'sros', text: 'configure {\n    bogus 1\n}\n' });

    const running = await waitFor(serverState('sros', 'running'));
    expect(running.state.tokenTypes).toEqual(['keyword', 'property']);
    const diagnostics = await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'diagnostics' }> => message.op === 'diagnostics' && message.diagnostics.length > 0,
    );
    expect(diagnostics.doc).toBe('file:///r1.cfg');
    expect(diagnostics.diagnostics[0]).toMatchObject({
      message: "Unknown path element 'bogus'",
      severity: 1,
      range: { start: { line: 1, character: 4 }, end: { line: 1, character: 9 } },
    });
    await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'document' }> =>
        message.op === 'document' && message.state.version === '25.10.R1' && message.state.modelsLoaded === true,
    );
    // The same state twice is sent once.
    expect(messages.filter((message) => message.op === 'document' && message.state.version === '25.10.R1')).toHaveLength(1);

    const completion = (await call({ method: 'completion', doc: 'file:///r1.cfg', position: { line: 1, character: 4 } })) as {
      items: Array<{ label: string }>;
    };
    expect(completion.items.map((item) => item.label)).toEqual(['admin-state', 'description']);

    session.handle({ op: 'change', doc: 'file:///r1.cfg', text: 'configure {\n    bogus 1\n    bogus 2\n}\n' });
    await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'diagnostics' }> => message.op === 'diagnostics' && message.diagnostics.length === 2,
    );
    expect(await call({ method: 'setVersion', doc: 'file:///r1.cfg', version: '25.10.R3' })).toBe(
      '# version=25.10.R3\nconfigure {\n    bogus 1\n    bogus 2\n}\n',
    );
    expect(await call({ method: 'platforms', language: 'srlinux' })).toEqual(['7220-IXR-D3L']);
    await expect(call({ method: 'hover', doc: 'file:///other.cfg', position: { line: 0, character: 0 } })).rejects.toThrow(
      'That file is not open.',
    );

    const status = await target.status();
    expect(status.running.sros?.pid).toBeGreaterThan(0);
    expect(status.running.srlinux?.pid).toBeGreaterThan(0);
  });

  it('stops srpls a while after the last file of its language closes, and not while one is open', async () => {
    const target = fakeService({ idleMs: 150 });
    const first = connect(target);
    const second = connect(target);
    first.session.handle({ op: 'open', doc: 'a', language: 'srlinux', text: 'set / system\n' });
    second.session.handle({ op: 'open', doc: 'b', language: 'srlinux', text: 'set / system\n' });
    await first.waitFor(serverState('srlinux', 'running'));

    first.session.handle({ op: 'close', doc: 'a' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await target.status()).running.srlinux).not.toBeNull();

    // A window that goes away closes its files.
    first.messages.length = 0;
    second.session.close();
    await first.waitFor(serverState('srlinux', 'stopped'), 3_000);
    expect((await target.status()).running.srlinux).toBeNull();

    // Opening a file again starts it again.
    first.messages.length = 0;
    first.session.handle({ op: 'open', doc: 'a', language: 'srlinux', text: 'set / system\n' });
    await first.waitFor(serverState('srlinux', 'running'));
  });

  it('reports why srpls crashed, starts it again a few times, then gives up', async () => {
    const target = fakeService();
    const { session, waitFor, messages } = connect(target);
    session.handle({ op: 'open', doc: 'bad', language: 'srlinux', text: 'PANIC\n' });

    const failed = await waitFor(serverState('srlinux', 'failed'));
    expect(failed.state.message).toBe('srpls stopped (exit code 2): panic: runtime error: index out of range [3] with length 3');

    // Three runs in a minute, then it stays stopped until asked.
    await new Promise((resolve) => setTimeout(resolve, 3_500));
    const starts = messages.filter(serverState('srlinux', 'starting')).length;
    expect(starts).toBe(3);

    session.handle({ op: 'change', doc: 'bad', text: 'set / system\n' });
    messages.length = 0;
    session.handle({ op: 'restart', language: 'srlinux' });
    await waitFor(serverState('srlinux', 'running'));
  }, 10_000);

  it('restarts a running srpls when asked', async () => {
    const target = fakeService();
    const { session, waitFor, messages } = connect(target);
    session.handle({ op: 'open', doc: 'r1', language: 'sros', text: 'configure {\n}\n' });
    await waitFor(serverState('sros', 'running'));
    const before = (await target.status()).running.sros?.pid;

    await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'document' }> => message.op === 'document' && message.state.modelsLoaded === true,
    );
    messages.length = 0;
    session.handle({ op: 'restart', language: 'sros' });
    await waitFor(serverState('sros', 'stopped'));
    await waitFor(serverState('sros', 'running'));
    // Shown as loading until the new srpls has read the models again.
    const documents = () => messages.filter((message) => message.op === 'document').map((message) => message.state.loadingModels === true);
    await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'document' }> =>
        message.op === 'document' && message.state.modelsLoaded === true && message.state.loadingModels === undefined,
    );
    expect(documents()).toEqual([true, false]);
    const after = (await target.status()).running.sros?.pid;
    expect(after).toBeGreaterThan(0);
    expect(after).not.toBe(before);
  });

  it('lists the models on disk with their size', async () => {
    const target = fakeService();
    await mkdir(path.join(scratch, '.srpls', 'sros', 'yang', 'latest_sros_25.10.R1'), { recursive: true });
    await mkdir(path.join(scratch, '.srpls', 'sros', 'yang', 'latest_sros_24.7.R2'), { recursive: true });
    await mkdir(path.join(scratch, '.srpls', 'sros', 'yang', '.muxus-staging'), { recursive: true });
    const status = await target.status();
    expect(status.models.sros.map((model) => model.version)).toEqual(['25.10.R1', '24.7.R2']);
    expect(status.models.srlinux).toEqual([]);
    expect(status.modelsDirectory).toBe(path.join(scratch, '.srpls'));
    expect(await target.removeModels('sros', '24.7.R2')).toBe(true);
    expect((await target.status()).models.sros.map((model) => model.version)).toEqual(['25.10.R1']);
  });
});

// The downloaded program is a script that starts the fake srpls: not on Windows.
describe.skipIf(process.platform === 'win32')('srpls updates', () => {
  const program = Buffer.from(`#!/bin/sh\nexec "${process.execPath}" "${FAKE_SRPLS}" "$@"\n`);
  const asset = {
    name: 'srpls-linux-amd64',
    url: 'https://example.invalid/srpls-linux-amd64',
    sha256: createHash('sha256').update(program).digest('hex'),
  };
  const data = () => path.join(scratch, 'data');
  const exists = (file: string) => stat(file).then(() => true, () => false);

  async function setUpBefore(version: string): Promise<void> {
    const binary = srplsBinaryPath(data(), asset, version);
    await mkdir(path.dirname(binary), { recursive: true });
    await writeFile(binary, program, { mode: 0o755 });
  }

  function updatingService(download: () => Response) {
    let downloads = 0;
    service = new SrLanguageService({
      dataDirectory: data(),
      home: scratch,
      idleMs: 60_000,
      asset,
      fetch: (async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url !== asset.url) return new Response('[]', { status: 200 });
        downloads++;
        return download();
      }) as typeof fetch,
    });
    return { target: service, downloads: () => downloads };
  }

  const runningRelease = (language: 'sros' | 'srlinux', version: string) =>
    (message: SrLanguageServerMessage): message is Extract<SrLanguageServerMessage, { op: 'server' }> =>
      message.op === 'server' && message.language === language && message.state.status === 'running' && message.state.serverVersion === version;

  async function gone(file: string): Promise<void> {
    const started = Date.now();
    while (await exists(file)) {
      if (Date.now() - started > 5_000) throw new Error(`${file} is still there`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  it('downloads the pinned srpls in place of the release set up before, and removes that one', async () => {
    await setUpBefore('0.1.0');
    const { target, downloads } = updatingService(() => new Response(new Uint8Array(program)));
    const { session, waitFor, messages } = connect(target);
    session.handle({ op: 'open', doc: 'r1', language: 'sros', text: 'configure {\n    bogus 1\n}\n' });

    const running = await waitFor(runningRelease('sros', SRPLS_VERSION));
    expect(running.state.message).toBeUndefined();
    expect(messages.some((message) => message.op === 'server' && message.state.status === 'installing' && message.state.updatingFrom === '0.1.0')).toBe(true);
    await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'diagnostics' }> => message.op === 'diagnostics' && message.diagnostics.length > 0,
    );
    await gone(path.join(data(), '0.1.0'));
    expect(await exists(srplsBinaryPath(data(), asset))).toBe(true);
    expect(downloads()).toBe(1);
    const status = await target.status();
    expect(status.serverInstalled).toBe(true);
    expect(status.previousVersion).toBeUndefined();
  });

  it('keeps checking with the release before while the new one cannot be downloaded, and tries again on Restart', async () => {
    await setUpBefore('0.1.0');
    let published = false;
    const { target, downloads } = updatingService(() =>
      published ? new Response(new Uint8Array(program)) : new Response('busy', { status: 503 }),
    );
    const { session, waitFor, messages } = connect(target);
    session.handle({ op: 'open', doc: 'r1', language: 'sros', text: 'configure {\n    bogus 1\n}\n' });

    const running = await waitFor(runningRelease('sros', '0.1.0'));
    expect(running.state.message).toBe(
      `srpls ${SRPLS_VERSION} could not be downloaded, so 0.1.0 checks until it can. GitHub answered 503 for srpls-linux-amd64.`,
    );
    await waitFor(
      (message): message is Extract<SrLanguageServerMessage, { op: 'diagnostics' }> => message.op === 'diagnostics' && message.diagnostics.length > 0,
    );
    expect(await target.status()).toMatchObject({ serverInstalled: false, previousVersion: '0.1.0' });

    // The other language does not try the download again right away.
    session.handle({ op: 'open', doc: 'leaf1', language: 'srlinux', text: 'set / system\n' });
    await waitFor(runningRelease('srlinux', '0.1.0'));
    expect(downloads()).toBe(1);

    published = true;
    messages.length = 0;
    session.handle({ op: 'restart', language: 'sros' });
    await waitFor(runningRelease('sros', SRPLS_VERSION));
    // SR Linux moves to the new release before the old one is removed.
    await waitFor(runningRelease('srlinux', SRPLS_VERSION));
    await gone(path.join(data(), '0.1.0'));
    expect(downloads()).toBe(2);
    expect(await target.status()).toMatchObject({ serverInstalled: true });
  });

  it('removes releases an earlier update left behind once the pinned one runs', async () => {
    await setUpBefore('0.1.0');
    await setUpBefore(SRPLS_VERSION);
    const { target, downloads } = updatingService(() => new Response('unused', { status: 500 }));
    const { session, waitFor } = connect(target);
    session.handle({ op: 'open', doc: 'r1', language: 'sros', text: 'configure {\n}\n' });
    await waitFor(runningRelease('sros', SRPLS_VERSION));
    await gone(path.join(data(), '0.1.0'));
    expect(downloads()).toBe(0);
  });
});
