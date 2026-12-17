import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isKeptTab, tabsInOrder, useTabsStore, type SessionTab } from '../../../client/src/state/tabs.js';
import {
  KEPT_SPLIT, besideKept, tabLabels, tabsOfKept, workspaceGroupFocus, workspaceRoot,
} from '../../../client/src/state/tab-groups.js';
import { choosePane } from '../../../client/src/pane-actions.js';
import { aimCanvasDrop, canvasZoneAt, dropOnCanvas, keptRect } from '../../../client/src/canvas-drop.js';
import {
  findPane, panesInOrder, panesInView, serializeWorkspace, staysBesideZoom, visibleTabIds,
  type DropZone, type PaneDirection, type PaneNode,
} from '../../../client/src/state/workspace-layout.js';

const state = useTabsStore.getState;
const host = (title: string) => ({ profile: { kind: 'ssh' as const, target: title }, title });
/** The tabs of the strip, in its order. */
const strip = () => state().groups!.map((group) => group.key);
/** What the strip's side shows. */
const shown = () => (state().stage ? panesInOrder(state().stage!).map((pane) => pane.id) : []);
/** The tabs of the kept side in its own order, and the one it shows. */
const kept = () => tabsOfKept(state().kept, state().tabs).map((tab) => tab.id);
const keptShown = () => state().kept?.pane.activeTabId ?? null;
const order = () =>
  tabsInOrder(state().root, state().tabs, state().groups, state().groupHeaders, state().kept).map((tab) => tab.id);
/** The two halves of the canvas, as the tabs their panes show. */
const halves = () => {
  const { root } = state();
  if (root.type !== 'split' || root.id !== KEPT_SPLIT) throw new Error('No side is kept');
  return root.children.map((child) => panesInOrder(child).map((pane) => pane.activeTabId));
};
const ratio = (node: PaneNode | null) => (node?.type === 'split' ? node.ratio : undefined);
const frames = (node: PaneNode): number =>
  node.type === 'pane' ? 0 : Number(node.id === KEPT_SPLIT) + frames(node.children[0]) + frames(node.children[1]);
/** What is saved of the window, read back as a workspace is. */
const saved = () => {
  const { groups, stage, tabs, activePaneId, root, layouts } = state();
  const side = state().kept;
  const sessions = tabs.filter((tab): tab is SessionTab => tab.profile !== null && tab.tool !== 'new');
  const layout = serializeWorkspace(workspaceRoot(groups!, root, stage, layouts, side), sessions, activePaneId);
  layout.groupFocus = workspaceGroupFocus(groups!, stage, tabs);
  const tabIds = side?.ids.filter((id) => sessions.some((tab) => tab.id === id)) ?? [];
  if (side && tabIds.length) layout.keptSide = { paneId: side.pane.id, tabIds, side: side.side, share: side.share };
  return JSON.parse(JSON.stringify(layout)) as typeof layout;
};

beforeEach(() => {
  state().restore({ version: 1, root: null });
  state().setGrouped(true);
});

afterEach(() => {
  state().setGrouped(false);
  state().restore({ version: 1, root: null });
});

