import { closeKeptTab } from './rex-actions.js';
import {
  canReopen, chooseInTabView, choosePane, connectionProtocol, disconnectsOnClose, memberName, splitFolder,
  splitSession, splitSessionToTabView,
} from './pane-actions.js';
import type {
  LocalProfile,
  SavedHostProfile,
  SessionProfile,
  SshHostEntry,
} from '@muxus/shared';
import { isTerminalProfile, wslDistributionOf } from '@muxus/shared';
import { wslHostKey, wslProfile } from './wsl-hosts.js';
import { tabsToOpen } from './host-sessions.js';
import { managedHostKey, type ManagedHost } from './managed-hosts.js';
import { localShellLaunchArguments } from './local-shell-profile.js';
import {
  canEndTabTerminal,
  newKeptSession,
  newTerminalsServer,
  rexSiblingProfile,
  showsRexTerminal,
  tabServer,
  isRexTab,
} from './rex-sessions.js';
import { savedHostDisplayName } from './saved-hosts.js';
import { LOCAL_ENVIRONMENT_KEY } from './state/environments.js';
import {
  usePrefsStore,
  type LocalShellProfileConfig,
} from './state/prefs.js';
import { useMultiExecStore } from './state/multi-exec.js';
import { isEmptyTab, isMultiExecTarget, isRemoteSessionTab, useTabsStore } from './state/tabs.js';
import type {
  PaneDirection,
  SessionSetEntry,
  SessionSetLayout,
  TabArrangement,
  TerminalTab,
} from './state/tabs.js';
import { comeToFront, focusActiveTab } from './tab-focus.js';
import { tabTitle } from './tab-titles.js';
import { confirmAction, promptForText } from './state/dialogs.js';
import { showErrorToast, showToast } from './state/toast.js';
import { apiFetch } from './api/http.js';
import { terminalHandle } from './terminal/terminal-registry.js';
import { confirmDiscardRemoteEditors } from './editor/remote-editor-registry.js';
import { findPane, visibleTabIds } from './state/workspace-layout.js';
import { openAppWindow } from './window-management.js';
import { openWebHostInBrowser, webHostOpensInBrowser, webTabsAvailable } from './web-hosts.js';
import { createTabTransferId, shouldDetachTabDrag } from './tab-drag.js';

/**
 * How long a launch swallows an identical repeat. A tab appears instantly but
 * spends its first second connecting, so a double-click on a host reads as "the
 * first click missed" long before there is anything on screen to say otherwise.
 */
const REPEAT_LAUNCH_MS = 500;

let lastLaunch: { key: string; id: string; at: number } | undefined;

/**
 * Collapse a burst of identical launches into one session, handing every caller
 * in the burst the same tab. The window slides with each suppressed click, so
 * mashing a row still yields one tab; a deliberate second session is one short
 * pause away.
 */
function launchOnce(key: string, launch: () => string): string {
  const now = Date.now();
  // A clock that steps backwards must not wedge a host shut, so only an
  // elapsed time inside the window counts as a repeat.
  const elapsed = now - (lastLaunch?.at ?? 0);
  // A guard that outlives its tab would swallow the very click meant to bring
  // the session back, so a closed tab ends the window early.
  const guarded =
    lastLaunch !== undefined &&
    useTabsStore.getState().tabs.some((tab) => tab.id === lastLaunch?.id);
  if (guarded && lastLaunch?.key === key && elapsed >= 0 && elapsed < REPEAT_LAUNCH_MS) {
    lastLaunch = { ...lastLaunch, at: now };
    return lastLaunch.id;
  }
  const id = launch();
  lastLaunch = { key, id, at: now };
  return id;
}

function replaceActiveEmpty(
  profile: SessionProfile,
  title: string,
  requestedTabId?: string,
): string | undefined {
  const state = useTabsStore.getState();
  const activeTab = state.tabs.find((tab) => tab.id === state.activeId);
  const id = requestedTabId ?? (activeTab && isEmptyTab(activeTab) ? activeTab.id : undefined);
  if (id && state.tabs.some((tab) => tab.id === id && tab.newPane)) {
    return state.openPane({ profile, title }, undefined, undefined, id);
  }
  return id && state.replaceEmpty(id, profile, title) ? id : undefined;
}

