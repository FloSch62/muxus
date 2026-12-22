import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { splitTabIds, useTabsStore, windowTabs, type SessionTab } from '../../../client/src/state/tabs.js';
import { composeGroups, tabsInStrip, workspaceRoot } from '../../../client/src/state/tab-groups.js';
import {
  MAX_TAB_VIEWS, canAddTabView, canMoveToNewView, viewLabels, workspaceStrip, workspaceTabViews,
} from '../../../client/src/state/tab-views.js';
import { chooseInTabView, choosePane, splitSessionToTabView } from '../../../client/src/pane-actions.js';
import { aimCanvasDrop, canvasZoneAt, dropOnCanvas, newViewRect, offersTabView, type CanvasDrag } from '../../../client/src/canvas-drop.js';
import {
  findPane, isViewSplit, panesInOrder, panesInView, serializeWorkspace, staysBesideZoom, viewParts, viewSplitId,
  visibleTabIds,
  type DropZone, type PaneNode,
} from '../../../client/src/state/workspace-layout.js';

const state = useTabsStore.getState;
const open = (title: string) => state().open({ kind: 'ssh', target: title }, title);
const paneOf = (id: string) => state().tabs.find((tab) => tab.id === id)!.paneId;
/** The tab views as they stand in the window, as the tabs of each row. */
const rows = () => state().tabViews.map((view) => tabsInStrip(view.groups, state().tabs).map((tab) => tab.id));
/** What each tab view shows, as the tabs of its panes. */
const shown = () => viewParts(state().root).map((part) => panesInOrder(part.node).map((pane) => pane.activeTabId));
const shares = () => state().tabViews.map((view) => view.share);
/** The place in the window of the tab view in focus. */
const focus = () => state().tabViews.findIndex((view) => view.id === state().viewId);
const viewOf = (id: string) => state().tabViews.find((view) => view.groups.some((group) => group.key === id))!;
/** With a strip on every pane: the tabs of each pane on screen, from left to right. */
const strips = () => panesInOrder(state().root)
  .map((pane) => state().tabs.filter((tab) => tab.paneId === pane.id).map((tab) => tab.id).sort());
const frames = (node: PaneNode): number =>
  node.type === 'pane' ? 0 : Number(isViewSplit(node.id)) + frames(node.children[0]) + frames(node.children[1]);
/** What is saved of the window, read back as a workspace is. */
const saved = () => {
  const { tabs, activePaneId, root, tabViews } = state();
  const sessions = tabs.filter((tab): tab is SessionTab => tab.profile !== null && tab.tool !== 'new');
  const strip = workspaceStrip(tabViews, tabs);
  const layout = serializeWorkspace(workspaceRoot(strip.groups, root, null, strip.layouts), sessions, activePaneId);
  layout.groupFocus = strip.groupFocus;
  const views = workspaceTabViews(tabViews, new Set(sessions.map((tab) => tab.id)));
  if (views) layout.tabViews = views;
  return JSON.parse(JSON.stringify(layout)) as typeof layout;
};
/** A band of a twentieth along the borders, as wide as the one the window keeps. */
const MARGIN = { x: 0.05, y: 0.05 };
const tabDrag = (tabId: string): CanvasDrag => ({ kind: 'tab', tabId, transferId: 't' });
/** The place a point of the canvas stands for while something is dragged over it. */
const zoneAt = (drag: CanvasDrag, x: number, y: number) =>
  canvasZoneAt(state(), x, y, MARGIN, undefined, (side) => offersTabView(drag, side), drag.kind === 'tab' ? drag.tabId : undefined);
/** Drop at a point of the canvas what is dragged, where it has a place there. */
const dropAt = (drag: CanvasDrag, x: number, y: number) => {
  const aim = aimCanvasDrop(drag, zoneAt(drag, x, y));
  if (aim) dropOnCanvas(drag, aim.zone, []);
  return aim;
};

/**
 * What holds whatever was done: every tab in one row, the canvas made of what
 * the rows show, and the strip and the focus those of the tab view in focus.
 */
