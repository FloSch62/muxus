import {
  apiFetchMock,
  LOCAL,
  BUILD,
  terminal,
  work,
  single,
  tabs,
  targetOf,
  shape,
} from './rex-session-fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexEnvironment, RexSession, RexTerminal } from '@muxus/shared';
import { registerRemoteEditor } from '../../../client/src/editor/remote-editor-registry.js';
import { askEndGroupSession, closeKeptTab } from '../../../client/src/rex-actions.js';
import { environmentLaunchItems } from '../../../client/src/environment-launcher.js';
import { environmentBadges } from '../../../client/src/environments.js';
import {
  keptTerminalCwd,
  newRexSession,
  openRexTerminal,
  refreshRex,
  rexAct,
  rexLayoutTerminals,
  rexMostUrgent,
  rexProfile,
  rexStatusHint,
  rexStatusLabel,
  rexTabTitle,
  rexOwnTitle,
  rexTerminalName,
  rexWaiting,
  rexWhereabouts,
  rexWindowName,
  splitRexTerminal,
} from '../../../client/src/rex-sessions.js';
import { useEnvironmentsStore, type HostEnvironmentsEntry } from '../../../client/src/state/environments.js';
import { requestCloseTabTerminal, requestCloseTabs } from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';

describe('working directories for relative terminal links', () => {
  it.each(['rex', 'tmux'] as const)('uses the live %s pane on the selected host', async (server) => {
    const host = server === 'rex' ? LOCAL : BUILD;
    const profile = rexProfile(host, { session: 'session:work', block: 'block:d' }, server);
    const listing = (cwd: string) => {
      const session = work();
      session.windows[0]!.terminals[0]!.cwd = '/other-pane';
      session.windows[1]!.terminals[0]!.cwd = cwd;
      return { environment: { sessions: [session] } };
    };
    apiFetchMock.mockResolvedValueOnce({ rex: listing('/rex-dir'), tmux: listing('/tmux-dir') });
    expect(await keptTerminalCwd({ profile, connId: 'live' })).toBe(`/${server}-dir`);
    const source = host === LOCAL ? 'local' : 'ssh/live';
    expect(apiFetchMock).toHaveBeenCalledWith(`/api/environments/${source}/sessions?fresh=1`);
  });

  it('does not guess a directory for a disconnected or unrelated shell', async () => {
    const profile = rexProfile(BUILD, { session: 'session:work', block: 'block:a' });
    expect(await keptTerminalCwd({ profile })).toBeUndefined();
    expect(await keptTerminalCwd({ profile: { kind: 'local' } })).toBeUndefined();
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});

describe('closing attached terminals and session groups', () => {
  beforeEach(() => {
    usePrefsStore.setState({ keptTabCloseAction: 'ask', confirmRexEnd: true });
    useDialogStore.setState({ queue: [] });
  });

  afterEach(() => usePrefsStore.setState({ keptTabCloseAction: 'ask', confirmRexEnd: true }));

  function attach(server: 'rex' | 'tmux', block: string, user?: string) {
    const store = useTabsStore.getState();
    const host = user ? { ...BUILD, profile: { ...BUILD.profile!, user } } : LOCAL;
    const id = store.open(rexProfile(host, { session: 'same-id', block, name: 'work' }, server), 'work');
    store.update(id, { status: 'connected', connId: user && 'connection-' + user });
    return tabs().find((tab) => tab.id === id)!;
  }

  it.each(['rex', 'tmux'] as const)('ends a whole %s group over the selected login only', async (server) => {
    usePrefsStore.setState({ keptTabCloseAction: 'detach' });
    const otherLogin = attach(server, '1', 'bob');
    const otherServer = attach(server === 'tmux' ? 'rex' : 'tmux', '1', 'alice');
    const otherSession = attach(server, '3', 'alice');
    useTabsStore.getState().setRexTerminal(otherSession.id, { session: 'other', block: '3' });
    const selected = attach(server, '1', 'alice');
    attach(server, '2', 'alice');
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '' });
    const pending = askEndGroupSession(selected);
    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm', destructive: true, confirmLabel: 'End session',
      title: expect.stringContaining('“work”'), description: expect.stringContaining('alice@build-01'),
    });
    expect(apiFetchMock).not.toHaveBeenCalled();
    useDialogStore.getState().resolveHead(true);
    await pending;
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/environments/ssh/connection-alice/actions', expect.objectContaining({
      body: JSON.stringify({ kind: server, action: 'end-session', session: 'same-id' }),
    }));
    expect(tabs().map((tab) => tab.id)).toEqual([otherLogin.id, otherServer.id, otherSession.id]);
  });

  it('leaves the group open on cancel, changed login or server refusal', async () => {
    const tab = attach('rex', '1', 'alice');
    attach('rex', '2', 'alice');
    const cancel = askEndGroupSession(tab);
    useDialogStore.getState().resolveHead(false);
    await cancel;
    const stale = askEndGroupSession(tab);
    useTabsStore.getState().update(tab.id, { connId: 'another-connection' });
    useDialogStore.getState().resolveHead(true);
    await stale;
    expect(apiFetchMock).not.toHaveBeenCalled();
    usePrefsStore.setState({ confirmRexEnd: false });
    apiFetchMock.mockResolvedValueOnce({ ok: false, output: 'session not found' });
    await askEndGroupSession(tabs()[0]!);
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(tabs()).toHaveLength(2);
  });

  it('protects unsaved files on sibling tabs before ending the session, even with confirmations disabled', async () => {
    usePrefsStore.setState({ confirmRexEnd: false });
    const tab = attach('tmux', '1');
    const sibling = attach('tmux', '2');
    const unregister = registerRemoteEditor(sibling.id, { unsaved: () => [{ name: 'notes.md', folder: '/srv' }], closeActive: () => false });
    try {
      const end = askEndGroupSession(tab);
      await vi.waitFor(() => {
        expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', title: 'Discard changes to notes.md?' });
      });
      useDialogStore.getState().resolveHead(false);
      await end;
      expect(tabs()).toHaveLength(2);
      expect(apiFetchMock).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('leaves a tab that joined another session while the server was responding', async () => {
    usePrefsStore.setState({ confirmRexEnd: false });
    const tab = attach('rex', '1');
    const sibling = attach('rex', '2');
    apiFetchMock.mockImplementationOnce(async () => {
      useTabsStore.getState().setRexTerminal(sibling.id, { session: 'other', block: '2' });
      return { ok: true, output: '' };
    });
    await askEndGroupSession(tab);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/environments/local/actions', expect.objectContaining({
      body: JSON.stringify({ kind: 'rex', action: 'end-session', session: 'same-id' }),
    }));
    expect(tabs().map((item) => item.id)).toEqual([sibling.id]);
  });

  it.each(['rex', 'tmux'] as const)('offers detach on × for %s even with end confirmations disabled', async (server) => {
    usePrefsStore.setState({ confirmRexEnd: false });
    const tab = attach(server, '1');
    const sibling = attach(server, '2');
    const cancel = requestCloseTabTerminal(tab);
    expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'terminal-close' });
    useDialogStore.getState().resolveHead(null);
    await cancel;
    expect(tabs()).toHaveLength(2);
    const detach = requestCloseTabTerminal(tab);
    useDialogStore.getState().resolveHead('detach');
    await detach;
    expect(tabs().map((item) => item.id)).toEqual([sibling.id]);
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('detaches immediately when selected in settings and still offers an explicit End from the menu', async () => {
    usePrefsStore.setState({ keptTabCloseAction: 'detach' });
    const tab = attach('rex', '1');
    const other = attach('tmux', '2');
    await requestCloseTabTerminal(tab);
    expect(tabs().map((item) => item.id)).toEqual([other.id]);
    expect(useDialogStore.getState().queue).toHaveLength(0);
    const end = closeKeptTab(other, 'zsh', 'end');
    expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', confirmLabel: 'End terminal' });
    useDialogStore.getState().resolveHead(false);
    await end;
    expect(tabs()).toHaveLength(1);
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('keeps the normal terminal confirmation separate from one-click detach', async () => {
    usePrefsStore.setState({ keptTabCloseAction: 'detach' });
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'local' }, 'zsh');
    store.update(id, { status: 'connected' });
    const close = requestCloseTabTerminal(tabs()[0]!);
    await vi.waitFor(() => {
      expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', title: 'Close this tab?' });
    });
    useDialogStore.getState().resolveHead(false);
    await close;
    expect(tabs()).toHaveLength(1);
    expect(apiFetchMock).not.toHaveBeenCalled();
  });

  it('protects unsaved files even on one-click detach', async () => {
    usePrefsStore.setState({ keptTabCloseAction: 'detach' });
    const tab = attach('tmux', '1');
    const unregister = registerRemoteEditor(tab.id, { unsaved: () => [{ name: 'notes.md', folder: '/srv' }], closeActive: () => false });
    try {
      const detach = requestCloseTabTerminal(tab);
      expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', title: 'Discard changes to notes.md?' });
      useDialogStore.getState().resolveHead(false);
      await detach;
      expect(tabs()).toHaveLength(1);
      expect(apiFetchMock).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it.each(['rex', 'tmux'] as const)('ends only the selected %s terminal over the exact SSH login', async (server) => {
    const otherLogin = attach(server, '1', 'bob');
    const otherServer = attach(server === 'tmux' ? 'rex' : 'tmux', '1', 'alice');
    const selected = attach(server, '1', 'alice');
    const sibling = attach(server, '2', 'alice');
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '' });
    const request = requestCloseTabTerminal(selected);
    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'terminal-close', session: expect.stringContaining('“work” on build-01'),
    });
    expect(apiFetchMock).not.toHaveBeenCalled();
    useDialogStore.getState().resolveHead('end');
    await request;
    expect(useDialogStore.getState().queue).toHaveLength(0);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/environments/ssh/connection-alice/actions', expect.objectContaining({
      body: JSON.stringify({ kind: server, action: 'close-terminal', session: 'same-id', block: '1' }),
    }));
    expect(tabs().map((tab) => tab.id)).toEqual([otherLogin.id, otherServer.id, sibling.id]);
  });

  it('respects confirmation settings, a changed connection and server refusal when × means End', async () => {
    usePrefsStore.setState({ keptTabCloseAction: 'end' });
    const tab = attach('rex', '1');
    const cancel = requestCloseTabTerminal(tab);
    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm', destructive: true, confirmLabel: 'End terminal',
    });
    useDialogStore.getState().resolveHead(false);
    await cancel;
    const stale = requestCloseTabTerminal(tab);
    useTabsStore.getState().update(tab.id, { status: 'closed' });
    useDialogStore.getState().resolveHead(true);
    await stale;
    await requestCloseTabTerminal(tabs()[0]!);
    expect(tabs()).toHaveLength(0);
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(useDialogStore.getState().queue).toHaveLength(0);

    usePrefsStore.setState({ confirmRexEnd: false });
    const live = attach('tmux', '1');
    apiFetchMock.mockResolvedValueOnce({ ok: false, output: 'session not found' });
    await requestCloseTabTerminal(live);
    expect(apiFetchMock.mock.calls[0]?.[0]).toBe('/api/environments/local/actions');
    expect(tabs().map((item) => item.id)).toEqual([live.id]);
  });

  it.each(['end', 'detach'] as const)('does not %s a replacement block while the dialog is open', async (action) => {
    const tab = attach('rex', '1');
    const pending = requestCloseTabTerminal(tab);
    useTabsStore.getState().setRexTerminal(tab.id, { session: 'same-id', block: '2' });
    useDialogStore.getState().resolveHead(action);
    await pending;
    expect(tabs()).toHaveLength(1);
    await requestCloseTabs([tab.id]);
    expect(tabs()).toHaveLength(0);
    expect(apiFetchMock).not.toHaveBeenCalled();
  });
});

