import { useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppInfo, useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { fetchSourceControlStatus } from '../api/source-control.js';
import {
  followedSessionId,
  scopeEnabled,
  sessionScope,
  sourceControlCount,
  type SourceControlScope,
} from '../source-control.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore } from '../state/tabs.js';
import { sourceControlHostFor } from './source-control-hosts.js';

function subscribeFocus(update: () => void) {
  window.addEventListener('focus', update);
  window.addEventListener('blur', update);
  return () => {
    window.removeEventListener('focus', update);
    window.removeEventListener('blur', update);
  };
}

function windowFocused() {
  return document.hasFocus();
}

/** Follow the same session on the rail and in the panel, even before the panel first opens. */
export function useSourceControlTabId(enabled: boolean) {
  const [previousId, setPreviousId] = useState<string>();
  const id = useTabsStore((state) =>
    enabled ? followedSessionId(state.tabs, state.activeId, previousId) : undefined,
  );
  if (previousId !== id) setPreviousId(id);
  return id;
}

export function useSourceControlScope(tabId: string | undefined) {
  const tab = useTabsStore((state) => state.tabs.find((item) => item.id === tabId));
  const remote = usePrefsStore((state) => state.sourceControlRemote);
  const refreshSeconds = usePrefsStore((state) => state.sourceControlRefreshSeconds);
  const offHosts = usePrefsStore((state) => state.sourceControlOffHosts);
  const windows = useAppInfo().data?.platform === 'win32';
  const ssh = tab?.profile?.kind === 'ssh';
  const { data: config } = useSshConfig(ssh);
  const { data: saved } = useSavedHostProfiles(ssh);
  const focused = useSyncExternalStore(subscribeFocus, windowFocused);
  const scope = useMemo(
    () =>
      tab
        ? sessionScope(tab, windows, (profile) =>
            sourceControlHostFor(profile, config?.hosts ?? [], saved?.profiles ?? []),
          )
        : undefined,
    [tab, windows, config, saved],
  );
  const offKeys = useMemo(() => new Set(offHosts.map((host) => host.key)), [offHosts]);
  const enabled = !!scope && scopeEnabled(scope, remote, offKeys);
  // Wait for the host's own choice before sending even a status check over SSH.
  const readable = enabled && scope.folders.length > 0 && (scope.local || (!!config && !!saved));
  return { scope, enabled, readable, windows, remote, offHosts, focused, refreshSeconds };
}

export function sourceControlQuery(scope: SourceControlScope | undefined) {
  return {
    queryKey: ['source-control', scope?.key, scope?.folders],
    queryFn: () => fetchSourceControlStatus(scope!.target, scope!.folders),
    retry: false,
    staleTime: 2_000,
  };
}

/** The most recent reading wins, including a full status returned by a stage or commit. */
export function useSourceControlCount(tabId: string | undefined, panelShown: boolean) {
  const { scope, readable, focused, refreshSeconds } = useSourceControlScope(tabId);
  const query = sourceControlQuery(scope);
  const full = useQuery({ ...query, enabled: false, select: sourceControlCount });
  const changes = useQuery({
    ...query,
    queryKey: [...query.queryKey, 'changes'],
    // Keep only the count in the cache as the terminal moves through folders.
    queryFn: async () => {
      const status = await fetchSourceControlStatus(scope!.target, scope!.folders, true);
      return status.status === 'ok' ? sourceControlCount(status) : null;
    },
    enabled: readable && focused && !panelShown && refreshSeconds > 0,
    // A host without git or a usable shell can wait until the next folder or focus change.
    refetchInterval: (check) => check.state.data === null ? false : refreshSeconds * 1000,
  });
  if (!readable) return 0;
  const latest = full.dataUpdatedAt >= changes.dataUpdatedAt ? full : changes;
  return latest.data ?? 0;
}
