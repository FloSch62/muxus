import {
  arrangePanes, besideKept, composeGroups, edgeSplit, gatherTabs, groupCanvas, groupKey, groupOf, independentStrips,
  editLayouts, keepPanes, keptFrame, keptShare, layoutOf, previewSplit, reorderStrip, slot, tabsInStrip, tabsOfKept, toSlots,
  KEPT_SPLIT, type GroupLayout, type GroupOptions, type KeptSide, type TabGroup,
} from './tab-groups.js';
import { create } from 'zustand';
import { isKeptTarget, isTerminalProfile, type PaneTool, type SessionProfile, type WorkspaceLayoutV1 } from '@muxus/shared';
import type { ReattachMode } from '../connection-recovery.js';
import { closeEditorTab, openEditorTab, type EditorPosition, type EditorTabs } from '../editor-tabs.js';
import { SESSIONS_PANEL_LABEL } from '../panel-names.js';
import type { SftpPlace } from '../sftp-panel-state.js';
import {
  equalizeSplits,
  findPane,
  firstPane,
  flattenPaneLayout,
  neighborPaneId,
  panesInOrder,
  parentSplit,
  placesPaneFirst,
  removePane,
  restoreWorkspace as restoreWorkspaceLayout,
  splitAxis,
  staysBesideZoom,
  updatePane,
  updateSplitRatio,
  type LayoutRect,
  type PaneDirection,
  type PaneLeaf,
  type PaneNode,
  type SplitNode,
  type RestoreWorkspaceOptions,
} from './workspace-layout.js';

export type TabStatus = 'connecting' | 'connected' | 'interrupted' | 'closed';

interface TabBase {
  tool?: PaneTool;
  id: string;
  paneId: string;
  title: string;
  /** The name Muxus gives the tab, while `title` is one the person gave it. */
  autoTitle?: string;
  /** What the far end calls a session that was opened by its address; `tabTitle` shows it. */
  programTitle?: string;
  /** Live SSH connection id from `ready`; absent for local, Telnet, and serial tabs. */
  connId?: string;
  /** Stable server-side identity for renderer reattachment, including during setup. */
  terminalId?: string;
  /** Cross-window transfer awaiting acknowledgement from the source window. */
  transferId?: string;
  /** Server-advertised capability for the current SSH transport. */
  sftpAvailable?: boolean;
  /** The session runs the computer's `ssh` program: no features of the built-in client. */
  systemOpenSsh?: boolean;
  /** Most recent working directory reported by a live local or remote shell. In WSL, as Windows names it. */
  terminalCwd?: string;
  /** The WSL distribution a local shell runs in, and the home folder there. */
  wsl?: { distribution: string; home: string };
  /** Explicit opt-out from following the terminal in the attached SFTP panel. */
  sftpFollowTerminal?: boolean;
  /** Where the file browser was left in this session's files. */
  sftpPlace?: SftpPlace;
  /** Monotonic UI signal consumed by the mounted terminal search bar. */
  searchRequest: number;
  /** User-set color flag marking the tab. */
  color?: string;
  /** Pinned tabs stay grouped at the start of their pane. */
  pinned?: boolean;
  /**
   * On a pane that still asks what it should show (`tool: 'new'`): the group it
   * was added to, the tab it was added beside and on which side.
   */
  newPane?: { group: string; source: string; direction: PaneDirection };
  /** Files open in the Monaco workspace attached to this session. */
  editorPaths: string[];
  activeEditorPath?: string;
  editorPosition?: EditorPosition;
  /** The open file that is only being looked at: the next one opened by a single click takes its tab. */
  previewEditorPath?: string;
  /** The terminal is in front of its open files, which stay loaded behind it. */
  terminalShown?: boolean;
  /** Durable server-side history state for this live tab. */
  loggingEnabled?: boolean;
  sessionLogId?: string;
  loggingWarning?: string;
  loggingPaused: boolean;
  captureInput: boolean;
  /** Plain-text log file the live session is written to. */
  logFilePath?: string;
  /** Monotonic signal used to reconnect one or many mounted terminal views. */
  reconnectRequest: number;
  /** Optional multiplexer to attach after the replacement SSH shell is ready. */
  reconnectMode?: ReattachMode;
  /**
   * Replacement-group token: the next SSH connection must not multiplex onto
   * an established transport, but connects sharing the token (one force
   * reconnect gesture) share one replacement connection. Kept across failed
   * retries; cleared when a connection succeeds.
   */
  freshTransport?: string;
  /** Most recent connection/end reason, shown without requiring terminal scrollback. */
  failureReason?: string;
  disconnectReason?: 'completed' | 'failed' | 'disconnected';
  /** Tab came from a persisted workspace layout, so stored scrollback may exist. */
  restored?: boolean;
  /** The reconnect under way was started by the tab itself after a drop, not by a person. */
  reconnectUnattended?: boolean;
  /** The host's login sequence while it runs: the current step and what it does. */
  loginSequence?: LoginSequenceProgress;
  /** The last stopped paste of the session this tab noted; it moves with the tab to another window. */
  pasteStopNoted?: number;
}

export interface LoginSequenceProgress {
  step: number;
  steps: number;
  detail: string;
}

export interface SessionTab extends TabBase {
  profile: SessionProfile;
  status: TabStatus;
  /** Whether this tab should establish its session when the terminal view mounts. */
  connectOnMount: boolean;
  view?: undefined;
}

export interface EmptyTab extends TabBase {
  profile: null;
  status: 'idle';
  connectOnMount: false;
  view?: undefined;
}

/** Tabs that show a view of Muxus itself instead of a session. */
export type TabView = 'monitor' | 'hosts';

/** A tab without a session of its own, such as the host monitor. */
export interface ViewTab extends TabBase {
  profile: null;
  status: 'idle';
  connectOnMount: false;
  view: TabView;
}

export type TerminalTab = SessionTab | EmptyTab | ViewTab;
export type TransferableTab =
  | Omit<SessionTab, 'paneId'>
  | Omit<EmptyTab, 'paneId'>
  | Omit<ViewTab, 'paneId'>;

/** A tab still waiting for the user to choose a session. */
export function isEmptyTab(tab: TerminalTab): tab is EmptyTab {
  return tab.profile === null && tab.view === undefined;
}

export const HOST_MONITOR_TAB_TITLE = 'Host monitor';
export const HOSTS_TAB_TITLE = SESSIONS_PANEL_LABEL;

const VIEW_TAB_TITLES: Record<TabView, string> = {
  monitor: HOST_MONITOR_TAB_TITLE,
  hosts: HOSTS_TAB_TITLE,
};

type TabUpdate = Partial<{
  title: string;
  autoTitle: string | undefined;
  programTitle: string | undefined;
  status: TabStatus;
  connId: string | undefined;
  terminalId: string | undefined;
  transferId: string | undefined;
  sftpAvailable: boolean | undefined;
  systemOpenSsh: boolean | undefined;
  terminalCwd: string | undefined;
  wsl: { distribution: string; home: string } | undefined;
  sftpFollowTerminal: boolean | undefined;
  sftpPlace: SftpPlace | undefined;
  color: string | undefined;
  loggingEnabled: boolean | undefined;
  sessionLogId: string | undefined;
  loggingWarning: string | undefined;
  loggingPaused: boolean;
  captureInput: boolean;
  logFilePath: string | undefined;
  failureReason: string | undefined;
  disconnectReason: 'completed' | 'failed' | 'disconnected' | undefined;
  freshTransport: string | undefined;
  loginSequence: LoginSequenceProgress | undefined;
  pasteStopNoted: number | undefined;
}>;

export interface ReconnectOptions {
  reattach?: ReattachMode;
  /** The tab redials by itself after a drop; nobody asked for it just now. */
  unattended?: boolean;
}

export interface SessionSetEntry {
  profile: SessionProfile;
  title: string;
  color?: string;
}

export type SessionSetLayout = 'tabs' | 'columns' | 'rows' | 'grid';

/** The open tabs all in one pane, or one pane each, stacked or side by side. */
export type TabArrangement = Exclude<SessionSetLayout, 'grid'>;

/** Keyboard resize step, as a fraction of the split's own extent. */
export const PANE_RESIZE_STEP = 0.04;