describe('keeping a tab in view', () => {
  it('takes the tab out of the strip, which goes on driving the other side', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    expect(state().keepTab(a, 'left')).toBe(true);
    expect(kept()).toEqual([a]);
    expect(strip()).toEqual([b, c]);
    expect(halves()).toEqual([[a], [c]]);
    expect(state().activeId).toBe(a);
    expect(state().activePaneId).toBe(state().kept!.pane.id);
    expect(isKeptTab(state(), a)).toBe(true);

    state().activate(b);
    expect(halves()).toEqual([[a], [b]]);
    expect(state().activeId).toBe(b);
    state().activate(c);
    expect(halves()).toEqual([[a], [c]]);
  });

  it('hands the other side to a neighbour of the tab that was in front', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(c, 'right');
    expect(halves()).toEqual([[b], [c]]);
    state().activate(a);
    state().releaseKept();
    state().keepTab(a, 'left');
    expect(halves()).toEqual([[a], [b]]);
  });

  it('takes the tab out of its split, which stays with the rest', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'down' });
    state().keepTab(a, 'left');
    expect(halves()).toEqual([[a], [b, c]]);
    expect(state().layouts).toHaveLength(1);
    state().keepTab(b);
    expect(halves()).toEqual([[b], [c]]);
    expect(state().layouts).toHaveLength(0);
    expect(kept()).toEqual([a, b]);
  });

  it('shows one of several kept tabs at a time and leaves the other side as it is', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    state().keepTab(b, 'right');
    // One side at a time: a second tab joins it where it is.
    expect(state().kept!.side).toBe('right');
    expect(kept()).toEqual([a, b]);
    expect(keptShown()).toBe(b);
    expect(halves()).toEqual([[c], [b]]);
    state().activate(a);
    expect(keptShown()).toBe(a);
    expect(halves()).toEqual([[c], [a]]);
    expect(state().activeId).toBe(a);
    expect(shown()).toEqual([c]);
  });

  it('opens new tabs in the strip, also while the kept side has the focus', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    state().keepTab(a, 'left');
    expect(state().activeId).toBe(a);
    const c = state().open({ kind: 'ssh', target: 'c' }, 'c');
    expect(kept()).toEqual([a]);
    expect(strip()).toEqual([b, c]);
    expect(halves()).toEqual([[a], [c]]);
    expect(state().activeId).toBe(c);
    expect(state().tabs.find((tab) => tab.id === c)!.paneId).not.toBe(state().kept!.pane.id);
    state().activate(a);
    const d = state().openPane(host('d'));
    expect(strip()).toEqual([b, c, d]);
    expect(halves()).toEqual([[a], [d]]);
  });

  it('shows nothing on the other side once every tab is kept', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    state().keepTab(a, 'left');
    state().keepTab(b);
    expect(strip()).toEqual([]);
    expect(halves()).toEqual([[b], [null]]);
    expect(state().activeId).toBe(b);
    const c = state().openEmpty();
    expect(halves()).toEqual([[b], [c]]);
    expect(strip()).toEqual([c]);
  });

  it('numbers the tabs of both sides in the order they read', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(c, 'left');
    expect(order()).toEqual([c, a, b]);
    const labels = tabLabels(
      tabsInOrder(state().root, state().tabs, state().groups, false, state().kept), state().layouts, state().stage,
    );
    expect([a, b, c].map((id) => labels.get(id)?.number)).toEqual([2, 3, 1]);
    state().setKeptSide('right');
    expect(order()).toEqual([a, b, c]);
    expect(state().activateTabIndex(2)).toBe(true);
    expect(state().activeId).toBe(c);
  });
});

describe('the kept side beside the strip', () => {
  it('moves across the window and keeps its share', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    state().keepTab(a, 'left');
    state().resizeSplit(KEPT_SPLIT, 0.3);
    expect(state().kept!.share).toBeCloseTo(0.3);
    state().setKeptSide('right');
    expect(halves()).toEqual([[b], [a]]);
    expect(ratio(state().root)).toBeCloseTo(0.7);
    state().resizeSplit(KEPT_SPLIT, 0.6);
    expect(state().kept!.share).toBeCloseTo(0.4);
    expect(frames(state().root)).toBe(1);
  });

  it('lets the other side split and resize while it keeps the focus', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    state().showBeside(c, 'right', b);
    expect(halves()).toEqual([[a], [b, c]]);
    state().activate(a);
    const split = state().stage!;
    state().resizeSplit(split.id, 0.25);
    expect(ratio(state().stage)).toBeCloseTo(0.25);
    expect(state().activeId).toBe(a);
    state().layoutPanes('rows');
    expect(state().activeId).toBe(a);
    expect(halves()).toEqual([[a], [b, c]]);
    // The focus moves between the sides like between any two panes.
    expect(state().focusPaneDirection('right')).toBe(true);
    expect(shown()).toContain(state().activeId);
    expect(state().focusPaneDirection('left') || state().cyclePane(false)).toBe(true);
  });

  it('stays in view beside a pane that fills the rest of the canvas', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    state().keepTab(a, 'left');
    // The kept side takes no part in a zoom, and one pane beside it has nothing to cover.
    expect(state().toggleZoom()).toBe(false);
    state().activate(b);
    expect(state().toggleZoom()).toBe(true);
    const paneOfB = state().tabs.find((tab) => tab.id === b)!.paneId;
    expect(state().zoomedPaneId).toBe(paneOfB);
    expect(visibleTabIds(state().root, state().zoomedPaneId)).toEqual([a, b]);
    state().notifyOutput(a);
    state().notifyOutput(c);
    expect([...state().unreadOutputIds]).toEqual([c]);
    state().activate(a);
    expect(state().zoomedPaneId).toBe(paneOfB);
    expect(state().toggleZoom()).toBe(true);
    expect(state().zoomedPaneId).toBeNull();
    expect(halves()).toEqual([[a], [b, c]]);
    state().hidePanes([c]);
    expect(state().toggleZoom(paneOfB)).toBe(false);
  });

  it('goes through the tabs of the side in focus', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    const d = state().openPane(host('d'));
    state().keepTab(a, 'left');
    state().keepTab(b);
    state().cycle(false);
    expect(state().activeId).toBe(a);
    expect(shown()).toEqual([d]);
    state().activate(c);
    state().cycle(false);
    expect(state().activeId).toBe(d);
    expect(keptShown()).toBe(a);
  });
});

