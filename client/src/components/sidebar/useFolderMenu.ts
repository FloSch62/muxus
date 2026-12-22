import { useCallback, useMemo, useState, type ComponentProps } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  hasFolderSettingsUnder,
  useDeleteFolderSettings,
  useFolderSettings,
} from '../../api/folder-settings.js';
import {
  confirmRemoveSharedSessions,
  refreshSharedSessionsNow,
  useDeleteSharedSessionSource,
  useSharedSessionSources,
  useSharedSessionsBeingRead,
} from '../../api/shared-sessions.js';
import {
  folderHosts,
  folderKey,
  folderParentPath,
  folderSiblings,
  siblingHostKeys,
  type ContainerNode,
  type FolderNode,
  type HostTree,
} from '../../host-tree.js';
import { alphabetizeManagedHosts, managedHostKey, type ManagedHost } from '../../managed-hosts.js';
import { openScriptsFor } from '../../scripts/script-jobs.js';
import { confirmAction } from '../../state/dialogs.js';
import { useUiStore } from '../../state/ui.js';
import type { FolderContextMenu, FolderMenuState } from './FolderContextMenu.js';
import { deleteFolderPlan } from './folder-mutations.js';
import type { LaunchGroupDialog, LaunchTarget } from './LaunchGroupDialog.js';
import type { FolderPrefs } from './useFolderPrefs.js';
import type { useHostActions } from './useHostActions.js';

/**
 * What can be done to a folder, for the lists that show folders: the sidebar
 * and the hosts tab. `folderMenu` and `launch` are the props of the menu and of
 * the dialog it opens; the two are left to the caller, which may load them late.
 */