function expectWhole() {
  const { tabs, tabViews, viewId, groups, layouts, stage, activeId, activePaneId, root, zoomedPaneId } = state();
  if (!tabs.length) {
    // A window without tabs has no tab view, and one empty pane.
    expect({ tabViews, viewId, groups, layouts, stage, activeId, zoomedPaneId })
      .toEqual({ tabViews: [], viewId: '', groups: [], layouts: [], stage: null, activeId: null, zoomedPaneId: null });
    expect(root).toEqual({ type: 'pane', id: activePaneId, activeTabId: null });
    return;
  }
  const live = tabViews.find((view) => view.id === viewId)!;
  expect(live).toBeDefined();
  expect(live.groups).toBe(groups);
  expect(live.layouts).toBe(layouts);
  expect(live.stage).toBe(stage);
  expect(live.front).toBe(activeId);
  expect(tabViews.flatMap((view) => view.groups.map((group) => group.key)).sort()).toEqual(tabs.map((tab) => tab.id).sort());
  for (const view of tabViews) expect(view.groups.length).toBeGreaterThan(0);
  expect(tabViews.reduce((sum, view) => sum + view.share, 0)).toBeCloseTo(1);
  const parts = viewParts(root);
  expect(parts).toHaveLength(tabViews.length);
  expect(frames(root)).toBe(tabViews.length - 1);
  tabViews.forEach((view, index) => {
    expect(findPane(view.stage, view.front)).toBeTruthy();
    expect(panesInOrder(parts[index]!.node).map((pane) => pane.id))
      .toEqual(panesInOrder(composeGroups(view.groups, view.stage)).map((pane) => pane.id));
    expect(parts[index]!.rect.width).toBeCloseTo(view.share);
    for (const layout of view.layouts) {
      for (const leaf of panesInOrder(layout)) expect(view.groups.some((group) => group.key === leaf.id)).toBe(true);
    }
  });
  expect(activePaneId).toBe(paneOf(activeId!));
  expect(findPane(root, activePaneId)).toBeTruthy();
  expect(new Set(tabs.map((tab) => tab.paneId)).size).toBe(tabs.length);
  if (zoomedPaneId) expect(findPane(root, zoomedPaneId)).toBeTruthy();
}

beforeEach(() => {
  state().restore({ version: 1, root: null });
  state().setGrouped(true);
});

afterEach(() => {
  expectWhole();
  state().setGrouped(false);
  state().restore({ version: 1, root: null });
});

describe('the one row of tabs', () => {
  it('is one tab view, which is the whole window', () => {
    const a = open('a');
    const b = open('b');
    expect(rows()).toEqual([[a, b]]);
    expect(shown()).toEqual([[b]]);
    expect(frames(state().root)).toBe(0);
    expect(shares()).toEqual([1]);
  });

  it('has none where every pane has a strip of its own', () => {
    open('a');
    state().setGrouped(false);
    expect(state().tabViews).toEqual([]);
    expect(canAddTabView(state())).toBe(false);
    state().setGrouped(true);
    expect(state().tabViews).toHaveLength(1);
  });
});

describe('splitting the row of tabs', () => {
  it('gives a tab a tab view of its own, and the row it leaves shows a neighbour', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    expect(state().moveTabToNewView(c, { side: 'right' })).toBe(true);
    expect(rows()).toEqual([[a, b], [c]]);
    expect(shown()).toEqual([[b], [c]]);
    expect(shares()).toEqual([0.5, 0.5]);
    expect(focus()).toBe(1);
    expect(state().activeId).toBe(c);
  });

  it('leaves the row as it was when a tab opens in a tab view of its own', () => {
    const a = open('a');
    const b = open('b');
    state().activate(a);
    const c = state().openEmpty({ side: 'right', beside: state().viewId });
    expect(rows()).toEqual([[a, b], [c]]);
    expect(shown()).toEqual([[a], [c]]);
    expect(state().activeId).toBe(c);
  });

  it('puts the new tab view on the side that was asked for', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'left' });
    expect(rows()).toEqual([[c], [a, b]]);
    state().moveTabToNewView(b, { edge: 'left' });
    expect(rows()).toEqual([[b], [c], [a]]);
    const d = open('d');
    state().moveTabToNewView(d, { side: 'right', beside: viewOf(c).id });
    expect(rows()).toEqual([[b], [c], [d], [a]]);
  });

  it('makes each tab view a whole row of tabs with panes of its own', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    // What opens joins the tab view in focus.
    const d = open('d');
    expect(rows()).toEqual([[a, b], [c, d]]);
    state().showBeside(c, 'right', d);
    expect(shown()).toEqual([[b], [d, c]]);
    // The other tab view goes on as it was, and changes on its own.
    state().activate(a);
    expect(focus()).toBe(0);
    expect(shown()).toEqual([[a], [d, c]]);
    state().showBeside(b, 'down', a);
    expect(shown()).toEqual([[a, b], [d, c]]);
    expect(state().tabViews.map((view) => view.layouts.length)).toEqual([1, 1]);
  });

  it('holds four tab views at most', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map(open);
    for (const id of ids.slice(1, MAX_TAB_VIEWS)) expect(state().moveTabToNewView(id, { edge: 'right' })).toBe(true);
    expect(state().tabViews).toHaveLength(MAX_TAB_VIEWS);
    expect(canAddTabView(state())).toBe(false);
    // The first row still has three tabs: none of them gets one more tab view.
    expect(canMoveToNewView(state(), ids[0]!, { edge: 'right' })).toBe(false);
    expect(state().moveTabToNewView(ids[0]!, { edge: 'right' })).toBe(false);
    expect(state().tabViews).toHaveLength(MAX_TAB_VIEWS);
    expect(shares().every((share) => Math.abs(share - 0.25) < 1e-9)).toBe(true);
  });

  it('takes the tab view along with a tab that is alone in it', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(b, { edge: 'right' });
    state().moveTabToNewView(c, { edge: 'right' });
    expect(rows()).toEqual([[a], [b], [c]]);
    const moved = viewOf(c).id;
    expect(canMoveToNewView(state(), c, { edge: 'right' })).toBe(false);
    expect(state().moveTabToNewView(c, { edge: 'right' })).toBe(false);
    expect(canMoveToNewView(state(), c, { side: 'right' })).toBe(false);
    expect(canMoveToNewView(state(), c, { edge: 'left' })).toBe(true);
    expect(state().moveTabToNewView(c, { edge: 'left' })).toBe(true);
    expect(rows()).toEqual([[c], [a], [b]]);
    expect(viewOf(c).id).toBe(moved);
    expect(state().tabViews).toHaveLength(3);
  });
});

