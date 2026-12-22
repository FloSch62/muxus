import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import Box from '@mui/material/Box';
import { focusActiveTab } from '../tab-focus.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore } from '../state/tabs.js';
import { activeTabTransfer, endTabDrag, readTabTransfer } from '../tab-drag.js';
import { useUiStore } from '../state/ui.js';
import { useWorkspacePersistence, type WorkspaceInitialSelection } from '../workspace-persistence.js';
import { CommandLineLaunchHandler } from '../components/CommandLineLaunchHandler.js';
import { ActionBar } from '../components/ActionBar.js';
import { StatusBar } from '../components/StatusBar.js';
import { useForwardingRefresh } from '../forwarding-refresh.js';
import { useEnvironmentDiscovery } from '../components/environments/useEnvironmentDiscovery.js';
import { sheet } from '../theme.js';
import { Sidebar } from './Sidebar.js';
import { TopBar } from './TopBar.js';
import { PaneCanvas } from './PaneCanvas.js';

/**
 * App chrome over a stable, resizable pane canvas. Hidden tabs stay mounted.
 * Memoized: opening a dialog renders the app around it, not the panes.
 */
export const AppShell = memo(function AppShell({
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
  const focusMode = useUiStore((state) => state.focusMode);
  const sidebarPanelOpen = useUiStore((state) => state.sidebarPanelOpen);
  const showSidebar = !focusMode && !sidebarCollapsed;
  useEffect(() => {
    // The field that had the keyboard may have gone with the sidebar.
    if (!showSidebar && document.activeElement === document.body) focusActiveTab();
  }, [showSidebar]);
  // The sidebar brings the gap on its own side; the panes keep it on the others.
  const gapLeft = focusMode || (showSidebar && !sidebarOnRight) ? 0 : sheet.gap;
  const gapRight = focusMode || (showSidebar && sidebarOnRight) ? 0 : sheet.gap;
  // With the sidebar's panel closed the panes stand where its card would: a
  // pixel into the rail, so a label carved out of the rail meets their edge.
  const besideRail = showSidebar && !sidebarPanelOpen ? '-1px' : 0;

  return (
    <Box
      data-focus-mode={focusMode ? 'true' : 'false'}
      // The window itself never scrolls, however little room there is.
      sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'clip', bgcolor: 'sidebar' }}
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
          <PaneCanvas hideChrome={focusMode} />
        </Box>
        {showSidebar && sidebarOnRight ? <Sidebar /> : null}
      </Box>
      {focusMode || !commandBarAtBottom ? null : <ActionBar position="bottom" />}
      {focusMode ? null : <StatusBar />}
    </Box>
  );
});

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
      focusActiveTab();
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