function launchLocalTerminal(
  profile: LocalProfile,
  title: string,
  replaceTabId?: string,
): string {
  const key = JSON.stringify(profile);
  return launchOnce(`local:${key}:${replaceTabId ?? ''}`, () => {
    const replacedId = replaceActiveEmpty(profile, title, replaceTabId);
    return replacedId ?? useTabsStore.getState().open(profile, title);
  });
}

/**
 * Open one explicitly selected saved local-shell configuration. One that
 * enters a WSL distribution opens a session Rex or tmux keeps there, where
 * new terminals are set to be such sessions and that server is in it.
 */
export function openLocalShellProfile(
  saved: LocalShellProfileConfig,
  replaceTabId?: string,
  options: OpenOptions = {},
): string {
  const { profile, title } = localShellSession(saved, options);
  return launchLocalTerminal(profile, title, replaceTabId);
}

/**
 * What a saved shell opens: the shell itself, or for one that stands for a WSL
 * distribution a session of its own on the server new terminals are kept by there.
 */
function localShellSession(
  saved: LocalShellProfileConfig,
  options: OpenOptions = {},
): { profile: LocalProfile; title: string } {
  const distribution = options.plain ? undefined : wslDistributionOf(saved);
  if (distribution) {
    const server = newTerminalsServer(wslHostKey(distribution));
    if (server) {
      return {
        profile: wslProfile(distribution, newKeptSession(server)),
        title: saved.name.trim() || distribution,
      };
    }
  }
  return {
    profile: {
      kind: 'local',
      shell: saved.shell.trim() || undefined,
      args: localShellLaunchArguments(saved.args),
      cwd: saved.cwd.trim() || undefined,
      startupCommand: saved.startupCommand.trim() || undefined,
    },
    title: saved.name.trim() || 'Local',
  };
}

/** How a terminal was asked for. */
export interface OpenOptions {
  /**
   * An ordinary terminal, also where new terminals are sessions a server
   * keeps: what the entry that names it beside "New Rex session" opens.
   */
  plain?: boolean;
  /**
   * The host was given a place in the window, such as the pane it was
   * dragged into: a page set to open in the browser is shown there.
   */
  inTab?: boolean;
}

/** Open the user's default local terminal. A named profile can replace the
 * automatic shell without changing callers such as Ctrl+Shift+T or splits.
 * Where new terminals are Rex or tmux sessions and that server is here, it is
 * one of those, in the shell the server starts. */
export function openLocalTerminal(replaceTabId?: string, options: OpenOptions = {}): string {
  const server = options.plain ? undefined : newTerminalsServer(LOCAL_ENVIRONMENT_KEY);
  if (server) {
    return launchLocalTerminal({ kind: 'local', environment: newKeptSession(server) }, 'Local', replaceTabId);
  }
  const { localShell, localShellProfiles, defaultLocalShellProfileId } =
    usePrefsStore.getState();
  const saved = localShellProfiles.find(
    (profile) => profile.id === defaultLocalShellProfileId,
  );
  if (saved) return openLocalShellProfile(saved, replaceTabId);
  return launchLocalTerminal(
    {
      kind: 'local',
      shell: localShell !== 'auto' && localShell.trim() ? localShell.trim() : undefined,
    },
    'Local',
    replaceTabId,
  );
}

/**
 * Open a blank tab that lets the user choose what kind of session to start.
 * Given a pane, as its own + does, the tab goes there and tiling ends.
 */
export function openEmptyTab(paneId?: string): string {
  const state = useTabsStore.getState();
  if (paneId) {
    state.focusPane(paneId);
    state.stopTiling();
  }
  return state.openEmpty();
}

/**
 * Open an SSH tab. `target` is a ~/.ssh/config alias or an ad-hoc
 * "[user@]host[:port]" — the server resolves it exactly like `ssh <target>`.
 */
export function connectTarget(
  target: string,
  title = target,
  replaceTabId?: string,
  options: OpenOptions = {},
): string {
  // A config host is listed under its alias, a destination that was only typed under what was typed.
  const server = options.plain
    ? undefined
    : (newTerminalsServer(`ssh:${target}`) ?? newTerminalsServer(`target:${target}`));
  const profile: SessionProfile = { kind: 'ssh', target, ...(server ? { environment: newKeptSession(server) } : {}) };
  return launchOnce(`ssh:${target}:${server ?? ''}:${replaceTabId ?? ''}`, () => {
    const replacedId = replaceActiveEmpty(profile, title, replaceTabId);
    return replacedId ?? useTabsStore.getState().open(profile, title);
  });
}

