import {
  arrangePanes,
  edgeSplit,
  gatherTabs,
  groupCanvas,
  groupKey,
  groupOf,
  editLayouts,
  keepPanes,
  layoutOf,
  previewSplit,
  reorderStrip,
  slot,
  tabsInStrip,
  toSlots,
} from './tab-groups.js';
import {
  evenViews,
  handOver,
  resizeViews,
  viewOfPane,
  viewOfTab,
  viewsAfterTabs,
  type TabView,
} from './tab-views.js';
import { create } from 'zustand';
import {
  equalizeSplits,
  findPane,
  firstPane,
  neighborPaneId,
  panesInOrder,
  parentSplit,
  removePane,
  collapsePane,
  isViewSplit,
  updatePane,
  updateSplitRatio,
  type PaneLeaf,
  type PaneNode,
} from './workspace-layout.js';
import type { TabsState } from './tab-state.js';
import {
  initialPane,
  insertSplit,
  clearVisibleOutput,
  clearOutput,
  replacePaneTabs,
  tabsInOrder,
  windowTabs,
  isOnScreen,
  partOf,
  hasSplit,
  panesOfViews,
  stripWindow,
  windowOf,
  canPlaceTabBeside,
  insertIntoPane,
  arrangeCanvas,
} from './tab-canvas.js';
import { createSessionActions } from './tab-session-actions.js';

export {
  type TabStatus,
  type LoginSequenceProgress,
  type SessionTab,
  type EmptyTab,
  type ViewKind,
  type ViewTab,
  type TerminalTab,
  type TransferableTab,
  type ReconnectOptions,
  type SessionSetEntry,
  type SessionSetLayout,
  type TabArrangement,
} from './tab-state.js';
export type { PaneDirection, PaneLeaf, PaneNode } from './workspace-layout.js';
export {
  tabsInOrder,
  windowTabs,
  tabViewOf,
  isOnScreen,
  canHidePane,
  splitTabIds,
  tabLayout,
  canPlaceTabBeside,
  closableTabIdsToRight,
  insertIntoPane,
} from './tab-canvas.js';
export {
  isEmptyTab,
  HOST_MONITOR_TAB_TITLE,
  HOSTS_TAB_TITLE,
  VIEW_TAB_DETAILS,
  isRemoteSessionTab,
  isMultiExecTarget,
  tabLostConnection,
} from './tab-session-actions.js';

/** Keyboard resize step, as a fraction of the split's own extent. */
export const PANE_RESIZE_STEP = 0.04;

/** Swap two leaves without changing the enclosing split ratios. */
function swapLeaves(node: PaneNode, a: PaneLeaf, b: PaneLeaf): PaneNode {
  if (node.type === 'pane') return node === a ? b : node === b ? a : node;
  const [left, right] = node.children;
  const first = swapLeaves(left, a, b);
  const second = swapLeaves(right, a, b);
  return first === left && second === right ? node : { ...node, children: [first, second] };
}

const initial = initialPane();

