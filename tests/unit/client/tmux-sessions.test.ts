import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostEnvironment, RexSession, RexTerminal, SshProfile } from '@muxus/shared';
import { apiFetch } from '../../../client/src/api/http.js';
import { listableEnvironments } from '../../../client/src/environments.js';
import { canRenameRexTerminal } from '../../../client/src/rex-actions.js';
import {
  keptServersLabel,
  newTerminalsServer,
  openRexSession,
  openRexTerminal,
  rexProfile,
  rexSiblingProfile,
  serverName,
  sessionServersOf,
  splitRexTerminal,
  startableServersOf,
  tabServer,
} from '../../../client/src/rex-sessions.js';
import type { EnvironmentHost } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { recordListed, useRexHostsStore, type RexHostRecord } from '../../../client/src/state/rex-hosts.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';
import type { PaneNode } from '../../../client/src/state/workspace-layout.js';
import { pinnedSizeNoted } from '../../../client/src/terminal/pinned-size.js';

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
};

/** Ids the way Muxus gives them to what a tmux server keeps: the server's start, then tmux's own. */
const id = (own: string) => `1796800000${own}`;
const pane = (own: string, process = 'bash'): RexTerminal => ({ id: id(own), label: process, process });

/** A tmux session with one shell in the window in front, and a second window split in two. */
function deploy(): RexSession {
  return {
    id: id('$0'),
    label: 'deploy',
    server: 'tmux',
    activeWindow: id('@0'),
    windows: [
      { id: id('@0'), label: 'bash', terminals: [pane('%0')], layout: { terminal: id('%0') } },
      {
        id: id('@1'),
        label: 'logs',
        terminals: [pane('%1', 'tail'), pane('%2', 'less')],
        layout: { direction: 'horizontal', ratio: 0.6, first: { terminal: id('%1') }, second: { terminal: id('%2') } },
      },
    ],
  };
}

const record = (extra: Partial<RexHostRecord> = {}): RexHostRecord => ({
  key: BUILD.key,
  label: BUILD.label,
  profile: BUILD.profile,
  running: false,
  sessions: [],
  seenAt: 1,
  ...extra,
});

const tabs = () => useTabsStore.getState().tabs;
const targetOf = (tabId: string) => {
  const profile = tabs().find((tab) => tab.id === tabId)?.profile;
  return profile && (profile.kind === 'ssh' || profile.kind === 'local') ? profile.environment : undefined;
};
const asked = (call = 0) => JSON.parse((apiFetchMock.mock.calls[call]![1] as RequestInit).body as string) as unknown;

/** The canvas as nested arrays of the panes' tmux ids, with each split's direction and share. */
function shape(node: PaneNode): unknown {
  if (node.type === 'pane') {
    return tabs()
      .filter((tab) => tab.paneId === node.id)
      .map((tab) => (targetOf(tab.id) as { block?: string } | undefined)?.block?.replace('1796800000', ''));
  }
  return { [node.direction]: Math.round(node.ratio * 100) / 100, panes: node.children.map(shape) };
}

const reset = () =>
  useTabsStore.setState({
    tabs: [],
    unreadOutputIds: new Set(),
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
  });

beforeEach(() => {
  apiFetchMock.mockReset();
  reset();
  useRexHostsStore.setState({ hosts: {}, order: [], collapsed: [], links: {} });
  useToastStore.setState({ toast: null });
});

describe('a tmux session opened from the list', () => {
  it('is laid out the way its split window is, though the window in front is one pane', () => {
    openRexSession(BUILD, deploy());
    // The shell of the window in front is a tab behind the split.
    expect(shape(useTabsStore.getState().root)).toEqual({ horizontal: 0.6, panes: [['%0', '%1'], ['%2']] });
    expect(targetOf(useTabsStore.getState().activeId!)).toMatchObject({ kind: 'tmux', session: id('$0'), block: id('%1') });
  });

  it('is laid out the way the window in front is when that one is split', () => {
    const session = deploy();
    session.windows.push({
      id: id('@2'),
      label: 'top',
      terminals: [pane('%3', 'top'), pane('%4')],
      layout: { direction: 'vertical', ratio: 0.5, first: { terminal: id('%3') }, second: { terminal: id('%4') } },
    });
    openRexSession(BUILD, { ...session, activeWindow: id('@2') });
    expect(shape(useTabsStore.getState().root)).toEqual({ vertical: 0.5, panes: [['%0', '%1', '%2', '%3'], ['%4']] });
    expect(targetOf(useTabsStore.getState().activeId!)).toMatchObject({ block: id('%3') });
  });

  it('opens as tabs when none of its windows is split', () => {
    const session = deploy();
    session.windows[1] = { id: id('@1'), label: 'logs', terminals: [pane('%1', 'tail')], layout: { terminal: id('%1') } };
    openRexSession(BUILD, session);
    expect(shape(useTabsStore.getState().root)).toEqual(['%0', '%1']);
    expect(targetOf(useTabsStore.getState().activeId!)).toMatchObject({ block: id('%0') });
  });

  it('leaves a Rex session to the window Rex has in front', () => {
    const { server: _server, ...rex } = deploy();
    openRexSession(BUILD, rex);
    expect(shape(useTabsStore.getState().root)).toEqual(['%0', '%1', '%2']);
    expect(targetOf(useTabsStore.getState().activeId!)).toMatchObject({ kind: 'rex', block: id('%0') });
  });
});

