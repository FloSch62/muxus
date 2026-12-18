import type { WorkspaceLayoutV1 } from '@muxus/shared';
import type { TerminalTab } from './tabs.js';
import {
  composeGroups, groupCanvas, groupOf, layoutOf, reorderStrip, slot, tabLabels, tabsInStrip, workspaceGroupFocus,
  type GroupOptions, type TabGroup, type TabLabel,
} from './tab-groups.js';
import {
  collapsePane, findPane, firstPane, panesInOrder, viewSplitId,
  type PaneNode, type SplitNode,
} from './workspace-layout.js';

/**
 * A tab view: a row of tabs with the panes it shows, in a part of the window
 * of its own. A window with the one shared strip has one for its tabs, or
 * several side by side once the row of tabs was split, and none of them is the
 * main one. Each keeps what a strip keeps: its tabs in the order of its row,
 * its layouts, and what it has on screen. It has a tab at least, and closes
 * with its last.
 */
export interface TabView {
  id: string;
  /** Its share of the canvas's width. */
  share: number;
  /** Its tabs, in the order of its row. */
  groups: TabGroup[];
  /** Its multi-pane layouts, including the ones behind the tab in front. */
  layouts: SplitNode[];
  /** Its panes on screen, as a tree of the slots of their tabs. */
  stage: PaneNode;
  /** Its tab in focus, or the one that was when the focus left it. */
  front: string;
}

/** More tab views than this leave no room to work in. */
export const MAX_TAB_VIEWS = 4;
/** The least of the canvas's width a tab view keeps. */
const MIN_SHARE = 0.1;

/** Where a new tab view stands: at an edge of the window, or on a side of another tab view. */
export type NewViewPlace = { edge: 'left' | 'right' } | { side: 'left' | 'right'; beside: string };
/** The same for a tab that moves to a tab view of its own: beside its own tab view, unless another is named. */
export type TabViewPlace = { edge: 'left' | 'right' } | { side: 'left' | 'right'; beside?: string };

/** What the tab views of a window are worked out from. */
export interface ViewsState {
  tabs: readonly TerminalTab[];
  tabViews: readonly TabView[];
  /** The tab view in focus. */
  viewId: string;
  groupHeaders: boolean;
  zoomedPaneId: string | null;
}

/** The tab views as a change leaves them, with every tab in the pane it then has. */
export interface ViewsChange {
  tabViews: TabView[];
  viewId: string;
  tabs: TerminalTab[];
}

type StripCanvas = ReturnType<typeof groupCanvas>;

let sequence = 0;
const nextId = (kind: string) => kind + '-' + Date.now().toString(36) + '-' + sequence++;

/** What a tab view keeps of the canvas of its strip. */
function stripOf(canvas: StripCanvas): Pick<TabView, 'groups' | 'layouts' | 'stage' | 'front'> {
  return { groups: canvas.groups, layouts: canvas.layouts, stage: canvas.stage!, front: canvas.activeId! };
}

/** The tab view a tab is in. */
export function viewOfTab(views: readonly TabView[], id: string): TabView | undefined {
  return views.find((view) => view.groups.some((group) => group.key === id));
}

/** The tab view a pane is in. */
export function viewOfPane(views: readonly TabView[], paneId: string): TabView | undefined {
  return views.find((view) => groupOf(view.groups, paneId));
}

/** The tabs of a tab view, as the window lists them. */
function tabsOfView(view: TabView, tabs: readonly TerminalTab[]): TerminalTab[] {
  const own = new Set(view.groups.map((group) => group.key));
  return tabs.filter((tab) => own.has(tab.id));
}

/** Every tab of the window in the order of its rows of tabs, left to right. */
export function tabsInViews(views: readonly TabView[], tabs: readonly TerminalTab[], headers = false): TerminalTab[] {
  return views.flatMap((view) => tabsInStrip(view.groups, tabs, headers));
}