describe('the focus among tab views', () => {
  it('follows the tab or the pane that is shown', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    expect(focus()).toBe(1);
    state().focusPane(paneOf(a));
    expect(focus()).toBe(0);
    expect(state().activeId).toBe(a);
    state().focusTabView(viewOf(b).id);
    expect(state().activeId).toBe(b);
    expect(state().activePaneId).toBe(paneOf(b));
  });

  it('leaves the canvas as it is when it only moves', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    const { root } = state();
    state().activate(a);
    expect(state().root).toBe(root);
  });

  it('goes through the tabs of the row in focus, and counts the tabs across the window', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().moveTabToNewView(c, { side: 'right' });
    state().moveTabToView(d, viewOf(c).id);
    expect(rows()).toEqual([[a, b], [c, d]]);
    state().cycle(false);
    expect(state().activeId).toBe(c);
    state().cycle(false);
    expect(state().activeId).toBe(d);
    const order = windowTabs(state()).map((tab) => tab.id);
    expect(order).toEqual([a, b, c, d]);
    state().activateTabIndex(0);
    expect(state().activeId).toBe(a);
    expect(focus()).toBe(0);
    const labels = viewLabels(state().tabViews, state().tabs);
    expect([a, b, c, d].map((id) => labels.get(id)!.number)).toEqual([1, 2, 3, 4]);
  });

  it('reaches the panes of every tab view by direction', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    state().focusPaneDirection('left');
    expect(state().activeId).toBe(a);
    state().cyclePane(false);
    expect(state().activeId).toBe(b);
  });
});

describe('moving tabs between tab views', () => {
  it('moves a tab to another row and shows it there', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    expect(state().moveTabToView(b, viewOf(c).id)).toBe(true);
    expect(rows()).toEqual([[a], [c, b]]);
    expect(shown()).toEqual([[a], [b]]);
    expect(focus()).toBe(1);
  });

  it('puts a tab at the place it is dropped in the other row', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().moveTabToNewView(c, { side: 'right' });
    state().moveTabToView(d, viewOf(c).id);
    expect(state().reorderTab(a, d, 'before')).toBe(true);
    expect(rows()).toEqual([[b], [c, a, d]]);
    expect(state().activeId).toBe(a);
  });

  it('closes a tab view whose last tab moved away', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    state().moveTabToView(b, viewOf(a).id);
    expect(rows()).toEqual([[a, b]]);
    expect(shares()).toEqual([1]);
    expect(frames(state().root)).toBe(0);
  });

  it('takes a tab out of its split, which stays with the rest', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().showBeside(b, 'right', c);
    state().showBeside(a, 'down', c);
    expect(shown()).toEqual([[c, a, b]]);
    state().moveTabToNewView(b, { side: 'right' });
    expect(shown()).toEqual([[c, a], [b]]);
    expect(viewOf(a).layouts).toHaveLength(1);
    expect(viewOf(b).layouts).toHaveLength(0);
  });

  it('brings a tab of another tab view beside a pane, into the row of that pane', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    expect(state().placeTabBeside(b, paneOf(c), 'left')).toBe(true);
    expect(rows()).toEqual([[a], [b, c]]);
    expect(shown()).toEqual([[a], [b, c]]);
    expect(focus()).toBe(1);
    // In the place of a pane of another tab view, a tab joins that row too.
    state().showInPlace(c, a);
    expect(rows()).toEqual([[a, c], [b]]);
    expect(shown()).toEqual([[c], [b]]);
  });

  it('moves the tab in focus to the row of the next tab view', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    state().activate(b);
    expect(state().moveTabToDirection('right')).toBe(true);
    expect(rows()).toEqual([[a], [c, b]]);
  });
});

