import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ThemeProvider } from '@mui/material/styles';
import BrightnessAutoOutlinedIcon from '@mui/icons-material/BrightnessAutoOutlined';
import CheckIcon from '@mui/icons-material/Check';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import FolderOffOutlinedIcon from '@mui/icons-material/FolderOffOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import PushPinIcon from '@mui/icons-material/PushPin';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import ViewInArOutlinedIcon from '@mui/icons-material/ViewInArOutlined';
import {
  LOCAL_FILES_CONNECTION,
  localBrowserPath,
  localNativePath,
  type ForwardInfo,
} from '@muxus/shared';
import { useQueryClient } from '@tanstack/react-query';
import { connectionsQuery, tunnelsQuery, useAppInfo, useForwards } from '../api/queries.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { keepFocusOnPress } from '../components/keep-focus.js';
import { PanelResizeHandle } from '../components/PanelResizeHandle.js';
import { SessionSidebar } from '../components/SessionSidebar.js';
import {
  CARD_INSET,
  CARD_RADIUS,
  CONNECTOR_FILLET,
  RAIL_ITEM_GAP,
  RAIL_ITEM_INSET,
  RAIL_ITEM_INSET_PINNED,
  RAIL_ITEM_SIZE,
  RAIL_PADDING_BOTTOM,
  RAIL_PADDING_TOP,
  RAIL_PINNED_WIDTH,
  RAIL_WIDTH,
  railItemTop,
  railItemsOver,
} from '../components/sidebar/flow-geometry.js';
import { PanelHeader } from '../components/sidebar/PanelHeader.js';
import { SourceControlIcon } from '../components/source-control-icon.js';
import { useSourceControlCount, useSourceControlTabId } from '../components/source-control-status.js';
import { RailItem, type RailCarveEnd } from '../components/sidebar/RailItem.js';
import type { RailDrag } from '../canvas-drop.js';
import {
  clampEnvironmentsPanelWidth,
  DEFAULT_ENVIRONMENTS_PANEL_WIDTH,
  maxEnvironmentsPanelWidth,
  MIN_ENVIRONMENTS_PANEL_WIDTH,
} from '../environments-panel-width.js';
import { fileBrowserConnection, fileBrowserUnavailableReason } from '../file-browser.js';
import {
  loadEnvironmentsPanel,
  loadForwardingPanel,
  loadHostMonitorViewImpl,
  loadSessionHistoryDialog,
  loadSettingsDialog,
  loadSftpPanel,
  loadShortcutsDialog,
  loadSourceControlPanel,
} from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  maxSidebarWidth,
  MIN_SIDEBAR_WIDTH,
} from '../sidebar-width.js';
import { ENVIRONMENTS_PANEL_LABEL, HOSTS_PANEL_LABEL, SOURCE_CONTROL_PANEL_LABEL } from '../panel-names.js';
import { ALL_APP_THEMES, themeForMode, themeLabel, themePreference } from '../appearance.js';
import { usePrefsStore } from '../state/prefs.js';
import type { SftpPlace } from '../sftp-panel-state.js';
import { useTabsStore } from '../state/tabs.js';
import { tabTitle } from '../tab-titles.js';
import { useUiStore, type SidebarView } from '../state/ui.js';
import { sheetTheme } from '../theme.js';
import { openAppWindow } from '../window-management.js';

const SftpPanel = lazyReady(loadSftpPanel, (module) => module.SftpPanel);
const EnvironmentsPanel = lazyReady(loadEnvironmentsPanel, (module) => module.EnvironmentsPanel);
const SourceControlPanel = lazyReady(loadSourceControlPanel, (module) => module.SourceControlPanel);
const ForwardingPanel = lazyReady(loadForwardingPanel, (module) => module.ForwardingPanel);

/**
 * The panes stack their own parts up to 6 (a zoomed pane). The rail sits
 * above all of it, and so does a panel while it fills the window —
 * just below the rail, whose labels still open over it.
 */
const RAIL_Z_INDEX = 12;
const FULL_PANEL_Z_INDEX = 10;

// On desktop the panel and its rail selection should appear together on the first frame.
function sidebarMotion(value: string) {
  return window.muxusDesktop ? 'none' : value;
}

/** The rail's views, top to bottom. The connector finds its item by this order. */
const ALL_VIEWS: readonly SidebarView[] = ['hosts', 'files', 'source-control', 'environments', 'forwarding'];
const VIEWS_WITHOUT_SOURCE_CONTROL = ALL_VIEWS.filter((view) => view !== 'source-control');