interface TabsState {
  /**
   * Null keeps the independent per-pane tab strips. Otherwise every tab has a
   * pane of its own, listed here in the order of the one shared strip.
   */
  groups: TabGroup[] | null;
  /** Group headers change visual and keyboard order, leaving the underlying flat order intact. */
  groupHeaders: boolean;
  toggleGroupHeaders: () => void;
  /** All multi-pane layouts, including the ones behind the selected tab. */
  layouts: SplitNode[];
  /** The panes on screen, as a tree of the slots of their tabs. */
  stage: PaneNode | null;
  /**
   * A side of the window kept in view beside the one strip, with tabs of its
   * own. The strip, its splits and the stage are then about the other side only.
   */
  kept: KeptSide | null;
  /**
   * Keep a tab in view on a side of the window, out of the strip. A side that
   * is kept already takes the tab as one more of its own, at `at` in its row.
   * A tab that opened only to be kept names in `beside` what the strip showed
   * before, which it shows again.
   */
  keepTab: (
    id: string,
    side?: KeptSide['side'],
    at?: { target?: string; edge?: 'before' | 'after'; beside?: string | null },
  ) => boolean;
  /** Send tabs of the kept side back to the strip: these, or all of them. `at` is their place in the strip. */
  releaseKept: (ids?: readonly string[], at?: { target: string; edge: 'before' | 'after' }) => boolean;
  /** Move the kept side across the window. */
  setKeptSide: (side: KeptSide['side']) => void;
  /** Bring a tab into view on a side of the tab `source`, the one in focus by default. */
  showBeside: (id: string, direction: PaneDirection, source?: string, stage?: PaneNode | null) => void;
  /**
   * Show a tab along a whole side of the window, beside everything else on
   * screen. `stage` is what was on screen before the tab opened, for one that
   * has just taken a pane's place.
   */
  showAtEdge: (id: string, direction: PaneDirection, stage?: PaneNode | null) => void;
  /**
   * Show a tab where another one is on screen. Out of sight, it takes that
   * place and the other goes out of sight. On screen itself, the two trade places.
   */
  showInPlace: (id: string, placeOf: string) => void;
  /** Leave the panes of these tabs on screen, arranged as they are. Everything else stays open as tabs. */
  showAlone: (ids: readonly string[]) => void;
  /** Take the panes of these tabs off the screen and keep the tabs. False when nothing would remain in view. */
  hidePanes: (ids: readonly string[]) => boolean;
  /** Untile a tab, leaving the rest of the selected layout in view. */
  separateTab: (id: string) => void;
  setGrouped: (on: boolean) => void;
  /** Lay the panes on screen out again. */
  layoutPanes: (mode: GroupLayout) => void;
  /** Place a newly resumed session, keeping its split intact. */
  fillPane: (id: string, placeOf: string, direction?: PaneDirection, edge?: boolean) => void;
  /** Open a multi-terminal window in its own split. */
  showTogether: (root: PaneNode) => void;
  swapPanes: (first: string, second: string) => boolean;
  openPane: (entry: SessionSetEntry, tool?: PaneTool, split?: { source: string; direction: PaneDirection }, replaceId?: string) => string;
  /** Add a pane beside `source` that asks what it should show. One shared strip only. */
  openNewPane: (entry: SessionSetEntry, source: string, direction: PaneDirection) => string | undefined;
  adoptTab: (tabs: TerminalTab[], id: string) => void;
  tabs: TerminalTab[];
  /** Terminal tabs with output that arrived while they were not visible. */
  unreadOutputIds: Set<string>;
  root: PaneNode;
  activePaneId: string;
  activeId: string | null;
  /** Pane temporarily filling the canvas; siblings stay mounted underneath. */
  zoomedPaneId: string | null;
  /** Tabs kept tiled as they open and close; null while new tabs join the focused pane. */
  tiling: Exclude<TabArrangement, 'tabs'> | null;
  open: (profile: SessionProfile, title: string) => string;
  openEmpty: () => string;
  /** Show the host monitor: the window's one monitor tab, opened if there is none. */
  openMonitor: () => string;
  /** Open the hosts as a tab, or bring the one this window has to the front. */
  openHosts: () => string;
  replaceEmpty: (id: string, profile: SessionProfile, title: string) => boolean;
  close: (id: string) => void;
  /**
   * Show a tab. In view, its pane takes the focus. Out of sight, it takes the
   * place of the pane in focus. The arrangement stays as it is either way.
   */
  activate: (id: string) => void;
  focusPane: (paneId: string) => void;
  cycle: (backwards: boolean) => void;
  /** Activate the nth tab across the whole window in pane/strip order. */
  activateTabIndex: (index: number) => boolean;
  /** Reorder the active tab inside its own pane. */
  moveTabWithinPane: (offset: -1 | 1) => boolean;
  /** Place one tab before or after another tab in the same pane and pin group. */
  reorderTab: (id: string, targetId: string, edge: 'before' | 'after') => boolean;
  /** Move a tab to an exact position in another split pane. */
  moveTabToPane: (
    id: string,
    paneId: string,
    targetId?: string,
    edge?: 'before' | 'after',
  ) => boolean;
  /** Pin or unpin a tab and move it to the corresponding strip boundary. */
  setPinned: (id: string, pinned: boolean) => boolean;
  split: (paneId: string, direction: PaneDirection) => string | undefined;
  closePane: (paneId: string) => void;
  /** Focus the pane that borders the active one in a direction. */
  focusPaneDirection: (direction: PaneDirection) => boolean;
  /** Focus the next/previous pane in reading order. */
  cyclePane: (backwards: boolean) => boolean;
  /** Move the active tab to the bordering pane, splitting off a new one when there is none. */
  moveTabToDirection: (direction: PaneDirection) => boolean;
  /** Split a specific tab into a newly created neighbouring pane. */
  moveTabToNewPane: (id: string, direction: PaneDirection) => boolean;
  /**
   * Show a tab on a side of a pane that is on screen. With one strip its own
   * pane comes there. With independent strips it moves into a new pane split
   * off there.
   */
  placeTabBeside: (id: string, paneId: string, direction: PaneDirection) => boolean;
  /** Fill the canvas with one pane (tmux-style zoom), or restore the layout. */
  toggleZoom: (paneId?: string) => boolean;
  resizeSplit: (splitId: string, ratio: number) => void;
  /** Grow or shrink the focused pane inside its nearest split. */
  resizeActivePane: (delta: number) => boolean;
  /** Give every pane an equal share of the canvas. */
  equalizePanes: () => boolean;
  /** Tile the open tabs in tab order and keep them tiled, or gather them in one pane. */
  arrangeTabs: (layout: TabArrangement) => boolean;
  /** Keep the layout as it is: new tabs join the focused pane again. */
  stopTiling: () => void;
  requestSearch: () => void;
  /** Open a file beside the session; as a `preview`, in the tab of the file last opened that way. */
  openEditor: (tabId: string, path: string, preview?: boolean, position?: EditorPosition) => void;
  /** Keep the file that is only being looked at, as an edit or a double-click does. */
  keepEditor: (tabId: string, path: string) => void;
  activateEditor: (tabId: string, path: string) => void;
  closeEditor: (tabId: string, path: string) => void;
  /** Bring a session's terminal in front of its open files without closing them. */
  showTerminal: (tabId: string) => void;
  restore: (layout: WorkspaceLayoutV1, options?: RestoreWorkspaceOptions) => void;
  /** Replace the pane canvas with a freshly connected, arranged session set. */
  launchSet: (entries: readonly SessionSetEntry[], layout: SessionSetLayout) => string[];
  /** Start fresh connections for selected ended/restored sessions. */
  reconnect: (tabIds: readonly string[], options?: ReconnectOptions) => void;
  /** Reconnect every ended/restored session in the current workspace. */
  reconnectAll: (options?: ReconnectOptions) => void;
  /** Replace every remote session in the current workspace, including live ones. */
  forceReconnectAll: () => void;
  /** Replace one remote session's connection, even while it is live. */
  forceReconnect: (id: string) => void;
  /** Record terminal output, notifying only while the tab is hidden. */
  notifyOutput: (id: string) => void;
  update: (id: string, patch: TabUpdate) => void;
  /**
   * Remember which terminal of a Rex server or of tmux a tab attached to, so
   * that reconnecting or restoring the tab returns to that terminal.
   */
  setRexTerminal: (id: string, terminal: { session: string; block: string; name?: string }) => void;
}

