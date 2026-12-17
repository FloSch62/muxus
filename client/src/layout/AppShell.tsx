import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import Box from '@mui/material/Box';
import { alpha } from '@mui/material/styles';
import {
  isDesktopProfile,
  isManagementProfile,
  isTerminalProfile,
  isWebProfile,
} from '@muxus/shared';
import { paneFocusOpacity, usePrefsStore } from '../state/prefs.js';
import { multiExecPaneIds, useMultiExecStore } from '../state/multi-exec.js';
import {
  isKeptTab,
  stripFront,
  useTabsStore,
  tabsInOrder,
  type PaneLeaf,
  type PaneNode,
  type TerminalTab,
} from '../state/tabs.js';
import { activeTabTransfer, endTabDrag, readTabTransfer } from '../tab-drag.js';
import { tabLabels, type TabLabel } from '../state/tab-groups.js';
import {
  aimCanvasDrop, canvasDrag, canvasZoneAt, dropOnCanvas, endRailDrag, keptRect, type CanvasAim,
} from '../canvas-drop.js';
import { useListedHosts } from '../components/sidebar/useAllManagedHosts.js';
import { tabTitle } from '../tab-titles.js';
import {
  KEPT_SPLIT,
  flattenPaneLayout,
  panesInView,
  updateSplitRatio,
  type DropZone,
  type LayoutRect,
  type SplitNode,
} from '../state/workspace-layout.js';
import { usePaneSurfaceStore } from '../state/pane-surface.js';
import { useUiStore } from '../state/ui.js';
import {
  useWorkspacePersistence,
  type WorkspaceInitialSelection,
} from '../workspace-persistence.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { CommandLineLaunchHandler } from '../components/CommandLineLaunchHandler.js';
import { ActionBar } from '../components/ActionBar.js';
import { StatusBar } from '../components/StatusBar.js';
import { EmptyPane } from '../components/EmptyPane.js';
import { KeepSideIcon, PaneHeading } from '../components/GroupControls.js';
import { ToolPane } from '../components/ToolPane.js';
import { TabStrip } from '../components/TabStrip.js';
import { tabLinksSx } from '../components/tab-style.js';
import { TerminalView, useDefaultTerminalBackground } from '../components/TerminalView.js';
import { RemoteDesktopView } from '../components/RemoteDesktopView.js';
import { ManagementView } from '../components/ManagementView.js';
import { WebPageView } from '../components/WebPageView.js';
import { HostMonitorView } from '../components/HostMonitorView.js';
import { HostsView } from '../components/hosts/HostsView.js';
import { useForwardingRefresh } from '../forwarding-refresh.js';
import { loadRemoteEditorWorkspace } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import { useEnvironmentDiscovery } from '../components/environments/useEnvironmentDiscovery.js';
import { layout, sheet } from '../theme.js';
import { Sidebar } from './Sidebar.js';
import { TopBar } from './TopBar.js';

const RemoteEditorWorkspace = lazyReady(loadRemoteEditorWorkspace, (module) => module.RemoteEditorWorkspace);

/** App chrome over a stable, resizable pane canvas. Hidden tabs stay mounted. */
export function AppShell({
  persistWorkspace = true,
  initialWorkspace,
}: {
  persistWorkspace?: boolean;
  initialWorkspace?: WorkspaceInitialSelection;
}) {
  const groupTabs = usePrefsStore((state) => state.groupTabs);
  useLayoutEffect(() => useTabsStore.getState().setGrouped(groupTabs), [groupTabs]);
  useWorkspacePersistence(persistWorkspace, initialWorkspace);
  useEnvironmentDiscovery();
  useForwardingRefresh();
  const sidebarCollapsed = usePrefsStore((state) => state.sidebarCollapsed);
  const sidebarOnRight = usePrefsStore((state) => state.sidebarPosition === 'right');
  const commandBarAtBottom = usePrefsStore((state) => state.commandBarPosition === 'bottom');
  const tabs = useTabsStore((state) => state.tabs);
  const root = useTabsStore((state) => state.root);
  const activePaneId = useTabsStore((state) => state.activePaneId);
  const zoomedPaneId = useTabsStore((state) => state.zoomedPaneId);
  const focusMode = useUiStore((state) => state.focusMode);
  const sidebarPanelOpen = useUiStore((state) => state.sidebarPanelOpen);
  const setHostEditor = useUiStore((state) => state.setHostEditor);
  const showSidebar = !focusMode && !sidebarCollapsed;
  // The sidebar brings the gap on its own side; the panes keep it on the others.
  const gapLeft = focusMode || (showSidebar && !sidebarOnRight) ? 0 : sheet.gap;
  const gapRight = focusMode || (showSidebar && sidebarOnRight) ? 0 : sheet.gap;
  // With the sidebar's panel closed the panes stand where its card would: a
  // pixel into the rail, so a label carved out of the rail meets their edge.
  const besideRail = showSidebar && !sidebarPanelOpen ? '-1px' : 0;

  return (
    <Box
      data-focus-mode={focusMode ? 'true' : 'false'}
      sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'sidebar' }}
    >
      <CommandLineLaunchHandler />
      <PaneExitDrop />
      <TopBar />
      {focusMode || commandBarAtBottom ? null : <ActionBar position="top" />}
      {/* A sidebar panel can fill this row without resizing the panes. */}
      <Box sx={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
        {showSidebar && !sidebarOnRight ? <Sidebar /> : null}
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            boxSizing: 'border-box',
            // Level with the sidebar's panel at the top and the bottom.
            py: `${focusMode ? 0 : sheet.gap}px`,
            pl: `${gapLeft}px`,
            pr: `${gapRight}px`,
            [sidebarOnRight ? 'mr' : 'ml']: besideRail,
          }}
        >
          <PaneCanvas
            root={root}
            tabs={tabs}
            activePaneId={activePaneId}
            zoomedPaneId={zoomedPaneId}
            hideChrome={focusMode}
            onAddHost={() => setHostEditor({ mode: 'new' })}
          />
        </Box>
        {showSidebar && sidebarOnRight ? <Sidebar /> : null}
      </Box>
      {focusMode || !commandBarAtBottom ? null : <ActionBar position="bottom" />}
      {focusMode ? null : <StatusBar />}
    </Box>
  );
}