describe('closing tabs in tab views', () => {
  it('closes a tab view with its last tab and gives the focus to the one beside it', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(b, { edge: 'right' });
    state().moveTabToNewView(c, { edge: 'right' });
    expect(focus()).toBe(2);
    state().close(c);
    expect(rows()).toEqual([[a], [b]]);
    expect(state().activeId).toBe(b);
    expect(shares()).toEqual([0.5, 0.5]);
  });

  it('leaves the focus where it is when a tab of another tab view closes', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().moveTabToNewView(d, { side: 'right' });
    state().activate(c);
    state().activate(d);
    state().close(c);
    expect(rows()).toEqual([[a, b], [d]]);
    expect(shown()).toEqual([[b], [d]]);
    expect(state().activeId).toBe(d);
    state().close(a);
    state().close(b);
    expect(rows()).toEqual([[d]]);
    expect(frames(state().root)).toBe(0);
  });

  it('shows the next tab of its own row when the tab in front closes', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    state().activate(a);
    state().close(a);
    expect(rows()).toEqual([[b], [c]]);
    expect(state().activeId).toBe(b);
    expect(focus()).toBe(0);
  });

  it('is left with one empty window when everything closes, and opens the next tab in it', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    state().close(a);
    state().close(b);
    expect(state().tabs).toEqual([]);
    expect(state().tabViews).toEqual([]);
    expect(state().root.type).toBe('pane');
    expectWhole();
    const c = open('c');
    expect(rows()).toEqual([[c]]);
    expect(shares()).toEqual([1]);
    expect(state().activeId).toBe(c);
  });
});

describe('the room of the tab views', () => {
  it('is shared again by the two beside an edge that is dragged', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(b, { edge: 'right' });
    state().moveTabToNewView(c, { edge: 'right' });
    const third = 1 / 3;
    expect(shares().every((share) => Math.abs(share - third) < 1e-9)).toBe(true);
    // The split after the first tab view, at a quarter of the window.
    state().resizeSplit(viewSplitId(viewOf(a).id), 0.25);
    expect(shares()[0]).toBeCloseTo(0.25);
    expect(shares()[1]).toBeCloseTo(2 * third - 0.25);
    expect(shares()[2]).toBeCloseTo(third);
    // The split after the second: a ratio of the room from that view on.
    state().resizeSplit(viewSplitId(viewOf(b).id), 0.99);
    expect(shares()[2]).toBeCloseTo(0.1);
    expect(shares()[0]).toBeCloseTo(0.25);
  });

  it('is even again once the panes are made equal', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    state().resizeSplit(viewSplitId(viewOf(a).id), 0.3);
    expect(shares()[0]).toBeCloseTo(0.3);
    state().equalizePanes();
    expect(shares()).toEqual([0.5, 0.5]);
  });

  it('resizes a split of a tab view within that view', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().showBeside(b, 'right', c);
    state().moveTabToNewView(a, { side: 'right' });
    const split = viewOf(b).stage!;
    expect(split.type).toBe('split');
    state().resizeSplit((split as { id: string }).id, 0.7);
    const resized = viewOf(b).stage!;
    expect(resized.type === 'split' && resized.ratio).toBeCloseTo(0.7);
    expect(shares()).toEqual([0.5, 0.5]);
  });
});

