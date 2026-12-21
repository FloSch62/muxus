import {
  isKeptTarget,
  sessionServer,
  wslLaunch,
  type EnvironmentActionResponse,
  type KeptAction,
  type KeptTarget,
  type RexEnvironment,
  type RexLayout,
  type RexProgramStatus,
  type RexSession,
  type RexTerminal,
  type RexWindow,
  type SessionProfile,
  type SessionServer,
} from '@muxus/shared';
import type { DialHandlers } from './api/dial.js';
import { fetchKeptSessions, runEnvironmentAction, type EnvironmentSource } from './api/environments.js';
import { ApiError } from './api/http.js';
import { confirmDiscardRemoteEditors } from './editor/remote-editor-registry.js';
import { windowDialHandlers } from './dial-prompts.js';
import {
  connectionKept,
  dropConnection,
  environmentSource,
  hostConnected,
  keepConnection,
  keptConnectionKeys,
  keepsRexCurrent,
  liveConnectionFor,
  releaseKeptConnection,
} from './environments.js';
import { useEnvironmentsStore, type EnvironmentHost } from './state/environments.js';
import { refreshWslDistributions, tabWslDistribution, wslProfile, wslRunning } from './wsl-hosts.js';
import { usePrefsStore } from './state/prefs.js';
import {
  recordHasServer,
  recordKeepsSessions,
  rexRecordHost,
  useRexHostsStore,
  type KeptFound,
  type RexHostRecord,
  type RexLink,
} from './state/rex-hosts.js';
import { groupKey, keptSession, targetKey } from './state/tab-groups.js';
import { useTabsStore, type PaneNode, type TerminalTab } from './state/tabs.js';
import { showToast } from './state/toast.js';
import { automaticTitle, automaticTitlePatch } from './tab-titles.js';
import { parentSplit } from './state/workspace-layout.js';

/*
 * Sessions a server on a host keeps running, whether or not a tab shows them.
 * Two servers do that: Rex, and tmux. Both are described the same way, as
 * sessions of windows of terminals, each session saying which server keeps
 * it, so one set of rules lists, opens and follows them. Rex was the first,
 * which is why the names here say `rex` where they mean either.
 */

/** A server's name as it is written for the person. */
export function serverName(server: SessionServer): string {
  return server === 'tmux' ? 'tmux' : 'Rex';
}

/**
 * What keeps a host's sessions, in words: `Rex`, `tmux`, or both. tmux is
 * installed nearly everywhere, so it is only named where it keeps something
 * or is all there is.
 */
export function keptServersLabel(record: Pick<RexHostRecord, 'servers' | 'sessions'> | undefined): string {
  const rex = !record || recordHasServer(record, 'rex');
  const tmux =
    !!record &&
    recordHasServer(record, 'tmux') &&
    (!rex || record.sessions.some((session) => sessionServer(session) === 'tmux'));
  return rex && tmux ? 'Rex and tmux' : tmux ? 'tmux' : 'Rex';
}

/** Every terminal of a session, window by window. */
export function rexTerminals(session: RexSession): RexTerminal[] {
  return session.windows.flatMap((window) => window.terminals);
}

/**
 * A title that only says where a shell is: `user@host: ~/dir`, as a shell's
 * prompt writes it unless told otherwise, or the directory alone. A terminal
 * is listed beneath its host with its directory beside it, so such a title
 * would say both again, and at length.
 */
const WHERE_TITLE = /^(?:[^\s@:]+@[^\s@:]+(?::\s*[~/].*)?|[~/]\S*)$/;

/**
 * The title of a terminal where it says what runs in it. The title a program
 * set does, whatever it looks like: `user@host` from a program is a shell
 * somewhere else. One a shell wrote at its prompt, or one nobody can say who
 * set, does unless it only says where the shell is.
 */
export function rexOwnTitle(terminal: Pick<RexTerminal, 'title' | 'titled'>): string | undefined {
  const title = terminal.title?.trim();
  if (!title) return undefined;
  return terminal.titled || !WHERE_TITLE.test(title) ? title : undefined;
}

/** The window of a session that holds a terminal. */
export function rexWindowOf(session: RexSession, terminal: Pick<RexTerminal, 'id'>): RexWindow | undefined {
  return session.windows.find((window) => window.terminals.some((candidate) => candidate.id === terminal.id));
}

/**
 * The name somebody gave a terminal, a person or a program in it: its own
 * (`rex block rename`, `rex split --label`), or the one of its window when it
 * has the window to itself (`rex window rename`, `rex window new Tests`).
 */
export function rexGivenName(terminal: RexTerminal, window?: RexWindow): string | undefined {
  if (terminal.named) return terminal.label;
  return window?.named && window.terminals.length === 1 ? window.label : undefined;
}

/**
 * What a terminal is called beyond its program: the name it was given, else
 * the title its program set.
 */
export function rexCalled(terminal: RexTerminal, window?: RexWindow): string | undefined {
  return rexGivenName(terminal, window) ?? rexOwnTitle(terminal);
}

/**
 * What a terminal is best called: the name it was given, else the title its
 * program gave it, else the program, else Rex's own name for it. A title that
 * is only the shell's `user@host: directory` is no name, and the program is
 * taken instead.
 */
export function rexTerminalName(terminal: RexTerminal, window?: RexWindow): string {
  return rexCalled(terminal, window) || terminal.process || terminal.label;
}

const sameName = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();

/**
 * What a session's only terminal is called, where that says more than the
 * session's own name. A program that names its session after what it does
 * mostly sets its title to the same.
 */
export function rexOnlyTerminalCalled(session: RexSession, terminal: RexTerminal): string | undefined {
  const called = rexCalled(terminal, rexWindowOf(session, terminal));
  return called && !sameName(called, session.label) ? called : undefined;
}

/**
 * What tells a session with one terminal from its neighbours, beside its
 * name: what the terminal is called or else its program, and where it runs.
 */
export function rexWhereabouts(session: RexSession, terminal: RexTerminal | undefined): string {
  if (!terminal) return '';
  return [rexOnlyTerminalCalled(session, terminal) ?? terminal.process, terminal.cwd].filter(Boolean).join(' · ');
}

/**
 * What a window is called in a list: the name it was given, else its place
 * among the session's windows that hold a terminal, which are the ones a list
 * shows. Rex's own name for a window is made from its id.
 */
export function rexWindowName(session: RexSession, window: RexWindow): string {
  if (window.named) return window.label;
  const listed = session.windows.filter((candidate) => candidate.terminals.length > 0 || candidate.id === window.id);
  return `Window ${listed.findIndex((candidate) => candidate.id === window.id) + 1}`;
}

/**
 * The tab of a terminal: the session, and what the terminal is called, by
 * the name it was given or the title its program set. A terminal that is
 * called nothing is told from the others of its session by its program, and
 * one that has the session to itself needs no telling.
 */
export function rexTabTitle(session: RexSession, terminal: RexTerminal): string {
  const called = rexOnlyTerminalCalled(session, terminal);
  if (called) return `${session.label} · ${called}`;
  if (rexTerminals(session).length < 2) return session.label;
  return `${session.label} · ${terminal.process || terminal.label}`;
}

/** A program's own report in a few words, for the status column. */
export function rexStatusLabel(status: RexProgramStatus | undefined): string | undefined {
  if (!status) return undefined;
  const progress =
    status.progress !== undefined && status.state === 'working' ? ` ${Math.round(status.progress)}%` : '';
  switch (status.state) {
    case 'blocked':
      return 'waiting for you';
    case 'working':
      return `working${progress}`;
    case 'error':
      return 'failed';
    case 'done':
      return 'done';
    case 'idle':
      return undefined;
    default:
      return status.state;
  }
}

