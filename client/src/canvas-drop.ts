import type { PaneTool } from '@muxus/shared';
import { managedHostKey, type ManagedHost } from './managed-hosts.js';
import { choosePane, openTool, toolsOf } from './pane-actions.js';
import { openListedRexSession, rexTabs } from './rex-sessions.js';
import { connectManagedHost } from './session-actions.js';
import type { HostSessionRow } from './sidebar-sessions.js';
import { useHostDragStore } from './state/host-drag.js';
import { useSessionDragStore } from './state/session-drag.js';
import { canAddTabView, canMoveToNewView, newViewShare, viewOfPane } from './state/tab-views.js';
import {
  canPlaceTabBeside, tabViewOf, useTabsStore, type SessionTab, type TerminalTab,
} from './state/tabs.js';
import { showErrorToast } from './state/toast.js';
import {
  dropZoneAt, edgeRect, findPane, flattenPaneLayout, halfRect, removePane, viewPartOf, viewParts,
  type DropZone, type LayoutRect, type PaneDirection, type ViewPart,
} from './state/workspace-layout.js';
import { activeTabTransfer, hasTabTransfer, readTabTransfer } from './tab-drag.js';

/*
 * Everything that can be dragged onto the canvas lands by the same rules: a
 * tab from the strip, a pane by its heading, hosts from the sidebar or the
 * hosts tab, and what the rail opens. A side of a pane splits that pane, the
 * middle of a pane is the pane's own place, and a side of what a tab view
 * shows is beside everything on screen there. The left and the right side of
 * the window are where one more tab view opens.
 */

/** A rail icon can open a tool of the host at the drop or a view of Muxus itself. */
export type RailDrag = Exclude<PaneTool, 'new' | 'stats'> | 'monitor' | 'pane';

const RAIL_DRAG_TYPE = 'application/x-muxus-rail';

let railDrag: RailDrag | undefined;

export function beginRailDrag(dataTransfer: DataTransfer, item: RailDrag): void {
  railDrag = item;
  dataTransfer.effectAllowed = 'copy';
  dataTransfer.setData(RAIL_DRAG_TYPE, item);
}

export function endRailDrag(): void {
  railDrag = undefined;
}

export function draggedRail(data: DataTransfer): RailDrag | undefined {
  return railDrag && Array.from(data.types).includes(RAIL_DRAG_TYPE) ? railDrag : undefined;
}

// A detached session has no tab to transfer yet. Keep connection details out of the system drag payload.
type ListedSession = Exclude<HostSessionRow, { kind: 'tab' }>;
const SESSION_DRAG_TYPE = 'application/x-muxus-session';
let listed: ListedSession | undefined;

export function beginSessionDrag(data: DataTransfer, row: ListedSession) {
  listed = row;
  data.setData(SESSION_DRAG_TYPE, row.kind);
}

export function draggedSession(data: DataTransfer) {
  return listed && Array.from(data.types).includes(SESSION_DRAG_TYPE) ? listed : undefined;
}

export function endSessionDrag() {
  listed = undefined;
  useSessionDragStore.getState().end();
}

export async function resumeDroppedSession(
  row: ListedSession, target?: string, direction?: PaneDirection, edge?: boolean, holder?: NewViewHolder,
) {
  endSessionDrag();
  try {
    await openListedRexSession(row.host, row.session, row.kind === 'rex-terminal' ? row.terminal : undefined);
    if (holder) return void settleNewView(holder);
    const state = useTabsStore.getState();
    if (!target || !state.groups || !state.activeId) return;
    // Login may have been cancelled or the session may have ended while connecting.
    const opened = rexTabs(state.tabs, row.host, row.session).find((tab) => tab.id === state.activeId);
    if (opened) state.fillPane(opened.id, target, direction, edge);
  } catch (error) {
    if (holder) settleNewView(holder);
    showErrorToast(error);
  }
}