describe('moving tabs between the sides', () => {
  it('sends kept tabs back behind what the strip shows', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    state().keepTab(b);
    expect(state().releaseKept([b])).toBe(true);
    expect(kept()).toEqual([a]);
    expect(strip()).toEqual([c, b]);
    expect(halves()).toEqual([[a], [c]]);
    expect(state().activeId).toBe(a);
    expect(state().releaseKept()).toBe(true);
    expect(state().kept).toBeNull();
    expect(frames(state().root)).toBe(0);
    expect(strip()).toEqual([c, b, a]);
    expect(shown()).toEqual([c]);
    expect(state().activeId).toBe(c);
    expect(state().releaseKept()).toBe(false);
  });

  it('shows a tab sent back to an empty strip', () => {
    const a = state().openPane(host('a'));
    state().keepTab(a, 'left');
    expect(halves()).toEqual([[a], [null]]);
    state().releaseKept();
    expect(state().kept).toBeNull();
    expect(shown()).toEqual([a]);
    expect(state().activeId).toBe(a);
  });

  it('changes sides where a tab is dropped on a tab of the other side', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    const d = state().openPane(host('d'));
    state().keepTab(a, 'left');
    expect(state().reorderTab(b, a, 'before')).toBe(true);
    expect(kept()).toEqual([b, a]);
    expect(state().moveTabToPane(c, state().kept!.pane.id)).toBe(true);
    expect(kept()).toEqual([b, a, c]);
    expect(strip()).toEqual([d]);
    // Within its own row a kept tab only changes place.
    expect(state().reorderTab(c, b, 'before')).toBe(true);
    expect(kept()).toEqual([c, b, a]);
    expect(state().moveTabToPane(c, state().kept!.pane.id, a, 'after')).toBe(true);
    expect(kept()).toEqual([b, a, c]);
    const e = state().openPane(host('e'));
    expect(state().reorderTab(a, e, 'before')).toBe(true);
    expect(kept()).toEqual([b, c]);
    expect(strip()).toEqual([d, a, e]);
    expect(shown()).toEqual([e]);
  });

  it('takes a kept tab off its side to place it among the panes of the strip', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    state().keepTab(b);
    const paneOfC = state().tabs.find((tab) => tab.id === c)!.paneId;
    expect(state().placeTabBeside(b, paneOfC, 'right')).toBe(true);
    expect(kept()).toEqual([a]);
    expect(halves()).toEqual([[a], [c, b]]);
    state().showInPlace(a, c);
    expect(state().kept).toBeNull();
    expect(shown()).toEqual([a, b]);
  });
});