/** What a program that waits for the person waits for, where it said: for a tooltip, not for the row. */
export function rexWaitsFor(status: RexProgramStatus | undefined): string | undefined {
  if (status?.state !== 'blocked') return undefined;
  switch (status.kind) {
    case 'permission':
      return 'your permission';
    case 'question':
      return 'your answer';
    case 'auth':
      return 'you to sign in';
    default:
      return undefined;
  }
}

/** What a report says beyond the few words of the status column, for its tooltip. */
export function rexStatusHint(status: RexProgramStatus | undefined): string | undefined {
  if (!status) return undefined;
  const waits = rexWaitsFor(status);
  const parts = [waits ? `Waiting for ${waits}` : undefined, status.message ?? status.title].filter(Boolean);
  return parts.length > 0 ? parts.join(': ') : undefined;
}

/** The report that matters most among several terminals: one waiting for the user, then a failure, then work. */
export function rexMostUrgent(terminals: readonly Pick<RexTerminal, 'status'>[]): RexProgramStatus | undefined {
  const rank = ['blocked', 'error', 'working', 'done'];
  let best: RexProgramStatus | undefined;
  let bestRank = rank.length;
  for (const terminal of terminals) {
    const at = terminal.status ? rank.indexOf(terminal.status.state) : -1;
    if (at >= 0 && at < bestRank) {
      best = terminal.status;
      bestRank = at;
    }
  }
  return best;
}

/** How many terminals of a server wait for the user. */
export function rexWaiting(environment: Pick<RexEnvironment, 'sessions'>): number {
  return environment.sessions
    .flatMap(rexTerminals)
    .filter((terminal) => terminal.status?.state === 'blocked').length;
}

/** The profile of a tab attached to a terminal a server on `host` keeps. */
export function rexProfile(
  host: EnvironmentHost,
  target: Omit<KeptTarget, 'kind'>,
  server: SessionServer = 'rex',
): SessionProfile {
  const environment: KeptTarget = { kind: server, ...target };
  if (host.wsl) return wslProfile(host.wsl, environment);
  return host.profile ? { ...host.profile, environment } : { kind: 'local', environment };
}

function hostSuffix(host: EnvironmentHost): string {
  return host.profile || host.wsl ? ` · ${host.label}` : '';
}

/**
 * Where the server that keeps a tab's terminal is asked for something: on
 * this computer, in the tab's WSL distribution, or over its own connection.
 */
function tabKeptSource(tab: Pick<TerminalTab, 'profile' | 'connId' | 'wsl'>): EnvironmentSource | undefined {
  const profile = tab.profile;
  if (profile?.kind === 'local') {
    if (!wslLaunch(profile)) return { kind: 'local' };
    const distribution = tabWslDistribution(tab);
    return distribution ? { kind: 'wsl', distribution } : undefined;
  }
  return tab.connId ? { kind: 'ssh', connId: tab.connId } : undefined;
}

/** The title Muxus gives the tab of a terminal on a host. */
function rexTitleOn(host: EnvironmentHost, session: RexSession, terminal: RexTerminal): string {
  return `${rexTabTitle(session, terminal)}${hostSuffix(host)}`;
}

/** The kept terminal a tab is attached to on `host`, or undefined for any other tab. */
function rexTargetOn(tab: Pick<TerminalTab, 'profile' | 'wsl'>, host: EnvironmentHost): KeptTarget | undefined {
  const profile = tab.profile;
  if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return undefined;
  const target = profile.environment;
  if (!isKeptTarget(target)) return undefined;
  if (host.wsl) return tabWslDistribution(tab)?.toLowerCase() === host.wsl.toLowerCase() ? target : undefined;
  if (!host.profile) return profile.kind === 'local' && !wslLaunch(profile) ? target : undefined;
  if (profile.kind !== 'ssh') return undefined;
  const same = host.profile.profileId
    ? profile.profileId === host.profile.profileId
    : !profile.profileId && profile.target === host.profile.target;
  return same ? target : undefined;
}

/**
 * The tabs of this window attached to a host's Rex terminals, in tab order:
 * those of one session, or of every session on the host.
 */
export function rexTabs(
  tabs: readonly TerminalTab[],
  host: EnvironmentHost,
  session?: Pick<RexSession, 'id' | 'server'>,
): TerminalTab[] {
  return tabs.filter((tab) => {
    const target = rexTargetOn(tab, host);
    return !!target && (!session || target.session === session.id && target.kind === sessionServer(session));
  });
}

/**
 * The tabs of this window attached to the Rex session `tab` shows, itself
 * included: what opening the session with its layout put on screen.
 */
export function rexSessionTabs(tabs: readonly TerminalTab[], tab: Pick<TerminalTab, 'profile'>): TerminalTab[] {
  const profile = tab.profile;
  if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return [];
  const target = profile.environment;
  if (!isKeptTarget(target) || !target.session) return [];
  return tabs.filter((candidate) => {
    const other = candidate.profile;
    if (!other || other.kind !== profile.kind) return false;
    if (other.environment?.kind !== target.kind || other.environment.session !== target.session) return false;
    return targetKey(other) === targetKey(profile);
  });
}

/** Close every tab of the Rex session a tab shows. The session keeps running on its server. */
export async function closeRexSessionTabs(tabId: string): Promise<void> {
  const { tabs } = useTabsStore.getState();
  const tab = tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  const ids = rexSessionTabs(tabs, tab).map((candidate) => candidate.id);
  if (ids.length === 0 || !(await confirmDiscardRemoteEditors(ids))) return;
  const { close } = useTabsStore.getState();
  for (const id of ids) close(id);
}

/**
 * Close the tabs of this window whose terminals were ended on purpose just
 * now: all of a session's, or those of the terminals named. Left open they
 * would only say that their terminal is gone, and offer to start it again.
 */
export async function closeEndedRexTabs(
  host: EnvironmentHost,
  session: Pick<RexSession, 'id' | 'server'>,
  terminals?: readonly string[],
): Promise<void> {
  const ids = rexTabs(useTabsStore.getState().tabs, host, session)
    .filter((tab) => {
      if (!terminals) return true;
      const block = rexTargetOn(tab, host)?.block;
      return !!block && terminals.includes(block);
    })
    .map((tab) => tab.id);
  if (ids.length === 0 || !(await confirmDiscardRemoteEditors(ids))) return;
  const { close } = useTabsStore.getState();
  for (const id of ids) close(id);
}

/** The open tab already attached to a terminal, if there is one in this window. */
function attachedTab(host: EnvironmentHost, session: RexSession, block: string): string | undefined {
  return useTabsStore.getState().tabs.find((tab) => {
    const target = rexTargetOn(tab, host);
    return target?.session === session.id && target.kind === sessionServer(session) && target.block === block;
  })?.id;
}

/**
 * Close every tab of this window that shows a session, or any session of a
 * host. The terminals keep running on the server: a Rex tab only detaches,
 * so nothing is asked beyond unsaved files. A pane left without tabs goes too.
 */
export async function closeRexTabs(host: EnvironmentHost, session?: Pick<RexSession, 'id' | 'server'>): Promise<number> {
  const ids = rexTabs(useTabsStore.getState().tabs, host, session).map((tab) => tab.id);
  if (ids.length === 0 || !(await confirmDiscardRemoteEditors(ids))) return 0;
  const { close } = useTabsStore.getState();
  for (const id of ids) close(id);
  return ids.length;
}