export function connectSavedHost(
  host: SavedHostProfile,
  replaceTabId?: string,
  options: OpenOptions = {},
): string {
  if (host.profile.kind === 'web') {
    // Only the desktop app can show a page in a tab; elsewhere the browser itself does.
    if (!webTabsAvailable()) {
      openWebHostInBrowser(host);
      return '';
    }
    // A page set to open in the browser does, unless it was given a place in the window.
    if (host.profile.openInBrowser && !options.inTab && !fillsNewPane(replaceTabId)) {
      void openPageInItsBrowser(host, replaceTabId, options);
      return '';
    }
    // A page that is open comes to the front, unless a place was picked for another view of it.
    const open = replaceTabId === undefined ? openWebTab(host.id) : undefined;
    if (open) {
      useTabsStore.getState().activate(open);
      return open;
    }
  }
  const profile = savedHostSessionProfile(host.id, host.profile, options);
  const title = savedHostDisplayName(host);
  const server = tabServer({ profile });
  const id = launchOnce(`saved:${host.id}:${server ?? ''}:${replaceTabId ?? ''}`, () => {
    const replacedId = replaceActiveEmpty(profile, title, replaceTabId);
    return replacedId ?? useTabsStore.getState().open(profile, title);
  });
  if (host.metadata.color) useTabsStore.getState().update(id, { color: host.metadata.color });
  return id;
}

/** Connect a listed host with its Muxus display name and color carried into
 *  the tab, preserving the visual cue after the sidebar is hidden. */
export function connectHost(host: SshHostEntry, replaceTabId?: string, options: OpenOptions = {}): string {
  const id = connectTarget(host.alias, host.metadata?.displayName ?? host.alias, replaceTabId, options);
  if (host.metadata?.color) useTabsStore.getState().update(id, { color: host.metadata.color });
  return id;
}

/** Open a tab for a profile built elsewhere, such as from an ssh:// or telnet:// link. */
export function openSessionProfile(profile: SessionProfile, title: string, color?: string): string {
  const id = launchOnce(`profile:${JSON.stringify(profile)}`, () => {
    const replacedId = replaceActiveEmpty(profile, title);
    return replacedId ?? useTabsStore.getState().open(profile, title);
  });
  if (color) useTabsStore.getState().update(id, { color });
  return id;
}

/** Connect any sidebar host, regardless of which source it comes from. */
export function connectManagedHost(host: ManagedHost, replaceTabId?: string, options: OpenOptions = {}): string {
  if (host.kind === 'wsl') return openLocalShellProfile(host.entry.launcher, replaceTabId, options);
  return host.kind === 'ssh'
    ? connectHost(host.entry, replaceTabId, options)
    : connectSavedHost(host.entry, replaceTabId, options);
}

/** So many hosts are opened at once without a question. */
const OPEN_HOSTS_UNASKED = 10;

/**
 * Open several hosts, each in a tab of its own, with the first of them in
 * front. A host with a tab keeps to it, and one whose session ended connects
 * there again.
 */
export async function openManagedHosts(hosts: readonly ManagedHost[]): Promise<void> {
  const tabOf = (host: ManagedHost) => {
    const tabs = tabsToOpen(useTabsStore.getState().tabs, managedHostKey(host));
    return tabs.find((tab) => tab.status !== 'closed') ?? tabs[0];
  };
  const added = hosts.filter((host) => !tabOf(host)).length;
  if (added > OPEN_HOSTS_UNASKED) {
    const confirmed = await confirmAction({
      title: `Open ${added} hosts?`,
      description: 'Each opens in a tab of its own.',
      confirmLabel: `Open ${added} hosts`,
    });
    if (!confirmed) return;
  }
  const ids = hosts.map((host) => {
    const tab = tabOf(host);
    if (!tab) return connectManagedHost(host);
    if (tab.status === 'closed') useTabsStore.getState().reconnect([tab.id]);
    return tab.id;
  });
  // A page that opens in the browser has no tab.
  const first = ids.find((id) => id !== '');
  if (!first) return;
  useTabsStore.getState().activate(first);
  focusActiveTab();
}