/** Whether the window can have one more tab view. Only a window with tab views splits into more. */
export function canAddTabView(state: Pick<ViewsState, 'tabViews'>): boolean {
  return state.tabViews.length > 0 && state.tabViews.length < MAX_TAB_VIEWS;
}

/**
 * Whether a tab can move to a tab view of its own there: the window has room
 * for one more, or the tab is alone in its tab view and takes the view along.
 */
export function canMoveToNewView(state: Pick<ViewsState, 'tabViews'>, id: string, where: TabViewPlace): boolean {
  const views = state.tabViews;
  const own = viewOfTab(views, id);
  if (!own) return false;
  if (own.groups.length > 1) return views.length < MAX_TAB_VIEWS;
  // Alone in its tab view, it has that already. The view can only stand somewhere else.
  const at = views.indexOf(own);
  if ('edge' in where) return where.edge === 'left' ? at > 0 : at < views.length - 1;
  const anchor = where.beside === undefined ? at : views.findIndex((view) => view.id === where.beside);
  if (anchor < 0 || anchor === at) return false;
  return (where.side === 'left' ? anchor - 1 : anchor + 1) !== at;
}

/** Whether a pane can fill its tab view: it is one of several panes the view shows. */
export function canFill(views: readonly TabView[], paneId: string): boolean {
  const view = viewOfPane(views, paneId);
  const group = view && groupOf(view.groups, paneId);
  return !!view && !!group && view.stage.type === 'split' && !!findPane(view.stage, group.key);
}

// Shares of the width

/** Shares that fill the width and leave every tab view its room. The same views where they do already. */
function fitShares(views: readonly TabView[]): readonly TabView[] {
  if (!views.length) return views;
  const spare = views.map((view) => Math.max(0, view.share - MIN_SHARE));
  const sum = spare.reduce((total, share) => total + share, 0);
  const room = 1 - views.length * MIN_SHARE;
  const fitted = spare.map((share) => (sum > 0 ? MIN_SHARE + (share * room) / sum : 1 / views.length));
  return fitted.every((share, index) => Math.abs(share - views[index]!.share) < 1e-9)
    ? views
    : views.map((view, index) => ({ ...view, share: fitted[index]! }));
}

/** The share of the width one more tab view takes: an even one, which the others make room for in proportion. */
export function newViewShare(views: readonly TabView[]): number {
  return 1 / (views.length + 1);
}

/** One more tab view at a place among the others. */
function withView(views: readonly TabView[], strip: Omit<TabView, 'id' | 'share'>, index: number): [TabView[], TabView] {
  const share = newViewShare(views);
  const arrived = { id: nextId('view'), share, ...strip };
  const others = views.map((view) => ({ ...view, share: view.share * (1 - share) }));
  return [[...others.slice(0, index), arrived, ...others.slice(index)], arrived];
}

/** The place in the row of tab views that a new one is asked to stand at. */
function placeIn(views: readonly TabView[], where: NewViewPlace): number {
  if ('edge' in where) return where.edge === 'left' ? 0 : views.length;
  const anchor = views.findIndex((view) => view.id === where.beside);
  return anchor < 0 ? -1 : anchor + Number(where.side === 'right');
}

/**
 * The tab views once the split after one of them is dragged to `ratio` of the
 * room from that view on. The two beside the split share what they had, and
 * the others keep theirs.
 */
export function resizeViews(views: readonly TabView[], splitId: string, ratio: number): readonly TabView[] {
  const index = views.findIndex((view) => viewSplitId(view.id) === splitId);
  const first = views[index];
  const second = views[index + 1];
  if (!first || !second) return views;
  const room = views.slice(index).reduce((sum, view) => sum + view.share, 0);
  const both = first.share + second.share;
  const share = Math.max(MIN_SHARE, Math.min(both - MIN_SHARE, ratio * room));
  if (Math.abs(share - first.share) < 1e-9) return views;
  return views.map((view, at) => (
    at === index ? { ...view, share } : at === index + 1 ? { ...view, share: both - share } : view
  ));
}