describe('closing tabs beside a kept side', () => {
  it('goes on with a neighbour and gives the side up with its last tab', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    const d = state().openPane(host('d'));
    state().keepTab(a, 'left');
    state().keepTab(b);
    state().keepTab(c);
    state().activate(b);
    state().close(b);
    expect(kept()).toEqual([a, c]);
    expect(keptShown()).toBe(c);
    expect(state().activeId).toBe(c);
    state().activate(d);
    state().close(c);
    expect(keptShown()).toBe(a);
    expect(state().activeId).toBe(d);
    state().activate(a);
    state().close(a);
    expect(state().kept).toBeNull();
    expect(frames(state().root)).toBe(0);
    expect(state().activeId).toBe(d);
    expect(shown()).toEqual([d]);
  });

  it('shows the next tab of the strip when its tab closes under a focused kept side', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    expect(shown()).toEqual([c]);
    state().close(c);
    expect(halves()).toEqual([[a], [b]]);
    expect(state().activeId).toBe(a);
    state().activate(b);
    state().close(b);
    expect(halves()).toEqual([[a], [null]]);
    expect(state().activeId).toBe(a);
    expect(state().activePaneId).toBe(state().kept!.pane.id);
  });
});

describe('a kept side in a saved workspace', () => {
  it('comes back with its tabs, its side and its share', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    const d = state().openPane(host('d'), undefined, { source: c, direction: 'down' });
    state().keepTab(b, 'right');
    state().keepTab(a);
    state().resizeSplit(KEPT_SPLIT, 0.7);
    state().activate(d);
    const layout = saved();
    expect(layout.keptSide).toMatchObject({ tabIds: [b, a], side: 'right' });

    state().restore({ version: 1, root: null });
    expect(state().kept).toBeNull();
    state().restore(layout);
    expect(kept()).toEqual([b, a]);
    expect(keptShown()).toBe(a);
    expect(state().kept).toMatchObject({ side: 'right' });
    expect(state().kept!.share).toBeCloseTo(0.3);
    expect(strip()).toEqual([c, d]);
    expect(halves()).toEqual([[c, d], [a]]);
    expect(state().activeId).toBe(d);
    expect(state().tabs.map((tab) => tab.id)).toEqual([a, b, c, d]);
  });

  it('comes back with the focus it had and the tab the strip showed', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    state().activate(b);
    state().activate(a);
    const layout = saved();
    state().restore({ version: 1, root: null });
    state().restore(layout);
    expect(halves()).toEqual([[a], [b]]);
    expect(state().activeId).toBe(a);
    expect(strip()).toEqual([b, c]);
  });

  it('opens as tabs where every pane has a strip of its own', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().keepTab(a, 'left');
    state().keepTab(b);
    const paneId = state().kept!.pane.id;
    state().setGrouped(false);
    expect(state().kept).toBeNull();
    expect(frames(state().root)).toBe(0);
    expect(state().tabs.filter((tab) => tab.paneId === paneId).map((tab) => tab.id)).toEqual([a, b]);
    expect(findPane(state().root, paneId)?.activeTabId).toBe(b);
    expect(panesInOrder(state().root).map((pane) => pane.activeTabId)).toEqual([b, c]);
    state().setGrouped(true);
    expect(state().kept).toBeNull();
    expect(strip()).toHaveLength(3);
  });
});

