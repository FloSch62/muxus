import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexEnvironment, RexSession, RexTerminal, SshProfile } from '@muxus/shared';
import { DialError, dialProfile, type DialHandlers } from '../../../client/src/api/dial.js';
import { ApiError, apiFetch } from '../../../client/src/api/http.js';
import { setWindowPromptHost, type WindowPrompt } from '../../../client/src/dial-prompts.js';
import {
  connectionKept,
  environmentSource,
  hostConnected,
  keepConnection,
  keptConnectionKeys,
  releaseEnvironmentDials,
  releaseKeptConnection,
  setEnvironmentDialHandlers,
} from '../../../client/src/environments.js';
import {
  addRexHost,
  cancelRexConnect,
  connectRexHost,
  disconnectRexHost,
  openListedRexSession,
  rexAct,
  refreshRex,
  retryUnreachableRexHosts,
  rexConnectionKept,
  setRexMonitoring,
  rexProfile,
  tendRexHost,
  typedRexHost,
} from '../../../client/src/rex-sessions.js';
import { useEnvironmentsStore, type EnvironmentHost } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';

vi.mock('../../../client/src/api/http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/http.js')>()),
  apiFetch: vi.fn(),
}));
vi.mock('../../../client/src/api/dial.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/dial.js')>()),
  dialProfile: vi.fn(),
}));
const apiFetchMock = vi.mocked(apiFetch);
const dialMock = vi.mocked(dialProfile);

/** One login the code under test started, to be let through or turned away by the test. */
interface Dial {
  profile: SshProfile;
  handlers: DialHandlers;
  quiet: boolean;
  connId: string;
  closed: boolean;
  /** The login got through. */
  reach(): void;
  fail(error: Error): void;
  /** The connection went away by itself afterwards. */
  drop(): void;
}
let dials: Dial[] = [];
/** Whether a login given up on from this side ends there, as the real one does. */
let abortEnds = true;
/** What reading Rex over a connection answers, by connection id; `local` is this computer. */
let readings = new Map<string, unknown>();

const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };

// The module keeps what it knows of a host for the run, so every test gets hosts of its own.
let run = 0;
const host = (name: string, extra: Partial<EnvironmentHost> = {}): EnvironmentHost => ({
  key: `config:${name}-${run}`,
  label: `${name}-${run}`,
  profile: { kind: 'ssh', target: `${name}-${run}`, useConfig: true } as SshProfile,
  ...extra,
});

const terminal = (id: string, extra: Partial<RexTerminal> = {}): RexTerminal => ({ id: `block:${id}`, label: 'shell', ...extra });
const session = (id: string, label = id, terminals: RexTerminal[] = [terminal(`${id}-a`)]): RexSession => ({
  id: `session:${id}`,
  label,
  windows: [{ id: `window:${id}`, label: 'w', terminals, layout: { terminal: terminals[0]!.id } }],
});
const rexOf = (sessions: RexSession[]): RexEnvironment => ({ kind: 'rex', running: true, sessions });

const rex = () => useRexHostsStore.getState();
const link = (target: EnvironmentHost) => rex().links[target.key];
const tabs = () => useTabsStore.getState().tabs;
const toast = () => useToastStore.getState().toast;
const flush = async () => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};
/** The sidebar lists the host: it was read in an earlier run. */
const listed = (target: EnvironmentHost, sessions: RexSession[] = [session('work')]) => rex().remember(target, { rex: rexOf(sessions) });
/** A tab with a connection of its own to the host. */
function connectedTab(target: EnvironmentHost, connId: string): string {
  const id = useTabsStore.getState().open(target.profile!, target.label);
  useTabsStore.getState().update(id, { status: 'connected', connId });
  return id;
}

/** The window's prompts, answered by the test. */
function promptHost(): WindowPrompt[] {
  const shown: WindowPrompt[] = [];
  setWindowPromptHost((prompt) => {
    shown.push(prompt);
    return () => shown.splice(shown.indexOf(prompt), 1);
  });
  return shown;
}
const PASSWORD = { name: 'Sign in', instructions: '', prompts: [{ prompt: 'Password:', echo: false }] } as never;

beforeEach(() => {
  run += 1;
  dials = [];
  abortEnds = true;
  readings = new Map();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
  dialMock.mockReset();
  dialMock.mockImplementation(
    (profile, handlers, signal, options) =>
      new Promise((resolve, reject) => {
        const dial: Dial = {
          profile,
          handlers,
          quiet: options?.quiet === true,
          connId: `conn-${run}-${dials.length + 1}`,
          closed: false,
          reach: () =>
            resolve({
              connId: dial.connId,
              close: () => {
                dial.closed = true;
              },
            }),
          fail: reject,
          drop: () => handlers.onClosed?.('connection lost'),
        };
        dials.push(dial);
        if (abortEnds) signal?.addEventListener('abort', () => reject(new DialError('cancelled', false, true)), { once: true });
      }),
  );
  apiFetchMock.mockReset();
  apiFetchMock.mockImplementation((path: string) => {
    const match = /^\/api\/environments\/(?:(local)|ssh\/([^/]+))\/sessions(?:\?fresh=1)?$/.exec(path);
    if (!match) return Promise.resolve({});
    const answer = readings.get(match[1] ?? decodeURIComponent(match[2]!)) ?? {};
    // What the host's Rex says; its tmux is asked in the same reading and is not there.
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ rex: answer, tmux: {} });
  });
  useTabsStore.setState({
    tabs: [],
    unreadOutputIds: new Set(),
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
  });
  useEnvironmentsStore.setState({ entries: {}, order: [] });
  useRexHostsStore.setState({ hosts: {}, order: [], collapsed: [], links: {} });
  useToastStore.setState({ toast: null });
  usePrefsStore.setState({ rexStayConnected: true });
});

afterEach(() => {
  for (const key of keptConnectionKeys()) releaseKeptConnection(key);
  setEnvironmentDialHandlers(undefined);
  setWindowPromptHost(undefined);
  vi.useRealTimers();
});