describe('a tmux pane split from its tab', () => {
  const attached = () => {
    const tabId = useTabsStore
      .getState()
      .open(rexProfile(BUILD, { session: id('$0'), block: id('%0'), name: 'deploy' }, 'tmux'), 'deploy');
    useTabsStore.getState().update(tabId, { connId: 'conn-7' });
    return tabs().find((tab) => tab.id === tabId)!;
  };

  it('is split in tmux the way the pane is split here, so tmux keeps the arrangement', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: id('$0'), block: id('%5') } });
    const tab = attached();
    expect(tabServer(tab)).toBe('tmux');
    const profile = await rexSiblingProfile(tab, 'down');
    expect(apiFetchMock.mock.calls[0]![0]).toBe('/api/environments/ssh/conn-7/actions');
    expect(asked()).toEqual({ kind: 'tmux', action: 'split', session: id('$0'), block: id('%0'), direction: 'down' });
    expect(profile).toMatchObject({ environment: { kind: 'tmux', session: id('$0'), block: id('%5'), name: 'deploy' } });
  });

  it('gets a window of its own when the tab is duplicated', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: id('$0'), block: id('%6') } });
    await rexSiblingProfile(attached());
    expect(asked()).toEqual({ kind: 'tmux', action: 'new-window', session: id('$0') });
  });

  it('says what tmux said when the pane is too small to split', async () => {
    apiFetchMock.mockResolvedValueOnce({ ok: false, output: 'no space for new pane' });
    expect(await rexSiblingProfile(attached(), 'right')).toBeUndefined();
    expect(useToastStore.getState().toast?.message).toBe('no space for new pane');
  });

  it('is put beside the tab it was split from when the list asks for it', async () => {
    const session = deploy();
    const source = session.windows[0]!.terminals[0]!;
    openRexTerminal(LOCAL, session, source);
    apiFetchMock.mockResolvedValueOnce({ ok: true, output: '', made: { session: session.id, block: id('%7') } });
    apiFetchMock.mockResolvedValue({ rex: {}, tmux: {} });
    await splitRexTerminal(LOCAL, session, source, 'right');
    expect(apiFetchMock.mock.calls[0]![0]).toBe('/api/environments/local/actions');
    expect(asked()).toEqual({ kind: 'tmux', action: 'split', session: session.id, block: id('%0'), direction: 'right' });
    expect(shape(useTabsStore.getState().root)).toEqual({ horizontal: 0.5, panes: [['%0'], ['%7']] });
    expect(targetOf(tabs()[1]!.id)).toMatchObject({ kind: 'tmux', block: id('%7') });
  });
});

