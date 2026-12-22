import {
  groupCanvas,
  groupKey,
  independentStrips,
  layoutOf,
  slot,
  tabsInStrip,
  type TabGroup,
} from './tab-groups.js';
import {
  canFill,
  tabsInViews,
  viewCanvas,
  viewOfPane,
  viewOfTab,
  viewRoot,
  viewsOfCanvas,
  type TabView,
} from './tab-views.js';
import type { WorkspaceLayoutV1 } from '@muxus/shared';
import {
  findPane,
  firstPane,
  flattenPaneLayout,
  panesInOrder,
  placesPaneFirst,
  splitAxis,
  isViewSplit,
  staysBesideZoom,
  updatePane,
  visibleTabIds,
  type LayoutRect,
  type PaneDirection,
  type PaneLeaf,
  type PaneNode,
  type SplitNode,
} from './workspace-layout.js';
import type { TerminalTab, TabArrangement, TabsState } from './tab-state.js';

let nextId = 1;
export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${nextId++}`;

export const initialPane = (): PaneLeaf => ({ id: newId('pane'), type: 'pane', activeTabId: null });

/** Split a pane in place, returning the tree plus the pane that was added. */
export function insertSplit(
  root: PaneNode,
  paneId: string,
  direction: PaneDirection,
): { root: PaneNode; pane: PaneLeaf } {
  const pane = initialPane();
  return {
    pane,
    root: updatePane(root, paneId, (existing) => ({
      id: newId('split'),
      type: 'split',
      direction: splitAxis(direction),
      ratio: 0.5,
      children: placesPaneFirst(direction) ? [pane, existing] : [existing, pane],
    })),
  };
}

/** Whether a terminal, rather than one of its editors, is visible on the canvas. */
export function terminalIsVisible(
  tab: TerminalTab,
  root: PaneNode,
  zoomedPaneId: string | null,
): boolean {
  return (
    (!tab.activeEditorPath || !!tab.terminalShown) &&
    (!zoomedPaneId || zoomedPaneId === tab.paneId || staysBesideZoom(root, tab.paneId, zoomedPaneId)) &&
    findPane(root, tab.paneId)?.activeTabId === tab.id
  );
}

/** Drop notifications for every terminal currently visible on the canvas. */
export function clearVisibleOutput(
  unreadOutputIds: Set<string>,
  tabs: readonly TerminalTab[],
  root: PaneNode,
  zoomedPaneId: string | null,
): Set<string> {
  if (unreadOutputIds.size === 0) return unreadOutputIds;
  const next = new Set(unreadOutputIds);
  for (const tab of tabs) {
    if (next.has(tab.id) && terminalIsVisible(tab, root, zoomedPaneId)) {
      next.delete(tab.id);
      if (next.size === 0) break;
    }
  }
  return next.size === unreadOutputIds.size ? unreadOutputIds : next;
}

/** Remove one tab from the unread set without allocating when it is already read. */
export function clearOutput(unreadOutputIds: Set<string>, id: string): Set<string> {
  if (!unreadOutputIds.has(id)) return unreadOutputIds;
  const next = new Set(unreadOutputIds);
  next.delete(id);
  return next;
}

/** Replace one pane's ordered tabs without disturbing the other panes' slots. */
export function replacePaneTabs(
  tabs: readonly TerminalTab[],
  paneId: string,
  paneTabs: readonly TerminalTab[],
): TerminalTab[] {
  let index = 0;
  return tabs.map((tab) => tab.paneId === paneId ? paneTabs[index++]! : tab);
}

/** Tabs in deterministic window-wide order: panes first, then each strip left-to-right. */
export function tabsInOrder(
  root: PaneNode,
  tabs: readonly TerminalTab[],
  groups?: readonly TabGroup[] | null,
  groupHeaders = false,
): TerminalTab[] {
  if (groups) return tabsInStrip(groups, tabs, groupHeaders);
  const byPane = new Map<string, TerminalTab[]>();
  for (const tab of tabs) {
    const paneTabs = byPane.get(tab.paneId);
    if (paneTabs) paneTabs.push(tab);
    else byPane.set(tab.paneId, [tab]);
  }
  const ordered: TerminalTab[] = [];
  for (const pane of panesInOrder(root)) {
    ordered.push(...(byPane.get(pane.id) ?? []));
    byPane.delete(pane.id);
  }
  for (const other of byPane.values()) ordered.push(...other);
  return ordered;
}

/**
 * Every tab in window-wide order, which Alt+N counts by: each row of tabs in
 * turn with the one shared strip, else panes first, then each strip.
 */
export function windowTabs(
  state: Pick<TabsState, 'root' | 'tabs' | 'groups' | 'groupHeaders' | 'tabViews'>,
): TerminalTab[] {
  return state.groups ? tabsInViews(state.tabViews, state.tabs, state.groupHeaders) : tabsInOrder(state.root, state.tabs);
}

/** The tab view a tab is in, with one shared strip. */
export function tabViewOf(state: Pick<TabsState, 'tabViews'>, id: string): TabView | undefined {
  return viewOfTab(state.tabViews, id);
}

/** Whether a tab's pane is on screen, with one shared strip: among the panes its tab view shows. */
export function isOnScreen(state: Pick<TabsState, 'tabViews'>, id: string): boolean {
  const view = viewOfTab(state.tabViews, id);
  return !!view && !!findPane(view.stage, id);
}

/** Whether a tab's pane can leave the screen: it is in view, and something else of its tab view stays. */
export function canHidePane(state: Pick<TabsState, 'tabViews'>, id: string): boolean {
  return viewOfTab(state.tabViews, id)?.stage.type === 'split' && isOnScreen(state, id);
}

/** The tabs of the split in focus: what its tab view has on screen or, with independent strips, all of the pane. */
export function splitTabIds(
  { tabs, tabViews, activePaneId, zoomedPaneId }: Pick<TabsState, 'tabs' | 'tabViews' | 'activePaneId' | 'zoomedPaneId'>,
): string[] {
  const view = viewOfPane(tabViews, activePaneId);
  return view
    ? visibleTabIds(viewRoot(view), zoomedPaneId)
    : tabs.filter((tab) => tab.paneId === activePaneId).map((tab) => tab.id);
}

/** The layout a tab is tiled in. */
export function tabLayout(state: Pick<TabsState, 'tabViews'>, id: string): SplitNode | undefined {
  return layoutOf(viewOfTab(state.tabViews, id)?.layouts ?? [], id);
}

/** The panes a pane shares its tab view with: the whole canvas, with independent strips. */
export function partOf(state: Pick<TabsState, 'root' | 'tabViews'>, paneId: string): PaneNode {
  const view = viewOfPane(state.tabViews, paneId);
  return view ? viewRoot(view) : state.root;
}

export function hasSplit(node: PaneNode, splitId: string): boolean {
  return node.type === 'split' && (node.id === splitId || node.children.some((child) => hasSplit(child, splitId)));
}

/** The splits between the tab views become ordinary ones once each pane has a strip of its own. */
function withoutFrame(root: PaneNode): PaneNode {
  if (root.type !== 'split' || !isViewSplit(root.id)) return root;
  return { ...root, id: newId('split'), children: [withoutFrame(root.children[0]), withoutFrame(root.children[1])] };
}

/**
 * The window with a strip on every pane. Each pane the tab views showed keeps
 * its place, and the tabs a tab view had out of sight join a pane of that tab
 * view: the one of their own host if it shows one, else the one it had in
 * front. So a row of tabs becomes the strip of a pane.
 */
export function panesOfViews(state: Pick<TabsState, 'root' | 'tabs' | 'tabViews' | 'activePaneId' | 'zoomedPaneId'>) {
  if (state.tabViews.length < 2) return independentStrips({ ...state, root: withoutFrame(state.root) });
  // A pane that filled its tab view is all that tab view showed.
  const views = state.tabViews.map((view) => {
    const filled = view.groups.find((group) => group.root.id === state.zoomedPaneId);
    return filled ? { ...view, stage: slot(filled), front: filled.key } : view;
  });
  const tabOf = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const home = new Map<string, string>();
  for (const view of views) {
    const shown = new Set(panesInOrder(view.stage).map((leaf) => leaf.id));
    const front = view.groups.find((group) => group.key === view.front)?.root.id;
    const hosts = new Map<string, string>();
    for (const group of view.groups) {
      const tab = tabOf.get(group.key);
      if (tab && shown.has(group.key) && !hosts.has(groupKey(tab))) hosts.set(groupKey(tab), group.root.id);
    }
    for (const group of view.groups) {
      const tab = tabOf.get(group.key);
      const pane = (tab && hosts.get(groupKey(tab))) ?? front;
      if (tab && pane && !shown.has(group.key)) home.set(tab.id, pane);
    }
  }
  const root = withoutFrame(viewCanvas(views));
  return independentStrips({
    root,
    tabs: state.tabs.map((tab) => (home.has(tab.id) ? { ...tab, paneId: home.get(tab.id)! } : tab)),
    activePaneId: findPane(root, state.activePaneId) ? state.activePaneId : firstPane(root).id,
    zoomedPaneId: null,
  });
}

/** A window whose one strip was worked out anew, as its tab views: those a workspace was saved with, else one. */
export function stripWindow(canvas: ReturnType<typeof groupCanvas>, layout?: WorkspaceLayoutV1): Partial<TabsState> {
  const tabViews = viewsOfCanvas(canvas, layout);
  const live = (canvas.activeId ? viewOfTab(tabViews, canvas.activeId) : undefined) ?? tabViews[0];
  return { tabs: canvas.tabs, tabViews, viewId: live?.id ?? '', zoomedPaneId: null, tiling: null };
}

/**
 * The window as its tab views make it: the canvas with what each of them
 * shows, and the strip, the tab and the pane of the one in focus. Every
 * change to the one shared strip ends here.
 */
export function windowOf(state: TabsState, patch: Partial<TabsState>): Partial<TabsState> {
  const tabViews = patch.tabViews ?? state.tabViews;
  const tabs = patch.tabs ?? state.tabs;
  const unread = patch.unreadOutputIds ?? state.unreadOutputIds;
  const live = tabViews.find((view) => view.id === (patch.viewId ?? state.viewId)) ?? tabViews[0];
  if (!live) {
    // A window without tabs has one empty pane, which is where the next tab opens.
    const given = patch.root ?? state.root;
    const root = given.type === 'pane' && !given.activeTabId ? given : initialPane();
    return {
      ...patch,
      tabViews,
      viewId: '',
      groups: state.groups?.length === 0 ? state.groups : [],
      layouts: state.layouts.length === 0 ? state.layouts : [],
      stage: null,
      root,
      activeId: null,
      activePaneId: root.id,
      zoomedPaneId: null,
      unreadOutputIds: unread,
    };
  }
  const root = viewCanvas(tabViews, state);
  const asked = patch.zoomedPaneId === undefined ? state.zoomedPaneId : patch.zoomedPaneId;
  const zoomedPaneId = asked && canFill(tabViews, asked) ? asked : null;
  return {
    ...patch,
    tabViews,
    viewId: live.id,
    groups: live.groups,
    layouts: live.layouts,
    stage: live.stage,
    root,
    activeId: live.front,
    activePaneId: tabs.find((tab) => tab.id === live.front)?.paneId ?? firstPane(viewRoot(live)).id,
    zoomedPaneId,
    unreadOutputIds: root === state.root && zoomedPaneId === state.zoomedPaneId
      ? unread : clearVisibleOutput(unread, tabs, root, zoomedPaneId),
  };
}

/** Whether placing a tab beside a pane would change what is on screen. */
export function canPlaceTabBeside(
  state: Pick<TabsState, 'tabs' | 'groups' | 'tabViews'>,
  id: string,
  paneId: string,
): boolean {
  const tab = state.tabs.find((candidate) => candidate.id === id);
  if (!tab) return false;
  if (state.groups) {
    // A tab of another tab view joins the row of the pane it is put beside.
    return tab.paneId !== paneId && !!viewOfPane(state.tabViews, tab.paneId) && !!viewOfPane(state.tabViews, paneId);
  }
  // A pane's only tab would leave nothing behind to sit beside.
  return tab.paneId !== paneId || state.tabs.some((other) => other.paneId === paneId && other.id !== id);
}

/** Browser-style bulk close target: unpinned tabs after one tab in its strip. */
export function closableTabIdsToRight(
  paneTabs: readonly TerminalTab[],
  tabId: string,
): string[] {
  const index = paneTabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return [];
  return paneTabs.slice(index + 1).filter((tab) => !tab.pinned).map((tab) => tab.id);
}

/** Insert a tab at an exact target, while keeping each pane's pinned group first. */
export function insertIntoPane(
  tabs: readonly TerminalTab[],
  tab: TerminalTab,
  paneId: string,
  targetId?: string,
  edge: 'before' | 'after' = 'after',
): TerminalTab[] {
  const next = [...tabs];
  const paneTabs = next.filter((candidate) => candidate.paneId === paneId);
  const targetIndex = paneTabs.findIndex(
    (candidate) => candidate.id === targetId && !!candidate.pinned === !!tab.pinned,
  );
  const firstUnpinned = paneTabs.findIndex((candidate) => !candidate.pinned);
  const paneIndex = targetIndex >= 0
    ? targetIndex + (edge === 'after' ? 1 : 0)
    : tab.pinned
      ? firstUnpinned < 0 ? paneTabs.length : firstUnpinned
      : paneTabs.length;
  const anchor = paneTabs[paneIndex];
  const previous = paneTabs[paneIndex - 1];
  const index = anchor
    ? next.findIndex((candidate) => candidate.id === anchor.id)
    : previous
      ? next.findIndex((candidate) => candidate.id === previous.id) + 1
      : next.length;
  next.splice(index, 0, { ...tab, paneId });
  return next;
}

export function buildSessionSetTree(
  panes: readonly PaneNode[],
  direction: 'horizontal' | 'vertical',
  grid: boolean,
  depth = 0,
): PaneNode {
  if (panes.length === 1) return panes[0]!;
  const midpoint = Math.ceil(panes.length / 2);
  const first = panes.slice(0, midpoint);
  const second = panes.slice(midpoint);
  const splitDirection =
    grid && depth % 2 === 1
      ? direction === 'horizontal'
        ? 'vertical'
        : 'horizontal'
      : direction;
  return {
    id: newId('split'),
    type: 'split',
    direction: splitDirection,
    ratio: first.length / panes.length,
    children: [
      buildSessionSetTree(first, direction, grid, depth + 1),
      buildSessionSetTree(second, direction, grid, depth + 1),
    ],
  };
}

/** A tab opened without a pane of its own joins the focused pane, or comes last while tiling. */
export function newTabPane(state: Pick<TabsState, 'root' | 'activePaneId' | 'tiling'>): PaneLeaf {
  if (state.tiling) return panesInOrder(state.root).at(-1)!;
  return findPane(state.root, state.activePaneId) ?? firstPane(state.root);
}

type Canvas = Pick<
  TabsState,
  'tabs' | 'root' | 'unreadOutputIds' | 'activePaneId' | 'activeId' | 'zoomedPaneId'
>;

/** The canvas with its tabs laid out again in tab order, or undefined when nothing changes. */
export function arrangeCanvas(state: Canvas, layout: TabArrangement): Canvas | undefined {
  const ordered = tabsInOrder(state.root, state.tabs);
  if (ordered.length < 2) return undefined;
  let root: PaneNode;
  let tabs: TerminalTab[];
  if (layout === 'tabs') {
    if (state.root.type === 'pane') return undefined;
    const pane = findPane(state.root, state.activePaneId) ?? firstPane(state.root);
    // Appended in tab order; pinned tabs still lead the strip.
    const pinned: TerminalTab[] = [];
    const others: TerminalTab[] = [];
    for (const tab of ordered) {
      const strip = tab.pinned ? pinned : others;
      strip.push(tab.paneId === pane.id ? tab : { ...tab, paneId: pane.id });
    }
    tabs = pinned.concat(others);
    root = { ...pane, activeTabId: state.activeId ?? tabs[0]!.id };
  } else {
    // A pane keeps its first tab; every other tab gets a pane of its own.
    const kept = new Set<string>();
    const leaves = ordered.map((tab): PaneLeaf => {
      const id = kept.has(tab.paneId) ? newId('pane') : tab.paneId;
      kept.add(tab.paneId);
      return { id, type: 'pane', activeTabId: tab.id };
    });
    // With r = floor(sqrt(n)), rows wrap into r columns and columns into floor(n / r).
    const side = Math.floor(Math.sqrt(leaves.length));
    root = buildTileTree(leaves, layout === 'rows' ? side : Math.floor(leaves.length / side));
    const current = flattenPaneLayout(state.root).panes;
    const target = flattenPaneLayout(root).panes;
    // Already laid out this way: the same panes in the same places.
    const unchanged =
      !state.zoomedPaneId &&
      current.length === target.length &&
      current.every(
        ({ pane, rect }, index) =>
          pane.id === target[index]!.pane.id && sameRect(rect, target[index]!.rect),
      );
    if (unchanged) return undefined;
    const paneIds = new Map(leaves.map((leaf) => [leaf.activeTabId, leaf.id]));
    // Tabs keep their slots in the array, so no terminal moves within the page.
    tabs = state.tabs.map((tab) => {
      const paneId = paneIds.get(tab.id) ?? tab.paneId;
      return paneId === tab.paneId ? tab : { ...tab, paneId };
    });
  }
  const activePane =
    panesInOrder(root).find((pane) => pane.activeTabId === state.activeId) ?? firstPane(root);
  return {
    tabs,
    root,
    unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, tabs, root, null),
    activePaneId: activePane.id,
    activeId: activePane.activeTabId,
    zoomedPaneId: null,
  };
}

/** Equal columns of even stacks, filled column by column; the longer columns come last. */
function buildTileTree(leaves: readonly PaneLeaf[], columnCount: number): PaneNode {
  const shorter = Math.floor(leaves.length / columnCount);
  const longer = leaves.length % columnCount;
  const columns: PaneNode[] = [];
  for (let column = 0, start = 0; column < columnCount; column++) {
    const size = column < columnCount - longer ? shorter : shorter + 1;
    columns.push(buildSessionSetTree(leaves.slice(start, start + size), 'vertical', false));
    start += size;
  }
  return buildSessionSetTree(columns, 'horizontal', false);
}

function sameRect(a: LayoutRect, b: LayoutRect): boolean {
  return (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(a[key] - b[key]) < 1e-6);
}