describe('what the panel says about a terminal', () => {
  it('names it after its program’s title, then the program, then Rex’s own name', () => {
    expect(rexTerminalName(terminal('a', { title: 'notes.md', process: 'vim' }))).toBe('notes.md');
    expect(rexTerminalName(terminal('a', { process: 'vim' }))).toBe('vim');
    expect(rexTerminalName(terminal('a'))).toBe('shell');
  });

  it('does not take a shell prompt’s user@host for a name: the row is beneath its host already', () => {
    for (const title of [
      'alice@build-01:~',
      'alice@build-01:~/projects',
      'alice@build-01: ~/src/edge',
      'root@db-01.prod.internal:/var/lib/postgresql',
      'alice@L-PF3RX2PK',
      ' alice@build-01:~ ',
    ]) {
      expect(rexTerminalName(terminal('a', { title, process: 'zsh' })), title).toBe('zsh');
      expect(rexTerminalName(terminal('a', { title })), title).toBe('shell');
    }
    // What a program says about itself stays, also when it names a host.
    for (const title of ['ssh alice@build-01', 'vim notes@work.md', 'cargo build --release', 'htop', 'alice@build-01: make test']) {
      expect(rexTerminalName(terminal('a', { title, process: 'zsh' })), title).toBe(title);
    }
  });

  it('calls a terminal by the name it was given before anything its program says', () => {
    expect(rexTerminalName(terminal('a', { label: 'Logs', named: true, title: 'tail -f app.log', process: 'tail' }))).toBe('Logs');
    // A label Rex made up is no name: the program still says more.
    expect(rexTerminalName(terminal('a', { label: 'shell', process: 'tail' }))).toBe('tail');
    // A terminal that has a named window to itself goes by the window's name.
    const tests = { id: 'window:t', label: 'Tests', named: true, terminals: [terminal('t', { process: 'vitest' })] };
    expect(rexTerminalName(tests.terminals[0]!, tests)).toBe('Tests');
    const shared = { ...tests, terminals: [terminal('t', { process: 'vitest' }), terminal('u', { process: 'zsh' })] };
    expect(rexTerminalName(shared.terminals[0]!, shared)).toBe('vitest');
    // Its own name comes before the window's.
    const own = { ...tests, terminals: [terminal('t', { label: 'Watcher', named: true })] };
    expect(rexTerminalName(own.terminals[0]!, own)).toBe('Watcher');
    // A window Rex named after its id gives no name.
    const unnamed = { id: 'window:u', label: 'Window ddea9ec8', terminals: [terminal('t', { process: 'zsh' })] };
    expect(rexTerminalName(unnamed.terminals[0]!, unnamed)).toBe('zsh');
  });

  it('puts a given name in the tab’s title in place of the program', () => {
    const session = work();
    session.windows[0]!.terminals[1] = terminal('b', { label: 'Server', named: true, process: 'node' });
    session.windows[1] = { ...session.windows[1]!, label: 'Tests', named: true };
    expect(rexTabTitle(session, session.windows[0]!.terminals[1]!)).toBe('work · Server');
    expect(rexTabTitle(session, session.windows[1]!.terminals[0]!)).toBe('work · Tests');
    expect(rexTabTitle(session, session.windows[0]!.terminals[0]!)).toBe('work · notes.md');
  });

  it('calls a window by its name, or by its place in the session', () => {
    const session = work();
    session.windows[0] = { ...session.windows[0]!, label: 'Window ddea9ec8' };
    session.windows[1] = { ...session.windows[1]!, label: 'Tests', named: true };
    expect(rexWindowName(session, session.windows[0]!)).toBe('Window 1');
    expect(rexWindowName(session, session.windows[1]!)).toBe('Tests');
  });

  it('says in a tooltip what a waiting program waits for', () => {
    expect(rexStatusHint({ state: 'blocked', kind: 'permission', message: 'Run the tests?' })).toBe(
      'Waiting for your permission: Run the tests?',
    );
    expect(rexStatusHint({ state: 'blocked', kind: 'auth' })).toBe('Waiting for you to sign in');
    expect(rexStatusHint({ state: 'blocked', kind: 'question', title: 'Deploy' })).toBe('Waiting for your answer: Deploy');
    expect(rexStatusHint({ state: 'working', kind: 'permission', title: 'Building' })).toBe('Building');
    expect(rexStatusHint({ state: 'blocked' })).toBeUndefined();
    expect(rexStatusHint(undefined)).toBeUndefined();
  });

  it('titles a tab after the session, and the terminal too when there are several', () => {
    expect(rexTabTitle(single(), single().windows[0]!.terminals[0]!)).toBe('deploys');
    // By the title its program set, else by the program, else by Rex's name for it.
    expect(rexTabTitle(work(), work().windows[0]!.terminals[0]!)).toBe('work · notes.md');
    expect(rexTabTitle(work(), work().windows[0]!.terminals[1]!)).toBe('work · bash');
    expect(rexTabTitle(work(), work().windows[0]!.terminals[2]!)).toBe('work · logs');
  });

  it('adds what the program calls its work to the tab of a session with one terminal', () => {
    const titled = (extra: Partial<RexTerminal>, label = 'polished-forest'): [RexSession, RexTerminal] => {
      const only = terminal('x', { process: 'tool', ...extra });
      return [{ ...single(), label, windows: [{ id: 'window:9', label: 'w', terminals: [only] }] }, only];
    };
    expect(rexTabTitle(...titled({ title: 'Fix the login redirect', titled: true }))).toBe(
      'polished-forest · Fix the login redirect',
    );
    // A name it was given comes first.
    expect(rexTabTitle(...titled({ label: 'Review', named: true, title: 'Fix the login redirect', titled: true }))).toBe(
      'polished-forest · Review',
    );
    // A program that named the session after its work says nothing new with its title.
    expect(rexTabTitle(...titled({ title: 'Fix the Login Redirect', titled: true }, 'fix the login redirect'))).toBe(
      'fix the login redirect',
    );
    // A shell at its prompt: the session's name is all there is to say.
    expect(rexTabTitle(...titled({ title: 'alice@build-01:~', process: 'zsh' }))).toBe('polished-forest');
    expect(rexTabTitle(...titled({ process: 'zsh' }))).toBe('polished-forest');
  });

  it('takes a title for a name by who set it', () => {
    // A program's title is its own, also when it looks like a prompt: a shell somewhere else.
    expect(rexOwnTitle({ title: 'alice@db-01:~', titled: true })).toBe('alice@db-01:~');
    expect(rexOwnTitle({ title: '~/src/edge', titled: true })).toBe('~/src/edge');
    // A shell's only says where it is, as the directory beside it does.
    for (const title of ['alice@build-01:~', 'alice@build-01', '~', '~/src/edge', '/var/log']) {
      expect(rexOwnTitle({ title }), title).toBeUndefined();
    }
    // Unless somebody had it say more.
    expect(rexOwnTitle({ title: 'Server logs' })).toBe('Server logs');
    expect(rexOwnTitle({ title: ' make test ' })).toBe('make test');
    expect(rexOwnTitle({ title: '  ' })).toBeUndefined();
    expect(rexOwnTitle({})).toBeUndefined();
  });

  it('says beside a session with one terminal what the terminal is called, or its program, and where it runs', () => {
    const session = (extra: Partial<RexTerminal>): [RexSession, RexTerminal] => {
      const only = terminal('x', extra);
      return [{ ...single(), windows: [{ id: 'window:9', label: 'w', terminals: [only] }] }, only];
    };
    expect(rexWhereabouts(...session({ process: 'zsh', cwd: '~/src', title: 'alice@build-01:~/src' }))).toBe('zsh · ~/src');
    expect(rexWhereabouts(...session({ process: 'tool', cwd: '~/src', title: 'Fix the login redirect', titled: true }))).toBe(
      'Fix the login redirect · ~/src',
    );
    // The session's own name is on the row already.
    expect(rexWhereabouts(...session({ process: 'tool', cwd: '~/src', title: 'Deploys', titled: true }))).toBe('tool · ~/src');
    expect(rexWhereabouts(...session({ label: 'Logs', named: true, process: 'tail' }))).toBe('Logs');
    expect(rexWhereabouts(...session({}))).toBe('');
    expect(rexWhereabouts(single(), undefined)).toBe('');
  });

  it('puts a program’s report in a few words', () => {
    expect(rexStatusLabel({ state: 'blocked' })).toBe('waiting for you');
    expect(rexStatusLabel({ state: 'working' })).toBe('working');
    expect(rexStatusLabel({ state: 'working', progress: 41.6 })).toBe('working 42%');
    expect(rexStatusLabel({ state: 'error' })).toBe('failed');
    expect(rexStatusLabel({ state: 'done', progress: 100 })).toBe('done');
    expect(rexStatusLabel({ state: 'idle' })).toBeUndefined();
    expect(rexStatusLabel({ state: 'napping' })).toBe('napping');
    expect(rexStatusLabel(undefined)).toBeUndefined();
  });

  it('shows for a session the report that needs the user most', () => {
    const terminals = [
      terminal('a', { status: { state: 'working' } }),
      terminal('b', { status: { state: 'blocked', message: 'Continue?' } }),
      terminal('c', { status: { state: 'idle' } }),
      terminal('d'),
    ];
    expect(rexMostUrgent(terminals)).toEqual({ state: 'blocked', message: 'Continue?' });
    expect(rexMostUrgent([terminals[2]!, terminals[3]!])).toBeUndefined();
    const environment: RexEnvironment = {
      kind: 'rex',
      running: true,
      sessions: [{ id: 'session:s', label: 's', windows: [{ id: 'window:w', label: 'w', terminals }] }],
    };
    expect(rexWaiting(environment)).toBe(1);
  });

  it('reads a layout in reading order', () => {
    expect(rexLayoutTerminals(work().windows[0]!.layout)).toEqual(['block:a', 'block:b', 'block:c']);
    expect(rexLayoutTerminals(undefined)).toEqual([]);
  });

  it('counts terminals in the host’s badge and says how many wait', () => {
    const session = work();
    session.windows[0]!.terminals[1]!.status = { state: 'blocked' };
    expect(environmentBadges([{ kind: 'rex', running: true, sessions: [session, single()] }])).toEqual([
      { kind: 'rex', count: 5, label: 'Rex: 5 terminals in 2 sessions, 1 waiting for you' },
    ]);
    expect(environmentBadges([{ kind: 'rex', running: true, sessions: [single()] }])).toEqual([
      { kind: 'rex', count: 1, label: 'Rex: 1 terminal in 1 session' },
    ]);
    // Nothing to point at: no sessions, or no server.
    expect(environmentBadges([{ kind: 'rex', running: true, sessions: [] }])).toEqual([]);
    expect(environmentBadges([{ kind: 'rex', running: false, sessions: [] }])).toEqual([]);
  });

  it('offers every terminal in the launcher', () => {
    const session = work();
    session.windows[0]!.terminals[0]!.status = { state: 'working', progress: 10 };
    session.windows[0]!.terminals[0]!.cwd = '/src';
    const entry = {
      ...BUILD,
      status: 'ready',
      automatic: true,
      problems: [],
      environments: [{ kind: 'rex', running: true, sessions: [session, single()] }],
    } as HostEnvironmentsEntry;
    const items = environmentLaunchItems([entry]);
    expect(items.map(({ label, detail }) => [label, detail])).toEqual([
      ['work · notes.md', 'build-01 › Rex session · vim · /src · working 10%'],
      ['work · bash', 'build-01 › Rex session · bash'],
      ['work · logs', 'build-01 › Rex session'],
      ['work · shell', 'build-01 › Rex session'],
      ['deploys', 'build-01 › Rex session · bash'],
    ]);
    items[4]!.open();
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · build-01']);
  });
});