describe('a connection kept for a host', () => {
  it('is made once: a second quiet request waits for the first', async () => {
    const box = host('box');
    const first = keepConnection(box, 'quiet');
    const second = keepConnection(box, 'quiet');
    expect(dials).toHaveLength(1);
    expect(dials[0]!.quiet).toBe(true);
    dials[0]!.reach();
    expect(await first).toEqual({ reached: true });
    expect(await second).toEqual({ reached: true });
    expect(connectionKept(box.key)).toBe(true);
    expect(hostConnected(box)).toBe(true);
    // Kept already: nothing is dialed for another request.
    expect(await keepConnection(box, 'quiet')).toEqual({ reached: true });
    expect(dials).toHaveLength(1);
  });

  it('gives way to a login a person waits for', async () => {
    const box = host('box');
    const quiet = keepConnection(box, 'quiet');
    const handlers: DialHandlers = { onAuthPrompt: () => Promise.resolve(null), onHostKey: () => Promise.resolve(true) };
    const asked = keepConnection(box, handlers);
    expect(dials.map((dial) => dial.quiet)).toEqual([true, false]);
    expect(await quiet).toMatchObject({ reached: false, cancelled: true });
    // What the person's login is asked goes to their handlers.
    expect(await dials[1]!.handlers.onHostKey({} as never)).toBe(true);
    // A further request for the host joins the person's login, quiet or not.
    const joined = keepConnection(box, 'quiet');
    expect(dials).toHaveLength(2);
    dials[1]!.reach();
    expect(await asked).toEqual({ reached: true });
    expect(await joined).toEqual({ reached: true });
  });

  it('answers nothing in the background', async () => {
    const box = host('box');
    void keepConnection(box, 'quiet');
    expect(await dials[0]!.handlers.onAuthPrompt(PASSWORD)).toBeNull();
    expect(await dials[0]!.handlers.onHostKey({} as never)).toBe(false);
    dials[0]!.fail(new DialError('nobody to ask', true));
  });

  it('closes a second connection when another got there first', async () => {
    abortEnds = false;
    const box = host('box');
    const quiet = keepConnection(box, 'quiet');
    const asked = keepConnection(box, { onAuthPrompt: () => Promise.resolve(null), onHostKey: () => Promise.resolve(false) });
    dials[1]!.reach();
    await asked;
    dials[0]!.reach();
    expect(await quiet).toEqual({ reached: true });
    expect(dials[0]!.closed).toBe(true);
    expect(dials[1]!.closed).toBe(false);
  });

  it('tells how a login ended', async () => {
    const far = host('far');
    const timedOut = keepConnection(far, 'quiet');
    dials[0]!.fail(new DialError('timed out'));
    expect(await timedOut).toEqual({ reached: false, problem: 'timed out' });

    const locked = host('locked');
    const unanswered = keepConnection(locked, 'quiet');
    dials[1]!.fail(new DialError('a password is needed', true));
    expect(await unanswered).toEqual({ reached: false, problem: 'a password is needed', unanswered: true });

    const abort = new AbortController();
    const givenUp = keepConnection(host('slow'), 'quiet', { signal: abort.signal });
    abort.abort();
    expect(await givenUp).toMatchObject({ reached: false, cancelled: true });
    expect(connectionKept(far.key) || connectionKept(locked.key)).toBe(false);
  });

  it('is forgotten when it goes away by itself, and what it showed is marked as not connected', async () => {
    const box = host('box');
    const closed = vi.fn();
    const kept = keepConnection(box, 'quiet', { onClosed: closed });
    dials[0]!.reach();
    await kept;
    useEnvironmentsStore.getState().update(box, { status: 'ready', environments: [rexOf([])] });
    dials[0]!.drop();
    expect(closed).toHaveBeenCalledWith('connection lost');
    expect(connectionKept(box.key)).toBe(false);
    expect(useEnvironmentsStore.getState().entries[box.key]).toMatchObject({ status: 'offline', message: 'Not connected.' });
  });

  it('connects to nothing for this computer or a host that goes through the system’s ssh', async () => {
    expect(await keepConnection(LOCAL, 'quiet')).toEqual({ reached: true });
    expect(await keepConnection(host('kerberos', { systemOpenSsh: true }), 'quiet')).toEqual({ reached: false });
    expect(dials).toHaveLength(0);
  });

  it('takes over the panel’s connection to a host whose sessions the sidebar lists', async () => {
    const pinned = host('pinned');
    const other = host('other');
    listed(pinned);
    setEnvironmentDialHandlers({ onAuthPrompt: () => Promise.resolve(null), onHostKey: () => Promise.resolve(true) });
    const sources = [environmentSource(pinned, true), environmentSource(other, true)];
    dials[0]!.reach();
    dials[1]!.reach();
    await Promise.all(sources);

    releaseEnvironmentDials();

    // The person logged in once in the panel: a session's tab does not ask again.
    expect(dials.map((dial) => dial.closed)).toEqual([false, true]);
    expect(connectionKept(pinned.key)).toBe(true);
    expect(connectionKept(other.key)).toBe(false);
  });

  it('lets the panel’s connection go when the sidebar does not list the host or is not to stay connected', async () => {
    const hidden = host('hidden');
    const off = host('off');
    listed(hidden);
    rex().setHidden(hidden.key, true);
    listed(off);
    setEnvironmentDialHandlers({ onAuthPrompt: () => Promise.resolve(null), onHostKey: () => Promise.resolve(true) });
    const first = environmentSource(hidden, true);
    dials[0]!.reach();
    await first;
    releaseEnvironmentDials();
    expect(dials[0]!.closed).toBe(true);

    usePrefsStore.setState({ rexStayConnected: false });
    const second = environmentSource(off, true);
    dials[1]!.reach();
    await second;
    releaseEnvironmentDials();
    expect(dials[1]!.closed).toBe(true);
  });
});

