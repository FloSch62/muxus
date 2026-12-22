import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TunnelRecord } from '@muxus/shared';
import { DialError, dialProfile, type DialHandlers } from '../../../client/src/api/dial.js';
import { startTunnel } from '../../../client/src/api/tunnels.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

/** The socket a dial opens, with the server's side played by the test. */
class FakeSocket {
  static readonly OPEN = 1;
  static opened: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.opened.push(this);
  }
  send(frame: string): void {
    this.sent.push(JSON.parse(frame) as Record<string, unknown>);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
  /** A frame from the server. */
  says(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const PROFILE = { kind: 'ssh', target: 'build-01' } as const;
const handlers = (extra: Partial<DialHandlers> = {}): DialHandlers => ({
  onAuthPrompt: vi.fn(() => Promise.resolve(null)),
  onHostKey: vi.fn(() => Promise.resolve(false)),
  ...extra,
});
const socket = () => FakeSocket.opened.at(-1)!;

beforeEach(() => {
  FakeSocket.opened = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { location: { protocol: 'http:', host: '127.0.0.1:3001' } });
  usePrefsStore.setState({ sshKeepaliveIntervalSeconds: 30 });
});
afterEach(() => vi.unstubAllGlobals());

describe('a connection without a terminal', () => {
  it('asks the server for the host and hands back the connection it made', async () => {
    const closed = vi.fn();
    const dialing = dialProfile(PROFILE, handlers({ onClosed: closed }));
    socket().onopen?.();
    expect(socket().url).toBe('ws://127.0.0.1:3001/ws/terminal');
    // The profile goes as it is, with the keepalive of the settings.
    expect(socket().sent).toEqual([{ op: 'dial', profile: { ...PROFILE, keepaliveIntervalSeconds: 30 } }]);
    socket().says({ op: 'ready', connId: 'conn-1' });
    const dialed = await dialing;
    expect(dialed.connId).toBe('conn-1');

    // Letting go of it is not the connection going away.
    dialed.close();
    expect(socket().closed).toBe(true);
    expect(closed).not.toHaveBeenCalled();
  });

  it('tells when the connection goes away by itself, with the server’s reason', async () => {
    const closed = vi.fn();
    const dialing = dialProfile(PROFILE, handlers({ onClosed: closed }));
    socket().onopen?.();
    socket().says({ op: 'ready', connId: 'conn-1' });
    await dialing;
    socket().says({ op: 'exit', message: 'Connection lost.', reason: 'disconnected' });
    socket().close();
    expect(closed).toHaveBeenCalledWith('Connection lost.');
  });

  it('passes the login’s questions on and its answers back', async () => {
    const asked = handlers({
      onAuthPrompt: vi.fn(() => Promise.resolve({ answers: ['secret'] } as never)),
      onHostKey: vi.fn(() => Promise.resolve(true)),
    });
    const dialing = dialProfile(PROFILE, asked);
    socket().onopen?.();
    socket().says({ op: 'host-key', host: 'build-01', port: 22 });
    socket().says({ op: 'auth-prompt', name: 'Password', instructions: '', prompts: [{ prompt: 'Password:', echo: false }] });
    await vi.waitFor(() => expect(socket().sent).toHaveLength(3));
    expect(socket().sent.slice(1)).toEqual([
      { op: 'host-key-response', accept: true },
      { op: 'auth-response', answers: ['secret'] },
    ]);
    socket().says({ op: 'ready', connId: 'conn-1' });
    await dialing;
  });

  it('fails with what the server said, or the last thing it reported', async () => {
    const refused = dialProfile(PROFILE, handlers());
    socket().onopen?.();
    socket().says({ op: 'exit', code: 1, message: 'Permission denied.', reason: 'failed' });
    await expect(refused).rejects.toMatchObject({ name: 'DialError', message: 'Permission denied.', unanswered: false, cancelled: false });
    expect(socket().closed).toBe(true);

    const dropped = dialProfile(PROFILE, handlers());
    socket().onopen?.();
    socket().says({ op: 'status', message: 'Connecting to build-01…' });
    socket().close();
    await expect(dropped).rejects.toThrow('Connecting to build-01…');

    const unreachable = dialProfile(PROFILE, handlers());
    socket().onerror?.();
    await expect(unreachable).rejects.toThrow('could not reach the Muxus backend');
  });
});

describe('a connection nobody asked for', () => {
  it('is marked as quiet, so the server asks nothing', async () => {
    const onAuthPrompt = vi.fn(() => Promise.resolve(null));
    const onHostKey = vi.fn(() => Promise.resolve(false));
    const dialing = dialProfile(PROFILE, { onAuthPrompt, onHostKey }, undefined, { quiet: true });
    socket().onopen?.();
    expect(socket().sent).toEqual([{ op: 'dial', profile: { ...PROFILE, keepaliveIntervalSeconds: 30 }, quiet: true }]);
    socket().says({ op: 'ready', connId: 'conn-2' });
    expect((await dialing).connId).toBe('conn-2');
    expect(onAuthPrompt).not.toHaveBeenCalled();
    expect(onHostKey).not.toHaveBeenCalled();
  });

  it('fails as unanswered where a person would have been asked', async () => {
    const dialing = dialProfile(PROFILE, handlers(), undefined, { quiet: true });
    socket().onopen?.();
    socket().says({
      op: 'exit',
      code: 1,
      message: 'The login asks for something only you can give.',
      reason: 'failed',
      unanswered: true,
    });
    const error = await dialing.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DialError);
    expect(error).toMatchObject({ unanswered: true, cancelled: false });
  });

  it('fails as plainly unreachable otherwise', async () => {
    const dialing = dialProfile(PROFILE, handlers(), undefined, { quiet: true });
    socket().onopen?.();
    socket().says({ op: 'exit', code: 1, message: 'Timed out.', reason: 'failed' });
    await expect(dialing).rejects.toMatchObject({ message: 'Timed out.', unanswered: false });
  });
});