export type CanvasDrag =
  | { kind: 'tab'; tabId: string; transferId: string }
  | { kind: 'external'; transferId?: string }
  | { kind: 'session'; row: ListedSession }
  | { kind: 'hosts' }
  | { kind: 'rail'; item: RailDrag };

/** What is being dragged, when it is something the canvas takes. A payload is unreadable until the drop, so its kind is all there is to go by. */
export function canvasDrag(dataTransfer: DataTransfer): CanvasDrag | undefined {
  if (hasTabTransfer(dataTransfer)) {
    const tab = activeTabTransfer();
    return tab ? { kind: 'tab', ...tab } : { kind: 'external', transferId: readTabTransfer(dataTransfer) };
  }
  const row = draggedSession(dataTransfer);
  if (row) return { kind: 'session', row };
  const item = draggedRail(dataTransfer);
  if (item) return { kind: 'rail', item };
  return useHostDragStore.getState().source?.kind === 'host' ? { kind: 'hosts' } : undefined;
}

/**
 * Whether what is dragged is left to the hosts tab it is over, which files
 * hosts in its folders and puts them in order. The sides of the window are
 * where one more tab view opens, over a hosts tab as well.
 */
export function leftToHostsTab(drag: CanvasDrag, zone: DropZone | undefined, over: Element): boolean {
  return drag.kind === 'hosts' && zone?.kind !== 'view' && !!over.closest('[data-muxus-hosts-tab]');
}

/** A place to drop, and what dropping there is called where the place alone does not say it. */
export interface CanvasAim {
  zone: DropZone;
  /** Name the action as well as highlighting its destination. */
  label?: string;
  effect: 'move' | 'copy';
}

type TabsState = ReturnType<typeof useTabsStore.getState>;

const WHOLE: LayoutRect = { x: 0, y: 0, width: 1, height: 1 };

/** The parts of the canvas there is to drop on: one for each tab view, or the whole of it. */
function partsOf(state: Pick<TabsState, 'root' | 'groups'>): ViewPart[] {
  return state.groups ? viewParts(state.root) : [{ node: state.root, rect: WHOLE }];
}

/** The part of the canvas a pane is in. */
function partOf(state: Pick<TabsState, 'root' | 'groups'>, paneId: string): ViewPart {
  return state.groups ? viewPartOf(state.root, paneId) : { node: state.root, rect: WHOLE };
}

/** A place within a part of the canvas, in the proportions of the whole canvas. */
function withinArea(rect: LayoutRect, area: LayoutRect): LayoutRect {
  return {
    x: area.x + rect.x * area.width,
    y: area.y + rect.y * area.height,
    width: rect.width * area.width,
    height: rect.height * area.height,
  };
}

/**
 * The room a new tab view would have at a side of the window: an even share,
 * or the room of the tab view a tab takes along because it is alone in it.
 */
export function newViewRect(
  state: Pick<TabsState, 'tabViews'>,
  side: 'left' | 'right',
  tabId?: string,
): LayoutRect {
  const own = tabId ? tabViewOf(state, tabId) : undefined;
  const share = own?.groups.length === 1 ? own.share : newViewShare(state.tabViews);
  return { x: side === 'left' ? 0 : 1 - share, y: 0, width: share, height: 1 };
}

/** Whether what is dragged can have a tab view of its own at a side of the window. */
export function offersTabView(drag: CanvasDrag, side: 'left' | 'right'): boolean {
  const state = useTabsStore.getState();
  if (!state.groups) return false;
  if (drag.kind === 'tab') return canMoveToNewView(state, drag.tabId, { edge: side });
  // A pane that asks what to show is added beside a session, which a new tab view has none of.
  return canAddTabView(state) && !(drag.kind === 'rail' && drag.item === 'pane');
}