describe('what a host keeps sessions in', () => {
  const kept = deploy();

  it('is named after what was found, and tmux only where it keeps something or is all there is', () => {
    expect(serverName('tmux')).toBe('tmux');
    expect(serverName('rex')).toBe('Rex');
    expect(keptServersLabel(undefined)).toBe('Rex');
    // A record from before tmux was read.
    expect(keptServersLabel(record())).toBe('Rex');
    expect(keptServersLabel(record({ servers: ['tmux'], sessions: [kept] }))).toBe('tmux');
    expect(keptServersLabel(record({ servers: ['tmux'] }))).toBe('tmux');
    expect(keptServersLabel(record({ servers: ['rex', 'tmux'] }))).toBe('Rex');
    expect(keptServersLabel(record({ servers: ['rex', 'tmux'], sessions: [kept] }))).toBe('Rex and tmux');
  });

  it('lists a host for its Rex, and for its tmux only when that keeps a session', () => {
    expect(recordListed(record({ servers: ['rex'] }))).toBe(true);
    expect(recordListed(record({ servers: ['tmux'] }))).toBe(false);
    expect(recordListed(record({ servers: ['tmux'], sessions: [kept] }))).toBe(true);
    expect(recordListed(record({ servers: ['tmux'], sessions: [kept], hidden: true }))).toBe(false);
    const tmux = { kind: 'tmux', sessions: [] } as HostEnvironment;
    const docker = { kind: 'docker' } as unknown as HostEnvironment;
    expect(listableEnvironments([docker, tmux])).toEqual([docker]);
    expect(listableEnvironments([{ ...tmux, sessions: [kept] } as HostEnvironment])).toHaveLength(1);
  });

  it('offers a new terminal in each server tabs can attach to', () => {
    expect(sessionServersOf(undefined)).toEqual([]);
    expect(sessionServersOf(record())).toEqual(['rex']);
    expect(sessionServersOf(record({ servers: ['rex', 'tmux'] }))).toEqual(['rex', 'tmux']);
    expect(sessionServersOf(record({ servers: ['tmux'] }))).toEqual(['tmux']);
    // A tmux older than control mode needs, and a host reached with the system's ssh: listed, not attached to.
    expect(sessionServersOf(record({ servers: ['tmux'], tmux: { version: '2.9', unsupported: 'too old' } }))).toEqual([]);
    expect(sessionServersOf(record({ servers: ['rex', 'tmux'], systemOpenSsh: true }))).toEqual(['rex']);
    expect(sessionServersOf(record({ servers: ['rex', 'tmux'], hidden: true }))).toEqual([]);
  });

  it('starts tmux with its first session, and Rex only where its server runs or can be started', () => {
    const both = record({ servers: ['rex', 'tmux'] });
    expect(startableServersOf(both, { state: 'live' })).toEqual(['tmux']);
    expect(startableServersOf({ ...both, running: true }, { state: 'live' })).toEqual(['rex', 'tmux']);
    expect(startableServersOf(both, { state: 'offline' })).toEqual(['rex', 'tmux']);
  });

  it('puts new terminals in tmux where they are set to be and tmux was found', () => {
    useRexHostsStore.setState({
      hosts: {
        [BUILD.key]: record({ servers: ['rex', 'tmux'] }),
        'config:plain': record({ key: 'config:plain', servers: ['rex'] }),
      },
    });
    usePrefsStore.setState({ newTerminals: 'tmux' });
    expect(newTerminalsServer(BUILD.key)).toBe('tmux');
    expect(newTerminalsServer('config:plain')).toBeUndefined();
    expect(newTerminalsServer('config:unknown')).toBeUndefined();
    usePrefsStore.setState({ newTerminals: 'rex' });
    expect(newTerminalsServer(BUILD.key)).toBe('rex');
    expect(newTerminalsServer('config:plain')).toBe('rex');
    usePrefsStore.setState({ newTerminals: 'normal' });
    expect(newTerminalsServer(BUILD.key)).toBeUndefined();
  });

  it('names a tmux pane through its window, which a pane that shares one cannot be', () => {
    const [alone, shared] = kept.windows;
    expect(canRenameRexTerminal(kept, alone!.terminals[0]!)).toBe(true);
    expect(canRenameRexTerminal(kept, shared!.terminals[0]!)).toBe(false);
    const { server: _server, ...rex } = kept;
    expect(canRenameRexTerminal(rex, shared!.terminals[0]!)).toBe(true);
  });
});

describe('a terminal drawn at the size its server gives it', () => {
  const fits = { cols: 120, rows: 40 };

  it('says so when it is larger than its pane, in either direction', () => {
    expect(pinnedSizeNoted({ cols: 121, rows: 40 }, fits)).toBe(true);
    expect(pinnedSizeNoted({ cols: 80, rows: 41 }, fits)).toBe(true);
    // Before the pane was measured, nothing says the size is close.
    expect(pinnedSizeNoted({ cols: 80, rows: 24 }, undefined)).toBe(true);
  });

  it('says nothing when it is a few cells short, as a pane beside two stacked ones is', () => {
    expect(pinnedSizeNoted({ cols: 120, rows: 36 }, fits)).toBe(false);
    expect(pinnedSizeNoted({ cols: 117, rows: 40 }, fits)).toBe(false);
    expect(pinnedSizeNoted({ cols: 120, rows: 34 }, fits)).toBe(false);
    // In a small pane four cells are the most that goes without saying.
    expect(pinnedSizeNoted({ cols: 20, rows: 6 }, { cols: 20, rows: 10 })).toBe(false);
    expect(pinnedSizeNoted({ cols: 20, rows: 5 }, { cols: 20, rows: 10 })).toBe(true);
  });

  it('says so when it leaves much of its pane empty', () => {
    expect(pinnedSizeNoted({ cols: 120, rows: 33 }, fits)).toBe(true);
    expect(pinnedSizeNoted({ cols: 80, rows: 40 }, fits)).toBe(true);
  });
});