/** Dropping a heading outside the layout removes that pane but keeps its tab. */
function PaneExitDrop() {
  const hint = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const badge = hint.current!;
    let heading: string | undefined;
    const start = (event: DragEvent) => {
      heading = (event.target as Element).closest<HTMLElement>('[data-muxus-pane-heading]')?.dataset.muxusPaneHeading;
    };
    const outside = (event: DragEvent) => {
      if (!heading || (event.target as Element).closest('[data-muxus-canvas], [role="tablist"]')) return;
      const local = activeTabTransfer();
      return local?.tabId === heading ? local : undefined;
    };
    const hide = () => { badge.style.display = 'none'; };
    const over = (event: DragEvent) => {
      if (!heading) return;
      if (!event.dataTransfer || !outside(event)) return hide();
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      badge.style.display = 'block';
      badge.style.left = Math.max(4, Math.min(event.clientX + 14, window.innerWidth - badge.offsetWidth - 4)) + 'px';
      badge.style.top = (event.clientY < 48 ? event.clientY + 18 : event.clientY - 42) + 'px';
    };
    const leave = (event: DragEvent) => { if (!event.relatedTarget) hide(); };
    const end = () => { heading = undefined; hide(); };
    const drop = (event: DragEvent) => {
      const local = outside(event);
      end();
      if (!local || !event.dataTransfer || readTabTransfer(event.dataTransfer) !== local.transferId) return;
      event.preventDefault();
      useTabsStore.getState().separateTab(local.tabId);
      endTabDrag(local.transferId);
      void import('../tab-transfer.js').then((module) => module.finishLocalTabTransfer(local.transferId));
    };
    window.addEventListener('dragstart', start, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    window.addEventListener('dragend', end, true);
    return () => {
      window.removeEventListener('dragstart', start, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('dragend', end, true);
    };
  }, []);
  return (
    <Box ref={hint} sx={{
      display: 'none', position: 'fixed', pointerEvents: 'none', zIndex: 'tooltip', px: 1.25, py: 0.75,
      fontSize: 13, fontWeight: 550, color: 'primary.contrastText', bgcolor: 'primary.main', borderRadius: '6px', boxShadow: 3,
    }}>
      Remove from split · Keep tab open
    </Box>
  );
}

/**
 * Panes, tab contents and dividers are siblings in one absolutely positioned
 * layer, each keyed by its own id. Reshaping the tree — splitting, closing a
 * pane, sending a tab to another pane — only moves boxes, so terminals are
 * never unmounted and live sessions survive every layout change.
 */
