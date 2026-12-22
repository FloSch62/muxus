import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { SavedHostProfile, SshHostEntry } from '@muxus/shared';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { buildHostTree, folderSegments, type FolderNode } from '../../host-tree.js';
import { bestManagedHostMatch, groupManagedHosts, managedHostKey, type ManagedHost } from '../../managed-hosts.js';
import { buildHostListTree, buildHostScopeTree, isSectionKey } from '../../host-views.js';
import { hostFolderLabel } from '../../hosts-table.js';
import { useWslLauncherHosts, useWslShellProfiles } from '../../local-shell-launchers.js';
import { narrowHostGroups } from '../../sidebar-sessions.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useUiStore } from '../../state/ui.js';
import { useListedHosts } from './useAllManagedHosts.js';
import { useFolderPrefs } from './useFolderPrefs.js';
import { useLiveHostCounts } from './useLiveHostCounts.js';
import { useSidebarSessions } from './useSidebarSessions.js';

const EMPTY_HOSTS: SshHostEntry[] = [];
const EMPTY_PROFILES: SavedHostProfile[] = [];
const EMPTY_KEYS: ReadonlySet<string> = new Set();

function updateCollapsed(current: Iterable<string>, keys: readonly string[], collapsed: boolean) {
  const next = new Set(current);
  for (const key of keys) {
    if (collapsed) next.add(key);
    else next.delete(key);
  }
  return next;
}

