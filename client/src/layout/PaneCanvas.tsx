import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from 'react';
import Box from '@mui/material/Box';
import { alpha } from '@mui/material/styles';
import { isDesktopProfile, isManagementProfile, isTerminalProfile, isWebProfile } from '@muxus/shared';
import { paneFocusOpacity, usePrefsStore } from '../state/prefs.js';
import { useHostDragStore } from '../state/host-drag.js';
import { multiExecPaneIds, useMultiExecStore } from '../state/multi-exec.js';
import { useTabsStore, tabsInOrder, type PaneLeaf, type PaneNode, type TerminalTab } from '../state/tabs.js';
import { endTabDrag, readTabTransfer } from '../tab-drag.js';
import { tabLabels, type TabLabel } from '../state/tab-groups.js';
import { resizedCanvas, viewLabels } from '../state/tab-views.js';
import {
  aimCanvasDrop,
  canvasDrag,
  canvasZoneAt,
  dropOnCanvas,
  endRailDrag,
  leftToHostsTab,
  offersTabView,
  type CanvasAim,
} from '../canvas-drop.js';
import { useListedHosts } from '../components/sidebar/useAllManagedHosts.js';
import { tabTitle } from '../tab-titles.js';
import {
  findPane,
  flattenPaneLayout,
  isViewSplit,
  panesInOrder,
  panesInView,
  updateSplitRatio,
  viewParts,
  type LayoutRect,
} from '../state/workspace-layout.js';
import { usePaneSurfaceStore } from '../state/pane-surface.js';
import { useUiStore } from '../state/ui.js';
import { ErrorBoundary } from '../components/ErrorBoundary.js';
import { EmptyPane } from '../components/EmptyPane.js';
import { PaneHeading } from '../components/GroupControls.js';
import { ToolPane } from '../components/ToolPane.js';
import { TabStrip } from '../components/TabStrip.js';
import { tabLinksSx } from '../components/tab-style.js';
import { TerminalView, useDefaultTerminalBackground } from '../components/TerminalView.js';
import { RemoteDesktopView } from '../components/RemoteDesktopView.js';
import { ManagementView } from '../components/ManagementView.js';
import { WebPageView } from '../components/WebPageView.js';
import { HostMonitorView } from '../components/HostMonitorView.js';
import { HostsView } from '../components/hosts/HostsView.js';
import { loadRemoteEditorWorkspace } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import {
  bringToFront,
  comeToFront,
  focusActiveTab,
  leavesKeyboard,
  noteTabFocus,
  tabArrival,
} from '../tab-focus.js';
import { layout, sheet } from '../theme.js';
import { HALF_GAP, positionDivider, SplitDivider } from './SplitDivider.js';

const RemoteEditorWorkspace = lazyReady(loadRemoteEditorWorkspace, (module) => module.RemoteEditorWorkspace);

/**
 * Panes, tab contents and dividers are siblings in one absolutely positioned
 * layer, each keyed by its own id. Reshaping the tree — splitting, closing a
 * pane, sending a tab to another pane — only moves boxes, so terminals are
 * never unmounted and live sessions survive every layout change.
 */
