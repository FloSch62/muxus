import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexEnvironment, RexSession, RexTerminal, SshProfile } from '@muxus/shared';
import { apiFetch } from '../../../client/src/api/http.js';
import { registerRemoteEditor } from '../../../client/src/editor/remote-editor-registry.js';
import { askEndGroupSession, closeKeptTab } from '../../../client/src/rex-actions.js';
import { environmentLaunchItems, rememberedRexLaunchItems } from '../../../client/src/environment-launcher.js';
import { environmentBadges } from '../../../client/src/environments.js';
import {
  closeEndedRexTabs,
  closeRexSessionTabs,
  closeRexTabs,
  connectInRex,
  keptTerminalCwd,
  newRexSession,
  openRexSession,
  openRexTerminal,
  openRexWindow,
  refreshRex,
  rexAct,
  rexSiblingProfile,
  showsRexTerminal,
  rexLayoutTerminals,
  rexMostUrgent,
  rexProfile,
  rexSessionTabs,
  rexStatusHint,
  rexStatusLabel,
  rexTabNews,
  rexTabs,
  rexTabTitle,
  rexOwnTitle,
  rexTerminalName,
  rexWaiting,
  rexWhereabouts,
  rexWindowName,
  splitRexTerminal,
} from '../../../client/src/rex-sessions.js';
import {
  useEnvironmentsStore,
  type EnvironmentHost,
  type HostEnvironmentsEntry,
} from '../../../client/src/state/environments.js';
import { duplicateTab, requestCloseTabTerminal, requestCloseTabs, splitActivePane } from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { renamePatch } from '../../../client/src/tab-titles.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';
import type { PaneNode } from '../../../client/src/state/workspace-layout.js';

vi.mock('../../../client/src/api/http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/http.js')>()),
  apiFetch: vi.fn(),
}));
const apiFetchMock = vi.mocked(apiFetch);

const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };
const BUILD: EnvironmentHost = {
  key: 'config:build-01',
  label: 'build-01',
  profile: { kind: 'ssh', target: 'build-01', useConfig: true } as SshProfile,
  color: '#22c55e',
};

const terminal = (id: string, extra: Partial<RexTerminal> = {}): RexTerminal => ({ id: `block:${id}`, label: 'shell', ...extra });

/** What the rename dialog of a tab does. */
function rename(id: string, name: string): void {
  const patch = renamePatch(tabs().find((tab) => tab.id === id)!, name);
  if (patch) useTabsStore.getState().update(id, patch);
}

/** A session with two windows: three terminals tiled in the first, one in the second. */
function work(): RexSession {
  return {
    id: 'session:work',
    label: 'work',
    activeWindow: 'window:1',
    windows: [
      {
        id: 'window:1',
        label: 'main',
        focused: 'block:b',
        terminals: [
          terminal('a', { process: 'vim', title: 'notes.md' }),
          terminal('b', { process: 'bash' }),
          terminal('c', { label: 'logs' }),
        ],
        layout: {
          direction: 'horizontal',
          ratio: 0.3,
          first: { terminal: 'block:a' },
          second: { direction: 'vertical', ratio: 0.6, first: { terminal: 'block:b' }, second: { terminal: 'block:c' } },
        },
      },
      { id: 'window:2', label: 'side', terminals: [terminal('d')], layout: { terminal: 'block:d' } },
    ],
  };
}

const single = (): RexSession => ({
  id: 'session:one',
  label: 'deploys',
  windows: [{ id: 'window:9', label: 'w', terminals: [terminal('x', { process: 'bash' })], layout: { terminal: 'block:x' } }],
});

const tabs = () => useTabsStore.getState().tabs;
const targetOf = (id: string) => {
  const profile = tabs().find((tab) => tab.id === id)?.profile;
  return profile && (profile.kind === 'ssh' || profile.kind === 'local') ? profile.environment : undefined;
};

/** The canvas as nested arrays of tab titles, with each split's direction and share. */
function shape(node: PaneNode): unknown {
  if (node.type === 'pane') return tabs().filter((tab) => tab.paneId === node.id).map((tab) => tab.title);
  return { [node.direction]: Math.round(node.ratio * 100) / 100, panes: node.children.map(shape) };
}

