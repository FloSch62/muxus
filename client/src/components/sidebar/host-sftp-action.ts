import { showFileBrowser } from '../../file-browser.js';
import type { ManagedHost } from '../../managed-hosts.js';
import { connectManagedHost } from '../../session-actions.js';
import { useTabsStore } from '../../state/tabs.js';

/** Whether the host context menu may offer the SSH-backed file browser. */
export function managedHostSupportsSftp(
  host: ManagedHost,
): boolean {
  // A distribution's files are this computer's: there is no SSH to browse them over.
  if (host.kind === 'wsl') return false;
  // Console compatibility shapes the built-in client's session; system OpenSSH ignores it.
  if (host.kind === 'ssh') {
    return (
      host.entry.metadata?.disableSftp !== true &&
      (host.entry.metadata?.systemOpenSsh === true ||
        host.entry.metadata?.consoleCompatibility !== true)
    );
  }
  return (
    host.entry.profile.kind === 'ssh' &&
    host.entry.metadata.disableSftp !== true &&
    (host.entry.metadata.systemOpenSsh === true ||
      host.entry.metadata.consoleCompatibility !== true)
  );
}

/**
 * Reveal the file browser on a usable tab for this host. Prefer a tab whose
 * SSH transport is already ready, then one still connecting; only dial a new
 * session when there is nothing suitable to reuse.
 */
export function openManagedHostSftp(host: ManagedHost): string | undefined {
  if (host.kind === 'wsl' || !managedHostSupportsSftp(host)) return undefined;

  const state = useTabsStore.getState();
  const matching = state.tabs.filter(
    (tab) => {
      if (tab.profile?.kind !== 'ssh') return false;
      const sameHost =
        host.kind === 'ssh'
          ? !tab.profile.profileId && tab.profile.target === host.entry.alias
          : tab.profile.profileId === host.entry.id;
      return (
        sameHost &&
        (tab.status === 'connecting' || tab.status === 'connected') &&
        tab.sftpAvailable !== false
      );
    },
  );
  const reusable =
    matching.find((tab) => tab.id === state.activeId && !!tab.connId) ??
    matching.find((tab) => !!tab.connId) ??
    matching.find((tab) => tab.id === state.activeId) ??
    matching[0];
  // The files are browsed over an ordinary session's connection.
  const id = reusable?.id ?? connectManagedHost(host, undefined, { plain: true });
  useTabsStore.getState().activate(id);
  showFileBrowser();
  return id;
}
