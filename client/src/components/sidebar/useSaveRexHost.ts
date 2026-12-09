import { useCallback, useEffect, useRef } from 'react';
import { environmentHostForManaged } from '../../environments.js';
import { managedHostKey, type ManagedHost } from '../../managed-hosts.js';
import { stopKeepingRex } from '../../rex-sessions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { useUiStore } from '../../state/ui.js';

/** How long after the editor closed a new host may still turn up in the list. */
const SAVED_HOST_WAIT_MS = 10_000;

/**
 * Saving a Rex host that was only typed opens the editor filled in with it.
 * The host that then appears among the saved ones takes over what was read
 * of the typed one, so its sessions move to the new host and into its folder.
 */
export function useSaveRexHost(allHosts: readonly ManagedHost[]): (host: EnvironmentHost) => void {
  const setHostEditor = useUiStore((state) => state.setHostEditor);
  const hostEditorOpen = useUiStore((state) => !!state.hostEditor);
  const saving = useRef<{ from: string; known: ReadonlySet<string> } | null>(null);
  const allHostsRef = useRef(allHosts);
  allHostsRef.current = allHosts;

  useEffect(() => {
    const pending = saving.current;
    if (!pending) return;
    const added = allHosts.filter((host) => !pending.known.has(managedHostKey(host)));
    if (added.length > 0) {
      saving.current = null;
      // Several at once is a range of hosts, none of which is the one typed.
      const saved = added.length === 1 ? environmentHostForManaged(added[0]!) : undefined;
      if (!saved) return;
      useRexHostsStore.getState().adopt(pending.from, saved);
      stopKeepingRex(pending.from);
      return;
    }
    if (hostEditorOpen) return;
    // Closed without a new host so far: it was cancelled, or the list is still being read.
    const timer = window.setTimeout(() => {
      if (saving.current === pending) saving.current = null;
    }, SAVED_HOST_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [allHosts, hostEditorOpen]);

  return useCallback(
    (host: EnvironmentHost) => {
      if (host.profile?.kind !== 'ssh') return;
      saving.current = { from: host.key, known: new Set(allHostsRef.current.map(managedHostKey)) };
      setHostEditor({ mode: 'new', prefillTarget: host.profile.target });
    },
    [setHostEditor],
  );
}