/** The same tab views, each with an even share of the width. */
export function evenViews(views: readonly TabView[]): readonly TabView[] {
  const share = 1 / Math.max(views.length, 1);
  return views.every((view) => Math.abs(view.share - share) < 1e-9) ? views : views.map((view) => ({ ...view, share }));
}

// The canvas

const composed = new WeakMap<PaneNode, { groups: readonly TabGroup[]; root: PaneNode }>();

/**
 * What a tab view shows: its stage, with each slot filled by the pane of its
 * tab. The same tree for the same stage, so that nothing in it is drawn anew.
 */
export function viewRoot(view: Pick<TabView, 'groups' | 'stage'>): PaneNode {
  const known = composed.get(view.stage);
  if (known?.groups === view.groups) return known.root;
  const root = composeGroups(view.groups, view.stage);
  composed.set(view.stage, { groups: view.groups, root });
  return root;
}

/** What the tab views show, side by side from left to right. */
function frameOf(views: readonly TabView[]): PaneNode {
  let node = viewRoot(views.at(-1)!);
  let width = views.at(-1)!.share;
  for (const view of views.slice(0, -1).reverse()) {
    const whole = width + view.share;
    node = {
      type: 'split',
      id: viewSplitId(view.id),
      direction: 'horizontal',
      ratio: view.share / whole,
      children: [viewRoot(view), node],
    };
    width = whole;
  }
  return node;
}

/**
 * The canvas of a window with tab views. `before` is the canvas it had: it is
 * the canvas still where every tab view shows what it did, in the room it had.
 */
export function viewCanvas(
  views: readonly TabView[],
  before?: { root: PaneNode; tabViews: readonly TabView[] },
): PaneNode {
  const same = !!before && before.tabViews.length === views.length && views.every((view, index) => {
    const old = before.tabViews[index]!;
    return old === view || (old.id === view.id && old.share === view.share && viewRoot(old) === viewRoot(view));
  });
  return same ? before.root : frameOf(views);
}

/** The canvas as it would be with the split between two tab views dragged to `ratio`. */
export function resizedCanvas(views: readonly TabView[], splitId: string, ratio: number): PaneNode {
  return frameOf(resizeViews(views, splitId, ratio));
}

/**
 * The labels of every tab of the window: each tab view names its own tabs and
 * layouts, and the numbers run on from one tab view to the next.
 */
export function viewLabels(views: readonly TabView[], tabs: readonly TerminalTab[], headers = false) {
  const labels = new Map<string, TabLabel>();
  let tabsBefore = 0;
  let layoutsBefore = 0;
  for (const view of views) {
    const ordered = tabsInStrip(view.groups, tabs, headers);
    // The tabs of one layout go on sharing one tile, which is how they are told to belong together.
    const tiles = new Map<NonNullable<TabLabel['tile']>, NonNullable<TabLabel['tile']>>();
    for (const [id, label] of tabLabels(ordered, view.layouts, view.stage)) {
      let tile = label.tile && tiles.get(label.tile);
      if (label.tile && !tile) {
        tile = { ...label.tile, index: label.tile.index + layoutsBefore };
        tiles.set(label.tile, tile);
      }
      labels.set(id, { ...label, number: label.number + tabsBefore, tile });
    }
    tabsBefore += ordered.length;
    layoutsBefore += view.layouts.length;
  }
  return labels;
}

// Changes

/** What a tab view shows once tabs left it: a neighbour in its split, else the tab's neighbour in its row. */
function heirOf(view: TabView, tabs: readonly TerminalTab[], headers: boolean, gone: ReadonlySet<string>): string | null {
  const { stage, front } = view;
  if (!gone.has(front)) return front;
  if (stage.type === 'split' && findPane(stage, front)) {
    const heir = collapsePane(stage, front)?.focus.id;
    if (heir && !gone.has(heir)) return heir;
  }
  const strip = tabsInStrip(view.groups, tabs, headers);
  const index = strip.findIndex((tab) => tab.id === front);
  const next = strip.slice(index + 1).find((tab) => !gone.has(tab.id))
    ?? strip.slice(0, Math.max(index, 0)).reverse().find((tab) => !gone.has(tab.id));
  return next?.id ?? null;
}

