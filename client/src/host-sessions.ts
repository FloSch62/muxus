import type { SessionTab, TerminalTab } from './state/tabs.js';
import { tabWslDistribution, wslHostKey } from './wsl-hosts.js';

/**
 * The sidebar host a tab was opened from, keyed like managedHostKey. The
 * shells of this computer and ad-hoc remote sessions without a saved profile
 * belong to no host.
 */
export function tabHostKey(tab: TerminalTab): string | undefined {
  const profile = tab.profile;
  // A pane that still asks what to show is no session of its host yet.
  if (!profile || tab.tool === 'new') return undefined;
  if (profile.kind === 'local') {
    const distribution = tabWslDistribution(tab);
    return distribution ? wslHostKey(distribution) : undefined;
  }
  if (profile.profileId) return `profile:${profile.profileId}`;
  return profile.kind === 'ssh' ? `ssh:${profile.target}` : undefined;
}

/**
 * Every tab opened from one sidebar host, of the tabs in the window-wide
 * order the tab numbers follow — live, connecting and ended alike, since an
 * ended tab is still somewhere to jump back to.
 */
export function hostSessionTabs(ordered: readonly TerminalTab[], hostKey: string): SessionTab[] {
  return ordered.filter((tab): tab is SessionTab => tabHostKey(tab) === hostKey);
}

/** The tabs that opening the host leads to: its sessions, but not a file browser or another tool beside them. */
export function tabsToOpen(ordered: readonly TerminalTab[], hostKey: string): SessionTab[] {
  return hostSessionTabs(ordered, hostKey).filter((tab) => !tab.tool);
}