describe('the split in focus', () => {
  it('is what the tab view in focus has on screen', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const hidden = open('d');
    state().showBeside(b, 'right', c);
    state().moveTabToNewView(a, { side: 'right' });
    expect(shown()).toEqual([[c, b], [a]]);
    expect(splitTabIds(state())).toEqual([a]);
    state().activate(b);
    expect(splitTabIds(state())).toEqual([c, b]);
    expect(rows().flat()).toContain(hidden);
    // A pane that fills the tab view covers the others.
    state().toggleZoom(paneOf(b));
    expect(splitTabIds(state())).toEqual([b]);
  });

  it('is the pane where every pane has a strip of its own', () => {
    state().setGrouped(false);
    const a = open('a');
    const b = open('b');
    state().split(state().activePaneId, 'right');
    const c = open('c');
    expect(splitTabIds(state())).toEqual([c]);
    state().activate(a);
    expect(splitTabIds(state())).toEqual([a, b]);
    state().setGrouped(true);
  });
});

describe('a pane that fills its tab view', () => {
  it('leaves the other tab views beside it', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().showBeside(b, 'right', c);
    state().moveTabToNewView(a, { side: 'right' });
    expect(shown()).toEqual([[c, b], [a]]);
    // The one pane of a tab view has nothing to fill.
    expect(state().toggleZoom(paneOf(a))).toBe(false);
    expect(state().toggleZoom(paneOf(b))).toBe(true);
    const { root, zoomedPaneId } = state();
    expect(zoomedPaneId).toBe(paneOf(b));
    expect(staysBesideZoom(root, paneOf(a), zoomedPaneId!)).toBe(true);
    expect(staysBesideZoom(root, paneOf(c), zoomedPaneId!)).toBe(false);
    expect(panesInView(root, zoomedPaneId).map((pane) => pane.activeTabId)).toEqual([b, a]);
    expect(visibleTabIds(root, zoomedPaneId)).toEqual([b, a]);
    // Working in another tab view leaves it filled.
    state().activate(a);
    const d = open('d');
    expect(state().zoomedPaneId).toBe(paneOf(b));
    state().close(d);
    expect(state().zoomedPaneId).toBe(paneOf(b));
    expect(state().toggleZoom(paneOf(b))).toBe(true);
    expect(state().zoomedPaneId).toBeNull();
  });
});

describe('tab views and independent strips', () => {
  it('turn into panes with a strip each, and leave no trace in the splits', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    state().setGrouped(false);
    expect(state().tabViews).toEqual([]);
    expect(frames(state().root)).toBe(0);
    expect(panesInOrder(state().root).map((pane) => pane.activeTabId)).toEqual([b, c]);
    expect(state().tabs.map((tab) => tab.id).sort()).toEqual([a, b, c].sort());
    state().setGrouped(true);
  });

  it('make the strip of a pane from each row of tabs', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().moveTabToNewView(c, { side: 'right' });
    state().moveTabToView(d, viewOf(c).id);
    state().activate(c);
    // The focus is on the right, yet the tab out of sight on the left stays on the left.
    state().setGrouped(false);
    expect(panesInOrder(state().root).map((pane) => pane.activeTabId)).toEqual([b, c]);
    expect(strips()).toEqual([[a, b].sort(), [c, d].sort()]);
    state().setGrouped(true);
  });

  it('give the tabs out of sight to the pane their tab view had in front, beside a split', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().showBeside(b, 'right', c);
    state().moveTabToNewView(a, { side: 'right' });
    state().moveTabToView(d, viewOf(a).id);
    state().activate(a);
    state().setGrouped(false);
    // The split of the left tab view stays as two panes, and d joins a on the right.
    expect(panesInOrder(state().root).map((pane) => pane.activeTabId)).toEqual([c, b, a]);
    expect(strips()).toEqual([[c], [b], [a, d].sort()]);
    state().setGrouped(true);
  });

  it('keep a pane that filled its tab view, with the tab views beside it', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().showBeside(b, 'right', c);
    state().moveTabToNewView(a, { side: 'right' });
    state().toggleZoom(paneOf(b));
    state().setGrouped(false);
    expect(state().zoomedPaneId).toBeNull();
    expect(panesInOrder(state().root).map((pane) => pane.activeTabId)).toEqual([b, a]);
    expect(strips()).toEqual([[b, c].sort(), [a]]);
    state().setGrouped(true);
  });
});