/** What a change to the tab list asks of the tab views. */
export interface TabListOptions extends Pick<GroupOptions, 'previous' | 'split'> {
  /**
   * Where what opened goes: the tab view in focus, unless another is named,
   * or a new one is asked for at a place.
   */
  home?: string | NewViewPlace;
  /** False where a pane that fills its tab view gives way to what opened. */
  keepZoom?: boolean;
}

/**
 * The tab views after the tab list changed. Each goes on with its own tabs.
 * What opened joins the one in focus, and has the first tab view of a window
 * to itself. A view whose last tab closed is gone, and the focus it had goes
 * to a view beside it. `activeId` is the tab asked to be in front.
 */
export function viewsAfterTabs(
  state: ViewsState,
  tabs: readonly TerminalTab[],
  activeId: string | null,
  options: TabListOptions = {},
): ViewsChange & { zoomedPaneId: string | null } {
  const { home: asked = state.viewId } = options;
  const place = typeof asked !== 'string' && canAddTabView(state) && placeIn(state.tabViews, asked) >= 0 ? asked : undefined;
  const focused = state.tabViews.find((view) => view.id === state.viewId) ?? state.tabViews[0];
  const home = place ? undefined : state.tabViews.find((view) => view.id === asked) ?? focused;
  const open = new Set(tabs.map((tab) => tab.id));
  const gone = new Set(state.tabs.filter((tab) => !open.has(tab.id)).map((tab) => tab.id));
  const before = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const owner = new Map(state.tabViews.flatMap((view) => view.groups.map((group) => [group.key, view] as const)));
  const placed = new Map<string, TerminalTab>();
  const settled = (canvas: StripCanvas) => {
    for (const tab of canvas.tabs) placed.set(tab.id, tab);
    return stripOf(canvas);
  };
  // A pane that fills its tab view follows what the view shows. One that fills another goes on doing so.
  const zoomedHome = !!home && !!state.zoomedPaneId && !!groupOf(home.groups, state.zoomedPaneId);
  let { zoomedPaneId } = state;
  let views = state.tabViews.flatMap((view): TabView[] => {
    const mine = tabs.filter((tab) => (owner.get(tab.id) ?? home) === view);
    if (!mine.length) return [];
    const asked = view === home ? options : {};
    const front = view === home && mine.some((tab) => tab.id === activeId)
      ? activeId : heirOf(view, state.tabs, state.groupHeaders, gone);
    const asWas = mine.length === view.groups.length && mine.every((tab) => tab.profile === before.get(tab.id)?.profile);
    if (asWas && front === view.front && !asked.previous && !asked.split) return [view];
    const canvas = groupCanvas(mine, front, {
      previous: asked.previous ?? view.groups,
      layouts: view.layouts,
      split: asked.split,
      zoomed: view === home && zoomedHome && options.keepZoom !== false,
    });
    if (view === home && zoomedHome) zoomedPaneId = canvas.zoomedPaneId;
    return [{ ...view, ...settled(canvas) }];
  });
  let viewId = home && views.some((view) => view.id === home.id) ? home.id : undefined;
  // No pane of what opens in a tab view of its own may be one that another tab view has.
  const taken = new Set(views.flatMap((view) => view.groups.map((group) => group.root.id)));
  const fresh = home ? [] : tabs
    .filter((tab) => !owner.has(tab.id))
    .map((tab) => (taken.has(tab.paneId) ? { ...tab, paneId: nextId('view-pane') } : tab));
  if (fresh.length) {
    // What opened has a tab view of its own: the first of the window, or one more at the place asked for.
    const strip = settled(groupCanvas(fresh, activeId, { previous: options.previous, split: options.split }));
    const [all, arrived] = withView(views, strip, place ? Math.min(placeIn(state.tabViews, place), views.length) : 0);
    views = all;
    viewId = arrived.id;
  }
  if (viewId === undefined) {
    // The tab view that had the focus closed with its last tab.
    const at = state.tabViews.findIndex((view) => view.id === state.viewId);
    const wanted = activeId ? owner.get(activeId)?.id : undefined;
    const heir = views.find((view) => view.id === wanted)
      ?? state.tabViews.slice(0, Math.max(at, 0)).reverse().flatMap((view) => views.find((other) => other.id === view.id) ?? [])[0]
      ?? views[0];
    viewId = heir?.id ?? '';
  }
  return {
    tabViews: [...fitShares(views)],
    viewId,
    // Every tab keeps its place in the list.
    tabs: tabs.map((tab) => placed.get(tab.id) ?? tab),
    zoomedPaneId,
  };
}