describe('dropping on a canvas with a kept side', () => {
  const paneOf = (id: string) => state().tabs.find((tab) => tab.id === id)!.paneId;
  const drag = (tabId: string) => ({ kind: 'tab' as const, tabId, transferId: 'local' });
  const at = (x: number, y = 0.5) => canvasZoneAt(state(), x, y, { x: 0.03, y: 0.03 });
  const offered = (side: 'left' | 'right'): DropZone =>
    ({ kind: 'kept', side, rect: keptRect({ side, share: state().kept?.share ?? 0.5 }) });
  /** Drop a tab where it is aimed, and say what the place was called. */
  const drop = (id: string, zone: DropZone | undefined) => {
    const aim = aimCanvasDrop(drag(id), zone);
    if (aim) dropOnCanvas(drag(id), aim.zone, []);
    return aim?.label;
  };

  it('takes the kept side as one place and the rest as the panes beside it', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    state().keepTab(a, 'left');
    expect(at(0.2)).toEqual({ kind: 'kept', side: 'left', rect: { x: 0, y: 0, width: 0.5, height: 1 } });
    const centre = at(0.625)!;
    expect(centre).toMatchObject({ kind: 'center', paneId: paneOf(b) });
    expect(centre.rect.x).toBeCloseTo(0.5);
    expect(centre.rect.width).toBeCloseTo(0.25);
    // The outer edge of the window is the edge of the strip's side on the right only.
    expect(at(0.99)).toMatchObject({ kind: 'edge', direction: 'right' });
    expect(at(0.01)).toMatchObject({ kind: 'kept' });
    state().resizeSplit(KEPT_SPLIT, 0.3);
    expect(at(0.2)!.rect.width).toBeCloseTo(0.3);
    expect(at(0.4)).toMatchObject({ kind: 'center', paneId: paneOf(b) });
    state().setKeptSide('right');
    expect(at(0.8)).toMatchObject({ kind: 'kept', side: 'right', rect: { x: 0.7 } });
    expect(at(0.2)).toMatchObject({ kind: 'center', paneId: paneOf(b) });
  });

  it('keeps a tab dropped on an offered side, and further tabs on the side that is kept', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    expect(drop(a, offered('right'))).toBe('Keep on the right');
    expect(state().kept?.side).toBe('right');
    expect(kept()).toEqual([a]);
    // One side is kept at a time.
    expect(drop(b, offered('left'))).toBeUndefined();
    expect(drop(b, at(0.8))).toBe('Keep on the right too');
    expect(kept()).toEqual([a, b]);
    expect(strip()).toEqual([c]);
    expect(halves()).toEqual([[c], [b]]);
  });

  it('moves the side across with its own tab, which a pane of the strip takes back', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    state().keepTab(a, 'left');
    expect(drop(a, at(0.2))).toBeUndefined();
    expect(drop(a, offered('right'))).toBe('Move this side to the right');
    expect(halves()).toEqual([[b], [a]]);
    expect(drop(a, at(0.25))).toBe('Tile right');
    expect(state().kept).toBeNull();
    expect(shown()).toEqual([b, a]);
    expect(frames(state().root)).toBe(0);
  });

  it('places a kept tab beside a pane of the strip, within the strip\'s side', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    const d = state().openPane(host('d'));
    state().showInPlace(b, d);
    state().keepTab(a, 'left');
    state().keepTab(d, 'left');
    const aim = aimCanvasDrop(drag(d), at(0.99))!;
    expect(aim).toMatchObject({ label: 'Move to right edge', zone: { kind: 'edge' } });
    expect(aim.zone.rect.x).toBeGreaterThan(0.5);
    dropOnCanvas(drag(d), aim.zone, []);
    expect(kept()).toEqual([a]);
    expect(halves()).toEqual([[a], [b, c, d]]);
  });

  it('sends a kept tab back to the tabs when it is dropped on the empty side', () => {
    const a = state().openPane(host('a'));
    state().keepTab(a, 'right');
    expect(strip()).toEqual([]);
    expect(drop(a, at(0.25))).toBe('Back to the tabs');
    expect(state().kept).toBeNull();
    expect(strip()).toEqual([a]);
  });

  it('opens what is dropped on the kept side as a tab of it', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    expect(aimCanvasDrop({ kind: 'hosts' }, offered('left'))).toBeUndefined();
    state().keepTab(a, 'left');
    expect(aimCanvasDrop({ kind: 'hosts' }, at(0.2))).toMatchObject({ label: 'Open on the left', effect: 'copy' });
    expect(aimCanvasDrop({ kind: 'external' }, at(0.2))).toMatchObject({ label: 'Open on the left', effect: 'move' });
    expect(aimCanvasDrop({ kind: 'rail', item: 'pane' }, at(0.2))).toBeUndefined();
    const aim = aimCanvasDrop({ kind: 'rail', item: 'monitor' }, at(0.2))!;
    expect(aim.label).toBe('Open on the left');
    dropOnCanvas({ kind: 'rail', item: 'monitor' }, aim.zone, []);
    const monitor = state().tabs.find((tab) => tab.view === 'monitor')!;
    expect(kept()).toEqual([a, monitor.id]);
    expect(keptShown()).toBe(monitor.id);
    expect(strip()).toEqual([b]);
    // It is shown there already.
    expect(aimCanvasDrop({ kind: 'rail', item: 'monitor' }, at(0.2))).toBeUndefined();
  });

  it('leaves the strip\'s side as it was when something opens on the kept side', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    const d = state().openPane(host('d'));
    state().keepTab(a, 'left');
    state().activate(c);
    expect(shown()).toEqual([b, c]);
    dropOnCanvas({ kind: 'rail', item: 'monitor' }, at(0.2)!, []);
    const monitor = state().tabs.find((tab) => tab.view === 'monitor')!;
    expect(state().activeId).toBe(monitor.id);
    expect(halves()).toEqual([[monitor.id], [b, c]]);
    expect(strip()).toEqual([b, c, d]);
    // The focus goes on to the pane next to the kept side.
    state().focusPaneDirection('right');
    expect(state().activeId).toBe(b);
    // A tab kept by hand leaves its place in the strip to a neighbour, as before.
    state().keepTab(c);
    expect(halves()).toEqual([[c], [b]]);
  });

  it('knows which panes a zoom leaves in view', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    state().keepTab(a, 'left');
    state().activate(b);
    const { root } = state();
    expect(panesInView(root, null).map((pane) => pane.activeTabId)).toEqual([a, b, c]);
    expect(panesInView(root, paneOf(b)).map((pane) => pane.activeTabId)).toEqual([a, b]);
    expect(staysBesideZoom(root, paneOf(a), paneOf(b))).toBe(true);
    expect(staysBesideZoom(root, paneOf(c), paneOf(b))).toBe(false);
    // While a pane fills the strip's side, it is all there is to drop on there.
    state().toggleZoom();
    expect(at(0.75)).toMatchObject({ kind: 'center', paneId: paneOf(b), rect: { x: 0.5, width: 0.5 } });
    expect(at(0.9)).toMatchObject({ kind: 'side', paneId: paneOf(b), direction: 'right' });
    expect(at(0.2)).toMatchObject({ kind: 'kept' });
  });
});