describe('a new tab view from the row of tabs', () => {
  it('opens on the right with a tab that asks what to open, and leaves the row it came from as it was', () => {
    const a = open('a');
    const b = open('b');
    state().showBeside(a, 'right', b);
    const asking = chooseInTabView()!;
    expect(rows()).toEqual([[b, a], [asking]]);
    expect(shown()).toEqual([[b, a], [asking]]);
    expect(state().activeId).toBe(asking);
    expect(state().tabs.find((tab) => tab.id === asking)!.profile).toBeNull();
  });

  it('gives each tab view a new tab of its own', () => {
    const a = open('a');
    const asking = chooseInTabView()!;
    // In the tab view that is asking already, that tab answers.
    choosePane({});
    expect(rows()).toEqual([[a], [asking]]);
    state().activate(a);
    choosePane({});
    expect(rows()[0]).toHaveLength(2);
    expect(rows()[1]).toEqual([asking]);
    expect(focus()).toBe(0);
  });

  it('opens none once the window is full', () => {
    open('a');
    for (let count = 1; count < MAX_TAB_VIEWS; count++) expect(chooseInTabView()).toBeDefined();
    const { tabs } = state();
    expect(chooseInTabView()).toBeUndefined();
    expect(state().tabs).toBe(tabs);
  });

  it('opens the session of a tab again in a tab view beside its own', async () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { edge: 'right' });
    state().activate(a);
    await splitSessionToTabView(state().tabs.find((tab) => tab.id === a)!);
    const copy = state().activeId!;
    expect(rows()).toEqual([[a, b], [copy], [c]]);
    expect(shown()).toEqual([[a], [copy], [c]]);
    expect(state().tabs.find((tab) => tab.id === copy)!.profile).toEqual({ kind: 'ssh', target: 'a' });
  });
});

describe('tab views in a saved workspace', () => {
  it('come back with their tabs, their panes, their shares and the focus', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    const e = open('e');
    state().moveTabToNewView(c, { edge: 'right' });
    state().moveTabToNewView(e, { edge: 'right' });
    state().moveTabToView(d, viewOf(c).id);
    state().showBeside(c, 'down', d);
    state().resizeSplit(viewSplitId(viewOf(a).id), 0.2);
    state().activate(a);
    state().activate(d);
    const before = { rows: rows(), shown: shown(), shares: shares(), focus: focus(), active: state().activeId };
    // The two tabs of the split stand together in their row, in the order of their panes.
    expect(before.rows).toEqual([[a, b], [d, c], [e]]);
    expect(before.shown).toEqual([[a], [d, c], [e]]);
    const layout = saved();
    expect(layout.tabViews).toHaveLength(3);
    state().restore({ version: 1, root: null });
    state().restore(layout);
    expect(rows()).toEqual(before.rows);
    expect(shown()).toEqual(before.shown);
    shares().forEach((share, index) => expect(share).toBeCloseTo(before.shares[index]!));
    expect(focus()).toBe(before.focus);
    expect(state().activeId).toBe(before.active);
  });

  it('is saved as one row of tabs while the window has one', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    state().moveTabToView(b, viewOf(a).id);
    expect(saved().tabViews).toBeUndefined();
  });

  it('reads no more of them than a window holds, and none without a tab', () => {
    const ids = ['a', 'b', 'c'].map(open);
    const layout = saved();
    layout.tabViews = [
      { tabIds: ['gone'], share: 0.2 },
      { tabIds: [ids[0]!], share: 0.3 },
      { tabIds: [ids[1]!, ids[2]!], share: 0.5, front: ids[2]! },
      { tabIds: [], share: 0.1 },
      { tabIds: [ids[2]!], share: 0.1 },
      { tabIds: [ids[1]!], share: 0.1 },
    ];
    state().restore({ version: 1, root: null });
    state().restore(layout);
    // A tab no tab view names joins the first, and a tab is in the first that names it.
    expect(rows()).toEqual([[ids[0]], [ids[1], ids[2]]]);
    expect(shown()).toEqual([[ids[0]], [ids[2]]]);
    // The two that are left share the whole width, the wider one still the wider.
    expect(shares()[0]! + shares()[1]!).toBeCloseTo(1);
    expect(shares()[0]).toBeLessThan(shares()[1]!);
  });

  it('opens as panes with a strip each where every pane has a strip of its own', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    const layout = saved();
    state().restore({ version: 1, root: null });
    state().setGrouped(false);
    state().restore(layout);
    expect(state().tabViews).toEqual([]);
    expect(state().tabs.map((tab) => tab.id).sort()).toEqual([a, b].sort());
    expect(frames(state().root)).toBe(0);
    state().setGrouped(true);
  });

  it('opens each tab view as a pane with its tabs where every pane has a strip of its own', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().moveTabToNewView(c, { side: 'right' });
    state().moveTabToView(d, viewOf(c).id);
    state().activate(c);
    const layout = saved();
    state().restore({ version: 1, root: null });
    state().setGrouped(false);
    state().restore(layout);
    // Both tab views are on screen again, each as one pane with the tabs it had.
    expect(panesInOrder(state().root).map((pane) => pane.activeTabId)).toEqual([b, c]);
    expect(strips()).toEqual([[a, b].sort(), [c, d].sort()]);
    expect(state().activeId).toBe(c);
    state().setGrouped(true);
  });
});