/**
 * The place a point of the canvas stands for. Each tab view has the places of
 * its own panes, as `dropZoneAt` finds them. A band along the left and the
 * right border of the window is where one more tab view opens, where
 * `offered` says one can. `margin` is the width of that band, and of the one
 * along the border of what a tab view shows, in the canvas's own proportions.
 */
export function canvasZoneAt(
  state: Pick<TabsState, 'root' | 'groups' | 'tabViews' | 'zoomedPaneId'>,
  x: number,
  y: number,
  margin?: { x: number; y: number },
  heading?: string,
  offered?: (side: 'left' | 'right') => boolean,
  tabId?: string,
): DropZone | undefined {
  if (state.groups && margin && offered) {
    const side = x < margin.x ? 'left' : x > 1 - margin.x ? 'right' : undefined;
    if (side && offered(side)) return { kind: 'view', side, rect: newViewRect(state, side, tabId) };
  }
  const parts = partsOf(state);
  const index = Math.max(0, parts.findIndex(({ rect }) => x >= rect.x && x <= rect.x + rect.width));
  const part = parts[index]!;
  // A pane that fills its tab view is all there is to drop on there.
  const shown = (state.zoomedPaneId && findPane(part.node, state.zoomedPaneId)) || part.node;
  const zone = dropZoneAt(
    shown,
    (x - part.rect.x) / part.rect.width,
    (y - part.rect.y) / part.rect.height,
    margin && { x: margin.x / part.rect.width, y: margin.y / part.rect.height },
    heading,
  );
  if (!zone) return undefined;
  const rect = withinArea(zone.rect, part.rect);
  return zone.kind === 'edge' ? { ...zone, rect, view: index } : { ...zone, rect };
}

/** The tab a place holds: the one its pane shows. A side of a tab view or of the window holds none. */
function tabAt(state: TabsState, zone: DropZone): TerminalTab | undefined {
  return zone.kind === 'edge' || zone.kind === 'view' ? undefined : paneTab(state, zone.paneId);
}

/** The part of the canvas a place is in. */
function partAt(state: TabsState, zone: DropZone): ViewPart | undefined {
  if (zone.kind === 'view') return undefined;
  if (zone.kind === 'edge') return partsOf(state)[zone.view ?? 0];
  return partOf(state, zone.paneId);
}

/** The tab in front in the tab view a place is in: what a drop at a side of that view stands beside. */
function frontAt(state: TabsState, zone: DropZone): string | undefined {
  if (zone.kind !== 'edge') return state.activeId ?? undefined;
  return (state.tabViews[zone.view ?? -1]?.front ?? state.activeId) ?? undefined;
}

/** What opens joins the tab view it was dropped on: that view takes the focus first. */
function enterView(zone: DropZone): void {
  const state = useTabsStore.getState();
  if (!state.groups || zone.kind === 'view') return;
  const view = zone.kind === 'edge' ? state.tabViews[zone.view ?? -1] : viewOfPane(state.tabViews, zone.paneId);
  if (view) state.focusTabView(view.id);
}

/** A new tab view that waits for what was dropped at a side of the window to open in it. */
export interface NewViewHolder {
  /** The tab that holds the view open until then. */
  tabId: string;
  viewId: string;
}

/** Open a tab view at a side of the window for what is about to open. */
function holdNewView(side: 'left' | 'right'): NewViewHolder | undefined {
  const store = useTabsStore.getState;
  if (!canAddTabView(store())) return undefined;
  const tabId = store().openEmpty({ edge: side });
  return { tabId, viewId: store().viewId };
}

/** What opened has the new tab view to itself. Something that was open already moves there. */
function settleNewView(holder: NewViewHolder): string | undefined {
  const store = useTabsStore.getState;
  if (!store().tabs.some((tab) => tab.id === holder.tabId)) return store().activeId ?? undefined;
  const id = store().activeId;
  if (!id || id === holder.tabId) return undefined;
  if (tabViewOf(store(), id)?.id !== holder.viewId) store().moveTabToView(id, holder.viewId);
  store().close(holder.tabId);
  return id;
}