export const useTabsStore = create<TabsState>()((commit, get) => {
  // The one shared strip is made of the tab views. Existing open/close/attach
  // operations update the tab list: the tab views follow it in the same
  // commit, and the canvas and what is in focus follow the tab views, so
  // subscribers never see dangling pane ids.
  const set = (change: Partial<TabsState> | ((state: TabsState) => Partial<TabsState>)) =>
    commit((state) => {
      const patch = typeof change === 'function' ? change(state) : change;
      if (patch === state) return patch;
      // Independent strips have no tab views.
      if (patch.groups === null) return { ...patch, tabViews: [], viewId: '' };
      if (!state.groups && !patch.tabViews) return patch;
      if (!patch.tabViews && patch.tabs && (patch.tabs.length !== state.tabs.length ||
          patch.tabs.some((tab, i) => tab.id !== state.tabs[i]?.id ||
            (tab.profile !== state.tabs[i]?.profile && groupKey(tab) !== groupKey(state.tabs[i]!))))) {
        const activeId = patch.activeId === undefined ? state.activeId : patch.activeId;
        return windowOf(state, { ...patch, ...viewsAfterTabs(state, patch.tabs, activeId), tiling: null });
      }
      return windowOf(state, patch);
    });
  /** The tab view of a tab, or the one in focus where none is named. */
  const viewFor = (id?: string | null): TabView | undefined => {
    const { tabViews, viewId } = get();
    return (id ? viewOfTab(tabViews, id) : undefined) ?? tabViews.find((view) => view.id === viewId);
  };
  /** The pane that fills a tab view, if one does. */
  const zoomIn = (view: TabView): string | null => {
    const { zoomedPaneId } = get();
    return zoomedPaneId && groupOf(view.groups, zoomedPaneId) ? zoomedPaneId : null;
  };
  /**
   * Leave a tab view as an action made it, with the focus in it unless that is
   * to stay where it is. `zoom` is the pane that fills the view from then on:
   * null for none, and left out where what fills it goes on doing so.
   */
  const commitView = (next: TabView, zoom?: string | null, focus = true) =>
    set((state) => ({
      tabViews: state.tabViews.map((view) => (view.id === next.id ? next : view)),
      ...(focus && { viewId: next.id }),
      // A pane that fills another tab view goes on doing so.
      ...(zoom !== undefined && { zoomedPaneId: zoom ?? (zoomIn(next) ? null : state.zoomedPaneId) }),
    }));
  /**
   * The tab view an action shows a tab in: that of the tab it is put beside,
   * else the one in focus. A tab of another tab view joins its row first.
   */
  const hostFor = (id: string, beside?: string | null): TabView | undefined => {
    const host = beside ? viewOfTab(get().tabViews, beside) : viewFor();
    if (!host || viewOfTab(get().tabViews, id) === host) return host;
    const joined = handOver(get(), id, { viewId: host.id }, { quiet: true });
    if (!joined) return undefined;
    set(joined);
    return get().tabViews.find((view) => view.id === host.id);
  };
  /** Put a stage on screen in a tab view, with one of its tabs in focus. `zoom` keeps one pane filling the view. */
  const showStage = (
    view: TabView, stage: PaneNode, id: string, zoom = false, previous: PaneNode | null = view.stage, focus = true,
  ) => {
    const state = get();
    const tab = state.tabs.find((item) => item.id === id);
    if (!tab || !findPane(stage, id)) return;
    let { groups } = view;
    const selecting = view.layouts.some((layout) => layout === stage)
      || (stage.type === 'pane' && !previous && !layoutOf(view.layouts, id));
    const layouts = selecting ? view.layouts : editLayouts(view.layouts, stage, previous);
    if (!selecting && !state.groupHeaders) {
      for (const layout of layouts) {
        if (view.layouts.includes(layout)) continue;
        const before = layoutOf(view.layouts, firstPane(layout).id);
        const members = panesInOrder(layout);
        const old = before && panesInOrder(before);
        if (old?.length === members.length && old.every((leaf, i) => leaf.id === members[i]!.id)) continue;
        groups = gatherTabs(groups, layout, layout === stage && previous && !findPane(previous, id) ? id : undefined);
      }
    }
    commitView({ ...view, groups, layouts, stage, front: id }, zoom && stage.type === 'split' ? tab.paneId : null, focus);
  };
  /** Change what a tab view has on screen: the one in focus, unless another is named. The focus stays where it is. */
  const changeStage = (change: (node: PaneNode) => PaneNode, view = viewFor()) => {
    if (view) showStage(view, change(view.stage), view.front, false, view.stage, false);
  };
  /** While the window tiles, lay its tabs out again once one opens or closes. */
  const retile = () => {
    const state = get();
    if (!state.tiling) return;
    // A zoom stays while the grid does, if it still shows the focused pane.
    const zoomedPaneId = state.zoomedPaneId === state.activePaneId ? null : state.zoomedPaneId;
    const arranged = arrangeCanvas({ ...state, zoomedPaneId }, state.tiling);
    if (arranged) set(arranged);
  };

  return {
    ...createSessionActions(set, get, retile, viewFor),
    groups: null,
    groupHeaders: false,
    toggleGroupHeaders: () => set((state) => ({ groupHeaders: !state.groupHeaders })),
    stage: null,
    layouts: [],
    tabViews: [],
    viewId: '',
    focusTabView: (viewId) => {
      const state = get();
      if (viewId !== state.viewId && state.tabViews.some((view) => view.id === viewId)) set({ viewId });
    },
    moveTabToNewView: (id, where) => {
      const state = get();
      const own = viewOfTab(state.tabViews, id);
      if (!own) return false;
      const moved = handOver(state, id, 'edge' in where ? where : { side: where.side, beside: where.beside ?? own.id });
      if (moved) set(moved);
      return !!moved;
    },
    moveTabToView: (id, viewId, at) => {
      const state = get();
      const own = viewOfTab(state.tabViews, id);
      if (!own) return false;
      if (own.id === viewId) {
        // In its own row it only changes places.
        if (at?.target && at.target !== id) state.reorderTab(id, at.target, at.edge ?? 'after');
        get().activate(id);
        return true;
      }
      const moved = handOver(state, id, { viewId }, { at });
      if (moved) set(moved);
      return !!moved;
    },
    showBeside: (id, direction, source, previousStage) => {
      const host = hostFor(id, source);
      if (!host) return;
      const origin = host.groups.find((group) => group.key === (source ?? host.front));
      const target = host.groups.find((group) => group.key === id);
      if (!target || !origin || target === origin) return;
      const base = previousStage ?? layoutOf(host.layouts, origin.key) ?? slot(origin);
      const others = removePane(base, id) ?? slot(origin);
      showStage(host, previewSplit(others, origin.key, direction, slot(target)), id, false, base);
    },
    showAtEdge: (id, direction, previousStage) => {
      const host = hostFor(id);
      const target = host?.groups.find((group) => group.key === id);
      if (!host || !target) return;
      const base = previousStage ?? host.stage;
      const others = keepPanes(base, new Set(host.groups.map((group) => group.key).filter((key) => key !== id)));
      showStage(host, others ? edgeSplit(others, direction, slot(target)) : slot(target), id, false, base);
    },
    showInPlace: (id, placeOf) => {
      const host = hostFor(id, placeOf);
      if (!host) return;
      const target = host.groups.find((group) => group.key === id);
      const stage = layoutOf(host.layouts, placeOf);
      if (!stage) {
        get().activate(id);
        return;
      }
      const place = findPane(stage, placeOf);
      if (!target || !place || id === placeOf) return;
      const own = findPane(stage, id);
      if (own) {
        showStage(host, swapLeaves(stage, own, place), id, false, stage);
        return;
      }
      // A pane that fills its tab view keeps doing so when what it shows is replaced.
      const state = get();
      const zoomed = state.zoomedPaneId === state.tabs.find((tab) => tab.id === placeOf)?.paneId;
      showStage(host, updatePane(stage, placeOf, () => slot(target)), id, zoomed, stage);
    },
    showAlone: (ids) => {
      const view = viewFor(ids[0]);
      if (!view) return;
      const open = ids.filter((id) => view.groups.some((group) => group.key === id));
      if (!open.length) return;
      // Those in view keep their arrangement. Out of sight, the first of them takes the view.
      const next = keepPanes(view.stage, new Set(open)) ?? slot(view.groups.find((group) => group.key === open[0])!);
      showStage(view, next, findPane(next, view.front) ? view.front : firstPane(next).id, false, null);
    },
    separateTab: (id) => {
      if (get().hidePanes([id])) return;
      const view = viewOfTab(get().tabViews, id);
      const group = view?.groups.find((item) => item.key === id);
      if (view && group && layoutOf(view.layouts, id)) commitView({ ...view, layouts: editLayouts(view.layouts, slot(group)) });
    },
    hidePanes: (ids) => {
      const view = viewFor(ids[0]);
      if (!view) return false;
      const { stage, front } = view;
      const leaving = new Set(ids.filter((id) => findPane(stage, id)));
      const staying = panesInOrder(stage).map((pane) => pane.id).filter((id) => !leaving.has(id));
      const rest = keepPanes(stage, new Set(staying));
      if (!leaving.size || !rest) return false;
      // The focus stays where it is, or goes to the pane that takes the room.
      const heir = leaving.has(front) ? collapsePane(stage, front)?.focus.id : front;
      showStage(view, rest, heir && findPane(rest, heir) ? heir : firstPane(rest).id);
      return true;
    },
    setGrouped: (on) => {
      const state = get();
      if (on === !!state.groups) return;
      if (on) set(stripWindow(groupCanvas(state.tabs, state.activeId, { initialRoot: state.root })));
      // Each pane on screen gets a strip of its own, with the other tabs of its tab view.
      else set(panesOfViews(state));
    },
    layoutPanes: (mode) => {
      const view = viewFor();
      if (view) showStage(view, arrangePanes(view.stage, view.front, mode), view.front);
    },
    showTogether: (root) => {
      const ids = panesInOrder(root).map((leaf) => leaf.activeTabId);
      const view = viewFor(ids[0]);
      if (!view || ids.some((id) => !id || !view.groups.some((group) => group.key === id))) return;
      showStage(view, toSlots(root), ids.includes(view.front) ? view.front : ids[0]!, false, null);
    },
    fillPane: (id, placeOf, direction, edge) => {
      const host = hostFor(id, placeOf);
      const target = host?.groups.find((group) => group.key === placeOf);
      const opened = host?.groups.find((group) => group.key === id);
      if (!host || !target || !opened || target === opened) return;
      const destination = layoutOf(host.layouts, placeOf) ?? slot(target);
      const source = layoutOf(host.layouts, id) ?? slot(opened);
      if (source === destination) return get().showInPlace(id, placeOf);
      const next = !direction ? updatePane(destination, placeOf, () => source)
        : edge ? edgeSplit(destination, direction, source) : previewSplit(destination, placeOf, direction, source);
      showStage(host, next, id, false, destination);
    },
    swapPanes: (first, second) => {
      const { tabViews } = get();
      const from = viewOfPane(tabViews, first);
      const to = viewOfPane(tabViews, second);
      if (!from || !to || first === second) return false;
      const one = groupOf(from.groups, first)!;
      const other = groupOf(to.groups, second)!;
      if (from !== to) {
        // From another tab view, a pane takes the place of the one it is put on.
        get().showInPlace(one.key, other.key);
        return get().activeId === one.key;
      }
      const a = findPane(from.stage, one.key);
      const b = findPane(from.stage, other.key);
      if (!a || !b) return false;
      showStage(from, swapLeaves(from.stage, a, b), from.front);
      return true;
    },
    tabs: [],
    unreadOutputIds: new Set(),
    root: initial,
    activePaneId: initial.id,
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
    activate: (id) => {
      const state = get();
      if (state.groups) {
        const view = viewOfTab(state.tabViews, id);
        const group = view?.groups.find((item) => item.key === id);
        if (!view || !group) return;
        const stage = layoutOf(view.layouts, id) ?? slot(group);
        showStage(view, stage, id, stage === view.stage && !!zoomIn(view), null);
        return;
      }
      set((state) => {
        const tab = state.tabs.find((candidate) => candidate.id === id);
        if (!tab) return state;
        const root = updatePane(state.root, tab.paneId, (pane) => ({ ...pane, activeTabId: id }));
        const zoomedPaneId = state.zoomedPaneId === tab.paneId ? state.zoomedPaneId : null;
        return {
          unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, root, zoomedPaneId),
          root,
          activePaneId: tab.paneId,
          activeId: id,
          zoomedPaneId,
        };
      });
    },
    focusPane: (paneId) => {
      const state = get();
      if (state.groups) {
        const tab = state.tabs.find((item) => item.paneId === paneId);
        if (tab && tab.id !== state.activeId) state.activate(tab.id);
        return;
      }
      set((state) => {
        const pane = findPane(state.root, paneId);
        if (!pane) return state;
        const zoomedPaneId = state.zoomedPaneId === paneId ? state.zoomedPaneId : null;
        return {
          unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, state.root, zoomedPaneId),
          activePaneId: paneId,
          activeId: pane.activeTabId,
          zoomedPaneId,
        };
      });
    },
    cycle: (backwards) => {
      const state = get();
      if (state.groups) {
        const ordered = tabsInOrder(state.root, state.tabs, state.groups, state.groupHeaders);
        const i = ordered.findIndex((tab) => tab.id === state.activeId);
        const next = ordered[(i + (backwards ? -1 : 1) + ordered.length) % ordered.length];
        if (next) state.activate(next.id);
        return;
      }
      set((state) => {
        const paneTabs = state.tabs.filter((tab) => tab.paneId === state.activePaneId);
        if (paneTabs.length < 2) return state;
        const index = paneTabs.findIndex((tab) => tab.id === state.activeId);
        const next = (index + (backwards ? -1 : 1) + paneTabs.length) % paneTabs.length;
        const activeId = paneTabs[next]!.id;
        return {
          unreadOutputIds: clearOutput(state.unreadOutputIds, activeId),
          activeId,
          root: updatePane(state.root, state.activePaneId, (pane) => ({ ...pane, activeTabId: activeId })),
        };
      });
    },
    activateTabIndex: (index) => {
      const state = get();
      const target = windowTabs(state)[index];
      if (!target || target.id === state.activeId) return !!target;
      state.activate(target.id);
      return true;
    },
    moveTabWithinPane: (offset) => {
      const state = get();
      if (state.groups) {
        const active = state.tabs.find((tab) => tab.id === state.activeId);
        if (!active) return false;
        const ordered = tabsInStrip(state.groups, state.tabs, state.groupHeaders);
        const next = ordered[ordered.indexOf(active) + offset];
        return !!next && state.reorderTab(active.id, next.id, offset < 0 ? 'before' : 'after');
      }
      const paneTabs = state.tabs.filter((tab) => tab.paneId === state.activePaneId);
      const position = paneTabs.findIndex((tab) => tab.id === state.activeId);
      const swapWith = paneTabs[position + offset];
      if (position < 0 || !swapWith || !!swapWith.pinned !== !!paneTabs[position]!.pinned) {
        return false;
      }
      return state.reorderTab(
        paneTabs[position]!.id,
        swapWith.id,
        offset < 0 ? 'before' : 'after',
      );
    },
    reorderTab: (id, targetId, edge) => {
      const state = get();
      const tab = state.tabs.find((candidate) => candidate.id === id);
      const target = state.tabs.find((candidate) => candidate.id === targetId);
      if (!tab || !target || tab.id === target.id) return false;
      if (state.groups) {
        const own = viewOfTab(state.tabViews, id);
        const onto = viewOfTab(state.tabViews, targetId);
        if (!own || !onto) return false;
        // Onto a tab of another row, a tab changes rows and stands at that place.
        if (onto !== own) return state.moveTabToView(id, onto.id, { target: targetId, edge });
        const groups = reorderStrip(own.groups, state.tabs, state.groupHeaders, tab, target, edge);
        if (groups === own.groups) return false;
        commitView({ ...own, groups }, undefined, false);
        return true;
      }
      if (tab.paneId !== target.paneId || !!tab.pinned !== !!target.pinned) return false;
      return state.moveTabToPane(id, target.paneId, targetId, edge);
    },
    moveTabToPane: (id, paneId, targetId, edge = 'after') => {
      const state = get();
      const tab = state.tabs.find((candidate) => candidate.id === id);
      if (!tab || !findPane(state.root, paneId) || targetId === id) return false;
      if (state.groups) return state.swapPanes(tab.paneId, paneId);
      if (targetId && !state.tabs.some((candidate) => candidate.id === targetId && candidate.paneId === paneId)) {
        return false;
      }
      const sourceId = tab.paneId;
      const sourceTabs = state.tabs.filter((candidate) => candidate.paneId === sourceId);
      const others = state.tabs.filter((candidate) => candidate.id !== id);
      const tabs = insertIntoPane(others, tab, paneId, targetId, edge);
      if (
        state.tabs.every(
          (candidate, index) =>
            candidate.id === tabs[index]?.id && candidate.paneId === tabs[index]?.paneId,
        )
      ) {
        return false;
      }
      if (sourceId === paneId) {
        set({ tabs });
        return true;
      }

      const sourceIndex = sourceTabs.findIndex((candidate) => candidate.id === id);
      const remaining = tabs.filter((candidate) => candidate.paneId === sourceId);
      const previousSourceActiveId = findPane(state.root, sourceId)?.activeTabId;
      const sourceActiveId = previousSourceActiveId === id
        ? remaining[Math.min(sourceIndex, remaining.length - 1)]?.id ?? null
        : previousSourceActiveId ?? null;
      let root = updatePane(state.root, sourceId, (pane) => ({ ...pane, activeTabId: sourceActiveId }));
      root = updatePane(root, paneId, (pane) => ({ ...pane, activeTabId: id }));
      let zoomedPaneId = state.zoomedPaneId;
      if (remaining.length === 0) {
        const collapsed = collapsePane(root, sourceId);
        if (collapsed) {
          root = collapsed.root;
          if (zoomedPaneId === sourceId) zoomedPaneId = null;
        }
      }
      const nextZoomedPaneId = zoomedPaneId === paneId ? zoomedPaneId : null;
      set({
        tabs,
        root,
        unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, tabs, root, nextZoomedPaneId),
        activePaneId: paneId,
        activeId: id,
        zoomedPaneId: nextZoomedPaneId,
        tiling: null,
      });
      return true;
    },
    setPinned: (id, pinned) => {
      const state = get();
      const tab = state.tabs.find((candidate) => candidate.id === id);
      if (!tab || !!tab.pinned === pinned) return false;
      const paneTabs = state.tabs.filter((candidate) => candidate.paneId === tab.paneId);
      const reordered = paneTabs.filter((candidate) => candidate.id !== id);
      const boundary = reordered.findIndex((candidate) => !candidate.pinned);
      const index = boundary < 0 ? reordered.length : boundary;
      reordered.splice(index, 0, { ...tab, pinned: pinned || undefined });
      set({ tabs: replacePaneTabs(state.tabs, tab.paneId, reordered) });
      return true;
    },
    split: (paneId, direction) => {
      if (get().groups) return undefined;
      let created: string | undefined;
      set((state) => {
        if (!findPane(state.root, paneId)) return state;
        const { root, pane } = insertSplit(state.root, paneId, direction);
        created = pane.id;
        return {
          root,
          unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, root, null),
          activePaneId: pane.id,
          activeId: null,
          zoomedPaneId: null,
          tiling: null,
        };
      });
      return created;
    },
    closePane: (paneId) => {
      set((state) => {
        const collapsed = collapsePane(partOf(state, paneId), paneId);
        if (!collapsed) return state;
        const focused = state.activePaneId === paneId;
        const zoomedPaneId = state.zoomedPaneId === paneId ? null : state.zoomedPaneId;
        const closedIds = new Set(
          state.tabs.filter((tab) => tab.paneId === paneId).map((tab) => tab.id),
        );
        const remainingOutputIds = new Set(
          [...state.unreadOutputIds].filter((id) => !closedIds.has(id)),
        );
        const tabs = state.tabs.filter((tab) => tab.paneId !== paneId);
        return {
          tabs,
          root: collapsed.root,
          unreadOutputIds: clearVisibleOutput(remainingOutputIds, tabs, collapsed.root, zoomedPaneId),
          zoomedPaneId,
          activePaneId: focused ? collapsed.focus.id : state.activePaneId,
          activeId: focused ? collapsed.focus.activeTabId : state.activeId,
        };
      });
      retile();
    },
    focusPaneDirection: (direction) => {
      const state = get();
      const target = neighborPaneId(state.root, state.activePaneId, direction);
      if (!target) return false;
      state.focusPane(target);
      return true;
    },
    cyclePane: (backwards) => {
      const state = get();
      const panes = panesInOrder(state.root);
      if (panes.length < 2) return false;
      const index = panes.findIndex((pane) => pane.id === state.activePaneId);
      const next = panes[(index + (backwards ? -1 : 1) + panes.length) % panes.length]!;
      state.focusPane(next.id);
      return true;
    },
    moveTabToDirection: (direction) => {
      const state = get();
      const tab = state.tabs.find((candidate) => candidate.id === state.activeId);
      if (!tab) return false;
      const sourceId = tab.paneId;
      const sourceTabs = state.tabs.filter((candidate) => candidate.paneId === sourceId);
      const neighbor = neighborPaneId(state.root, sourceId, direction);
      // Past the edge of its own tab view, a tab joins the row of the next one.
      const next = neighbor ? viewOfPane(state.tabViews, neighbor) : undefined;
      if (next && next.id !== state.viewId) return state.moveTabToView(tab.id, next.id);
      // Splitting off the only tab of a pane would just move the pane around.
      if (!neighbor && sourceTabs.length < 2) return false;
      const targetId = neighbor ?? state.split(sourceId, direction);
      return targetId ? get().moveTabToPane(tab.id, targetId) : false;
    },
    moveTabToNewPane: (id, direction) => {
      const state = get();
      const tab = state.tabs.find((candidate) => candidate.id === id);
      if (!tab) return false;
      const sourceTabs = state.tabs.filter((candidate) => candidate.paneId === tab.paneId);
      // Splitting away the only tab would leave an empty source pane and merely
      // relocate the session, rather than turning a tabbed pair into two panes.
      if (sourceTabs.length < 2) return false;
      const targetId = state.split(tab.paneId, direction);
      return targetId ? get().moveTabToPane(tab.id, targetId) : false;
    },
    placeTabBeside: (id, paneId, direction) => {
      const state = get();
      const tab = state.tabs.find((candidate) => candidate.id === id);
      if (!tab || !canPlaceTabBeside(state, id, paneId)) return false;
      if (!state.groups) {
        const created = state.split(paneId, direction);
        return created ? get().moveTabToPane(id, created) : false;
      }
      const beside = state.tabs.find((candidate) => candidate.paneId === paneId);
      if (!beside || !isOnScreen(state, beside.id)) return false;
      state.showBeside(id, direction, beside.id);
      return get().activeId === id;
    },
    toggleZoom: (paneId) => {
      const state = get();
      const target = paneId ?? state.activePaneId;
      if (state.groups) {
        // A pane fills its own tab view: the others stay beside it.
        const view = viewOfPane(state.tabViews, target);
        const group = view && groupOf(view.groups, target);
        if (!view || !group || view.stage.type === 'pane' || !findPane(view.stage, group.key)) return false;
        commitView({ ...view, front: group.key }, state.zoomedPaneId === target ? null : target);
        return true;
      }
      if (state.root.type === 'pane' && !state.zoomedPaneId) return false;
      const pane = findPane(state.root, target);
      if (!pane) return false;
      const zoomedPaneId = state.zoomedPaneId === target ? null : target;
      set({
        unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, state.root, zoomedPaneId),
        zoomedPaneId,
        activePaneId: target,
        activeId: pane.activeTabId,
      });
      return true;
    },
    resizeSplit: (splitId, ratio) => {
      if (get().groups) {
        const { tabViews } = get();
        if (isViewSplit(splitId)) {
          // The tab views on either side of the split share what it gives them, as the panes of a split do.
          const resized = resizeViews(tabViews, splitId, ratio);
          if (resized !== tabViews) set({ tabViews: [...resized] });
          return;
        }
        // A split is resized in the tab view it belongs to, which leaves the focus where it is.
        const owner = tabViews.find((view) => hasSplit(view.stage, splitId));
        if (owner) changeStage((node) => updateSplitRatio(node, splitId, ratio), owner);
        return;
      }
      set((state) => {
        const root = updateSplitRatio(state.root, splitId, ratio);
        return root === state.root ? state : { root, tiling: null };
      });
    },
    resizeActivePane: (delta) => {
      const state = get();
      const parent = parentSplit(state.root, state.activePaneId);
      if (!parent) return false;
      const ratio = parent.split.ratio + (parent.branch === 0 ? delta : -delta);
      const root = updateSplitRatio(state.root, parent.split.id, ratio);
      if (root !== state.root) {
        if (state.groups) state.resizeSplit(parent.split.id, ratio);
        else set({ root, tiling: null });
      }
      return true;
    },
    equalizePanes: () => {
      const state = get();
      if (state.root.type === 'pane') return false;
      if (state.groups) {
        changeStage(equalizeSplits);
        // The tab views share the window evenly too.
        const even = evenViews(get().tabViews);
        if (even !== get().tabViews) set({ tabViews: [...even] });
      } else set({ root: equalizeSplits(state.root), tiling: null });
      return true;
    },
    arrangeTabs: (layout) => {
      const state = get();
      if (state.groups) {
        const view = viewFor();
        if (layout !== 'tabs') state.layoutPanes(layout);
        else if (view?.stage.type !== 'split') return false;
        else showStage(view, slot(view.groups.find((group) => group.key === view.front)!), view.front);
        return true;
      }
      const tiling = layout === 'tabs' ? null : layout;
      const arranged = arrangeCanvas(state, layout);
      if (!arranged && state.tiling === tiling) return false;
      set({ ...arranged, tiling });
      return true;
    },
    stopTiling: () => set({ tiling: null }),
  };
});

let recentIds: readonly string[] = [];

/** The tabs that were in front, the one in front now first. */
export const recentTabIds = (): readonly string[] => recentIds;

useTabsStore.subscribe(({ tabs, activeId }, previous) => {
  if (activeId === previous.activeId && tabs.length === previous.tabs.length) return;
  const open = new Set(tabs.map((tab) => tab.id));
  recentIds = [...new Set(activeId ? [activeId, ...recentIds] : recentIds)].filter((id) => open.has(id));
});
