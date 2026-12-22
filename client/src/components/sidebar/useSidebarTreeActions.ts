import { useCallback, useMemo, useRef, useState } from 'react';
import { useMoveFolderSettings } from '../../api/folder-settings.js';
import { hostOrderAfterDrop } from '../../host-organization.js';
import {
  UNPLACED_KEY,
  siblingHostKeys,
  type ContainerNode,
  type VisibleNode,
} from '../../host-tree.js';
import { managedHostKey } from '../../managed-hosts.js';
import { folderRewritePlan } from './folder-mutations.js';
import type { HostMenuState } from './HostContextMenu.js';
import { swapSibling, useFolderMenu } from './useFolderMenu.js';
import { useHostActions } from './useHostActions.js';
import { useTreeDnd, type FolderPlacement } from './useTreeDnd.js';
import type { useSidebarTree } from './useSidebarTree.js';

const EMPTY_KEYS: ReadonlySet<string> = new Set();

/** All changes are planned against the catalog, including hosts hidden by a search. */
export function useSidebarTreeActions(
  {
    tree, folders, allHosts, hostCatalogsReady, narrowed, hostView, collapseSubtree,
  }: ReturnType<typeof useSidebarTree>,
  menu: HostMenuState | null,
) {
  /** Hosts picked for a bulk action. Kept while searching, so a selection can span queries. */
  const [selection, setSelection] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  const moveFolderSettings = useMoveFolderSettings();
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

  const hostActions = useHostActions(hostByKey, clearSelection);
  const {
    editHosts,
    requestDelete,
    requestDeleteHosts,
    moveHosts,
    commitOrder,
    dropHosts,
    applyFolderMoves,
    mutating,
  } = hostActions;

  const reorderEnabled = hostCatalogsReady && !narrowed && !mutating;
  const { alphabetizeHosts, moveFolderByKey, ...folderMenu } = useFolderMenu({
    tree,
    allHosts,
    folders,
    reorderEnabled,
    collapseSubtree,
    hostActions,
  });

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

  // Where the menu's host sits among its siblings, for Move up / Move down.
  const menuPosition = useMemo(() => {
    const siblings = menu && hostSiblings(tree.roots, managedHostKey(menu.host));
    return siblings ? { index: siblings.index, total: siblings.keys.length } : { index: -1, total: 0 };
  }, [menu, tree]);

  return {
    selection, setSelection, clearSelection, selectedHosts, editHosts, requestDelete,
    requestDeleteHosts, moveHosts, reorderEnabled, alphabetizeHosts, moveHostByKey, moveHost,
    moveFolder, dnd, menuPosition, ...folderMenu,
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