/** The tab a pane shows. */
function paneTab(state: TabsState, paneId: string): TerminalTab | undefined {
  const shown = findPane(state.root, paneId)?.activeTabId;
  return state.tabs.find((tab) => tab.id === shown);
}

/** Whether the host of a tab has this tool to show. */
function offersTool(tab: TerminalTab | undefined, tool: Exclude<PaneTool, 'new'>): tab is SessionTab {
  return !!tab?.profile && toolsOf(tab.profile, tab.sftpAvailable === false || !!tab.systemOpenSsh).includes(tool);
}

/** A drop on the strip opens a tab. An explicit tab or group picks the host,
 * even in the background. Only empty strip space uses the pane's current tab. */
export function railTabAction(item: RailDrag, paneId: string, targetId?: string): (() => void) | undefined {
  const state = useTabsStore.getState();
  const tab = targetId ? state.tabs.find((candidate) => candidate.id === targetId) : paneTab(state, paneId);
  const focusStrip = () => {
    // The strip of a tab view is that of the pane it has in front: what opens joins that view.
    state.focusPane(paneId);
    state.stopTiling();
  };
  if (item === 'monitor' || item === 'pane') {
    return () => {
      focusStrip();
      if (item === 'monitor') state.openMonitor();
      else state.openHosts();
    };
  }
  if (!offersTool(tab, item)) return undefined;
  return () => {
    focusStrip();
    openTool(tab.profile, item, tab.title, tab.color, { source: tab.id });
  };
}

function placeRight(zone: Extract<DropZone, { kind: 'center' }>, effect: CanvasAim['effect']): CanvasAim {
  return {
    zone: { kind: 'side', paneId: zone.paneId, direction: 'right', rect: halfRect(zone.rect, 'right') },
    label: 'Place right', effect,
  };
}

