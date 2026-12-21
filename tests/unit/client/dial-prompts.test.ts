import { afterEach, describe, expect, it } from 'vitest';
import { setWindowPromptHost, windowDialHandlers, type WindowPrompt } from '../../../client/src/dial-prompts.js';

const request = { name: 'Sign in', instructions: '', prompts: [{ prompt: 'Password:', echo: false }] };
const key = { host: 'h', port: 22, fingerprint: 'SHA256:test', keyType: 'ed25519', state: 'new' } as const;

describe('window dial prompts', () => {
  afterEach(() => setWindowPromptHost(undefined));

  function host() {
    const shown: WindowPrompt[] = [];
    setWindowPromptHost((prompt) => {
      shown.push(prompt);
      return () => shown.splice(shown.indexOf(prompt), 1);
    });
    return shown;
  }

  it('queues a prompt and passes the answer back', async () => {
    const shown = host();
    const answer = windowDialHandlers().onAuthPrompt(request);
    expect(shown).toHaveLength(1);
    const prompt = shown[0];
    if (prompt?.kind !== 'auth') throw new Error('Expected a sign-in prompt');
    prompt.resolve({ answers: ['x'] });
    await expect(answer).resolves.toEqual({ answers: ['x'] });
  });

  it('closing one panel leaves a different panel’s prompt answerable', async () => {
    const shown = host();
    const panel = new AbortController();
    const cancelled = windowDialHandlers(panel.signal).onAuthPrompt(request);
    const other = windowDialHandlers().onHostKey(key);
    panel.abort();
    await expect(cancelled).resolves.toBeNull();
    expect(shown).toHaveLength(1);
    const prompt = shown[0];
    if (prompt?.kind !== 'host-key') throw new Error('Expected a host-key prompt');
    prompt.resolve(true);
    await expect(other).resolves.toBe(true);
  });

  it('takes back waiting prompts and answers them as cancelled when the dial gives up', async () => {
    const shown = host();
    const abort = new AbortController();
    const handlers = windowDialHandlers(abort.signal);
    const auth = handlers.onAuthPrompt(request);
    const hostKey = handlers.onHostKey(key);
    expect(shown).toHaveLength(2);

    abort.abort();

    await expect(auth).resolves.toBeNull();
    await expect(hostKey).resolves.toBe(false);
    expect(shown).toHaveLength(0);
    // A prompt asked after the abort is never shown.
    await expect(handlers.onAuthPrompt(request)).resolves.toBeNull();
    expect(shown).toHaveLength(0);
  });
});
