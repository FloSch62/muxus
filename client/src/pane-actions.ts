import { isDesktopProfile, isManagementProfile, type PaneTool, type SessionProfile } from '@muxus/shared';
import { create } from 'zustand';
import { useTabsStore, type PaneDirection, type TerminalTab } from './state/tabs.js';
import { groupKey, groupOf, keptSession, targetKey } from './state/tab-groups.js';
import { canEndTabTerminal, rexSiblingProfile } from './rex-sessions.js';
import { HOST_KIND_LABELS } from './hosts-table.js';
import type { KeptTabCloseAction } from './state/prefs.js';
import { automaticTitle, tabTitle } from './tab-titles.js';

export { toolName } from './tab-titles.js';

/** Desktops, management sessions and device consoles disconnect when their tab closes. */
export function connectionProtocol(profile: SessionProfile | null): string | undefined {
  if (!profile || profile.kind === 'local' || profile.kind === 'ssh') return undefined;
  return HOST_KIND_LABELS[profile.kind];
}

function connectionViewName(profile: SessionProfile): string | undefined {
  if (isDesktopProfile(profile)) return 'Desktop';
  if (isManagementProfile(profile)) return 'Workbench';
  if (profile.kind === 'serial' || profile.kind === 'telnet') return 'Console';
  return undefined;
}

export function disconnectsOnClose(tab: TerminalTab): boolean {
  return tab.status === 'connected' && !tab.tool && !!connectionProtocol(tab.profile);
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
  if (profile.kind === 'local') return 'Local';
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

export interface PaneRequest {
  source?: string;
  direction?: PaneDirection;
  other?: boolean;
}
export const usePaneRequest = create<{ request: PaneRequest | null }>(() => ({ request: null }));
export function choosePane(request: PaneRequest | null) {
  usePaneRequest.setState({ request });
}

/** A serial console holds its port exclusively. Other profiles can open a second connection. */
export function canReopen(profile: SessionProfile): boolean {
  return profile.kind !== 'serial';
}

export async function splitSession(tab: TerminalTab, direction: PaneDirection) {
  if (!tab.profile || !canReopen(tab.profile)) return;
  const kept = keptSession(tab.profile);
  const profile = kept ? await rexSiblingProfile(tab, direction) : tab.profile;
  const state = useTabsStore.getState();
  if (!profile || !state.tabs.some((item) => item.id === tab.id)) return;
  state.openPane(
    { profile, color: tab.color, title: tab.tool ? targetName(tab) : automaticTitle(tab) },
    undefined,
    { source: tab.id, direction },
  );
}

export function openTool(
  profile: SessionProfile,
  tool: PaneTool,
  title: string,
  color?: string,
  split?: { source: string; direction: PaneDirection },
  replaceId?: string,
) {
  const state = useTabsStore.getState();
  const host = hostProfile(profile);
  const same = state.tabs.filter((item) => item.profile && targetKey(item.profile) === targetKey(host));
  const existing = same.find((item) => item.tool === tool);
  if (existing && (!split || tool === 'ports' || tool === 'stats' || tool === 'workloads')) {
    if (replaceId) state.close(replaceId);
    const group = state.groups && groupOf(state.groups, existing.paneId);
    if (split && split.source !== existing.id && group) {
      const source = state.tabs.find((item) => item.id === split.source);
      if (source && state.groups && groupOf(state.groups, source.paneId) === group) {
        state.activate(existing.id, { showSplits: true });
        return;
      }
      state.showBeside(existing.id, split.direction, split.source);
    }
    state.activate(existing.id);
    return;
  }
  const source = same.find((item) => item.id === split?.source) ?? same.find((item) => item.terminalCwd);
  const id = state.openPane({ profile: host, title, color }, tool, split, replaceId);
  const cwd = source?.terminalCwd ?? source?.sftpPlace?.path;
  if (cwd || tool === 'git') state.update(id, { terminalCwd: cwd ?? '.' });
}
