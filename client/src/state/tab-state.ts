import type { GroupLayout, TabGroup } from './tab-groups.js';
import type { NewViewPlace, TabView, TabViewPlace } from './tab-views.js';
import type { PaneTool, SessionProfile, WorkspaceLayoutV1 } from '@muxus/shared';
import type { ReattachMode } from '../connection-recovery.js';
import type { EditorPosition } from '../editor-tabs.js';
import type { SftpPlace } from '../sftp-panel-state.js';
import type { PaneDirection, PaneNode, SplitNode, RestoreWorkspaceOptions } from './workspace-layout.js';

export type TabStatus = 'connecting' | 'connected' | 'interrupted' | 'closed';

export interface TabBase {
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
  /**
   * The folder the tab's shell starts in, as that shell names it: where the
   * terminal was that this one was split from. A shell that cannot be told
   * where to start, or a folder that is gone, leaves it where it starts anyway.
   */
  startFolder?: string;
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
export type ViewKind = 'monitor' | 'hosts';

/** A tab without a session of its own, such as the host monitor. */
export interface ViewTab extends TabBase {
  profile: null;
  status: 'idle';
  connectOnMount: false;
  view: ViewKind;
}

export type TerminalTab = SessionTab | EmptyTab | ViewTab;
export type TransferableTab =
  | Omit<SessionTab, 'paneId'>
  | Omit<EmptyTab, 'paneId'>
  | Omit<ViewTab, 'paneId'>;

/** Fields a session may report without changing tab identity, layout or editor state. */
type TabUpdate = Partial<Pick<SessionTab,
  | 'title' | 'autoTitle' | 'programTitle' | 'status'
  | 'connId' | 'terminalId' | 'transferId' | 'sftpAvailable'
  | 'systemOpenSsh' | 'terminalCwd' | 'wsl' | 'sftpFollowTerminal'
  | 'sftpPlace' | 'color' | 'loggingEnabled' | 'sessionLogId'
  | 'loggingWarning' | 'loggingPaused' | 'captureInput' | 'logFilePath'
  | 'failureReason' | 'disconnectReason' | 'freshTransport' | 'loginSequence'
  | 'pasteStopNoted'
>>;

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

/** A session to open in a pane, and the folder its shell starts in when it was split from another. */
export type PaneEntry = SessionSetEntry & Pick<TabBase, 'startFolder'>;

export type SessionSetLayout = 'tabs' | 'columns' | 'rows' | 'grid';

/** The open tabs all in one pane, or one pane each, stacked or side by side. */
export type TabArrangement = Exclude<SessionSetLayout, 'grid'>;

export interface TabsState {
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
   * The tab views of the window, left to right: one for its tabs, or several
   * side by side once the row of tabs was split. The one shared strip is made
   * of them. `groups`, `layouts` and `stage` above are those of the tab view
   * in focus, as are the tab and the pane in focus, and the canvas shows what
   * every tab view has on screen: all of that follows from the tab views, and
   * only they are changed. None in a window without tabs, and none with
   * independent strips.
   */
  tabViews: TabView[];
  /** The tab view in focus. */
  viewId: string;
  /** Put the focus in a tab view, on the tab that had it there. */
  focusTabView: (viewId: string) => void;
  /**
   * Give a tab a tab view of its own: at an edge of the window, or on a side
   * of the tab view `beside`, its own by default. A tab alone in its tab view
   * takes the view there instead.
   */
  moveTabToNewView: (id: string, where: TabViewPlace) => boolean;
  /** Move a tab to the row of another tab view, to a place in it, and show it there. */
  moveTabToView: (id: string, viewId: string, at?: { target?: string; edge?: 'before' | 'after' }) => boolean;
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
  openPane: (entry: PaneEntry, tool?: PaneTool, split?: { source: string; direction: PaneDirection }, replaceId?: string) => string;
  /** Add a pane beside `source` that asks what it should show. One shared strip only. */
  openNewPane: (entry: SessionSetEntry, source: string, direction: PaneDirection) => string | undefined;
  /**
   * Take in a tab that came from another window, and show it. With the one
   * shared strip it joins the tab view in focus, unless another is named or a
   * new one is asked for at a place.
   */
  adoptTab: (tabs: TerminalTab[], id: string, home?: string | NewViewPlace) => void;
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
  /** Open a session in a tab of its own. Its shell starts in `startFolder` when it was split from a terminal there. */
  open: (profile: SessionProfile, title: string, startFolder?: string) => string;
  /** Open a "New tab": in the tab view in focus, or in a new tab view at `where` if the window has room for one. */
  openEmpty: (where?: NewViewPlace) => string;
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
  /** How many layouts were restored. A tab that was open before starts anew with each, under the id it had. */
  restoreCount: number;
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

export type SetTabs = (change: Partial<TabsState> | ((state: TabsState) => Partial<TabsState>)) => void;
