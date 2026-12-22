import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import KeyboardArrowLeftIcon from '@mui/icons-material/KeyboardArrowLeft';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import LayersOutlinedIcon from '@mui/icons-material/LayersOutlined';
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined';
import ViewWeekOutlinedIcon from '@mui/icons-material/ViewWeekOutlined';
import PodcastsOutlinedIcon from '@mui/icons-material/PodcastsOutlined';
import { requestCloseTabTerminal, requestCloseTabs } from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type TabStatus, type TerminalTab } from '../state/tabs.js';
import { automaticTitle, renamePatch, tabTitle, tabTitleAndFolder, tabTitleHint } from '../tab-titles.js';
import { bringToFront, focusActiveTab, focusTab } from '../tab-focus.js';
import { findPane } from '../state/workspace-layout.js';
import { layout, statusTextColor } from '../theme.js';
import { useMultiExecStore } from '../state/multi-exec.js';
import { HostName } from './HostName.js';
import { useSessionHostIcon } from './host-icon.js';
import { claimMiddleClick, keepFocusOnPress } from './keep-focus.js';
import { SessionTabGroup, GroupActions, TabMark, TileDropHint } from './GroupControls.js';
import { groupsInStrip, tabsInStrip, type TabLabel } from '../state/tab-groups.js';
import { closeButtonLabel, groupName, memberName, namedByHost } from '../pane-actions.js';
import { TabPasteProgress } from './PasteProgress.js';
import { ProgramStatusBadge } from './ProgramStatusBadge.js';
import { STICKY_GROUP_WIDTH, TAB_COLOR_VAR, insertionLineSx, tileSurfaceSx, tabSurfaceSx } from './tab-style.js';
import { tabDragHandlers } from './tab-drag-handlers.js';
import { useTabDrop } from './useTabDrop.js';
import { useTabViewport } from './useTabViewport.js';
import { TabContextMenu } from './TabContextMenu.js';
import { AllTabsMenu, PinIcon, TabPaneActions, tabStatusLabel } from './TabPaneActions.js';

/**
 * A long host name is cut in its middle, except in a tab with room for hardly
 * more than its end. That goes by the tab and not by the room for the name,
 * which the close button takes some of: the name would change under the pointer.
 */
const TAB_CONTAINER = 'tab';
const NARROW_TAB = `@container ${TAB_CONTAINER} (max-width: 100px)`;

/**
 * A tab shows its connection only when something is off: a ring in place of
 * the icon while it connects, and one of these dots once the session is
 * interrupted or gone. A connected tab, the ordinary case, shows nothing.
 */
