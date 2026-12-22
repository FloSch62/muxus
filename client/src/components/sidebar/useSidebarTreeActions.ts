import { useCallback, useMemo, useRef, useState } from 'react';
import {
  hasFolderSettingsUnder,
  useDeleteFolderSettings,
  useFolderSettings,
  useMoveFolderSettings,
} from '../../api/folder-settings.js';
import { hostOrderAfterDrop } from '../../host-organization.js';
import {
  UNPLACED_KEY,
  folderParentPath,
  folderSiblings,
  siblingHostKeys,
  type ContainerNode,
  type FolderNode,
  type VisibleNode,
} from '../../host-tree.js';
import { alphabetizeManagedHosts, managedHostKey, type ManagedHost } from '../../managed-hosts.js';
import { confirmAction } from '../../state/dialogs.js';
import { deleteFolderPlan, folderRewritePlan } from './folder-mutations.js';
import type { FolderMenuState } from './FolderContextMenu.js';
import type { HostMenuState } from './HostContextMenu.js';
import { useHostActions } from './useHostActions.js';
import { useTreeDnd, type FolderPlacement } from './useTreeDnd.js';
import type { useSidebarTree } from './useSidebarTree.js';

const EMPTY_KEYS: ReadonlySet<string> = new Set();

/** All changes are planned against the catalog, including hosts hidden by a search. */
export function useSidebarTreeActions(
  { tree, folders, allHosts, hostCatalogsReady, narrowed, hostView }: ReturnType<typeof useSidebarTree>,
  menu: HostMenuState | null,
  folderMenu: FolderMenuState | null,
) {
  /** Hosts picked for a bulk action. Kept while searching, so a selection can span queries. */
  const [selection, setSelection] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  const { data: folderSettingsData } = useFolderSettings();
  const moveFolderSettings = useMoveFolderSettings();
  const deleteFolderSettings = useDeleteFolderSettings();
  const hostByKey = useMemo(
    () => new Map(tree.hosts.map((host) => [managedHostKey(host), host])),
    [tree],
  );
  // Resolved against every host rather than the filtered tree: a host the
  // search hides is still selected, while a deleted one simply drops out.
  const selectedHosts = useMemo(() => {
    if (selection.size === 0) return [];
    const byKey = new Map(allHosts.map((host) => [managedHostKey(host), host]));
    return [...selection].flatMap((key) => {
      const host = byKey.get(key);
      return host ? [host] : [];
    });
  }, [allHosts, selection]);
  const clearSelection = useCallback(() => setSelection(EMPTY_KEYS), []);

  const {
    editHosts,
    requestDelete,
    requestDeleteHosts,
    moveHosts,
    commitOrder,
    dropHosts,
    applyFolderMoves,
    mutating,
  } = useHostActions(hostByKey, clearSelection);

  const reorderEnabled = hostCatalogsReady && !narrowed && !mutating;
  const alphabetizeHosts = useCallback(
    (items: readonly ManagedHost[]) => {
      if (!reorderEnabled || items.length < 2) return;
      commitOrder(alphabetizeManagedHosts(items).map(managedHostKey));
    },
    [commitOrder, reorderEnabled],
  );

  /** Reorder a host among its siblings — folders are always alphabetical. */
  const moveHostByKey = useCallback(
    (key: string, delta: -1 | 1) => {
      if (!reorderEnabled) return;
      const siblings = hostSiblings(tree.roots, key);
      if (!siblings || siblings.key === UNPLACED_KEY) return;
      const keys = swapSibling(siblings.keys, siblings.index, delta);
      if (keys) commitOrder(keys);
    },
    [tree, commitOrder, reorderEnabled],
  );
  // Read when a row moves, so a search does not hand every row a new handler.
  const moveHostRef = useRef(moveHostByKey);
  moveHostRef.current = moveHostByKey;
  const moveHost = useCallback(
    (row: VisibleNode, delta: -1 | 1) => moveHostRef.current(row.key, delta),
    [],
  );

  const dropFolder = useCallback(
    (fromPath: string, toPath: string, placement?: FolderPlacement) => {
      // The key changes with the path, so carry colour, collapse state and the
      // sibling order across before anything is written.
      if (fromPath !== toPath) {
        folders.renameFolderPrefs(fromPath, toPath);
        const moves = folderRewritePlan(allHosts, fromPath, toPath);
        if (moves.length > 0) applyFolderMoves.mutate({ moves, label: toPath });
        else folders.addEmptyFolder(toPath);
        folders.removeEmptyFolder(fromPath);
        // The endpoint is idempotent. Always call it so credentials cannot be
        // stranded when the folder-settings query is loading or has failed.
        moveFolderSettings.mutate({ from: fromPath, to: toPath });
      }
      if (placement) folders.setFolderOrder(placement.parentKey, placement.keys);
    },
    [allHosts, folders, applyFolderMoves, moveFolderSettings],
  );

  /** Alt+Arrow on a folder: swap it with the sibling folder next to it. */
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
  const moveFolderRef = useRef(moveFolderByKey);
  moveFolderRef.current = moveFolderByKey;
  const moveFolder = useCallback(
    (row: VisibleNode, delta: -1 | 1) => moveFolderRef.current(row.key, delta),
    [],
  );

  const dnd = useTreeDnd({
    tree,
    enabled: reorderEnabled,
    // Only the tree shows the hosts in their own order, so only there can a
    // drop say where among them a host should go.
    targets: hostView === 'tree' ? 'all' : hostView === 'scope' ? 'folders' : 'none',
    selection,
    onDropHosts: dropHosts,
    onDropFolder: dropFolder,
    hostOrderAfterDrop,
  });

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

  // Where the menu's host sits among its siblings, for Move up / Move down.
  const menuPosition = useMemo(() => {
    const siblings = menu && hostSiblings(tree.roots, managedHostKey(menu.host));
    return siblings ? { index: siblings.index, total: siblings.keys.length } : { index: -1, total: 0 };
  }, [menu, tree]);

  /** Where the menu's folder sits among its siblings, for Move up / Move down. */
  const folderMenuPosition = useMemo(() => {
    const siblings = folderMenu ? folderSiblings(tree, folderMenu.node.key) : undefined;
    return siblings
      ? { index: siblings.keys.indexOf(folderMenu!.node.key), total: siblings.keys.length }
      : { index: -1, total: 0 };
  }, [folderMenu, tree]);
  const folderMenuHostCount = folderMenu
    ? siblingHostKeys(folderMenu.node).length
    : 0;

  return {
    selection, setSelection, clearSelection, selectedHosts, editHosts, requestDelete,
    requestDeleteHosts, moveHosts, reorderEnabled, alphabetizeHosts, moveHostByKey, moveHost,
    moveFolderByKey, moveFolder, dnd, deleteFolder, menuPosition, folderMenuPosition, folderMenuHostCount,
  };
}

/** Depth-first walk of every container, so sibling lookups can scan once. */
function* allContainers(nodes: readonly ContainerNode[]): Generator<ContainerNode> {
  for (const node of nodes) {
    yield node;
    if (node.kind === 'folder') {
      yield* allContainers(node.children.filter((child) => child.kind === 'folder'));
    }
  }
}

function hostSiblings(roots: readonly ContainerNode[], key: string) {
  for (const container of allContainers(roots)) {
    const keys = siblingHostKeys(container);
    const index = keys.indexOf(key);
    if (index >= 0) return { key: container.key, keys, index };
  }
  return undefined;
}

function swapSibling(keys: readonly string[], from: number, delta: -1 | 1) {
  const to = from + delta;
  if (from < 0 || to < 0 || to >= keys.length) return undefined;
  const next = [...keys];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