/**
 * Whether what opens now fills a pane that was just added: the tab named, or
 * the one in front. What is picked for such a pane belongs there.
 */
function fillsNewPane(tabId: string | undefined): boolean {
  const { tabs, activeId } = useTabsStore.getState();
  return !!tabs.find((tab) => tab.id === (tabId ?? activeId))?.newPane;
}

/**
 * Open a page that asks for the browser there. Without a browser that can
 * take it, such as for a gateway's proxy, it opens in a tab after all.
 */
async function openPageInItsBrowser(
  host: SavedHostProfile,
  replaceTabId: string | undefined,
  options: OpenOptions,
): Promise<void> {
  if (!(await webHostOpensInBrowser(host))) {
    showToast(
      'info',
      `“${savedHostDisplayName(host)}” opened in a tab.`,
      'No browser on this computer can open the page through its gateway.',
    );
    connectSavedHost(host, replaceTabId, { ...options, inTab: true });
    return;
  }
  openWebHostInBrowser(host);
  // The "New tab" it was picked in has nothing left to show.
  const { tabs, close } = useTabsStore.getState();
  const picked = replaceTabId ? tabs.find((tab) => tab.id === replaceTabId) : undefined;
  if (picked && isEmptyTab(picked)) close(picked.id);
}

/**
 * The tab of this window that shows a saved page, when the tab in front is
 * not one that still asks what to show.
 */
function openWebTab(hostId: string): string | undefined {
  const { tabs, activeId } = useTabsStore.getState();
  const active = tabs.find((tab) => tab.id === activeId);
  if (active && (isEmptyTab(active) || active.newPane)) return undefined;
  return tabs.find((tab) => !tab.tool && tab.profile?.kind === 'web' && tab.profile.profileId === hostId)?.id;
}

/**
 * What a tab to a saved host opens: the host's profile, as a session of its
 * own on the host's Rex server or in its tmux where new terminals are those
 * and that server was found there.
 */
function savedHostSessionProfile(
  id: string,
  saved: SavedHostProfile['profile'],
  options: OpenOptions = {},
): SessionProfile {
  const profile = { ...saved, profileId: id };
  if (options.plain || profile.kind !== 'ssh' || profile.environment) return profile;
  const server = newTerminalsServer(`profile:${id}`);
  return server ? { ...profile, environment: newKeptSession(server) } : profile;
}

/** Replace the current canvas with every host in a sidebar group. */
export async function launchManagedHostGroup(
  hosts: readonly ManagedHost[],
  layout: SessionSetLayout,
): Promise<string[]> {
  // A page set to open in the browser, and outside the desktop app every page,
  // opens there, next to the tabs; only the rest replaces them, so a group of
  // such pages alone leaves them untouched.
  const sessions: SessionSetEntry[] = [];
  for (const host of hosts) {
    if (host.kind === 'ssh') {
      const alias = host.entry.alias;
      const server = newTerminalsServer(`ssh:${alias}`);
      sessions.push({
        profile: {
          kind: 'ssh' as const,
          target: alias,
          ...(server ? { environment: newKeptSession(server) } : {}),
        },
        title: host.entry.metadata?.displayName ?? alias,
        color: host.entry.metadata?.color,
      });
    } else if (host.kind === 'wsl') {
      sessions.push(localShellSession(host.entry.launcher));
    } else if (
      host.entry.profile.kind === 'web' &&
      (!webTabsAvailable() || (await webHostOpensInBrowser(host.entry)))
    ) {
      openWebHostInBrowser(host.entry);
    } else {
      sessions.push({
        profile: savedHostSessionProfile(host.entry.id, host.entry.profile),
        title: savedHostDisplayName(host.entry),
        color: host.entry.metadata.color,
      });
    }
  }
  if (sessions.length === 0) return [];
  const currentTabIds = useTabsStore.getState().tabs.map((tab) => tab.id);
  if (!(await confirmDiscardRemoteEditors(currentTabIds))) return [];
  const ids = useTabsStore.getState().launchSet(sessions, layout);
  useMultiExecStore.getState().setGroups([]);
  return ids;
}

