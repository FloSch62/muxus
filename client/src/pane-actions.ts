import { isDesktopProfile, isManagementProfile, SESSION_SERVERS, type PaneTool, type SessionProfile } from '@muxus/shared';
import {
  isEmptyTab, isOnScreen, tabViewOf, useTabsStore, type PaneDirection, type TerminalTab,
} from './state/tabs.js';
import { panesInOrder } from './state/workspace-layout.js';
import { canAddTabView, type TabView } from './state/tab-views.js';
import { groupKey, groupMates, keptSession, targetKey } from './state/tab-groups.js';
import { canEndTabTerminal, rexSiblingProfile, sessionServersOf } from './rex-sessions.js';
import { HOST_KIND_LABELS } from './hosts-table.js';
import type { EnvironmentStatus } from './state/environments.js';
import type { KeptTabCloseAction, NewTerminalKind } from './state/prefs.js';
import type { RexHostRecord } from './state/rex-hosts.js';
import { automaticTitle, tabFolder, tabTitle } from './tab-titles.js';

export { toolNames } from './tab-titles.js';

/** What a tab that is not a shell speaks: RDP, Telnet, Web. */
export function connectionProtocol(profile: SessionProfile | null): string | undefined {
  if (!profile || profile.kind === 'local' || profile.kind === 'ssh') return undefined;
  return HOST_KIND_LABELS[profile.kind];
}

function connectionViewName(profile: SessionProfile): string | undefined {
  if (isDesktopProfile(profile)) return 'Desktop';
  if (isManagementProfile(profile)) return 'Workbench';
  if (profile.kind === 'serial' || profile.kind === 'telnet') return 'Console';
  if (profile.kind === 'web') return 'Page';
  return undefined;
}

/**
 * Desktops, management sessions and device consoles disconnect when their tab
 * closes. A web page does not: it closes like a browser tab.
 */
export function disconnectsOnClose(tab: TerminalTab): boolean {
  return (
    tab.status === 'connected' && !tab.tool && !!connectionProtocol(tab.profile) && tab.profile?.kind !== 'web'
  );
}

export function closeButtonLabel(tab: TerminalTab, action: KeptTabCloseAction, tabs: readonly TerminalTab[]) {
  if (canEndTabTerminal(tab)) {
    const title = memberName(tab, tabs);
    if (action === 'detach') return `Detach “${title}”`;
    if (action === 'end') return `End terminal “${title}”`;
    return `Detach or end “${title}”…`;
  }
  if (disconnectsOnClose(tab)) return `Disconnect ${connectionProtocol(tab.profile)} and close “${tabTitle(tab)}”`;
  return `Close ${tabTitle(tab)}`;
}

export function targetName(tab: TerminalTab) {
  const profile = tab.profile;
  if (!profile) return tab.title;
  if (profile.kind === 'local') return 'This computer';
  if (profile.kind === 'ssh' && keptSession(profile)) return profile.target;
  return automaticTitle(tab);
}

/** Whether a tab wears its host's name, rather than one from a program, a person or a kept session. */
export function namedByHost(tab: TerminalTab): boolean {
  return (
    !!tab.profile &&
    tab.profile.kind !== 'local' &&
    !tab.tool &&
    !keptSession(tab.profile) &&
    tabTitle(tab) === tab.title &&
    tab.autoTitle === undefined
  );
}

export function groupName(tab: TerminalTab) {
  const kept = keptSession(tab.profile);
  const session = kept?.name ?? kept?.session;
  if (!session) return targetName(tab);
  return tab.profile?.kind === 'ssh' ? session + ' · ' + targetName(tab) : session;
}

export function memberName(tab: TerminalTab, tabs?: readonly TerminalTab[]) {
  const name = memberTitle(tab);
  if (!tabs || tab.autoTitle !== undefined) return name;
  const key = groupKey(tab);
  const matches = tabs.filter((other) => groupKey(other) === key && memberTitle(other) === name);
  return matches.length > 1 ? name + ' ' + (matches.findIndex((item) => item.id === tab.id) + 1) : name;
}

