import {
  apiFetchMock,
  dials,
  readings,
  run,
  host,
  LOCAL,
  terminal,
  session,
  rexOf,
  rex,
  link,
  tabs,
  toast,
  listed,
  connectedTab,
  promptHost,
  PASSWORD,
} from './rex-connection-fixtures.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DialError } from '../../../client/src/api/dial.js';
import { ApiError } from '../../../client/src/api/http.js';
import { type WindowPrompt } from '../../../client/src/dial-prompts.js';
import { keepConnection } from '../../../client/src/environments.js';
import {
  addRexHost,
  cancelRexConnect,
  connectRexHost,
  disconnectRexHost,
  openListedRexSession,
  refreshRex,
  retryUnreachableRexHosts,
  rexConnectionKept,
  rexProfile,
  tendRexHost,
  typedRexHost,
} from '../../../client/src/rex-sessions.js';
import { type EnvironmentHost } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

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
