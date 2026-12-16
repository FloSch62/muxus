import { useMemo } from 'react';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { useWslManagedHosts } from '../../local-shell-launchers.js';
import type { ManagedHost, SavedManagedHost } from '../../managed-hosts.js';

/**
 * Every saved host from both sources, unfiltered and ungrouped.
 *
 * Folder operations must be planned against this rather than against the
 * sidebar's filtered tree: rewriting a path from a filtered list would leave
 * every host the filter hid behind on the old path, splitting one folder in two.
 */
export function useAllManagedHosts(): SavedManagedHost[] {
  const { data: config } = useSshConfig();
  const { data: savedData } = useSavedHostProfiles();
  return useMemo(
    () => [
      ...(config?.hosts ?? []).map((entry) => ({ kind: 'ssh' as const, entry })),
      ...(savedData?.profiles ?? []).map((entry) => ({ kind: 'profile' as const, entry })),
    ],
    [config?.hosts, savedData?.profiles],
  );
}

/**
 * Every host a list shows: the saved ones, then the WSL distributions of this
 * computer. Whatever files hosts in folders, or renames a folder, plans against
 * these, so that a distribution moves with the folder it is in.
 */
export function useListedHosts(): ManagedHost[] {
  const saved = useAllManagedHosts();
  const distributions = useWslManagedHosts();
  return useMemo(
    () => (distributions.length > 0 ? [...saved, ...distributions] : saved),
    [saved, distributions],
  );
}