export const PaneCanvas = memo(function PaneCanvas({ hideChrome }: { hideChrome: boolean }) {
  const tabs = useTabsStore((state) => state.tabs);
  const restoreCount = useTabsStore((state) => state.restoreCount);
  const root = useTabsStore((state) => state.root);
  const activeId = useTabsStore((state) => state.activeId);
  const activePaneId = useTabsStore((state) => state.activePaneId);
  const zoomedPaneId = useTabsStore((state) => state.zoomedPaneId);
  const setHostEditor = useUiStore((state) => state.setHostEditor);
  const onAddHost = useCallback(() => setHostEditor({ mode: 'new' }), [setHostEditor]);
  const containerRef = useRef<HTMLDivElement>(null);
  const stripRefs = useRef(new Map<string, HTMLDivElement>());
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
  const tabViews = useTabsStore((state) => state.tabViews);
  const viewId = useTabsStore((state) => state.viewId);
  const grouped = !!groups;
  // Each tab view lays its panes out in a part of the canvas of its own, under
  // its own row of tabs. A pane has a heading where its tab view shows several,
  // and a pane that fills its tab view covers the others of that view only.
  const headed = useMemo(() => {
    const paneIds = new Set<string>();
    for (const part of grouped ? viewParts(root) : []) {
      const own = panesInOrder(part.node);
      if (own.length < 2 || own.some((pane) => pane.id === zoomedPaneId)) continue;
      for (const pane of own) paneIds.add(pane.id);
    }
    return paneIds;
  }, [grouped, root, zoomedPaneId]);
  const headerHeightOf = useCallback(
    (paneId: string) => (grouped ? (headed.has(paneId) ? 30 : 0) : layout.tabStripHeight),
    [grouped, headed],
  );
  const inView = useMemo(
    () => new Set(panesInView(root, zoomedPaneId).map((pane) => pane.id)),
    [root, zoomedPaneId],
  );
  // The splits a pane that fills its tab view lies over.
  const coveredSplits = useMemo(() => {
    const splitIds = new Set<string>();
    const part = zoomedPaneId
      ? (grouped ? viewParts(root) : [{ node: root }]).find((item) => findPane(item.node, zoomedPaneId))
      : undefined;
    const collect = (node: PaneNode) => {
      if (node.type !== 'split') return;
      splitIds.add(node.id);
      node.children.forEach(collect);
    };
    if (part) collect(part.node);
    return splitIds;
  }, [grouped, root, zoomedPaneId]);
  const showStrips = grouped && tabs.length > 0 && !hideChrome;
  const paneById = useMemo(
    () => new Map(panes.map((entry) => [entry.pane.id, entry.pane])),
    [panes],
  );
  const { occupiedPaneIds, tabsById } = useMemo(() => {
    const occupiedPaneIds = new Set<string>();
    const tabsById = new Map<string, TerminalTab>();
    for (const tab of tabs) {
      occupiedPaneIds.add(tab.paneId);
      tabsById.set(tab.id, tab);
    }
    return { occupiedPaneIds, tabsById };
  }, [tabs]);
  const highlightedPaneIds = useMemo(() => {
    const paneIds = multiExecPaneIds(
      panes.map(({ pane }) => pane),
      multiExecTargetIds,
    );
    paneIds.add(activePaneId);
    return paneIds;
  }, [activePaneId, multiExecTargetIds, panes]);
  const labels = useMemo(
    () => (groups
      ? viewLabels(tabViews, tabs, headers)
      : tabLabels(tabsInOrder(root, tabs, groups, headers), layouts, stage)),
    [root, tabs, groups, headers, layouts, stage, tabViews],
  );

  /** Position every box from a pane tree — the live one, or a drag preview. */
  const applyLayout = useCallback(
    (node: PaneNode) => {
      const flat = flattenPaneLayout(node);
      const rects = new Map(flat.panes.map((entry) => [entry.pane.id, entry.rect]));
      const parts = grouped ? viewParts(node) : [{ node, rect: FULL_RECT }];
      // A zoomed pane fills the part of the canvas its tab view has: all of it with one row of tabs.
      const zoomRect = (zoomedPaneId && parts.find((part) => findPane(part.node, zoomedPaneId))?.rect) || FULL_RECT;
      /** Where a pane stands, and the gap it leaves toward what is beside it. */
      const place = (paneId: string, rect: LayoutRect) => {
        const within = paneId === zoomedPaneId ? zoomRect : rect;
        return { within, gutter: hideChrome ? NO_INSETS : gutterInsets(within) };
      };
      for (const [paneId, element] of paneRefs.current) {
        const rect = rects.get(paneId);
        if (!rect) continue;
        const { within, gutter } = place(paneId, rect);
        positionBox(element, within, paneId === zoomedPaneId, gutter);
      }
      for (const [, element] of tabRefs.current) {
        const paneId = element.dataset.paneId;
        const rect = paneId ? rects.get(paneId) : undefined;
        if (!paneId || !rect) continue;
        const { within, gutter } = place(paneId, rect);
        // What a tab's content keeps clear inside its pane: the sheet's hairline
        // and the heading or tab strip under it. Without chrome a pane is its
        // content, edge to edge.
        const frame: Insets = hideChrome ? NO_INSETS : { top: 1 + headerHeightOf(paneId), right: 1, bottom: 1, left: 1 };
        positionBox(element, within, paneId === zoomedPaneId, addInsets(gutter, frame));
      }
      for (const divider of flat.dividers) {
        const element = dividerRefs.current.get(divider.splitId);
        if (element) positionDivider(element, divider.direction, divider.bounds, divider.ratio);
      }
      // Each row of tabs stands over the part of the canvas its tab view has.
      parts.forEach((part, index) => {
        const strip = stripRefs.current.get(tabViews[index]?.id ?? '');
        if (strip) strip.style.flexBasis = `${part.rect.width * 100}%`;
      });
    },
    [grouped, hideChrome, zoomedPaneId, headerHeightOf, tabViews],
  );

  useLayoutEffect(() => {
    applyLayout(root);
  }, [applyLayout, root, tabs]);
  // A tab that comes to the front has the keyboard where it was in it. A press
  // in it gives the keyboard to what was pressed.
  useEffect(() => {
    if (tabArrival() !== 'pressed' && !leavesKeyboard()) focusActiveTab();
  }, [activeId]);
  const outlineHighlighted = activePaneBorder && inView.size > 1;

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
    // Keep a narrow band at the very top for a full-width row. The rest of a
    // heading is a large swap target, even on panes along the canvas border.
    const heading = (drag.kind === 'tab' || drag.kind === 'external') && event.clientY - box.top > sheet.gap
      ? (event.target as HTMLElement).closest<HTMLElement>('[data-muxus-pane-heading]')?.dataset.paneId
      : undefined;
    const zone = canvasZoneAt(
      useTabsStore.getState(),
      (event.clientX - box.left) / box.width,
      (event.clientY - box.top) / box.height,
      grouped ? { x: EDGE_BAND / box.width, y: EDGE_BAND / box.height } : undefined,
      heading,
      // The left and the right side of the window are where one more tab view opens.
      (side) => offersTabView(drag, side),
      drag.kind === 'tab' ? drag.tabId : undefined,
    );
    if (leftToHostsTab(drag, zone, event.target as HTMLElement)) return undefined;
    const found = aimCanvasDrop(drag, zone);
    return found && { drag, aim: found };
  };
  const aiming = !!aim;
  useEffect(() => {
    if (!aiming) return undefined;
    useHostDragStore.setState({ overCanvas: true });
    // A drag that ends anywhere else leaves no highlight behind.
    const clear = () => setAim(null);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('drop', clear, true);
    return () => {
      useHostDragStore.setState({ overCanvas: false });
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
      {showStrips && (
        <Box data-muxus-tab-views="" sx={{ display: 'flex', flexShrink: 0, minWidth: 0 }}>
          {tabViews.map((view, index) => (
            // One row of tabs for each tab view, over the part of the canvas it has.
            <Box
              key={view.id}
              ref={(element: HTMLDivElement | null) => registerBox(stripRefs.current, view.id, element)}
              data-muxus-tab-view={view.id}
              data-muxus-tab-view-focused={view.id === viewId ? 'true' : 'false'}
              style={{ flexBasis: `${view.share * 100}%` }}
              sx={{
                flexGrow: 0,
                flexShrink: 0,
                minWidth: 0,
                boxSizing: 'border-box',
                // As wide as the sheets under it, which leave a gap toward the next tab view.
                pl: index > 0 ? `${HALF_GAP}px` : 0,
                pr: index < tabViews.length - 1 ? `${HALF_GAP}px` : 0,
              }}
            >
              <TabStrip
                paneId={tabsById.get(view.front)?.paneId ?? activePaneId}
                viewId={view.id}
                labels={labels}
                focused={view.id === viewId}
                zoomed={!!zoomedPaneId}
              />
            </Box>
          ))}
        </Box>
      )}
      <Box
        ref={containerRef}
        data-muxus-canvas=""
        sx={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}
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
          // A tab that moved to another row is not there to hear the drag end.
          focusActiveTab();
          void import('../tab-transfer.js').then((module) => module.finishLocalTabTransfer(drag.transferId));
        }}
      >
      {panes.map(({ pane }) => (
        <PaneChrome
          key={pane.id}
          pane={pane}
          grouped={grouped}
          activeTab={pane.activeTabId ? tabsById.get(pane.activeTabId) : undefined}
          headed={headed.has(pane.id)}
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
        // A pane that fills its tab view covers the others of that view. The other tab views stay beside it.
        const visible = pane?.activeTabId === tab.id && inView.has(tab.paneId);
        const editorShown = !!tab.activeEditorPath && !tab.terminalShown;
        // A lone pane has no heading: nothing of its sheet lies above what it shows.
        const upper = headerHeightOf(tab.paneId) === 0 ? INNER_RADIUS : 0;
        return (
          <Box
            // A restored tab may have the id of one that is open: its view starts over with it.
            key={`${restoreCount}:${tab.id}`}
            id={`tab-panel-${tab.id}`}
            ref={(element: HTMLDivElement | null) => registerBox(tabRefs.current, tab.id, element)}
            data-pane-id={tab.paneId}
            data-pane-focused={tab.paneId === activePaneId ? 'true' : 'false'}
            data-pane-highlighted={highlightedPaneIds.has(tab.paneId) ? 'true' : 'false'}
            onPointerDown={() => comeToFront('pressed', () => focusPane(tab.paneId))}
            onFocus={noteTabFocus}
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
          data-muxus-drop={aim.zone.kind === 'center' ? 'center' : aim.zone.kind === 'view' ? aim.zone.side : aim.zone.direction}
          data-muxus-drop-kind={aim.zone.kind}
          style={boxStyle(aim.zone.rect, gutterInsets(aim.zone.rect))}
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
      {dividers
        // A pane that fills its tab view lies over the splits of that view. The ones between tab views stay.
        .filter((divider) => !coveredSplits.has(divider.splitId))
        .map((divider) => (
          <SplitDivider
            key={divider.splitId}
            direction={divider.direction}
            ratio={divider.ratio}
            bounds={divider.bounds}
            flush={hideChrome}
            containerRef={containerRef}
            register={(element) => registerBox(dividerRefs.current, divider.splitId, element)}
            onPreview={(ratio) => applyLayout(
              // Two tab views share what the split between them gives, as they will once it is let go.
              isViewSplit(divider.splitId)
                ? resizedCanvas(tabViews, divider.splitId, ratio)
                : updateSplitRatio(root, divider.splitId, ratio),
            )}
            onCommit={(ratio) => resizeSplit(divider.splitId, ratio)}
          />
        ))}
      </Box>
    </Box>
  );
});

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

function PaneChrome({
  grouped,
  activeTab,
  headed,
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
  activeTab: TerminalTab | undefined;
  headed: boolean;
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
  const heading = headed ? activeTab : undefined;
  const terminalInFront = !!activeTab?.profile && !activeTab.tool &&
    isTerminalProfile(activeTab.profile) && activeTab.editorPaths.length === 0;
  // Until the terminal has loaded and said what it paints, the scheme it will
  // most likely use stands in, so the sheet does not change color under it.
  const expected = useDefaultTerminalBackground();
  const surface = terminalInFront ? (painted ?? expected) : undefined;

  return (
    <Box
      ref={register}
      onPointerDown={() => bringToFront(() => focusPane(pane.id))}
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
        {hideChrome ? null : grouped ? (heading && <PaneHeading tab={heading} label={labels.get(heading.id)!} />) : (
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