function openTab(host: EnvironmentHost, session: RexSession, terminal: RexTerminal): string {
  const store = useTabsStore.getState();
  const id = store.open(
    rexProfile(host, { session: session.id, block: terminal.id, name: session.label }, sessionServer(session)),
    rexTitleOn(host, session, terminal),
  );
  if (host.color) store.update(id, { color: host.color });
  return id;
}

/** Attach to one terminal in a tab, or bring the tab that already shows it to the front. */
export function openRexTerminal(host: EnvironmentHost, session: RexSession, terminal: RexTerminal): string {
  const existing = attachedTab(host, session, terminal.id);
  if (existing) {
    useTabsStore.getState().activate(existing);
    return existing;
  }
  return openTab(host, session, terminal);
}

/** The terminals of a layout in reading order. */
export function rexLayoutTerminals(layout: RexLayout | undefined): string[] {
  if (!layout) return [];
  if ('terminal' in layout) return [layout.terminal];
  return [...rexLayoutTerminals(layout.first), ...rexLayoutTerminals(layout.second)];
}

/**
 * Open a window of a session the way Rex arranges it: each terminal in a pane
 * of its own, split and sized as on the server. The arrangement is taken once;
 * panes moved here or there afterwards stay where each side put them.
 */
export function openRexWindow(host: EnvironmentHost, session: RexSession, window: RexWindow): string[] {
  if (useTabsStore.getState().groups) {
    const ids = new Map(window.terminals.map((terminal) => [terminal.id, openRexTerminal(host, session, terminal)]));
    const store = useTabsStore.getState();
    const tree = (layout: RexLayout): PaneNode | undefined => {
      if ('terminal' in layout) {
        const id = ids.get(layout.terminal);
        const tab = store.tabs.find((item) => item.id === id);
        return tab && { type: 'pane', id: tab.paneId, activeTabId: tab.id };
      }
      const a = tree(layout.first);
      const b = tree(layout.second);
      return a && b ? { type: 'split', id: 'kept-' + a.id, children: [a, b], direction: layout.direction,
        ratio: Math.max(0.1, Math.min(0.9, layout.ratio)) } : a ?? b;
    };
    const root = window.layout && tree(window.layout);
    if (root) store.showTogether(root);
    const opened = [...ids.values()];
    if (opened[0]) store.activate(opened[0]);
    return opened;
  }
  const byId = new Map(window.terminals.map((terminal) => [terminal.id, terminal]));
  const opened: string[] = [];
  const place = (layout: RexLayout, paneId: string): void => {
    const store = useTabsStore.getState();
    if ('terminal' in layout) {
      const terminal = byId.get(layout.terminal);
      if (!terminal) return;
      store.focusPane(paneId);
      opened.push(openTab(host, session, terminal));
      return;
    }
    const added = store.split(paneId, layout.direction === 'horizontal' ? 'right' : 'down');
    if (!added) return;
    const split = parentSplit(useTabsStore.getState().root, added);
    if (split) useTabsStore.getState().resizeSplit(split.split.id, layout.ratio);
    place(layout.first, paneId);
    place(layout.second, added);
  };
  const tiled = new Set(rexLayoutTerminals(window.layout));
  if (window.layout && tiled.size > 0) place(window.layout, useTabsStore.getState().activePaneId);
  // Terminals outside the tiled layout (floating ones) open as tabs beside the rest.
  for (const terminal of window.terminals) {
    if (!tiled.has(terminal.id)) opened.push(openTab(host, session, terminal));
  }
  const first = opened[0];
  if (first) useTabsStore.getState().activate(first);
  return opened;
}

/**
 * Open a session: every terminal of it. The window it showed last opens with
 * its arrangement, and the terminals of its other windows as tabs behind it,
 * in the server's order. A tmux session whose window in front is one pane
 * opens with the arrangement of its first split window instead. A session that has all of its terminals in tabs here
 * comes to the front instead; one that has some of them gets the rest.
 */
export function openRexSession(host: EnvironmentHost, session: RexSession): void {
  const terminals = rexTerminals(session);
  const open = rexTabs(useTabsStore.getState().tabs, host, session);
  if (open.length > 0) {
    const shown = new Set(open.map((tab) => rexTargetOn(tab, host)?.block));
    const missing = terminals.filter((terminal) => !shown.has(terminal.id));
    if (missing.length === 0) {
      const { activeId, activate } = useTabsStore.getState();
      if (!open.some((tab) => tab.id === activeId)) activate(open[0]!.id);
      return;
    }
    // Some of it is on screen: the rest joins those tabs, and the first of the rest comes to the front.
    const added = missing.map((terminal) => {
      useTabsStore.getState().focusPane(open[0]!.paneId);
      return openTab(host, session, terminal);
    });
    useTabsStore.getState().activate(added[0]!);
    return;
  }
  if (terminals.length === 0) {
    // An empty session gets its first terminal on attach.
    const id = useTabsStore.getState().open(
      rexProfile(host, { session: session.id, name: session.label }, sessionServer(session)),
      `${session.label}${hostSuffix(host)}`,
    );
    if (host.color) useTabsStore.getState().update(id, { color: host.color });
    return;
  }
  const windows = session.windows.filter((candidate) => candidate.terminals.length > 0);
  const active = windows.find((candidate) => candidate.id === session.activeWindow) ?? windows[0]!;
  const divided = (candidate: RexWindow) => candidate.terminals.length > 1;
  // In the shared strip, every split window gets its own layout. Independent
  // strips still have a single canvas for the window in front.
  // tmux has one window in front as well, but only its own clients move it there: the tabs
  // here show every window at once and leave it be. So where the one in front is a single
  // pane, the first window that is split is laid out, and a split made here is there again.
  const shown =
    sessionServer(session) === 'tmux' && !divided(active) ? (windows.find(divided) ?? active) : active;
  let home: string | undefined;
  let front: string | undefined;
  for (const window of windows) {
    const tiled = (window === shown || !!useTabsStore.getState().groups) && divided(window);
    if (home) useTabsStore.getState().focusPane(home);
    const opened = tiled
      ? openRexWindow(host, session, window)
      : window.terminals.map((terminal) => {
          if (home) useTabsStore.getState().focusPane(home);
          return openTab(host, session, terminal);
        });
    home ??= useTabsStore.getState().tabs.find((tab) => tab.id === opened[0])?.paneId;
    if (window === shown) front = opened[0];
  }
  if (front) useTabsStore.getState().activate(front);
}

/**
 * Connect to a host straight into Rex or tmux: its first session, started
 * together with the server when the host has none. A shell that outlives the
 * tab and the connection, without a login shell opened beside it.
 */
export function connectInRex(host: EnvironmentHost, server: SessionServer = 'rex'): string {
  const store = useTabsStore.getState();
  const id = store.open(rexProfile(host, {}, server), `${serverName(server)}${hostSuffix(host)}`);
  if (host.color) store.update(id, { color: host.color });
  return id;
}

/**
 * The servers a new terminal on a host can be a session of: those found
 * there that tabs can attach to. A host whose sessions were taken out of the
 * sidebar counts as one without any.
 */
export function sessionServersOf(record: RexHostRecord | undefined): SessionServer[] {
  if (!record || record.hidden) return [];
  return [
    ...(recordHasServer(record, 'rex') ? (['rex'] as const) : []),
    ...(recordHasServer(record, 'tmux') && !record.tmux?.unsupported && !record.systemOpenSsh ? (['tmux'] as const) : []),
  ];
}