/**
 * Switch mirrored input on or off from the keyboard. Switching it on resumes
 * the terminals that were mirroring last, and for a first press falls back to
 * the sessions on screen — the ones visibly receiving the keystrokes.
 */
export function toggleMultiExec(): boolean {
  const { tabs, root, zoomedPaneId } = useTabsStore.getState();
  const connected = tabs.filter(isMultiExecTarget).map((tab) => tab.id);
  const onScreen = visibleTabIds(root, zoomedPaneId);
  if (useMultiExecStore.getState().toggleMirroring(connected, onScreen)) return true;
  showToast(
    'info',
    connected.length < 2
      ? 'Connect at least two sessions to mirror input.'
      : 'Pick the terminals to mirror input into from the multi-exec control.',
  );
  return true;
}

/** Replace every remote connection in this window after warning about live sessions. */
export async function requestForceReconnectAll(): Promise<boolean> {
  const state = useTabsStore.getState();
  const remoteSessions = state.tabs.filter(isRemoteSessionTab);
  if (!remoteSessions.length) return false;
  const live = remoteSessions.filter((tab) => tab.status !== 'closed');
  const liveCount = live.length;
  const hasShell = live.some((tab) => tab.profile.kind === 'ssh' && !tab.tool && !isRexTab(tab));
  const confirmed = await confirmAction({
    title: `Force reconnect ${remoteSessions.length} remote session${remoteSessions.length === 1 ? '' : 's'}?`,
    description: liveCount
      ? `This replaces ${liveCount} live or connecting session${liveCount === 1 ? '' : 's'} in the same tabs.` +
        (hasShell ? ' Programs in ordinary SSH shells may stop.' : '')
      : 'This starts fresh connections for every remote tab.',
    confirmLabel: 'Force reconnect all',
    destructive: liveCount > 0,
  });
  if (
    !confirmed ||
    !(await confirmDiscardRemoteEditors(remoteSessions.map((tab) => tab.id)))
  ) {
    return false;
  }
  useTabsStore.getState().forceReconnectAll();
  showToast(
    'info',
    `Reconnecting ${remoteSessions.length} remote session${remoteSessions.length === 1 ? '' : 's'}…`,
  );
  return true;
}

/** Replace one remote session's connection, warning first when it is live. */
export async function requestForceReconnect(tabId: string): Promise<boolean> {
  const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
  if (!tab || !isRemoteSessionTab(tab)) return false;
  if (tab.status !== 'closed') {
    const protocol = connectionProtocol(tab.profile);
    const confirmed = await confirmAction({
      title: `Force reconnect ${tabTitle(tab)}?`,
      description: protocol
        ? `This replaces the current ${protocol} connection in the same tab.`
        : 'This starts a fresh connection in the same tab. Programs in an ordinary SSH shell may stop.',
      confirmLabel: 'Force reconnect',
      destructive: true,
    });
    if (!confirmed) return false;
  }
  if (!(await confirmDiscardRemoteEditors([tabId]))) return false;
  useTabsStore.getState().forceReconnect(tabId);
  return true;
}

/**
 * Ask where to log a live terminal session, offering a free name from the log
 * file settings, then start writing it there.
 */
export async function requestLogSessionToFile(tabId: string): Promise<boolean> {
  const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
  if (!tab?.profile || tab.tool || !isTerminalProfile(tab.profile)) return false;
  let suggested: string;
  try {
    ({ path: suggested } = await apiFetch<{ path: string }>(
      '/api/session-history/log-files/suggest',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profile: tab.profile, title: tab.title }),
      },
    ));
  } catch (err) {
    showErrorToast(err);
    return false;
  }
  const file = window.muxusDesktop
    ? await window.muxusDesktop.selectLogFile(suggested)
    : await promptForText({
        title: 'Log session to file',
        description:
          'The session is written to this file as it runs. An existing file is added to, not replaced.',
        label: 'Log file',
        initialValue: suggested,
        confirmLabel: 'Start logging',
        validate: (value) =>
          isAbsolutePath(value.trim())
            ? null
            : 'Enter the full path, starting at the root folder or drive.',
      });
  if (!file) return false;
  if (!terminalHandle(tabId)?.setLogging({ logToFile: true, logFilePath: file.trim() })) {
    showToast('error', 'The session is no longer connected.');
    return false;
  }
  return true;
}

