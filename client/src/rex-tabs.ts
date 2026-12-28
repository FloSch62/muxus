import {
  isKeptTarget,
  sessionServer,
  wslLaunch,
  type KeptTarget,
  type RexLayout,
  type RexSession,
  type RexTerminal,
  type RexWindow,
  type SessionProfile,
  type SessionServer,
} from '@muxus/shared';
import { fetchKeptSessions, runEnvironmentAction, type EnvironmentSource } from './api/environments.js';
import { confirmDiscardRemoteEditors } from './editor/remote-editor-registry.js';
import type { EnvironmentHost } from './state/environments.js';
import { tabWslDistribution, wslProfile } from './wsl-hosts.js';
import { usePrefsStore } from './state/prefs.js';
import {
  recordHasServer,
  rexRecordHost,
  useRexHostsStore,
  type RexHostRecord,
  type RexLink,
} from './state/rex-hosts.js';
import { targetKey } from './state/tab-groups.js';
import { useTabsStore, type PaneNode, type TerminalTab } from './state/tabs.js';
import { showToast } from './state/toast.js';
import { automaticTitle, automaticTitlePatch } from './tab-titles.js';
import { parentSplit } from './state/workspace-layout.js';
import { serverName, rexTerminals, rexTabTitle, rexTerminalById } from './rex-session-info.js';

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

export function hostSuffix(host: EnvironmentHost): string {
  return host.profile || host.wsl ? ` · ${host.label}` : '';
}

/**
 * Where the server that keeps a tab's terminal is asked for something: on
 * this computer, in the tab's WSL distribution, or over its own connection.
 */
export function tabKeptSource(tab: Pick<TerminalTab, 'profile' | 'connId' | 'wsl'>): EnvironmentSource | undefined {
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
  await closeTabs(ids);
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
  await closeTabs(ids);
}

/** The open tab already attached to a terminal, if there is one in this window. */
export function attachedTab(host: EnvironmentHost, session: RexSession, block: string): string | undefined {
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
  return closeTabs(ids);
}

async function closeTabs(ids: string[]): Promise<number> {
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
  const ids: string[] = [];
  function visit(node: RexLayout): void {
    if ('terminal' in node) ids.push(node.terminal);
    else {
      visit(node.first);
      visit(node.second);
    }
  }
  if (layout) visit(layout);
  return ids;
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
export function rexHostOfTab(tab: Pick<TerminalTab, 'profile' | 'wsl'>): EnvironmentHost | undefined {
  for (const record of Object.values(useRexHostsStore.getState().hosts)) {
    const host = rexRecordHost(record);
    if (rexTargetOn(tab, host)) return host;
  }
  return undefined;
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
  return session && rexTerminalById(session, target.block)?.cwd;
}

/**
 * A new terminal beside the one a tab shows, as a profile to open. This is
 * what splitting or duplicating a kept tab means: a second view of the same
 * terminal would only mirror the first. With a `direction` the terminal is
 * split on the server the way its pane is split here, so the server keeps
 * the arrangement and the window opens split again the next time; without
 * one the new terminal gets a window of its own in the session. A split
 * starts in the folder its terminal is in, and so does the window of its own
 * with `sameFolder`, which a split into another tab view asks for. Nothing
 * when the server refused, which is shown.
 */
export async function rexSiblingProfile(
  tab: Pick<TerminalTab, 'profile' | 'connId' | 'wsl'>,
  direction?: 'left' | 'right' | 'up' | 'down',
  sameFolder = false,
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
        : {
            kind: target.kind,
            action: 'new-window',
            session: target.session,
            ...(sameFolder ? { folderOf: target.block } : {}),
          },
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
  for (const tab of store.tabs) {
    const target = rexTargetOn(tab, host);
    if (!target?.session || !target.block) continue;
    const session = record.sessions.find((candidate) => candidate.id === target.session && sessionServer(candidate) === target.kind);
    if (!session) continue;
    if (session.label !== target.name) {
      store.setRexTerminal(tab.id, { session: target.session, block: target.block, name: session.label });
    }
    const terminal = rexTerminalById(session, target.block);
    if (!terminal) continue;
    const title = rexTitleOn(host, session, terminal);
    if (title !== automaticTitle(tab)) store.update(tab.id, automaticTitlePatch(tab, title));
  }
}