/** The views on the rail: source control only while it is turned on. */
function useViewOrder(): readonly SidebarView[] {
  const sourceControl = usePrefsStore((state) => state.sourceControlEnabled);
  return sourceControl ? ALL_VIEWS : VIEWS_WITHOUT_SOURCE_CONTROL;
}

// `drag` determines what opens when the icon is dropped on a pane or the tab strip.
const VIEW_META: Record<SidebarView, { label: string; icon: ReactNode; preload?: () => void; drag: RailDrag }> = {
  hosts: { label: HOSTS_PANEL_LABEL, icon: <DnsOutlinedIcon />, drag: 'pane' },
  files: { label: 'File browser', icon: <FolderOutlinedIcon />, preload: () => void loadSftpPanel(), drag: 'files' },
  'source-control': {
    label: SOURCE_CONTROL_PANEL_LABEL,
    icon: <SourceControlIcon />,
    preload: () => void loadSourceControlPanel(),
    drag: 'git',
  },
  environments: {
    label: ENVIRONMENTS_PANEL_LABEL,
    icon: <ViewInArOutlinedIcon />,
    preload: () => void loadEnvironmentsPanel(),
    drag: 'workloads',
  },
  // Preloaded by the rail itself, together with the data the panel lists.
  forwarding: { label: 'Port forwarding', icon: <SwapHorizOutlinedIcon />, drag: 'ports' },
};

const APPEARANCE_ICONS = {
  light: <LightModeOutlinedIcon fontSize="small" />,
  os: <BrightnessAutoOutlinedIcon fontSize="small" />,
  dark: <DarkModeOutlinedIcon fontSize="small" />,
};

/**
 * The window sidebar: a rail of icons along the window edge and, beside it,
 * one panel at a time — hosts, the file browser, containers and VMs, or
 * port forwarding. The panel is a card that grows out of its rail icon, so the
 * two read as one shape; clicking the icon again closes it and leaves the rail.
 *
 * The rail and the panel's frame are siblings in the app row rather than
 * nested, so the resize handle's clamp still measures the whole window.
 */
