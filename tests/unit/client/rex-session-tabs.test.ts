import {
  apiFetchMock,
  LOCAL,
  BUILD,
  terminal,
  rename,
  work,
  single,
  tabs,
  targetOf,
  shape,
} from './rex-session-fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexEnvironment, RexSession, SshProfile } from '@muxus/shared';
import { rememberedRexLaunchItems } from '../../../client/src/environment-launcher.js';
import {
  closeEndedRexTabs,
  closeRexSessionTabs,
  closeRexTabs,
  connectInRex,
  openRexSession,
  openRexTerminal,
  openRexWindow,
  rexSiblingProfile,
  showsRexTerminal,
  rexProfile,
  rexSessionTabs,
  rexTabNews,
  rexTabs,
} from '../../../client/src/rex-sessions.js';
import { type EnvironmentHost, type HostEnvironmentsEntry } from '../../../client/src/state/environments.js';
import { duplicateTab, splitActivePane } from '../../../client/src/session-actions.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';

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

  it('asks for the window to start where the terminal is when the row of tabs is split', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: 'session:s', block: 'block:c' } });
    await rexSiblingProfile(attached(LOCAL), undefined, true);
    expect(JSON.parse((apiFetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      kind: 'rex',
      action: 'new-window',
      session: 'session:s',
      folderOf: 'block:a',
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