describe('remembered sessions without background SSH', () => {
  beforeEach(() => {
    usePrefsStore.setState({ rexStayConnected: usePrefsStore.getInitialState().rexStayConnected });
    promptHost();
  });

  it('keeps the cache offline at startup and after closing the last pane, including on network changes', async () => {
    const box = host('box');
    listed(box);
    await tendRexHost(box);
    expect(link(box)?.state).toBe('offline');
    const first = connectedTab(box, 'shared');
    const second = connectedTab(box, 'shared');
    readings.set('shared', { environment: rexOf([session('new')]) });
    await tendRexHost(box);
    useTabsStore.getState().close(first);
    await tendRexHost(box);
    expect(link(box)?.state).toBe('live');
    useTabsStore.getState().close(second);
    vi.advanceTimersByTime(60_000);
    retryUnreachableRexHosts();
    await tendRexHost(box);
    expect(link(box)?.state).toBe('offline');
    expect(rex().hosts[box.key]?.sessions[0]?.label).toBe('new');
    expect(dials).toHaveLength(0);
  });

  it('shares one manual refresh and releases it after both readers finish', async () => {
    const box = host('box');
    listed(box);
    const requests = [connectRexHost(box), connectRexHost(box)];
    const dial = dials[0]!;
    readings.set(dial.connId, { environment: rexOf([session('latest')]) });
    dial.reach();
    expect(await Promise.all(requests)).toEqual([true, true]);
    expect(dial.closed).toBe(true);
    await tendRexHost(box);
    expect(dials).toHaveLength(1);
    expect(link(box)?.state).toBe('offline');
    expect(rex().hosts[box.key]?.sessions[0]?.label).toBe('latest');
  });

  it.each(['connected', 'cancelled', 'failed'] as const)('hands the login to an opening tab (%s)', async (result) => {
    const box = host('box');
    const work = session('work');
    listed(box, [work]);
    const opening = openListedRexSession(box, work);
    const dial = dials[0]!;
    readings.set(dial.connId, { environment: rexOf([work]) });
    dial.reach();
    await opening;
    expect(dial.closed).toBe(false);
    const tab = tabs()[0]!;
    if (result === 'cancelled') useTabsStore.getState().close(tab.id);
    else if (result === 'failed') useTabsStore.getState().update(tab.id, { status: 'closed' });
    else useTabsStore.getState().update(tab.id, { status: 'connected', connId: dial.connId });
    expect(dial.closed).toBe(true);
    expect(hostConnected(box)).toBe(result === 'connected');
    if (result !== 'cancelled') useTabsStore.getState().close(tab.id);
    await tendRexHost(box);
    expect(link(box)?.state).toBe('offline');
    expect(dials).toHaveLength(1);
  });

  it('releases the login when a remembered session no longer exists', async () => {
    const box = host('box');
    const gone = session('gone');
    listed(box, [gone]);
    const opening = openListedRexSession(box, gone);
    readings.set(dials[0]!.connId, { environment: rexOf([]) });
    dials[0]!.reach();
    await opening;
    expect(tabs()).toHaveLength(0);
    expect(dials[0]!.closed).toBe(true);
  });

  it('releases SSH after a tmux command even when the server refuses it', async () => {
    const box = host('box');
    const work = { ...session('work'), server: 'tmux' as const };
    const tmux = { kind: 'tmux' as const, sessions: [work] };
    rex().remember(box, { tmux });
    apiFetchMock.mockImplementation(async (path) =>
      path.endsWith('/actions') ? { ok: false, output: 'refused' } : { rex: {}, tmux: { environment: tmux } },
    );
    const run = rexAct(box, { kind: 'tmux', action: 'end-session', session: work.id });
    await flush();
    dials[0]!.reach();
    await run;
    expect(toast()?.message).toBe('refused');
    expect(dials[0]!.closed).toBe(true);
    expect(link(box)?.state).toBe('offline');
    expect(rex().hosts[box.key]?.sessions).toEqual([work]);
  });

  it('monitors only the selected host, preserving the choice across readings', async () => {
    const box = host('box');
    const other = host('other');
    listed(box);
    listed(other);
    setRexMonitoring(box, true);
    const dial = dials[0]!;
    readings.set(dial.connId, { environment: rexOf([session('latest')]) });
    dial.reach();
    await flush();
    await tendRexHost(other);
    expect(dials).toHaveLength(1);
    expect(rex().hosts[box.key]?.monitorSessions).toBe(true);
    expect(link(box)?.state).toBe('live');
    expect(dial.closed).toBe(false);
    setRexMonitoring(box, false);
    expect(dial.closed).toBe(true);
    await tendRexHost(box);
    expect(dials).toHaveLength(1);
    expect(link(box)?.state).toBe('offline');
  });

  it('releases a background login that finishes after opting out', async () => {
    const box = host('box');
    listed(box);
    setRexMonitoring(box, true);
    setRexMonitoring(box, false);
    dials[0]!.reach();
    await flush();
    expect(dials[0]!.closed).toBe(true);
    expect(rexConnectionKept(box.key)).toBe(false);
  });
});

