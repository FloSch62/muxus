import {
  apiFetchMock,
  dials,
  readings,
  host,
  LOCAL,
  session,
  rexOf,
  rex,
  link,
  tabs,
  toast,
  flush,
  listed,
  connectedTab,
  promptHost,
  PASSWORD,
  ignoreAbort,
} from './rex-connection-fixtures.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DialError, type DialHandlers } from '../../../client/src/api/dial.js';
import { type WindowPrompt } from '../../../client/src/dial-prompts.js';
import {
  connectionKept,
  environmentSource,
  hostConnected,
  keepConnection,
  releaseEnvironmentDials,
  setEnvironmentDialHandlers,
} from '../../../client/src/environments.js';
import {
  connectRexHost,
  openListedRexSession,
  rexAct,
  retryUnreachableRexHosts,
  rexConnectionKept,
  setRexMonitoring,
  tendRexHost,
} from '../../../client/src/rex-sessions.js';
import { useEnvironmentsStore } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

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
    ignoreAbort();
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