/**
 * Those of a host's servers that can take a new session now. tmux starts
 * with its first session. A Rex server that is known not to run starts
 * nothing; the mark beside the host starts it.
 */
export function startableServersOf(record: RexHostRecord | undefined, link: RexLink | undefined): SessionServer[] {
  return sessionServersOf(record).filter(
    (server) => server === 'tmux' || !!record?.running || link?.state !== 'live',
  );
}

export function newTerminalServers(key: string): SessionServer[] {
  return sessionServersOf(useRexHostsStore.getState().hosts[key]);
}

/**
 * The server a new terminal on the row `key` is a session of, or nothing for
 * an ordinary terminal: where new terminals are set to be, and that server
 * was found on the host. One that is not running is started by the tab.
 */
export function newTerminalsServer(key: string): SessionServer | undefined {
  const wanted = usePrefsStore.getState().newTerminals;
  if (wanted !== 'rex' && wanted !== 'tmux') return undefined;
  return newTerminalServers(key).includes(wanted) ? wanted : undefined;
}

/**
 * What a new terminal asks a server for: a session of its own, started for
 * the tab and named by the server.
 */
export function newKeptSession(server: SessionServer): KeptTarget {
  return { kind: server, startNew: true };
}

/**
 * A tab has attached, and comes back to this very terminal from here on. One
 * that started its session takes the session's name, as the tabs opened from
 * the list have it: it was opened under the name of its host.
 */
export function rexTabAttached(tabId: string, terminal: { session: string; block: string; name?: string }): void {
  const store = useTabsStore.getState();
  const tab = store.tabs.find((candidate) => candidate.id === tabId);
  const profile = tab?.profile;
  const started =
    !!profile &&
    (profile.kind === 'ssh' || profile.kind === 'local') &&
    isKeptTarget(profile.environment) &&
    !!profile.environment.startNew;
  store.setRexTerminal(tabId, terminal);
  if (!tab || !profile || !started || !terminal.name) return;
  const title =
    profile.kind === 'local' && !wslLaunch(profile) ? terminal.name : `${terminal.name} · ${automaticTitle(tab)}`;
  store.update(tabId, automaticTitlePatch(tab, title));
}

/** The saved Rex host a tab's terminal runs on, when its sessions are listed. */
function rexHostOfTab(tab: Pick<TerminalTab, 'profile' | 'wsl'>): EnvironmentHost | undefined {
  for (const record of Object.values(useRexHostsStore.getState().hosts)) {
    const host = rexRecordHost(record);
    if (rexTargetOn(tab, host)) return host;
  }
  return undefined;
}

/** How often a host is read again because its server said that something changed. */
const NEWS_READ_MS = 700;
/** Hosts with a reading on the way for news, and whether more news came in since it was asked for. */
const newsReads = new Map<string, { timer: ReturnType<typeof setTimeout>; again: boolean }>();

function readForNews(host: EnvironmentHost): void {
  const under = newsReads.get(host.key);
  if (under) {
    under.again = true;
    return;
  }
  const entry = {
    // A reading that is on its way may have been taken before the news.
    again: reading.has(host.key),
    timer: setTimeout(() => {
      newsReads.delete(host.key);
      if (entry.again) readForNews(host);
    }, NEWS_READ_MS),
  };
  newsReads.set(host.key, entry);
  void refreshRex(host);
}

/**
 * The server of the session a tab shows said that something about it changed.
 * With a `name` the session was renamed, by a person or by a program in it:
 * the tab asks for it by that name from now on, and a title Muxus gave the
 * tab follows at once. Either way the host is read again right away, so the
 * lists and the other tabs of the session say the same without waiting for
 * the next look, and also while no list is on screen to look.
 */