export function useFolderMenu({
  tree,
  allHosts,
  folders,
  reorderEnabled,
  collapseSubtree,
  hostActions: { editHosts, commitOrder, applyFolderMoves },
}: {
  tree: HostTree;
  /** Every host, those a search hides included: a deleted folder moves them all. */
  allHosts: readonly ManagedHost[];
  folders: FolderPrefs;
  reorderEnabled: boolean;
  /** Folds everything inside a folder, where folders fold. */
  collapseSubtree?: (node: FolderNode) => void;
  hostActions: ReturnType<typeof useHostActions>;
}) {
  const setHostEditor = useUiStore((state) => state.setHostEditor);
  const setFolderDialog = useUiStore((state) => state.setFolderDialog);
  const setSharedSessionsDialog = useUiStore((state) => state.setSharedSessionsDialog);
  const [menu, setMenu] = useState<FolderMenuState | null>(null);
  const [launchTarget, setLaunchTarget] = useState<LaunchTarget | null>(null);
  const { data: folderSettingsData } = useFolderSettings();
  const deleteFolderSettings = useDeleteFolderSettings();
  const queryClient = useQueryClient();
  const { data: sharedSessions } = useSharedSessionSources();
  const sharedSessionsBeingRead = useSharedSessionsBeingRead();
  const stopFollowing = useDeleteSharedSessionSource();

  const openFolderMenu = useCallback(
    (node: ContainerNode, anchor: HTMLElement, position?: { top: number; left: number }) => {
      // ssh_config file groups are defined by the config file, not by Muxus.
      if (node.kind !== 'folder') return;
      setMenu({ anchor, position, node });
    },
    [],
  );
  const launchNode = useCallback(
    (node: ContainerNode) => setLaunchTarget({ label: node.label, hosts: folderHosts(node) }),
    [],
  );

  const alphabetizeHosts = useCallback(
    (items: readonly ManagedHost[]) => {
      if (!reorderEnabled || items.length < 2) return;
      commitOrder(alphabetizeManagedHosts(items).map(managedHostKey));
    },
    [commitOrder, reorderEnabled],
  );

  /** Swap a folder with the sibling folder next to it. */
  const moveFolderByKey = useCallback(
    (key: string, delta: -1 | 1) => {
      if (!reorderEnabled) return;
      const siblings = folderSiblings(tree, key);
      if (!siblings) return;
      const keys = swapSibling(siblings.keys, siblings.keys.indexOf(key), delta);
      if (keys) folders.setFolderOrder(siblings.parentKey, keys);
    },
    [tree, folders, reorderEnabled],
  );

  const deleteFolder = useCallback(
    (node: FolderNode) => {
      const moves = deleteFolderPlan(allHosts, node.path);
      const parent = folderParentPath(node.path);
      const hasCredentials = folderSettingsData
        ? hasFolderSettingsUnder(folderSettingsData.folders, node.path)
        : undefined;
      const hostsText =
        moves.length === 0
          ? 'The folder is empty.'
          : `${moves.length} host${moves.length === 1 ? '' : 's'} move${moves.length === 1 ? 's' : ''} ${parent ? `up into “${parent}”` : 'out of every folder'}.`;
      void confirmAction({
        title: `Delete “${node.label}”?`,
        description: hasCredentials === true
          ? `${hostsText} Its shared SSH credentials are removed.`
          : hasCredentials === undefined
            ? `${hostsText} Any shared SSH credentials on it are removed.`
            : moves.length === 0
              ? 'The folder is empty, so nothing else changes.'
              : `${hostsText} No connection settings change.`,
        confirmLabel: 'Delete folder',
        destructive: true,
      }).then((confirmed) => {
        if (!confirmed) return;
        folders.removeEmptyFolder(node.path);
        folders.setFolderStyle(node.key, undefined);
        if (moves.length > 0) applyFolderMoves.mutate({ moves, label: node.label });
        // Like move, delete is idempotent and must not depend on cached query
        // data that may not have arrived yet.
        deleteFolderSettings.mutate(node.path);
      });
    },
    [allHosts, folders, applyFolderMoves, folderSettingsData, deleteFolderSettings],
  );

  /** Where the menu's folder sits among its siblings, for Move up / Move down. */
  const place = useMemo(() => {
    const siblings = menu ? folderSiblings(tree, menu.node.key) : undefined;
    return siblings
      ? { index: siblings.keys.indexOf(menu!.node.key), total: siblings.keys.length }
      : { index: -1, total: 0 };
  }, [menu, tree]);
  const link = menu
    ? sharedSessions?.sources.find((source) => folderKey(source.folder) === menu.node.key)
    : undefined;

  const folderMenu: ComponentProps<typeof FolderContextMenu> = {
    menu,
    onClose: () => setMenu(null),
    onNewHost: (node) => setHostEditor({ mode: 'new', group: node.path }),
    onNewChild: (node) => setFolderDialog({ mode: 'new', parentPath: node.path }),
    onEdit: (node) => setFolderDialog({ mode: 'edit', path: node.path }),
    onLaunch: launchNode,
    onEditHosts: (node) => editHosts(folderHosts(node)),
    onRunScript: (node) => openScriptsFor(folderHosts(node), `“${node.label}”`),
    onCollapseAll: collapseSubtree,
    onDelete: deleteFolder,
    onMove: (node, delta) => moveFolderByKey(node.key, delta),
    onSortHosts: (node) =>
      alphabetizeHosts(node.children.flatMap((child) => (child.kind === 'host' ? [child.host] : []))),
    canMoveUp: reorderEnabled && place.index > 0,
    canMoveDown: reorderEnabled && place.index >= 0 && place.index < place.total - 1,
    canSortHosts: reorderEnabled && !!menu && siblingHostKeys(menu.node).length > 1,
    link,
    linkBusy: !!link && sharedSessionsBeingRead.has(link.id),
    onRefreshLink: (source) => void refreshSharedSessionsNow(queryClient, source),
    onEditLink: (source) => setSharedSessionsDialog({ mode: 'link', sourceId: source.id }),
    onShare: (node) => setSharedSessionsDialog({ mode: 'share', path: node.path }),
    onStopFollowing: (source) =>
      void confirmRemoveSharedSessions(source).then((answer) => {
        if (answer) stopFollowing.mutate({ id: source.id, keepHosts: answer.keepHosts });
      }),
  };
  const launch: ComponentProps<typeof LaunchGroupDialog> = {
    target: launchTarget,
    onClose: () => setLaunchTarget(null),
  };

  return { openFolderMenu, launchNode, folderMenu, launch, alphabetizeHosts, moveFolderByKey };
}

/** Sibling keys with the one at `from` a step up or down; undefined at either end. */
export function swapSibling(keys: readonly string[], from: number, delta: -1 | 1) {
  const to = from + delta;
  if (from < 0 || to < 0 || to >= keys.length) return undefined;
  const next = [...keys];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
