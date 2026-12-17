import { isDesktopProfile, isManagementProfile, SESSION_SERVERS, type PaneTool, type SessionProfile } from '@muxus/shared';
import { isEmptyTab, isKeptTab, isOnScreen, useTabsStore, type PaneDirection, type TerminalTab } from './state/tabs.js';
import { groupKey, groupMates, keptSession, targetKey } from './state/tab-groups.js';
import { canEndTabTerminal, rexSiblingProfile, sessionServersOf } from './rex-sessions.js';
import { HOST_KIND_LABELS } from './hosts-table.js';
import type { EnvironmentStatus } from './state/environments.js';
import type { KeptTabCloseAction, NewTerminalKind } from './state/prefs.js';
import type { RexHostRecord } from './state/rex-hosts.js';
import { automaticTitle, tabTitle } from './tab-titles.js';

export { toolName } from './tab-titles.js';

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
  const empty = state.tabs.find(isEmptyTab);
  if (empty) state.activate(empty.id);
  else state.openEmpty();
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

/** A serial console holds its port exclusively. Other profiles can open a second connection. */
export function canReopen(profile: SessionProfile): boolean {
  return profile.kind !== 'serial';
}

/** Another terminal of the tab's session beside it, or in the pane `replaceId` that was asking. */
export async function splitSession(tab: TerminalTab, direction: PaneDirection, replaceId?: string) {
  if (!tab.profile || !canReopen(tab.profile)) return;
  const kept = keptSession(tab.profile);
  const profile = kept ? await rexSiblingProfile(tab, direction) : tab.profile;
  const state = useTabsStore.getState();
  if (!profile || !state.tabs.some((item) => item.id === tab.id)) return;
  state.openPane(
    { profile, color: tab.color, title: tab.tool ? targetName(tab) : automaticTitle(tab) },
    undefined,
    { source: tab.id, direction },
    replaceId,
  );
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
    } else if (split && split.source !== existing.id && state.groups
      // On the side kept in view it is in sight already, or is with the next line.
      && !isOnScreen(state, existing.id) && !isKeptTab(state, existing.id)) {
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