function memberTitle(tab: TerminalTab) {
  const name = tabTitle(tab);
  if (tab.autoTitle !== undefined || !tab.profile) return name;
  if (tab.tool) return name;
  const view = connectionViewName(tab.profile);
  if (view) return tab.programTitle || view;
  const kept = keptSession(tab.profile);
  if (kept) {
    const parts = name.split(' · ');
    return parts.length > (tab.profile.kind === 'ssh' ? 2 : 1) ? parts[1]! : 'Terminal';
  }
  return (
    tab.programTitle ||
    (tab.profile.kind === 'local' ? tab.profile.shell?.split(/[\\/]/).pop() : undefined) ||
    'Terminal'
  );
}

export function hostProfile(profile: SessionProfile): SessionProfile {
  if (profile.kind === 'local') return { kind: 'local' };
  if (profile.kind !== 'ssh') return profile;
  const { environment: _environment, ...host } = profile;
  return host;
}

/** Before the first SSH connection either server can be requested explicitly. Only a detected server can be the default. */
export function paneSessionOptions(
  profile: SessionProfile | undefined,
  record: RexHostRecord | undefined,
  status: EnvironmentStatus | undefined,
  preferred: NewTerminalKind,
) {
  const shell = profile?.kind === 'ssh' || profile?.kind === 'local';
  const eligible = shell && !profile.environment && status !== 'unsupported';
  const detected = eligible ? sessionServersOf(record) : [];
  const unprobed = eligible && profile.kind === 'ssh' && !record && status !== 'ready';
  return {
    servers: unprobed ? SESSION_SERVERS : detected,
    defaultServer: detected.find((kind) => kind === preferred),
  };
}

export interface PaneRequest {
  /** The tab to add the pane beside. Without one, the choice gets a tab of its own. */
  source?: string;
  direction?: PaneDirection;
}

/**
 * Open the pane that asks what it should show. Beside a session it is a pane
 * on that side of it, and a host has one such pane at a time; otherwise it is
 * the window's "New tab".
 */
export function choosePane({ source, direction = 'right' }: PaneRequest): void {
  const state = useTabsStore.getState();
  const from = state.tabs.find((tab) => tab.id === source);
  if (from?.profile && state.groups) {
    const asking = groupMates(from, state.tabs).find((tab) => tab.tool === 'new');
    // One that is already asking comes beside this tab, wherever it was left.
    if (asking && !isOnScreen(state, asking.id)) state.showBeside(asking.id, direction, from.id);
    else if (asking) state.activate(asking.id);
    else {
      state.openNewPane(
        { profile: hostProfile(from.profile), title: targetName(from), color: from.color },
        from.id,
        direction,
      );
    }
    return;
  }
  // Each tab view has a "New tab" of its own: the one of the view in focus answers.
  const empty = state.tabs.find(
    (tab) => isEmptyTab(tab) && (!state.groups || tabViewOf(state, tab.id)?.id === state.viewId),
  );
  if (empty) state.activate(empty.id);
  else state.openEmpty();
}

/**
 * Split the row of tabs: a new tab view on the right of the one in focus,
 * with a tab that asks what to open. The tab view it comes from stays as it is.
 */
export function chooseInTabView(): string | undefined {
  const state = useTabsStore.getState();
  return canAddTabView(state) ? state.openEmpty({ side: 'right', beside: state.viewId }) : undefined;
}

/** The tools a host's panes can show. Without file access only the ones that need none. */
export function toolsOf(profile: SessionProfile, noFiles = false): Exclude<PaneTool, 'new'>[] {
  if (profile.kind !== 'ssh' && profile.kind !== 'local') return [];
  const list: Exclude<PaneTool, 'new'>[] = [];
  if (!noFiles) list.push('files');
  if (profile.kind === 'ssh') list.push('ports');
  if (!noFiles) list.push('git', 'workloads', 'stats');
  return list;
}

/**
 * Index tabs once for the new pane's host list. Prefer the first hidden tab
 * over an already visible one. A busy serial port always wins, even for
 * another saved profile on the same device or with independent strips.
 */