function isAbsolutePath(value: string): boolean {
  return /^(\/|\\\\|[a-zA-Z]:[\\/])/.test(value);
}

/** Open a tab that is called and colored like another one. A split of it starts its shell in `startFolder`. */
function openLike(tab: TerminalTab, profile: SessionProfile, startFolder?: string): void {
  const { open, update } = useTabsStore.getState();
  const id = open(profile, tab.title, startFolder);
  if (tab.color || tab.autoTitle !== undefined) update(id, { color: tab.color, autoTitle: tab.autoTitle });
}

/** Duplicate an open tab (same profile, fresh session). */
export function duplicateTab(tabId: string): boolean {
  const tab = useTabsStore.getState().tabs.find((t) => t.id === tabId);
  if (!tab?.profile || tab.tool === 'new' || (tab.status !== 'closed' && !canReopen(tab.profile))) return false;
  if (tab.tool) {
    useTabsStore.getState().openPane({ profile: tab.profile, title: tab.title, color: tab.color }, tab.tool);
    return true;
  }
  if (showsRexTerminal(tab)) {
    // The same terminal twice would only mirror itself: a new one in its session.
    void rexSiblingProfile(tab).then((profile) => {
      if (!profile) return;
      openLike(tab, profile);
    });
    return true;
  }
  openLike(tab, tab.profile);
  return true;
}

/** Whether a split of this tab opens its session again, with nothing to ask. */
export function splitCopiesSession(tab: TerminalTab | undefined, inherits: boolean): boolean {
  return inherits && !!tab?.profile && !tab.tool && canReopen(tab.profile);
}

/**
 * A pane beside a tab of the single strip, on the side asked for: its session
 * again where that can be copied, else the pane that asks what it should show.
 */
export function splitBeside(source: TerminalTab | undefined, direction: PaneDirection): void {
  if (source && splitCopiesSession(source, usePrefsStore.getState().splitInheritsSession)) {
    void splitSession(source, direction);
  } else choosePane({ source: source?.id, direction });
}

/**
 * Split the row of tabs beside a tab: its session again in a new tab view,
 * where that can be copied, else a tab there that asks what to open.
 */
export function splitTabView(source: TerminalTab | undefined): void {
  if (source && splitCopiesSession(source, usePrefsStore.getState().splitInheritsSession)) {
    void splitSessionToTabView(source);
  } else chooseInTabView();
}

/** Split the pane a tab is shown in, from a menu of the tab or of what it shows. */
export function splitTabPane(tabId: string, direction: PaneDirection): boolean {
  const state = useTabsStore.getState();
  const tab = state.tabs.find((item) => item.id === tabId);
  if (!tab) return false;
  if (state.groups) {
    splitBeside(tab, direction);
    return true;
  }
  // A pane with a strip of its own splits around the tab it shows.
  state.activate(tab.id);
  return splitActivePane(direction);
}

/**
 * Split the focused pane and, unless the user opted out, carry the current
 * session into it — the tmux reflex of "same box, one more pane". Panes with
 * nothing to copy open the session chooser instead.
 */
export function splitActivePane(direction: PaneDirection): boolean {
  const state = useTabsStore.getState();
  const source = state.tabs.find((tab) => tab.id === state.activeId);
  const paneId = state.activePaneId;
  if (state.groups) {
    splitBeside(source, direction);
    return true;
  }
  if (!state.split(paneId, direction)) return false;
  if (
    usePrefsStore.getState().splitInheritsSession &&
    source?.profile &&
    !source.tool &&
    canReopen(source.profile)
  ) {
    if (showsRexTerminal(source)) {
      // The server splits the terminal the way the pane was split, and the new half opens here.
      const pane = useTabsStore.getState().activePaneId;
      void rexSiblingProfile(source, direction).then((profile) => {
        const store = useTabsStore.getState();
        if (!profile || !findPane(store.root, pane)) return;
        store.focusPane(pane);
        openLike(source, profile);
      });
      return true;
    }
    openLike(source, source.profile, splitFolder(source));
  }
  return true;
}