export const Sidebar = memo(function Sidebar() {
  const sidebarWidth = usePrefsStore((state) => state.sidebarWidth);
  const environmentsWidth = usePrefsStore((state) => state.environmentsPanelWidth);
  const onRight = usePrefsStore((state) => state.sidebarPosition === 'right');
  const pinned = usePrefsStore((state) => state.sidebarRailPinned);
  const setPrefs = usePrefsStore((state) => state.set);
  const sidebarView = useUiStore((state) => state.sidebarView);
  const panelOpen = useUiStore((state) => state.sidebarPanelOpen);
  const frameRef = useRef<HTMLDivElement>(null);
  const [fullView, setFullView] = useState<SidebarView | null>(null);
  const viewOrder = useViewOrder();
  const sourceControlTabId = useSourceControlTabId(viewOrder.includes('source-control'));
  // A view taken off the rail leaves the hosts in its place.
  const view = viewOrder.includes(sidebarView) ? sidebarView : 'hosts';
  /** Source control is mounted once first shown, and keeps its folds behind the other views. */
  const [sourceControlOpened, setSourceControlOpened] = useState(false);
  if (panelOpen && view === 'source-control' && !sourceControlOpened) setSourceControlOpened(true);
  const side = onRight ? 'right' : 'left';
  const away = onRight ? 'left' : 'right';
  const railWidth = pinned ? RAIL_PINNED_WIDTH : RAIL_WIDTH;
  const full = panelOpen && view === fullView;
  const setFull = useCallback((fill: boolean) => setFullView(fill ? view : null), [view]);
  // The first rail item stands level with the card's top edge and runs
  // straight into it, so the card has no corner to round there.
  const joinedAtTop = panelOpen && viewOrder.indexOf(view) === 0;
  // Changing views or closing the panel always ends the overlay.
  useEffect(() => {
    if (!full) setFullView(null);
  }, [full]);

  // All panels but Workloads share one width, so switching between them never
  // reflows the terminals.
  const width = view === 'environments' ? environmentsWidth : sidebarWidth;

  const frame = (
    <Box
      ref={frameRef}
      data-sidebar-frame
      sx={{
        display: panelOpen ? 'flex' : 'none',
        // Unpositioned while a panel fills the window, so that what it holds
        // is laid out against the whole row. The frame itself keeps its place
        // and its width either way: the panes beside it are never resized.
        position: full ? 'static' : 'relative',
        width,
        minWidth: view === 'environments' ? MIN_ENVIRONMENTS_PANEL_WIDTH : undefined,
        maxWidth: view === 'environments' ? 'calc(100% - 560px)' : '45%',
        flexShrink: 0,
        height: '100%',
        boxSizing: 'border-box',
        bgcolor: 'sidebar',
        // The card's edge takes the place of the rail's, a pixel into it.
        [onRight ? 'mr' : 'ml']: '-1px',
      }}
      onKeyDown={(event) => {
        if (!full || event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        setFullView(null);
      }}
    >
      <Box
        data-sidebar-surface
        data-full={full ? 'true' : undefined}
        sx={{
          display: 'flex',
          boxSizing: 'border-box',
          bgcolor: 'sidebar',
          py: `${CARD_INSET}px`,
          [onRight ? 'pl' : 'pr']: `${CARD_INSET}px`,
          ...(full
            ? {
                // Over the panes rather than beside them, from the rail to the
                // far edge of the window.
                position: 'absolute',
                top: 0,
                bottom: 0,
                [side]: railWidth - 1,
                [away]: 0,
                zIndex: FULL_PANEL_Z_INDEX,
                // It grows out of the sidebar it was, rather than appearing.
                animation: sidebarMotion(`muxus-panel-fill-${side} 200ms cubic-bezier(0.2, 0, 0, 1)`),
                '--panel-width': `${width}px`,
                '@keyframes muxus-panel-fill-left': {
                  from: { clipPath: 'inset(0 calc(100% - var(--panel-width)) 0 0)' },
                  to: { clipPath: 'inset(0 0 0 0)' },
                },
                '@keyframes muxus-panel-fill-right': {
                  from: { clipPath: 'inset(0 0 0 calc(100% - var(--panel-width)))' },
                  to: { clipPath: 'inset(0 0 0 0)' },
                },
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
              }
            : { flex: 1, minWidth: 0 }),
        }}
      >
        <ThemeProvider theme={sheetTheme}>
          <Box
            sx={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              border: '1px solid',
              borderColor: 'sidebarEdge',
              borderRadius: `${CARD_RADIUS}px`,
              ...(joinedAtTop
                ? { [onRight ? 'borderTopRightRadius' : 'borderTopLeftRadius']: 0 }
                : {}),
              transition: sidebarMotion('border-radius 200ms cubic-bezier(0.4, 0, 0.2, 1)'),
              '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
              bgcolor: 'sidebar',
              // Fields in a panel are as dense as the rows under them.
              '& .MuiOutlinedInput-root.MuiInputBase-sizeSmall:not(.MuiInputBase-multiline)': {
                height: 30,
              },
            }}
          >
            <SidebarPanel view="hosts" shown={view === 'hosts'}>
              <SessionSidebar />
            </SidebarPanel>
            <SidebarPanel view="files" shown={view === 'files'}>
              <SidebarFileBrowser
                shown={panelOpen && view === 'files'}
                full={full && view === 'files'}
                onFullChange={setFull}
              />
            </SidebarPanel>
            {sourceControlOpened && viewOrder.includes('source-control') ? (
              <SidebarPanel view="source-control" shown={view === 'source-control'}>
                <ErrorBoundary label="The source control panel">
                  <SourceControlPanel tabId={sourceControlTabId} shown={panelOpen && view === 'source-control'} />
                </ErrorBoundary>
              </SidebarPanel>
            ) : null}
            {panelOpen && view === 'environments' ? (
              <SidebarPanel view="environments" shown>
                <ErrorBoundary label="The workloads panel">
                  <EnvironmentsPanel full={full} onFullChange={setFull} />
                </ErrorBoundary>
              </SidebarPanel>
            ) : null}
            {panelOpen && view === 'forwarding' ? (
              <SidebarPanel view="forwarding" shown>
                <ErrorBoundary label="The forwarding panel">
                  <ForwardingPanel />
                </ErrorBoundary>
              </SidebarPanel>
            ) : null}
          </Box>
        </ThemeProvider>
      </Box>
      {full ? null : view !== 'environments' ? (
        <PanelResizeHandle
          panelRef={frameRef}
          inside
          edge={onRight ? 'left' : 'right'}
          width={sidebarWidth}
          defaultWidth={DEFAULT_SIDEBAR_WIDTH}
          minWidth={MIN_SIDEBAR_WIDTH}
          maxWidth={maxSidebarWidth}
          clampWidth={clampSidebarWidth}
          onWidthChange={(nextSidebarWidth) => setPrefs({ sidebarWidth: nextSidebarWidth })}
          label="Resize sidebar"
        />
      ) : (
        <PanelResizeHandle
          panelRef={frameRef}
          inside
          edge={onRight ? 'left' : 'right'}
          width={environmentsWidth}
          defaultWidth={DEFAULT_ENVIRONMENTS_PANEL_WIDTH}
          minWidth={MIN_ENVIRONMENTS_PANEL_WIDTH}
          maxWidth={maxEnvironmentsPanelWidth}
          clampWidth={clampEnvironmentsPanelWidth}
          onWidthChange={(environmentsPanelWidth) => setPrefs({ environmentsPanelWidth })}
          label="Resize workloads panel"
        />
      )}
    </Box>
  );

  const rail = (
    <SidebarRail
      side={side}
      pinned={pinned}
      view={view}
      views={viewOrder}
      panelOpen={panelOpen}
      sourceControlTabId={sourceControlTabId}
    />
  );
  // The rail keeps the window edge on either side.
  return (
    <>
      {onRight ? null : rail}
      {frame}
      {onRight ? rail : null}
    </>
  );
});

