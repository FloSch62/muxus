import type { PaneTool } from '@muxus/shared';
import { managedHostKey, type ManagedHost } from './managed-hosts.js';
import { choosePane, openTool, toolsOf } from './pane-actions.js';
import { openListedRexSession, rexTabs } from './rex-sessions.js';
import { connectManagedHost } from './session-actions.js';
import type { HostSessionRow } from './sidebar-sessions.js';
import { useHostDragStore } from './state/host-drag.js';
import { useSessionDragStore } from './state/session-drag.js';
import { canPlaceTabBeside, isOnScreen, useTabsStore, type SessionTab, type TerminalTab } from './state/tabs.js';
import { showErrorToast } from './state/toast.js';
import {
  edgeRect, findPane, flattenPaneLayout, halfRect, removePane, type DropZone, type PaneDirection,
} from './state/workspace-layout.js';
import { activeTabTransfer, hasTabTransfer, readTabTransfer } from './tab-drag.js';

/*
 * Everything that can be dragged onto the canvas lands by the same rules: a
 * tab from the strip, a pane by its heading, hosts from the sidebar or the
 * hosts tab, and what the rail opens. A side of a pane splits that pane, the
 * middle of a pane is the pane's own place, and a side of the window is
 * beside everything on screen.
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

export async function resumeDroppedSession(row: ListedSession, target?: string, direction?: PaneDirection, edge?: boolean) {
  endSessionDrag();
  try {
    await openListedRexSession(row.host, row.session, row.kind === 'rex-terminal' ? row.terminal : undefined);
    const state = useTabsStore.getState();
    if (!target || !state.groups || !state.activeId) return;
    // Login may have been cancelled or the session may have ended while connecting.
    const opened = rexTabs(state.tabs, row.host, row.session).find((tab) => tab.id === state.activeId);
    if (opened) state.fillPane(opened.id, target, direction, edge);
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
  const there = zone.kind === 'edge' ? undefined : paneTab(state, zone.paneId);
  if (drag.kind === 'tab') {
    const tab = state.tabs.find((item) => item.id === drag.tabId);
    if (!tab) return undefined;
    if (zone.kind === 'center') {
      if (tab.paneId === zone.paneId) return undefined;
      if (!state.groups) return { zone, label: 'Move here', effect: 'move' };
      if (!there) return undefined;
      if (state.root.type === 'pane') return tileRight(zone, 'move');
      return { zone, label: isOnScreen(state, tab.id) ? 'Swap panes' : 'Replace pane', effect: 'move' };
    }
    // Removing a visible pane first can give its neighbour more space. Preview
    // the final bounds, including when a split will restore a zoomed layout.
    const leavesPane = state.groups || !state.tabs.some((item) => item.paneId === tab.paneId && item.id !== tab.id);
    const rest = leavesPane ? removePane(state.root, tab.paneId) : state.root;
    if (!rest) return undefined;
    if (zone.kind === 'edge') {
      if (!state.groups) return undefined;
      const side = { up: 'top', down: 'bottom', left: 'left', right: 'right' }[zone.direction];
      return { zone: { ...zone, rect: edgeRect(rest, zone.direction) }, label: `Move to ${side} edge`, effect: 'move' };
    }
    if (!canPlaceTabBeside(state, tab.id, zone.paneId)) return undefined;
    const target = flattenPaneLayout(rest).panes.find(({ pane }) => pane.id === zone.paneId);
    if (!target) return undefined;
    const label = { up: 'Place above', down: 'Place below', left: 'Place left', right: 'Place right' }[zone.direction];
    return { zone: { ...zone, rect: halfRect(target.rect, zone.direction) }, label, effect: 'move' };
  }
  if (drag.kind === 'session' || drag.kind === 'external' || drag.kind === 'hosts') {
    if (!state.groups && (zone.kind === 'edge' || (drag.kind === 'session' && zone.kind === 'side'))) return undefined;
    const effect = drag.kind === 'hosts' ? 'copy' : 'move';
    if (state.groups && there && state.root.type === 'pane' && zone.kind === 'center') return tileRight(zone, effect);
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
  const there = zone.kind === 'edge' ? undefined : paneTab(store(), zone.paneId);
  if (drag.kind === 'tab') {
    if (zone.kind === 'side') store().placeTabBeside(drag.tabId, zone.paneId, zone.direction);
    else if (zone.kind === 'edge') store().showAtEdge(drag.tabId, zone.direction);
    else if (!store().groups) store().moveTabToPane(drag.tabId, zone.paneId);
    else if (there) store().showInPlace(drag.tabId, there.id);
    return;
  }
  if (drag.kind === 'external') {
    const paneId = zone.kind === 'edge' ? store().activePaneId : zone.paneId;
    const { transferId } = drag;
    if (transferId) void import('./tab-transfer.js').then((module) =>
      module.receiveTabTransfer(transferId, paneId, undefined, zone));
    return;
  }
  if (drag.kind === 'session') {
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
    const onward: PaneDirection = zone.kind === 'center' ? 'right' : zone.direction;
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
  const beside = there ?? store().tabs.find((tab) => tab.id === store().activeId);
  if (!beside?.profile) return;
  if (item === 'pane') {
    if (zone.kind === 'center') return;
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