export function openPaneTargets(tabs: readonly TerminalTab[], views: readonly TabView[], grouped: boolean) {
  const busyPorts = new Map<string, string>();
  const byGroup = new Map<string, string>();
  const visible = new Set(views.flatMap((view) => panesInOrder(view.stage).map((pane) => pane.id)));
  for (const tab of tabs) {
    const profile = tab.profile;
    if (!profile) continue;
    if (profile.kind === 'serial' && tab.status !== 'closed' && !busyPorts.has(profile.path)) {
      busyPorts.set(profile.path, tab.id);
    }
    if (!grouped) continue;
    const key = groupKey(tab);
    const first = byGroup.get(key);
    if (first === undefined || (visible.has(first) && !visible.has(tab.id))) byGroup.set(key, tab.id);
  }
  return (profile: SessionProfile): string | undefined =>
    (profile.kind === 'serial' ? busyPorts.get(profile.path) : undefined) ?? byGroup.get(targetKey(profile));
}

/** A serial console holds its port exclusively. Other profiles can open a second connection. */
export function canReopen(profile: SessionProfile): boolean {
  return profile.kind !== 'serial';
}

/**
 * The folder a shell split from a tab's terminal starts in: the one that
 * terminal is in, as its shell names it. Nothing for a shell that never said
 * where it is, and for a container, pod or console. A terminal that Rex or
 * tmux keeps is split by its server, which knows the folder itself.
 */
export function splitFolder(tab: TerminalTab): string | undefined {
  const profile = tab.profile;
  if (tab.tool || !profile || (profile.kind !== 'ssh' && profile.kind !== 'local') || profile.environment) {
    return undefined;
  }
  return tabFolder(tab);
}

/** What a split of a tab's terminal opens: its session again, with a shell in the same folder. */
function splitEntry(tab: TerminalTab, profile: SessionProfile) {
  const startFolder = splitFolder(tab);
  return {
    profile,
    color: tab.color,
    title: tab.tool ? targetName(tab) : automaticTitle(tab),
    ...(startFolder ? { startFolder } : {}),
  };
}

/**
 * Split the row of tabs beside a tab: another terminal of its session, in a
 * new tab view on the right of its own.
 */
export async function splitSessionToTabView(tab: TerminalTab) {
  if (!tab.profile || !canReopen(tab.profile)) return;
  const profile = keptSession(tab.profile) ? await rexSiblingProfile(tab, undefined, true) : tab.profile;
  const store = useTabsStore.getState;
  const view = tabViewOf(store(), tab.id);
  if (!profile || !view || !canAddTabView(store())) return;
  // The new tab view opens with a tab that asks what to show, which the terminal takes the place of.
  const asking = store().openEmpty({ side: 'right', beside: view.id });
  store().openPane(splitEntry(tab, profile), undefined, undefined, asking);
}

/** Another terminal of the tab's session beside it, or in the pane `replaceId` that was asking. */
export async function splitSession(tab: TerminalTab, direction: PaneDirection, replaceId?: string) {
  if (!tab.profile || !canReopen(tab.profile)) return;
  const kept = keptSession(tab.profile);
  const profile = kept ? await rexSiblingProfile(tab, direction) : tab.profile;
  const state = useTabsStore.getState();
  if (!profile || !state.tabs.some((item) => item.id === tab.id)) return;
  state.openPane(splitEntry(tab, profile), undefined, { source: tab.id, direction }, replaceId);
}

export function openTool(
  profile: SessionProfile,
  tool: PaneTool,
  title: string,
  color?: string,
  from?: { source: string; direction?: PaneDirection },
  replaceId?: string,
) {
  const state = useTabsStore.getState();
  const split = from?.direction ? { source: from.source, direction: from.direction } : undefined;
  const host = hostProfile(profile);
  const same = state.tabs.filter((item) => item.profile && targetKey(item.profile) === targetKey(host));
  const existing = same.find((item) => item.tool === tool);
  if (existing && (!split || tool === 'ports' || tool === 'stats' || tool === 'workloads')) {
    if (replaceId) {
      if (state.groups) state.showInPlace(existing.id, replaceId);
      state.close(replaceId);
    } else if (split && split.source !== existing.id && state.groups && !isOnScreen(state, existing.id)) {
      state.showBeside(existing.id, split.direction, split.source);
    }
    state.activate(existing.id);
    return;
  }
  const source = same.find((item) => item.id === from?.source) ?? same.find((item) => item.terminalCwd);
  const id = state.openPane({ profile: host, title, color }, tool, split, replaceId);
  const cwd = source?.terminalCwd ?? source?.sftpPlace?.path;
  if (cwd || tool === 'git') state.update(id, { terminalCwd: cwd ?? '.' });
}