describe('keeping the listed sessions current', () => {
  it('connects in the background where the login asks nothing, and reads the sessions', async () => {
    const box = host('box');
    listed(box, [session('old')]);
    const tended = tendRexHost(box);
    expect(dials).toHaveLength(1);
    expect(dials[0]!.quiet).toBe(true);
    // Nothing on screen says a background login is under way.
    expect(link(box)).toEqual({ state: 'offline' });
    readings.set(dials[0]!.connId, { environment: rexOf([session('work'), session('logs')]) });
    dials[0]!.reach();
    await tended;
    expect(link(box)).toEqual({ state: 'live' });
    expect(rex().hosts[box.key]!.sessions.map((entry) => entry.label)).toEqual(['work', 'logs']);
    expect(rex().hosts[box.key]!.asks).toBeUndefined();
    expect(toast()).toBeNull();

    // From then on a look reads over the kept connection.
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    await tendRexHost(box);
    expect(dials).toHaveLength(1);
    expect(rex().hosts[box.key]!.sessions.map((entry) => entry.label)).toEqual(['work']);
  });

  it('asks nothing in the background: a login that needs a person waits for them', async () => {
    const locked = host('locked');
    listed(locked);
    const tended = tendRexHost(locked);
    dials[0]!.fail(new DialError('a password is needed', true));
    await tended;
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
    expect(rex().hosts[locked.key]!.asks).toBe(true);
    expect(toast()).toBeNull();

    // It is not knocked at again, however long the window stays open.
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(10 * 60_000);
      retryUnreachableRexHosts();
      await tendRexHost(locked);
    }
    expect(dials).toHaveLength(1);
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
  });

  it('remembers between runs that a login asks, and does not try it', async () => {
    const locked = host('locked');
    listed(locked);
    rex().setAsks(locked.key, true);
    await tendRexHost(locked);
    expect(dials).toHaveLength(0);
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
  });

  it('says that a host cannot be reached and tries it again with growing waits', async () => {
    const far = host('far');
    listed(far);
    const fail = async (message: string) => {
      const tended = tendRexHost(far);
      dials.at(-1)!.fail(new DialError(message));
      await tended;
    };
    await fail('timed out after 20 s');
    expect(link(far)).toEqual({ state: 'offline', reason: 'unreachable', problem: 'timed out after 20 s' });
    expect(rex().hosts[far.key]!.asks).toBeUndefined();
    expect(toast()).toBeNull();

    // Not before its wait is over.
    vi.advanceTimersByTime(14_000);
    await tendRexHost(far);
    expect(dials).toHaveLength(1);
    // What the last try said stays on screen meanwhile.
    expect(link(far)).toMatchObject({ reason: 'unreachable' });
    vi.advanceTimersByTime(1_000);
    await fail('no route to host');
    expect(dials).toHaveLength(2);
    expect(link(far)).toEqual({ state: 'offline', reason: 'unreachable', problem: 'no route to host' });

    // The second wait is twice the first.
    vi.advanceTimersByTime(29_000);
    await tendRexHost(far);
    expect(dials).toHaveLength(2);
    vi.advanceTimersByTime(1_000);
    await fail('no route to host');
    expect(dials).toHaveLength(3);
  });

  it('tries unreachable hosts at once when the network may have changed, but not a host tried seconds ago', async () => {
    const far = host('far');
    listed(far);
    for (let failures = 0; failures < 3; failures += 1) {
      vi.advanceTimersByTime(10 * 60_000);
      const tended = tendRexHost(far);
      dials.at(-1)!.fail(new DialError('no route to host'));
      await tended;
    }
    expect(dials).toHaveLength(3);

    // Coming and going between windows is not a reason for a login each time.
    vi.advanceTimersByTime(5_000);
    retryUnreachableRexHosts();
    await tendRexHost(far);
    expect(dials).toHaveLength(3);

    // The wait would be a minute by now; the VPN came up after twenty seconds.
    vi.advanceTimersByTime(15_000);
    await tendRexHost(far);
    expect(dials).toHaveLength(3);
    retryUnreachableRexHosts();
    const tended = tendRexHost(far);
    expect(dials).toHaveLength(4);
    readings.set(dials[3]!.connId, { environment: rexOf([session('work')]) });
    dials[3]!.reach();
    await tended;
    expect(link(far)).toEqual({ state: 'live' });
  });

  it('gives up on a host after many tries until the network changes', async () => {
    const gone = host('gone');
    listed(gone);
    for (let i = 0; i < 30; i += 1) {
      vi.advanceTimersByTime(10 * 60_000);
      const tended = tendRexHost(gone);
      if (dials.length > i) dials.at(-1)!.fail(new DialError('no route to host'));
      await tended;
    }
    expect(dials).toHaveLength(12);
    retryUnreachableRexHosts();
    void tendRexHost(gone);
    expect(dials).toHaveLength(13);
    dials[12]!.fail(new DialError('no route to host'));
  });

  it('holds only so many background logins at once', async () => {
    const hosts = Array.from({ length: 8 }, (_unused, index) => host(`far${index}`));
    for (const target of hosts) listed(target);
    const tended = hosts.map((target) => tendRexHost(target));
    expect(dials).toHaveLength(6);
    for (const dial of dials) dial.fail(new DialError('timed out'));
    await Promise.all(tended);
    // The rest get their turn at the next look.
    const next = hosts.slice(6).map((target) => tendRexHost(target));
    expect(dials).toHaveLength(8);
    for (const dial of dials.slice(6)) dial.fail(new DialError('timed out'));
    await Promise.all(next);
  });

  it('connects to nothing while the setting is off', async () => {
    usePrefsStore.setState({ rexStayConnected: false });
    const box = host('box');
    const locked = host('locked');
    listed(box);
    listed(locked);
    rex().setAsks(locked.key, true);
    await tendRexHost(box);
    await tendRexHost(locked);
    expect(dials).toHaveLength(0);
    expect(link(box)).toEqual({ state: 'offline' });
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
  });

  it('connects to nothing for a host that goes through the system’s ssh', async () => {
    const kerberos = host('kerberos', { systemOpenSsh: true });
    listed(kerberos);
    await tendRexHost(kerberos);
    expect(dials).toHaveLength(0);
    expect(link(kerberos)).toEqual({ state: 'offline' });
  });

  it('makes a connection that dropped again after a moment', async () => {
    const box = host('box');
    listed(box);
    const tended = tendRexHost(box);
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();
    await tended;

    dials[0]!.drop();
    expect(link(box)).toEqual({ state: 'offline' });
    expect(rexConnectionKept(box.key)).toBe(false);
    await tendRexHost(box);
    expect(dials).toHaveLength(1);
    vi.advanceTimersByTime(3_000);
    void tendRexHost(box);
    expect(dials).toHaveLength(2);
    dials[1]!.fail(new DialError('timed out'));
  });

  it('waits for the person again when the connection of a host that asks drops', async () => {
    const shown = promptHost();
    const locked = host('locked');
    listed(locked);
    const connected = connectRexHost(locked);
    const answer = dials[0]!.handlers.onAuthPrompt(PASSWORD);
    (shown[0] as Extract<WindowPrompt, { kind: 'auth' }>).resolve({ answers: ['secret'] } as never);
    await answer;
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();
    expect(await connected).toBe(true);

    dials[0]!.drop();
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
    vi.advanceTimersByTime(60_000);
    await tendRexHost(locked);
    expect(dials).toHaveLength(1);
  });

  it('holds on to a tab’s login, so the sessions stay current after the tab closes', async () => {
    const locked = host('locked');
    listed(locked);
    rex().setAsks(locked.key, true);
    const tab = connectedTab(locked, 'conn-tab');
    readings.set('conn-tab', { environment: rexOf([session('work'), session('logs')]) });

    await tendRexHost(locked);
    // Read over the tab's connection, and one quiet request to share it.
    expect(rex().hosts[locked.key]!.sessions).toHaveLength(2);
    expect(link(locked)).toEqual({ state: 'live' });
    expect(dials).toHaveLength(1);
    expect(dials[0]!.quiet).toBe(true);
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();
    await flush();
    expect(rexConnectionKept(locked.key)).toBe(true);

    useTabsStore.getState().close(tab);
    await tendRexHost(locked);
    expect(dials).toHaveLength(1);
    expect(link(locked)).toEqual({ state: 'live' });
    expect(rex().hosts[locked.key]!.sessions).toHaveLength(1);
  });

  it('asks to share a tab’s connection once, not at every look', async () => {
    const locked = host('locked');
    listed(locked);
    connectedTab(locked, 'conn-tab');
    readings.set('conn-tab', { environment: rexOf([session('work')]) });
    await tendRexHost(locked);
    // The server could not share it (the login would have asked).
    dials[0]!.fail(new DialError('a password is needed', true));
    await flush();
    for (let i = 0; i < 3; i += 1) {
      vi.advanceTimersByTime(60_000);
      await tendRexHost(locked);
    }
    expect(dials).toHaveLength(1);
    expect(link(locked)).toEqual({ state: 'live' });
  });

  it('reads over a tab’s connection without keeping one when the setting is off', async () => {
    usePrefsStore.setState({ rexStayConnected: false });
    const box = host('box');
    listed(box);
    connectedTab(box, 'conn-tab');
    readings.set('conn-tab', { environment: rexOf([session('work'), session('logs')]) });
    await tendRexHost(box);
    expect(rex().hosts[box.key]!.sessions).toHaveLength(2);
    expect(dials).toHaveLength(0);
  });
});

