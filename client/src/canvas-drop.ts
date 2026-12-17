import type { PaneTool } from '@muxus/shared';
import { managedHostKey, type ManagedHost } from './managed-hosts.js';
import { choosePane, openTool, toolsOf } from './pane-actions.js';
import { openListedRexSession, rexTabs } from './rex-sessions.js';
import { connectManagedHost } from './session-actions.js';
import type { HostSessionRow } from './sidebar-sessions.js';
import { useHostDragStore } from './state/host-drag.js';
import { useSessionDragStore } from './state/session-drag.js';
import { besideKept, type KeptSide } from './state/tab-groups.js';
import {
  canPlaceTabBeside, isKeptTab, isOnScreen, stripFront, useTabsStore, type SessionTab, type TerminalTab,
} from './state/tabs.js';
import { showErrorToast } from './state/toast.js';
import {
  dropZoneAt, edgeRect, findPane, flattenPaneLayout, halfRect, removePane,
  type DropZone, type LayoutRect, type PaneDirection, type PaneNode,
} from './state/workspace-layout.js';
import { activeTabTransfer, hasTabTransfer, readTabTransfer } from './tab-drag.js';

/*
 * Everything that can be dragged onto the canvas lands by the same rules: a
 * tab from the strip, a pane by its heading, hosts from the sidebar or the
 * hosts tab, and what the rail opens. A side of a pane splits that pane, the
 * middle of a pane is the pane's own place, and a side of the window is
 * beside everything on screen. A side of the window that is kept in view takes
 * what is dropped on it as one more tab of its own, and the rules above then
 * hold for the rest of the canvas.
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
  row: ListedSession, target?: string, direction?: PaneDirection, edge?: boolean, keep = false,
) {
  endSessionDrag();
  const beside = stripFront(useTabsStore.getState());
  try {
    await openListedRexSession(row.host, row.session, row.kind === 'rex-terminal' ? row.terminal : undefined);
    const state = useTabsStore.getState();
    if ((!target && !keep) || !state.groups || !state.activeId) return;
    // Login may have been cancelled or the session may have ended while connecting.
    const opened = rexTabs(state.tabs, row.host, row.session).find((tab) => tab.id === state.activeId);
    if (!opened) return;
    if (keep) state.keepTab(opened.id, undefined, { beside });
    else if (target) state.fillPane(opened.id, target, direction, edge);
  } catch (error) {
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

/** A place to drop, and what dropping there is called where the place alone does not say it. */
export interface CanvasAim {
  zone: DropZone;
  /** Name the action as well as highlighting its destination. */
  label?: string;
  effect: 'move' | 'copy';
}

type TabsState = ReturnType<typeof useTabsStore.getState>;

const WHOLE: LayoutRect = { x: 0, y: 0, width: 1, height: 1 };

/** The room a side kept in view takes, or would take, of the canvas. */
export function keptRect(kept: Pick<KeptSide, 'side' | 'share'>): LayoutRect {
  return { x: kept.side === 'left' ? 0 : 1 - kept.share, y: 0, width: kept.share, height: 1 };
}

