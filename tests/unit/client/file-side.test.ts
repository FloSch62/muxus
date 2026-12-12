import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedHostProfile, SshHostEntry } from '@muxus/shared';
import type { DialHandlers } from '../../../client/src/api/dial.js';
import { setWindowPromptHost, type WindowPrompt } from '../../../client/src/dial-prompts.js';
import {
  fileSideHost,
  fileSideHostGroups,
  fileSideSessions,
} from '../../../client/src/file-side-sources.js';
import {
  fileSideSessionKey,
  LOCAL_FILE_SIDE,
  reconnectFileSide,
  showHostFileSide,
  showLocalFileSide,
  showSessionFileSide,
  useFileSideStore,
} from '../../../client/src/state/file-side.js';
import type { TerminalTab } from '../../../client/src/state/tabs.js';

const mocks = vi.hoisted(() => ({ dialProfile: vi.fn(), holdConnection: vi.fn() }));
vi.mock('../../../client/src/api/dial.js', async (original) => ({
  ...(await original<typeof import('../../../client/src/api/dial.js')>()),
  dialProfile: mocks.dialProfile,
}));
vi.mock('../../../client/src/sftp-lease.js', () => ({ holdConnection: mocks.holdConnection }));

const side = () => useFileSideStore.getState().side;

/** The leases taken out, each with what tells it that its connection is gone. */
let leases: Array<{ connId: string; lose: () => void; release: ReturnType<typeof vi.fn> }>;
/** The dials under way, answered by the test. */
let dials: Array<{
  handlers: DialHandlers;
  signal: AbortSignal;
  connect: (connId: string) => ReturnType<typeof vi.fn>;
  fail: (message: string) => void;
}>;
let prompts: WindowPrompt[];

beforeEach(() => {
  leases = [];
  dials = [];
  prompts = [];
  mocks.holdConnection.mockReset().mockImplementation((connId: string, lose: () => void) => {
    const release = vi.fn();
    leases.push({ connId, lose, release });
    return release;
  });
  mocks.dialProfile.mockReset().mockImplementation(
    (_profile: unknown, handlers: DialHandlers, signal: AbortSignal) =>
      new Promise((resolve, reject) => {
        dials.push({
          handlers,
          signal,
          connect: (connId) => {
            const close = vi.fn();
            resolve({ connId, close });
            return close;
          },
          fail: (message) => reject(new Error(message)),
        });
      }),
  );
  setWindowPromptHost((prompt) => {
    prompts.push(prompt);
    return () => undefined;
  });
});
afterEach(() => {
  showLocalFileSide();
  setWindowPromptHost(undefined);
});