/** A view stays mounted behind the others, so it is as it was left. */
function SidebarPanel({
  view,
  shown,
  children,
}: {
  view: SidebarView;
  shown: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      role="tabpanel"
      id={`sidebar-panel-${view}`}
      aria-labelledby={`sidebar-tab-${view}`}
      sx={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: shown ? 'flex' : 'none',
        flexDirection: 'column',
        // Coming to the front, a view settles in from the rail's side.
        animation: sidebarMotion('muxus-sidebar-view 180ms cubic-bezier(0.2, 0, 0, 1)'),
        '@keyframes muxus-sidebar-view': {
          from: { opacity: 0, transform: 'translateX(-6px)' },
          to: { opacity: 1, transform: 'none' },
        },
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      {children}
    </Box>
  );
}

/**
 * What the rail leaves out in a window too short for all of it, the first one
 * first. All but the pin are in the launcher or the settings as well.
 */
const RAIL_SPARE_ITEMS = ['pin', 'shortcuts', 'appearance', 'history', 'monitor'] as const;

function useRailItemsLeftOut(rail: RefObject<HTMLElement | null>, views: number): ReadonlySet<string> {
  const [height, setHeight] = useState(Infinity);
  // Before the first paint, or the items that go would flash up.
  useLayoutEffect(() => {
    const element = rail.current;
    if (!element) return;
    const measure = () => setHeight(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [rail]);
  // The settings are the one item beside the views that always stays.
  const over = railItemsOver(height, views + 1 + RAIL_SPARE_ITEMS.length);
  return useMemo(() => new Set(RAIL_SPARE_ITEMS.slice(0, over)), [over]);
}

function SidebarRail({
  side,
  pinned,
  view,
  views,
  panelOpen,
  sourceControlTabId,
}: {
  side: 'left' | 'right';
  pinned: boolean;
  view: SidebarView;
  views: readonly SidebarView[];
  panelOpen: boolean;
  sourceControlTabId?: string;
}) {
  const appearance = usePrefsStore((state) =>
    state.themeMode === 'os' ? null : themeForMode(state, state.themeMode),
  );
  const setPrefs = usePrefsStore((state) => state.set);
  const toggleSidebarView = useUiStore((state) => state.toggleSidebarView);
  const setSidebarView = useUiStore((state) => state.setSidebarView);
  const setHistoryOpen = useUiStore((state) => state.setHistoryOpen);
  const setShortcutsOpen = useUiStore((state) => state.setShortcutsOpen);
  const setSettingsOpen = useUiStore((state) => state.setSettingsOpen);
  const activeTab = useTabsStore((state) => state.tabs.find((tab) => tab.id === state.activeId));
  const openMonitor = useTabsStore((state) => state.openMonitor);
  const [appearanceMenu, setAppearanceMenu] = useState<HTMLElement | null>(null);
  const tabRefs = useRef(new Map<SidebarView, HTMLButtonElement>());
  const queryClient = useQueryClient();
  const { data: forwardsData } = useForwards();
  const forwards = forwardsData?.forwards ?? [];
  // The badge already follows the forwards; the panel also lists connections
  // and saved tunnels. Asked for on the way to the icon, they are there when
  // it opens.
  const preloadForwarding = () => {
    void loadForwardingPanel();
    void queryClient.prefetchQuery(connectionsQuery);
    void queryClient.prefetchQuery(tunnelsQuery);
  };
  const connectedView = panelOpen ? view : undefined;
  const changes = useSourceControlCount(
    sourceControlTabId,
    connectedView === 'source-control' || activeTab?.tool === 'git',
  );
  const railRef = useRef<HTMLElement>(null);
  const leftOut = useRailItemsLeftOut(railRef, views.length);
  const connectedIndex = connectedView ? views.indexOf(connectedView) : -1;
  /** A label carved beside the joined item ends flat on its edge instead of cutting into it. */
  const carveEnd = (neighbor: number): RailCarveEnd =>
    neighbor >= 0 && neighbor === connectedIndex ? 'flat' : 'shoulder';
  const tabViews = views;
  const rovingView = connectedView ?? tabViews[0];
  const away = side === 'left' ? 'right' : 'left';

  // Arrow keys move between the views and bring the one they land on to the front.
  const onTabKeyDown = (event: ReactKeyboardEvent, current: SidebarView) => {
    const index = tabViews.indexOf(current);
    const target =
      event.key === 'ArrowDown'
        ? tabViews[(index + 1) % tabViews.length]
        : event.key === 'ArrowUp'
          ? tabViews[(index - 1 + tabViews.length) % tabViews.length]
          : event.key === 'Home'
            ? tabViews[0]
            : event.key === 'End'
              ? tabViews[tabViews.length - 1]
              : undefined;
    if (!target) return;
    event.preventDefault();
    setSidebarView(target);
    tabRefs.current.get(target)?.focus();
  };

  return (
    <Box
      component="nav"
      ref={railRef}
      aria-label="Sidebar"
      data-sidebar-rail
      data-pinned={pinned}
      onMouseDown={keepFocusOnPress}
      sx={{
        width: pinned ? RAIL_PINNED_WIDTH : RAIL_WIDTH,
        flexShrink: 0,
        height: '100%',
        boxSizing: 'border-box',
        position: 'relative',
        // Above the panes and everything stacked in them, so an item's label
        // shown over a zoomed pane or a split is never cut off.
        zIndex: RAIL_Z_INDEX,
        display: 'flex',
        flexDirection: 'column',
        gap: `${RAIL_ITEM_GAP}px`,
        pt: `${RAIL_PADDING_TOP}px`,
        pb: `${RAIL_PADDING_BOTTOM}px`,
        bgcolor: 'sidebar',
        // The pixel the open panel's card draws its edge in. The rail has no
        // line of its own: it is part of the canvas the sheets sit on.
        backgroundClip: 'padding-box',
        [side === 'left' ? 'borderRight' : 'borderLeft']: '1px solid transparent',
      }}
    >
      <FlowConnector
        side={side}
        pinned={pinned}
        index={views.indexOf(view)}
        visible={panelOpen}
      />
      <Box role="tablist" aria-label="Sidebar views" aria-orientation="vertical" sx={{ display: 'contents' }}>
        {views.map((entry, index) => {
          const meta = VIEW_META[entry];
          let label = meta.label;
          let badge: ReactNode;
          if (entry === 'forwarding') {
            label = forwardingLabel(forwards);
            badge = <RailBadge count={forwards.length} color={interruptedForwards(forwards) ? 'warning' : 'success'} />;
          } else if (entry === 'source-control' && changes > 0) {
            label = `${meta.label} · ${changes} changed ${changes === 1 ? 'file' : 'files'}`;
            badge = <RailBadge count={changes} color="primary" />;
          }
          return (
            <RailItem
              key={entry}
              role="tab"
              id={`sidebar-tab-${entry}`}
              controls={`sidebar-panel-${entry}`}
              label={label}
              shortLabel={meta.label}
              icon={meta.icon}
              badge={badge}
              pinned={pinned}
              side={side}
              connected={connectedView === entry}
              // The first item stands at the top of the sheet beside the rail.
              above={index === 0 ? 'open' : carveEnd(index - 1)}
              below={carveEnd(index + 1)}
              tabIndex={rovingView === entry ? 0 : -1}
              buttonRef={(element: HTMLButtonElement | null) => {
                if (element) tabRefs.current.set(entry, element);
                else tabRefs.current.delete(entry);
              }}
              onKeyDown={(event) => onTabKeyDown(event, entry)}
              onIntent={entry === 'forwarding' ? preloadForwarding : meta.preload}
              onClick={() => toggleSidebarView(entry)}
              drag={meta.drag}
            />
          );
        })}
      </Box>
      {leftOut.has('monitor') ? null : (
        <RailItem
          label="Host monitor"
          icon={<MonitorHeartOutlinedIcon />}
          pinned={pinned}
          side={side}
          above={carveEnd(views.length - 1)}
          active={activeTab?.view === 'monitor'}
          onIntent={() => void loadHostMonitorViewImpl()}
          onClick={() => openMonitor()}
          drag="monitor"
        />
      )}
      <Box sx={{ flex: 1, minHeight: RAIL_ITEM_GAP }} />
      {leftOut.has('history') ? null : (
        <RailItem
          label="Session history"
          icon={<HistoryOutlinedIcon />}
          pinned={pinned}
          side={side}
          onIntent={() => void loadSessionHistoryDialog()}
          onClick={() => setHistoryOpen(true)}
        />
      )}
      {leftOut.has('appearance') ? null : (
        <RailItem
          label={`Appearance: ${appearance?.name ?? 'System'}`}
          shortLabel="Appearance"
          icon={APPEARANCE_ICONS[appearance?.mode ?? 'os']}
          pinned={pinned}
          side={side}
          hasPopup="menu"
          expanded={appearanceMenu ? true : undefined}
          // Lit while its menu is open, so the two read as one.
          active={!!appearanceMenu}
          onClick={(anchor) => setAppearanceMenu(anchor)}
        />
      )}
      {leftOut.has('shortcuts') ? null : (
        <RailItem
          label="Keyboard shortcuts"
          icon={<KeyboardOutlinedIcon />}
          pinned={pinned}
          side={side}
          onIntent={() => void loadShortcutsDialog()}
          onClick={() => setShortcutsOpen(true)}
        />
      )}
      <RailItem
        label="Settings"
        icon={<SettingsOutlinedIcon />}
        pinned={pinned}
        side={side}
        // The last one without the pin below it.
        below={leftOut.has('pin') ? 'open' : 'shoulder'}
        // Desktop settings load in their own renderer.
        onIntent={window.muxusDesktop ? undefined : () => void loadSettingsDialog()}
        onClick={() => setSettingsOpen(true)}
      />
      {leftOut.has('pin') ? null : (
        <RailItem
          label={pinned ? 'Unpin labels' : 'Pin labels'}
          icon={pinned ? <PushPinIcon /> : <PushPinOutlinedIcon />}
          pinned={pinned}
          side={side}
          // The last item stands at the bottom of the sheet beside the rail.
          below="open"
          pressed={pinned}
          onClick={() => setPrefs({ sidebarRailPinned: !pinned })}
        />
      )}
      <Menu
        open={!!appearanceMenu}
        anchorEl={appearanceMenu}
        onClose={() => setAppearanceMenu(null)}
        anchorOrigin={{ vertical: 'center', horizontal: away }}
        transformOrigin={{ vertical: 'center', horizontal: side }}
        // Just past the rail's edge, level with the item it belongs to.
        slotProps={{
          // The previews are wider than an icon.
          list: { 'aria-label': 'Appearance', sx: { '& .MuiListItemIcon-root': { mr: 1 } } },
          paper: { sx: { ml: side === 'left' ? '10px' : '-10px' } },
        }}
      >
        <MenuItem
          role="menuitemradio"
          aria-checked={!appearance}
          selected={!appearance}
          onClick={() => {
            setPrefs({ themeMode: 'os' });
            setAppearanceMenu(null);
          }}
        >
          <ListItemIcon>{APPEARANCE_ICONS.os}</ListItemIcon>
          <ListItemText>System</ListItemText>
          {!appearance && <CheckIcon fontSize="small" color="primary" />}
        </MenuItem>
        <Divider />
        {ALL_APP_THEMES.map((theme) => (
          <MenuItem
            key={theme.id}
            role="menuitemradio"
            aria-label={themeLabel(theme)}
            aria-checked={appearance === theme}
            selected={appearance === theme}
            onClick={() => {
              setPrefs({ themeMode: theme.mode, ...themePreference(theme) });
              setAppearanceMenu(null);
            }}
          >
            <ListItemIcon>
              <Box
                sx={{
                  display: 'grid', placeItems: 'center', width: 24, height: 24,
                  bgcolor: theme.sheet, color: theme.primary, borderRadius: 0.75,
                  border: 1, borderColor: theme.sidebarEdge,
                  '& svg': { fontSize: 16 },
                }}
              >
                {APPEARANCE_ICONS[theme.mode]}
              </Box>
            </ListItemIcon>
            <ListItemText sx={{ minWidth: 100 }}>{theme.name}</ListItemText>
            {appearance === theme && <CheckIcon fontSize="small" color="primary" />}
          </MenuItem>
        ))}
        <Divider />
        <MenuItem
          onClick={() => {
            setAppearanceMenu(null);
            useUiStore.getState().openSettings({ section: 'appearance' });
          }}
        >
          <ListItemIcon><SettingsOutlinedIcon fontSize="small" /></ListItemIcon>
          <ListItemText>Theme settings…</ListItemText>
        </MenuItem>
      </Menu>
    </Box>
  );
}

/**
 * The tab the open panel grows out of: the active item's row in the card's
 * color, joined to the card by two concave corners. The first item has only
 * the lower one: it stands at the card's top edge, which is its own. It moves
 * by a transform, so switching views slides it along the rail without laying
 * anything out.
 */
function FlowConnector({
  side,
  pinned,
  index,
  visible,
}: {
  side: 'left' | 'right';
  pinned: boolean;
  index: number;
  visible: boolean;
}) {
  const inset = pinned ? RAIL_ITEM_INSET_PINNED : RAIL_ITEM_INSET;
  const first = index <= 0;
  const top = railItemTop(Math.max(index, 0)) - RAIL_PADDING_TOP - CONNECTOR_FILLET;
  // Where the item's top edge goes from the rail to the card: straight on
  // into the card's top edge, or up into its side by a concave corner.
  const upper = first ? '' : 'A10 10 0 0 0 10 .5';
  return (
    // Nothing of the connector shows above or below the card: sliding away
    // from the top, its upper corner comes out from under the card's edge.
    <Box
      aria-hidden
      sx={{
        position: 'absolute',
        top: CARD_INSET,
        bottom: CARD_INSET,
        left: 0,
        right: 0,
        clipPath: 'inset(0 -2px)',
        pointerEvents: 'none',
        zIndex: 0,
      }}
    >
      <Box
        data-sidebar-connector
        sx={{
          position: 'absolute',
          top: RAIL_PADDING_TOP - CARD_INSET,
          [side]: inset,
          // Half a pixel past the rail's edge, where the card's hairline is centered.
          width: (pinned ? RAIL_PINNED_WIDTH : RAIL_WIDTH) + 1.5 - inset,
          height: RAIL_ITEM_SIZE + 2 * CONNECTOR_FILLET,
          color: 'sidebarEdge',
          opacity: visible ? 1 : 0,
          transform: `translateY(${top}px)${side === 'right' ? ' scaleX(-1)' : ''}`,
          transition: sidebarMotion('transform 260ms cubic-bezier(0.4, 0, 0.2, 1), opacity 160ms ease'),
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          '& [data-fill]': { fill: (theme) => theme.palette.sidebarSheet },
        }}
      >
        <Box
          sx={{
            position: 'absolute',
            left: 0,
            right: 12,
            top: CONNECTOR_FILLET,
            height: RAIL_ITEM_SIZE,
            boxSizing: 'border-box',
            bgcolor: 'sidebarSheet',
            border: '1px solid currentColor',
            borderRight: 0,
            borderRadius: '9px 0 0 9px',
          }}
        />
        <svg
          width="12"
          height="56"
          viewBox="0 0 12 56"
          fill="none"
          style={{ position: 'absolute', right: 0, top: 0, display: 'block', overflow: 'visible' }}
        >
          <path data-fill d={`M0 10.5${upper}H12V55.5H10A10 10 0 0 0 0 45.5Z`} />
          <path
            d={`M0 10.5${first ? 'H12' : upper}M10 55.5A10 10 0 0 0 0 45.5`}
            stroke="currentColor"
          />
        </svg>
      </Box>
    </Box>
  );
}

function countForwards(forwards: readonly ForwardInfo[], status: ForwardInfo['status']): number {
  return forwards.filter((forward) => forward.status === status).length;
}

/** Tunnels whose connection dropped, or that could not start on their own. */
function interruptedForwards(forwards: readonly ForwardInfo[]): number {
  return countForwards(forwards, 'reconnecting') + countForwards(forwards, 'error');
}

function forwardingLabel(forwards: readonly ForwardInfo[]): string {
  const active = countForwards(forwards, 'active');
  const starting = countForwards(forwards, 'starting');
  const interrupted = interruptedForwards(forwards);
  const summary = [
    active ? `${active} active` : '',
    starting ? `${starting} starting` : '',
    interrupted ? `${interrupted} interrupted` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return summary ? `Port forwarding · ${summary}` : 'Port forwarding';
}

function RailBadge({ count, color }: { count: number; color: 'primary' | 'warning' | 'success' }) {
  if (count === 0) return null;
  return (
    <Box
      component="span"
      aria-hidden
      sx={(theme) => ({
        position: 'absolute',
        top: 2,
        right: 1,
        minWidth: 14,
        height: 14,
        px: '3px',
        boxSizing: 'border-box',
        borderRadius: '7px',
        bgcolor: theme.palette[color].main,
        color: theme.palette.getContrastText(theme.palette[color].main),
        fontSize: 9,
        fontWeight: 600,
        lineHeight: '14px',
        textAlign: 'center',
        fontVariantNumeric: 'tabular-nums',
      })}
    >
      {count > 99 ? '99+' : count}
    </Box>
  );
}

/**
 * The active session's files. Behind another view the browser stays on the
 * session it last showed, so the folder it was in survives a look at the
 * hosts.
 */
function SidebarFileBrowser({
  shown,
  full,
  onFullChange,
}: {
  shown: boolean;
  /** Spread over the panes instead of keeping to the sidebar's width. */
  full: boolean;
  onFullChange: (full: boolean) => void;
}) {
  const activeId = useTabsStore((state) => state.activeId);
  // Nothing is listed until the view has been opened at least once.
  const [heldId, setHeldId] = useState(shown ? activeId : undefined);
  if (shown && heldId !== activeId) setHeldId(activeId);
  const tabId = shown ? activeId : heldId;
  const tab = useTabsStore((state) => state.tabs.find((candidate) => candidate.id === tabId));
  const updateTab = useTabsStore((state) => state.update);
  const openEditor = useTabsStore((state) => state.openEditor);
  const keepPlace = useCallback(
    (sftpPlace: SftpPlace) => {
      if (tabId) updateTab(tabId, { sftpPlace });
    },
    [tabId, updateTab],
  );
  const windowsFiles = useAppInfo().data?.platform === 'win32';
  const connId = fileBrowserConnection(tab);
  const available = connId !== undefined;
  // A tab without files has nothing to fill the window with, and its
  // placeholder would only hide the tab that is in front.
  useEffect(() => {
    if (full && !available) onFullChange(false);
  }, [full, available, onFullChange]);

  if (heldId === undefined) return null;
  if (!tab || connId === undefined) {
    return (
      <Stack sx={{ flex: 1, minHeight: 0 }}>
        <PanelHeader icon={<FolderOpenOutlinedIcon />} title="File browser" />
        <Stack spacing={1.5} sx={{ alignItems: 'center', p: 3, pt: 5, textAlign: 'center' }}>
          <FolderOffOutlinedIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
          <Typography variant="body2" color="textSecondary">
            {fileBrowserUnavailableReason(tab)}
          </Typography>
        </Stack>
      </Stack>
    );
  }
  // A local session's files are this computer's, which names its paths its own way.
  const local = connId === LOCAL_FILES_CONNECTION;
  const terminalPath =
    local && tab.terminalCwd ? localBrowserPath(tab.terminalCwd, windowsFiles) : tab.terminalCwd;
  return (
    <ErrorBoundary label="The file browser">
      <SftpPanel
        connId={connId}
        tabId={tab.id}
        inSidebar
        shown={shown}
        hostLabel={tabTitle(tab)}
        place={tab.sftpPlace}
        onPlaceChange={keepPlace}
        terminalPath={terminalPath}
        followTerminalFolder={tab.sftpFollowTerminal !== false && !tab.systemOpenSsh}
        followTerminalFolderUnavailable={tab.systemOpenSsh === true}
        onFollowTerminalFolderChange={(sftpFollowTerminal) =>
          updateTab(tab.id, { sftpFollowTerminal })
        }
        full={full}
        onFullChange={onFullChange}
        onOpenFile={(path, preview) => {
          // The file opens in the session's tab, which the files would cover.
          onFullChange(false);
          openEditor(tab.id, local ? (localNativePath(path, windowsFiles) ?? path) : path, preview);
        }}
        onOpenInNewWindow={(path) =>
          openAppWindow({ kind: 'sftp', connId, title: tabTitle(tab), path })
        }
      />
    </ErrorBoundary>
  );
}