describe('dropping on a canvas with tab views', () => {
  it('takes the places of a pane within the part of its tab view', () => {
    const a = open('a');
    const b = open('b');
    state().moveTabToNewView(b, { side: 'right' });
    const drag: CanvasDrag = { kind: 'hosts' };
    expect(zoneAt(drag, 0.75, 0.5)).toEqual({
      kind: 'center', paneId: paneOf(b), rect: { x: 0.5, y: 0, width: 0.5, height: 1 },
    });
    const left = zoneAt(drag, 0.3, 0.9) as Extract<DropZone, { kind: 'side' }>;
    expect(left.kind).toBe('side');
    expect(left.paneId).toBe(paneOf(a));
    expect(left.direction).toBe('down');
    expect(left.rect).toEqual({ x: 0, y: 0.5, width: 0.5, height: 0.5 });
  });

  it('offers a new tab view at the left and the right side of the window', () => {
    const a = open('a');
    const b = open('b');
    const drag = tabDrag(b);
    const zone = zoneAt(drag, 0.99, 0.5)!;
    expect(zone).toEqual({ kind: 'view', side: 'right', rect: { x: 0.5, y: 0, width: 0.5, height: 1 } });
    expect(aimCanvasDrop(drag, zone)!.label).toBe('New tab view on the right');
    dropOnCanvas(drag, zone, []);
    expect(rows()).toEqual([[a], [b]]);
    // Alone in its tab view at that side, a tab has nothing to gain there.
    expect(zoneAt(tabDrag(b), 0.99, 0.5)!.kind).not.toBe('view');
    const across = zoneAt(tabDrag(b), 0.01, 0.5)!;
    expect(across.kind).toBe('view');
    expect(across.rect).toEqual(newViewRect(state(), 'left', b));
    expect(aimCanvasDrop(tabDrag(b), across)!.label).toBe('Move tab view to the left');
    dropOnCanvas(tabDrag(b), across, []);
    expect(rows()).toEqual([[b], [a]]);
  });

  it('offers none once the window is full', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'].map(open);
    for (const id of ids.slice(1, MAX_TAB_VIEWS)) state().moveTabToNewView(id, { edge: 'right' });
    expect(zoneAt(tabDrag(ids[4]!), 0.99, 0.5)!.kind).not.toBe('view');
    expect(zoneAt({ kind: 'hosts' }, 0.01, 0.5)!.kind).not.toBe('view');
  });

  it('brings a tab of another tab view beside the pane it is dropped on', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().moveTabToNewView(c, { side: 'right' });
    // On the one pane of a tab view, a tab goes to its right.
    const aim = dropAt(tabDrag(b), 0.75, 0.5)!;
    expect(aim.label).toBe('Place right');
    expect(rows()).toEqual([[a], [c, b]]);
    expect(shown()).toEqual([[a], [c, b]]);
    // In the place of a pane of several, it takes that pane's place.
    expect(dropAt(tabDrag(a), 0.9, 0.5)!.label).toBe('Replace pane');
    expect(rows()).toEqual([[c, a, b]]);
    expect(shown()).toEqual([[c, a]]);
  });

  it('puts a tab along a side of the tab view it is dropped in', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    const d = open('d');
    state().moveTabToNewView(c, { side: 'right' });
    state().moveTabToView(d, viewOf(c).id);
    state().showBeside(c, 'right', d);
    expect(shown()).toEqual([[b], [d, c]]);
    // The band along the bottom of the second tab view.
    const drag = tabDrag(a);
    const zone = zoneAt(drag, 0.75, 0.99) as Extract<DropZone, { kind: 'edge' }>;
    expect(zone.kind).toBe('edge');
    expect(zone.view).toBe(1);
    const aim = aimCanvasDrop(drag, zone)!;
    expect(aim.zone.rect.x).toBeCloseTo(0.5);
    expect(aim.zone.rect.width).toBeCloseTo(0.5);
    dropOnCanvas(drag, aim.zone, []);
    expect(rows()).toEqual([[b], [d, c, a]]);
    expect(shown()).toEqual([[b], [d, c, a]]);
    expect(focus()).toBe(1);
  });

  it('opens what the rail gives in a tab view of its own at a side of the window', () => {
    const a = open('a');
    const drag: CanvasDrag = { kind: 'rail', item: 'monitor' };
    const zone = zoneAt(drag, 0.01, 0.5)!;
    expect(aimCanvasDrop(drag, zone)!.label).toBe('New tab view on the left');
    dropOnCanvas(drag, zone, []);
    const monitor = state().tabs.find((tab) => tab.view === 'monitor')!;
    expect(rows()).toEqual([[monitor.id], [a]]);
    expect(state().tabs).toHaveLength(2);
    // One that is open already moves there.
    state().moveTabToView(monitor.id, viewOf(a).id);
    expect(rows()).toEqual([[a, monitor.id]]);
    state().activate(a);
    dropOnCanvas(drag, zoneAt(drag, 0.99, 0.5)!, []);
    expect(rows()).toEqual([[a], [monitor.id]]);
    expect(state().tabs).toHaveLength(2);
  });

  it('covers only the panes of its own tab view with a pane that fills it', () => {
    const a = open('a');
    const b = open('b');
    const c = open('c');
    state().showBeside(b, 'right', c);
    state().moveTabToNewView(a, { side: 'right' });
    state().toggleZoom(paneOf(b));
    const drag: CanvasDrag = { kind: 'hosts' };
    // The pane that fills the left tab view is all there is to drop on there.
    expect(zoneAt(drag, 0.25, 0.5)).toMatchObject({ kind: 'center', paneId: paneOf(b), rect: { x: 0, width: 0.5 } });
    expect(zoneAt(drag, 0.75, 0.5)).toMatchObject({ kind: 'center', paneId: paneOf(a) });
  });
});

