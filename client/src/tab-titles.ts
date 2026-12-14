import { listedHostFor, type PaneTool, type SessionProfile, type SshHostEntry } from '@muxus/shared';
import type { TerminalTab } from './state/tabs.js';

/*
 * What a tab is called. Its `title` is the name it has for good: the one
 * Muxus gave it, or the one the person gave it, in which case `autoTitle`
 * holds the name Muxus would give it meanwhile. `programTitle` is the name
 * the far end gave a session that was opened by its address; it is shown in
 * place of the address and written down nowhere.
 */

export const toolNames: Record<PaneTool, string> = {
  files: 'SFTP', ports: 'Port forwarding', git: 'Source control', workloads: 'Workloads', stats: 'Host monitor',
  new: 'New pane',
};

export function toolName(tool: PaneTool, local: boolean) {
  return local && tool === 'files' ? 'Files' : toolNames[tool];
}

type TabNames = Pick<TerminalTab, 'title' | 'autoTitle' | 'programTitle' | 'tool'> & Partial<Pick<TerminalTab, 'profile'>>;

/** What a tab is called on screen. */
export function tabTitle(tab: TabNames): string {
  if (tab.autoTitle !== undefined) return tab.title;
  if (tab.tool) return toolName(tab.tool, tab.profile?.kind === 'local');
  return tab.programTitle ?? tab.title;
}

/** What a tab is called, and the address it was opened by where the far end named it. */
export function tabTitleHint(tab: TabNames): string {
  const shown = tabTitle(tab);
  return shown === tab.title ? shown : `${shown} · ${tab.title}`;
}

/** The name Muxus gives a tab, whether or not the person gave it another. */
export function automaticTitle(tab: TabNames): string {
  return tab.autoTitle ?? tab.title;
}

/** Give a tab a new name of Muxus's own; a name the person gave it stays. */
export function automaticTitlePatch(tab: TabNames, title: string): { title: string } | { autoTitle: string } {
  return tab.autoTitle === undefined ? { title } : { autoTitle: title };
}

/**
 * The person names a tab. An empty name takes theirs away again, and leaving
 * the name on screen as it was changes nothing.
 */
export function renamePatch(
  tab: TabNames,
  name: string,
): { title: string; autoTitle: string | undefined } | undefined {
  const wanted = name.trim();
  if (wanted === '') {
    return tab.autoTitle === undefined ? undefined : { title: tab.autoTitle, autoTitle: undefined };
  }
  if (wanted === tabTitle(tab)) return undefined;
  return { title: wanted, autoTitle: automaticTitle(tab) };
}

const DEFAULT_TELNET_PORT = 23;

/** The title of a tab opened by its address, as links and quick connect name it. */
export function addressTitle(profile: Extract<SessionProfile, { kind: 'ssh' | 'telnet' }>): string {
  if (profile.kind === 'ssh') return profile.target;
  const host = profile.host.includes(':') ? `[${profile.host}]` : profile.host;
  return profile.port === DEFAULT_TELNET_PORT ? host : `${host}:${profile.port}`;
}

/**
 * Whether a tab takes a name from the far end: a Telnet or SSH session opened
 * by its address, which is all it is called. Saved hosts and aliases of the
 * OpenSSH configuration have a name already, and the server that keeps a Rex
 * or tmux session tells what its terminals are called. `sshHosts` is
 * undefined while an alias cannot be told from an address yet.
 */
export function takesProgramTitle(
  tab: Pick<TerminalTab, 'profile'> & TabNames,
  sshHosts: readonly Pick<SshHostEntry, 'aliases'>[] | undefined,
): boolean {
  const { profile } = tab;
  if (profile?.kind !== 'telnet' && profile?.kind !== 'ssh') return false;
  if (profile.profileId || automaticTitle(tab) !== addressTitle(profile)) return false;
  if (profile.kind === 'telnet') return true;
  if (profile.environment) return false;
  return profile.useConfig === false || (!!sshHosts && !listedHostFor(sshHosts, profile.target));
}
