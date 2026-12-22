import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  draggedRail,
  draggedSession,
  endRailDrag,
  railTabAction,
  resumeDroppedSession,
  type RailDrag,
} from '../canvas-drop.js';
import { openDraggedHosts } from '../host-drop.js';
import { useHostDragStore } from '../state/host-drag.js';
import { useListedHosts } from './sidebar/useAllManagedHosts.js';
import { useTabsStore, type TerminalTab } from '../state/tabs.js';
import type { StripDropAction } from './GroupControls.js';
import { groupKey, type TabLabel } from '../state/tab-groups.js';
import { activeTabTransfer, endTabDrag, hasTabTransfer, readTabTransfer } from '../tab-drag.js';
import { focusActiveTab } from '../tab-focus.js';
import type { StripGroup, TabGroup } from '../state/tab-groups.js';
import { TAB_SCROLL_EDGE } from './useTabViewport.js';

export const loadTabTransfer = () => import('../tab-transfer.js');

interface StripDrop {
  targetId: string | null;
  edge: 'before' | 'after';
  group?: boolean;
  action?: StripDropAction;
}

export function useTabDrop({
  paneId,
  groups,
  headers,
  labels,
  tabs,
  tabsById,
  overflow,
  tabActionsRef,
  settleUntil,
}: {
  paneId: string;
  groups: readonly TabGroup[] | null;
  headers: readonly StripGroup[] | null;
  labels: ReadonlyMap<string, TabLabel>;
  tabs: readonly TerminalTab[];
  tabsById: ReadonlyMap<string, TerminalTab>;
  overflow: boolean;
  tabActionsRef: React.RefObject<HTMLDivElement | null>;
  settleUntil: React.RefObject<number>;
}) {
  const focusPane = useTabsStore((s) => s.focusPane);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Hosts in the air, from the sidebar or the hosts tab, open in the pane they are dropped on.
  const hostDragging = useHostDragStore((state) => state.source?.kind === 'host');
  const [hostDropOver, setHostDropOver] = useState(false);
  const allHosts = useListedHosts();
  const allHostsRef = useRef(allHosts);
  allHostsRef.current = allHosts;
  useEffect(() => {
    if (!hostDragging) setHostDropOver(false);
  }, [hostDragging]);
  const [dropIndicator, setDropIndicator] = useState<StripDrop | null>(null);
  // A pane heading and an open sidebar row are also handles for a tab.
  // Clear on drop as well as dragend: moving a pane can unmount its handle.
  useEffect(() => {
    const start = () => requestAnimationFrame(() => {
      const transfer = activeTabTransfer();
      if (transfer && !transfer.group) setDraggingId(transfer.tabId);
    });
    const clear = () => {
      setDraggingId(null);
      setDropIndicator(null);
      setHostDropOver(false);
    };
    window.addEventListener('dragstart', start, true);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragstart', start, true);
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, []);
  // Only the row a tab is in offers to take it out of its split.
  const canSeparate = !!groups && !!draggingId && !!labels.get(draggingId)?.tile
    && groups.some((entry) => entry.key === draggingId);

  // Rail tools use the entire tab as a host target, including a folded group's header.
  function handleRailDrag(event: DragEvent<HTMLElement>, item: RailDrag) {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-muxus-tab], [data-muxus-group]');
    const targetId = element?.dataset.muxusTab ?? element?.dataset.muxusGroup;
    const open = railTabAction(item, paneId, targetId);
    if (open) event.preventDefault();
    if (event.type === 'drop') {
      endRailDrag();
      open?.();
    } else {
      event.dataTransfer.dropEffect = open ? 'copy' : 'none';
      const specific = item !== 'monitor' && item !== 'pane' && !!targetId;
      setHostDropOver(!!open && !specific);
      setDropIndicator((current) => {
        if (!open || !specific) return null;
        const group = !!element?.dataset.muxusGroup;
        if (current?.action === 'open' && current.targetId === targetId && current.group === group) return current;
        return { targetId, group, edge: 'after', action: 'open' };
      });
    }
  }

  // The ends of a tab reorder. Its centre targets that tab's layout, even
  // when it is behind the one on screen or under a different host name.
  function stripDrop(event: DragEvent<HTMLElement>, source?: TerminalTab, opening = false): StripDrop | undefined {
    const element = event.target as HTMLElement;
    const header = element.closest<HTMLElement>('[data-muxus-group-header]');
    let field = element.closest<HTMLElement>('[data-muxus-group]');
    let item = element.closest<HTMLElement>('[data-muxus-tab]');
    // The few pixels between tabs are a natural place to drop. Use the
    // adjacent boundary there rather than sending the tab to the very end.
    if (!item && !header) {
      const strip = field ?? event.currentTarget;
      const selector = headers && !field ? ':scope > [data-muxus-group], :scope > [data-muxus-tab]' : '[data-muxus-tab]';
      for (const candidate of strip.querySelectorAll<HTMLElement>(selector)) {
        const bounds = candidate.getBoundingClientRect();
        if (event.clientX < bounds.left - 6 || event.clientX > bounds.right + 6) continue;
        if (candidate.dataset.muxusGroup) field = candidate;
        else item = candidate;
        break;
      }
    }
    const group = field && headers?.find((entry) => entry.front.id === field.dataset.muxusGroup);
    const transfer = activeTabTransfer();
    // A tab of another tab view: dropped here, it changes rows.
    const foreign = !!groups && !!source && !groups.some((entry) => entry.key === source.id);
    if (groups) {
      const target = item?.dataset.muxusTab ?? (header && group ? group.front.id : undefined);
      const rect = (item ?? header)?.getBoundingClientRect();
      if (target && target !== source?.id && rect && Math.abs(event.clientX - rect.left - rect.width / 2) < rect.width * 0.24) {
        const tile = source && labels.get(source.id)?.tile;
        const same = tile && tile === labels.get(target)?.tile;
        return { targetId: target, group: !item, edge: 'after', action: same ? 'swap' : 'join' };
      }
      // A tab of this row leaves its split there. One of another row comes to this one.
      if (source && !foreign && !transfer?.group && !field && !item && labels.get(source.id)?.tile) {
        return { targetId: null, edge: 'after', action: 'separate' };
      }
    }
    if (opening) return undefined;
    const across = group && (!source || group.key !== groupKey(source));
    const box = (across ? header ?? field : item)?.getBoundingClientRect();
    let edge: StripDrop['edge'] = box && event.clientX < box.left + box.width / 2 ? 'before' : 'after';
    if (across) return { targetId: group.front.id, edge, group: true };
    if (transfer?.group && (group || (!item && headers?.at(-1)?.front.id === source?.id))) return undefined;
    let targetId = item?.dataset.muxusTab;
    if (!targetId && group) {
      targetId = group.members[0]?.id;
      edge = 'before';
    }
    const target = targetId ? tabsById.get(targetId) : undefined;
    if (source && !foreign && (groups || source.paneId === paneId)) {
      if (target === source) return undefined;
      const differentGroups = headers && target && groupKey(source) !== groupKey(target);
      if (target && !differentGroups && !!source.pinned !== !!target.pinned) return undefined;
      if (!target && source.pinned && !headers) {
        const lastPinned = tabs.findLast((tab) => tab.pinned);
        if (!lastPinned || lastPinned === source) return undefined;
        targetId = lastPinned.id;
      }
    }
    return { targetId: targetId ?? null, edge };
  }

  const dropTab = (transferId: string, place: StripDrop) => {
    const local = activeTabTransfer();
    const targetId = place.targetId ?? undefined;
    const { edge } = place;
    if (local?.transferId === transferId) {
      const state = useTabsStore.getState();
      if (place.action === 'separate') state.separateTab(local.tabId);
      else if (place.action === 'join' && targetId) state.showBeside(local.tabId, 'right', targetId);
      else if (place.action === 'swap' && targetId) state.showInPlace(local.tabId, targetId);
      else if (groups) {
        const target = targetId ?? (headers ? headers.at(-1)?.members.at(-1)?.id : tabs.at(-1)?.id);
        if (target) state.reorderTab(local.tabId, target, edge);
      } else state.moveTabToPane(local.tabId, paneId, targetId, edge);
      endTabDrag(transferId);
      // The tab may have left the row it was dragged from, and hears no end of the drag there.
      focusActiveTab();
      void loadTabTransfer().then((module) => module.finishLocalTabTransfer(transferId));
      return;
    }
    void loadTabTransfer().then((module) => module.receiveTabTransfer(
      transferId, paneId, targetId, place.action === 'join' ? { kind: 'side', direction: 'right' } : edge,
    ));
  };

  function onDragOver(event: DragEvent<HTMLElement>) {
    const session = draggedSession(event.dataTransfer);
    if (hostDragging || session) {
      event.preventDefault();
      event.dataTransfer.dropEffect = session ? 'move' : 'copy';
      const place = stripDrop(event, undefined, true);
      setDropIndicator(place ?? null);
      setHostDropOver(!place);
      return;
    }
    const rail = draggedRail(event.dataTransfer);
    if (!rail && !hasTabTransfer(event.dataTransfer)) return;
    if (overflow) {
      const viewport = event.currentTarget;
      const bounds = viewport.getBoundingClientRect();
      const right = bounds.right - (tabActionsRef.current?.offsetWidth ?? 0);
      if (event.clientX < bounds.left + TAB_SCROLL_EDGE) viewport.scrollLeft -= 18;
      else if (event.clientX > right - TAB_SCROLL_EDGE) viewport.scrollLeft += 18;
    }
    if (rail) return handleRailDrag(event, rail);
    const local = activeTabTransfer();
    const dragged = local && tabsById.get(local.tabId);
    const place = stripDrop(event, dragged);
    if (!place) {
      setDropIndicator(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!groups && dragged?.paneId === paneId) {
      // Within one independent strip the moving tab is its own indicator.
      setDropIndicator(null);
      if (performance.now() >= settleUntil.current) {
        const state = useTabsStore.getState();
        if (place.targetId) state.reorderTab(dragged.id, place.targetId, place.edge);
        else state.moveTabToPane(dragged.id, paneId);
      }
      return;
    }
    setDropIndicator((current) =>
      current?.targetId === place.targetId && current.edge === place.edge && current.group === place.group && current.action === place.action
        ? current : place,
    );
  }

  function onDragLeave(event: DragEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDropIndicator(null);
      setHostDropOver(false);
    }
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    setDropIndicator(null);
    const rail = draggedRail(event.dataTransfer);
    if (rail) return handleRailDrag(event, rail);
    const session = draggedSession(event.dataTransfer);
    if (hostDragging || session) {
      event.preventDefault();
      setHostDropOver(false);
      const target = stripDrop(event, undefined, true)?.targetId ?? undefined;
      if (session) {
        if (!groups) focusPane(paneId);
        void resumeDroppedSession(session, target, target ? 'right' : undefined);
      } else openDraggedHosts(paneId, allHostsRef.current, target);
      return;
    }
    const transferId = readTabTransfer(event.dataTransfer);
    if (!transferId) return;
    event.preventDefault();
    const local = activeTabTransfer();
    const place = stripDrop(event, local && tabsById.get(local.tabId));
    if (place) dropTab(transferId, place);
  }

  return {
    hostDropOver, dropIndicator, canSeparate, draggingId,
    dropHandlers: { onDragOver, onDragLeave, onDrop },
  };
}