describe('giving up on a connection', () => {
  it('ends a dial under way and closes its socket', async () => {
    const abort = new AbortController();
    const dialing = dialProfile(PROFILE, handlers(), abort.signal);
    socket().onopen?.();
    abort.abort();
    await expect(dialing).rejects.toMatchObject({ name: 'DialError', cancelled: true, unanswered: false });
    expect(socket().closed).toBe(true);
  });

  it('ends as cancelled when the person cancels the sign-in, not with the last status', async () => {
    const dialing = dialProfile(PROFILE, handlers());
    socket().onopen?.();
    socket().says({ op: 'status', message: 'Connecting to build-01…' });
    socket().says({ op: 'auth-prompt', name: 'Code', instructions: '', prompts: [{ prompt: 'Code:', echo: true }] });
    await expect(dialing).rejects.toMatchObject({ message: 'authentication cancelled', cancelled: true });
    expect(socket().closed).toBe(true);
  });

  it('opens nothing when it was given up on before it started', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(dialProfile(PROFILE, handlers(), abort.signal)).rejects.toMatchObject({ cancelled: true });
    expect(FakeSocket.opened).toHaveLength(0);
  });

  it('leaves a connection alone once it is made', async () => {
    const abort = new AbortController();
    const dialing = dialProfile(PROFILE, handlers(), abort.signal);
    socket().onopen?.();
    socket().says({ op: 'ready', connId: 'conn-1' });
    await dialing;
    abort.abort();
    expect(socket().closed).toBe(false);
  });
});

describe('the sign-in of a jump host', () => {
  const question = { op: 'auth-prompt', prompts: [{ prompt: 'Code', echo: false }] };

  it('says where the connection is going', () => {
    const onAuthPrompt = vi.fn(() => Promise.resolve(null));
    void dialProfile(PROFILE, handlers({ onAuthPrompt })).catch(() => undefined);
    socket().says({ ...question, host: 'bastion', destination: 'build-01' });
    expect(onAuthPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'bastion', destination: 'build-01' }),
    );
  });

  it('names the tunnel it is asked for, and leaves the host of the tunnel alone', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ connections: [] }))));
    const onAuthPrompt = vi.fn<DialHandlers['onAuthPrompt']>(() => Promise.resolve({ answers: ['1'] }));
    const onHostKey = vi.fn(() => Promise.resolve(true));
    const tunnel = { id: 't', name: 'Reports', target: 'db-01', type: 'local', bindPort: 1 } as TunnelRecord;
    void startTunnel(tunnel, handlers({ onAuthPrompt, onHostKey })).catch(() => undefined);
    await vi.waitFor(() => expect(FakeSocket.opened).toHaveLength(1));

    socket().says({ ...question, host: 'bastion', destination: 'db-01' });
    socket().says({ op: 'host-key', host: '10.0.0.1', hop: 'bastion', destination: 'db-01' });
    socket().says({ ...question, host: 'db-01' });

    const destinations = onAuthPrompt.mock.calls.map(([request]) => request.destination);
    expect(destinations).toEqual(['Reports', undefined]);
    expect(onHostKey).toHaveBeenCalledWith(expect.objectContaining({ destination: 'Reports' }));
  });
});