export function rexTabNews(tabId: string, name?: string): void {
  const store = useTabsStore.getState();
  const tab = store.tabs.find((candidate) => candidate.id === tabId);
  const profile = tab?.profile;
  if (!tab || !profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return;
  const target = profile.environment;
  if (!isKeptTarget(target) || !target.session || !target.block) return;
  const host = rexHostOfTab(tab);
  if (name && name !== target.name) {
    store.setRexTerminal(tabId, { session: target.session, block: target.block, name });
    // Where the host's sessions are listed the reading below renames the tab,
    // as it knows the session's terminals. Without one the name is all there is.
    const title = automaticTitle(tab);
    if (!host && target.name && (title === target.name || title.startsWith(`${target.name} · `))) {
      store.update(tabId, automaticTitlePatch(tab, `${name}${title.slice(target.name.length)}`));
    }
  }
  if (host) readForNews(host);
}

/** The server that keeps the terminal a tab shows, Rex or tmux; nothing for any other tab. */
export function tabServer(tab: Pick<TerminalTab, 'profile'>): SessionServer | undefined {
  const profile = tab.profile;
  if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return undefined;
  return isKeptTarget(profile.environment) ? profile.environment.kind : undefined;
}

/** Whether a tab shows a terminal a server keeps, which closing the tab leaves running. */
export function isRexTab(tab: Pick<TerminalTab, 'profile'>): boolean {
  return tabServer(tab) !== undefined;
}

/** Whether a tab is attached to a kept terminal its server has named. */
export function showsRexTerminal(tab: Pick<TerminalTab, 'profile'>): boolean {
  const profile = tab.profile;
  if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return false;
  const target = profile.environment;
  return isKeptTarget(target) && !!target.session && !!target.block;
}

/** A shell inside a kept terminal may never send an OSC 7 directory report.
 * Ask its server on a relative-path click, when even a recent listing may
 * predate a directory change. */
export async function keptTerminalCwd(tab: Pick<TerminalTab, 'profile' | 'connId' | 'wsl'>): Promise<string | undefined> {
  const { profile } = tab;
  if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return undefined;
  const target = profile.environment;
  if (!isKeptTarget(target) || !target.session || !target.block) return undefined;
  const source = tabKeptSource(tab);
  if (!source) return undefined;
  const reading = await fetchKeptSessions(source, true);
  const session = reading[target.kind].environment?.sessions.find((entry) => entry.id === target.session);
  return session && rexTerminals(session).find((entry) => entry.id === target.block)?.cwd;
}

/**
 * A new terminal beside the one a tab shows, as a profile to open. This is
 * what splitting or duplicating a kept tab means: a second view of the same
 * terminal would only mirror the first. With a `direction` the terminal is
 * split on the server the way its pane is split here, so the server keeps
 * the arrangement and the window opens split again the next time; without
 * one the new terminal gets a window of its own in the session. Nothing
 * when the server refused, which is shown.
 */
export async function rexSiblingProfile(
  tab: Pick<TerminalTab, 'profile' | 'connId' | 'wsl'>,
  direction?: 'left' | 'right' | 'up' | 'down',
): Promise<SessionProfile | undefined> {
  const profile = tab.profile;
  if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return undefined;
  const target = profile.environment;
  if (!isKeptTarget(target) || !target.session || !target.block) return undefined;
  const source = tabKeptSource(tab);
  try {
    if (!source) throw new Error('The session is not connected.');
    const made = await runEnvironmentAction(
      source,
      direction
        ? { kind: target.kind, action: 'split', session: target.session, block: target.block, direction }
        : { kind: target.kind, action: 'new-window', session: target.session },
    );
    if (!made.ok || !made.made) {
      showToast('error', made.output || `${serverName(target.kind)} refused.`);
      return undefined;
    }
    return {
      ...profile,
      environment: {
        kind: target.kind,
        session: made.made.session,
        ...(made.made.block ? { block: made.made.block } : {}),
        ...(target.name ? { name: target.name } : {}),
      },
    };
  } catch (error) {
    showToast('error', error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const reading = new Set<string>();
/** Readings in a row that failed over a connection that still looks up, by host key. */
const failedReadings = new Map<string, number>();
/** What the last reading of a host found: something that keeps sessions, or why there was nothing to list. */
const lastReadings = new Map<string, { found: boolean; problem?: string }>();

/**
 * Read what a host keeps running again, in Rex and in tmux, over whatever
 * connection there is. The result is what the sidebar lists and is kept for
 * the next run; the panel's entry for the host, when it has one, follows.
 * `fresh` asks the host itself where a reading of the last seconds would do.
 */
export async function refreshRex(host: EnvironmentHost, options: { fresh?: boolean } = {}): Promise<void> {
  if (reading.has(host.key)) return;
  reading.add(host.key);
  const rex = useRexHostsStore.getState();
  let source: EnvironmentSource | undefined;
  try {
    source = await environmentSource(host, false);
    if (!source) {
      if (host.wsl) rex.stopped(host.key);
      if (rex.links[host.key]?.state === 'live') rex.setLink(host.key, { state: 'offline' });
      return;
    }
    const result = await fetchKeptSessions(source, options.fresh);
    failedReadings.delete(host.key);
    // A server that could not be asked just now keeps the sessions it was known to have.
    const found: KeptFound = {
      ...(result.rex.environment ? { rex: result.rex.environment } : result.rex.problem ? { rex: 'unread' } : {}),
      ...(result.tmux.problem ? { tmux: 'unread' } : result.tmux.environment ? { tmux: result.tmux.environment } : {}),
    };
    const problem = result.rex.problem ?? (result.tmux.problem ? `tmux: ${result.tmux.problem}` : undefined);
    rex.remember(host, found);
    const record = useRexHostsStore.getState().hosts[host.key];
    lastReadings.set(host.key, { found: recordKeepsSessions(record), ...(problem ? { problem } : {}) });
    if (record || problem) rex.setLink(host.key, { state: 'live', ...(problem ? { problem } : {}) });
    // Nothing there keeps a session, or no longer: nothing to stay connected for.
    if (!recordKeepsSessions(record) && !problem) stopKeepingRex(host.key);
    const store = useEnvironmentsStore.getState();
    const entry = store.entries[host.key];
    if (!entry) return;
    const others = entry.environments.filter((environment) => environment.kind !== 'rex' && environment.kind !== 'tmux');
    const problems = entry.problems.filter((entry) => entry.provider !== 'rex' && entry.provider !== 'tmux');
    store.update(host, {
      environments: [
        ...others,
        ...(result.rex.environment ? [result.rex.environment] : []),
        ...(result.tmux.environment ? [result.tmux.environment] : []),
      ],
      problems: [
        ...problems,
        ...(result.rex.problem ? [{ provider: 'rex' as const, message: result.rex.problem }] : []),
        ...(result.tmux.problem ? [{ provider: 'tmux' as const, message: result.tmux.problem }] : []),
      ],
    });
  } catch (error) {
    if (!source) return;
    if (error instanceof ApiError && error.status === 404) {
      // The connection the reading went over is gone: the next look finds another, or none.
      dropConnection(host, source);
      return;
    }
    if (error instanceof ApiError && error.status === 409 && source.kind === 'wsl') {
      // The distribution stopped since it was last listed, and what it kept with it.
      rex.stopped(host.key);
      rex.setLink(host.key, { state: 'offline' });
      void refreshWslDistributions().catch(() => undefined);
      return;
    }
    // The connection is there, but the reading did not come back over it:
    // a network that stopped answering, or a host that lets no further
    // command in beside a shell (MaxSessions). One slip is let pass; after two
    // in a row the list says that it is not current, and why. A connection
    // that is in fact dead notices by itself and is then made again.
    const failures = (failedReadings.get(host.key) ?? 0) + 1;
    failedReadings.set(host.key, failures);
    if (failures >= 2) {
      const said = error instanceof Error ? error.message : String(error);
      rex.setLink(host.key, { state: 'live', problem: `The sessions could not be read just now: ${said}` });
    }
  } finally {
    reading.delete(host.key);
  }
}

// ---------------------------------------------------------------------------
// Staying connected for the list
// ---------------------------------------------------------------------------
//
// The sidebar can display cached sessions with no SSH connection. Only hosts
// selected for monitoring keep a separate login beyond a tab or a user action.

/** What the background has tried for a host in this run. */
interface QuietTries {
  /** A connection was up at some point in this run. */
  reached: boolean;
  triedAt: number;
  /** Tries in a row that did not get through. */
  failures: number;
}
const quietTries = new Map<string, QuietTries>();
/** How soon a connection that dropped is made again. */
const QUIET_REDIAL_MS = 3_000;
/** The first wait after a try that did not get through; it doubles up to the longest. */
const QUIET_RETRY_MS = 15_000;
const QUIET_RETRY_MAX_MS = 5 * 60_000;
/** After this many tries in a row the background stops until something changes. */
const QUIET_RETRY_LIMIT = 12;
/** Background logins under way at once: a list of unreachable hosts must not hold up the rest for long. */
const QUIET_PARALLEL = 6;
let quietRunning = 0;

function quietTryDue(key: string): boolean {
  const tries = quietTries.get(key);
  if (!tries) return true;
  if (tries.failures >= QUIET_RETRY_LIMIT) return false;
  const wait =
    tries.failures === 0 ? QUIET_REDIAL_MS : Math.min(QUIET_RETRY_MAX_MS, QUIET_RETRY_MS * 2 ** (tries.failures - 1));
  return Date.now() - tries.triedAt >= wait;
}

/**
 * The network may lead somewhere else now: the computer came back online, or
 * the person came back to the window, perhaps after joining a VPN. Hosts that
 * could not be reached are tried again at the next look instead of after the
 * rest of their wait. Tries of the last seconds stand, so coming and going
 * between windows does not turn into a stream of logins.
 */
export function retryUnreachableRexHosts(): void {
  const now = Date.now();
  for (const [key, tries] of quietTries) {
    if (tries.failures === 0 || now - tries.triedAt < QUIET_RETRY_MS) continue;
    quietTries.set(key, { ...tries, failures: 1, triedAt: 0 });
  }
}

/**
 * Hosts the person disconnected from: nothing connects to them again in the
 * background until they ask for the host, by connecting or by opening one of
 * its sessions. Kept for this run only.
 */
const released = new Set<string>();
/** Logins a person asked for that are under way: a second request for the host waits for the first. */
const asking = new Map<string, { abort: AbortController; done: Promise<boolean> }>();
/** The tab connection last tried to hold on to, by host key, so one that cannot be shared is tried once. */
const adoptionTried = new Map<string, string>();

function monitoring(host: EnvironmentHost): boolean {
  return !host.systemOpenSsh && !released.has(host.key) && keepsRexCurrent(host.key);
}

/** A read, attach or command may share a single login with another action. */
const activeRequests = new Map<string, number>();
const handoffs = new Map<string, () => void>();

function releaseAfterUse(host: EnvironmentHost): void {
  const { key } = host;
  if (activeRequests.has(key) || !connectionKept(key) || monitoring(host)) return;
  // A newly opened tab acquires its own SSH lease asynchronously. Keep the
  // login until it attaches, fails or closes so it needn't authenticate twice.
  const attaching = () =>
    !liveConnectionFor(host) &&
    rexTabs(useTabsStore.getState().tabs, host).some((tab) => tab.connectOnMount && tab.status === 'connecting');
  if (attaching()) {
    if (!handoffs.has(key)) {
      handoffs.set(key, useTabsStore.subscribe((state, previous) => {
        if (state.tabs === previous.tabs || attaching()) return;
        clearHandoff(key);
        releaseAfterUse(host);
      }));
    }
    return;
  }
  stopKeepingRex(key);
  if (!hostConnected(host)) useRexHostsStore.getState().setLink(key, { state: 'offline' });
}

function clearHandoff(key: string): void {
  handoffs.get(key)?.();
  handoffs.delete(key);
}

async function withRexAccess<T>(host: EnvironmentHost, run: () => Promise<T>): Promise<T> {
  if (!host.profile) return run();
  const { key } = host;
  activeRequests.set(key, (activeRequests.get(key) ?? 0) + 1);
  try {
    return await run();
  } finally {
    const remaining = activeRequests.get(key)! - 1;
    if (remaining) activeRequests.set(key, remaining);
    else {
      activeRequests.delete(key);
      releaseAfterUse(host);
    }
  }
}

export function setRexMonitoring(host: EnvironmentHost, enabled: boolean): void {
  if (enabled) released.delete(host.key);
  useRexHostsStore.getState().setMonitoring(host.key, enabled);
  if (enabled) void tendRexHost(host);
}

/** What happens when a connection kept for a host goes away by itself. */
function keptClosed(host: EnvironmentHost): () => void {
  return () => {
    // It was up, so it is made again soon, where that takes no answer.
    quietTries.set(host.key, { reached: true, triedAt: Date.now(), failures: 0 });
    if (hostConnected(host)) return;
    const asks = useRexHostsStore.getState().hosts[host.key]?.asks;
    useRexHostsStore.getState().setLink(host.key, { state: 'offline', ...(asks ? { reason: 'login' as const } : {}) });
  };
}

/** One background login. Nothing on screen says it is under way: only its result shows. */
async function connectQuietly(host: EnvironmentHost): Promise<boolean> {
  const rex = useRexHostsStore.getState();
  const previous = quietTries.get(host.key);
  quietRunning += 1;
  let result: Awaited<ReturnType<typeof keepConnection>>;
  try {
    result = await keepConnection(host, 'quiet', { onClosed: keptClosed(host) });
  } finally {
    quietRunning -= 1;
  }
  if (result.reached && !monitoring(host)) {
    releaseAfterUse(host);
    return false;
  }
  if (result.reached) {
    quietTries.set(host.key, { reached: true, triedAt: Date.now(), failures: 0 });
    rex.setAsks(host.key, false);
    await refreshRex(host);
    return true;
  }
  // A person's own attempt took over: its result is the one that counts.
  if (result.cancelled) return false;
  if (result.unanswered) {
    // Not something waiting helps with, and not something to knock for again.
    rex.setAsks(host.key, true);
    rex.setLink(host.key, { state: 'offline', reason: 'login' });
    return false;
  }
  quietTries.set(host.key, {
    reached: previous?.reached ?? false,
    triedAt: Date.now(),
    failures: (previous?.failures ?? 0) + 1,
  });
  rex.setLink(host.key, {
    state: 'offline',
    reason: 'unreachable',
    ...(result.problem ? { problem: result.problem } : {}),
  });
  return false;
}

/** Read the list on demand. A successful read does not require staying connected. */
export function connectRexHost(host: EnvironmentHost): Promise<boolean> {
  return withRexAccess(host, () => ensureRexConnection(host));
}

function ensureRexConnection(host: EnvironmentHost): Promise<boolean> {
  // Asking for the host takes back an earlier "disconnect".
  released.delete(host.key);
  if (hostConnected(host)) return Promise.resolve(true);
  if (!host.profile || host.systemOpenSsh) return Promise.resolve(false);
  const under = asking.get(host.key);
  if (under) return under.done;
  const abort = new AbortController();
  const done = askedConnect(host, abort.signal).finally(() => {
    if (asking.get(host.key)?.abort === abort) asking.delete(host.key);
  });
  asking.set(host.key, { abort, done });
  return done;
}

async function askedConnect(host: EnvironmentHost, signal: AbortSignal): Promise<boolean> {
  const rex = useRexHostsStore.getState();
  let handlers: DialHandlers;
  try {
    handlers = windowDialHandlers(signal);
  } catch (error) {
    showToast('error', `Could not connect to ${host.label}.`, error instanceof Error ? error.message : String(error));
    return false;
  }
  rex.setLink(host.key, { state: 'connecting' });
  // What the login needed from the person decides how the host is treated in
  // the background afterwards.
  let asked = false;
  let dismissed = false;
  const result = await keepConnection(
    host,
    {
      onAuthPrompt: async (request) => {
        asked = true;
        const answer = await handlers.onAuthPrompt(request);
        if (answer === null) dismissed = true;
        return answer;
      },
      onHostKey: async (request) => {
        const accept = await handlers.onHostKey(request);
        // A key that was accepted is known from now on: only a refusal leaves the question open.
        if (!accept) {
          asked = true;
          dismissed = true;
        }
        return accept;
      },
    },
    { onClosed: keptClosed(host), signal },
  );
  if (result.reached) {
    quietTries.set(host.key, { reached: true, triedAt: Date.now(), failures: 0 });
    await refreshRex(host);
    // After the reading: a host that was added just now is only known from there on.
    rex.setAsks(host.key, asked);
    // Nothing was read over it after all: say so rather than leave "connecting".
    if (useRexHostsStore.getState().links[host.key]?.state === 'connecting') {
      useRexHostsStore.getState().setLink(host.key, { state: 'live' });
    }
    return true;
  }
  if (asked) rex.setAsks(host.key, true);
  const asks = asked || !!useRexHostsStore.getState().hosts[host.key]?.asks;
  if (result.cancelled || dismissed) {
    // Their own doing: nothing to tell them.
    rex.setLink(host.key, { state: 'offline', ...(asks ? { reason: 'login' as const } : {}) });
    return false;
  }
  rex.setLink(host.key, {
    state: 'offline',
    reason: asked ? 'login' : 'unreachable',
    ...(result.problem ? { problem: result.problem } : {}),
  });
  showToast('error', `Could not connect to ${host.label}.`, result.problem);
  return false;
}

/** Give up on a login the person asked for and is waiting on. */
export function cancelRexConnect(key: string): void {
  asking.get(key)?.abort.abort();
}

/** Let go of the connection kept for a host's sessions. Tabs keep theirs. */
export function stopKeepingRex(key: string): void {
  clearHandoff(key);
  if (connectionKept(key)) releaseKeptConnection(key);
  quietTries.delete(key);
  adoptionTried.delete(key);
}

/** Whether Muxus holds a connection of its own to the host for its sessions. */
export function rexConnectionKept(key: string): boolean {
  return connectionKept(key);
}

/**
 * Close the connection Muxus keeps to a host for its sessions, and leave it
 * closed. The sessions run on; they are listed as last read. Tabs keep their
 * own connection, and the list stays current through it while one is open.
 */
export function disconnectRexHost(host: EnvironmentHost): void {
  released.add(host.key);
  cancelRexConnect(host.key);
  stopKeepingRex(host.key);
  if (!hostConnected(host)) useRexHostsStore.getState().setLink(host.key, { state: 'offline' });
}

// A settings window can disable monitoring even with the sidebar unmounted.
usePrefsStore.subscribe((prefs, previous) => {
  if (!previous.rexStayConnected || prefs.rexStayConnected) return;
  for (const key of keptConnectionKeys()) {
    const record = useRexHostsStore.getState().hosts[key];
    if (record) releaseAfterUse(rexRecordHost(record));
  }
});

/**
 * One look at a host the list shows. A host that can be read is read, and a
 * connection a tab made to it is held on to, so the list stays current after
 * the tab closes without another login. A host that cannot is connected to in
 * the background when the setting allows it, its login asks nothing, and a
 * try is due.
 */
export async function tendRexHost(host: EnvironmentHost): Promise<void> {
  const key = host.key;
  const background = monitoring(host);
  if (hostConnected(host)) {
    await refreshRex(host);
    if (!background || !monitoring(host) || !host.profile || connectionKept(key)) return;
    const tab = liveConnectionFor(host);
    if (!tab || adoptionTried.get(key) === tab) return;
    adoptionTried.set(key, tab);
    // Joins the tab's transport: no login, and none is attempted behind it.
    void keepConnection(host, 'quiet', { onClosed: keptClosed(host) }).then(() => releaseAfterUse(host));
    return;
  }
  const rex = useRexHostsStore.getState();
  const link = rex.links[key];
  if (host.wsl) {
    // Never started for a list: what a stopped distribution kept is gone, and it says so.
    rex.stopped(key);
    if (link?.state !== 'offline') rex.setLink(key, { state: 'offline' });
    return;
  }
  if (link?.state === 'connecting') return;
  const asks = !!rex.hosts[key]?.asks;
  if (!background) {
    if (link?.state !== 'offline') rex.setLink(key, { state: 'offline', ...(asks ? { reason: 'login' as const } : {}) });
    return;
  }
  if (asks) {
    if (link?.state !== 'offline' || link.reason !== 'login') rex.setLink(key, { state: 'offline', reason: 'login' });
    return;
  }
  // What the last try said stays on screen until the next one replaces it.
  if (link?.state !== 'offline') rex.setLink(key, { state: 'offline' });
  if (!quietTryDue(key) || quietRunning >= QUIET_PARALLEL) return;
  await connectQuietly(host);
}

/**
 * Open a session, or one terminal of it, from the list. What is listed of a
 * host nothing is connected to is what was last read, so the host is read
 * first: a session that ended in the meantime is said to be gone instead of
 * being started again under its name, and one that changed opens as it is now.
 * Connecting asks what the login needs once, here; the tabs ride on that
 * connection.
 */
export async function openListedRexSession(
  host: EnvironmentHost,
  session: RexSession,
  terminal?: RexTerminal,
): Promise<void> {
  const open = () => (terminal ? void openRexTerminal(host, session, terminal) : openRexSession(host, session));
  // Its tabs are on screen: showing them needs no reading.
  if (rexTabs(useTabsStore.getState().tabs, host, session).length > 0) return open();
  if (hostConnected(host) && useRexHostsStore.getState().links[host.key]?.state === 'live') return open();
  return withRexAccess(host, () => attachListedSession(host, session, terminal));
}

async function attachListedSession(host: EnvironmentHost, session: RexSession, terminal?: RexTerminal): Promise<void> {
  if (!(await ensureRexConnection(host))) return;
  await refreshRex(host);
  const record = useRexHostsStore.getState().hosts[host.key];
  const current = record?.sessions.find((candidate) => candidate.id === session.id);
  if (!current) {
    showToast('info', `${session.label} no longer runs on ${host.label}.`);
    return;
  }
  const still = terminal && rexTerminals(current).find((candidate) => candidate.id === terminal.id);
  if (terminal && !still) {
    showToast('info', `That terminal of ${session.label} has been closed.`);
    return;
  }
  if (still) openRexTerminal(host, current, still);
  else openRexSession(host, current);
}

/**
 * The host a typed destination stands for: `user@host`, an alias from the SSH
 * config, `host:port`. Keyed like a tab that was opened by typing the same.
 */
export function typedRexHost(text: string): EnvironmentHost | undefined {
  const target = text.trim();
  if (!target || /\s/.test(target)) return undefined;
  return { key: `target:${target}`, label: target, profile: { kind: 'ssh', target } };
}

/** How asking for a host's Rex sessions ended. */
export type RexHostAdded =
  /** Its sessions are in the list. */
  | { added: true }
  /** Not in the list, and why, unless the person was already told or gave up themselves. */
  | { added: false; problem?: string };

/**
 * Put a host's Rex sessions in the list because the person asked for them:
 * the host itself, without waiting for Muxus to come across Rex there. It is
 * connected to, which asks what its login needs, and its Rex server is read.
 * A host without Rex is said to have none and is not listed.
 */
export function addRexHost(host: EnvironmentHost): Promise<RexHostAdded> {
  return withRexAccess(host, () => readNewHost(host));
}

async function readNewHost(host: EnvironmentHost): Promise<RexHostAdded> {
  const connected = hostConnected(host);
  lastReadings.delete(host.key);
  // A failed connection has been told to the person where they asked for it.
  if (!(await ensureRexConnection(host))) return { added: false };
  // Connecting reads the host; a host that was connected already is read now.
  if (connected || !lastReadings.has(host.key)) await refreshRex(host);
  const rex = useRexHostsStore.getState();
  if (recordKeepsSessions(rex.hosts[host.key])) {
    rex.setHidden(host.key, false);
    rex.setCollapsed(host.key, false);
    return { added: true };
  }
  // Nothing to list, so nothing to keep a connection for.
  stopKeepingRex(host.key);
  const reading = lastReadings.get(host.key);
  if (reading?.problem) return { added: false, problem: reading.problem };
  if (reading) {
    const where = host.profile ? `on ${host.label}` : host.wsl ? `in ${host.label}` : 'on this computer';
    return {
      added: false,
      problem: recordHasServer(rex.hosts[host.key], 'tmux')
        ? `tmux keeps no session ${where}, and Rex is not installed there.`
        : `Neither Rex nor tmux is installed ${where}.`,
    };
  }
  return { added: false, problem: `${host.label} could not be read.` };
}

// ---------------------------------------------------------------------------
// Acting
// ---------------------------------------------------------------------------

/**
 * Where to ask a host's Rex server for something. A host nothing is connected
 * to is connected to first, which asks the person what its login needs;
 * nothing when that did not work out, which they have been told.
 */
async function rexSource(host: EnvironmentHost): Promise<EnvironmentSource | undefined> {
  // A distribution that is stopped is started by what is asked of it.
  if (host.wsl) return { kind: 'wsl', distribution: host.wsl };
  const ready = await environmentSource(host, false);
  if (ready) return ready;
  return (await ensureRexConnection(host)) ? environmentSource(host, false) : undefined;
}

/** Ask a host's Rex server or its tmux for something and read it again. Failures are shown, not thrown. */
export function rexAct(
  host: EnvironmentHost,
  action: KeptAction,
  onSuccess?: (result: EnvironmentActionResponse) => void,
): Promise<EnvironmentActionResponse | undefined> {
  return withRexAccess(host, async () => {
    const result = await performKeptAction(host, action, rexSource(host));
    if (result) onSuccess?.(result);
    return result;
  });
}

async function performKeptAction(
  host: EnvironmentHost | undefined,
  action: KeptAction,
  destination: EnvironmentSource | Promise<EnvironmentSource | undefined>,
): Promise<EnvironmentActionResponse | undefined> {
  try {
    const source = await destination;
    if (!source) return undefined;
    const result = await runEnvironmentAction(source, action);
    if (!result.ok) {
      showToast('error', result.output || `${serverName(action.kind)} refused.`);
      return undefined;
    }
    return result;
  } catch (error) {
    showToast('error', error instanceof Error ? error.message : String(error));
    return undefined;
  } finally {
    // What was asked may have started the distribution: it is read as running from here on.
    if (host?.wsl && !wslRunning(host.wsl)) await refreshWslDistributions().catch(() => undefined);
    if (host) {
      // Finish the read before returning a temporary login. An existing
      // terminal or monitor can refresh without delaying the action.
      const refresh = refreshRex(host);
      if (connectionKept(host.key) && !monitoring(host)) await refresh;
    }
  }
}

export function canEndTabSession(tab: TerminalTab): boolean {
  return !tab.tool && tab.status === 'connected' && !!keptSession(tab.profile)?.session &&
    (tab.profile?.kind === 'local' || !!tab.connId);
}

export function canEndTabTerminal(tab: TerminalTab): boolean {
  return canEndTabSession(tab) && !!keptSession(tab.profile)?.block;
}

/** A terminal may have been replaced or reattached while a confirmation was open. */
function sameAttachment(current: TerminalTab, requested: TerminalTab): boolean {
  return current.id === requested.id && groupKey(current) === groupKey(requested) &&
    keptSession(current.profile)?.block === keptSession(requested.profile)?.block &&
    current.reconnectRequest === requested.reconnectRequest;
}

/** Use the live attachment's exact login, even if the host isn't listed in the sidebar. */
export async function closeKeptAttachment(
  tab: TerminalTab,
  action: 'detach' | 'close-terminal' | 'end-session',
): Promise<void> {
  const target = keptSession(tab.profile);
  if (!target?.session || !canEndTabSession(tab)) return;
  if (action !== 'end-session' && !target.block) return;
  const affected = action === 'end-session' ? rexSessionTabs(useTabsStore.getState().tabs, tab) : [tab];
  if (!(await confirmDiscardRemoteEditors(affected.map((item) => item.id)))) return;
  const current = useTabsStore.getState().tabs.find((item) => item.id === tab.id);
  if (!current || !canEndTabSession(current) || current.connId !== tab.connId || !sameAttachment(current, tab)) {
    showToast('warning', 'The terminal changed. Check the tab and try again.');
    return;
  }
  if (action === 'detach') {
    useTabsStore.getState().close(tab.id);
    return;
  }
  const request: KeptAction = action === 'end-session'
    ? { kind: target.kind, action, session: target.session }
    : { kind: target.kind, action, session: target.session, block: target.block! };
  const ended = await performKeptAction(rexHostOfTab(tab), request, Promise.resolve(tabKeptSource(tab)));
  if (!ended) return;
  const store = useTabsStore.getState();
  const remaining = new Map(store.tabs.map((item) => [item.id, item]));
  // An exit event can clear the connection id before the action response arrives.
  for (const previous of affected) {
    const item = remaining.get(previous.id);
    if (item && sameAttachment(item, previous)) store.close(item.id);
  }
}

/** Open the terminal an action made. */
function openMade(
  host: EnvironmentHost,
  made: EnvironmentActionResponse | undefined,
  server: SessionServer,
  session?: RexSession,
  split?: { source: string; direction: 'right' | 'down' },
): void {
  const terminal = made?.made;
  if (!terminal) return;
  const name = terminal.name ?? session?.label ?? serverName(server);
  const store = useTabsStore.getState();
  const profile = rexProfile(host, { session: terminal.session, ...(terminal.block ? { block: terminal.block } : {}), name }, server);
  const title = `${name}${hostSuffix(host)}`;
  if (split && store.groups) {
    store.openPane({ profile, title, color: host.color }, undefined, split);
    return;
  }
  const id = store.open(profile, title);
  if (host.color) store.update(id, { color: host.color });
}

/** Start a session with one shell and attach to it. An empty name lets the server pick one. */
export async function newRexSession(host: EnvironmentHost, name?: string, server: SessionServer = 'rex'): Promise<void> {
  await rexAct(host, { kind: server, action: 'new-session', ...(name ? { name } : {}) },
    (made) => openMade(host, made, server));
}

/** A new terminal in a window of its own in a session, attached in a new tab. */
export async function newRexTerminal(host: EnvironmentHost, session: RexSession): Promise<void> {
  const server = sessionServer(session);
  await rexAct(host, { kind: server, action: 'new-window', session: session.id },
    (made) => openMade(host, made, server, session));
}

/**
 * A new terminal beside or below an existing one, split off on the server
 * that keeps it, and opened here in a pane on the same side of the tab that
 * shows the existing one.
 */
export async function splitRexTerminal(
  host: EnvironmentHost,
  session: RexSession,
  terminal: RexTerminal,
  direction: 'right' | 'down',
): Promise<void> {
  const server = sessionServer(session);
  await rexAct(host, { kind: server, action: 'split', session: session.id, block: terminal.id, direction }, (made) => {
    if (!made.made) return;
    const beside = attachedTab(host, session, terminal.id);
    const pane = beside ? useTabsStore.getState().tabs.find((tab) => tab.id === beside)?.paneId : undefined;
    if (pane) {
      const added = useTabsStore.getState().split(pane, direction);
      if (added) useTabsStore.getState().focusPane(added);
    }
    openMade(host, made, server, session, beside ? { source: beside, direction } : undefined);
  });
}

// ---------------------------------------------------------------------------
// Tabs that follow what is read
// ---------------------------------------------------------------------------

/**
 * Keep the tabs of a host's sessions in step with a new reading. A session
 * renamed on the server is asked for by its new name from then on, and a
 * title Muxus gave a tab follows the session's name and the program in its
 * terminal. A title the person typed is theirs and stays.
 */
export function followRexReading(record: RexHostRecord): void {
  const host = rexRecordHost(record);
  const store = useTabsStore.getState();
  for (const tab of rexTabs(store.tabs, host)) {
    const target = rexTargetOn(tab, host);
    if (!target?.session || !target.block) continue;
    const session = record.sessions.find((candidate) => candidate.id === target.session && sessionServer(candidate) === target.kind);
    if (!session) continue;
    if (session.label !== target.name) {
      store.setRexTerminal(tab.id, { session: target.session, block: target.block, name: session.label });
    }
    const terminal = rexTerminals(session).find((candidate) => candidate.id === target.block);
    if (!terminal) continue;
    const title = rexTitleOn(host, session, terminal);
    if (title !== automaticTitle(tab)) store.update(tab.id, automaticTitlePatch(tab, title));
  }
}

useRexHostsStore.subscribe((state, earlier) => {
  if (state.hosts === earlier.hosts) return;
  // A second window can turn off monitoring, hide the host or forget it.
  for (const key of keptConnectionKeys()) {
    const before = earlier.hosts[key];
    if (before && before !== state.hosts[key] && !keepsRexCurrent(key)) releaseAfterUse(rexRecordHost(before));
  }
  for (const [key, record] of Object.entries(state.hosts)) {
    const previous = earlier.hosts[key];
    if (previous && previous !== record && previous.sessions !== record.sessions) followRexReading(record);
  }
});