describe('any sequence of actions among tab views', () => {
  it('keeps every tab in one row and the canvas whole', () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
    const pick = <T>(items: readonly T[]): T | undefined => items[random(items.length)];
    for (let round = 0; round < 6; round++) {
      state().restore({ version: 1, root: null });
      for (let step = 0; step < 220; step++) {
        const { tabs, tabViews } = state();
        const id = pick(tabs)?.id;
        const other = pick(tabs)?.id;
        const view = pick(tabViews);
        const side = pick(['left', 'right'] as const)!;
        const direction = pick(['left', 'right', 'up', 'down'] as const)!;
        const action = random(19);
        if (action === 0 || tabs.length < 2) open(`t${round}-${step}`);
        else if (action === 1 && id) state().moveTabToNewView(id, { side });
        else if (action === 2 && id) state().moveTabToNewView(id, { edge: side });
        else if (action === 3 && id && view) state().moveTabToView(id, view.id);
        else if (action === 4 && id && other) state().showBeside(id, direction, other);
        else if (action === 5 && id) state().close(id);
        else if (action === 6 && id) state().activate(id);
        else if (action === 7 && id && other) state().reorderTab(id, other, 'after');
        else if (action === 8 && id) state().toggleZoom(paneOf(id));
        else if (action === 9 && id && other) state().showInPlace(id, other);
        else if (action === 10 && id) state().showAtEdge(id, direction);
        else if (action === 11 && id) state().hidePanes([id]);
        else if (action === 12 && view) state().resizeSplit(viewSplitId(view.id), random(100) / 100);
        else if (action === 13 && id && other) state().placeTabBeside(id, paneOf(other), direction);
        else if (action === 14 && id) state().separateTab(id);
        else if (action === 15 && id && other) state().swapPanes(paneOf(id), paneOf(other));
        else if (action === 16 && id) dropAt(tabDrag(id), random(100) / 100, random(100) / 100);
        else if (action === 17) chooseInTabView();
        else if (action === 18 && step % 40 === 0) {
          const layout = saved();
          const before = { rows: rows(), shown: shown() };
          state().restore(layout);
          // A tab that still asks what to open is not saved, and neither is a tab view of only such tabs.
          const kept = new Set(state().tabs.map((tab) => tab.id));
          const rest = before.rows.map((row) => row.filter((tab) => kept.has(tab))).filter((row) => row.length);
          expect(rows()).toEqual(rest);
        }
        expectWhole();
      }
    }
  });
});