/** Resolve the same filters, scope and expansion state for each host view. */
export function useSidebarTree(filter: string, activeOnly: boolean) {
  const { data: config, isSuccess: sshConfigReady } = useSshConfig();
  const { data: savedData, isSuccess: savedProfilesReady } = useSavedHostProfiles();
  const hostView = usePrefsStore((state) => state.sidebarHostView);
  const hostGrouping = usePrefsStore((state) => state.sidebarHostGrouping);
  const scopePath = useUiStore((state) => state.sidebarScopePath);
  const setScopePath = useUiStore((state) => state.setSidebarScopePath);
  const localShellProfiles = usePrefsStore((state) => state.localShellProfiles);
  const wslShellProfiles = useWslShellProfiles();
  const setPrefs = usePrefsStore((state) => state.set);
  /**
   * Rows folded while the list is narrowed, by a search or to what runs;
   * discarded when what it is narrowed to changes.
   */
  const [searchCollapsed, setSearchCollapsed] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  /** Sections of the flat list folded away; they start open. */
  const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  /** "Today" has to roll over in a window that stays open for days. */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const liveByKey = useLiveHostCounts();
  const folders = useFolderPrefs();
  // Every host the list shows, the WSL distributions of this computer among them.
  const allHosts = useListedHosts();
  const wslManaged = useMemo(() => allHosts.filter((host) => host.kind === 'wsl'), [allHosts]);

  const normalizedFilter = filter.trim().toLowerCase();
  const needle = useDeferredValue(normalizedFilter);
  const hosts = config?.hosts ?? EMPTY_HOSTS;
  const profiles = savedData?.profiles ?? EMPTY_PROFILES;
  // Installed WSL distributions follow the saved profiles, launched the same way.
  const allLocalShellProfiles = useMemo(
    () => [...localShellProfiles, ...wslShellProfiles],
    [localShellProfiles, wslShellProfiles],
  );
  // Those of them that stand for a distribution: it is a host, listed with the hosts.
  const wslLauncherHosts = useWslLauncherHosts(allLocalShellProfiles);
  const visibleLocalShellProfiles = useMemo(
    () =>
      allLocalShellProfiles.filter((profile) => {
        if (wslLauncherHosts.has(profile.id)) return false;
        if (!needle) return true;
        return [profile.name, profile.shell, ...profile.args, profile.cwd]
          .join(' ')
          .toLocaleLowerCase()
          .includes(needle);
      }),
    [allLocalShellProfiles, needle, wslLauncherHosts],
  );

  const allGroups = useMemo(
    () => groupManagedHosts(hosts, profiles, config?.files ?? [], config?.path, '', wslManaged),
    [hosts, profiles, config?.files, config?.path, wslManaged],
  );
  const matchedGroups = useMemo(
    () =>
      needle
        ? groupManagedHosts(hosts, profiles, config?.files ?? [], config?.path, needle, wslManaged)
        : allGroups,
    [allGroups, hosts, profiles, config?.files, config?.path, needle, wslManaged],
  );
  // The hosts the search finds by themselves; what runs on them is all listed.
  const hostMatches = useMemo(
    () =>
      needle
        ? new Set(matchedGroups.flatMap((group) => group.hosts.map(managedHostKey)))
        : undefined,
    [needle, matchedGroups],
  );
  const sessions = useSidebarSessions({ managed: allHosts, needle, hostMatches });
  /**
   * A search also finds a host by what runs on it, a session's name or the
   * program in one of its terminals, and the list can be narrowed to the hosts
   * something runs on at all.
   */
  const groups = useMemo(() => {
    let keep: Set<string> | undefined;
    if (hostMatches) {
      const found = [...sessions.byKey]
        .filter(([key, entry]) => entry.rows.length > 0 && !hostMatches.has(key))
        .map(([key]) => key);
      // Nothing more than the hosts themselves: the search's own grouping stands.
      if (found.length === 0 && !activeOnly) return matchedGroups;
      keep = new Set([...hostMatches, ...found]);
    }
    if (activeOnly) {
      keep = new Set([...sessions.active].filter((key) => !keep || keep.has(key)));
    }
    return keep ? narrowHostGroups(allGroups, keep) : allGroups;
  }, [activeOnly, allGroups, hostMatches, matchedGroups, sessions]);
  const tree = useMemo(
    () =>
      buildHostTree(groups, {
        knownFolders: folders.emptyFolders,
        folderOrder: folders.folderOrder,
        fileGroups: 'merged',
      }),
    [groups, folders.emptyFolders, folders.folderOrder],
  );
  // The other two layouts are views over the same tree. A search looks
  // everywhere, so it steps out of the folder the list is narrowed to.
  const scope = useMemo(
    () => buildHostScopeTree(tree, needle ? '' : scopePath),
    [tree, needle, scopePath],
  );
  const liveKeys = useMemo(() => new Set(liveByKey.keys()), [liveByKey]);
  const shownTree = useMemo(
    () =>
      hostView === 'list'
        ? buildHostListTree(tree, { grouping: hostGrouping, liveKeys, now })
        : hostView === 'scope'
          ? scope.tree
          : tree,
    [hostView, tree, hostGrouping, liveKeys, now, scope],
  );
  const scopeDepth = folderSegments(scope.path).length;
  const hostDetail = useMemo(
    () =>
      hostView === 'tree'
        ? undefined
        : (host: ManagedHost) =>
            hostFolderLabel(host, hostView === 'scope' ? scopeDepth : 0) || undefined,
    [hostView, scopeDepth],
  );
  // The list itself lags behind typing, but quick-connect must answer for the
  // text as typed, so the winner is scored against the flat host list instead.
  const savedMatch = useMemo(
    () => bestManagedHostMatch(allHosts, normalizedFilter),
    [allHosts, normalizedFilter],
  );
  // Of the hosts that are listed, that is.
  const bestMatch = useMemo(
    () =>
      activeOnly
        ? bestManagedHostMatch(
            allHosts.filter((host) => sessions.active.has(managedHostKey(host))),
            normalizedFilter,
          )
        : savedMatch,
    [activeOnly, allHosts, normalizedFilter, savedMatch, sessions],
  );
  // Highlight it in the tree, once the tree has caught up with the query.
  const matchKey = bestMatch ? managedHostKey(bestMatch) : undefined;
  const filtering = !!needle;
  // Either way the tree holds only some of the hosts.
  const narrowed = filtering || activeOnly;
  // Both catalogs must be complete before an order can be persisted: writing
  // a partial list would leave the omitted source carrying conflicting ranks.
  const hostCatalogsReady = sshConfigReady && savedProfilesReady;
  useEffect(() => {
    setSearchCollapsed(EMPTY_KEYS);
  }, [needle, activeOnly]);
  // A folder in scope that is gone — deleted, renamed, emptied — leaves the
  // list at the top; say so, or the bar would name a folder that no longer is.
  useEffect(() => {
    if (!hostCatalogsReady || narrowed || hostView !== 'scope') return;
    if (scope.path !== scopePath) setScopePath(scope.path);
  }, [hostCatalogsReady, narrowed, hostView, scope.path, scopePath, setScopePath]);

  /**
   * Expansion has two layers. Normally it is the persisted one. While a filter
   * is active every folder opens — `groupManagedHosts` has already dropped the
   * non-matching hosts, so "expand what contains a hit" is just "expand all" —
   * and collapses made during the search live in a scratch set. The persisted
   * layer is never written to while filtering, so clearing the box restores
   * exactly the shape the sidebar had before. Narrowing to what runs opens the
   * folders the same way.
   */
  const isExpanded = useCallback(
    (key: string) => (narrowed ? !searchCollapsed.has(key) : folders.isExpanded(key)),
    [narrowed, searchCollapsed, folders],
  );
  const setCollapsedKeys = useCallback(
    (keys: readonly string[], collapsed: boolean) => {
      if (narrowed) {
        setSearchCollapsed((current) => updateCollapsed(current, keys, collapsed));
        return;
      }
      const current = usePrefsStore.getState().sidebarCollapsedFolders;
      setPrefs({ sidebarCollapsedFolders: [...updateCollapsed(current, keys, collapsed)] });
    },
    [narrowed, setPrefs],
  );
  const setExpanded = useCallback(
    (key: string, expanded: boolean) => setCollapsedKeys([key], !expanded),
    [setCollapsedKeys],
  );

  // Sections of the flat list fold in place and are never persisted. The
  // folders of the scope view do not unfold at all: opening one steps into it.
  const isExpandedShown = useCallback(
    (key: string) => {
      if (hostView === 'tree') return isExpanded(key);
      return isSectionKey(key) ? !collapsedSections.has(key) : false;
    },
    [hostView, isExpanded, collapsedSections],
  );
  const setExpandedShown = useCallback(
    (key: string, expanded: boolean) => {
      if (hostView === 'tree') {
        setExpanded(key, expanded);
        return;
      }
      if (isSectionKey(key)) {
        setCollapsedSections((current) => updateCollapsed(current, [key], !expanded));
        return;
      }
      const folder = tree.foldersByKey.get(key);
      if (folder) setScopePath(folder.path);
    },
    [hostView, setExpanded, tree, setScopePath],
  );

  /** Collapse a folder and everything nested inside it, in one write. */
  const collapseSubtree = useCallback(
    (node: FolderNode) => {
      const keys = [node.key];
      const walk = (folder: FolderNode) => {
        for (const child of folder.children) {
          if (child.kind !== 'folder') continue;
          keys.push(child.key);
          walk(child);
        }
      };
      walk(node);
      setCollapsedKeys(keys, true);
    },
    [setCollapsedKeys],
  );

  const empty = hosts.length === 0 && profiles.length === 0 && wslManaged.length === 0;

  return {
    config, allHosts, liveByKey, wslLauncherHosts, wslShellProfiles, visibleLocalShellProfiles,
    normalizedFilter, savedMatch, bestMatch, matchKey, needle, filtering, narrowed, hostCatalogsReady,
    tree, shownTree, hostView, hostGrouping, sessions, folders, hostDetail, scope, setScopePath,
    isExpandedShown, setExpandedShown, collapseSubtree, empty, setPrefs,
  };
}