describe('reading and acting', () => {
  const rexOf = (sessions: RexSession[]): RexEnvironment => ({ kind: 'rex', running: true, sessions });

  it('reads Rex alone and puts it in place of the last reading', async () => {
    useEnvironmentsStore.getState().update(LOCAL, {
      status: 'ready',
      environments: [
        { kind: 'proxmox', guests: [] },
        { kind: 'rex', running: true, sessions: [] },
      ],
      problems: [
        { provider: 'docker', message: 'permission denied' },
        { provider: 'rex', message: 'old trouble' },
      ],
    });
    apiFetchMock.mockResolvedValueOnce({ rex: { environment: rexOf([single()]) }, tmux: {} });
    await refreshRex(LOCAL);
    expect(apiFetchMock).toHaveBeenCalledWith('/api/environments/local/sessions');
    const entry = useEnvironmentsStore.getState().entries.local!;
    expect(entry.environments.map((environment) => environment.kind)).toEqual(['proxmox', 'rex']);
    expect(entry.environments[1]).toEqual(rexOf([single()]));
    expect(entry.problems).toEqual([{ provider: 'docker', message: 'permission denied' }]);
    expect(useRexHostsStore.getState().order).toEqual(['local']);

    apiFetchMock.mockResolvedValueOnce({ rex: { environment: { kind: 'rex', running: true, sessions: [] }, problem: 'cannot reach it' }, tmux: {} });
    await refreshRex(LOCAL);
    expect(useEnvironmentsStore.getState().entries.local!.problems).toEqual([
      { provider: 'docker', message: 'permission denied' },
      { provider: 'rex', message: 'cannot reach it' },
    ]);

    // Rex was removed from the host.
    apiFetchMock.mockResolvedValueOnce({ rex: {}, tmux: {} });
    await refreshRex(LOCAL);
    expect(useEnvironmentsStore.getState().entries.local!.environments.map((environment) => environment.kind)).toEqual(['proxmox']);
  });

  it('keeps the last reading when a refresh fails, and reads nothing for a host it does not show', async () => {
    useEnvironmentsStore.getState().update(LOCAL, { status: 'ready', environments: [rexOf([single()])] });
    apiFetchMock.mockRejectedValueOnce(new Error('offline'));
    await refreshRex(LOCAL);
    expect(useEnvironmentsStore.getState().entries.local!.environments).toEqual([rexOf([single()])]);
    // Not connected: nothing to ask, and nothing dialed for a background refresh.
    await refreshRex(BUILD);
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not ask twice at once', async () => {
    useEnvironmentsStore.getState().update(LOCAL, { status: 'ready' });
    let answer!: (value: unknown) => void;
    apiFetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const first = refreshRex(LOCAL);
    await refreshRex(LOCAL);
    answer({});
    await first;
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows a refusal and hands back nothing', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: false, output: 'session not found' });
    apiFetchMock.mockResolvedValue({});
    expect(await rexAct(LOCAL, { kind: 'rex', action: 'end-session', session: 'session:x' })).toBeUndefined();
    expect(useToastStore.getState().toast).toMatchObject({ severity: 'error', message: 'session not found' });
    expect(apiFetchMock.mock.calls[0]![0]).toBe('/api/environments/local/actions');
    expect(apiFetchMock.mock.calls[0]![1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ kind: 'rex', action: 'end-session', session: 'session:x' }),
    });
  });

  it('opens the session it started', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: 'session:new', block: 'block:new', name: 'ops' } });
    apiFetchMock.mockResolvedValue({});
    await newRexSession(LOCAL, 'ops');
    expect(tabs().map((tab) => tab.title)).toEqual(['ops']);
    expect(targetOf(tabs()[0]!.id)).toEqual({ kind: 'rex', session: 'session:new', block: 'block:new', name: 'ops' });
    expect(JSON.parse((apiFetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      kind: 'rex',
      action: 'new-session',
      name: 'ops',
    });
  });

  it('puts a terminal it split off beside the tab it was split from', async () => {
    const session = single();
    const source = session.windows[0]!.terminals[0]!;
    openRexTerminal(LOCAL, session, source);
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: session.id, block: 'block:y' } });
    apiFetchMock.mockResolvedValue({});
    await splitRexTerminal(LOCAL, session, source, 'down');
    expect(shape(useTabsStore.getState().root)).toEqual({ vertical: 0.5, panes: [['deploys'], ['deploys']] });
    expect(targetOf(tabs()[1]!.id)).toEqual({ kind: 'rex', session: session.id, block: 'block:y', name: 'deploys' });
  });

  it('opens a split-off terminal as a tab when its neighbour is not on screen', async () => {
    const session = single();
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: session.id, block: 'block:y' } });
    apiFetchMock.mockResolvedValue({});
    await splitRexTerminal(LOCAL, session, session.windows[0]!.terminals[0]!, 'right');
    expect(shape(useTabsStore.getState().root)).toEqual(['deploys']);
  });
});