describe('reading a listed host', () => {
  it('lets one failed reading pass and says after two that the list is not current', async () => {
    const box = host('box');
    listed(box);
    connectedTab(box, 'conn-tab');
    readings.set('conn-tab', { environment: rexOf([session('work')]) });
    await refreshRex(box);
    expect(link(box)).toEqual({ state: 'live' });

    readings.set('conn-tab', new Error('Channel open failure: connect failed'));
    await refreshRex(box);
    expect(link(box)).toEqual({ state: 'live' });
    await refreshRex(box);
    expect(link(box)).toEqual({
      state: 'live',
      problem: 'The sessions could not be read just now: Channel open failure: connect failed',
    });
    // The sessions stay listed as they were.
    expect(rex().hosts[box.key]!.sessions).toHaveLength(1);

    readings.set('conn-tab', { environment: rexOf([session('work')]) });
    await refreshRex(box);
    expect(link(box)).toEqual({ state: 'live' });
  });

  it('lets go of a kept connection the server no longer knows', async () => {
    const box = host('box');
    listed(box);
    const kept = keepConnection(box, 'quiet');
    dials[0]!.reach();
    await kept;
    readings.set(dials[0]!.connId, new ApiError(404, 'Not Found'));
    await refreshRex(box);
    expect(dials[0]!.closed).toBe(true);
    expect(rexConnectionKept(box.key)).toBe(false);
    // The sessions stay listed from memory.
    expect(rex().hosts[box.key]).toBeDefined();
  });

  it('shows what the Rex server reports, and takes a host off the list when Rex is gone from it', async () => {
    const box = host('box');
    listed(box);
    const kept = keepConnection(box, 'quiet');
    dials[0]!.reach();
    await kept;
    readings.set(dials[0]!.connId, { environment: { kind: 'rex', running: false, sessions: [] }, problem: 'cannot reach it' });
    await refreshRex(box);
    expect(link(box)).toEqual({ state: 'live', problem: 'cannot reach it' });

    readings.set(dials[0]!.connId, {});
    await refreshRex(box);
    expect(rex().hosts[box.key]).toBeUndefined();
    expect(rex().order).toEqual([]);
    // Nothing left to keep a connection for.
    expect(dials[0]!.closed).toBe(true);
  });

  it('marks a host as not connected when there is nothing to read it over', async () => {
    const box = host('box');
    listed(box);
    rex().setLink(box.key, { state: 'live' });
    await refreshRex(box);
    expect(link(box)).toEqual({ state: 'offline' });
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});

describe('connecting because the person asked', () => {
  it('asks in the window, reads the host, and remembers that its login asks', async () => {
    const shown = promptHost();
    const locked = host('locked');
    listed(locked, [session('old')]);

    const connected = connectRexHost(locked);
    expect(link(locked)).toEqual({ state: 'connecting' });
    expect(dials).toHaveLength(1);
    expect(dials[0]!.quiet).toBe(false);
    // Asking again while it is under way is the same login.
    const again = connectRexHost(locked);
    expect(dials).toHaveLength(1);
    // Tending leaves it alone.
    await tendRexHost(locked);
    expect(dials).toHaveLength(1);

    const answer = dials[0]!.handlers.onAuthPrompt(PASSWORD);
    expect(shown).toHaveLength(1);
    (shown[0] as Extract<WindowPrompt, { kind: 'auth' }>).resolve({ answers: ['secret'] } as never);
    expect(await answer).toEqual({ answers: ['secret'] });
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();

    expect(await connected).toBe(true);
    expect(await again).toBe(true);
    expect(link(locked)).toEqual({ state: 'live' });
    expect(rex().hosts[locked.key]).toMatchObject({ asks: true });
    expect(rex().hosts[locked.key]!.sessions.map((entry) => entry.label)).toEqual(['work']);
    expect(rexConnectionKept(locked.key)).toBe(true);
    expect(toast()).toBeNull();
  });

  it('does not take a host for one that asks because its key was new', async () => {
    const shown = promptHost();
    const box = host('box');
    listed(box);
    rex().setAsks(box.key, true);
    const connected = connectRexHost(box);
    const accepted = dials[0]!.handlers.onHostKey({ host: 'box', port: 22 } as never);
    (shown[0] as Extract<WindowPrompt, { kind: 'host-key' }>).resolve(true);
    expect(await accepted).toBe(true);
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();
    expect(await connected).toBe(true);
    // The key is known now and nothing else was asked: the background may connect from here on.
    expect(rex().hosts[box.key]!.asks).toBeUndefined();
  });

  it('says when the host cannot be reached', async () => {
    promptHost();
    const far = host('far');
    listed(far);
    const connected = connectRexHost(far);
    dials[0]!.fail(new DialError('connect ECONNREFUSED 127.0.0.1:1'));
    expect(await connected).toBe(false);
    expect(link(far)).toEqual({ state: 'offline', reason: 'unreachable', problem: 'connect ECONNREFUSED 127.0.0.1:1' });
    expect(toast()).toMatchObject({
      severity: 'error',
      message: `Could not connect to ${far.label}.`,
      details: 'connect ECONNREFUSED 127.0.0.1:1',
    });
    // Asking again tries again.
    void connectRexHost(far);
    expect(dials).toHaveLength(2);
    dials[1]!.fail(new DialError('still refused'));
  });

  it('says when the sign-in is turned down', async () => {
    const shown = promptHost();
    const locked = host('locked');
    listed(locked);
    const connected = connectRexHost(locked);
    const answer = dials[0]!.handlers.onAuthPrompt(PASSWORD);
    (shown[0] as Extract<WindowPrompt, { kind: 'auth' }>).resolve({ answers: ['wrong'] } as never);
    await answer;
    dials[0]!.fail(new DialError('All configured authentication methods failed'));
    expect(await connected).toBe(false);
    expect(link(locked)).toEqual({
      state: 'offline',
      reason: 'login',
      problem: 'All configured authentication methods failed',
    });
    expect(rex().hosts[locked.key]!.asks).toBe(true);
    expect(toast()).toMatchObject({ severity: 'error' });
  });

  it('takes closing the sign-in as the person’s own choice', async () => {
    const shown = promptHost();
    const locked = host('locked');
    listed(locked);
    const connected = connectRexHost(locked);
    const answer = dials[0]!.handlers.onAuthPrompt(PASSWORD);
    (shown[0] as Extract<WindowPrompt, { kind: 'auth' }>).resolve(null);
    expect(await answer).toBeNull();
    dials[0]!.fail(new DialError('authentication cancelled'));
    expect(await connected).toBe(false);
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
    expect(rex().hosts[locked.key]!.asks).toBe(true);
    expect(toast()).toBeNull();
  });

  it('gives up on a login when asked to, taking back its question', async () => {
    const shown = promptHost();
    const locked = host('locked');
    listed(locked);
    const connected = connectRexHost(locked);
    const answer = dials[0]!.handlers.onAuthPrompt(PASSWORD);
    expect(shown).toHaveLength(1);
    cancelRexConnect(locked.key);
    expect(await answer).toBeNull();
    expect(shown).toHaveLength(0);
    expect(await connected).toBe(false);
    expect(link(locked)).toEqual({ state: 'offline', reason: 'login' });
    expect(toast()).toBeNull();
  });

  it('takes the place of a background login under way', async () => {
    promptHost();
    const box = host('box');
    listed(box);
    const tended = tendRexHost(box);
    const connected = connectRexHost(box);
    expect(dials.map((dial) => dial.quiet)).toEqual([true, false]);
    await tended;
    // The background's cancelled try says nothing about the host.
    expect(link(box)).toEqual({ state: 'connecting' });
    readings.set(dials[1]!.connId, { environment: rexOf([session('work')]) });
    dials[1]!.reach();
    expect(await connected).toBe(true);
    expect(link(box)).toEqual({ state: 'live' });
  });

  it('needs nothing for a host that can be read already, and cannot connect where it has no way', async () => {
    const box = host('box');
    connectedTab(box, 'conn-tab');
    expect(await connectRexHost(box)).toBe(true);
    expect(await connectRexHost(LOCAL)).toBe(true);
    expect(await connectRexHost(host('kerberos', { systemOpenSsh: true }))).toBe(false);
    expect(dials).toHaveLength(0);
  });

  it('says so when the window cannot ask yet', async () => {
    const box = host('box');
    listed(box);
    expect(await connectRexHost(box)).toBe(false);
    expect(dials).toHaveLength(0);
    expect(toast()).toMatchObject({ severity: 'error', message: `Could not connect to ${box.label}.` });
  });
});

describe('disconnecting', () => {
  const connected = async (target: EnvironmentHost) => {
    const tended = tendRexHost(target);
    const dial = dials.at(-1)!;
    readings.set(dial.connId, { environment: rexOf([session('work')]) });
    dial.reach();
    await tended;
    return dial;
  };

  it('closes the kept connection and leaves it closed until the host is asked for', async () => {
    promptHost();
    const box = host('box');
    listed(box);
    const dial = await connected(box);

    disconnectRexHost(box);
    expect(dial.closed).toBe(true);
    expect(rexConnectionKept(box.key)).toBe(false);
    expect(link(box)).toEqual({ state: 'offline' });
    // The sessions run on and stay listed.
    expect(rex().hosts[box.key]!.sessions).toHaveLength(1);
    for (let i = 0; i < 3; i += 1) {
      vi.advanceTimersByTime(10 * 60_000);
      retryUnreachableRexHosts();
      await tendRexHost(box);
    }
    expect(dials).toHaveLength(1);

    const again = connectRexHost(box);
    expect(dials).toHaveLength(2);
    readings.set(dials[1]!.connId, { environment: rexOf([session('work')]) });
    dials[1]!.reach();
    expect(await again).toBe(true);
    // Asking for the host took the disconnect back: the background keeps it up again.
    dials[1]!.drop();
    vi.advanceTimersByTime(3_000);
    void tendRexHost(box);
    expect(dials).toHaveLength(3);
    dials[2]!.fail(new DialError('timed out'));
  });

  it('stops a login under way', async () => {
    promptHost();
    const box = host('box');
    listed(box);
    const connecting = connectRexHost(box);
    disconnectRexHost(box);
    expect(await connecting).toBe(false);
    expect(link(box)).toEqual({ state: 'offline' });
    expect(toast()).toBeNull();
  });

  it('leaves a host current while a tab is connected to it, without holding on to the tab’s login', async () => {
    const box = host('box');
    listed(box);
    await connected(box);
    connectedTab(box, 'conn-tab');
    readings.set('conn-tab', { environment: rexOf([session('work')]) });
    disconnectRexHost(box);
    expect(link(box)).toEqual({ state: 'live' });
    await tendRexHost(box);
    expect(link(box)).toEqual({ state: 'live' });
    expect(dials).toHaveLength(1);
    expect(rexConnectionKept(box.key)).toBe(false);
  });

  it('closes every connection kept for the list when the setting is turned off', async () => {
    const one = host('one');
    const two = host('two');
    const elsewhere = host('elsewhere');
    listed(one);
    listed(two);
    const first = await connected(one);
    const second = await connected(two);
    // A connection kept for something else than the list is not the list's to close.
    const other = keepConnection(elsewhere, 'quiet');
    dials[2]!.reach();
    await other;

    usePrefsStore.setState({ rexStayConnected: false });
    expect([first.closed, second.closed, dials[2]!.closed]).toEqual([true, true, false]);
    expect(link(one)).toEqual({ state: 'offline' });
    expect(link(two)).toEqual({ state: 'offline' });
    await tendRexHost(one);
    expect(dials).toHaveLength(3);
  });
});

describe('opening a session from the list', () => {
  const work = (label = 'work') => session('work', label, [terminal('a', { process: 'vim' }), terminal('b')]);
  beforeEach(() => void promptHost());

  it('reads a host nothing is connected to first, and opens the session as it is now', async () => {
    const box = host('box');
    const remembered = work();
    listed(box, [remembered]);
    const opening = openListedRexSession(box, remembered);
    expect(tabs()).toHaveLength(0);
    // Renamed and down to one terminal since it was last read.
    readings.set(dials[0]!.connId, { environment: rexOf([session('work', 'release', [terminal('a', { process: 'vim' })])]) });
    dials[0]!.reach();
    await opening;
    expect(tabs().map((tab) => tab.title)).toEqual([`release · ${box.label}`]);
    expect(tabs()[0]!.profile).toEqual(rexProfile(box, { session: 'session:work', block: 'block:a', name: 'release' }));
  });

  it('says that a session has ended instead of starting one under its name', async () => {
    const box = host('box');
    const remembered = session('ghost');
    listed(box, [remembered]);
    const opening = openListedRexSession(box, remembered);
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();
    await opening;
    expect(tabs()).toHaveLength(0);
    expect(toast()).toMatchObject({ severity: 'info', message: `ghost no longer runs on ${box.label}.` });
    // The list is current now.
    expect(rex().hosts[box.key]!.sessions.map((entry) => entry.label)).toEqual(['work']);
  });

  it('says that a terminal was closed in the meantime', async () => {
    const box = host('box');
    const remembered = work();
    listed(box, [remembered]);
    const opening = openListedRexSession(box, remembered, remembered.windows[0]!.terminals[1]);
    readings.set(dials[0]!.connId, { environment: rexOf([session('work', 'work', [terminal('a')])]) });
    dials[0]!.reach();
    await opening;
    expect(tabs()).toHaveLength(0);
    expect(toast()).toMatchObject({ severity: 'info', message: 'That terminal of work has been closed.' });
  });

  it('opens one terminal of a session that is still there', async () => {
    const box = host('box');
    const remembered = work();
    listed(box, [remembered]);
    const opening = openListedRexSession(box, remembered, remembered.windows[0]!.terminals[1]);
    readings.set(dials[0]!.connId, { environment: rexOf([work()]) });
    dials[0]!.reach();
    await opening;
    expect(tabs().map((tab) => tab.profile)).toEqual([
      rexProfile(box, { session: 'session:work', block: 'block:b', name: 'work' }),
    ]);
  });

  it('opens nothing when the host cannot be reached', async () => {
    const far = host('far');
    const remembered = work();
    listed(far, [remembered]);
    const opening = openListedRexSession(far, remembered);
    dials[0]!.fail(new DialError('no route to host'));
    await opening;
    expect(tabs()).toHaveLength(0);
    expect(toast()).toMatchObject({ severity: 'error', message: `Could not connect to ${far.label}.` });
  });

  it('opens at once from a list that is current', async () => {
    const box = host('box');
    const current = work();
    listed(box, [current]);
    const tended = tendRexHost(box);
    readings.set(dials[0]!.connId, { environment: rexOf([current]) });
    dials[0]!.reach();
    await tended;
    apiFetchMock.mockClear();

    await openListedRexSession(box, current);
    expect(tabs()).toHaveLength(2);
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(dials).toHaveLength(1);
  });

  it('shows the tabs a session already has without connecting', async () => {
    const box = host('box');
    const remembered = session('work');
    listed(box, [remembered]);
    const id = useTabsStore.getState().open(rexProfile(box, { session: 'session:work', block: 'block:work-a', name: 'work' }), 'work');
    useTabsStore.getState().open({ kind: 'local' }, 'shell');
    await openListedRexSession(box, remembered);
    expect(dials).toHaveLength(0);
    expect(tabs()).toHaveLength(2);
    expect(useTabsStore.getState().activeId).toBe(id);
  });

  it('opens a session on this computer after one more look', async () => {
    const remembered = session('notes');
    listed(LOCAL, [remembered]);
    readings.set('local', { environment: rexOf([remembered]) });
    await openListedRexSession(LOCAL, remembered);
    expect(tabs().map((tab) => tab.profile)).toEqual([
      rexProfile(LOCAL, { session: 'session:notes', block: 'block:notes-a', name: 'notes' }),
    ]);
  });
});

describe('adding a host by naming it', () => {
  it('lists this computer when it has Rex', async () => {
    readings.set('local', { environment: rexOf([session('notes')]) });
    expect(await addRexHost(LOCAL)).toEqual({ added: true });
    expect(rex().order).toEqual(['local']);
    expect(rex().hosts.local).toMatchObject({ label: 'This computer', running: true });
    expect(rex().hosts.local!.profile).toBeUndefined();
    expect(dials).toHaveLength(0);
  });

  it('lists a server that is installed but not running, so it can be started from the list', async () => {
    readings.set('local', { environment: { kind: 'rex', running: false, sessions: [] } });
    expect(await addRexHost(LOCAL)).toEqual({ added: true });
    expect(rex().hosts.local).toMatchObject({ running: false, sessions: [] });
  });

  it('says that this computer has neither Rex nor tmux, and lists nothing', async () => {
    expect(await addRexHost(LOCAL)).toEqual({ added: false, problem: 'Neither Rex nor tmux is installed on this computer.' });
    expect(rex().order).toEqual([]);
  });

  it('connects to a host, asking what its login needs, and lists what it reads', async () => {
    const shown = promptHost();
    const typed = typedRexHost(` alice@build-${run}:2222 `)!;
    const adding = addRexHost(typed);
    expect(dials[0]!.profile).toEqual({ kind: 'ssh', target: `alice@build-${run}:2222` });
    const answer = dials[0]!.handlers.onAuthPrompt(PASSWORD);
    (shown[0] as Extract<WindowPrompt, { kind: 'auth' }>).resolve({ answers: ['secret'] } as never);
    await answer;
    readings.set(dials[0]!.connId, { environment: rexOf([session('work')]) });
    dials[0]!.reach();
    expect(await adding).toEqual({ added: true });
    expect(rex().hosts[typed.key]).toMatchObject({ label: `alice@build-${run}:2222`, asks: true });
    expect(link(typed)).toEqual({ state: 'live' });
    expect(rexConnectionKept(typed.key)).toBe(true);
  });

  it('says that a host has neither Rex nor tmux and keeps no connection to it', async () => {
    promptHost();
    const plain = host('plain');
    const adding = addRexHost(plain);
    dials[0]!.reach();
    expect(await adding).toEqual({ added: false, problem: `Neither Rex nor tmux is installed on ${plain.label}.` });
    expect(rex().hosts[plain.key]).toBeUndefined();
    expect(dials[0]!.closed).toBe(true);
  });

  it('passes on why a Rex server that is there could not be read', async () => {
    promptHost();
    const strict = host('strict');
    const adding = addRexHost(strict);
    readings.set(dials[0]!.connId, { problem: 'The SSH server did not open a connection to the Rex socket.' });
    dials[0]!.reach();
    expect(await adding).toEqual({ added: false, problem: 'The SSH server did not open a connection to the Rex socket.' });
    expect(rex().hosts[strict.key]).toBeUndefined();
    expect(dials[0]!.closed).toBe(true);
  });

  it('leaves it at the message about the connection when the host cannot be reached', async () => {
    promptHost();
    const far = host('far');
    const adding = addRexHost(far);
    dials[0]!.fail(new DialError('no route to host'));
    expect(await adding).toEqual({ added: false });
    expect(toast()).toMatchObject({ severity: 'error', message: `Could not connect to ${far.label}.` });
    expect(rex().hosts[far.key]).toBeUndefined();
  });

  it('reads a host a tab is connected to without another login', async () => {
    const box = host('box');
    connectedTab(box, 'conn-tab');
    readings.set('conn-tab', { environment: rexOf([session('work')]) });
    expect(await addRexHost(box)).toEqual({ added: true });
    expect(dials).toHaveLength(0);
    expect(rex().hosts[box.key]!.sessions).toHaveLength(1);
  });

  it('brings back a host that was taken out of the sidebar, unfolded', async () => {
    readings.set('local', { environment: rexOf([session('notes')]) });
    listed(LOCAL, [session('notes')]);
    rex().setHidden('local', true);
    rex().setCollapsed('local', true);
    expect(await addRexHost(LOCAL)).toEqual({ added: true });
    expect(rex().hosts.local!.hidden).toBeUndefined();
    expect(rex().collapsed).toEqual([]);
  });

  it('takes a typed destination for a host, keyed like a tab opened by typing it', () => {
    expect(typedRexHost('alice@build-01')).toEqual({
      key: 'target:alice@build-01',
      label: 'alice@build-01',
      profile: { kind: 'ssh', target: 'alice@build-01' },
    });
    expect(typedRexHost('  build-01:2222 ')?.key).toBe('target:build-01:2222');
    expect(typedRexHost('')).toBeUndefined();
    expect(typedRexHost('   ')).toBeUndefined();
    expect(typedRexHost('ssh build-01')).toBeUndefined();
  });
});