let nextId = 1;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${nextId++}`;

/** Session tabs that dial a transport — everything but local shells. */
export function isRemoteSessionTab(tab: TerminalTab): tab is SessionTab {
  return !!tab.profile && tab.profile.kind !== 'local';
}

/**
 * Connected terminal sessions, the tabs mirrored input can reach. Remote
 * desktops and management sessions are connected too, but have no terminal
 * to type into.
 */
export function isMultiExecTarget(tab: TerminalTab): boolean {
  return !tab.tool && !!tab.profile && tab.status === 'connected' && isTerminalProfile(tab.profile);
}

/** Whether the tab's session lost its connection, which its terminal reports as "connection lost". */
export function tabLostConnection(tabs: readonly TerminalTab[], tabId: string): boolean {
  const reason = tabs.find((tab) => tab.id === tabId)?.disconnectReason;
  return reason !== undefined && reason !== 'completed';
}

/**
 * Shared patch for dialing a replacement session into an existing tab. An
 * unfulfilled fresh-transport request survives retries — the ready handler
 * clears it on success — so a failed forced dial never falls back silently
 * onto the very transport it was meant to replace.
 */
function reconnectPatch(
  tab: SessionTab,
  options?: { reattach?: ReattachMode; freshTransport?: string; unattended?: boolean },
) {
  return {
    status: 'connecting' as const,
    reconnectUnattended: options?.unattended === true,
    connectOnMount: true,
    connId: undefined,
    terminalId: undefined,
    transferId: undefined,
    reconnectRequest: tab.reconnectRequest + 1,
    reconnectMode: tab.profile.kind === 'ssh' ? options?.reattach : undefined,
    freshTransport: options?.freshTransport ?? tab.freshTransport,
    failureReason: undefined,
    disconnectReason: undefined,
  };
}
const initialPane = (): PaneLeaf => ({ id: newId('pane'), type: 'pane', activeTabId: null });

/** The files open beside a session, as the editor strip's rules know them. */
function editorTabs(tab: TabBase): EditorTabs {
  return { paths: tab.editorPaths, active: tab.activeEditorPath, preview: tab.previewEditorPath };
}
const initial = initialPane();

/**
 * Drop an emptied pane and hand focus to the sibling that takes over its
 * space, so closing the last tab of a split behaves like closing the pane.
 * Returns undefined when the pane is the whole canvas — that one stays.
 */
function collapsePane(
  root: PaneNode,
  paneId: string,
): { root: PaneNode; focus: PaneLeaf } | undefined {
  if (root.type === 'pane') return undefined;
  const parent = parentSplit(root, paneId);
  const sibling = parent ? parent.split.children[parent.branch === 0 ? 1 : 0] : undefined;
  const next = removePane(root, paneId);
  if (!next) return undefined;
  return { root: next, focus: firstPane(sibling ?? next) };
}

/** Split a pane in place, returning the tree plus the pane that was added. */
function insertSplit(
  root: PaneNode,
  paneId: string,
  direction: PaneDirection,
): { root: PaneNode; pane: PaneLeaf } {
  const pane: PaneLeaf = { id: newId('pane'), type: 'pane', activeTabId: null };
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
function terminalIsVisible(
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
function clearVisibleOutput(
  unreadOutputIds: Set<string>,
  tabs: readonly TerminalTab[],
  root: PaneNode,
  zoomedPaneId: string | null,
): Set<string> {
  if (unreadOutputIds.size === 0) return unreadOutputIds;
  const next = new Set(unreadOutputIds);
  for (const tab of tabs) {
    if (terminalIsVisible(tab, root, zoomedPaneId)) next.delete(tab.id);
  }
  return next.size === unreadOutputIds.size ? unreadOutputIds : next;
}

/** Remove one tab from the unread set without allocating when it is already read. */
function clearOutput(unreadOutputIds: Set<string>, id: string): Set<string> {
  if (!unreadOutputIds.has(id)) return unreadOutputIds;
  const next = new Set(unreadOutputIds);
  next.delete(id);
  return next;
}

/** Replace one pane's ordered tabs without disturbing the other panes' slots. */
function replacePaneTabs(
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
  kept?: KeptSide | null,
): TerminalTab[] {
  if (groups) {
    const strip = tabsInStrip(groups, tabs, groupHeaders);
    if (strip.length === tabs.length) return strip;
    // The tabs out of the strip are those of the side kept in view: it reads
    // first on the left and last on the right.
    const listed = new Set(strip);
    const own = kept ? tabsOfKept(kept, tabs) : tabs.filter((tab) => !listed.has(tab));
    return kept?.side === 'left' ? [...own, ...strip] : [...strip, ...own];
  }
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

/** Whether a tab's pane is on screen, with one shared strip. */
export function isOnScreen(state: { groups: readonly TabGroup[] | null; stage: PaneNode | null }, id: string): boolean {
  return !!state.groups && !!state.stage && !!findPane(state.stage, id);
}

/** Whether a tab is on the side kept in view. */
export function isKeptTab(state: Pick<TabsState, 'kept' | 'tabs'>, id: string): boolean {
  const paneId = state.kept?.pane.id;
  return !!paneId && state.tabs.some((tab) => tab.id === id && tab.paneId === paneId);
}

/** The tab of the strip in focus, or the one that was before the kept side took the focus. */
export function stripFront(
  state: Pick<TabsState, 'kept' | 'stage' | 'activeId' | 'activePaneId'>,
): string | null {
  const { kept, stage } = state;
  if (!kept || state.activePaneId !== kept.pane.id) return state.activeId;
  if (!stage) return null;
  return kept.beside && findPane(stage, kept.beside) ? kept.beside : firstPane(stage).id;
}

/** What the strip shows once a tab leaves it: a neighbour in its split, else its neighbour in the strip. */
function stripHeir(
  state: Pick<TabsState, 'groups' | 'tabs' | 'groupHeaders' | 'stage'>,
  id: string,
  gone: ReadonlySet<string> = new Set([id]),
): string | null {
  const { stage } = state;
  if (stage?.type === 'split' && findPane(stage, id)) {
    const heir = collapsePane(stage, id)?.focus.id;
    if (heir && !gone.has(heir)) return heir;
  }
  const strip = tabsInStrip(state.groups ?? [], state.tabs, state.groupHeaders);
  const index = strip.findIndex((tab) => tab.id === id);
  if (index < 0) return null;
  const next = strip.slice(index + 1).find((tab) => !gone.has(tab.id))
    ?? strip.slice(0, index).reverse().find((tab) => !gone.has(tab.id));
  return next?.id ?? null;
}

/**
 * The canvas of the one strip beside a side kept in view. The strip and its
 * splits are worked out from the other tabs alone, and the kept side is put
 * beside what they show. `front` is the strip's own tab while the kept side
 * has the focus.
 */
function stripCanvas(
  kept: KeptSide | null,
  tabs: TerminalTab[],
  activeId: string | null,
  front: string | null,
  options: GroupOptions,
) {
  const open = new Set(tabs.map((tab) => tab.id));
  const ids = kept ? kept.ids.filter((id) => open.has(id)) : [];
  if (!kept || !ids.length) {
    return { ...groupCanvas(tabs, activeId && open.has(activeId) ? activeId : front, options), kept: null };
  }
  const members = new Set(ids);
  // A tab of the strip never shares the pane of the kept side.
  const strip = tabs
    .filter((tab) => !members.has(tab.id))
    .map((tab) => (tab.paneId === kept.pane.id ? { ...tab, paneId: newId('pane') } : tab));
  // With nothing left in the strip, the kept side is all there is to focus.
  const focused = !strip.length || (activeId !== null && members.has(activeId));
  const canvas = groupCanvas(strip, focused ? front : activeId, options);
  const shown = activeId !== null && members.has(activeId)
    ? activeId
    : kept.pane.activeTabId && members.has(kept.pane.activeTabId) ? kept.pane.activeTabId : ids[0]!;
  const pane = shown === kept.pane.activeTabId ? kept.pane : { ...kept.pane, activeTabId: shown };
  const next: KeptSide = { ...kept, pane, ids, beside: focused ? canvas.activeId : null };
  let slotIndex = 0;
  return {
    ...canvas,
    kept: next,
    root: keptFrame(next, canvas.root),
    // Every tab keeps its place in the list, so no view moves within the page.
    tabs: tabs.map((tab) => {
      if (!members.has(tab.id)) return canvas.tabs[slotIndex++]!;
      return tab.paneId === pane.id ? tab : { ...tab, paneId: pane.id };
    }),
    ...(focused ? { activeId: shown, activePaneId: pane.id } : {}),
  };
}

/**
 * The canvas after the tab list changed. Tabs that closed leave the kept side,
 * which goes on with a neighbour, and `joining` are tabs that take a place on it.
 */
function canvasOf(
  state: TabsState,
  tabs: TerminalTab[],
  activeId: string | null,
  options: GroupOptions,
  joining: readonly string[] = [],
) {
  const { kept } = state;
  if (!kept) return { ...groupCanvas(tabs, activeId, options), kept: null };
  const open = new Set(tabs.map((tab) => tab.id));
  const ids = [...kept.ids.filter((id) => open.has(id)), ...joining];
  const gone = new Set(state.tabs.filter((tab) => !open.has(tab.id)).map((tab) => tab.id));
  let front = stripFront(state);
  if (front && gone.has(front)) front = stripHeir(state, front, gone);
  let pane = kept.pane;
  const shown = pane.activeTabId;
  if (shown && !ids.includes(shown)) {
    const at = kept.ids.indexOf(shown);
    const heir = kept.ids.slice(at + 1).find((id) => ids.includes(id))
      ?? kept.ids.slice(0, at).reverse().find((id) => ids.includes(id));
    if (heir) pane = { ...pane, activeTabId: heir };
  }
  // The focus returns to the strip's own tab once the kept side closes under it.
  const left = !ids.length && state.activePaneId === kept.pane.id && front;
  return stripCanvas({ ...kept, pane, ids }, tabs, left ? front : activeId, front, options);
}

/** A split the kept side was part of becomes an ordinary one once that side is given up. */
function withoutFrame(root: PaneNode): PaneNode {
  return root.type === 'split' && root.id === KEPT_SPLIT ? { ...root, id: newId('split') } : root;
}

/**
 * The canvas always holds the kept side beside what the strip shows. Whatever
 * a change worked out for the strip alone is framed here, in one place.
 */
function framed(state: TabsState, patch: Partial<TabsState>): Partial<TabsState> {
  const groups = patch.groups === undefined ? state.groups : patch.groups;
  if (!groups) return patch;
  const kept = patch.kept === undefined ? state.kept : patch.kept;
  const root = patch.root ?? state.root;
  const inFrame = root.type === 'split' && root.id === KEPT_SPLIT;
  if (!kept) return inFrame ? { ...patch, root: besideKept(root, state.kept) } : patch;
  const first = kept.side === 'left';
  if (inFrame && root.children[first ? 0 : 1] === kept.pane && root.ratio === (first ? kept.share : 1 - kept.share)) {
    return patch;
  }
  return { ...patch, root: keptFrame(kept, besideKept(root, kept)) };
}

/** Whether a tab's pane can leave the screen: it is in view, and something else stays. */
export function canHidePane(
  state: { groups: readonly TabGroup[] | null; stage: PaneNode | null },
  id: string,
): boolean {
  return state.stage?.type === 'split' && isOnScreen(state, id);
}

/** Whether placing a tab beside a pane would change what is on screen. */
export function canPlaceTabBeside(
  state: { tabs: readonly TerminalTab[]; groups: readonly TabGroup[] | null; kept?: KeptSide | null },
  id: string,
  paneId: string,
): boolean {
  const tab = state.tabs.find((candidate) => candidate.id === id);
  if (!tab) return false;
  if (state.groups) {
    // A tab of the kept side comes off it to stand beside a pane of the strip.
    const own = tab.paneId === state.kept?.pane.id || !!groupOf(state.groups, tab.paneId);
    return tab.paneId !== paneId && own && !!groupOf(state.groups, paneId);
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

export const useTabsStore = create<TabsState>()((commit, get) => {
  // Existing open/close/attach operations update the tab list. Reconcile group
  // membership in the same commit, so subscribers never see dangling pane ids.
  const set = (change: Partial<TabsState> | ((state: TabsState) => Partial<TabsState>)) =>
    commit((state) => {
      const patch = typeof change === 'function' ? change(state) : change;
      if (patch === state) return patch;
      if (!state.groups || patch.groups !== undefined) return framed(state, patch);
      if (patch.tabs && (patch.tabs.length !== state.tabs.length ||
          patch.tabs.some((tab, i) => tab.id !== state.tabs[i]?.id ||
            (tab.profile !== state.tabs[i]?.profile && groupKey(tab) !== groupKey(state.tabs[i]!))))) {
        const activeId = patch.activeId === undefined ? state.activeId : patch.activeId;
        const canvas = canvasOf(state, patch.tabs, activeId, {
          previous: state.groups, layouts: state.layouts, zoomed: !!state.zoomedPaneId,
        });
        return { ...patch, ...canvas, unreadOutputIds: clearVisibleOutput(patch.unreadOutputIds ?? state.unreadOutputIds, canvas.tabs, canvas.root, canvas.zoomedPaneId) };
      }
      return framed(state, patch);
    });
  /** Put a stage on screen with one of its tabs in focus. `zoom` keeps one pane filling the canvas. */
  const showStage = (
    groups: TabGroup[], stage: PaneNode, id: string, zoom = false, previous: PaneNode | null = get().stage,
    hold = false,
  ) => {
    const state = get();
    const tab = state.tabs.find((item) => item.id === id);
    if (!tab || !findPane(stage, id)) return;
    // The kept side keeps the focus while the other side is only rearranged.
    const aside = hold && state.kept?.pane.id === state.activePaneId;
    const kept = state.kept && aside ? { ...state.kept, beside: id } : state.kept;
    const shown = composeGroups(groups, stage);
    const root = kept ? keptFrame(kept, shown) : shown;
    const zoomedPaneId = zoom && stage.type === 'split' ? tab.paneId : null;
    const selecting = state.layouts.some((layout) => layout === stage)
      || (stage.type === 'pane' && !previous && !layoutOf(state.layouts, id));
    const layouts = selecting ? state.layouts : editLayouts(state.layouts, stage, previous);
    if (!selecting && !state.groupHeaders) {
      for (const layout of layouts) {
        if (state.layouts.includes(layout)) continue;
        const before = layoutOf(state.layouts, firstPane(layout).id);
        const members = panesInOrder(layout);
        const old = before && panesInOrder(before);
        if (old?.length === members.length && old.every((leaf, i) => leaf.id === members[i]!.id)) continue;
        groups = gatherTabs(groups, layout, layout === stage && previous && !findPane(previous, id) ? id : undefined);
      }
    }
    set({ groups, layouts, stage, root, zoomedPaneId,
      ...(aside ? { kept } : { activeId: id, activePaneId: tab.paneId }),
      unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, root, zoomedPaneId) });
  };
  const changeStage = (change: (node: PaneNode) => PaneNode) => {
    const state = get();
    const front = stripFront(state);
    if (state.groups && state.stage && front) showStage(state.groups, change(state.stage), front, false, undefined, true);
  };
  /** Bring a tab of the kept side to its front, with the focus. */
  const showKept = (id: string) => {
    const state = get();
    const { kept } = state;
    if (!kept) return;
    const pane = kept.pane.activeTabId === id ? kept.pane : { ...kept.pane, activeTabId: id };
    const within = state.activePaneId === kept.pane.id;
    if (within && pane === kept.pane && state.activeId === id) return;
    const next = { ...kept, pane, beside: within ? kept.beside : state.activeId };
    const root = keptFrame(next, besideKept(state.root, kept));
    set({ kept: next, root, activeId: id, activePaneId: pane.id,
      unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, root, state.zoomedPaneId) });
  };
  /** A tab shown among the panes of the strip leaves the kept side first. */
  const offKept = (id: string) => !isKeptTab(get(), id) || get().releaseKept([id]);
  /** Move a tab of the kept side within its own row of tabs. */
  const moveInKept = (tab: TerminalTab, targetId: string | undefined, edge: 'before' | 'after') => {
    const { kept, tabs } = get();
    if (!kept) return false;
    const target = tabs.find((candidate) => candidate.id === targetId);
    if (target && !!target.pinned !== !!tab.pinned) return false;
    const ids = kept.ids.filter((id) => id !== tab.id);
    const at = target ? ids.indexOf(target.id) + Number(edge === 'after') : ids.length;
    ids.splice(at, 0, tab.id);
    if (ids.every((id, index) => id === kept.ids[index])) return false;
    set({ kept: { ...kept, ids } });
    return true;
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

  /**
   * Open a view of Muxus itself, or bring the one this window already has to
   * the front: a window shows each view once.
   */
  const openViewTab = (view: TabView): string => {
    const existing = get().tabs.find((tab) => tab.view === view);
    if (existing) {
      get().activate(existing.id);
      return existing.id;
    }
    const id = newId('tab');
    set((state) => {
      const pane = newTabPane(state);
      const viewTab: ViewTab = {
        id,
        paneId: pane.id,
        title: VIEW_TAB_TITLES[view],
        profile: null,
        status: 'idle',
        connectOnMount: false,
        view,
        searchRequest: 0,
        editorPaths: [],
        loggingPaused: false,
        captureInput: false,
        reconnectRequest: 0,
      };
      // An untouched "New tab" in front is what the view was opened into.
      const active = state.tabs.find((tab) => tab.id === pane.activeTabId);
      const tabs =
        active && isEmptyTab(active)
          ? state.tabs.map((tab) => (tab.id === active.id ? { ...viewTab, pinned: tab.pinned } : tab))
          : [...state.tabs, viewTab];
      return {
        tabs,
        root: updatePane(state.root, pane.id, (leaf) => ({ ...leaf, activeTabId: id })),
        activePaneId: pane.id,
        activeId: id,
      };
    });
    retile();
    return id;
  };

  return {
  groups: null,
  groupHeaders: false,
  toggleGroupHeaders: () => set((state) => ({ groupHeaders: !state.groupHeaders })),
  stage: null,
  layouts: [],
  kept: null,
  keepTab: (id, side, at) => {
    const state = get();
    const tab = state.tabs.find((candidate) => candidate.id === id);
    if (!state.groups || !tab) return false;
    const current = state.kept;
    if (current && tab.paneId === current.pane.id) {
      if (side && side !== current.side) state.setKeptSide(side);
      if (at?.target) moveInKept(tab, at.target, at.edge ?? 'after');
      get().activate(id);
      return true;
    }
    const pane: PaneLeaf = current
      ? { ...current.pane, activeTabId: id }
      : { id: newId('pane'), type: 'pane', activeTabId: id };
    const ids = [...(current?.ids ?? [])];
    const target = at?.target ? ids.indexOf(at.target) : -1;
    ids.splice(target < 0 ? ids.length : target + Number(at?.edge !== 'before'), 0, id);
    const kept: KeptSide = {
      pane, ids, side: side ?? current?.side ?? 'left', share: current?.share ?? 0.5, beside: null,
    };
    // What the strip showed stays. Where it showed this tab, a neighbour takes
    // over, or the tab named as shown before this one opened over it.
    const front = stripFront(state);
    const before = at?.beside && at.beside !== id
      && state.tabs.some((candidate) => candidate.id === at.beside && candidate.paneId !== pane.id)
      ? at.beside : null;
    const tabs = state.tabs.map((candidate) => (candidate.id === id ? { ...candidate, paneId: pane.id } : candidate));
    const canvas = stripCanvas(kept, tabs, id, before ?? (front === id ? stripHeir(state, id) : front), {
      previous: state.groups, layouts: state.layouts,
    });
    set({
      ...canvas,
      unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, canvas.tabs, canvas.root, canvas.zoomedPaneId),
    });
    return true;
  },
  releaseKept: (ids, at) => {
    const state = get();
    const { kept } = state;
    if (!state.groups || !kept) return false;
    const leaving = kept.ids.filter((id) => !ids || ids.includes(id));
    if (!leaving.length) return false;
    const staying = kept.ids.filter((id) => !leaving.includes(id));
    // The kept side goes on with a neighbour of the tab it showed.
    let pane = kept.pane;
    if (pane.activeTabId && !staying.includes(pane.activeTabId)) {
      const index = kept.ids.indexOf(pane.activeTabId);
      const heir = kept.ids.slice(index + 1).find((id) => staying.includes(id))
        ?? kept.ids.slice(0, index).reverse().find((id) => staying.includes(id));
      pane = { ...pane, activeTabId: heir ?? null };
    }
    const tabs = state.tabs.map((tab) => (leaving.includes(tab.id) ? { ...tab, paneId: newId('pane') } : tab));
    // They return behind what the strip shows. A strip with nothing in it shows the first of them.
    const front = stripFront(state) ?? leaving[0]!;
    // The focus stays on the kept side while that side has a tab to show.
    const within = state.activePaneId === kept.pane.id && staying.length > 0;
    const canvas = stripCanvas(
      { ...kept, pane, ids: staying }, tabs, within ? pane.activeTabId : front, front,
      { previous: state.groups, layouts: state.layouts, zoomed: !!state.zoomedPaneId },
    );
    let { groups } = canvas;
    const target = at && canvas.tabs.find((tab) => tab.id === at.target);
    if (target && groups.some((group) => group.key === target.id)) {
      // Dropped at a place in the strip: they stand there in the order they had.
      for (const id of at.edge === 'after' ? [...leaving].reverse() : leaving) {
        const tab = canvas.tabs.find((candidate) => candidate.id === id)!;
        groups = reorderStrip(groups, canvas.tabs, state.groupHeaders, tab, target, at.edge);
      }
    }
    set({
      ...canvas,
      groups,
      unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, canvas.tabs, canvas.root, canvas.zoomedPaneId),
    });
    return true;
  },
  setKeptSide: (side) => {
    const { kept } = get();
    if (kept && kept.side !== side) set({ kept: { ...kept, side } });
  },
  showBeside: (id, direction, source, previousStage) => {
    if (!offKept(id)) return;
    const { groups, layouts } = get();
    if (!groups) return;
    const origin = groups.find((group) => group.key === (source ?? stripFront(get())));
    const target = groups.find((group) => group.key === id);
    if (!target || !origin || target === origin) return;
    const base = previousStage ?? layoutOf(layouts, origin.key) ?? slot(origin);
    const others = removePane(base, id) ?? slot(origin);
    showStage(groups, previewSplit(others, origin.key, direction, slot(target)), id, false, base);
  },
  showAtEdge: (id, direction, previousStage) => {
    if (!offKept(id)) return;
    const { groups, stage } = get();
    const base = previousStage ?? stage;
    const target = groups?.find((group) => group.key === id);
    if (!groups || !base || !target) return;
    const others = keepPanes(base, new Set(groups.map((group) => group.key).filter((key) => key !== id)));
    showStage(groups, others ? edgeSplit(others, direction, slot(target)) : slot(target), id, false, base);
  },
  showInPlace: (id, placeOf) => {
    if (!offKept(id)) return;
    const state = get();
    const { groups, layouts } = state;
    const target = groups?.find((group) => group.key === id);
    const stage = layoutOf(layouts, placeOf);
    if (!stage) {
      if (groups?.some((group) => group.key === placeOf)) state.activate(id);
      return;
    }
    const place = findPane(stage, placeOf);
    if (!groups || !target || !place || id === placeOf) return;
    const own = findPane(stage, id);
    if (own) {
      const trade = (node: PaneNode): PaneNode => node.type === 'pane'
        ? node === own ? place : node === place ? own : node
        : { ...node, children: [trade(node.children[0]), trade(node.children[1])] };
      showStage(groups, trade(stage), id, false, stage);
      return;
    }
    // A pane that fills the window keeps doing so when what it shows is replaced.
    const zoomed = state.zoomedPaneId === state.tabs.find((tab) => tab.id === placeOf)?.paneId;
    showStage(groups, updatePane(stage, placeOf, () => slot(target)), id, zoomed, stage);
  },
  showAlone: (ids) => {
    const { groups, stage } = get();
    const activeId = stripFront(get());
    if (!groups || !stage) return;
    const open = ids.filter((id) => groups.some((group) => group.key === id));
    if (!open.length) return;
    // Those in view keep their arrangement. Out of sight, the first of them takes the view.
    const next = keepPanes(stage, new Set(open)) ?? slot(groups.find((group) => group.key === open[0])!);
    showStage(groups, next, activeId && findPane(next, activeId) ? activeId : firstPane(next).id, false, null);
  },
  separateTab: (id) => {
    const state = get();
    if (state.hidePanes([id])) return;
    const group = state.groups?.find((item) => item.key === id);
    if (group && layoutOf(state.layouts, id)) set({ layouts: editLayouts(state.layouts, slot(group)) });
  },
  hidePanes: (ids) => {
    const { groups, stage } = get();
    const activeId = stripFront(get());
    if (!groups || !stage || !activeId) return false;
    const leaving = new Set(ids.filter((id) => findPane(stage, id)));
    const staying = panesInOrder(stage).map((pane) => pane.id).filter((id) => !leaving.has(id));
    const rest = keepPanes(stage, new Set(staying));
    if (!leaving.size || !rest) return false;
    // The focus stays where it is, or goes to the pane that takes the room.
    const heir = leaving.has(activeId) ? collapsePane(stage, activeId)?.focus.id : activeId;
    showStage(groups, rest, heir && findPane(rest, heir) ? heir : firstPane(rest).id);
    return true;
  },
  setGrouped: (on) => {
    const state = get();
    if (on === !!state.groups) return;
    if (on) {
      set({ ...groupCanvas(state.tabs, state.activeId, { initialRoot: state.root }), kept: null });
    } else {
      // The side kept in view becomes a pane with a strip of its own.
      set({ ...independentStrips({ ...state, root: withoutFrame(state.root) }), kept: null });
    }
  },
  layoutPanes: (mode) => {
    const { groups, stage } = get();
    const front = stripFront(get());
    if (groups && stage && front) showStage(groups, arrangePanes(stage, front, mode), front, false, undefined, true);
  },
  showTogether: (root) => {
    const { groups, activeId } = get();
    if (!groups || !activeId) return;
    const ids = panesInOrder(root).map((leaf) => leaf.activeTabId);
    if (ids.some((id) => !id || !groups.some((group) => group.key === id))) return;
    showStage(groups, toSlots(root), ids.includes(activeId) ? activeId : ids[0]!, false, null);
  },
  fillPane: (id, placeOf, direction, edge) => {
    const { groups, layouts } = get();
    const target = groups?.find((group) => group.key === placeOf);
    const opened = groups?.find((group) => group.key === id);
    if (!groups || !target || !opened || target === opened) return;
    const destination = layoutOf(layouts, placeOf) ?? slot(target);
    const source = layoutOf(layouts, id) ?? slot(opened);
    if (source === destination) return get().showInPlace(id, placeOf);
    const next = !direction ? updatePane(destination, placeOf, () => source)
      : edge ? edgeSplit(destination, direction, source) : previewSplit(destination, placeOf, direction, source);
    showStage(groups, next, id, false, destination);
  },
  swapPanes: (first, second) => {
    const { groups, stage } = get();
    const activeId = stripFront(get());
    if (!groups || !stage || !activeId || first === second) return false;
    const one = groupOf(groups, first);
    const other = groupOf(groups, second);
    const a = one && findPane(stage, one.key);
    const b = other && findPane(stage, other.key);
    if (!a || !b) return false;
    const swap = (node: PaneNode): PaneNode => node.type === 'pane'
      ? node === a ? b : node === b ? a : node
      : { ...node, children: [swap(node.children[0]), swap(node.children[1])] };
    showStage(groups, swap(stage), activeId);
    return true;
  },
  adoptTab: (tabs, id) => {
    set({ tabs, activeId: id, tiling: null });
    get().activate(id);
  },
  openPane: (entry, tool, split, replaceId) => {
    const state = get();
    const id = newId('tab');
    const tab: SessionTab = {
      ...entry, id, paneId: state.activePaneId, tool, status: 'connecting', connectOnMount: true,
      searchRequest: 0, editorPaths: [], loggingPaused: false, captureInput: false, reconnectRequest: 0,
    };
    const replaced = state.tabs.find(
      (candidate) => candidate.id === replaceId && (isEmptyTab(candidate) || candidate.tool === 'new'),
    );
    const tabs = state.tabs.filter((candidate) => candidate !== replaced);
    tabs.push(tab);
    if (state.groups && state.kept && replaced && isKeptTab(state, replaced.id)) {
      // What a tab of the kept side asked for takes its place there.
      const { kept } = state;
      tab.paneId = kept.pane.id;
      set(stripCanvas(
        { ...kept, ids: kept.ids.map((item) => (item === replaced.id ? id : item)) }, tabs, id, stripFront(state),
        { previous: state.groups, layouts: state.layouts },
      ));
    } else if (state.groups) {
      // The chooser may have been resized or dragged away from its original
      // neighbour. Fill its current slot, even when changing hosts or sessions.
      const inPlace = replaced && (!isEmptyTab(replaced) || !split);
      const previous = inPlace
        ? state.groups.map((group) =>
            group.focused === replaced.id ? { ...group, root: { ...group.root, activeTabId: id }, focused: id } : group,
          )
        : state.groups;
      set(canvasOf(state, tabs, id, {
        previous, layouts: state.layouts, split: inPlace ? undefined : split,
        // A pane added to a side is asked to be seen. Anything else leaves a pane that fills the window as it is.
        zoomed: (inPlace || !split) && !!state.zoomedPaneId,
      }));
    } else {
      const paneId = split ? state.split(state.activePaneId, split.direction) : state.activePaneId;
      tab.paneId = paneId ?? state.activePaneId;
      set({ tabs });
      get().activate(id);
    }
    return id;
  },
  openNewPane: (entry, source, direction) => {
    const state = get();
    const from = state.tabs.find((tab) => tab.id === source);
    if (!state.groups || !from) return undefined;
    const id = newId('tab');
    // It connects to nothing: it only keeps a place beside the tab it was added to.
    const tab: SessionTab = {
      ...entry, id, paneId: state.activePaneId, tool: 'new', status: 'connected', connectOnMount: false,
      newPane: { group: groupKey(from), source, direction },
      searchRequest: 0, editorPaths: [], loggingPaused: false, captureInput: false, reconnectRequest: 0,
    };
    set(canvasOf(state, [...state.tabs, tab], id, {
      previous: state.groups, layouts: state.layouts, split: { source, direction },
    }));
    return id;
  },
  tabs: [],
  unreadOutputIds: new Set(),
  root: initial,
  activePaneId: initial.id,
  activeId: null,
  zoomedPaneId: null,
  tiling: null,
  open: (profile, title) => {
    const id = newId('tab');
    set((state) => {
      const pane = newTabPane(state);
      return {
        tabs: [
          ...state.tabs,
          {
            id,
            paneId: pane.id,
            title,
            profile,
            status: 'connecting',
            connectOnMount: true,
            searchRequest: 0,
            editorPaths: [],
            loggingPaused: false,
            captureInput: false,
            reconnectRequest: 0,
          },
        ],
        root: updatePane(state.root, pane.id, (leaf) => ({ ...leaf, activeTabId: id })),
        activePaneId: pane.id,
        activeId: id,
      };
    });
    retile();
    return id;
  },
  openEmpty: () => {
    const id = newId('tab');
    set((state) => {
      const pane = newTabPane(state);
      return {
        tabs: [
          ...state.tabs,
          {
            id,
            paneId: pane.id,
            title: 'New tab',
            profile: null,
            status: 'idle',
            connectOnMount: false,
            searchRequest: 0,
            editorPaths: [],
            loggingPaused: false,
            captureInput: false,
            reconnectRequest: 0,
          },
        ],
        root: updatePane(state.root, pane.id, (leaf) => ({ ...leaf, activeTabId: id })),
        activePaneId: pane.id,
        activeId: id,
      };
    });
    retile();
    return id;
  },
  openMonitor: () => openViewTab('monitor'),
  openHosts: () => openViewTab('hosts'),
  replaceEmpty: (id, profile, title) => {
    let replaced = false;
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== id || !isEmptyTab(tab)) return tab;
        replaced = true;
        return {
          ...tab,
          title,
          autoTitle: undefined,
          programTitle: undefined,
          profile,
          status: 'connecting' as const,
          connectOnMount: true as const,
          connId: undefined,
          sftpAvailable: undefined,
          systemOpenSsh: undefined,
          terminalCwd: undefined,
          searchRequest: 0,
          editorPaths: [],
          activeEditorPath: undefined,
          editorPosition: undefined,
          previewEditorPath: undefined,
          terminalShown: undefined,
          loggingEnabled: undefined,
          sessionLogId: undefined,
          loggingWarning: undefined,
          loggingPaused: false,
          captureInput: false,
          logFilePath: undefined,
          reconnectRequest: 0,
        };
      }),
    }));
    return replaced;
  },
  close: (id) => {
    set((state) => {
      const closing = state.tabs.find((tab) => tab.id === id);
      if (!closing) return state;
      if (state.groups && state.activeId === id && state.stage?.type === 'pane' && !isKeptTab(state, id)) {
        // The only pane on screen: the next tab of the strip takes its place, as in a browser.
        const strip = tabsInStrip(state.groups, state.tabs, state.groupHeaders);
        const index = strip.findIndex((tab) => tab.id === id);
        const next = strip[index + 1] ?? strip[index - 1];
        if (next) return {
          tabs: state.tabs.filter((tab) => tab.id !== id),
          activeId: next.id,
          unreadOutputIds: clearOutput(state.unreadOutputIds, id),
        };
      }
      const paneTabs = isKeptTab(state, id)
        ? tabsOfKept(state.kept, state.tabs)
        : state.tabs.filter((tab) => tab.paneId === closing.paneId);
      const index = paneTabs.findIndex((tab) => tab.id === id);
      const replacement = paneTabs.filter((tab) => tab.id !== id)[Math.min(index, paneTabs.length - 2)]?.id ?? null;
      const tabs = state.tabs.filter((tab) => tab.id !== id);
      // The last tab of a split pane takes the pane with it, the way closing
      // the last program in a tmux pane does.
      const collapsed = replacement === null ? collapsePane(state.root, closing.paneId) : undefined;
      if (collapsed) {
        const focused = state.activePaneId === closing.paneId;
        const zoomedPaneId = state.zoomedPaneId === closing.paneId ? null : state.zoomedPaneId;
        return {
          tabs,
          root: collapsed.root,
          unreadOutputIds: clearVisibleOutput(
            clearOutput(state.unreadOutputIds, id),
            tabs,
            collapsed.root,
            zoomedPaneId,
          ),
          zoomedPaneId,
          activePaneId: focused ? collapsed.focus.id : state.activePaneId,
          activeId: focused ? collapsed.focus.activeTabId : state.activeId,
        };
      }
      const pane = findPane(state.root, closing.paneId);
      const paneActiveId = pane?.activeTabId === id ? replacement : (pane?.activeTabId ?? null);
      const root = updatePane(state.root, closing.paneId, (leaf) => ({ ...leaf, activeTabId: paneActiveId }));
      return {
        tabs,
        root,
        unreadOutputIds: clearVisibleOutput(
          clearOutput(state.unreadOutputIds, id),
          tabs,
          root,
          state.zoomedPaneId,
        ),
        activeId: state.activeId === id ? paneActiveId : state.activeId,
      };
    });
    retile();
  },
  activate: (id) => {
    const state = get();
    if (state.groups) {
      if (isKeptTab(state, id)) return showKept(id);
      const group = state.groups.find((item) => item.key === id);
      if (!group) return;
      const stage = layoutOf(state.layouts, id) ?? slot(group);
      showStage(state.groups, stage, id, stage === state.stage && !!state.zoomedPaneId, null);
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
      // The pane of the kept side holds several tabs: the one it shows takes the focus.
      const shown = paneId === state.kept?.pane.id ? state.kept.pane.activeTabId : undefined;
      const tab = state.tabs.find((item) => (shown ? item.id === shown : item.paneId === paneId));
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
      // Each side goes through its own tabs.
      const ordered = state.kept?.pane.id === state.activePaneId
        ? tabsOfKept(state.kept, state.tabs)
        : tabsInStrip(state.groups, state.tabs, state.groupHeaders);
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
    const target = tabsInOrder(state.root, state.tabs, state.groups, state.groupHeaders, state.kept)[index];
    if (!target || target.id === state.activeId) return !!target;
    state.activate(target.id);
    return true;
  },
  moveTabWithinPane: (offset) => {
    const state = get();
    if (state.groups) {
      const active = state.tabs.find((tab) => tab.id === state.activeId);
      if (!active) return false;
      const ordered = isKeptTab(state, active.id)
        ? tabsOfKept(state.kept, state.tabs)
        : tabsInStrip(state.groups, state.tabs, state.groupHeaders);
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
      // Onto a tab of the other side, a tab changes sides and stands at that place.
      const from = isKeptTab(state, id);
      const onto = isKeptTab(state, targetId);
      if (from && onto) return moveInKept(tab, targetId, edge);
      if (from) return state.releaseKept([id], { target: targetId, edge });
      if (onto) return state.keepTab(id, undefined, { target: targetId, edge });
      const groups = reorderStrip(state.groups, state.tabs, state.groupHeaders, tab, target, edge);
      if (groups === state.groups) return false;
      set({ groups });
      return true;
    }
    if (tab.paneId !== target.paneId || !!tab.pinned !== !!target.pinned) return false;
    return state.moveTabToPane(id, target.paneId, targetId, edge);
  },
  moveTabToPane: (id, paneId, targetId, edge = 'after') => {
    const state = get();
    const tab = state.tabs.find((candidate) => candidate.id === id);
    if (!tab || !findPane(state.root, paneId) || targetId === id) return false;
    if (state.groups) {
      const keptPaneId = state.kept?.pane.id;
      if (paneId === keptPaneId) {
        return tab.paneId === paneId ? moveInKept(tab, targetId, edge) : state.keepTab(id, undefined, { target: targetId, edge });
      }
      if (tab.paneId !== keptPaneId) return state.swapPanes(tab.paneId, paneId);
      // Off the kept side, a tab takes the place of the pane it is moved to.
      const there = findPane(state.root, paneId)?.activeTabId;
      if (there) state.showInPlace(id, there);
      return !!there;
    }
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
      const collapsed = collapsePane(state.root, paneId);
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
    const { groups, stage } = state;
    if (!groups) {
      const created = state.split(paneId, direction);
      return created ? get().moveTabToPane(id, created) : false;
    }
    const beside = state.tabs.find((candidate) => candidate.paneId === paneId);
    if (!beside || !stage || !findPane(stage, beside.id)) return false;
    state.showBeside(id, direction, beside.id);
    return get().activeId === id;
  },
  toggleZoom: (paneId) => {
    const state = get();
    const target = paneId ?? state.activePaneId;
    // The kept side has its share of the window and stays in it, beside a pane that fills the rest.
    if (target === state.kept?.pane.id) {
      if (!state.zoomedPaneId) return false;
      set({
        zoomedPaneId: null,
        unreadOutputIds: clearVisibleOutput(state.unreadOutputIds, state.tabs, state.root, null),
      });
      return true;
    }
    if (besideKept(state.root, state.kept).type === 'pane' && !state.zoomedPaneId) return false;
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
    const { kept } = get();
    if (kept && splitId === KEPT_SPLIT) {
      const share = keptShare(kept.side === 'left' ? ratio : 1 - ratio);
      if (share !== kept.share) set({ kept: { ...kept, share } });
      return;
    }
    if (get().groups) return changeStage((node) => updateSplitRatio(node, splitId, ratio));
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
    if (state.groups) changeStage(equalizeSplits);
    else set({ root: equalizeSplits(state.root), tiling: null });
    return true;
  },
  arrangeTabs: (layout) => {
    const state = get();
    if (state.groups) {
      const front = stripFront(state);
      if (layout !== 'tabs') state.layoutPanes(layout);
      else if (state.stage?.type !== 'split' || !front) return false;
      else showStage(state.groups, slot(state.groups.find((group) => group.key === front)!), front);
      return true;
    }
    const tiling = layout === 'tabs' ? null : layout;
    const arranged = arrangeCanvas(state, layout);
    if (!arranged && state.tiling === tiling) return false;
    set({ ...arranged, tiling });
    return true;
  },
  stopTiling: () => set({ tiling: null }),
  requestSearch: () =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === state.activeId ? { ...tab, searchRequest: tab.searchRequest + 1 } : tab,
      ),
    })),
  openEditor: (tabId, path, preview = false, position) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId || !tab.profile) return tab;
        const opened = openEditorTab(editorTabs(tab), path, preview);
        return {
          ...tab,
          editorPaths: opened.paths,
          activeEditorPath: opened.active,
          editorPosition: position,
          previewEditorPath: opened.preview,
          terminalShown: false,
        };
      }),
    })),
  keepEditor: (tabId, path) =>
    set((state) =>
      state.tabs.some((tab) => tab.id === tabId && tab.previewEditorPath === path)
        ? {
            tabs: state.tabs.map((tab) =>
              tab.id === tabId ? { ...tab, previewEditorPath: undefined } : tab,
            ),
          }
        : state,
    ),
  activateEditor: (tabId, path) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === tabId && tab.editorPaths.includes(path)
          ? { ...tab, activeEditorPath: path, editorPosition: undefined, terminalShown: false }
          : tab,
      ),
    })),
  closeEditor: (tabId, path) =>
    set((state) => {
      const tabs = state.tabs.map((tab) => {
        if (tab.id !== tabId || !tab.editorPaths.includes(path)) return tab;
        const closed = closeEditorTab(editorTabs(tab), path);
        return {
          ...tab,
          editorPaths: closed.paths,
          activeEditorPath: closed.active,
          editorPosition: closed.active === tab.activeEditorPath ? tab.editorPosition : undefined,
          previewEditorPath: closed.preview,
          terminalShown: closed.paths.length > 0 && tab.terminalShown,
        };
      });
      return {
        tabs,
        unreadOutputIds: clearVisibleOutput(
          state.unreadOutputIds,
          tabs,
          state.root,
          state.zoomedPaneId,
        ),
      };
    }),
  showTerminal: (tabId) =>
    set((state) => {
      if (!state.tabs.some((tab) => tab.id === tabId && tab.activeEditorPath && !tab.terminalShown)) {
        return state;
      }
      const tabs = state.tabs.map((tab) =>
        tab.id === tabId ? { ...tab, terminalShown: true, editorPosition: undefined } : tab,
      );
      return {
        tabs,
        unreadOutputIds: clearVisibleOutput(
          state.unreadOutputIds,
          tabs,
          state.root,
          state.zoomedPaneId,
        ),
      };
    }),
  restore: (layout, options) =>
    set((state) => {
      if (!layout.root) {
        const pane = initialPane();
        return {
          ...(state.groups && { groups: [], stage: null, layouts: [] }),
          kept: null,
          tabs: [],
          unreadOutputIds: new Set(),
          root: pane,
          activePaneId: pane.id,
          activeId: null,
          zoomedPaneId: null,
          tiling: null,
        };
      }
      const restored = restoreWorkspaceLayout(layout, options);
      if (!restored) return state;
      const patch = {
        ...restored,
        zoomedPaneId: null,
        unreadOutputIds: new Set<string>(),
        tabs: restored.tabs.map((tab): TerminalTab => {
          if ('view' in tab) {
            return {
              ...tab,
              profile: null,
              status: 'idle',
              connectOnMount: false,
              searchRequest: 0,
              editorPaths: [],
              loggingPaused: false,
              captureInput: false,
              reconnectRequest: 0,
            };
          }
          return {
          ...tab,
          restored: true,
          status: tab.connectOnMount ? 'connecting' as const : 'closed' as const,
          sftpAvailable: undefined,
          systemOpenSsh: undefined,
          terminalCwd: undefined,
          searchRequest: 0,
          editorPaths: [],
          activeEditorPath: undefined,
          editorPosition: undefined,
          previewEditorPath: undefined,
          terminalShown: undefined,
          loggingEnabled: undefined,
          sessionLogId: undefined,
          loggingWarning: undefined,
          loggingPaused: false,
          captureInput: false,
          logFilePath: undefined,
          reconnectRequest: 0,
          };
        }),
      };
      if (!state.groups && !layout.groupFocus) return { ...patch, kept: null };
      const focus = layout.groupFocus;
      const saved = layout.keptSide;
      const pane = saved && findPane(patch.root, saved.paneId);
      const mine = new Set(pane ? patch.tabs.filter((tab) => tab.paneId === pane.id).map((tab) => tab.id) : []);
      const kept: KeptSide | null = saved && pane && mine.size ? {
        pane,
        // The order it was saved in, then any tab that order does not name.
        ids: [...saved.tabIds.filter((id) => mine.has(id)), ...[...mine].filter((id) => !saved.tabIds.includes(id))],
        side: saved.side,
        share: keptShare(saved.share),
        beside: null,
      } : null;
      // The list comes back in the order it was saved in, for both sides at once.
      const byId = new Map(patch.tabs.map((tab) => [tab.id, tab]));
      const listed = (focus ?? []).flatMap(({ tabId }) => byId.get(tabId) ?? []);
      const tabs = kept && listed.length === patch.tabs.length && new Set(listed).size === listed.length
        ? listed : patch.tabs;
      const front = focus?.find((item) => item.visible && !mine.has(item.tabId))?.tabId ?? null;
      const canvas = stripCanvas(kept, tabs, patch.activeId, front, { initialRoot: patch.root, focus });
      return {
        ...patch,
        ...(state.groups ? canvas : { ...independentStrips({ ...canvas, root: withoutFrame(canvas.root) }), kept: null }),
      };
    }),
  launchSet: (entries, layout) => {
    if (entries.length === 0) return [];
    const ids = entries.map(() => newId('tab'));
    const paneIds =
      layout === 'tabs'
        ? [newId('pane')]
        : entries.map(() => newId('pane'));
    const tabs: SessionTab[] = entries.map((entry, index) => ({
      id: ids[index]!,
      paneId: layout === 'tabs' ? paneIds[0]! : paneIds[index]!,
      title: entry.title,
      profile: entry.profile,
      status: 'connecting',
      connectOnMount: true,
      searchRequest: 0,
      color: entry.color,
      editorPaths: [],
      loggingPaused: false,
      captureInput: false,
      reconnectRequest: 0,
    }));
    const leaves = paneIds.map(
      (id, index): PaneLeaf => ({
        id,
        type: 'pane',
        activeTabId: layout === 'tabs' ? ids.at(-1)! : ids[index]!,
      }),
    );
    const root =
      layout === 'tabs'
        ? leaves[0]!
        : buildSessionSetTree(
            leaves,
            layout === 'rows' ? 'vertical' : 'horizontal',
            layout === 'grid',
          );
    const activePane = firstPane(root);
    set({
      tabs,
      root,
      unreadOutputIds: new Set(),
      activePaneId: activePane.id,
      activeId: activePane.activeTabId,
      zoomedPaneId: null,
      tiling: null,
      kept: null,
      ...(get().groups ? groupCanvas(tabs, activePane.activeTabId, { initialRoot: root }) : {}),
    });
    return ids;
  },
  reconnect: (tabIds, options) => {
    const requested = new Set(tabIds);
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.profile && tab.status === 'closed' && requested.has(tab.id)
          ? { ...tab, ...reconnectPatch(tab, options) }
          : tab,
      ),
    }));
  },
  reconnectAll: (options) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.profile && tab.status === 'closed'
          ? { ...tab, ...reconnectPatch(tab, options) }
          : tab,
      ),
    })),
  forceReconnectAll: () => {
    // One token for the whole gesture: every SSH tab skips established
    // transports, while the window still shares one replacement per host.
    const freshTransport = newId('fresh');
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        isRemoteSessionTab(tab)
          ? {
              ...tab,
              ...reconnectPatch(tab, {
                freshTransport:
                  tab.profile.kind === 'ssh' ? freshTransport : undefined,
              }),
            }
          : tab,
      ),
    }));
  },
  forceReconnect: (id) => {
    // A token of its own: this tab dials a replacement transport while its
    // siblings keep the connection they are on.
    const freshTransport = newId('fresh');
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === id && isRemoteSessionTab(tab)
          ? {
              ...tab,
              ...reconnectPatch(tab, {
                freshTransport:
                  tab.profile.kind === 'ssh' ? freshTransport : undefined,
              }),
            }
          : tab,
      ),
    }));
  },
  notifyOutput: (id) =>
    set((state) => {
      const tab = state.tabs.find((candidate) => candidate.id === id);
      if (!tab?.profile) return state;
      const visible = terminalIsVisible(tab, state.root, state.zoomedPaneId);
      const unread = state.unreadOutputIds.has(id);
      if (unread === !visible) return state;
      const unreadOutputIds = new Set(state.unreadOutputIds);
      if (visible) unreadOutputIds.delete(id);
      else unreadOutputIds.add(id);
      return { unreadOutputIds };
    }),
  setRexTerminal: (id, terminal) =>
    set((state) => {
      const tab = state.tabs.find((candidate) => candidate.id === id);
      const profile = tab?.profile;
      if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return state;
      const target = profile.environment;
      if (!isKeptTarget(target)) return state;
      const name = terminal.name ?? target.name;
      if (target.session === terminal.session && target.block === terminal.block && target.name === name) return state;
      // A tab that asked for a session of its own has it now, and comes back to it.
      const { startNew: _started, ...known } = target;
      const next: SessionProfile = {
        ...profile,
        environment: { ...known, session: terminal.session, block: terminal.block, ...(name ? { name } : {}) },
      };
      return {
        tabs: state.tabs.map(
          (candidate): TerminalTab =>
            candidate.id === id && candidate.profile ? { ...candidate, profile: next } : candidate,
        ),
      };
    }),
  update: (id, patch) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== id) return tab;
        if (tab.profile) return { ...tab, ...patch };
        const {
          status: _status,
          connId: _connId,
          sftpAvailable: _sftpAvailable,
          systemOpenSsh: _systemOpenSsh,
          terminalCwd: _terminalCwd,
          wsl: _wsl,
          sftpFollowTerminal: _sftpFollowTerminal,
          sftpPlace: _sftpPlace,
          ...emptyPatch
        } = patch;
        return { ...tab, ...emptyPatch };
      }),
    })),
  };
});

function buildSessionSetTree(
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
function newTabPane(state: TabsState): PaneLeaf {
  if (state.tiling) return panesInOrder(state.root).at(-1)!;
  // The kept side takes a tab only when one is put there. What opens joins the strip.
  const { kept } = state;
  if (kept) {
    const rest = besideKept(state.root, kept);
    const front = stripFront(state);
    const paneId = state.tabs.find((tab) => tab.id === front)?.paneId;
    return (paneId ? findPane(rest, paneId) : undefined) ?? firstPane(rest);
  }
  return findPane(state.root, state.activePaneId) ?? firstPane(state.root);
}

type Canvas = Pick<
  TabsState,
  'tabs' | 'root' | 'unreadOutputIds' | 'activePaneId' | 'activeId' | 'zoomedPaneId'
>;

/** The canvas with its tabs laid out again in tab order, or undefined when nothing changes. */
function arrangeCanvas(state: Canvas, layout: TabArrangement): Canvas | undefined {
  const ordered = tabsInOrder(state.root, state.tabs);
  if (ordered.length < 2) return undefined;
  let root: PaneNode;
  let tabs: TerminalTab[];
  if (layout === 'tabs') {
    if (state.root.type === 'pane') return undefined;
    const pane = findPane(state.root, state.activePaneId) ?? firstPane(state.root);
    // Appended in tab order; pinned tabs still lead the strip.
    tabs = ordered.reduce<TerminalTab[]>((strip, tab) => insertIntoPane(strip, tab, pane.id), []);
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

export type { PaneDirection, PaneLeaf, PaneNode };