/** Lay out the window's open tabs again, with the keyboard back in the focused tab. */
export function arrangeOpenTabs(layout: TabArrangement): boolean {
  if (!useTabsStore.getState().arrangeTabs(layout)) return false;
  // Gathering tabs can move the terminal within the page, which drops its focus.
  focusActiveTab();
  return true;
}

/** Close the focused pane, or the tab when the canvas has a single pane. */
export function requestCloseActivePane(): boolean {
  const { root, activePaneId, activeId } = useTabsStore.getState();
  if (root.type === 'pane') {
    if (!activeId) return false;
    void requestCloseTabs([activeId]);
    return true;
  }
  void requestClosePane(activePaneId);
  return true;
}

/** Open the tab's profile as a fresh session in a separate app window. */
export function openTabInNewWindow(tabId: string): void {
  const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
  if (!tab?.profile) return;
  openAppWindow({
    kind: 'session',
    profile: tab.profile,
    title: tab.title,
    ...(tab.autoTitle !== undefined ? { autoTitle: tab.autoTitle } : {}),
    ...(tab.color ? { color: tab.color } : {}),
  });
}

/** Open a new window which claims the existing tab instead of redialing it. */
export function moveTabToNewWindow(tabId: string): void {
  const tab = useTabsStore.getState().tabs.find((candidate) => candidate.id === tabId);
  if (!tab) return;
  const transferId = createTabTransferId();
  void import('./tab-transfer.js').then((module) =>
    module.registerTabTransferSource(transferId, tabId),
  );
  // Keep the native/web window open inside the original user gesture. The
  // destination retries its claim while the lazily loaded source registers.
  openTabTransferInNewWindow(transferId, tabTitle(tab));
}

/** Finish a drag outside this renderer by opening a destination for its token. */
export function openTabTransferInNewWindow(transferId: string, title: string): void {
  openAppWindow({ kind: 'tab-transfer', transferId, title });
}

/** Detach a drag using native cursor bounds on desktop and DOM bounds on the web. */
export function detachTabToNewWindow(
  transferId: string,
  title: string,
  event: Pick<DragEvent, 'dataTransfer' | 'screenX' | 'screenY'>,
): void {
  const launch = { kind: 'tab-transfer' as const, transferId, title };
  if (window.muxusDesktop) {
    void window.muxusDesktop.detachTab(launch);
    return;
  }
  if (shouldDetachTabDrag(event)) openAppWindow(launch);
}

/** Open a listed host as a fresh SSH session in a separate app window. */
export function openHostInNewWindow(host: SshHostEntry): void {
  openAppWindow({
    kind: 'session',
    profile: { kind: 'ssh', target: host.alias },
    title: host.metadata?.displayName ?? host.alias,
    ...(host.metadata?.color ? { color: host.metadata.color } : {}),
  });
}

export function openSavedHostInNewWindow(host: SavedHostProfile): void {
  if (host.profile.kind === 'web' && !webTabsAvailable()) {
    openWebHostInBrowser(host);
    return;
  }
  openAppWindow({
    kind: 'session',
    profile: { ...host.profile, profileId: host.id },
    title: savedHostDisplayName(host),
    ...(host.metadata.color ? { color: host.metadata.color } : {}),
  });
}

export function openManagedHostInNewWindow(host: ManagedHost): void {
  if (host.kind === 'wsl') {
    openAppWindow({ kind: 'session', ...localShellSession(host.entry.launcher) });
  } else if (host.kind === 'ssh') openHostInNewWindow(host.entry);
  else openSavedHostInNewWindow(host.entry);
}

/**
 * The pref-gated "this ends a live session" question, shared by tab and pane
 * closes. Returns false when the user backs out.
 */