beforeEach(() => {
  apiFetchMock.mockReset();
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
});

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
    const unregister = registerRemoteEditor(sibling.id, { hasDirty: () => true, closeActive: () => false });
    try {
      const end = askEndGroupSession(tab);
      await vi.waitFor(() => {
        expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', title: 'Discard unsaved files?' });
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
    const unregister = registerRemoteEditor(tab.id, { hasDirty: () => true, closeActive: () => false });
    try {
      const detach = requestCloseTabTerminal(tab);
      expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', title: 'Discard unsaved files?' });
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

describe('opening', () => {
  it('attaches a tab to a terminal through the host’s own profile', () => {
    const session = work();
    const id = openRexTerminal(BUILD, session, session.windows[0]!.terminals[0]!);
    const tab = tabs().find((candidate) => candidate.id === id)!;
    expect(tab.title).toBe('work · notes.md · build-01');
    expect(tab.color).toBe('#22c55e');
    expect(tab.profile).toEqual({
      kind: 'ssh',
      target: 'build-01',
      useConfig: true,
      environment: { kind: 'rex', session: 'session:work', block: 'block:a', name: 'work' },
    });
    expect(rexProfile(LOCAL, { name: 'x' })).toEqual({ kind: 'local', environment: { kind: 'rex', name: 'x' } });
  });

  it('brings the tab that already shows a terminal forward instead of a second one', () => {
    const session = work();
    const first = openRexTerminal(BUILD, session, session.windows[0]!.terminals[0]!);
    const other = openRexTerminal(BUILD, session, session.windows[0]!.terminals[1]!);
    expect(useTabsStore.getState().activeId).toBe(other);
    expect(openRexTerminal(BUILD, session, session.windows[0]!.terminals[0]!)).toBe(first);
    expect(tabs()).toHaveLength(2);
    expect(useTabsStore.getState().activeId).toBe(first);
    // The same ids on another host are another terminal.
    openRexTerminal(LOCAL, session, session.windows[0]!.terminals[0]!);
    expect(tabs()).toHaveLength(3);
  });

  it('lays a window out as the server has it', () => {
    const session = work();
    const opened = openRexWindow(LOCAL, session, session.windows[0]!);
    expect(opened).toHaveLength(3);
    expect(shape(useTabsStore.getState().root)).toEqual({
      horizontal: 0.3,
      panes: [['work · notes.md'], { vertical: 0.6, panes: [['work · bash'], ['work · logs']] }],
    });
    expect(opened.map(targetOf)).toEqual([
      { kind: 'rex', session: 'session:work', block: 'block:a', name: 'work' },
      { kind: 'rex', session: 'session:work', block: 'block:b', name: 'work' },
      { kind: 'rex', session: 'session:work', block: 'block:c', name: 'work' },
    ]);
    expect(useTabsStore.getState().activeId).toBe(opened[0]);
  });

  it('keeps the tabs that were open beside a window it lays out', () => {
    const before = useTabsStore.getState().open({ kind: 'local' }, 'zsh');
    const session = work();
    openRexWindow(LOCAL, session, session.windows[0]!);
    expect(tabs()).toHaveLength(4);
    expect(tabs().some((tab) => tab.id === before)).toBe(true);
    expect(shape(useTabsStore.getState().root)).toEqual({
      horizontal: 0.3,
      panes: [['zsh', 'work · notes.md'], { vertical: 0.6, panes: [['work · bash'], ['work · logs']] }],
    });
  });

  it('opens terminals outside the tiled layout as tabs beside it', () => {
    const session = work();
    const window = { ...session.windows[0]!, layout: { terminal: 'block:a' } };
    const opened = openRexWindow(LOCAL, session, window);
    expect(opened).toHaveLength(3);
    expect(shape(useTabsStore.getState().root)).toEqual(['work · notes.md', 'work · bash', 'work · logs']);
  });

  it('opens a session as its one terminal, or a first shell', () => {
    openRexSession(LOCAL, single());
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys']);

    useTabsStore.setState({ tabs: [], root: { id: 'pane-test', type: 'pane', activeTabId: null }, activePaneId: 'pane-test' });
    openRexSession(BUILD, { id: 'session:empty', label: 'empty', windows: [] });
    expect(tabs().map((tab) => tab.title)).toEqual(['empty · build-01']);
    expect(targetOf(tabs()[0]!.id)).toEqual({ kind: 'rex', session: 'session:empty', name: 'empty' });
  });

  it('opens every terminal of a session: the window it shows laid out, its other windows as tabs behind', () => {
    const session = work();
    openRexSession(LOCAL, session);
    expect(shape(useTabsStore.getState().root)).toEqual({
      horizontal: 0.3,
      panes: [['work · notes.md', 'work · shell'], { vertical: 0.6, panes: [['work · bash'], ['work · logs']] }],
    });
    // The window the server shows is the one on screen.
    expect(useTabsStore.getState().activeId).toBe(tabs().find((tab) => tab.title === 'work · notes.md')!.id);
    expect(tabs().map((tab) => targetOf(tab.id))).toEqual(
      ['a', 'b', 'c', 'd'].map((id) => ({ kind: 'rex', session: 'session:work', block: `block:${id}`, name: 'work' })),
    );

    // Another window in front on the server: its terminal is, and the tabs keep the server's order.
    useTabsStore.setState({ tabs: [], root: { id: 'pane-test', type: 'pane', activeTabId: null }, activePaneId: 'pane-test' });
    openRexSession(LOCAL, { ...session, activeWindow: 'window:2' });
    expect(shape(useTabsStore.getState().root)).toEqual(['work · notes.md', 'work · bash', 'work · logs', 'work · shell']);
    expect(useTabsStore.getState().activeId).toBe(tabs().find((tab) => tab.title === 'work · shell')!.id);
  });

  it('opens both terminals of a session that has them in a window each', () => {
    const session: RexSession = {
      id: 'session:test',
      label: 'test',
      activeWindow: 'window:2',
      windows: [
        { id: 'window:1', label: 'Window 1', terminals: [terminal('p', { process: 'zsh', cwd: '/home/alice' })], layout: { terminal: 'block:p' } },
        { id: 'window:2', label: 'Window 2', terminals: [terminal('q', { process: 'zsh', cwd: '/home/alice/projects' })], layout: { terminal: 'block:q' } },
      ],
    };
    // Beside what is open in another pane, in the pane that has the focus.
    useTabsStore.getState().open({ kind: 'local' }, 'shell');
    const side = useTabsStore.getState().split('pane-test', 'right')!;
    useTabsStore.getState().focusPane(side);
    openRexSession(BUILD, session);
    expect(shape(useTabsStore.getState().root)).toMatchObject({
      panes: [['shell'], ['test · zsh · build-01', 'test · zsh · build-01']],
    });
    const opened = tabs().filter((tab) => tab.paneId === side);
    expect(opened.map((tab) => targetOf(tab.id))).toMatchObject([{ block: 'block:p' }, { block: 'block:q' }]);
    expect(useTabsStore.getState().activeId).toBe(opened[1]!.id);
  });

  it('opens the rest of a session that has only some of its terminals in tabs', () => {
    const session = work();
    const logs = openRexTerminal(BUILD, session, session.windows[0]!.terminals[2]!);
    // Something else has the focus, in another pane.
    const side = useTabsStore.getState().split('pane-test', 'right')!;
    useTabsStore.getState().focusPane(side);
    const shell = useTabsStore.getState().open({ kind: 'local' }, 'shell');

    openRexSession(BUILD, session);
    expect(shape(useTabsStore.getState().root)).toMatchObject({
      panes: [
        ['work · logs · build-01', 'work · notes.md · build-01', 'work · bash · build-01', 'work · shell · build-01'],
        ['shell'],
      ],
    });
    // The first of what was added is in front; what was open stays as it was.
    expect(useTabsStore.getState().activeId).toBe(tabs().find((tab) => tab.title === 'work · notes.md · build-01')!.id);
    expect(tabs().some((tab) => tab.id === logs)).toBe(true);

    // All of it is open now: asked again, nothing more opens.
    useTabsStore.getState().activate(shell);
    openRexSession(BUILD, session);
    expect(tabs()).toHaveLength(5);
    expect(useTabsStore.getState().activeId).toBe(logs);
  });

  it('connects straight into Rex without naming a session', () => {
    const id = connectInRex(BUILD);
    expect(tabs()[0]!.title).toBe('Rex · build-01');
    expect(targetOf(id)).toEqual({ kind: 'rex' });
  });
});

describe('the tabs of a session', () => {
  const OTHER: EnvironmentHost = {
    key: 'config:build-02',
    label: 'build-02',
    profile: { kind: 'ssh', target: 'build-02', useConfig: true } as SshProfile,
  };
  const SAVED: EnvironmentHost = {
    key: 'profile:p1',
    label: 'saved',
    profile: { kind: 'ssh', target: 'build-01', profileId: 'p1' } as SshProfile,
  };
  const titles = (list: readonly { title: string }[]) => list.map((tab) => tab.title);

  it('comes to the front when the session is opened again, instead of a second set', () => {
    openRexSession(BUILD, work());
    const first = tabs().map((tab) => tab.id);
    const shell = useTabsStore.getState().open({ kind: 'local' }, 'shell');
    expect(useTabsStore.getState().activeId).toBe(shell);

    openRexSession(BUILD, work());
    expect(tabs().map((tab) => tab.id)).toEqual([...first, shell]);
    expect(useTabsStore.getState().activeId).toBe(first[0]);

    // One of its tabs is in front already: that one stays there.
    useTabsStore.getState().activate(first[2]!);
    openRexSession(BUILD, work());
    expect(useTabsStore.getState().activeId).toBe(first[2]);
  });

  it('are the session’s on that host only', () => {
    openRexSession(BUILD, work());
    openRexSession(BUILD, single());
    openRexSession(OTHER, work());
    openRexSession(LOCAL, work());
    openRexSession(SAVED, work());
    useTabsStore.getState().open(BUILD.profile!, 'build-01');

    expect(titles(rexTabs(tabs(), BUILD))).toEqual([
      'work · notes.md · build-01',
      'work · bash · build-01',
      'work · logs · build-01',
      'work · shell · build-01',
      'deploys · build-01',
    ]);
    expect(titles(rexTabs(tabs(), BUILD, single()))).toEqual(['deploys · build-01']);
    expect(rexTabs(tabs(), LOCAL)).toHaveLength(4);
    expect(rexTabs(tabs(), SAVED)).toHaveLength(4);

    // From one of its tabs: the others of the same session on the same host.
    const logs = tabs().find((tab) => tab.title === 'work · logs · build-01')!;
    expect(titles(rexSessionTabs(tabs(), logs))).toEqual([
      'work · notes.md · build-01',
      'work · bash · build-01',
      'work · logs · build-01',
      'work · shell · build-01',
    ]);
    const local = rexTabs(tabs(), LOCAL)[0]!;
    expect(rexSessionTabs(tabs(), local)).toHaveLength(4);
    expect(rexSessionTabs(tabs(), rexTabs(tabs(), SAVED)[0]!).every((tab) => tab.title.endsWith('saved'))).toBe(true);
    // A tab that shows no Rex session has none.
    expect(rexSessionTabs(tabs(), tabs().at(-1)!)).toEqual([]);
    expect(rexSessionTabs(tabs(), { profile: rexProfile(BUILD, {}) })).toEqual([]);
    expect(rexSessionTabs(tabs(), { profile: null })).toEqual([]);
  });

  it('close together and leave the session running', async () => {
    openRexSession(BUILD, work());
    openRexSession(BUILD, single());
    openRexSession(OTHER, work());

    expect(await closeRexTabs(BUILD, work())).toBe(4);
    expect(titles(tabs())).toEqual([
      'deploys · build-01',
      'work · notes.md · build-02',
      'work · bash · build-02',
      'work · logs · build-02',
      'work · shell · build-02',
    ]);
    // Nothing was asked of the server: the tabs only detach.
    expect(apiFetchMock).not.toHaveBeenCalled();
    expect(await closeRexTabs(BUILD, work())).toBe(0);

    expect(await closeRexTabs(OTHER)).toBe(4);
    expect(titles(tabs())).toEqual(['deploys · build-01']);
  });

  it('close from one of them', async () => {
    openRexSession(BUILD, work());
    openRexSession(BUILD, single());
    const shell = useTabsStore.getState().open({ kind: 'local' }, 'shell');

    await closeRexSessionTabs(tabs()[1]!.id);
    expect(titles(tabs())).toEqual(['deploys · build-01', 'shell']);
    // A tab without a session closes nothing, and neither does one that is gone.
    await closeRexSessionTabs(shell);
    await closeRexSessionTabs('no-such-tab');
    expect(tabs()).toHaveLength(2);
  });
});

describe('sessions the launcher knows from an earlier run', () => {
  it('offers the sessions of hosts not read in this run, and reads the host before opening one', async () => {
    const rex = useRexHostsStore.getState();
    rex.remember(BUILD, { rex: { kind: 'rex', running: true, sessions: [work(), single()] } });
    rex.remember(LOCAL, { rex: { kind: 'rex', running: true, sessions: [single()] } });
    const hidden: EnvironmentHost = { ...BUILD, key: 'config:hidden', label: 'hidden' };
    rex.remember(hidden, { rex: { kind: 'rex', running: true, sessions: [single()] } });
    rex.setHidden(hidden.key, true);
    const records = () => Object.values(useRexHostsStore.getState().hosts);

    // This computer was read in this run: its terminals are offered as they are now, elsewhere.
    const read = {
      ...LOCAL,
      status: 'ready',
      automatic: true,
      problems: [],
      environments: [{ kind: 'rex', running: true, sessions: [single()] }],
    } as HostEnvironmentsEntry;
    const items = rememberedRexLaunchItems(records(), [read]);
    expect(items.map(({ id, kind, label, detail }) => [id, kind, label, detail])).toEqual([
      ['environment:config:build-01:rex:session:work', 'rex', 'work', 'build-01 › Rex session · 4 terminals'],
      ['environment:config:build-01:rex:session:one', 'rex', 'deploys', 'build-01 › Rex session · bash'],
    ]);
    expect(items[0]!.keywords).toEqual(expect.arrayContaining(['rex', 'work', 'build-01', 'vim', 'notes.md']));
    // A host read without Rex in its reading is still offered from memory.
    expect(rememberedRexLaunchItems(records(), [{ ...read, environments: [] }])).toHaveLength(3);

    // Nothing is connected to build-01, so opening does not start a tab blindly.
    items[1]!.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tabs()).toHaveLength(0);
    expect(useToastStore.getState().toast).toMatchObject({ severity: 'error', message: 'Could not connect to build-01.' });
  });
});

describe('the terminal a tab ended up with', () => {
  it('is kept in the tab’s profile, so reconnecting returns to it', () => {
    const id = connectInRex(BUILD);
    useTabsStore.getState().setRexTerminal(id, { session: 'session:s', block: 'block:b' });
    expect(targetOf(id)).toEqual({ kind: 'rex', session: 'session:s', block: 'block:b' });
    const before = tabs();
    useTabsStore.getState().setRexTerminal(id, { session: 'session:s', block: 'block:b' });
    expect(tabs()).toBe(before);
    // A name the tab was opened with stays.
    const named = useTabsStore.getState().open(rexProfile(LOCAL, { name: 'ops' }), 'ops');
    useTabsStore.getState().setRexTerminal(named, { session: 'session:o', block: 'block:p' });
    expect(targetOf(named)).toEqual({ kind: 'rex', name: 'ops', session: 'session:o', block: 'block:p' });
  });

  it('learns the session’s name from the server, for the day it has to ask for it by name', () => {
    const id = connectInRex(BUILD);
    useTabsStore.getState().setRexTerminal(id, { session: 'session:s', block: 'block:b', name: 'main' });
    expect(targetOf(id)).toEqual({ kind: 'rex', session: 'session:s', block: 'block:b', name: 'main' });
    useTabsStore.getState().setRexTerminal(id, { session: 'session:s', block: 'block:b', name: 'renamed' });
    expect(targetOf(id)).toMatchObject({ name: 'renamed' });
    const before = tabs();
    useTabsStore.getState().setRexTerminal(id, { session: 'session:s', block: 'block:b' });
    expect(tabs()).toBe(before);
  });

  it('leaves other tabs alone', () => {
    const shell = useTabsStore.getState().open({ kind: 'local' }, 'zsh');
    const container = useTabsStore
      .getState()
      .open({ kind: 'local', environment: { kind: 'container', runtime: 'docker', container: 'web' } }, 'web');
    const before = tabs();
    useTabsStore.getState().setRexTerminal(shell, { session: 'session:s', block: 'block:b' });
    useTabsStore.getState().setRexTerminal(container, { session: 'session:s', block: 'block:b' });
    useTabsStore.getState().setRexTerminal('no-such-tab', { session: 'session:s', block: 'block:b' });
    expect(tabs()).toBe(before);
  });
});

describe('tabs of what was ended from here', () => {
  it('close with the session, and leave the other sessions’ tabs open', async () => {
    openRexSession(BUILD, work());
    openRexSession(BUILD, single());
    await closeEndedRexTabs(BUILD, work());
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · build-01']);
  });

  it('close with the terminals named, and no others of the session', async () => {
    openRexSession(BUILD, work());
    await closeEndedRexTabs(BUILD, work(), ['block:b', 'block:d']);
    expect(tabs().map((tab) => tab.title)).toEqual(['work · notes.md · build-01', 'work · logs · build-01']);
    // The same session on another host is another session.
    openRexSession(LOCAL, single());
    await closeEndedRexTabs(BUILD, single());
    expect(tabs()).toHaveLength(3);
  });
});

describe('tabs that follow what is read', () => {
  const rexOf = (sessions: RexSession[]): RexEnvironment => ({ kind: 'rex', running: true, sessions });
  const read = (sessions: RexSession[]) => useRexHostsStore.getState().remember(BUILD, { rex: rexOf(sessions) });

  it('take the new name of a session renamed on the server', () => {
    read([single()]);
    openRexSession(BUILD, single());
    read([{ ...single(), label: 'rollouts' }]);
    expect(tabs().map((tab) => tab.title)).toEqual(['rollouts · build-01']);
    expect(targetOf(tabs()[0]!.id)).toMatchObject({ session: 'session:one', name: 'rollouts' });
  });

  it('say which program runs in their terminal now', () => {
    read([work()]);
    openRexWindow(BUILD, work(), work().windows[0]!);
    expect(tabs().map((tab) => tab.title)).toEqual([
      'work · notes.md · build-01',
      'work · bash · build-01',
      'work · logs · build-01',
    ]);
    const later = work();
    later.windows[0]!.terminals[1] = terminal('b', { process: 'make' });
    read([later]);
    expect(tabs().map((tab) => tab.title)).toEqual([
      'work · notes.md · build-01',
      'work · make · build-01',
      'work · logs · build-01',
    ]);
  });

  it('take up the title a program sets in a session’s only terminal, and drop it when the program is gone', () => {
    read([single()]);
    openRexSession(BUILD, single());
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · build-01']);
    const busy = single();
    busy.windows[0]!.terminals[0] = terminal('x', { process: 'tool', title: 'Fix the login redirect', titled: true });
    read([busy]);
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · Fix the login redirect · build-01']);
    const next = single();
    next.windows[0]!.terminals[0] = terminal('x', { process: 'tool', title: 'Write the tests', titled: true });
    read([next]);
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · Write the tests · build-01']);
    read([single()]);
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · build-01']);
  });

  it('follow from a title that is the session’s name alone, as tabs were titled before', () => {
    const busy = single();
    busy.windows[0]!.terminals[0] = terminal('x', { process: 'tool', title: 'Fix the login redirect', titled: true });
    read([busy]);
    openRexSession(BUILD, busy);
    useTabsStore.getState().update(tabs()[0]!.id, { title: 'deploys · build-01' });
    const next = single();
    next.windows[0]!.terminals[0] = terminal('x', { process: 'tool', title: 'Write the tests', titled: true });
    read([next]);
    expect(tabs().map((tab) => tab.title)).toEqual(['deploys · Write the tests · build-01']);
  });

  it('keep a title the person gave them, and still learn the new name', () => {
    read([single()]);
    openRexSession(BUILD, single());
    rename(tabs()[0]!.id, 'my deploys');
    read([{ ...single(), label: 'rollouts' }]);
    expect(tabs()[0]!.title).toBe('my deploys');
    expect(targetOf(tabs()[0]!.id)).toMatchObject({ name: 'rollouts' });
    rename(tabs()[0]!.id, '');
    expect(tabs()[0]!.title).toBe('rollouts · build-01');
  });

  it('keep a title the person gave them, also one that Muxus would have given', () => {
    read([single()]);
    openRexSession(BUILD, single());
    rename(tabs()[0]!.id, 'prod');
    rename(tabs()[0]!.id, 'deploys · build-01');
    read([{ ...single(), label: 'rollouts' }]);
    expect(tabs()[0]!.title).toBe('deploys · build-01');
  });

  it('leave the tabs of other hosts and of sessions that are gone alone', () => {
    read([single()]);
    openRexSession(BUILD, single());
    openRexSession(LOCAL, single());
    const before = tabs();
    read([]);
    read([{ ...single(), id: 'session:other', label: 'rollouts' }]);
    expect(tabs()).toBe(before);
  });
});

describe('what a session’s server says while a tab shows it', () => {
  const rexOf = (sessions: RexSession[]): RexEnvironment => ({ kind: 'rex', running: true, sessions });
  const settled = () => vi.advanceTimersByTimeAsync(0);

  // News is read for at most once in a while: each test starts with that wait over.
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    apiFetchMock.mockResolvedValue({});
    await vi.runAllTimersAsync();
    vi.useRealTimers();
  });

  it('renames the tab at once when a program renames its session, and reads the host again', async () => {
    useRexHostsStore.getState().remember(LOCAL, { rex: rexOf([single()]) });
    openRexSession(LOCAL, single());
    const id = tabs()[0]!.id;
    expect(tabs()[0]!.title).toBe('deploys');
    apiFetchMock.mockResolvedValue({ rex: { environment: rexOf([{ ...single(), label: 'fix-login-redirect' }]) }, tmux: {} });
    rexTabNews(id, 'fix-login-redirect');
    // The tab asks for the session by its new name before anything was read.
    expect(targetOf(id)).toMatchObject({ session: 'session:one', name: 'fix-login-redirect' });
    await settled();
    expect(apiFetchMock).toHaveBeenCalledWith('/api/environments/local/sessions');
    expect(tabs()[0]!.title).toBe('fix-login-redirect');
    expect(useRexHostsStore.getState().hosts.local!.sessions[0]!.label).toBe('fix-login-redirect');
  });

  it('keeps a title the person typed, and still knows the new name', async () => {
    useRexHostsStore.getState().remember(LOCAL, { rex: rexOf([single()]) });
    openRexSession(LOCAL, single());
    const id = tabs()[0]!.id;
    rename(id, 'my deploys');
    apiFetchMock.mockResolvedValue({ rex: { environment: rexOf([{ ...single(), label: 'rollouts' }]) }, tmux: {} });
    rexTabNews(id, 'rollouts');
    await settled();
    expect(tabs()[0]!.title).toBe('my deploys');
    expect(targetOf(id)).toMatchObject({ name: 'rollouts' });
  });

  it('reads the host once for news that comes in a burst, and once more for what came meanwhile', async () => {
    useRexHostsStore.getState().remember(LOCAL, { rex: rexOf([work()]) });
    openRexTerminal(LOCAL, work(), work().windows[0]!.terminals[0]!);
    const id = tabs()[0]!.id;
    apiFetchMock.mockResolvedValue({ rex: { environment: rexOf([work()]) }, tmux: {} });
    rexTabNews(id);
    rexTabNews(id);
    rexTabNews(id);
    await vi.advanceTimersByTimeAsync(10);
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('renames a tab of a host whose sessions are not listed from the name alone', () => {
    const id = useTabsStore
      .getState()
      .open(rexProfile(BUILD, { session: 'session:one', block: 'block:x', name: 'deploys' }), 'deploys · build-01');
    rexTabNews(id, 'rollouts');
    expect(tabs()[0]!.title).toBe('rollouts · build-01');
    expect(targetOf(id)).toMatchObject({ name: 'rollouts' });
    expect(apiFetchMock).not.toHaveBeenCalled();
    // A title of the person's own stays.
    rename(id, 'prod');
    rexTabNews(id, 'releases');
    expect(tabs()[0]!.title).toBe('prod');
    // Taken away again, the tab is called what the session is called by now.
    rename(id, '');
    expect(tabs()[0]!.title).toBe('releases · build-01');
  });

  it('leaves tabs that show no Rex terminal alone', () => {
    const id = useTabsStore.getState().open({ kind: 'ssh', target: 'build-01' }, 'build-01');
    const before = tabs();
    rexTabNews(id, 'rollouts');
    rexTabNews('no-such-tab', 'rollouts');
    expect(tabs()).toBe(before);
  });
});

describe('one more terminal from a tab', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const attached = (host: EnvironmentHost, connId?: string) => {
    const id = useTabsStore
      .getState()
      .open(rexProfile(host, { session: 'session:s', block: 'block:a', name: 'work' }), 'work');
    if (connId) useTabsStore.getState().update(id, { connId });
    return tabs().find((tab) => tab.id === id)!;
  };

  it('knows a tab that shows a terminal the server has named', () => {
    expect(showsRexTerminal(attached(LOCAL))).toBe(true);
    expect(showsRexTerminal({ profile: rexProfile(LOCAL, { name: 'work' }) })).toBe(false);
    expect(showsRexTerminal({ profile: { kind: 'local' } })).toBe(false);
    expect(showsRexTerminal({ profile: null })).toBe(false);
  });

  it('splits the terminal on the server the way the pane is split', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: 'session:s', block: 'block:b' } });
    const tab = attached(BUILD, 'conn-7');
    const profile = await rexSiblingProfile(tab, 'left');
    expect(apiFetchMock.mock.calls[0]![0]).toBe('/api/environments/ssh/conn-7/actions');
    expect(JSON.parse((apiFetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      kind: 'rex',
      action: 'split',
      session: 'session:s',
      block: 'block:a',
      direction: 'left',
    });
    expect(profile).toEqual({
      ...BUILD.profile,
      environment: { kind: 'rex', session: 'session:s', block: 'block:b', name: 'work' },
    });
  });

  it('asks for a window of its own without a direction', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: 'session:s', block: 'block:c' } });
    await rexSiblingProfile(attached(LOCAL));
    expect(apiFetchMock.mock.calls[0]![0]).toBe('/api/environments/local/actions');
    expect(JSON.parse((apiFetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      kind: 'rex',
      action: 'new-window',
      session: 'session:s',
    });
  });

  it('shows why there is none', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: false, output: 'too many terminals' });
    expect(await rexSiblingProfile(attached(LOCAL), 'down')).toBeUndefined();
    expect(useToastStore.getState().toast?.message).toBe('too many terminals');
    // An SSH tab that is not connected has nothing to ask through.
    expect(await rexSiblingProfile(attached(BUILD), 'down')).toBeUndefined();
    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    expect(await rexSiblingProfile({ profile: { kind: 'local' } })).toBeUndefined();
  });

  it('is what splitting a Rex tab opens in the new pane', async () => {
    usePrefsStore.setState({ splitInheritsSession: true });
    attached(LOCAL);
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: 'session:s', block: 'block:b' } });
    expect(splitActivePane('right')).toBe(true);
    await flush();
    expect(shape(useTabsStore.getState().root)).toEqual({ horizontal: 0.5, panes: [['work'], ['work']] });
    expect(tabs().map((tab) => targetOf(tab.id))).toEqual([
      { kind: 'rex', session: 'session:s', block: 'block:a', name: 'work' },
      { kind: 'rex', session: 'session:s', block: 'block:b', name: 'work' },
    ]);
  });

  it('leaves the new pane empty when the server refuses, and when the pane is gone by then', async () => {
    usePrefsStore.setState({ splitInheritsSession: true });
    attached(LOCAL);
    apiFetchMock.mockResolvedValueOnce({ ok: false, output: 'no' });
    splitActivePane('down');
    await flush();
    expect(tabs()).toHaveLength(1);

    let answer!: (value: unknown) => void;
    apiFetchMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    useTabsStore.getState().activate(tabs()[0]!.id);
    splitActivePane('right');
    const pane = useTabsStore.getState().activePaneId;
    useTabsStore.getState().closePane(pane);
    answer({ ok: true, output: '', made: { session: 'session:s', block: 'block:z' } });
    await flush();
    expect(tabs()).toHaveLength(1);
  });

  it('is what duplicating a Rex tab opens', async () => {
    const tab = attached(LOCAL);
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: 'session:s', block: 'block:d' } });
    expect(duplicateTab(tab.id)).toBe(true);
    await flush();
    expect(tabs().map((candidate) => targetOf(candidate.id))).toEqual([
      { kind: 'rex', session: 'session:s', block: 'block:a', name: 'work' },
      { kind: 'rex', session: 'session:s', block: 'block:d', name: 'work' },
    ]);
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