function PaneCanvas({
  root,
  tabs,
  activePaneId,
  zoomedPaneId,
  hideChrome,
  onAddHost,
}: {
  root: PaneNode;
  tabs: TerminalTab[];
  activePaneId: string;
  zoomedPaneId: string | null;
  hideChrome: boolean;
  onAddHost: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef(new Map<string, HTMLDivElement>());
  const tabRefs = useRef(new Map<string, HTMLDivElement>());
  const dividerRefs = useRef(new Map<string, HTMLHRElement>());
  const focusPane = useTabsStore((state) => state.focusPane);
  const resizeSplit = useTabsStore((state) => state.resizeSplit);
  const activateEditor = useTabsStore((state) => state.activateEditor);
  const closeEditor = useTabsStore((state) => state.closeEditor);
  const keepEditor = useTabsStore((state) => state.keepEditor);
  const showTerminal = useTabsStore((state) => state.showTerminal);
  const tabNumberVisibility = usePrefsStore((state) => state.tabNumberVisibility);
  const activePaneBorder = usePrefsStore((state) => state.activePaneBorder);
  const dimInactivePanes = usePrefsStore((state) => state.dimInactivePanes);
  const inactivePaneDimStrength = usePrefsStore((state) => state.inactivePaneDimStrength);
  const multiExecTargetIds = useMultiExecStore((state) => state.selectedIds);
  const { panes, dividers } = useMemo(() => flattenPaneLayout(root), [root]);
  const groups = useTabsStore((state) => state.groups);
  const headers = useTabsStore((state) => state.groupHeaders);
  const layouts = useTabsStore((state) => state.layouts);
  const stage = useTabsStore((state) => state.stage);
  const kept = useTabsStore((state) => state.kept);
  const grouped = !!groups;
  // A side kept in view has a row of tabs of its own. The panes of the strip are named among themselves.
  const keptPaneId = grouped && kept ? kept.pane.id : undefined;
  const showHeading = grouped && panes.length - (keptPaneId ? 1 : 0) > 1 && !zoomedPaneId;
  const headerHeight = grouped ? (showHeading ? 30 : 0) : layout.tabStripHeight;
  const showStrip = grouped && tabs.length > 0 && !hideChrome;
  // Its pane reaches up beside the strip, where its own row of tabs stands.
  const raisedPaneId = showStrip ? keptPaneId : undefined;
  // The strip marks the tab its own side shows, also while the kept side has the focus.
  const stripFrontId = useTabsStore(stripFront);
  const stripPaneId = tabs.find((tab) => tab.id === stripFrontId)?.paneId ?? activePaneId;
  const paneById = useMemo(
    () => new Map(panes.map((entry) => [entry.pane.id, entry.pane])),
    [panes],
  );
  const occupiedPaneIds = useMemo(() => new Set(tabs.map((tab) => tab.paneId)), [tabs]);
  const highlightedPaneIds = useMemo(() => {
    const paneIds = multiExecPaneIds(
      panes.map(({ pane }) => pane),
      multiExecTargetIds,
    );
    paneIds.add(activePaneId);
    return paneIds;
  }, [activePaneId, multiExecTargetIds, panes]);
  const labels = useMemo(
    () => tabLabels(tabsInOrder(root, tabs, groups, headers, kept), layouts, stage),
    [root, tabs, groups, headers, kept, layouts, stage],
  );

  /** Position every box from a pane tree — the live one, or a drag preview. */
  const applyLayout = useCallback(
    (node: PaneNode) => {
      const flat = flattenPaneLayout(node);
      const rects = new Map(flat.panes.map((entry) => [entry.pane.id, entry.rect]));
      const keptSide = keptPaneId ? rects.get(keptPaneId) : undefined;
      // A zoomed pane fills the canvas, or what a side kept in view leaves of it.
      const zoomRect = restOfCanvas(keptSide);
      /** Where a pane stands, and the gap it leaves toward what is beside it. */
      const place = (paneId: string, rect: LayoutRect) => {
        const within = paneId === zoomedPaneId ? zoomRect : rect;
        const gutter = hideChrome ? NO_INSETS : gutterInsets(within);
        return { rect: within, gutter: paneId === raisedPaneId ? { ...gutter, top: -layout.tabStripHeight } : gutter };
      };
      for (const [paneId, element] of paneRefs.current) {
        const rect = rects.get(paneId);
        if (!rect) continue;
        const { rect: within, gutter } = place(paneId, rect);
        positionBox(element, within, paneId === zoomedPaneId, gutter);
      }
      for (const [, element] of tabRefs.current) {
        const paneId = element.dataset.paneId;
        const rect = paneId ? rects.get(paneId) : undefined;
        if (!paneId || !rect) continue;
        const { rect: within, gutter } = place(paneId, rect);
        // What a tab's content keeps clear inside its pane: the sheet's hairline
        // and the tab strip under it. Without chrome a pane is its content, edge
        // to edge.
        const header = paneId === keptPaneId ? layout.tabStripHeight : headerHeight;
        const frame: Insets = hideChrome ? NO_INSETS : { top: 1 + header, right: 1, bottom: 1, left: 1 };
        positionBox(element, within, paneId === zoomedPaneId, addInsets(gutter, frame));
      }
      for (const divider of flat.dividers) {
        const element = dividerRefs.current.get(divider.splitId);
        if (element) positionDivider(element, divider.direction, divider.bounds, divider.ratio);
      }
      // The strip stands over the side it drives, level with the kept side's own tabs.
      const strip = stripRef.current;
      if (strip) {
        const raised = raisedPaneId ? rects.get(raisedPaneId) : undefined;
        const room = raised ? `calc(${raised.width * 100}% + ${HALF_GAP}px)` : '';
        const first = !!raised && raised.x <= EDGE_EPSILON;
        strip.style.marginLeft = first ? room : '';
        strip.style.marginRight = raised && !first ? room : '';
      }
    },
    [hideChrome, zoomedPaneId, headerHeight, keptPaneId, raisedPaneId],
  );

  useLayoutEffect(() => {
    applyLayout(root);
  }, [applyLayout, root, tabs]);
  const outlineHighlighted = activePaneBorder && panesInView(root, zoomedPaneId).length > 1;

  // Whatever is dragged over the canvas lands by one set of rules: a side of a
  // pane, the pane's own place, or a side of the whole window. The place is
  // drawn as the room it would take.
  const [aim, setAim] = useState<CanvasAim | null>(null);
  const allHosts = useListedHosts();
  const allHostsRef = useRef(allHosts);
  allHostsRef.current = allHosts;
  const aimAt = (event: ReactDragEvent<HTMLElement>) => {
    const container = containerRef.current;
    const drag = canvasDrag(event.dataTransfer);
    // A strip takes what is dropped on it by its own rules.
    if (!container || !drag || (event.target as HTMLElement).closest('[role="tablist"]')) return undefined;
    const box = container.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return undefined;
    // A side of the window offered to keep a tab on is a place of its own.
    const offered = (event.target as HTMLElement).closest<HTMLElement>('[data-muxus-keep]')?.dataset.muxusKeep;
    // Keep a narrow band at the very top for a full-width row. The rest of a
    // heading is a large swap target, even on panes along the canvas border.
    const heading = (drag.kind === 'tab' || drag.kind === 'external') && event.clientY - box.top > sheet.gap
      ? (event.target as HTMLElement).closest<HTMLElement>('[data-muxus-pane-heading]')?.dataset.paneId
      : undefined;
    const zone: DropZone | undefined = offered === 'left' || offered === 'right'
      ? { kind: 'kept', side: offered, rect: keptRect({ side: offered, share: kept?.share ?? 0.5 }) }
      : canvasZoneAt(
          { root, kept: grouped ? kept : null, zoomedPaneId },
          (event.clientX - box.left) / box.width,
          (event.clientY - box.top) / box.height,
          grouped ? { x: EDGE_BAND / box.width, y: EDGE_BAND / box.height } : undefined,
          heading,
        );
    const found = aimCanvasDrop(drag, zone);
    return found && { drag, aim: found };
  };
  // While a tab is in the air, the sides of the window it can be kept on are offered.
  const [draggedTab, setDraggedTab] = useState<string | null>(null);
  useEffect(() => {
    const start = () => requestAnimationFrame(() => setDraggedTab(activeTabTransfer()?.tabId ?? null));
    // After the drop is handled: taking the offered sides away any sooner
    // would remove the very element the tab is being dropped on.
    const clear = () => setTimeout(() => setDraggedTab(null));
    window.addEventListener('dragstart', start, true);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragstart', start, true);
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, []);
  const keepSides: ('left' | 'right')[] = !grouped || !draggedTab || zoomedPaneId || hideChrome
    ? []
    : !kept
      ? ['left', 'right']
      // A side is kept already: its own tab can take it across the window.
      : isKeptTab({ kept, tabs }, draggedTab) ? [kept.side === 'left' ? 'right' : 'left'] : [];
  const aiming = !!aim;
  useEffect(() => {
    if (!aiming) return undefined;
    // A drag that ends anywhere else leaves no highlight behind.
    const clear = () => setAim(null);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('drop', clear, true);
    };
  }, [aiming]);

  return (
    <Box
      className={`muxus-tab-numbers-${tabNumberVisibility}`}
      sx={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        ...tabLinksSx(labels),
      }}
    >
      {showStrip && (
        <Box ref={stripRef} sx={{ flexShrink: 0, minWidth: 0 }}>
          <TabStrip paneId={stripPaneId} labels={labels} focused zoomed={!!zoomedPaneId} />
        </Box>
      )}
      <Box
        ref={containerRef}
        data-muxus-canvas=""
        // The pane of a kept side reaches up beside the strip. The window still clips it.
        sx={{ flex: 1, minHeight: 0, position: 'relative', overflow: raisedPaneId ? 'visible' : 'hidden' }}
        // Ahead of what the panes show: a terminal has drag handlers of its own.
        onDragOverCapture={(event) => {
          const found = aimAt(event);
          if (!found) {
            setAim(null);
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = found.aim.effect;
          setAim((current) => (current && sameAim(current, found.aim) ? current : found.aim));
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAim(null);
        }}
        onDropCapture={(event) => {
          const found = aimAt(event);
          setAim(null);
          if (!found) return;
          const { drag } = found;
          // A tab's payload is readable only now: make sure it is the tab that was aimed.
          if (drag.kind === 'tab' && readTabTransfer(event.dataTransfer) !== drag.transferId) return;
          event.preventDefault();
          event.stopPropagation();
          dropOnCanvas(drag, found.aim.zone, allHostsRef.current);
          if (drag.kind === 'rail') endRailDrag();
          if (drag.kind !== 'tab') return;
          endTabDrag(drag.transferId);
          void import('../tab-transfer.js').then((module) => module.finishLocalTabTransfer(drag.transferId));
        }}
      >
      {panes.map(({ pane }) => (
        <PaneChrome
          key={pane.id}
          pane={pane}
          grouped={grouped}
          kept={pane.id === keptPaneId}
          heading={showHeading && pane.id !== keptPaneId ? tabs.find((tab) => tab.id === pane.activeTabId) : undefined}
          labels={labels}
          empty={!occupiedPaneIds.has(pane.id)}
          focused={pane.id === activePaneId}
          outlined={outlineHighlighted && highlightedPaneIds.has(pane.id)}
          hideChrome={hideChrome}
          opacity={paneFocusOpacity(
            highlightedPaneIds.has(pane.id),
            dimInactivePanes,
            inactivePaneDimStrength,
          )}
          zoomed={pane.id === zoomedPaneId}
          onAddHost={onAddHost}
          register={(element) => registerBox(paneRefs.current, pane.id, element)}
        />
      ))}
      {tabs.map((tab) => {
        const pane = paneById.get(tab.paneId);
        // A side kept in view stays beside a pane that fills the rest of the canvas.
        const visible = pane?.activeTabId === tab.id &&
          (!zoomedPaneId || tab.paneId === zoomedPaneId || tab.paneId === keptPaneId);
        const editorShown = !!tab.activeEditorPath && !tab.terminalShown;
        // A kept side's tabs stand above its sheet, and a lone pane has no heading.
        const upper = tab.paneId === keptPaneId || headerHeight === 0 ? INNER_RADIUS : 0;
        return (
          <Box
            key={tab.id}
            id={`tab-panel-${tab.id}`}
            ref={(element: HTMLDivElement | null) => registerBox(tabRefs.current, tab.id, element)}
            data-pane-id={tab.paneId}
            data-pane-focused={tab.paneId === activePaneId ? 'true' : 'false'}
            data-pane-highlighted={highlightedPaneIds.has(tab.paneId) ? 'true' : 'false'}
            onPointerDown={() => focusPane(tab.paneId)}
            sx={{
              position: 'absolute',
              minWidth: 0,
              minHeight: 0,
              overflow: 'hidden',
              // Inside the sheet's hairline, cut to its lower corners, and to
              // its upper ones where nothing of the sheet lies above the content.
              borderRadius: hideChrome ? 0 : `${upper}px ${upper}px ${INNER_RADIUS}px ${INNER_RADIUS}px`,
              display: visible ? 'flex' : 'none',
              opacity: paneFocusOpacity(
                highlightedPaneIds.has(tab.paneId),
                dimInactivePanes,
                inactivePaneDimStrength,
              ),
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0, position: 'relative' }}>
              {tab.profile && tab.tool === 'new' ? (
                <ErrorBoundary label="This pane">
                  <EmptyPane onAddHost={onAddHost} pending={tab} />
                </ErrorBoundary>
              ) : tab.profile && isDesktopProfile(tab.profile) ? (
                <ErrorBoundary label="This remote desktop">
                  <RemoteDesktopView
                    tab={tab}
                    profile={tab.profile}
                    active={visible && tab.paneId === activePaneId}
                  />
                </ErrorBoundary>
              ) : tab.profile && isManagementProfile(tab.profile) ? (
                <ErrorBoundary label="This management session">
                  <ManagementView
                    tab={tab}
                    profile={tab.profile}
                    active={visible && tab.paneId === activePaneId}
                  />
                </ErrorBoundary>
              ) : tab.profile && isWebProfile(tab.profile) ? (
                <ErrorBoundary label="This page">
                  <WebPageView
                    tab={tab}
                    profile={tab.profile}
                    active={visible && tab.paneId === activePaneId}
                  />
                </ErrorBoundary>
              ) : tab.profile ? (
                <ErrorBoundary label="This terminal">
                  <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                    {/* Open files keep their strip above the terminal. The slot
                        is stable, so opening one never remounts the terminal. */}
                    {tab.editorPaths.length > 0 && (
                      <Box sx={{ flex: editorShown ? 1 : 'none', minHeight: 0 }}>
                        <Suspense fallback={null}>
                          <RemoteEditorWorkspace
                            tabId={tab.id}
                            sourceKind={tab.profile.kind === 'local' ? 'local' : 'sftp'}
                            connId={tab.connId}
                            hostLabel={tab.tool ? tab.title : tabTitle(tab)}
                            paneLabel={tab.tool && tabTitle(tab)}
                            paths={tab.editorPaths}
                            activePath={tab.activeEditorPath}
                            position={tab.editorPosition}
                            previewPath={tab.previewEditorPath}
                            onKeep={(path) => keepEditor(tab.id, path)}
                            active={visible && tab.paneId === activePaneId && editorShown}
                            terminalShown={!editorShown}
                            onActivate={(path) => activateEditor(tab.id, path)}
                            onClose={(path) => closeEditor(tab.id, path)}
                            onShowTerminal={() => showTerminal(tab.id)}
                          />
                        </Suspense>
                      </Box>
                    )}
                    <Box sx={{ flex: 1, minHeight: 0, display: editorShown ? 'none' : 'block' }}>
                      {tab.tool ? <ToolPane tab={tab} visible={visible && !editorShown} /> : <TerminalView
                        tab={tab}
                        active={visible && tab.paneId === activePaneId && !editorShown}
                      />}
                    </Box>
                  </Box>
                </ErrorBoundary>
              ) : tab.view === 'monitor' ? (
                <ErrorBoundary label="The host monitor">
                  <HostMonitorView visible={visible} />
                </ErrorBoundary>
              ) : tab.view === 'hosts' ? (
                <ErrorBoundary label="The hosts tab">
                  <HostsView visible={visible} />
                </ErrorBoundary>
              ) : (
                <EmptyPane onAddHost={onAddHost} replaceTabId={tab.id} />
              )}
            </Box>
          </Box>
        );
      })}
      {aim && (
        <Box
          aria-hidden
          data-muxus-drop={aim.zone.kind === 'center' ? 'center' : aim.zone.kind === 'kept' ? aim.zone.side : aim.zone.direction}
          data-muxus-drop-kind={aim.zone.kind}
          style={boxStyle(aim.zone.rect, {
            ...gutterInsets(aim.zone.rect),
            // A kept side is drawn as tall as it stands: up beside the strip.
            ...(aim.zone.kind === 'kept' && showStrip ? { top: -layout.tabStripHeight } : {}),
          })}
          sx={(theme) => ({
            position: 'absolute',
            zIndex: 8,
            pointerEvents: 'none',
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            // The sheet that lands here, drawn where it will be.
            borderRadius: `${sheet.radius}px`,
            border: `1px solid ${alpha(theme.palette.primary.main, 0.55)}`,
            bgcolor: alpha(theme.palette.primary.main, 0.14),
            transition: 'left 90ms, top 90ms, width 90ms, height 90ms',
            '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
          })}
        >
          {aim.label && (
            <Box
              sx={(theme) => ({
                px: 1.25,
                py: 0.5,
                borderRadius: '999px',
                fontSize: 12.5,
                fontWeight: 500,
                whiteSpace: 'nowrap',
                color: theme.palette.primary.contrastText,
                bgcolor: theme.palette.primary.main,
              })}
            >
              {aim.label}
            </Box>
          )}
        </Box>
      )}
      {keepSides.map((side) => (
        <Box
          key={side}
          aria-hidden
          data-muxus-keep={side}
          sx={(theme) => ({
            position: 'absolute',
            zIndex: 9,
            top: '50%',
            [side]: 0,
            width: 34,
            height: 96,
            mt: '-48px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'primary.main',
            bgcolor: alpha(theme.palette.primary.main, 0.16),
            border: `1px solid ${alpha(theme.palette.primary.main, 0.5)}`,
            [side === 'left' ? 'borderLeft' : 'borderRight']: 0,
            borderRadius: side === 'left' ? `0 ${sheet.radius}px ${sheet.radius}px 0` : `${sheet.radius}px 0 0 ${sheet.radius}px`,
            backdropFilter: 'blur(6px)',
          })}
        >
          <KeepSideIcon side={side} sx={{ fontSize: 18, pointerEvents: 'none' }} />
        </Box>
      ))}
      {dividers
        // The split that keeps a side in view stays, also beside a pane that fills the rest.
        .filter((divider) => !zoomedPaneId || (divider.splitId === KEPT_SPLIT && !!keptPaneId))
        .map((divider) => (
          <SplitDivider
            key={divider.splitId}
            direction={divider.direction}
            ratio={divider.ratio}
            bounds={divider.bounds}
            flush={hideChrome}
            containerRef={containerRef}
            register={(element) => registerBox(dividerRefs.current, divider.splitId, element)}
            onPreview={(ratio) => applyLayout(updateSplitRatio(root, divider.splitId, ratio))}
            onCommit={(ratio) => resizeSplit(divider.splitId, ratio)}
          />
        ))}
      </Box>
    </Box>
  );
}

function registerBox<T extends HTMLElement>(
  registry: Map<string, T>,
  id: string,
  element: T | null,
): void {
  if (element) registry.set(id, element);
  else registry.delete(id);
}

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const FULL_RECT: LayoutRect = { x: 0, y: 0, width: 1, height: 1 };
/** Each of two panes gives half the gap between their sheets. */
const HALF_GAP = sheet.gap / 2;
/** The rounding of what lies inside a sheet's hairline. */
const INNER_RADIUS = sheet.radius - 1;
const EDGE_EPSILON = 1e-6;
/** How near the canvas's border a drop means that side of the whole window, in pixels. */
const EDGE_BAND = 28;

/** The gap a pane leaves toward its neighbors; none toward the canvas's own edge. */
function gutterInsets(rect: LayoutRect): Insets {
  return {
    top: rect.y > EDGE_EPSILON ? HALF_GAP : 0,
    right: rect.x + rect.width < 1 - EDGE_EPSILON ? HALF_GAP : 0,
    bottom: rect.y + rect.height < 1 - EDGE_EPSILON ? HALF_GAP : 0,
    left: rect.x > EDGE_EPSILON ? HALF_GAP : 0,
  };
}

function addInsets(a: Insets, b: Insets): Insets {
  return {
    top: a.top + b.top,
    right: a.right + b.right,
    bottom: a.bottom + b.bottom,
    left: a.left + b.left,
  };
}

function offsetLength(fraction: number, pixels: number): string {
  const percent = `${fraction * 100}%`;
  return pixels ? `calc(${percent} ${pixels < 0 ? '-' : '+'} ${Math.abs(pixels)}px)` : percent;
}

/** A share of the canvas, inset by pixels, as the styles that place a box there. */
function boxStyle(rect: LayoutRect, insets: Insets) {
  return {
    left: offsetLength(rect.x, insets.left),
    top: offsetLength(rect.y, insets.top),
    width: offsetLength(rect.width, -(insets.left + insets.right)),
    height: offsetLength(rect.height, -(insets.top + insets.bottom)),
  };
}

function sameRect(a: LayoutRect, b: LayoutRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sameAim(a: CanvasAim, b: CanvasAim): boolean {
  return a.zone.kind === b.zone.kind && a.label === b.label && sameRect(a.zone.rect, b.zone.rect);
}

/** What a side kept in view leaves of the canvas: all of it where there is none. */
function restOfCanvas(kept: LayoutRect | undefined): LayoutRect {
  if (!kept) return FULL_RECT;
  return { x: kept.x > EDGE_EPSILON ? 0 : kept.width, y: 0, width: 1 - kept.width, height: 1 };
}

/** Place a box on the canvas, inset by pixels; a zoomed pane lies over the others. */
function positionBox(
  element: HTMLElement,
  rect: LayoutRect,
  zoomed: boolean,
  insets: Insets,
): void {
  Object.assign(element.style, boxStyle(rect, insets));
  element.style.zIndex = zoomed ? '6' : '';
}

function positionDivider(
  element: HTMLElement,
  direction: SplitNode['direction'],
  bounds: LayoutRect,
  ratio: number,
): void {
  const style = element.style;
  if (direction === 'horizontal') {
    style.left = `${(bounds.x + bounds.width * ratio) * 100}%`;
    style.top = `${bounds.y * 100}%`;
    style.width = `${sheet.gap}px`;
    style.height = `${bounds.height * 100}%`;
    return;
  }
  style.left = `${bounds.x * 100}%`;
  style.top = `${(bounds.y + bounds.height * ratio) * 100}%`;
  style.width = `${bounds.width * 100}%`;
  style.height = `${sheet.gap}px`;
}

function PaneChrome({
  grouped,
  kept,
  heading,
  pane,
  labels,
  empty,
  focused,
  outlined,
  hideChrome,
  opacity,
  zoomed,
  onAddHost,
  register,
}: {
  pane: PaneLeaf;
  grouped: boolean;
  /** The pane of the side kept in view: it has a row of tabs of its own. */
  kept: boolean;
  heading: TerminalTab | undefined;
  labels: ReadonlyMap<string, TabLabel>;
  empty: boolean;
  focused: boolean;
  /** Drawn with the accent outline that marks the panes input goes to. */
  outlined: boolean;
  hideChrome: boolean;
  opacity: number;
  zoomed: boolean;
  onAddHost: () => void;
  register: (element: HTMLDivElement | null) => void;
}) {
  const focusPane = useTabsStore((state) => state.focusPane);
  // Under a terminal the sheet takes the terminal's background, so no other
  // color shows at its rounded corners. The tabs keep the theme's colors.
  const painted = usePaneSurfaceStore((state) =>
    pane.activeTabId ? state.colors[pane.activeTabId] : undefined,
  );
  const terminalInFront = useTabsStore((state) => {
    const tab = pane.activeTabId
      ? state.tabs.find((candidate) => candidate.id === pane.activeTabId)
      : undefined;
    return (
      !!tab?.profile && !tab.tool &&
      isTerminalProfile(tab.profile) &&
      tab.editorPaths.length === 0
    );
  });
  // Until the terminal has loaded and said what it paints, the scheme it will
  // most likely use stands in, so the sheet does not change color under it.
  const expected = useDefaultTerminalBackground();
  const surface = terminalInFront ? (painted ?? expected) : undefined;

  return (
    <Box
      ref={register}
      onPointerDown={() => focusPane(pane.id)}
      data-pane-focused={focused ? 'true' : 'false'}
      data-pane-outlined={outlined ? 'true' : undefined}
      sx={(theme) => ({
        position: 'absolute',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        opacity,
        '--pane-surface': surface ?? theme.palette.sidebarSheet,
        '--pane-edge': outlined
          ? alpha(theme.palette.primary.main, 0.85)
          : theme.palette.sidebarEdge,
        // A zoomed pane covers the others, gaps included.
        ...(zoomed ? { bgcolor: 'sidebar' } : {}),
      })}
    >
      {/* The tabs of a kept side stand on the canvas above its sheet, as the strip's do beside them. */}
      {kept && !hideChrome ? (
        <TabStrip paneId={pane.id} kept labels={labels} focused={focused} zoomed={zoomed} />
      ) : null}
      <Box
        data-pane-sheet
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          overflow: 'hidden',
          bgcolor: 'var(--pane-surface)',
          transition: 'border-color 120ms',
          ...(hideChrome
            ? {}
            : {
                border: '1px solid var(--pane-edge)',
                borderRadius: `${sheet.radius}px`,
              }),
        }}
      >
        {hideChrome || kept ? null : grouped ? (heading && <PaneHeading tab={heading} label={labels.get(heading.id)!} />) : (
          <TabStrip
            paneId={pane.id}
            labels={labels}
            focused={focused}
            zoomed={zoomed}
          />
        )}
        {empty ? (
          <Box sx={{ flex: 1, minHeight: 0 }}>
            <EmptyPane onAddHost={onAddHost} />
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

const MIN_SPLIT_RATIO = 0.1;
const MAX_SPLIT_RATIO = 0.9;

function clampSplitRatio(ratio: number): number {
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio));
}

interface SplitResizeState {
  pointerId: number;
  pendingRatio: number;
  frame: number;
  bodyCursor: string;
  bodyUserSelect: string;
}

function SplitDivider({
  direction,
  ratio,
  bounds,
  flush,
  containerRef,
  register,
  onPreview,
  onCommit,
}: {
  direction: SplitNode['direction'];
  ratio: number;
  bounds: LayoutRect;
  /** The panes meet with no gap between them, so the divider is the line that parts them. */
  flush: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  register: (element: HTMLHRElement | null) => void;
  onPreview: (ratio: number) => void;
  onCommit: (ratio: number) => void;
}) {
  const resizeRef = useRef<SplitResizeState | undefined>(undefined);

  useEffect(
    () => () => {
      const resize = resizeRef.current;
      if (!resize) return;
      if (resize.frame) cancelAnimationFrame(resize.frame);
      document.body.style.cursor = resize.bodyCursor;
      document.body.style.userSelect = resize.bodyUserSelect;
      resizeRef.current = undefined;
    },
    [],
  );

  /** Pointer position → this split's own ratio, independent of its depth. */
  const ratioAt = (event: ReactPointerEvent<HTMLHRElement>): number | undefined => {
    const container = containerRef.current;
    if (!container) return undefined;
    const rect = container.getBoundingClientRect();
    const fraction =
      direction === 'horizontal'
        ? (event.clientX - rect.left) / rect.width
        : (event.clientY - rect.top) / rect.height;
    const start = direction === 'horizontal' ? bounds.x : bounds.y;
    const size = direction === 'horizontal' ? bounds.width : bounds.height;
    if (size <= 0) return undefined;
    return clampSplitRatio((fraction - start) / size);
  };

  const update = (event: ReactPointerEvent<HTMLHRElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const next = ratioAt(event);
    if (next === undefined) return;
    resize.pendingRatio = next;
    if (resize.frame) return;
    resize.frame = requestAnimationFrame(() => {
      resize.frame = 0;
      onPreview(resize.pendingRatio);
    });
  };

  const finish = (event: ReactPointerEvent<HTMLHRElement>, commit: boolean) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    if (resize.frame) cancelAnimationFrame(resize.frame);
    document.body.style.cursor = resize.bodyCursor;
    document.body.style.userSelect = resize.bodyUserSelect;
    resizeRef.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (commit) onCommit(resize.pendingRatio);
    else onPreview(ratio);
  };

  return (
    <Box
      component="hr"
      ref={register}
      aria-label="Resize split"
      aria-orientation={direction === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-valuemin={MIN_SPLIT_RATIO * 100}
      aria-valuemax={MAX_SPLIT_RATIO * 100}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      onDoubleClick={() => onCommit(0.5)}
      onKeyDown={(event) => {
        const decrease =
          direction === 'horizontal' ? event.key === 'ArrowLeft' : event.key === 'ArrowUp';
        const increase =
          direction === 'horizontal' ? event.key === 'ArrowRight' : event.key === 'ArrowDown';
        if (!decrease && !increase && event.key !== 'Home') return;
        event.preventDefault();
        event.stopPropagation();
        onCommit(event.key === 'Home' ? 0.5 : clampSplitRatio(ratio + (increase ? 0.05 : -0.05)));
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        resizeRef.current = {
          pointerId: event.pointerId,
          pendingRatio: ratio,
          frame: 0,
          bodyCursor: document.body.style.cursor,
          bodyUserSelect: document.body.style.userSelect,
        };
        document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
        document.body.style.userSelect = 'none';
        // Only moving resizes, so a plain click leaves the split, and tiling, as they are.
      }}
      onPointerMove={update}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onLostPointerCapture={(event) => finish(event, false)}
      sx={{
        position: 'absolute',
        border: 0,
        m: 0,
        zIndex: 5,
        touchAction: 'none',
        outline: 'none',
        cursor: direction === 'horizontal' ? 'col-resize' : 'row-resize',
        transform: `translate${direction === 'horizontal' ? 'X' : 'Y'}(-${HALF_GAP}px)`,
        '&::after': {
          content: '""',
          position: 'absolute',
          transition: 'opacity 120ms, background-color 120ms',
          ...(flush
            ? {
                // Panes that touch are parted by a hairline.
                bgcolor: 'sidebarEdge',
                ...(direction === 'horizontal'
                  ? { width: '1px', top: 0, bottom: 0, left: HALF_GAP }
                  : { height: '1px', left: 0, right: 0, top: HALF_GAP }),
              }
            : {
                // The gap between two sheets is the handle; it only shows
                // when reached for.
                borderRadius: '1px',
                bgcolor: 'primary.main',
                opacity: 0,
                ...(direction === 'horizontal'
                  ? { width: 2, top: sheet.radius, bottom: sheet.radius, left: HALF_GAP - 1 }
                  : { height: 2, left: sheet.radius, right: sheet.radius, top: HALF_GAP - 1 }),
              }),
        },
        '&:hover::after, &:active::after, &:focus-visible::after': {
          opacity: 1,
          bgcolor: 'primary.main',
        },
      }}
    />
  );
}