describe('any sequence of actions beside a kept side', () => {
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const directions: PaneDirection[] = ['left', 'right', 'up', 'down'];

  function check(log: string[]) {
    const { tabs, groups, stage, root, layouts, activeId, activePaneId, zoomedPaneId } = state();
    const side = state().kept;
    const where = () => `\n${log.slice(-14).join('\n')}`;
    expect(frames(root), `one split at most keeps a side${where()}`).toBe(side ? 1 : 0);
    expect(layouts.every((layout) => frames(layout) === 0), `no split of the strip holds it${where()}`).toBe(true);
    const own = side ? tabs.filter((tab) => tab.paneId === side.pane.id).map((tab) => tab.id) : [];
    if (side) {
      expect(root.type === 'split' && root.children[side.side === 'left' ? 0 : 1], `it stands on its side${where()}`).toBe(side.pane);
      expect([...side.ids].sort(), `it lists the tabs of its pane${where()}`).toEqual([...own].sort());
      expect(own.length, `a kept side has a tab${where()}`).toBeGreaterThan(0);
      expect(own, `it shows one of its tabs${where()}`).toContain(side.pane.activeTabId);
      expect(side.share >= 0.1 && side.share <= 0.9, `its share is in bounds${where()}`).toBe(true);
    }
    const rest = tabs.filter((tab) => !own.includes(tab.id));
    expect(groups!.map((group) => group.key).sort(), `the strip lists every other tab${where()}`)
      .toEqual(rest.map((tab) => tab.id).sort());
    expect(new Set(rest.map((tab) => tab.paneId)).size, `pane ids are unique${where()}`).toBe(rest.length);
    for (const tab of rest) {
      const group = groups!.find((item) => item.key === tab.id);
      expect(group && group.root.id === tab.paneId && group.root.activeTabId === tab.id, `tab ${tab.id} has its pane${where()}`).toBe(true);
    }
    const slots = stage ? panesInOrder(stage).map((leaf) => leaf.id) : [];
    expect(!!stage, `the strip shows something while it has a tab${where()}`).toBe(rest.length > 0);
    for (const id of slots) expect(rest.some((tab) => tab.id === id), `slot ${id} is a tab of the strip${where()}`).toBe(true);
    expect(panesInOrder(besideKept(root, side)).flatMap((leaf) => leaf.activeTabId ?? []), `the rest of the canvas shows the stage${where()}`)
      .toEqual(slots);
    if (!tabs.length) return;
    const focused = tabs.find((tab) => tab.id === activeId);
    expect(focused?.paneId, `the pane in focus is that of the tab in focus${where()}`).toBe(activePaneId);
    expect(activeId === side?.pane.activeTabId || slots.includes(activeId!), `the tab in focus is in view${where()}`).toBe(true);
    if (zoomedPaneId) {
      expect(slots.some((id) => tabs.find((tab) => tab.id === id)?.paneId === zoomedPaneId), `only a pane of the strip fills the canvas${where()}`).toBe(true);
    }
    expect(order().length, `every tab has a number${where()}`).toBe(tabs.length);
  }

  it('keeps both sides whole', () => {
    let kepts = 0; let most = 0; let together = 0;
    for (let seed = 1; seed <= 150; seed++) {
      state().restore({ version: 1, root: null });
      state().setGrouped(true);
      const rand = random(seed);
      const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
      const log: string[] = [`seed ${seed}`];
      for (let step = 0; step < 45; step++) {
        const { tabs, stage } = state();
        const onScreen = stage ? panesInOrder(stage).map((leaf) => leaf.id) : [];
        const action = tabs.length ? Math.floor(rand() * 22) : 0;
        const name = pick(['a', 'b', 'c']);
        const tab = tabs.length ? pick(tabs) : undefined;
        const other = tabs.length ? pick(tabs) : undefined;
        const direction = pick(directions);
        const side = pick(['left', 'right'] as const);
        switch (action) {
          case 0: log.push(`open ${name}`); state().openPane(host(name)); break;
          case 1: log.push(`open ${name} ${direction} of ${tab!.id}`); state().openPane(host(name), undefined, { source: tab!.id, direction }); break;
          case 2: log.push(`new tab`); state().open({ kind: 'ssh', target: name }, name); break;
          case 3: log.push(`close ${tab!.id}`); state().close(tab!.id); break;
          case 4: case 5: log.push(`click ${tab!.id}`); state().activate(tab!.id); break;
          case 6: case 7: log.push(`keep ${tab!.id} on the ${side}`); state().keepTab(tab!.id, rand() < 0.5 ? side : undefined); break;
          case 8: log.push(`release ${tab!.id}`); state().releaseKept([tab!.id]); break;
          case 9: if (rand() < 0.3) { log.push('release all'); state().releaseKept(); } break;
          case 10: log.push(`move side to the ${side}`); state().setKeptSide(side); break;
          case 11: log.push(`drop ${tab!.id} on tab ${other!.id}`); state().reorderTab(tab!.id, other!.id, pick(['before', 'after'] as const)); break;
          case 12: log.push(`move ${tab!.id} to pane of ${other!.id}`); state().moveTabToPane(tab!.id, other!.paneId); break;
          case 13: log.push(`place ${tab!.id} ${direction} of ${other!.id}`); state().placeTabBeside(tab!.id, other!.paneId, direction); break;
          case 14: log.push(`show ${tab!.id} in place of ${other!.id}`); state().showInPlace(tab!.id, other!.id); break;
          case 15: if (onScreen.length) { const id = pick(onScreen); log.push(`hide ${id}`); state().hidePanes([id]); } break;
          case 16: log.push('zoom'); state().toggleZoom(); break;
          case 17: log.push('reload'); state().restore(saved()); break;
          case 18: log.push(`cycle, focus ${direction}`); state().cycle(rand() < 0.5); state().focusPaneDirection(direction); break;
          case 19: log.push('resize and lay out'); state().resizeSplit(KEPT_SPLIT, rand()); state().resizeActivePane(0.04); state().layoutPanes('columns'); break;
          case 20: {
            log.push(`ask ${direction} of ${tab!.id}`);
            choosePane({ source: tab!.id, direction });
            const asking = state().tabs.find((item) => item.id === state().activeId && item.tool === 'new');
            if (asking && rand() < 0.6) { log.push(`fill with ${name}`); state().openPane(host(name), undefined, { source: asking.newPane?.source ?? tab!.id, direction }, asking.id); }
            break;
          }
          default: log.push('close pane in focus'); state().closePane(state().activePaneId); break;
        }
        check(log);
        const now = state().kept;
        if (now) { kepts++; most = Math.max(most, now.ids.length); if (state().stage?.type === 'split') together++; }
      }
    }
    expect(kepts).toBeGreaterThan(2000);
    expect(most).toBeGreaterThan(3);
    expect(together).toBeGreaterThan(300);
    // Thousands of steps: slow where the whole suite runs at once.
  }, 30_000);
});
