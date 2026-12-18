import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import SvgIcon, { type SvgIconProps } from '@mui/material/SvgIcon';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import CloseFullscreenOutlinedIcon from '@mui/icons-material/CloseFullscreenOutlined';
import CloseIcon from '@mui/icons-material/Close';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import EditNoteOutlinedIcon from '@mui/icons-material/EditNoteOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowLeftIcon from '@mui/icons-material/KeyboardArrowLeft';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined';
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInFullOutlinedIcon from '@mui/icons-material/OpenInFullOutlined';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutlineOutlined';
import ReplayOutlinedIcon from '@mui/icons-material/ReplayOutlined';
import RestartAltOutlinedIcon from '@mui/icons-material/RestartAltOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import TabOutlinedIcon from '@mui/icons-material/TabOutlined';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import ViewWeekOutlinedIcon from '@mui/icons-material/ViewWeekOutlined';
import PodcastsOutlinedIcon from '@mui/icons-material/PodcastsOutlined';
import { isTerminalProfile } from '@muxus/shared';
import { draggedRail, draggedSession, endRailDrag, railTabAction, resumeDroppedSession, type RailDrag } from '../canvas-drop.js';
import { showFileBrowser } from '../file-browser.js';
import { useChordLabel } from '../keymap/hints.js';
import { ChordHint, withChord } from './ChordHint.js';
import { SpecialKeyMenuItem, TerminalMenu } from './TerminalMenu.js';
import {
  arrangeOpenTabs,
  duplicateTab,
  moveTabToNewWindow,
  openEmptyTab,
  openTabInNewWindow,
  requestClosePane,
  requestCloseTabTerminal,
  requestCloseTabs,
  requestForceReconnect,
  requestLogSessionToFile,
  splitActivePane,
} from '../session-actions.js';
import { closeKeptTab } from '../rex-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { canEndTabTerminal, closeRexSessionTabs, rexSessionTabs, serverName, tabServer } from '../rex-sessions.js';
import { openDraggedHosts } from '../host-drop.js';
import { useHostDragStore } from '../state/host-drag.js';
import { useListedHosts } from './sidebar/useAllManagedHosts.js';
import {
  closableTabIdsToRight,
  isRemoteSessionTab,
  useTabsStore,
  type PaneDirection,
  type TabArrangement,
  type TabStatus,
  type TerminalTab,
} from '../state/tabs.js';
import { automaticTitle, renamePatch, tabTitle, tabTitleHint } from '../tab-titles.js';
import { findPane } from '../state/workspace-layout.js';
import { layout, statusTextColor } from '../theme.js';
import { useMultiExecStore } from '../state/multi-exec.js';
import { saveTerminalOutput } from '../terminal/save-output.js';
import { isLineSession } from '../terminal/send-break.js';
import { canSendTextFile, requestSendTextFile } from '../terminal/send-text-file.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import { useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { editableManagedHostForProfile } from '../managed-hosts.js';
import { useUiStore } from '../state/ui.js';
import { loadHostEditorDialog } from '../lazy-features.js';
import { useSessionHostIcon } from './host-icon.js';
import { SessionTabGroup, GroupActions, TabMark, TileDropHint, tabPlacementItems, type StripDropAction } from './GroupControls.js';
import { viewTabIcon } from './pane-icons.js';
import { groupKey, groupsInStrip, tabsInStrip, type TabLabel } from '../state/tab-groups.js';
import { canReopen, closeButtonLabel, disconnectsOnClose, groupName, memberName } from '../pane-actions.js';
import { environmentTabIcon } from './host-kind-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { TabPasteProgress } from './PasteProgress.js';
import { ProgramStatusBadge } from './ProgramStatusBadge.js';
import { STICKY_GROUP_WIDTH, TAB_COLOR_VAR, insertionLineSx, tileSurfaceSx, tabSurfaceSx } from './tab-style.js';
import { tabDragHandlers } from './tab-drag-handlers.js';
import {
  activeTabTransfer,
  endTabDrag,
  hasTabTransfer,
  readTabTransfer,
} from '../tab-drag.js';

const loadTabTransfer = () => import('../tab-transfer.js');

/**
 * A tab shows its connection only when something is off: a ring in place of
 * the icon while it connects, and one of these dots once the session is
 * interrupted or gone. A connected tab, the ordinary case, shows nothing.
 */
const troubleDot: Partial<Record<TabStatus | 'idle', 'warning' | 'error'>> = {
  interrupted: 'warning',
  closed: 'error',
};

const LAYOUTS: Array<{ value: TabArrangement; label: string; Icon: typeof TabOutlinedIcon }> = [
  { value: 'tabs', label: 'Tabs', Icon: TabOutlinedIcon },
  { value: 'columns', label: 'Tile tabs vertically', Icon: ViewColumnOutlinedIcon },
  { value: 'rows', label: 'Tile tabs horizontally', Icon: TableRowsOutlinedIcon },
];

/** Color flags a tab can be marked with (context menu). */
const TAB_FLAG_COLORS = ['#ef5350', '#ffa726', '#ffee58', '#66bb6a', '#26c6da', '#42a5f5', '#ab47bc', '#ec407a'];

const TAB_SCROLL_EDGE = 36;
const TAB_SCROLL_TOLERANCE = 8;

type TabScrollState = {
  overflow: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
};

const INITIAL_TAB_SCROLL_STATE: TabScrollState = {
  overflow: false,
  canScrollLeft: false,
  canScrollRight: false,
};

function tabStatusLabel(tab: TerminalTab): string {
  if (tab.view === 'monitor') return 'Statistics of every connected host';
  if (tab.view === 'hosts') return 'Every saved host';
  if (tab.profile === null) return 'Choose a session';
  switch (tab.status) {
    case 'connected':
      return 'Connected';
    case 'connecting':
      return 'Connecting';
    case 'interrupted':
      return tab.failureReason ?? 'Connection interrupted';
    case 'closed':
      return tab.failureReason ?? 'Disconnected';
    default:
      return 'Ready';
  }
}

interface StripDrop {
  targetId: string | null;
  edge: 'before' | 'after';
  group?: boolean;
  action?: StripDropAction;
}

function PinIcon(props: SvgIconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M9 2h6v8l4 3v2h-6v7h-2v-7H5v-2l4-3z" />
    </SvgIcon>
  );
}

