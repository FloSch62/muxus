import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SrLanguageId, SrLanguageServerMessage } from '@muxus/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { srplsAsset } from '../../../server/src/sr-language/release.js';
import { SrLanguageService } from '../../../server/src/sr-language/service.js';

// Sets up config checking for real on this system: the pinned srpls build
// and Nokia's YANG models come from GitHub, are unpacked into a scratch home
// folder and check configs written with Windows line endings. Opt-in because
// it needs the network; CI runs it on each system Muxus is built for.
const enabled = process.env.MUXUS_SRPLS_SMOKE === '1';

type Message<Op extends SrLanguageServerMessage['op']> = Extract<SrLanguageServerMessage, { op: Op }>;

const CONFIGS: Array<{ language: SrLanguageId; version: string; text: string; bogusLine: number; completeAt: { line: number; character: number } }> = [
  {
    language: 'sros',
    version: '25.10.R1',
    text: [
      '# TiMOS-B-25.10.R1 both/x86_64 Nokia 7750 SR Copyright (c) 2000-2025 Nokia.',
      'configure {',
      '    port 1/1/c1 {',
      '        admin-state enable',
      '        bogus-leaf 5',
      '        ',
      '    }',
      '}',
      '',
    ].join('\r\n'),
    bogusLine: 4,
    completeAt: { line: 5, character: 8 },
  },
  {
    language: 'srlinux',
    version: '26.3.1',
    text: [
      '# version=26.3.1',
      'interface ethernet-1/1 {',
      '    admin-state enable',
      '    bogus-leaf 5',
      '    ',
      '}',
      '',
    ].join('\r\n'),
    bogusLine: 3,
    completeAt: { line: 4, character: 4 },
  },
];

describe.runIf(enabled)('SR config checking on this system', () => {
  let scratch: string;
  let service: SrLanguageService;
  const messages: SrLanguageServerMessage[] = [];
  let session: ReturnType<SrLanguageService['openSession']>;
  let nextId = 1;

  const waitFor = async <Op extends SrLanguageServerMessage['op']>(
    op: Op,
    match: (message: Message<Op>) => boolean,
    timeout = 120_000,
  ): Promise<Message<Op>> => {
    const started = Date.now();
    for (;;) {
      const found = messages.find((message): message is Message<Op> => message.op === op && match(message as Message<Op>));
      if (found) return found;
      const failed = messages.find((message) => message.op === 'server' && message.state.status === 'failed');
      if (failed) throw new Error(`srpls failed: ${JSON.stringify(failed)}`);
      if (Date.now() - started > timeout) throw new Error(`timed out waiting for ${op}; got ${JSON.stringify(messages.slice(-5))}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  const call = async (request: Extract<Parameters<typeof session.handle>[0], { op: 'call' }>['call']) => {
    const id = nextId++;
    session.handle({ op: 'call', id, call: request });
    const result = await waitFor('result', (message) => message.id === id);
    if (result.error) throw new Error(result.error);
    return result.result;
  };

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(os.tmpdir(), 'muxus-srpls-os-'));
    // CI runners share addresses, and GitHub limits what an address may ask
    // its API without a token.
    const token = process.env.GITHUB_TOKEN;
    const fetchWithToken: typeof fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (!token || url.hostname !== 'api.github.com') return fetch(input, init);
      const headers = new Headers(init?.headers);
      headers.set('authorization', `Bearer ${token}`);
      return fetch(input, { ...init, headers });
    };
    service = new SrLanguageService({
      dataDirectory: path.join(scratch, 'data'),
      home: path.join(scratch, 'home'),
      idleMs: 600_000,
      fetch: fetchWithToken,
    });
    session = service.openSession((message) => messages.push(message));
  });

  afterAll(async () => {
    await service?.close();
    // Windows lets go of srpls.exe a moment after it exits.
    if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  });

  it('has a pinned srpls build for this system', () => {
    expect(srplsAsset()).toBeDefined();
  });

  it.each(CONFIGS)('downloads what $language needs and checks a config with it', async ({ language, version, text, bogusLine, completeAt }) => {
    const doc = `smoke-${language}`;
    messages.length = 0;
    session.handle({ op: 'open', doc, language, text });
    if ((await service.status()).serverInstalled) {
      await waitFor('server', (message) => message.language === language && message.state.status === 'running');
    } else {
      await waitFor('server', (message) => message.language === language && message.state.status === 'missing');
      session.handle({ op: 'setup', language });
    }

    // What the status bar's Set up does next: the models the file asks for.
    const missing = await waitFor('document', (message) => message.doc === doc && Boolean(message.state.downloadVersion));
    expect(missing.state).toMatchObject({ version, modelsMissing: true, downloadVersion: version });
    session.handle({ op: 'setup', language, version });

    await waitFor('document', (message) => message.doc === doc && message.state.modelsLoaded === true && !message.state.loadingModels);
    const diagnostics = await waitFor('diagnostics', (message) => message.doc === doc && message.diagnostics.length > 0);
    const bogus = diagnostics.diagnostics.find((diagnostic) => diagnostic.message.includes('bogus-leaf'));
    expect(bogus?.range.start.line).toBe(bogusLine);

    const completion = (await call({ method: 'completion', doc, position: completeAt })) as { items: Array<{ label: string }> } | Array<{ label: string }>;
    const labels = (Array.isArray(completion) ? completion : completion.items).map((item) => item.label);
    expect(labels).toContain('description');

    const status = await service.status();
    expect(status.models[language].map((model) => model.version)).toEqual([version]);
    expect(status.models[language][0]!.bytes).toBeGreaterThan(1024 * 1024);
    expect(status.running[language]?.memoryBytes).toBeGreaterThan(20 * 1024 * 1024);
  }, 300_000);

  it('starts srpls again on Restart and checks the open configs again', async () => {
    const pid = (await service.status()).running.sros?.pid;
    messages.length = 0;
    session.handle({ op: 'restart', language: 'sros' });
    await waitFor('server', (message) => message.language === 'sros' && message.state.status === 'running');
    await waitFor('diagnostics', (message) => message.doc === 'smoke-sros' && message.diagnostics.length > 0);
    expect((await service.status()).running.sros?.pid).not.toBe(pid);
  }, 120_000);

  it('removes models from the settings, also those srpls has loaded', async () => {
    expect((await service.status()).running.srlinux).not.toBeNull();
    expect(await service.removeModels('srlinux', '26.3.1')).toBe(true);
    await service.close();
    expect(await service.removeModels('sros', '25.10.R1')).toBe(true);
    expect((await service.status()).models).toEqual({ sros: [], srlinux: [] });
  }, 60_000);
});