/** The part of the canvas the panes of the strip share: all of it, or what a kept side leaves. */
function stripArea(state: Pick<TabsState, 'root' | 'kept'>): { root: PaneNode; rect: LayoutRect } {
  const { kept } = state;
  if (!kept) return { root: state.root, rect: WHOLE };
  return {
    root: besideKept(state.root, kept),
    rect: { x: kept.side === 'left' ? kept.share : 0, y: 0, width: 1 - kept.share, height: 1 },
  };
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
 * The place a point of the canvas stands for. A side kept in view is one
 * place as a whole. The rest of the canvas has the places of its panes, as
 * `dropZoneAt` finds them. `margin` is the band along its border, in the
 * canvas's own proportions.
 */
export function canvasZoneAt(
  state: Pick<TabsState, 'root' | 'kept' | 'zoomedPaneId'>,
  x: number,
  y: number,
  margin?: { x: number; y: number },
  heading?: string,
): DropZone | undefined {
  const { kept } = state;
  const area = stripArea(state);
  if (kept && (x < area.rect.x || x > area.rect.x + area.rect.width)) {
    return { kind: 'kept', side: kept.side, rect: keptRect(kept) };
  }
  // A pane that fills its part of the canvas is all there is to drop on.
  const shown = (state.zoomedPaneId && findPane(area.root, state.zoomedPaneId)) || area.root;
  const zone = dropZoneAt(
    shown,
    (x - area.rect.x) / area.rect.width,
    (y - area.rect.y) / area.rect.height,
    margin && { x: margin.x / area.rect.width, y: margin.y / area.rect.height },
    heading,
  );
  return zone && { ...zone, rect: withinArea(zone.rect, area.rect) };
}

/** The tab a place holds: the one its pane shows, or the one the kept side shows. */
function tabAt(state: TabsState, zone: DropZone): TerminalTab | undefined {
  if (zone.kind === 'edge') return undefined;
  if (zone.kind === 'kept') return state.tabs.find((tab) => tab.id === state.kept?.pane.activeTabId);
  return paneTab(state, zone.paneId);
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
    if (!state.groups) state.focusPane(paneId);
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

function tileRight(zone: Extract<DropZone, { kind: 'center' }>, effect: CanvasAim['effect']): CanvasAim {
  return {
    zone: { kind: 'side', paneId: zone.paneId, direction: 'right', rect: halfRect(zone.rect, 'right') },
    label: 'Tile right', effect,
  };
}

/** What dropping on a zone would do. Undefined where it would do nothing. */
export function aimCanvasDrop(drag: CanvasDrag, zone: DropZone | undefined): CanvasAim | undefined {
  if (!zone) return undefined;
  const state = useTabsStore.getState();
  const there = tabAt(state, zone);
  const area = stripArea(state);
  if (zone.kind === 'kept') {
    if (!state.groups) return undefined;
    const { kept } = state;
    const too = kept ? ' too' : '';
    if (drag.kind === 'tab') {
      if (!state.tabs.some((item) => item.id === drag.tabId)) return undefined;
      // Its own tab moves the side across the window. Any other tab joins it.
      if (isKeptTab(state, drag.tabId)) {
        return zone.side === kept?.side ? undefined : { zone, label: `Move this side to the ${zone.side}`, effect: 'move' };
      }
      return zone.side === (kept?.side ?? zone.side) ? { zone, label: `Keep on the ${zone.side}${too}`, effect: 'move' } : undefined;
    }
    // Anything else is opened there, on a side that is kept already.
    if (!kept || zone.side !== kept.side) return undefined;
    if (drag.kind === 'session' || drag.kind === 'external' || drag.kind === 'hosts') {
      return { zone, label: `Open on the ${zone.side}`, effect: drag.kind === 'hosts' ? 'copy' : 'move' };
    }
    if (drag.item === 'pane') return undefined;
    if (drag.item === 'monitor') return there?.view === 'monitor' ? undefined : { zone, label: `Open on the ${zone.side}`, effect: 'copy' };
    return offersTool(there, drag.item) && there.tool !== drag.item
      ? { zone, label: `Open on the ${zone.side}`, effect: 'copy' } : undefined;
  }
  if (drag.kind === 'tab') {
    const tab = state.tabs.find((item) => item.id === drag.tabId);
    if (!tab) return undefined;
    if (zone.kind === 'center') {
      if (tab.paneId === zone.paneId) return undefined;
      if (!state.groups) return { zone, label: 'Move here', effect: 'move' };
      // With nothing beside the kept side, its tab goes back to the strip there.
      if (!there) return isKeptTab(state, tab.id) ? { zone, label: 'Back to the tabs', effect: 'move' } : undefined;
      if (area.root.type === 'pane') return tileRight(zone, 'move');
      return { zone, label: isOnScreen(state, tab.id) ? 'Swap panes' : 'Replace pane', effect: 'move' };
    }
    // Removing a visible pane first can give its neighbour more space. Preview
    // the final bounds, including when a split will restore a zoomed layout.
    const leavesPane = state.groups || !state.tabs.some((item) => item.paneId === tab.paneId && item.id !== tab.id);
    const rest = leavesPane ? removePane(area.root, tab.paneId) : area.root;
    if (!rest) return undefined;
    if (zone.kind === 'edge') {
      if (!state.groups) return undefined;
      const side = { up: 'top', down: 'bottom', left: 'left', right: 'right' }[zone.direction];
      const rect = withinArea(edgeRect(rest, zone.direction), area.rect);
      return { zone: { ...zone, rect }, label: `Move to ${side} edge`, effect: 'move' };
    }
    if (!canPlaceTabBeside(state, tab.id, zone.paneId)) return undefined;
    const target = flattenPaneLayout(rest).panes.find(({ pane }) => pane.id === zone.paneId);
    if (!target) return undefined;
    const label = { up: 'Place above', down: 'Place below', left: 'Place left', right: 'Place right' }[zone.direction];
    const rect = withinArea(halfRect(target.rect, zone.direction), area.rect);
    return { zone: { ...zone, rect }, label, effect: 'move' };
  }
  if (drag.kind === 'session' || drag.kind === 'external' || drag.kind === 'hosts') {
    if (!state.groups && (zone.kind === 'edge' || (drag.kind === 'session' && zone.kind === 'side'))) return undefined;
    const effect = drag.kind === 'hosts' ? 'copy' : 'move';
    if (state.groups && there && area.root.type === 'pane' && zone.kind === 'center') return tileRight(zone, effect);
    const label = zone.kind === 'center' ? 'Open here' : drag.kind === 'session' ? 'Resume session' : undefined;
    return { zone, label, effect };
  }
  if (!state.groups) return undefined;
  const beside = there ?? state.tabs.find((tab) => tab.id === state.activeId);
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
  const before = store().stage;
  if (zone.kind === 'kept') {
    // It opens as any tab does, and then takes its place on the kept side.
    const was = store().activeId;
    const beside = stripFront(store());
    open();
    const id = store().activeId;
    // Nothing may have opened, and the tab in focus is not what was dropped.
    if (!id || id === was) return undefined;
    store().keepTab(id, undefined, { beside });
    return id;
  }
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
    if (zone.kind === 'kept') {
      if (isKeptTab(store(), drag.tabId)) store().setKeptSide(zone.side);
      else store().keepTab(drag.tabId, zone.side);
    } else if (zone.kind === 'side') store().placeTabBeside(drag.tabId, zone.paneId, zone.direction);
    else if (zone.kind === 'edge') store().showAtEdge(drag.tabId, zone.direction);
    else if (!store().groups) store().moveTabToPane(drag.tabId, zone.paneId);
    else if (there) store().showInPlace(drag.tabId, there.id);
    else store().releaseKept([drag.tabId]);
    return;
  }
  if (drag.kind === 'external') {
    const paneId = zone.kind === 'edge' || zone.kind === 'kept' ? store().activePaneId : zone.paneId;
    const { transferId } = drag;
    if (transferId) void import('./tab-transfer.js').then((module) =>
      module.receiveTabTransfer(transferId, paneId, undefined, zone));
    return;
  }
  if (drag.kind === 'session') {
    if (zone.kind === 'kept') {
      void resumeDroppedSession(drag.row, undefined, undefined, false, true);
      return;
    }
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
    const onward: PaneDirection = zone.kind === 'center' || zone.kind === 'kept' ? 'right' : zone.direction;
    for (const dragged of source.hosts) {
      const host = byKey.get(dragged.hostKey);
      if (!host) continue;
      const id = openAt(place, () => void connectManagedHost(host, undefined, { inTab: true }));
      // On the kept side they all become tabs of it.
      if (zone.kind === 'kept') continue;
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
  const beside = there ?? store().tabs.find((tab) => tab.id === store().activeId);
  if (!beside?.profile) return;
  if (item === 'pane') {
    if (zone.kind === 'center' || zone.kind === 'kept') return;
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
