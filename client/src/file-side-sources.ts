import type { SavedHostProfile, SshHostEntry } from '@muxus/shared';
import { environmentHostForManaged } from './environments.js';
import { fileBrowserConnection } from './file-browser.js';
import { isLocalSide } from './sftp-copy.js';
import { groupManagedHosts, type ManagedHost, type ManagedHostGroup } from './managed-hosts.js';
import type { FileSideHost, FileSideSession } from './state/file-side.js';
import type { TerminalTab } from './state/tabs.js';
import { tabTitle } from './tab-titles.js';

// What the file browser's second side can show: the files of an open
// session, or of a saved host it connects to for them.

/**
 * The open SSH sessions with files, one for each connection: `own`, the
 * session the browser shows, comes first.
 */
export function fileSideSessions(
  tabs: readonly TerminalTab[],
  own: FileSideSession | undefined,
): FileSideSession[] {
  const sessions = new Map<string, FileSideSession>();
  if (own) sessions.set(own.connId, own);
  for (const tab of tabs) {
    const connId = fileBrowserConnection(tab);
    if (!connId || isLocalSide(connId) || tab.profile?.kind !== 'ssh') continue;
    // The session's own entry learns from its tab how to connect again.
    if (sessions.has(connId) && sessions.get(connId)!.tabId !== tab.id) continue;
    // The program it runs is no part of reaching its files, and the dial has no `ssh` to run.
    const { environment: _environment, ...profile } = tab.profile;
    sessions.set(connId, {
      connId,
      tabId: tab.id,
      label: tabTitle(tab),
      ...(tab.systemOpenSsh ? {} : { profile }),
    });
  }
  return [...sessions.values()];
}

/** A host the second side can connect to: one Muxus's own SSH client reaches. */
export function fileSideHost(host: ManagedHost): FileSideHost | undefined {
  const reached = environmentHostForManaged(host);
  if (!reached?.profile || reached.systemOpenSsh) return undefined;
  return { key: reached.key, label: reached.label, profile: reached.profile };
}

/** The saved hosts to choose from, grouped as in every other picker. */
export function fileSideHostGroups(
  config: { hosts?: readonly SshHostEntry[]; files?: readonly string[]; path?: string } | undefined,
  saved: readonly SavedHostProfile[],
  filter: string,
): ManagedHostGroup[] {
  return groupManagedHosts(
    (config?.hosts ?? []).filter((entry) => fileSideHost({ kind: 'ssh', entry })),
    saved.filter((entry) => fileSideHost({ kind: 'profile', entry })),
    config?.files ?? [],
    config?.path,
    filter,
  );
}