/** What dropping on a zone would do. Undefined where it would do nothing. */
export function aimCanvasDrop(drag: CanvasDrag, zone: DropZone | undefined): CanvasAim | undefined {
  if (!zone) return undefined;
  const state = useTabsStore.getState();
  const there = tabAt(state, zone);
  if (zone.kind === 'view') {
    if (!offersTabView(drag, zone.side)) return undefined;
    const fresh = { zone, label: `New tab view on the ${zone.side}` };
    if (drag.kind === 'tab') {
      // Alone in its tab view, a tab takes that view along.
      const alone = tabViewOf(state, drag.tabId)?.groups.length === 1;
      return alone ? { zone, label: `Move tab view to the ${zone.side}`, effect: 'move' } : { ...fresh, effect: 'move' };
    }
    if (drag.kind !== 'rail') return { ...fresh, effect: drag.kind === 'hosts' ? 'copy' : 'move' };
    if (drag.item === 'pane') return undefined;
    // A tool is one of the host in focus.
    const host = state.tabs.find((tab) => tab.id === state.activeId);
    return drag.item === 'monitor' || offersTool(host, drag.item) ? { ...fresh, effect: 'copy' } : undefined;
  }
  const part = partAt(state, zone);
  if (!part) return undefined;
  if (drag.kind === 'tab') {
    const tab = state.tabs.find((item) => item.id === drag.tabId);
    if (!tab) return undefined;
    if (zone.kind === 'center') {
      if (tab.paneId === zone.paneId) return undefined;
      if (!state.groups) return { zone, label: 'Move here', effect: 'move' };
      if (!there) return undefined;
      if (part.node.type === 'pane') return placeRight(zone, 'move');
      // In view beside it, the two trade places. From anywhere else, it takes the place.
      const stage = tabViewOf(state, there.id)?.stage;
      return { zone, label: stage && findPane(stage, tab.id) ? 'Swap panes' : 'Replace pane', effect: 'move' };
    }
    // Removing a visible pane first can give its neighbour more space. Preview
    // the final bounds, including when a split will restore a zoomed layout.
    const leavesPane = state.groups || !state.tabs.some((item) => item.paneId === tab.paneId && item.id !== tab.id);
    const rest = leavesPane && findPane(part.node, tab.paneId) ? removePane(part.node, tab.paneId) : part.node;
    if (!rest) return undefined;
    if (zone.kind === 'edge') {
      if (!state.groups) return undefined;
      const side = { up: 'top', down: 'bottom', left: 'left', right: 'right' }[zone.direction];
      const rect = withinArea(edgeRect(rest, zone.direction), part.rect);
      return { zone: { ...zone, rect }, label: `Move to ${side} edge`, effect: 'move' };
    }
    if (!canPlaceTabBeside(state, tab.id, zone.paneId)) return undefined;
    const target = flattenPaneLayout(rest).panes.find(({ pane }) => pane.id === zone.paneId);
    if (!target) return undefined;
    const label = { up: 'Place above', down: 'Place below', left: 'Place left', right: 'Place right' }[zone.direction];
    return { zone: { ...zone, rect: withinArea(halfRect(target.rect, zone.direction), part.rect) }, label, effect: 'move' };
  }
  if (drag.kind === 'session' || drag.kind === 'external' || drag.kind === 'hosts') {
    if (!state.groups && (zone.kind === 'edge' || (drag.kind === 'session' && zone.kind === 'side'))) return undefined;
    const effect = drag.kind === 'hosts' ? 'copy' : 'move';
    if (state.groups && there && part.node.type === 'pane' && zone.kind === 'center') return placeRight(zone, effect);
    const label = zone.kind === 'center' ? 'Open here' : drag.kind === 'session' ? 'Resume session' : undefined;
    return { zone, label, effect };
  }
  if (!state.groups) return undefined;
  const beside = there ?? state.tabs.find((tab) => tab.id === frontAt(state, zone));
  if (drag.item === 'monitor') {
    return there?.view === 'monitor' ? undefined : { zone, label: zone.kind === 'center' ? 'Open here' : undefined, effect: 'copy' };
  }
  if (drag.item === 'pane') {
    // A pane that asks what to show is added beside a session.
    return zone.kind !== 'center' && beside?.profile && beside.tool !== 'new' ? { zone, effect: 'copy' } : undefined;
  }
  if (!offersTool(beside, drag.item) || (zone.kind === 'center' && beside.tool === drag.item)) return undefined;
  return { zone, label: zone.kind === 'center' ? 'Open here' : undefined, effect: 'copy' };
}

/**
 * Open something and put it where it was dropped. Opening follows the usual
 * rule, taking the pane in focus, so the place asked for is given afterwards,
 * from what was on screen before.
 */
function openAt(zone: DropZone, open: () => void): string | undefined {
  const store = useTabsStore.getState;
  if (zone.kind === 'view') {
    // A tab view opens at that side of the window, and what opens has it to itself.
    const holder = holdNewView(zone.side);
    if (!holder) return undefined;
    open();
    return settleNewView(holder);
  }
  enterView(zone);
  const before = store().stage;
  const beside = zone.kind === 'edge' ? undefined : paneTab(store(), zone.paneId);
  if (!store().groups) {
    // A pane with a strip of its own: the new tab joins the strip, of that pane or of one split off it.
    if (zone.kind === 'edge') return undefined;
    const paneId = zone.kind === 'side' ? store().split(zone.paneId, zone.direction) : zone.paneId;
    if (!paneId) return undefined;
    store().focusPane(paneId);
    open();
    return store().activeId ?? undefined;
  }
  if (zone.kind === 'center' && beside) store().focusPane(zone.paneId);
  open();
  const id = store().activeId;
  if (!id) return undefined;
  if (zone.kind === 'center' && beside && beside.id !== id) store().showInPlace(id, beside.id);
  else if (zone.kind === 'side' && beside && beside.id !== id) store().showBeside(id, zone.direction, beside.id, before);
  else if (zone.kind === 'edge') store().showAtEdge(id, zone.direction, before);
  return id;
}