async function confirmEndingLiveSessions(
  targets: string[],
  title: string,
): Promise<boolean> {
  // A Rex or tmux tab only detaches: its terminal keeps running on the server.
  const live = useTabsStore
    .getState()
    .tabs.filter(
      (tab) =>
        targets.includes(tab.id) &&
        !tab.tool &&
        tab.status === 'connected' &&
        !isRexTab(tab) &&
        // A page closes like a browser tab: nothing ends that it does not keep itself.
        tab.profile?.kind !== 'web',
    );
  const connections = live.filter(disconnectsOnClose);
  const shells = live.length - connections.length;
  const prefs = usePrefsStore.getState();
  const askBeforeEnd = shells > 0 && prefs.confirmCloseConnected;
  const askBeforeDisconnect = connections.length > 0 && prefs.confirmDisconnectOnClose;
  if (!askBeforeEnd && !askBeforeDisconnect) return true;

  const single = targets.length === 1 ? connections[0] : undefined;
  const profile = single?.profile;
  let description: string;
  if (single && profile && profile.kind !== 'ssh' && profile.kind !== 'local' && profile.kind !== 'web') {
    const address = profile.kind === 'serial' ? profile.path : `${profile.host}:${profile.port}`;
    title = `Disconnect from “${tabTitle(single)}”?`;
    description = `${connectionProtocol(profile)} · ${address}`;
  } else if (targets.length === 1) {
    description = `This ends the terminal in “${tabTitle(live[0]!)}”.`;
  } else {
    const effects = [];
    if (shells) effects.push(`end ${shells} terminal${shells === 1 ? '' : 's'}`);
    if (connections.length) effects.push(`disconnect ${connections.length} session${connections.length === 1 ? '' : 's'}`);
    description = `This will ${effects.join(' and ')}.`;
  }
  return confirmAction({
    title,
    description,
    confirmLabel: single ? 'Disconnect' : 'Close',
    destructive: shells > 0,
    compact: true,
    // A mixed close should never change both defaults with a single checkbox.
    checkbox: shells && connections.length
      ? undefined
      : {
          label: 'Don’t ask again',
          onChecked: () => prefs.set(shells ? { confirmCloseConnected: false } : { confirmDisconnectOnClose: false }),
        },
  });
}

/** Only the × on a live terminal uses this preference. Bulk closes and shortcuts detach. */
export function requestCloseTabTerminal(tab: TerminalTab): Promise<void> {
  if (!canEndTabTerminal(tab)) return requestCloseTabs([tab.id]);
  const title = memberName(tab, useTabsStore.getState().tabs);
  return closeKeptTab(tab, title, usePrefsStore.getState().keptTabCloseAction);
}

/**
 * Close tabs, asking first when any of them still has unsaved files or
 * a live session (the latter is pref-gated). `unattended` is for a tab that
 * closes by itself: whoever types elsewhere goes on typing there.
 */
export async function requestCloseTabs(
  tabIds: string[],
  { unattended = false }: { unattended?: boolean } = {},
): Promise<void> {
  const targets = tabIds.filter((id) =>
    useTabsStore.getState().tabs.some((tab) => tab.id === id),
  );
  if (targets.length === 0) return;
  if (!(await confirmDiscardRemoteEditors(targets))) return;
  const title =
    targets.length === 1 ? 'Close this tab?' : `Close ${targets.length} tabs?`;
  if (!(await confirmEndingLiveSessions(targets, title))) return;
  const { close } = useTabsStore.getState();
  const closeAll = () => targets.forEach((id) => close(id));
  if (unattended) comeToFront('unattended', closeAll);
  else closeAll();
}

/**
 * Close a split pane and every tab it contains. Live sessions use the same
 * preference-gated confirmation as individual tab closes.
 */
export async function requestClosePane(paneId: string): Promise<void> {
  const { root, tabs } = useTabsStore.getState();
  if (root.type === 'pane' || !findPane(root, paneId)) return;
  const targets = tabs.filter((tab) => tab.paneId === paneId).map((tab) => tab.id);
  if (!(await confirmDiscardRemoteEditors(targets))) return;
  if (!(await confirmEndingLiveSessions(targets, 'Close this pane?'))) return;
  useTabsStore.getState().closePane(paneId);
}

/**
 * Whether omnibox input can be dialed directly: "[user@]host[:port]" with a
 * plausible host part. Deliberately permissive — any single word could be a
 * resolvable hostname or config alias.
 */
export function isQuickConnectTarget(input: string): boolean {
  const s = input.trim();
  if (!s || /\s/.test(s)) return false;
  const at = s.lastIndexOf('@');
  const user = at > 0 ? s.slice(0, at) : undefined;
  const rest = at > 0 ? s.slice(at + 1) : s;
  if (at === 0 || user === '') return false;
  const m = /^([^:]+)(?::(\d+))?$/.exec(rest);
  if (!m || !m[1]) return false;
  if (m[2] !== undefined) {
    const port = Number(m[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}