const troubleDot: Partial<Record<TabStatus | 'idle', 'warning' | 'error'>> = {
  interrupted: 'warning',
  closed: 'error',
};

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
  const tabsById = useMemo(() => new Map(allTabs.map((tab) => [tab.id, tab])), [allTabs]);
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
  const focusStrip = () => bringToFront(() => (viewId ? focusTabView(viewId) : focusPane(paneId)));
  const headers = useMemo(
    () => (showGroups && groups ? groupsInStrip(groups, stage, allTabs, expansion, focusedId, labels) : null),
    [showGroups, groups, stage, allTabs, expansion, focusedId, labels],
  );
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
  const tabs = useMemo(
    () => (groups ? (flat ? tabsInStrip(groups, allTabs) : []) : allTabs.filter((tab) => tab.paneId === paneId)),
    [groups, flat, allTabs, paneId],
  );
  const activeId = useTabsStore((s) => findPane(s.root, paneId)?.activeTabId ?? null);
  const activate = useTabsStore((s) => s.activate);
  const focusPane = useTabsStore((s) => s.focusPane);
  const update = useTabsStore((s) => s.update);
  const multiExecTargets = useMultiExecStore((s) => s.selectedIds);
  const multiExecSelected = useMemo(() => new Set(multiExecTargets), [multiExecTargets]);
  const orderKey = (headers
    ? headers.flatMap(({ key, members, expanded }) => [key, ...(expanded ? members.map((tab) => tab.id) : [])])
    : tabs.map((tab) => tab.id)
  ).join('\n');
  const {
    tabElements, settleUntil, tabViewportRef, tabActionsRef, groupHeaderRef,
    scrollState, scrollTabs, revealTab,
  } = useTabViewport(activeId, orderKey);
  const { hostDropOver, dropIndicator, canSeparate, draggingId, dropHandlers } = useTabDrop({
    paneId, groups, headers, labels, tabs, tabsById, overflow: scrollState.overflow, tabActionsRef, settleUntil,
  });
  const [menu, setMenu] = useState<{ position: { top: number; left: number }; id: string } | null>(null);
  const [paneMenu, setPaneMenu] = useState<{ top: number; left: number } | null>(null);
  const [allTabsMenu, setAllTabsMenu] = useState<{ top: number; left: number } | null>(null);
  const [renaming, setRenaming] = useState<TerminalTab | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!renaming) return;
    requestAnimationFrame(() => renameInputRef.current?.select());
  }, [renaming]);

  const openMenu = (id: string, element: HTMLElement, x?: number) => {
    const rect = element.getBoundingClientRect();
    setMenu({ id, position: { top: Math.round(rect.bottom) + 3, left: x ?? Math.round(rect.left) } });
  };
  const menuTab = menu && tabsById.get(menu.id);
  // Bulk close is scoped to the group under a group name, otherwise to the row.
  const menuGroup = menuTab && headers?.find(({ members }) => members.includes(menuTab));

  /** For the two arrows: a right-click lists every tab of the row. */
  const listAllTabs = {
    'aria-haspopup': 'menu',
    onMouseDown: (event: MouseEvent) => {
      // The list gives the keyboard back to where it was.
      if (event.button !== 0) event.preventDefault();
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      setAllTabsMenu({ top: Math.round(rect.bottom) + 3, left: Math.round(rect.left) });
    },
  } as const;

  const startRename = (tab: TerminalTab) => {
    setRenameValue(tabTitle(tab));
    setRenaming(tab);
  };

  const showTab = (id: string) => {
    activate(id);
    // One already in front changes nothing, and the click has put the keyboard on the tab.
    if (id === activeId) focusTab(id);
  };

  const endRename = () => {
    setRenaming(null);
    focusActiveTab();
  };

  const commitRename = () => {
    // Its name may have changed while the dialog was open.
    const tab = allTabs.find((candidate) => candidate.id === renaming?.id);
    const patch = tab && renamePatch(tab, renameValue);
    if (tab && patch) update(tab.id, patch);
    endRename();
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
      {...dropHandlers}
      onPointerDown={focusStrip}
      onMouseDown={keepFocusOnPress}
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
          <Tooltip title="Earlier tabs. Right-click lists all tabs.">
            <IconButton
              {...listAllTabs}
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
        const hint = [tabTitleAndFolder(tab), related].filter(Boolean).join('\n');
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
            aria-haspopup="menu"
            aria-expanded={menuTab?.id === tab.id}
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
            onClick={() => showTab(tab.id)}
            onMouseDown={(event) => {
              // The menu and the question before closing give the keyboard back to where it was.
              if (event.button !== 0) event.preventDefault();
            }}
            onMouseUp={claimMiddleClick}
            onFocus={(event) => {
              if (groups && event.currentTarget.matches(':focus-visible')) revealTab(tab.id, 'instant');
            }}
            onKeyDown={(e) => {
              // The close button in the tab takes its own keys.
              if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                // The terminal that gets the keyboard must not get this key.
                e.preventDefault();
                showTab(tab.id);
              }
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                e.preventDefault();
                openMenu(tab.id, e.currentTarget);
              }
            }}
            onAuxClick={(e) => {
              // Middle-click closes, the browser-tab convention.
              if (e.button === 1) void requestCloseTabs([tab.id]);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu(tab.id, e.currentTarget, e.clientX);
            }}
            onDoubleClick={() => startRename(tab)}
            style={color ? ({ [TAB_COLOR_VAR]: color } as CSSProperties) : undefined}
            sx={(theme) => ({
              alignItems: 'center',
              gap: 0.75,
              pl: 1.25,
              pr: flat ? 0.5 : 0.75,
              ...tabWidth,
              ...(stripMode !== 'grouped' && { container: `${TAB_CONTAINER} / inline-size` }),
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
              '&[aria-expanded="true"]': { outline: '1px solid', outlineColor: 'primary.main', outlineOffset: '-1px' },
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
                {!headers && namedByHost(tab) ? <HostName name={title} sx={{}} narrow={NARROW_TAB} /> : title}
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
      {/* Nothing to press here: a click leaves the keyboard where it is. */}
      <Box
        onMouseDown={(event) => {
          // The middle button would paste the selected text into the terminal on Linux.
          if (event.button !== 1) event.preventDefault();
        }}
        sx={{ flex: 1, minWidth: 4 }}
      />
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
          <Tooltip title="Later tabs. Right-click lists all tabs.">
            <IconButton
              {...listAllTabs}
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
        ) : (
          <TabPaneActions
            paneId={paneId}
            zoomed={zoomed}
            overflow={scrollState.overflow}
            tabs={tabs}
            activeId={activeId}
            paneMenu={paneMenu}
            setPaneMenu={setPaneMenu}
          />
        )}
      </Stack>

      {menu && menuTab && (
        <TabContextMenu
          tab={menuTab}
          position={menu.position}
          row={menuGroup?.members ?? tabs}
          allTabs={allTabs}
          sharedStrip={!!groups}
          onRename={() => startRename(menuTab)}
          onClose={() => setMenu(null)}
        />
      )}

      <AllTabsMenu
        open={!!allTabsMenu}
        // The arrow it was opened from is gone once the row has scrolled to its end.
        anchorReference="anchorPosition"
        anchorPosition={allTabsMenu ?? undefined}
        onClose={() => setAllTabsMenu(null)}
        tabs={groups ? tabsInStrip(groups, allTabs, !!headers) : tabs}
        activeId={activeId}
      />

      <Dialog open={!!renaming} onClose={endRename} maxWidth="xs" fullWidth>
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
              if (e.key !== 'Enter') return;
              // The terminal that gets the keyboard back must not get this key.
              e.preventDefault();
              commitRename();
            }}
            sx={{ mt: 0.5 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={endRename}>Cancel</Button>
          <Button variant="contained" disabled={!renameValue.trim() && renaming?.autoTitle === undefined} onClick={commitRename}>
            Rename
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