/** Browser-style terminal tab strip scoped to one split pane. */
export function TabStrip({
  paneId,
  viewId,
  labels,
  focused,
  zoomed,
}: {
  paneId: string;
  /** With one shared strip: the tab view this is the row of tabs of. */
  viewId?: string;
  labels: ReadonlyMap<string, TabLabel>;
  focused: boolean;
  zoomed: boolean;
}) {
  const closeAction = usePrefsStore((s) => s.keptTabCloseAction);
  const allTabs = useTabsStore((s) => s.tabs);
  const tabsById = new Map(allTabs.map((tab) => [tab.id, tab]));
  const sessionHostIcon = useSessionHostIcon();
  const unreadOutputIds = useTabsStore((s) => s.unreadOutputIds);
  // Each tab view is a row of tabs of its own, with what it shows and the tab it has in front.
  const view = useTabsStore((s) => (viewId ? s.tabViews.find((item) => item.id === viewId) : undefined));
  const groups = useTabsStore((s) => view?.groups ?? s.groups);
  const stage = useTabsStore((s) => (view ? view.stage : s.stage));
  const [expansion, setExpansion] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const showGroups = useTabsStore((s) => s.groupHeaders);
  const lastRow = useTabsStore((s) => !viewId || s.tabViews.at(-1)?.id === viewId);
  // Among several rows of tabs, the one whose tab view has the focus has the brighter ink.
  const lit = !groups || focused;
  const focusedId = useTabsStore((s) => (view ? view.front : s.activeId));
  const focusTabView = useTabsStore((s) => s.focusTabView);
  /** The focus comes to this row of tabs, and so to its tab view. */
  const focusStrip = () => (viewId ? focusTabView(viewId) : focusPane(paneId));
  const headers = showGroups && groups ? groupsInStrip(groups, stage, allTabs, expansion, focusedId, labels) : null;
  const flat = !!groups && !showGroups;
  // The one strip stands on the canvas, over the panes' sheets.
  const onCanvas = !!groups;
  const stripMode = headers ? 'grouped' : flat ? 'flat' : 'independent';
  const tabWidth = {
    // Share the row evenly while leaving room for an icon and a title.
    flat: { flex: '0 1 176px', minWidth: 'clamp(96px, var(--tab-room, 100cqw), 128px)' },
    // Leave half the visible space for the sticky group header.
    grouped: { flex: '0 0 auto', minWidth: 76, maxWidth: 'clamp(76px, var(--tab-room, 100cqw) / 2, 190px)' },
    independent: { flex: '0 0 clamp(128px, 15vw, 190px)', minWidth: 128, maxWidth: 190 },
  }[stripMode];
  const tabs = groups ? (flat ? tabsInStrip(groups, allTabs) : []) : allTabs.filter((tab) => tab.paneId === paneId);
  const activeId = useTabsStore((s) => findPane(s.root, paneId)?.activeTabId ?? null);
  const canClosePane = useTabsStore((s) => s.root.type === 'split');
  const tiling = useTabsStore((s) => s.tiling);
  const activate = useTabsStore((s) => s.activate);
  const focusPane = useTabsStore((s) => s.focusPane);
  const toggleZoom = useTabsStore((s) => s.toggleZoom);
  const equalizePanes = useTabsStore((s) => s.equalizePanes);
  const update = useTabsStore((s) => s.update);
  const setPinned = useTabsStore((s) => s.setPinned);
  const moveTabToNewPane = useTabsStore((s) => s.moveTabToNewPane);
  const reconnect = useTabsStore((s) => s.reconnect);
  const setHostEditor = useUiStore((s) => s.setHostEditor);
  const { data: sshConfig } = useSshConfig(
    allTabs.some((tab) => tab.profile?.kind === 'ssh' && tab.profile.useConfig !== false),
  );
  const { data: savedHostProfiles } = useSavedHostProfiles(
    allTabs.some((tab) => tab.profile !== null && tab.profile.kind !== 'local' && !!tab.profile.profileId),
  );
  const multiExecTargets = useMultiExecStore((s) => s.selectedIds);
  const multiExecSelected = new Set(multiExecTargets);
  const toggleMultiExecTarget = useMultiExecStore((s) => s.toggleTarget);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Hosts in the air, from the sidebar or the hosts tab, open in the pane they are dropped on.
  const hostDragging = useHostDragStore((state) => state.source?.kind === 'host');
  const [hostDropOver, setHostDropOver] = useState(false);
  const allHosts = useListedHosts();
  const allHostsRef = useRef(allHosts);
  allHostsRef.current = allHosts;
  useEffect(() => {
    if (!hostDragging) setHostDropOver(false);
  }, [hostDragging]);
  const [dropIndicator, setDropIndicator] = useState<StripDrop | null>(null);
  // A pane heading and an open sidebar row are also handles for a tab.
  // Clear on drop as well as dragend: moving a pane can unmount its handle.
  useEffect(() => {
    const start = () => requestAnimationFrame(() => {
      const transfer = activeTabTransfer();
      if (transfer && !transfer.group) setDraggingId(transfer.tabId);
    });
    const clear = () => {
      setDraggingId(null);
      setDropIndicator(null);
      setHostDropOver(false);
    };
    window.addEventListener('dragstart', start, true);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragstart', start, true);
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, []);
  // Only the row a tab is in offers to take it out of its split.
  const canSeparate = !!groups && !!draggingId && !!labels.get(draggingId)?.tile
    && groups.some((entry) => entry.key === draggingId);
  const tabElements = useRef(new Map<string, HTMLElement>());
  const flipLefts = useRef(new Map<string, number>());
  /** Hovered midpoints are unreliable while tabs are sliding; pause live resorting until then. */
  const settleUntil = useRef(0);
  const tabViewportRef = useRef<HTMLDivElement>(null);
  const tabActionsRef = useRef<HTMLDivElement>(null);
  const groupHeaderRef = useRef<HTMLDivElement>(null);
  const orderKey = (headers
    ? headers.flatMap(({ key, members, expanded }) => [key, ...(expanded ? members.map((tab) => tab.id) : [])])
    : tabs.map((tab) => tab.id)
  ).join('\n');
  const previousOrderKey = useRef(orderKey);
  const [scrollState, setScrollState] = useState<TabScrollState>(INITIAL_TAB_SCROLL_STATE);
  const [allTabsMenuAnchor, setAllTabsMenuAnchor] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{ position: { top: number; left: number }; tab: TerminalTab } | null>(null);
  const [paneMenu, setPaneMenu] = useState<{ top: number; left: number } | null>(null);
  const [layoutMenuAnchor, setLayoutMenuAnchor] = useState<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState<TerminalTab | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const newTabChord = useChordLabel('tab.new');
  const splitRightChord = useChordLabel('pane.split.right');
  const splitDownChord = useChordLabel('pane.split.down');
  const splitLeftChord = useChordLabel('pane.split.left');
  const splitUpChord = useChordLabel('pane.split.up');
  const zoomChord = useChordLabel('pane.zoom');
  const closePaneChord = useChordLabel('pane.close');
  const saveOutputChord = useChordLabel('terminal.save-output');
  const sendTextFileChord = useChordLabel('terminal.send-text-file');

  const splitPane = (direction: PaneDirection) => {
    focusPane(paneId);
    splitActivePane(direction);
  };

  /** The layouts of the window's tabs, the current one checked; for both menus that offer them. */
  const layoutItems = (closeMenu: () => void) =>
    LAYOUTS.map(({ value, label, Icon }) => (
      <MenuItem
        key={value}
        disabled={value === 'tabs' && !tiling && (!canClosePane || allTabs.length < 2)}
        onClick={() => {
          closeMenu();
          arrangeOpenTabs(value);
        }}
      >
        <ListItemIcon>
          <Icon fontSize="small" />
        </ListItemIcon>
        <ListItemText>{label}</ListItemText>
        {(tiling ?? 'tabs') === value ? (
          <CheckIcon aria-label="Current layout" sx={{ ml: 1, fontSize: 18 }} />
        ) : null}
      </MenuItem>
    ));

  const updateScrollState = useCallback(() => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;
    const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const next = {
      overflow: maxScrollLeft > TAB_SCROLL_TOLERANCE,
      canScrollLeft: viewport.scrollLeft > TAB_SCROLL_TOLERANCE,
      canScrollRight: viewport.scrollLeft < maxScrollLeft - TAB_SCROLL_TOLERANCE,
    };
    setScrollState((current) =>
      current.overflow === next.overflow &&
      current.canScrollLeft === next.canScrollLeft &&
      current.canScrollRight === next.canScrollRight
        ? current
        : next,
    );
  }, []);

  const revealTab = useCallback((tabId: string, behavior: ScrollBehavior = 'smooth') => {
    const viewport = tabViewportRef.current;
    const tab = tabElements.current.get(tabId);
    const element = tab ?? groupHeaderRef.current;
    if (!viewport || !element) return;

    const reservedRight = tabActionsRef.current?.offsetWidth ?? 0;
    const available = viewport.clientWidth - reservedRight;
    const edge = Math.min(TAB_SCROLL_EDGE, Math.max(0, (available - element.offsetWidth) / 2));
    // Keyboard focus can reach a tab in another group before that group is activated.
    const header = tab?.parentElement?.querySelector<HTMLElement>(':scope > [data-muxus-group-header]');
    const inset = header && getComputedStyle(header).position === 'sticky'
      ? header.offsetWidth + 4 : 0;
    const visibleLeft = viewport.scrollLeft + edge + inset;
    const visibleRight = viewport.scrollLeft + available - edge;
    const tabLeft = element.offsetLeft;
    const tabRight = tabLeft + element.offsetWidth;
    if (tabLeft < visibleLeft) {
      viewport.scrollTo({ left: Math.max(0, tabLeft - edge - inset), behavior });
    } else if (tabRight > visibleRight) {
      viewport.scrollTo({
        left: tabRight - available + edge,
        behavior,
      });
    }
  }, []);

  const scrollTabs = (direction: -1 | 1) => {
    const viewport = tabViewportRef.current;
    if (!viewport) return;
    viewport.scrollBy({
      left: direction * Math.max(160, viewport.clientWidth * 0.72),
      behavior: 'smooth',
    });
  };

  useEffect(() => {
    if (!renaming) return;
    requestAnimationFrame(() => renameInputRef.current?.select());
  }, [renaming]);

  useLayoutEffect(() => {
    const viewport = tabViewportRef.current;
    const actions = tabActionsRef.current;
    if (!viewport || !actions) return;

    updateScrollState();
    // The pinned actions can cover the selected tab when the window narrows.
    const observer = new ResizeObserver(() => {
      const room = viewport.clientWidth - actions.offsetWidth - 2 * TAB_SCROLL_EDGE;
      viewport.style.setProperty('--tab-room', Math.max(0, room) + 'px');
      updateScrollState();
      if (activeId) revealTab(activeId);
    });
    observer.observe(viewport);
    observer.observe(actions);

    const handleWheel = (event: WheelEvent) => {
      const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      if (maxScrollLeft <= TAB_SCROLL_TOLERANCE) return;

      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
      if (!delta) return;

      event.preventDefault();
      viewport.scrollLeft += delta;
    };

    viewport.addEventListener('scroll', updateScrollState, { passive: true });
    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', updateScrollState);
      viewport.removeEventListener('wheel', handleWheel);
    };
  }, [activeId, orderKey, revealTab, updateScrollState]);

  // FLIP: when this pane's tab order changes (live drag resorting, reorder
  // chords, drops), slide each tab from its previous slot instead of teleporting.
  useLayoutEffect(() => {
    const moved = previousOrderKey.current !== orderKey;
    previousOrderKey.current = orderKey;
    const lefts = flipLefts.current;
    for (const id of lefts.keys()) {
      if (!tabElements.current.has(id)) lefts.delete(id);
    }
    for (const [id, element] of tabElements.current) {
      // offsetLeft is the layout slot: unaffected by strip scroll and by a
      // still-running slide, so back-to-back reorders start from the truth.
      const left = element.offsetLeft;
      const from = lefts.get(id);
      if (moved && from !== undefined && from !== left && typeof element.animate === 'function') {
        element.animate(
          [{ transform: `translateX(${from - left}px)` }, { transform: 'none' }],
          { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
        );
        settleUntil.current = performance.now() + 170;
      }
      lefts.set(id, left);
    }
  });

  const openMenu = (tab: TerminalTab, position: { top: number; left: number }) => setMenu({ position, tab });
  const menuTab = menu ? allTabs.find((t) => t.id === menu.tab.id) : undefined;
  const menuServer = menuTab && !menuTab.tool ? tabServer(menuTab) : undefined;
  const disconnect = menuTab && disconnectsOnClose(menuTab);
  /** How many tabs of the window show the Rex or tmux session the menu's tab shows. */
  const menuRexTabs = menuTab ? rexSessionTabs(allTabs, menuTab).length : 0;
  const editableMenuHost = menuTab?.profile
    ? editableManagedHostForProfile(
        menuTab.profile,
        sshConfig?.hosts ?? [],
        savedHostProfiles?.profiles ?? [],
      )
    : undefined;
  // "Close other tabs" is about the tabs in a row with this one: its group's under a group name, else the strip's.
  const menuGroup = menuTab && headers?.find(({ members }) => members.includes(menuTab));
  const menuTabs = menuGroup?.members ?? tabs;
  const menuTabIdsToRight = menuTab ? closableTabIdsToRight(menuTabs, menuTab.id) : [];
  const menuTabLocal = menuTab?.profile?.kind === 'local';
  const menuTabSupportsSftp =
    menuTabLocal ||
    (menuTab?.profile?.kind === 'ssh' &&
      (menuTab.status === 'connecting' || menuTab.status === 'connected') &&
      menuTab.sftpAvailable !== false);
  const canSplitMenuTab = !!menuTab && allTabs.some(
    (tab) => tab.paneId === menuTab.paneId && tab.id !== menuTab.id,
  );
  // With one strip, a tab's menu says what its pane can do. Each strip of its own moves tabs between panes instead.
  const menuPlacementItems = groups && menuTab
    ? tabPlacementItems(menuTab, () => setMenu(null), { right: splitRightChord, down: splitDownChord })
    : [];
  // Offered only where it differs from plain Reconnect: a live session has no
  // other way to replace its connection, and a closed SSH tab would otherwise
  // multiplex back onto the possibly dead shared transport.
  const canForceReconnectMenuTab =
    !!menuTab &&
    isRemoteSessionTab(menuTab) &&
    (menuTab.status !== 'closed' || menuTab.profile.kind === 'ssh');
  const menuTabReconnectable = !!menuTab?.profile && menuTab.status === 'closed';
  // Multi-execution and session logging act on terminal input and output.
  const menuTabWithoutTerminal = !!menuTab?.tool || !!menuTab?.profile && !isTerminalProfile(menuTab.profile);

  const commitRename = () => {
    // Its name may have changed while the dialog was open.
    const tab = allTabs.find((candidate) => candidate.id === renaming?.id);
    const patch = tab && renamePatch(tab, renameValue);
    if (tab && patch) update(tab.id, patch);
    setRenaming(null);
  };

  // Rail tools use the entire tab as a host target, including a folded group's header.
  function handleRailDrag(event: DragEvent<HTMLElement>, item: RailDrag) {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-muxus-tab], [data-muxus-group]');
    const targetId = element?.dataset.muxusTab ?? element?.dataset.muxusGroup;
    const open = railTabAction(item, paneId, targetId);
    if (open) event.preventDefault();
    if (event.type === 'drop') {
      endRailDrag();
      open?.();
    } else {
      event.dataTransfer.dropEffect = open ? 'copy' : 'none';
      const specific = item !== 'monitor' && item !== 'pane' && !!targetId;
      setHostDropOver(!!open && !specific);
      setDropIndicator((current) => {
        if (!open || !specific) return null;
        const group = !!element?.dataset.muxusGroup;
        if (current?.action === 'open' && current.targetId === targetId && current.group === group) return current;
        return { targetId, group, edge: 'after', action: 'open' };
      });
    }
  }

  // The ends of a tab reorder. Its centre targets that tab's layout, even
  // when it is behind the one on screen or under a different host name.
  function stripDrop(event: DragEvent<HTMLElement>, source?: TerminalTab, opening = false): StripDrop | undefined {
    const element = event.target as HTMLElement;
    const header = element.closest<HTMLElement>('[data-muxus-group-header]');
    let field = element.closest<HTMLElement>('[data-muxus-group]');
    let item = element.closest<HTMLElement>('[data-muxus-tab]');
    // The few pixels between tabs are a natural place to drop. Use the
    // adjacent boundary there rather than sending the tab to the very end.
    if (!item && !header) {
      const strip = field ?? event.currentTarget;
      const selector = headers && !field ? ':scope > [data-muxus-group], :scope > [data-muxus-tab]' : '[data-muxus-tab]';
      for (const candidate of strip.querySelectorAll<HTMLElement>(selector)) {
        const bounds = candidate.getBoundingClientRect();
        if (event.clientX < bounds.left - 6 || event.clientX > bounds.right + 6) continue;
        if (candidate.dataset.muxusGroup) field = candidate;
        else item = candidate;
        break;
      }
    }
    const group = field && headers?.find((entry) => entry.front.id === field.dataset.muxusGroup);
    const transfer = activeTabTransfer();
    // A tab of another tab view: dropped here, it changes rows.
    const foreign = !!groups && !!source && !groups.some((entry) => entry.key === source.id);
    if (groups) {
      const target = item?.dataset.muxusTab ?? (header && group ? group.front.id : undefined);
      const rect = (item ?? header)?.getBoundingClientRect();
      if (target && target !== source?.id && rect && Math.abs(event.clientX - rect.left - rect.width / 2) < rect.width * 0.24) {
        const tile = source && labels.get(source.id)?.tile;
        const same = tile && tile === labels.get(target)?.tile;
        return { targetId: target, group: !item, edge: 'after', action: same ? 'swap' : 'join' };
      }
      // A tab of this row leaves its split there. One of another row comes to this one.
      if (source && !foreign && !transfer?.group && !field && !item && labels.get(source.id)?.tile) {
        return { targetId: null, edge: 'after', action: 'separate' };
      }
    }
    if (opening) return undefined;
    const across = group && (!source || group.key !== groupKey(source));
    const box = (across ? header ?? field : item)?.getBoundingClientRect();
    let edge: StripDrop['edge'] = box && event.clientX < box.left + box.width / 2 ? 'before' : 'after';
    if (across) return { targetId: group.front.id, edge, group: true };
    if (activeTabTransfer()?.group && (group || (!item && headers?.at(-1)?.front.id === source?.id))) return undefined;
    let targetId = item?.dataset.muxusTab;
    if (!targetId && group) {
      targetId = group.members[0]?.id;
      edge = 'before';
    }
    const target = allTabs.find((tab) => tab.id === targetId);
    if (source && !foreign && (groups || source.paneId === paneId)) {
      if (target === source) return undefined;
      const differentGroups = headers && target && groupKey(source) !== groupKey(target);
      if (target && !differentGroups && !!source.pinned !== !!target.pinned) return undefined;
      if (!target && source.pinned && !headers) {
        const lastPinned = tabs.findLast((tab) => tab.pinned);
        if (!lastPinned || lastPinned === source) return undefined;
        targetId = lastPinned.id;
      }
    }
    return { targetId: targetId ?? null, edge };
  }

  const dropTab = (transferId: string, place: StripDrop) => {
    const local = activeTabTransfer();
    const targetId = place.targetId ?? undefined;
    const { edge } = place;
    if (local?.transferId === transferId) {
      const state = useTabsStore.getState();
      if (place.action === 'separate') state.separateTab(local.tabId);
      else if (place.action === 'join' && targetId) state.showBeside(local.tabId, 'right', targetId);
      else if (place.action === 'swap' && targetId) state.showInPlace(local.tabId, targetId);
      else if (groups) {
        const target = targetId ?? (headers ? headers.at(-1)?.members.at(-1)?.id : tabs.at(-1)?.id);
        if (target) state.reorderTab(local.tabId, target, edge);
      } else state.moveTabToPane(local.tabId, paneId, targetId, edge);
      endTabDrag(transferId);
      void loadTabTransfer().then((module) => module.finishLocalTabTransfer(transferId));
      return;
    }
    void loadTabTransfer().then((module) => module.receiveTabTransfer(
      transferId, paneId, targetId, place.action === 'join' ? { kind: 'side', direction: 'right' } : edge,
    ));
  };

  const renderTabs = (renderTab: (tab: TerminalTab, groupColor?: string) => ReactNode) => {
    if (!headers) return tabs.map((tab) => renderTab(tab));
    return headers.map((entry) => {
      const { key, members, front, expanded, color } = entry;
      // Sessions, Host monitor and New tab stand on their own.
      if (!front.profile) return renderTab(front);
      // A pane that is still asking takes the name of the host it was added to.
      const tab = (front.newPane && members.find((item) => item.profile && !item.newPane)) || front;
      if (!tab.profile) return null;
      const current = members.some((item) => item.paneId === paneId);
      return (
        <SessionTabGroup
          key={key}
          entry={entry}
          tab={tab}
          headerRef={current ? groupHeaderRef : undefined}
          current={current}
          labels={labels}
          dropEdge={dropIndicator?.group && !dropIndicator.action && dropIndicator.targetId === front.id ? dropIndicator.edge : undefined}
          dropAction={dropIndicator?.group && dropIndicator.targetId === front.id ? dropIndicator.action : undefined}
          toggleLabels={() => setExpansion((previous) => new Map(previous).set(key, !expanded))}
        >
          {expanded && members.map((member) => renderTab(member, color))}
        </SessionTabGroup>
      );
    });
  };

  return (
    <Stack
      ref={tabViewportRef}
      direction="row"
      role="tablist"
      aria-label="Session tabs"
      tabIndex={-1}
      sx={{
        height: layout.tabStripHeight,
        flexShrink: 0,
        alignItems: 'stretch',
        bgcolor: 'sidebar',
        // The line under a strip inside a pane is painted into a pixel of
        // padding rather than drawn as a border: the active tab's line lies on
        // it, and a border sits outside what the strip clips to. A strip on the
        // canvas has none: the sheets under it have an edge of their own.
        pb: '1px',
        boxShadow: (theme) => (onCanvas
          ? 'none'
          : `inset 0 -1px ${focused ? alpha(theme.palette.text.primary, 0.18) : theme.palette.divider}`),
        position: 'relative',
        containerType: 'inline-size',
        '--group-inset': scrollState.canScrollLeft ? '32px' : '2px',
        overflowX: 'auto',
        overflowY: 'hidden',
        scrollbarWidth: 'none',
        overscrollBehaviorX: 'contain',
        '&::-webkit-scrollbar': { display: 'none' },
        transition: (theme) => theme.transitions.create('box-shadow', {
          duration: theme.transitions.duration.shortest,
        }),
        '&[data-host-drop="true"]': {
          bgcolor: (theme) => alpha(theme.palette.primary.main, 0.14),
          boxShadow: (theme) => `inset 0 -2px ${theme.palette.primary.main}`,
        },
      }}
      data-host-drop={hostDropOver ? 'true' : undefined}
      onDragOver={(event) => {
        const session = draggedSession(event.dataTransfer);
        if (hostDragging || session) {
          event.preventDefault();
          event.dataTransfer.dropEffect = session ? 'move' : 'copy';
          const place = stripDrop(event, undefined, true);
          setDropIndicator(place ?? null);
          setHostDropOver(!place);
          return;
        }
        const rail = draggedRail(event.dataTransfer);
        if (!rail && !hasTabTransfer(event.dataTransfer)) return;
        if (scrollState.overflow) {
          const viewport = event.currentTarget;
          const bounds = viewport.getBoundingClientRect();
          const right = bounds.right - (tabActionsRef.current?.offsetWidth ?? 0);
          if (event.clientX < bounds.left + TAB_SCROLL_EDGE) viewport.scrollLeft -= 18;
          else if (event.clientX > right - TAB_SCROLL_EDGE) viewport.scrollLeft += 18;
        }
        if (rail) return handleRailDrag(event, rail);
        const local = activeTabTransfer();
        const dragged = local && allTabs.find((tab) => tab.id === local.tabId);
        const place = stripDrop(event, dragged);
        if (!place) {
          setDropIndicator(null);
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (!groups && dragged?.paneId === paneId) {
          // Within one independent strip the moving tab is its own indicator.
          setDropIndicator(null);
          if (performance.now() >= settleUntil.current) {
            const state = useTabsStore.getState();
            if (place.targetId) state.reorderTab(dragged.id, place.targetId, place.edge);
            else state.moveTabToPane(dragged.id, paneId);
          }
          return;
        }
        setDropIndicator((current) =>
          current?.targetId === place.targetId && current.edge === place.edge && current.group === place.group && current.action === place.action
            ? current : place,
        );
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropIndicator(null);
          setHostDropOver(false);
        }
      }}
      onDrop={(event) => {
        setDropIndicator(null);
        const rail = draggedRail(event.dataTransfer);
        if (rail) return handleRailDrag(event, rail);
        const session = draggedSession(event.dataTransfer);
        if (hostDragging || session) {
          event.preventDefault();
          setHostDropOver(false);
          const target = stripDrop(event, undefined, true)?.targetId ?? undefined;
          if (session) {
            if (!groups) focusPane(paneId);
            void resumeDroppedSession(session, target, target ? 'right' : undefined);
          } else openDraggedHosts(paneId, allHostsRef.current, target);
          return;
        }
        const transferId = readTabTransfer(event.dataTransfer);
        if (!transferId) return;
        event.preventDefault();
        const local = activeTabTransfer();
        const place = stripDrop(event, local && allTabs.find((tab) => tab.id === local.tabId));
        if (place) dropTab(transferId, place);
      }}
      onPointerDown={focusStrip}
      onContextMenu={(e) => {
        // Tabs handle their own menu first; this one belongs to the pane.
        if (e.defaultPrevented) return;
        e.preventDefault();
        focusStrip();
        if (!groups) setPaneMenu({ top: e.clientY, left: e.clientX });
      }}
    >
      {scrollState.canScrollLeft ? (
        <Box
          sx={{
            position: 'sticky',
            left: 0,
            width: 0,
            flexShrink: 0,
            zIndex: 3,
          }}
        >
          <Tooltip title="Earlier tabs">
            <IconButton
              size="small"
              aria-label="Show earlier tabs"
              onClick={() => scrollTabs(-1)}
              sx={(theme) => ({
                position: 'absolute',
                top: '50%',
                transform: 'translateY(-50%)',
                left: 2,
                bgcolor: alpha(theme.palette.sidebar, 0.94),
                boxShadow: `8px 0 14px ${alpha(theme.palette.sidebar, 0.9)}`,
                backdropFilter: 'blur(6px)',
                '&:hover': { bgcolor: theme.palette.action.hover },
              })}
            >
              <KeyboardArrowLeftIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      ) : null}
      {renderTabs((tab, groupColor) => {
        // A group's label wears its host's color, so a tab in it shows only a color of its own.
        const color = tab.color === groupColor ? undefined : tab.color;
        const title = headers ? memberName(tab) : flat ? tabTitleHint(tab) : tabTitle(tab);
        const mark = labels.get(tab.id)!;
        const active = tab.id === activeId;
        const tabNumber = mark.number;
        const partners = mark.tile?.members.filter((id) => id !== tab.id).map((id) => {
          const other = tabsById.get(id)!;
          const name = tabTitleHint(other);
          const host = groupName(other);
          return other.autoTitle && !name.includes(host) ? `${name} (${host})` : name;
        });
        const related = partners && `Tiled with ${partners.join(', ')}`;
        const hint = [tabTitleHint(tab), related ?? (flat || headers ? 'Standalone tab' : '')].filter(Boolean).join('\n');
        const hasUnreadOutput = unreadOutputIds.has(tab.id);
        const closeLabel = closeButtonLabel(tab, closeAction, allTabs);
        const gone = tab.status === 'closed';
        const trouble = troubleDot[tab.status];
        return (
          <Stack
            key={tab.id}
            data-muxus-tab={tab.id}
            data-muxus-linked={mark.tile?.visible ? tabNumber : undefined}
            data-muxus-layout={mark.tile?.index}
            direction="row"
            role="tab"
            aria-selected={active}
            aria-controls={`tab-panel-${tab.id}`}
            aria-label={[
              title,
              related,
              mark.tile?.visible ? 'visible pane' : '',
              tab.pinned ? 'pinned' : '',
              hasUnreadOutput ? 'new terminal output' : '',
            ].filter(Boolean).join(', ')}
            tabIndex={0}
            ref={(element: HTMLElement | null) => {
              if (element) tabElements.current.set(tab.id, element);
              else tabElements.current.delete(tab.id);
            }}
            {...tabDragHandlers(tab)}
            onClick={() => activate(tab.id)}
            onFocus={(event) => {
              if (groups && event.currentTarget.matches(':focus-visible')) revealTab(tab.id, 'instant');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') activate(tab.id);
            }}
            onAuxClick={(e) => {
              // Middle-click closes, the browser-tab convention.
              if (e.button === 1) void requestCloseTabs([tab.id]);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu(tab, { top: e.clientY, left: e.clientX });
            }}
            onDoubleClick={() => {
              setRenameValue(tabTitle(tab));
              setRenaming(tab);
            }}
            style={color ? ({ [TAB_COLOR_VAR]: color } as CSSProperties) : undefined}
            sx={(theme) => ({
              alignItems: 'center',
              gap: 0.75,
              pl: 1.25,
              pr: flat ? 0.5 : 0.75,
              ...tabWidth,
              position: 'relative',
              cursor: 'grab',
              userSelect: 'none',
              ...(groups ? {
                ...((!tab.profile || flat) && { my: '4px', mr: 0.5 }),
                [`@container (width < ${STICKY_GROUP_WIDTH}px)`]: {
                  maxWidth: 'clamp(76px, var(--tab-room, 100cqw), 160px)',
                },
              } : { borderRight: 1, borderColor: 'divider' }),
              // The title and an icon without a color of its own take this.
              color: gone ? 'text.disabled' : lit && (active || mark.tile?.visible) ? 'text.primary' : 'text.secondary',
              ...tabSurfaceSx(theme, { active, colored: !!color, mode: stripMode }),
              ...tileSurfaceSx(theme, mark, active, flat),
              // The strip copy stays in place at low opacity while its drag
              // image follows the pointer, the way browser tabs behave.
              opacity: draggingId === tab.id ? 0.4 : 1,
              transition: theme.transitions.create(['background-color', 'color', 'opacity'], {
                duration: theme.transitions.duration.shortest,
              }),
              ...(dropIndicator?.targetId === tab.id && !dropIndicator.action && !dropIndicator.group && insertionLineSx(theme, dropIndicator.edge)),
              '&::after': groups ? undefined : {
                content: '""',
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: -1,
                height: 2,
                backgroundColor: color ? 'var(--tab-ink)' : theme.palette.text.primary,
                opacity: active && focused ? 1 : 0,
                transition: theme.transitions.create('opacity', {
                  duration: theme.transitions.duration.shortest,
                }),
                pointerEvents: 'none',
              },
              '&:focus-visible': {
                outline: `1px solid ${alpha(theme.palette.text.primary, 0.5)}`,
                outlineOffset: -1,
              },
              // At a fixed tab width, lend the hidden close button's space to the title.
              ...(flat && !active && {
                '&:not(:hover):not(:focus-within) .muxus-tab-end': { width: hasUnreadOutput ? 12 : 0 },
              }),
              '&:is(:hover, :focus-within) .muxus-tab-close': { visibility: 'visible' },
              '&:is(:hover, :focus-within) .muxus-tab-unread': { visibility: 'hidden' },
            })}
          >
            {dropIndicator?.targetId === tab.id && !dropIndicator.group && dropIndicator.action && (
              <TileDropHint action={dropIndicator.action} />
            )}
            <Tooltip
              title={tab.status === 'idle' ? '' : tabStatusLabel(tab)}
              placement="bottom"
            >
              <Box
                component="span"
                sx={{
                  position: 'relative',
                  display: 'flex',
                  width: 18,
                  flexShrink: 0,
                  color: color && !gone ? 'var(--tab-ink)' : 'inherit',
                }}
              >
                {tab.status === 'connecting' ? (
                  <CircularProgress
                    className="muxus-tab-icon"
                    aria-hidden
                    size={12}
                    thickness={6}
                    color="inherit"
                    sx={{ m: '2px', flexShrink: 0 }}
                  />
                ) : (
                  <TabMark tab={tab} grouped={!!headers} hostIcon={sessionHostIcon} className="muxus-tab-icon" />
                )}
                <Box component="span" className="muxus-tab-number" aria-hidden>
                  {tabNumber}
                </Box>
                {trouble ? (
                  <Box
                    component="span"
                    aria-hidden
                    sx={(theme) => ({
                      position: 'absolute',
                      right: 1,
                      bottom: 1,
                      width: 5,
                      height: 5,
                      borderRadius: '50%',
                      bgcolor: statusTextColor(trouble)(theme),
                      boxShadow: '0 0 0 1px var(--tab-bg)',
                    })}
                  />
                ) : null}
              </Box>
            </Tooltip>
            <Tooltip
              title={draggingId ? '' : <Box sx={{ whiteSpace: 'pre-line' }}>{hint}</Box>}
              disableInteractive
              enterDelay={500}
              placement="top"
            >
              <Typography
                variant="body2"
                noWrap
                sx={{
                  // Keep the width stable on selection. Weight and tracking follow the
                  // sidebar labels (treeLabelSx).
                  fontWeight: 450,
                  letterSpacing: -0.1,
                  color: 'inherit',
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {title}
              </Typography>
            </Tooltip>
            {tab.pinned ? (
              <PinIcon
                aria-label="Pinned"
                sx={{ fontSize: 13, flexShrink: 0, color: 'text.secondary' }}
              />
            ) : null}
            <TabPasteProgress tabId={tab.id} />
            <ProgramStatusBadge tabId={tab.id} />
            {tab.loginSequence ? (
              <Tooltip
                title={`Login sequence, step ${tab.loginSequence.step} of ${tab.loginSequence.steps}: ${tab.loginSequence.detail}`}
              >
                <LoginOutlinedIcon
                  aria-label="Login sequence running"
                  color="info"
                  sx={{
                    fontSize: 14,
                    flexShrink: 0,
                    animation: 'muxus-pulse 1.2s ease-in-out infinite',
                    '@keyframes muxus-pulse': { '50%': { opacity: 0.35 } },
                  }}
                />
              </Tooltip>
            ) : null}
            {multiExecSelected.has(tab.id) && (
              <Tooltip
                title={
                  multiExecTargets.length >= 2
                    ? 'Input is mirrored with this terminal'
                    : 'Selected for multi-execution'
                }
              >
                <PodcastsOutlinedIcon
                  color={multiExecTargets.length >= 2 ? 'warning' : 'disabled'}
                  sx={{ fontSize: 14, flexShrink: 0 }}
                />
              </Tooltip>
            )}
            <Box component="span" className="muxus-tab-end" sx={{ position: 'relative', display: 'flex', flexShrink: 0 }}>
              {/* Unread output shows where the close button appears, and makes way for it. */}
              {hasUnreadOutput && !active ? (
                <Box
                  component="span"
                  className="muxus-tab-unread"
                  // The tab's own label already says there is new output.
                  aria-hidden
                  sx={{
                    position: 'absolute',
                    inset: 0,
                    m: 'auto',
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    bgcolor: 'primary.main',
                    pointerEvents: 'none',
                  }}
                />
              ) : null}
              <Tooltip title={closeLabel}>
                <IconButton
                  className="muxus-tab-close"
                  size="small"
                  aria-label={closeLabel}
                  onClick={(e) => {
                    e.stopPropagation();
                    void requestCloseTabTerminal(tab);
                  }}
                  sx={{ p: 0.5, visibility: active ? 'visible' : 'hidden' }}
                >
                  <CloseIcon sx={{ fontSize: 14 }} />
                </IconButton>
              </Tooltip>
            </Box>
          </Stack>
        );
      })}
      {dropIndicator?.targetId === null && !dropIndicator.action ? (
        <Box
          data-muxus-drop-indicator="end"
          sx={(theme) => ({
            width: 2,
            flexShrink: 0,
            alignSelf: 'stretch',
            my: '7px',
            ml: '-1px',
            borderRadius: '1px',
            bgcolor: 'primary.main',
            boxShadow: `0 0 8px ${alpha(theme.palette.primary.main, 0.55)}`,
            pointerEvents: 'none',
          })}
        />
      ) : null}
      <Box sx={{ flex: 1, minWidth: 4 }} />
      <Stack
        ref={tabActionsRef}
        direction="row"
        sx={(theme) => ({
          position: 'sticky',
          right: 0,
          flexShrink: 0,
          alignItems: 'center',
          pl: 0.25,
          borderLeft: 1,
          borderColor: 'divider',
          bgcolor: 'sidebar',
          boxShadow: `-8px 0 16px ${alpha(theme.palette.sidebar, 0.72)}`,
          zIndex: 2,
          '@container (max-width: 560px)': {
            '& .muxus-pane-action-full': { display: 'none' },
          },
        })}
      >
        {scrollState.canScrollRight ? (
          <Tooltip title="Later tabs">
            <IconButton
              size="small"
              aria-label="Show later tabs"
              onClick={() => scrollTabs(1)}
              sx={(theme) => ({
                position: 'absolute',
                right: '100%',
                bgcolor: alpha(theme.palette.sidebar, 0.94),
                boxShadow: `-8px 0 14px ${alpha(theme.palette.sidebar, 0.9)}`,
                backdropFilter: 'blur(6px)',
                '&:hover': { bgcolor: theme.palette.action.hover },
              })}
            >
              <KeyboardArrowRightIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
        {groups ? (
          <>
            <GroupActions viewId={viewId} />
            {canSeparate && <TileDropHint action="separate" ready={dropIndicator?.action === 'separate'} />}
            {/* Groups are shown or hidden in every row of tabs at once: the one switch stands at the end of the last. */}
            {lastRow && (
              <>
                <Divider orientation="vertical" flexItem sx={{ my: 0.75, mx: 0.25 }} />
                <Tooltip title={showGroups ? 'Show all tabs ungrouped' : 'Show tab groups'}>
                  <IconButton
                    size="small"
                    aria-label="Show tab groups"
                    aria-pressed={showGroups}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => useTabsStore.getState().toggleGroupHeaders()}
                    sx={{
                      borderRadius: '7px',
                      ...(showGroups && { color: 'primary.main', bgcolor: 'action.selected' }),
                    }}
                  >
                    {showGroups ? <ViewWeekOutlinedIcon sx={{ fontSize: 17 }} /> : <LayersOutlinedIcon sx={{ fontSize: 17 }} />}
                  </IconButton>
                </Tooltip>
              </>
            )}
          </>
        ) : <>
        <Tooltip title={withChord('New tab', newTabChord)}>
          <IconButton
            size="small"
            aria-label="New tab"
            onClick={() => openEmptyTab(paneId)}
            sx={{ alignSelf: 'center' }}
          >
            <AddIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {tabs.length > 1 ? (
          <Tooltip title={`Show all ${tabs.length} tabs`}>
            <IconButton
              size="small"
              aria-label={`Show all ${tabs.length} tabs`}
              aria-controls={allTabsMenuAnchor ? `pane-${paneId}-all-tabs-menu` : undefined}
              aria-expanded={allTabsMenuAnchor ? 'true' : undefined}
              aria-haspopup="menu"
              onClick={(event) => setAllTabsMenuAnchor(event.currentTarget)}
              sx={{
                alignSelf: 'center',
                color: scrollState.overflow ? 'text.primary' : 'text.secondary',
              }}
            >
              <KeyboardArrowDownIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
        <Divider orientation="vertical" flexItem sx={{ my: 0.75, mx: 0.25 }} />
        <Tooltip title={withChord('Split right', splitRightChord)}>
          <IconButton
            className="muxus-pane-action-full"
            size="small"
            aria-label="Split pane right"
            onClick={() => splitPane('right')}
            sx={{ alignSelf: 'center' }}
          >
            <VerticalSplitOutlinedIcon sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title={withChord('Split down', splitDownChord)}>
          <IconButton
            className="muxus-pane-action-full"
            size="small"
            aria-label="Split pane down"
            onClick={() => splitPane('down')}
            sx={{ alignSelf: 'center' }}
          >
            <HorizontalSplitOutlinedIcon sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Arrange tabs">
          <IconButton
            className="muxus-pane-action-full"
            size="small"
            aria-label="Arrange tabs"
            aria-haspopup="menu"
            aria-expanded={layoutMenuAnchor ? 'true' : undefined}
            // Arranging is window-wide: this pane's terminal must not take the focus from the menu.
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => setLayoutMenuAnchor(event.currentTarget)}
            sx={{ alignSelf: 'center' }}
          >
            <ViewQuiltOutlinedIcon sx={{ fontSize: 17 }} />
          </IconButton>
        </Tooltip>
        {canClosePane && (
          <Tooltip title={withChord(zoomed ? 'Restore layout' : 'Zoom pane', zoomChord)}>
            <IconButton
              className="muxus-pane-action-full"
              size="small"
              aria-label={zoomed ? 'Restore pane layout' : 'Zoom pane'}
              onClick={() => toggleZoom(paneId)}
              sx={{ alignSelf: 'center', color: zoomed ? 'primary.main' : undefined }}
            >
              {zoomed ? (
                <CloseFullscreenOutlinedIcon sx={{ fontSize: 15 }} />
              ) : (
                <OpenInFullOutlinedIcon sx={{ fontSize: 15 }} />
              )}
            </IconButton>
          </Tooltip>
        )}
        <Tooltip title="More pane actions">
          <IconButton
            className="muxus-pane-action-compact"
            size="small"
            aria-label="More pane actions"
            onClick={(event) => setPaneMenu({ top: event.clientY, left: event.clientX })}
            sx={{
              alignSelf: 'center',
              display: 'none',
              '@container (max-width: 560px)': { display: 'inline-flex' },
            }}
          >
            <MoreHorizIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {canClosePane && (
          <Tooltip title={withChord('Close pane', closePaneChord)}>
            <IconButton
              size="small"
              aria-label="Close pane"
              onClick={() => void requestClosePane(paneId)}
              sx={{ alignSelf: 'center', mr: 0.5 }}
            >
              <CloseIcon sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        )}
        </>}
      </Stack>

      <Menu
        id={`pane-${paneId}-all-tabs-menu`}
        open={!!allTabsMenuAnchor}
        anchorEl={allTabsMenuAnchor}
        onClose={() => setAllTabsMenuAnchor(null)}
        variant="menu"
        slotProps={{
          paper: {
            sx: {
              width: 320,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: 'min(460px, calc(100vh - 48px))',
            },
          },
        }}
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          const hasUnreadOutput = unreadOutputIds.has(tab.id);
          const TabIcon =
            tab.profile === null
              ? viewTabIcon(tab.view)
              : environmentTabIcon(tab.profile) ??
                (tab.profile.kind === 'local' ? TerminalIcon : sessionHostIcon(tab.profile));
          return (
            <MenuItem
              key={tab.id}
              selected={active}
              onClick={() => {
                activate(tab.id);
                setAllTabsMenuAnchor(null);
              }}
              sx={{ gap: 1 }}
            >
              <ListItemIcon sx={{ minWidth: 30 }}>
                <LocalShellIcon
                  launch={tab.profile?.kind === 'local' ? tab.profile : {}}
                  size={20}
                  fallback={
                    <TabIcon
                      fontSize="small"
                      color={hasUnreadOutput ? 'info' : active ? 'primary' : 'inherit'}
                    />
                  }
                />
              </ListItemIcon>
              <ListItemText
                primary={tabTitle(tab)}
                secondary={tabStatusLabel(tab)}
                slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }}
              />
              <ProgramStatusBadge tabId={tab.id} sx={{ ml: 1 }} />
              {tab.pinned ? <PinIcon aria-label="Pinned" sx={{ ml: 1, fontSize: 14 }} /> : null}
              {active ? <CheckIcon aria-label="Active tab" sx={{ ml: 0.5, fontSize: 18 }} /> : null}
            </MenuItem>
          );
        })}
      </Menu>

      <Menu
        open={!!paneMenu}
        onClose={() => setPaneMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={paneMenu ?? undefined}
      >
        <MenuItem
          onClick={() => {
            setPaneMenu(null);
            splitPane('right');
          }}
        >
          <ListItemIcon>
            <VerticalSplitOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Split right</ListItemText>
          <ChordHint chord={splitRightChord} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            setPaneMenu(null);
            splitPane('down');
          }}
        >
          <ListItemIcon>
            <HorizontalSplitOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Split down</ListItemText>
          <ChordHint chord={splitDownChord} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            setPaneMenu(null);
            splitPane('left');
          }}
        >
          <ListItemIcon>
            <VerticalSplitOutlinedIcon fontSize="small" sx={{ transform: 'scaleX(-1)' }} />
          </ListItemIcon>
          <ListItemText>Split left</ListItemText>
          <ChordHint chord={splitLeftChord} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            setPaneMenu(null);
            splitPane('up');
          }}
        >
          <ListItemIcon>
            <HorizontalSplitOutlinedIcon fontSize="small" sx={{ transform: 'scaleY(-1)' }} />
          </ListItemIcon>
          <ListItemText>Split up</ListItemText>
          <ChordHint chord={splitUpChord} />
        </MenuItem>
        <Divider />
        <MenuItem
          disabled={!canClosePane}
          onClick={() => {
            setPaneMenu(null);
            toggleZoom(paneId);
          }}
        >
          <ListItemIcon>
            {zoomed ? (
              <CloseFullscreenOutlinedIcon fontSize="small" />
            ) : (
              <OpenInFullOutlinedIcon fontSize="small" />
            )}
          </ListItemIcon>
          <ListItemText>{zoomed ? 'Restore layout' : 'Zoom pane'}</ListItemText>
          <ChordHint chord={zoomChord} />
        </MenuItem>
        <MenuItem
          disabled={!canClosePane}
          onClick={() => {
            setPaneMenu(null);
            equalizePanes();
          }}
        >
          <ListItemIcon>
            <GridViewOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Even out panes</ListItemText>
        </MenuItem>
        {layoutItems(() => setPaneMenu(null))}
        <Divider />
        <MenuItem
          disabled={!canClosePane}
          onClick={() => {
            setPaneMenu(null);
            void requestClosePane(paneId);
          }}
        >
          <ListItemIcon>
            <CloseIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Close pane</ListItemText>
          <ChordHint chord={closePaneChord} />
        </MenuItem>
      </Menu>

      <Menu
        open={!!layoutMenuAnchor}
        anchorEl={layoutMenuAnchor}
        onClose={() => setLayoutMenuAnchor(null)}
      >
        {layoutItems(() => setLayoutMenuAnchor(null))}
      </Menu>

      <TerminalMenu
        open={!!menu}
        onClose={() => setMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={menu?.position}
      >
        <MenuItem
          onClick={() => {
            if (menuTab) {
              setRenameValue(tabTitle(menuTab));
              setRenaming(menuTab);
            }
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <DriveFileRenameOutlineIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Rename tab</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={!editableMenuHost}
          onMouseEnter={() => void loadHostEditorDialog()}
          onFocus={() => void loadHostEditorDialog()}
          onClick={() => {
            if (editableMenuHost) {
              setHostEditor(
                editableMenuHost.kind === 'ssh'
                  ? { mode: 'edit', entry: editableMenuHost.entry }
                  : { mode: 'edit-profile', entry: editableMenuHost.entry },
              );
            }
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <EditOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Edit host</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (menuTab) setPinned(menuTab.id, !menuTab.pinned);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <PinIcon
              fontSize="small"
              sx={{ transform: menuTab?.pinned ? 'rotate(45deg)' : undefined }}
            />
          </ListItemIcon>
          <ListItemText>{menuTab?.pinned ? 'Unpin tab' : 'Pin tab'}</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={!menuTab?.profile || (menuTab.status !== 'closed' && !canReopen(menuTab.profile))}
          onClick={() => {
            if (menuTab) duplicateTab(menuTab.id);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <ContentCopyIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Duplicate (new session)</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={!menuTab?.profile || !!menuTab.tool}
          onClick={() => {
            if (menuTab) openTabInNewWindow(menuTab.id);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <OpenInNewOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Open in new window</ListItemText>
        </MenuItem>
        <MenuItem
          onMouseEnter={() => void loadTabTransfer()}
          onFocus={() => void loadTabTransfer()}
          onClick={() => {
            if (menuTab) moveTabToNewWindow(menuTab.id);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <DriveFileMoveOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Move to new window</ListItemText>
        </MenuItem>
        {menuTabSupportsSftp ? (
          <MenuItem
            onClick={() => {
              activate(menuTab.id);
              showFileBrowser();
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <FolderOutlinedIcon fontSize="small" />
            </ListItemIcon>
            {menuTabLocal ? 'Open file browser' : 'Open SFTP file browser'}
          </MenuItem>
        ) : menuTab?.systemOpenSsh ? (
          <MenuItem disabled>
            <ListItemIcon>
              <FolderOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary="Open SFTP file browser"
              secondary="Not available for this system OpenSSH session"
            />
          </MenuItem>
        ) : null}
        {!groups || menuPlacementItems.length > 0 ? <Divider /> : null}
        {/* One strip: every tab has a pane of its own, so it is shown beside the others, not moved. */}
        {groups
          ? menuPlacementItems
          : [
              <MenuItem
                key="split-right"
                disabled={!canSplitMenuTab}
                onClick={() => {
                  if (menuTab) moveTabToNewPane(menuTab.id, 'right');
                  setMenu(null);
                }}
              >
                <ListItemIcon>
                  <VerticalSplitOutlinedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Move tab to split right</ListItemText>
              </MenuItem>,
              <MenuItem
                key="split-down"
                disabled={!canSplitMenuTab}
                onClick={() => {
                  if (menuTab) moveTabToNewPane(menuTab.id, 'down');
                  setMenu(null);
                }}
              >
                <ListItemIcon>
                  <HorizontalSplitOutlinedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Move tab to split down</ListItemText>
              </MenuItem>,
            ]}
        {menuTabReconnectable || canForceReconnectMenuTab ? <Divider /> : null}
        {menuTab?.profile && menuTab.status === 'closed' ? (
          <>
            <MenuItem
              onClick={() => {
                reconnect([menuTab.id]);
                setMenu(null);
              }}
            >
              <ListItemIcon>
                <ReplayOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Reconnect</ListItemText>
            </MenuItem>
            {menuTab.profile.kind === 'ssh' ? (
              <>
                <MenuItem
                  onClick={() => {
                    reconnect([menuTab.id], { reattach: 'tmux' });
                    setMenu(null);
                  }}
                >
                  <ListItemIcon>
                    <TerminalIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText>Reconnect + tmux</ListItemText>
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    reconnect([menuTab.id], { reattach: 'screen' });
                    setMenu(null);
                  }}
                >
                  <ListItemIcon>
                    <TerminalIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText>Reconnect + screen</ListItemText>
                </MenuItem>
              </>
            ) : null}
          </>
        ) : null}
        {canForceReconnectMenuTab ? (
          <MenuItem
            onClick={() => {
              if (menuTab) void requestForceReconnect(menuTab.id);
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <RestartAltOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Force reconnect (new connection)</ListItemText>
          </MenuItem>
        ) : null}
        <Divider />
        <Box sx={{ px: 2, py: 0.5 }}>
          <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mb: 0.5 }}>
            Flag
          </Typography>
          <Stack direction="row" spacing={0.5}>
            {TAB_FLAG_COLORS.map((color) => (
              <ButtonBase
                key={color}
                aria-label={`Flag tab ${color}`}
                onClick={() => {
                  if (menuTab) update(menuTab.id, { color: menuTab.color === color ? undefined : color });
                  setMenu(null);
                }}
                sx={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  bgcolor: color,
                  '&:hover': { transform: 'scale(1.15)' },
                }}
              >
                {menuTab?.color === color && <CheckIcon sx={{ fontSize: 13, color: 'rgba(0,0,0,0.7)' }} />}
              </ButtonBase>
            ))}
            <Tooltip title="No flag">
              <ButtonBase
                aria-label="Remove tab flag"
                onClick={() => {
                  if (menuTab) update(menuTab.id, { color: undefined });
                  setMenu(null);
                }}
                sx={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  border: 1,
                  borderColor: 'divider',
                  '&:hover': { transform: 'scale(1.15)' },
                }}
              >
                {!menuTab?.color && <CheckIcon sx={{ fontSize: 13, color: 'text.disabled' }} />}
              </ButtonBase>
            </Tooltip>
          </Stack>
        </Box>
        {menuTabWithoutTerminal ? null : <Divider />}
        {menuTabWithoutTerminal ? null : (
          <MenuItem
            disabled={menuTab?.status !== 'connected'}
            onClick={() => {
              if (menuTab) toggleMultiExecTarget(menuTab.id);
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <PodcastsOutlinedIcon fontSize="small" color={menuTab && multiExecSelected.has(menuTab.id) ? 'warning' : 'inherit'} />
            </ListItemIcon>
            <ListItemText>
              {menuTab && multiExecSelected.has(menuTab.id) ? 'Remove from multi-execution' : 'Add to multi-execution'}
            </ListItemText>
          </MenuItem>
        )}
        {menuTab?.loginSequence ? (
          <MenuItem
            onClick={() => {
              terminalHandle(menuTab.id)?.cancelLoginSequence();
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <LoginOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Cancel login sequence</ListItemText>
          </MenuItem>
        ) : null}
        {menuTabWithoutTerminal ? null : (
          <MenuItem
            disabled={
              menuTab?.status !== 'connected' ||
              menuTab.loggingEnabled === undefined
            }
            onClick={() => {
              if (menuTab) {
                terminalHandle(menuTab.id)?.setLogging({
                  enabled: !menuTab.loggingEnabled,
                });
              }
              setMenu(null);
            }}
          >
            <ListItemIcon>
              {menuTab?.loggingEnabled ? (
                <StopCircleOutlinedIcon fontSize="small" />
              ) : (
                <PlayCircleOutlineIcon fontSize="small" />
              )}
            </ListItemIcon>
            <ListItemText>
              {menuTab?.loggingEnabled
                ? 'Stop session logging'
                : 'Start session logging'}
            </ListItemText>
          </MenuItem>
        )}
        {menuTabWithoutTerminal ? null : (
          <MenuItem
            disabled={
              menuTab?.status !== 'connected' ||
              menuTab.loggingEnabled === undefined
            }
            onClick={() => {
              if (menuTab?.logFilePath) {
                terminalHandle(menuTab.id)?.setLogging({ logToFile: false });
              } else if (menuTab) {
                void requestLogSessionToFile(menuTab.id);
              }
              setMenu(null);
            }}
          >
            <ListItemIcon>
              {menuTab?.logFilePath ? (
                <StopCircleOutlinedIcon fontSize="small" />
              ) : (
                <EditNoteOutlinedIcon fontSize="small" />
              )}
            </ListItemIcon>
            <ListItemText>
              {menuTab?.logFilePath ? 'Stop logging to file' : 'Log session to file…'}
            </ListItemText>
          </MenuItem>
        )}
        {menuTabWithoutTerminal ? null : (
          <MenuItem
            onClick={() => {
              saveTerminalOutput(menuTab?.id, 'text');
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <DescriptionOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Save output as text…</ListItemText>
            <ChordHint chord={saveOutputChord} />
          </MenuItem>
        )}
        <SpecialKeyMenuItem tab={menuTab} onClose={() => setMenu(null)} />
        {isLineSession(menuTab) ? (
          <MenuItem
            disabled={!canSendTextFile(menuTab)}
            onClick={() => {
              requestSendTextFile(menuTab?.id);
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <UploadFileOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Send text file…</ListItemText>
            <ChordHint chord={sendTextFileChord} />
          </MenuItem>
        ) : null}
        <Divider />
        <MenuItem
          onClick={() => {
            if (menuTab) void requestCloseTabs([menuTab.id]);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            {menuServer || disconnect ? <LinkOffIcon fontSize="small" /> : <CloseIcon fontSize="small" />}
          </ListItemIcon>
          <ListItemText>{menuServer ? 'Detach tab' : disconnect ? 'Disconnect and close tab' : 'Close tab'}</ListItemText>
        </MenuItem>
        {menuTab && canEndTabTerminal(menuTab) && (
          <MenuItem
            sx={{ color: 'error.main' }}
            onClick={() => {
              void closeKeptTab(menuTab, memberName(menuTab, allTabs), 'end');
              setMenu(null);
            }}
          >
            <ListItemIcon><CloseIcon fontSize="small" color="error" /></ListItemIcon>
            <ListItemText>End terminal…</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          disabled={!menuTabs.some((tab) => tab.id !== menuTab?.id && !tab.pinned)}
          onClick={() => {
            if (menuTab) {
              void requestCloseTabs(
                menuTabs.filter((tab) => tab.id !== menuTab.id && !tab.pinned).map((tab) => tab.id),
              );
            }
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <CloseIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Close other tabs</ListItemText>
        </MenuItem>
        <MenuItem
          disabled={menuTabIdsToRight.length === 0}
          onClick={() => {
            void requestCloseTabs(menuTabIdsToRight);
            setMenu(null);
          }}
        >
          <ListItemIcon>
            <CloseIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Close tabs to the right</ListItemText>
        </MenuItem>
        {menuServer && menuRexTabs > 1 ? (
          <MenuItem
            onClick={() => {
              if (menuTab) void closeRexSessionTabs(menuTab.id);
              setMenu(null);
            }}
          >
            <ListItemIcon>
              <LinkOffIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText secondary="The session keeps running">
              Detach all {menuRexTabs} tabs of this {serverName(menuServer)} session
            </ListItemText>
          </MenuItem>
        ) : null}
      </TerminalMenu>

      <Dialog open={!!renaming} onClose={() => setRenaming(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Rename tab</DialogTitle>
        <DialogContent>
          <TextField
            inputRef={renameInputRef}
            fullWidth
            value={renameValue}
            placeholder={renaming ? automaticTitle(renaming) : undefined}
            helperText={
              renaming?.autoTitle !== undefined ? 'Leave empty to go back to the name Muxus gives the tab.' : undefined
            }
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
            }}
            sx={{ mt: 0.5 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenaming(null)}>Cancel</Button>
          <Button variant="contained" disabled={!renameValue.trim() && renaming?.autoTitle === undefined} onClick={commitRename}>
            Rename
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