const session = { connId: 'conn-1', tabId: 'tab-1', label: 'web-01' };
const host = { key: 'ssh:web-02', label: 'web-02', profile: { kind: 'ssh' as const, target: 'web-02' } };
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the second side of the file browser', () => {
  it("shows this computer's files until another source is picked", () => {
    expect(side()).toBe(LOCAL_FILE_SIDE);
  });

  it('holds the connection of the session it shows, and lets go with the next pick', () => {
    showSessionFileSide(session);
    expect(side()).toMatchObject({ key: fileSideSessionKey(session), status: 'connected', connId: 'conn-1' });
    expect(leases.map((lease) => lease.connId)).toEqual(['conn-1']);
    expect(leases[0]!.release).not.toHaveBeenCalled();

    showLocalFileSide();
    expect(leases[0]!.release).toHaveBeenCalledOnce();
    expect(side()).toBe(LOCAL_FILE_SIDE);
  });

  it('remembers what it showed when the connection is lost', () => {
    showSessionFileSide(session);
    leases[0]!.lose();
    expect(side()).toMatchObject({ key: fileSideSessionKey(session), status: 'lost', connId: 'conn-1', tabId: 'tab-1' });
  });

  it('connects to a host and closes the connection with the next pick', async () => {
    const shown = showHostFileSide(host);
    expect(side()).toMatchObject({ key: host.key, status: 'connecting' });
    const close = dials[0]!.connect('conn-2');
    await shown;
    expect(side()).toMatchObject({ key: host.key, status: 'connected', connId: 'conn-2' });
    showSessionFileSide(session);
    expect(close).toHaveBeenCalledOnce();
  });

  it('closes a connection that comes up after something else was picked', async () => {
    const shown = showHostFileSide(host);
    showLocalFileSide();
    expect(dials[0]!.signal.aborted).toBe(true);
    const close = dials[0]!.connect('conn-2');
    await shown;
    expect(close).toHaveBeenCalledOnce();
    expect(side()).toBe(LOCAL_FILE_SIDE);
  });

  it('says why a host could not be reached, and tries again when asked', async () => {
    const shown = showHostFileSide(host);
    dials[0]!.fail('no route to host');
    await shown;
    expect(side()).toMatchObject({ status: 'lost', message: 'no route to host' });

    reconnectFileSide();
    expect(side()).toMatchObject({ key: host.key, status: 'connecting' });
    dials[1]!.connect('conn-3');
    await settled();
    expect(side()).toMatchObject({ status: 'connected', connId: 'conn-3' });
  });

  it('names a cancelled sign-in, not the last thing the login said', async () => {
    const shown = showHostFileSide(host);
    const asked = dials[0]!.handlers.onAuthPrompt({ prompts: [] } as never);
    prompts[0]!.resolve(null as never);
    await asked;
    dials[0]!.fail('Connecting to web-02 …');
    await shown;
    expect(side()).toMatchObject({ status: 'lost', message: 'The sign-in was cancelled.' });
  });

  it('leaves a newer pick alone when the last connection goes away', async () => {
    const shown = showHostFileSide(host);
    dials[0]!.connect('conn-2');
    await shown;
    showSessionFileSide(session);
    dials[0]!.handlers.onClosed?.('gone');
    expect(side()).toMatchObject({ status: 'connected', connId: 'conn-1' });
  });

  it('is brought back by its tab alone where nothing else can connect', () => {
    showSessionFileSide(session);
    leases[0]!.lose();
    reconnectFileSide();
    expect(side().status).toBe('lost');
    expect(dials).toEqual([]);
  });
});

const tab = (id: string, connId: string | undefined, extra: Partial<TerminalTab> = {}) =>
  ({ id, connId, title: id, profile: { kind: 'ssh', target: id }, ...extra }) as TerminalTab;

describe('what the second side can show', () => {
  it('lists every connection with files once, the session on show first', () => {
    const tabs = [
      tab('a', 'conn-a'),
      tab('b', 'conn-b'),
      tab('b2', 'conn-b'),
      tab('connecting', undefined),
      tab('no-sftp', 'conn-n', { sftpAvailable: false }),
      tab('local', undefined, { profile: { kind: 'local' } } as Partial<TerminalTab>),
    ];
    const sessions = fileSideSessions(tabs, { connId: 'conn-b', tabId: 'b2', label: 'b2' });
    expect(sessions.map(({ connId, tabId }) => [connId, tabId])).toEqual([
      ['conn-b', 'b2'],
      ['conn-a', 'a'],
    ]);
    expect(sessions[0]!.profile).toEqual({ kind: 'ssh', target: 'b2' });
  });

  it('cannot dial a system OpenSSH session, nor what a session runs', () => {
    const [system, rex] = fileSideSessions(
      [
        tab('system', 'conn-s', { systemOpenSsh: true }),
        tab('rex', 'conn-r', {
          profile: { kind: 'ssh', target: 'rex', environment: { kind: 'rex' } },
        } as unknown as Partial<TerminalTab>),
      ],
      undefined,
    );
    expect(system!.profile).toBeUndefined();
    expect(rex!.profile).toEqual({ kind: 'ssh', target: 'rex' });
  });

  it('offers the SSH hosts the built-in client reaches', () => {
    const entry = (alias: string, metadata: object = {}) =>
      ({ alias, aliases: [alias], file: '/c', options: {}, resolved: {}, metadata }) as unknown as SshHostEntry;
    const saved = (id: string, kind: string) =>
      ({ id, kind, name: id, profile: { kind, target: id }, metadata: { profileId: id } }) as unknown as SavedHostProfile;
    const groups = fileSideHostGroups(
      { hosts: [entry('web'), entry('krb', { systemOpenSsh: true })], files: ['/c'], path: '/c' },
      [saved('nas', 'ssh'), saved('switch', 'telnet')],
      '',
    );
    const hosts = groups.flatMap((group) => group.hosts).map((found) => fileSideHost(found)?.label);
    expect(hosts.sort((a, b) => a!.localeCompare(b!))).toEqual(['nas', 'web']);
  });
});