/**
 * The window once a tab changed hands: to another tab view, or to one of its
 * own. The view it leaves goes on with a neighbour of the tab, and is gone
 * with its last one: a tab alone in its view takes the view along instead.
 * Quietly, the tab only joins the row it goes to, and the focus stays where
 * it is. Undefined where the tab has no such place to go.
 */
export function handOver(
  state: ViewsState,
  id: string,
  to: { viewId: string } | NewViewPlace,
  options: { at?: { target?: string; edge?: 'before' | 'after' }; quiet?: boolean } = {},
): ViewsChange | undefined {
  const from = viewOfTab(state.tabViews, id);
  const group = from?.groups.find((item) => item.key === id);
  const tab = state.tabs.find((item) => item.id === id);
  if (!from || !group || !tab) return undefined;
  const target = 'viewId' in to ? state.tabViews.find((view) => view.id === to.viewId) : undefined;
  if ('viewId' in to && (!target || target === from)) return undefined;
  const placed = new Map<string, TerminalTab>();
  const settled = (canvas: StripCanvas) => {
    for (const item of canvas.tabs) placed.set(item.id, item);
    return stripOf(canvas);
  };
  // The view it leaves shows a neighbour of the tab, where the tab was in front.
  const rest = tabsOfView(from, state.tabs).filter((item) => item.id !== id);
  const front = heirOf(from, state.tabs, state.groupHeaders, new Set([id]));
  const left: TabView | undefined = rest.length
    ? { ...from, ...settled(groupCanvas(rest, front, { previous: from.groups, layouts: from.layouts })) }
    : undefined;
  const others = state.tabViews.flatMap((view) => (view === from ? left ?? [] : view));
  let views: TabView[];
  let arrived: TabView;
  if (target) {
    const canvas = groupCanvas([...tabsOfView(target, state.tabs), tab], options.quiet ? target.front : id, {
      previous: [...target.groups, group], layouts: target.layouts,
    });
    const strip = settled(canvas);
    const anchor = options.at?.target ? canvas.tabs.find((item) => item.id === options.at!.target) : undefined;
    const moved = canvas.tabs.find((item) => item.id === id);
    if (anchor && moved && anchor !== moved) {
      strip.groups = reorderStrip(strip.groups, canvas.tabs, state.groupHeaders, moved, anchor, options.at?.edge ?? 'after');
    }
    arrived = { ...target, ...strip };
    views = others.map((view) => (view === target ? arrived : view));
  } else {
    const index = placeIn(others, to as NewViewPlace);
    if (index < 0) return undefined;
    if (left) {
      if (state.tabViews.length >= MAX_TAB_VIEWS) return undefined;
      [views, arrived] = withView(others, { groups: [group], layouts: [], stage: slot(group), front: id }, index);
    } else {
      // Alone in its tab view, the tab takes the view along.
      if (state.tabViews[index] === from) return undefined;
      arrived = from;
      views = [...others.slice(0, index), arrived, ...others.slice(index)];
    }
  }
  const fitted = fitShares(views);
  return {
    tabViews: [...fitted],
    viewId: options.quiet && fitted.some((view) => view.id === state.viewId) ? state.viewId : arrived.id,
    tabs: state.tabs.map((item) => placed.get(item.id) ?? item),
  };
}