/** Do what was aimed. `hosts` are the hosts a drag out of the lists can name. */
export function dropOnCanvas(drag: CanvasDrag, zone: DropZone, hosts: readonly ManagedHost[]): void {
  const store = useTabsStore.getState;
  const there = tabAt(store(), zone);
  if (drag.kind === 'tab') {
    if (zone.kind === 'view') store().moveTabToNewView(drag.tabId, { edge: zone.side });
    else if (zone.kind === 'side') store().placeTabBeside(drag.tabId, zone.paneId, zone.direction);
    else if (zone.kind === 'edge') {
      enterView(zone);
      store().showAtEdge(drag.tabId, zone.direction);
    } else if (!store().groups) store().moveTabToPane(drag.tabId, zone.paneId);
    else if (there) store().showInPlace(drag.tabId, there.id);
    return;
  }
  if (drag.kind === 'external') {
    // At a side of a tab view it arrives beside what that view has in front.
    const front = store().tabs.find((tab) => tab.id === frontAt(store(), zone));
    const paneId = zone.kind === 'edge' || zone.kind === 'view' ? front?.paneId ?? store().activePaneId : zone.paneId;
    const { transferId } = drag;
    if (transferId) void import('./tab-transfer.js').then((module) =>
      module.receiveTabTransfer(transferId, paneId, undefined, zone));
    return;
  }
  if (drag.kind === 'session') {
    if (zone.kind === 'view') {
      const holder = holdNewView(zone.side);
      if (holder) void resumeDroppedSession(drag.row, undefined, undefined, false, holder);
      return;
    }
    // It opens in the tab view it was dropped on, with every pane it has.
    enterView(zone);
    if (!store().groups && zone.kind !== 'edge') store().focusPane(zone.paneId);
    const target = zone.kind === 'edge' ? store().activeId ?? undefined : there?.id;
    void resumeDroppedSession(drag.row, target, zone.kind === 'center' ? undefined : zone.direction, zone.kind === 'edge');
    return;
  }
  if (drag.kind === 'hosts') {
    const source = useHostDragStore.getState().source;
    useHostDragStore.getState().setSource(null);
    if (source?.kind !== 'host') return;
    const byKey = new Map(hosts.map((host) => [managedHostKey(host), host]));
    store().stopTiling();
    // The first lands where it was dropped, and each of the others beside the one before it.
    let place = zone;
    const onward: PaneDirection = zone.kind === 'center' || zone.kind === 'view' ? 'right' : zone.direction;
    for (const dragged of source.hosts) {
      const host = byKey.get(dragged.hostKey);
      if (!host) continue;
      const id = openAt(place, () => void connectManagedHost(host, undefined, { inTab: true }));
      const paneId = store().tabs.find((tab) => tab.id === id)?.paneId;
      if (paneId) place = { kind: 'side', paneId, direction: onward, rect: zone.rect };
    }
    return;
  }
  const { item } = drag;
  if (item === 'monitor') {
    openAt(zone, () => void store().openMonitor());
    return;
  }
  const beside = there ?? store().tabs.find((tab) => tab.id === frontAt(store(), zone));
  if (!beside?.profile) return;
  if (item === 'pane') {
    if (zone.kind === 'center' || zone.kind === 'view') return;
    choosePane({ source: beside.id, direction: zone.direction });
    const id = store().activeId;
    if (zone.kind === 'edge' && id) store().showAtEdge(id, zone.direction);
    return;
  }
  const { profile, title, color } = beside;
  // Beside its host's pane a tool starts where that pane is, in the folder its terminal is in.
  const split = zone.kind === 'side' ? { source: beside.id, direction: zone.direction } : undefined;
  openAt(zone, () => openTool(profile, item, title, color, split));
}