// Workspaces

/**
 * The one strip a workspace saves for the tab views of a window: every tab
 * and layout of theirs, row after row, and for each tab its place in that
 * order and whether it is on screen.
 */
export function workspaceStrip(views: readonly TabView[], tabs: readonly TerminalTab[]) {
  const groups = views.flatMap((view) => view.groups);
  // A tab is in view where its own tab view shows it.
  const shown = new Set(views.flatMap((view) => panesInOrder(view.stage).map((leaf) => leaf.id)));
  const groupFocus = (workspaceGroupFocus(groups, null, tabs) ?? []).map((item) => ({ ...item, visible: shown.has(item.tabId) }));
  return { groups, layouts: views.flatMap((view) => view.layouts), groupFocus };
}

/**
 * What a workspace keeps of the tab views: the tabs of each, its share of the
 * width and the tab it had in front. Nothing for one tab view, which is the
 * whole strip. `kept` are the tabs the workspace saves.
 */
export function workspaceTabViews(
  views: readonly TabView[],
  kept: ReadonlySet<string>,
): WorkspaceLayoutV1['tabViews'] {
  const saved = views
    .map((view) => ({
      tabIds: view.groups.map((group) => group.key).filter((id) => kept.has(id)),
      share: view.share,
      ...(kept.has(view.front) ? { front: view.front } : {}),
    }))
    .filter((view) => view.tabIds.length);
  return saved.length > 1 ? saved : undefined;
}

/**
 * The tab views of a window whose strip was worked out anew, as when a
 * workspace opens: the ones the workspace was saved with, each with its own
 * tabs, layouts and what it showed, else one for all the tabs. None for a
 * window without tabs.
 */
export function viewsOfCanvas(canvas: StripCanvas, layout?: WorkspaceLayoutV1): TabView[] {
  if (!canvas.groups.length) return [];
  const whole = [{ id: nextId('view'), share: 1, ...stripOf(canvas) }];
  const saved = (layout?.tabViews ?? []).slice(0, MAX_TAB_VIEWS);
  if (saved.length < 2) return whole;
  const open = new Set(canvas.groups.map((group) => group.key));
  const owner = new Map<string, number>();
  saved.forEach((view, index) => {
    for (const id of view.tabIds) if (open.has(id) && !owner.has(id)) owner.set(id, index);
  });
  // The tabs of one layout stay together, in the tab view of the first of them.
  for (const split of canvas.layouts) {
    const members = panesInOrder(split).map((leaf) => leaf.id);
    const home = members.map((id) => owner.get(id)).find((index) => index !== undefined) ?? 0;
    for (const id of members) owner.set(id, home);
  }
  const visible = new Set((layout?.groupFocus ?? []).filter((item) => item.visible).map((item) => item.tabId));
  const views = saved.flatMap((view, index): TabView[] => {
    // A tab no tab view names joins the first.
    const groups = canvas.groups.filter((group) => (owner.get(group.key) ?? 0) === index);
    if (!groups.length) return [];
    const layouts = canvas.layouts.filter((split) => owner.get(firstPane(split).id) === index);
    const front = groups.find((group) => group.key === view.front)
      ?? groups.find((group) => visible.has(group.key))
      ?? groups[0]!;
    return [{
      id: nextId('view'),
      share: view.share,
      groups,
      layouts,
      stage: layoutOf(layouts, front.key) ?? slot(front),
      front: front.key,
    }];
  });
  return views.length < 2 ? whole : [...fitShares(views)];
}
