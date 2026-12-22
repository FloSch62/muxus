import { useCallback, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import CloseFullscreenOutlinedIcon from '@mui/icons-material/CloseFullscreenOutlined';
import CloseIcon from '@mui/icons-material/Close';
import CropSquareOutlinedIcon from '@mui/icons-material/CropSquareOutlined';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import KeyboardDoubleArrowLeftIcon from '@mui/icons-material/KeyboardDoubleArrowLeft';
import KeyboardDoubleArrowRightIcon from '@mui/icons-material/KeyboardDoubleArrowRight';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInFullOutlinedIcon from '@mui/icons-material/OpenInFullOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import TabOutlinedIcon from '@mui/icons-material/TabOutlined';
import { useChordLabel } from '../keymap/hints.js';
import {
  chooseInTabView,
  choosePane,
  closeButtonLabel,
  connectionProtocol,
  groupName,
  memberName,
} from '../pane-actions.js';
import { askEndGroupSession } from '../rex-actions.js';
import { canEndTabSession, serverName } from '../rex-sessions.js';
import {
  arrangeOpenTabs,
  requestCloseTabTerminal,
  requestCloseTabs,
  splitBeside,
  splitCopiesSession,
  splitTabView,
} from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type PaneNode, type SessionTab, type TerminalTab } from '../state/tabs.js';
import { canAddTabView } from '../state/tab-views.js';
import { tabTitleHint } from '../tab-titles.js';
import {
  arrangePanes,
  composeGroups,
  keptSession,
  type GroupLayout,
  type StripGroup,
  type TabLabel,
} from '../state/tab-groups.js';
import { countPanes } from '../state/workspace-layout.js';
import { focusActiveTab, focusTab } from '../tab-focus.js';
import { statusTextColor } from '../theme.js';
import { ChordHint, withChord } from './ChordHint.js';
import { EnvironmentLogo } from './environments/environment-icons.js';
import { useSessionHostIcon } from './host-icon.js';
import { keepFocusOnPress } from './keep-focus.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { offerPaneActionSlot, withdrawPaneActionSlot } from './pane-action-slots.js';
import { paneIcon, tabIcon } from './pane-icons.js';
import { splitLabel } from './SplitMenuItems.js';
import { STICKY_GROUP_WIDTH, TAB_COLOR_VAR, groupSurfaceSx, layoutAccent, tabInkSx } from './tab-style.js';
import { tabDragHandlers } from './tab-drag-handlers.js';
import { HostName } from './HostName.js';
import { LayoutDiagram, TabViewIcon, TabViewRightIcon, placementItems, saveSplitAction, groupActions } from './TabPlacement.js';

export { LayoutDiagram, TabViewIcon, tabPlacementItems, type SplitChords } from './TabPlacement.js';

/** Chrome text beside the tabs: their size, weight and tracking (see treeLabelSx). */
const stripTextSx = { fontSize: 13, lineHeight: '16px', letterSpacing: -0.1 } as const;
const groupButtonSx = { width: 27, height: 27, color: 'text.secondary' };

const DROP_HINTS = {
  join: { Icon: VerticalSplitOutlinedIcon, label: 'Place right' },
  swap: { Icon: SwapHorizRoundedIcon, label: 'Swap' },
  separate: { Icon: CropSquareOutlinedIcon, label: 'Separate' },
  open: { Icon: TabOutlinedIcon, label: 'Open tab' },
};
export type StripDropAction = keyof typeof DROP_HINTS;

export function TileDropHint({ action, ready = true }: { action: StripDropAction; ready?: boolean }) {
  const { Icon, label } = DROP_HINTS[action];
  return (
    <Box
      data-muxus-strip-drop={action}
      sx={{
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        gap: 0.5, borderRadius: '6px', zIndex: 2, pointerEvents: 'none', whiteSpace: 'nowrap',
        bgcolor: ready ? 'primary.main' : 'sidebar', color: ready ? 'primary.contrastText' : 'text.secondary',
        border: ready ? 0 : '1px dashed', fontSize: 12, fontWeight: 550,
        ...(action === 'separate' && { inset: '4px 2px', minWidth: 94, left: 'auto', width: 'calc(100% - 4px)' }),
      }}
    >
      <Icon sx={{ fontSize: 15 }} />
      {label}
    </Box>
  );
}

/**
 * What a group is, at a glance: the mark of the Rex or tmux session it shows,
 * or the icon of its host. What each of its panes holds is the tabs' to say.
 */
export function GroupMark({ tab }: { tab: SessionTab }) {
  const sessionHostIcon = useSessionHostIcon();
  const kept = keptSession(tab.profile);
  if (kept) return <EnvironmentLogo kind={kept.kind} size={16} />;
  if (tab.profile.kind === 'local') {
    // This computer, as the file browser and the forwarding diagrams draw it.
    return <LocalShellIcon launch={tab.profile} size={16} fallback={<ComputerOutlinedIcon sx={{ fontSize: 16 }} />} />;
  }
  const HostIcon = sessionHostIcon(tab.profile);
  return <HostIcon sx={{ fontSize: 16 }} />;
}

/**
 * A tab's icon, the same in the strip and on the heading of its pane: the mark
 * of a Rex or tmux session or a WSL distribution's own where there is one,
 * else what `tabIcon` picks.
 */
export function TabMark({
  tab,
  grouped,
  hostIcon,
  size = 16,
  className,
}: {
  tab: TerminalTab;
  /** Inside a group the label shows the host, and the tab what its pane holds. */
  grouped: boolean;
  hostIcon: ReturnType<typeof useSessionHostIcon>;
  size?: number;
  className?: string;
}) {
  const kept = !grouped && !tab.tool && keptSession(tab.profile);
  if (kept) {
    return (
      <Box component="span" className={className} sx={{ display: 'flex' }}>
        <EnvironmentLogo kind={kept.kind} size={size} />
      </Box>
    );
  }
  const Icon = tabIcon(tab, grouped, hostIcon);
  // A WSL tab shows its distribution's own icon, as Windows Terminal does.
  return (
    <LocalShellIcon
      launch={tab.profile?.kind === 'local' ? tab.profile : {}}
      size={size}
      className={className}
      fallback={<Icon className={className} sx={{ fontSize: size }} />}
    />
  );
}

export function SessionTabGroup({
  entry,
  tab,
  children,
  headerRef,
  current,
  labels,
  dropEdge,
  dropAction,
  toggleLabels,
}: {
  entry: StripGroup;
  /** The tab the group is named after. */
  tab: SessionTab;
  children: ReactNode;
  headerRef?: Ref<HTMLDivElement>;
  current: boolean;
  labels: ReadonlyMap<string, TabLabel>;
  dropEdge?: 'before' | 'after';
  dropAction?: StripDropAction;
  toggleLabels: () => void;
}) {
  const tabs = useTabsStore((s) => s.tabs);
  const unread = useTabsStore((s) => s.unreadOutputIds);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { members, front, placement, expanded, color } = entry;
  const visible = placement !== 'background';
  const actions = groupActions(entry);
  const action = actions[0];
  const kept = keptSession(tab.profile);
  const sessionTab = kept && (canEndTabSession(tab) ? tab : members.find(canEndTabSession));
  const label = groupName(tab);
  const kind = kept
    ? serverName(kept.kind) + ' session'
    : (connectionProtocol(tab.profile) ?? (tab.profile.kind === 'local' ? 'Local terminals' : 'SSH'));
  const hint = `${label} · ${kind}`;
  const actionHint = visible ? `Hide ${label}` : `Place ${label} right`;
  const store = useTabsStore.getState;
  return (
    <Stack
      direction="row"
      component="fieldset"
      data-muxus-group={front.id}
      aria-label={hint}
      style={color ? ({ [TAB_COLOR_VAR]: color } as CSSProperties) : undefined}
      sx={(theme) => ({
        flexShrink: 0,
        alignItems: 'stretch',
        border: 0,
        m: '2px 6px 2px 0',
        p: '2px',
        gap: '2px',
        borderRadius: '9px',
        ...groupSurfaceSx(theme, { current, colored: !!color, expanded }),
        ...(dropEdge && { boxShadow: `inset ${dropEdge === 'before' ? 2 : -2}px 0 ${theme.palette.primary.main}` }),
      })}
    >
      <Stack
        ref={headerRef}
        data-muxus-group-header
        data-muxus-layout={expanded ? undefined : labels.get(front.id)?.tile?.index}
        direction="row"
        sx={{
          position: 'relative',
          alignItems: 'center',
          borderRadius: '7px',
          ...(expanded && {
            // Keep the group name in sight while its members scroll underneath.
            [`@container (min-width: ${STICKY_GROUP_WIDTH}px)`]: {
              position: 'sticky',
              left: 'var(--group-inset)',
              zIndex: 1,
              boxShadow: '3px 0 4px var(--group-bg)',
              // Keep half the visible space for a tab, including the gap after the header.
              maxWidth: 'calc(var(--tab-room, 100cqw) / 2 - 4px)',
            },
            // A color makes the label a cell of its own; without one, a hairline ends it.
            bgcolor: 'var(--group-label-bg, var(--group-bg))',
            ...(!color && {
              pr: '4px',
              '&::after': {
                content: '""',
                height: 13,
                width: '1px',
                bgcolor: 'divider',
              },
            }),
          }),
        }}
      >
        {dropAction && <TileDropHint action={dropAction} />}
        <Tooltip title={`${hint} · Drag to reorder the group or place ${memberName(front, tabs)} in a pane`}>
          <ButtonBase
            {...tabDragHandlers(front, { group: members.length > 1 })}
            onClick={() => {
              store().activate(front.id);
              // One already in front changes nothing, and the click has put the keyboard on the label.
              if (current) focusTab(front.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setAnchor(e.currentTarget);
            }}
            aria-label={hint}
            aria-current={current}
            sx={{
              height: '100%',
              cursor: 'grab',
              pl: 1,
              pr: 0.25,
              gap: 0.75,
              borderRadius: '7px',
              '&:focus-visible': { outline: '1px solid currentColor', outlineOffset: -1 },
              '&:hover': { bgcolor: 'action.hover' },
              minWidth: 0,
              maxWidth: 224,
              textAlign: 'left',
              // A group on screen reads as text; one waiting behind the others steps back.
              color: visible ? 'text.primary' : 'text.secondary',
            }}
          >
            <Box
              component="span"
              sx={{ display: 'flex', flexShrink: 0, color: color ? 'var(--tab-ink)' : 'inherit' }}
            >
              <GroupMark tab={tab} />
            </Box>
            <Box component="span" sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, minWidth: 0 }}>
              <Typography component="span" variant="body2" noWrap sx={{ fontWeight: 550, letterSpacing: -0.1 }}>
                {kept || tab.profile.kind === 'local' ? label : <HostName name={label} sx={{}} />}
              </Typography>
            </Box>
            {members.some((item) => unread.has(item.id)) && (
              <Box
                component="span"
                sx={{ width: 6, height: 6, flexShrink: 0, borderRadius: '50%', bgcolor: 'primary.main' }}
              />
            )}
          </ButtonBase>
        </Tooltip>
        {!expanded && members.length > 1 && (
          <Tooltip title={`Show all ${members.length} tabs`}>
            <ButtonBase
              aria-label={`Show ${members.length} tabs in ${label}`}
              onClick={toggleLabels}
              sx={{ px: 0.5, height: 24, borderRadius: '5px', fontSize: 12, color: 'text.secondary', '&:hover': { bgcolor: 'action.hover' } }}
            >
              {members.length}
              <KeyboardDoubleArrowRightIcon sx={{ fontSize: 14 }} />
            </ButtonBase>
          </Tooltip>
        )}
        {action && (
          <Tooltip title={actionHint}>
            <IconButton
              size="small"
              sx={groupButtonSx}
              aria-label={actionHint}
              onClick={action.run}
            >
              <action.Icon sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
        )}
        <IconButton
          size="small"
          sx={groupButtonSx}
          aria-label={'Actions for ' + label}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <MoreHorizIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Stack>
      {children}
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        onClick={() => setAnchor(null)}
      >
        {members.length > 1 &&
          members.map((entry) => {
            const Icon = paneIcon(entry.profile ?? tab.profile, entry.tool);
            return (
              <MenuItem key={entry.id} selected={entry.id === front.id} onClick={() => store().activate(entry.id)}>
                <ListItemIcon>
                  <Icon fontSize="small" />
                </ListItemIcon>
                <ListItemText slotProps={{ primary: { noWrap: true, sx: { maxWidth: 300 } } }}>
                  {memberName(entry, tabs)}
                </ListItemText>
                {entry.id === front.id && <CheckIcon aria-label="In front" sx={{ ml: 1.5, fontSize: 18 }} />}
              </MenuItem>
            );
          })}
        {members.length > 1 && <Divider />}
        {members.length > 1 && (
          <MenuItem onClick={toggleLabels}>
            <ListItemIcon>
              {expanded ? (
                <KeyboardDoubleArrowLeftIcon fontSize="small" />
              ) : (
                <KeyboardDoubleArrowRightIcon fontSize="small" />
              )}
            </ListItemIcon>
            <ListItemText>{expanded ? 'Hide tabs' : 'Show tabs'}</ListItemText>
          </MenuItem>
        )}
        {placementItems(actions)}
        {labels.get(front.id)?.tile && placementItems([saveSplitAction(front.id)])}
        {action && <Divider />}
        <MenuItem onClick={() => void requestCloseTabs(members.map((item) => item.id))}>
          <ListItemIcon>{kept ? <LinkOffIcon fontSize="small" /> : <CloseIcon fontSize="small" />}</ListItemIcon>
          <ListItemText>{kept ? 'Detach session' : 'Close group'}</ListItemText>
        </MenuItem>
        {kept && (
          <MenuItem
            disabled={!sessionTab}
            sx={{ color: statusTextColor('error') }}
            onClick={() => {
              if (sessionTab) void askEndGroupSession(sessionTab);
            }}
          >
            <ListItemIcon sx={{ color: 'inherit' }}>
              <CloseIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText secondary={!sessionTab && 'Reconnect to end this session'}>End session…</ListItemText>
          </MenuItem>
        )}
      </Menu>
    </Stack>
  );
}

const LAYOUTS: readonly { mode: GroupLayout; label: string; from: number }[] = [
  { mode: 'columns', label: 'Columns', from: 2 },
  { mode: 'rows', label: 'Rows', from: 2 },
  { mode: 'grid', label: 'Grid', from: 4 },
  { mode: 'left', label: 'Main left', from: 3 },
  { mode: 'right', label: 'Main right', from: 3 },
];

/** One row of layouts to pick from, each drawn as the window would look with it. */
function LayoutChoices({
  title,
  count,
  preview,
  onPick,
  alone,
}: {
  title: string;
  count: number;
  preview: (mode: GroupLayout) => { root: PaneNode; active: string };
  onPick: (mode: GroupLayout) => void;
  /** The way back to one at a time, ahead of the ways to share the screen. */
  alone?: { label: string; root: PaneNode; active: string; onPick: () => void };
}) {
  const choices = [
    ...(alone ? [{ key: 'alone', label: alone.label, diagram: alone, pick: alone.onPick }] : []),
    ...LAYOUTS.filter((layout) => count >= layout.from).map(({ mode, label }) => ({
      key: mode,
      label,
      diagram: preview(mode),
      pick: () => onPick(mode),
    })),
  ];
  return (
    <Box component="li" sx={{ listStyle: 'none', px: 0.75, pb: 0.5 }}>
      <Typography variant="caption" color="textSecondary" sx={{ display: 'block', px: 1.25, pt: 0.25 }}>
        {title}
      </Typography>
      <Stack direction="row" component="ul" sx={{ m: 0, p: 0 }}>
        {choices.map(({ key, label, diagram, pick }) => (
          <MenuItem
            key={key}
            onClick={pick}
            sx={{
              flexDirection: 'column',
              gap: 0.5,
              px: 1.25,
              borderRadius: '6px',
              fontSize: 12,
              color: 'text.secondary',
              '&:hover, &.Mui-focusVisible': { color: 'text.primary' },
            }}
          >
            <LayoutDiagram root={diagram.root} active={diagram.active} width={56} />
            {label}
          </MenuItem>
        ))}
      </Stack>
    </Box>
  );
}

/**
 * The actions of a row of tabs, at its far end: what to open, how to split
 * what it shows, and how its panes are laid out. Each tab view has them for
 * itself.
 */
export function GroupActions({ viewId }: { viewId?: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const view = useTabsStore((s) => (viewId ? s.tabViews.find((item) => item.id === viewId) : undefined));
  const groups = useTabsStore((s) => view?.groups ?? s.groups);
  const stage = useTabsStore((s) => (view ? view.stage : s.stage));
  const tab = useTabsStore((s) => s.tabs.find((item) => item.id === (view ? view.front : s.activeId)));
  const activePaneId = useTabsStore((s) => s.activePaneId);
  const paneId = tab?.paneId ?? activePaneId;
  // A pane fills its own tab view, so the way back is offered in that view's row.
  const zoomedPaneId = useTabsStore((s) => {
    const zoomed = s.zoomedPaneId;
    return zoomed && groups?.some((group) => group.root.id === zoomed) ? zoomed : null;
  });
  const roomForView = useTabsStore(canAddTabView);
  const newTabChord = useChordLabel('tab.new');
  const newViewChord = useChordLabel('tab-view.new');
  const splitRightChord = useChordLabel('pane.split.right');
  const splitDownChord = useChordLabel('pane.split.down');
  const splitViewChord = useChordLabel('tab-view.split');
  const zoomChord = useChordLabel('pane.zoom');
  const equalizeChord = useChordLabel('pane.equalize');
  const inherits = usePrefsStore((s) => s.splitInheritsSession);
  const store = useTabsStore.getState;
  /** What a button of this row does, it does in this tab view. */
  const here = () => {
    if (viewId) store().focusTabView(viewId);
  };
  // The tab in focus, when it is a session: what is split, as the keys split it.
  const session = groups && tab?.profile && tab.tool !== 'new' ? tab : undefined;
  const copies = splitCopiesSession(session, inherits);
  const stagePanes = stage ? countPanes(stage) : 0;
  const laidOut = tab && groups && stage && stagePanes > 1;
  const buttonSx = { alignSelf: 'center' } as const;
  return (
    <>
      <Tooltip title="New">
        <IconButton
          size="small"
          aria-label="New"
          aria-haspopup="menu"
          aria-expanded={adding ? 'true' : undefined}
          data-muxus-new=""
          onClick={(event) => setAdding(event.currentTarget)}
          sx={buttonSx}
        >
          <AddIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {/* The menu opens over the button, with "New tab" under the pointer: a second click there is a new tab. */}
      <Menu
        open={!!adding}
        anchorEl={adding}
        onClose={() => setAdding(null)}
        onClick={() => setAdding(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        slotProps={{ paper: { sx: { mt: -1, ml: -1.5 } } }}
      >
        <MenuItem
          onClick={() => {
            here();
            choosePane({});
          }}
        >
          <ListItemIcon>
            <TabOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>New tab</ListItemText>
          <ChordHint chord={newTabChord} />
        </MenuItem>
        <MenuItem
          disabled={!roomForView}
          onClick={() => {
            here();
            chooseInTabView();
          }}
        >
          <ListItemIcon>
            <TabViewRightIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>New tab view</ListItemText>
          <ChordHint chord={newViewChord} />
        </MenuItem>
      </Menu>
      {(session || laidOut) && <Divider orientation="vertical" flexItem sx={{ my: 0.75, mx: 0.25 }} />}
      {/* Ahead of the split buttons: the row grows to the left, so those stay under the pointer. */}
      {laidOut && (
        <>
          <Tooltip title="Pane layout">
            <IconButton
              size="small"
              aria-label="Pane layout"
              aria-haspopup="menu"
              aria-expanded={anchor ? 'true' : undefined}
              // The layout is the window's: a terminal must not take the focus from the menu.
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => setAnchor(event.currentTarget)}
              sx={buttonSx}
            >
              <ViewQuiltOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
          {zoomedPaneId && (
            <Tooltip title={withChord('Restore panes', zoomChord)}>
              <IconButton
                size="small"
                aria-label="Restore panes"
                onClick={() => {
                  store().toggleZoom(zoomedPaneId);
                  focusActiveTab();
                }}
                // Blue marks a pane that fills the window for now, with the others still behind it.
                sx={{ ...buttonSx, color: 'primary.main' }}
              >
                <CloseFullscreenOutlinedIcon sx={{ fontSize: 15 }} />
              </IconButton>
            </Tooltip>
          )}
          <Menu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} onClick={() => setAnchor(null)}>
            <LayoutChoices
              title="Panes on screen"
              count={stagePanes}
              preview={(mode) => ({
                root: composeGroups(groups, arrangePanes(stage, tab.id, mode)),
                active: paneId,
              })}
              onPick={(mode) => {
                here();
                store().layoutPanes(mode);
              }}
              alone={{
                label: 'Separate tabs',
                root: { type: 'pane', id: paneId, activeTabId: null },
                active: paneId,
                onPick: () => {
                  here();
                  arrangeOpenTabs('tabs');
                },
              }}
            />
            <Divider />
            <MenuItem
              onClick={() => {
                here();
                store().equalizePanes();
              }}
            >
              <ListItemIcon>
                <GridViewOutlinedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>Even out panes</ListItemText>
              <ChordHint chord={equalizeChord} />
            </MenuItem>
            {placementItems([saveSplitAction(tab.id)])}
          </Menu>
        </>
      )}
      {session && (
        <>
          <Tooltip title={withChord(splitLabel(copies, 'right'), splitRightChord)}>
            <IconButton
              size="small"
              aria-label={splitLabel(copies, 'right')}
              onClick={() => splitBeside(session, 'right')}
              sx={buttonSx}
            >
              <VerticalSplitOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
          <Tooltip title={withChord(splitLabel(copies, 'down'), splitDownChord)}>
            <IconButton
              size="small"
              aria-label={splitLabel(copies, 'down')}
              onClick={() => splitBeside(session, 'down')}
              sx={buttonSx}
            >
              <HorizontalSplitOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
          <Tooltip title={withChord('Split tab view', splitViewChord)}>
            {/* A disabled button shows no tooltip of its own: the span keeps it. */}
            <Box component="span" sx={{ display: 'inline-flex', alignSelf: 'center' }}>
              <IconButton
                size="small"
                aria-label="Split tab view"
                disabled={!roomForView}
                onClick={() => {
                  here();
                  splitTabView(session);
                }}
              >
                <TabViewIcon sx={{ fontSize: 17 }} />
              </IconButton>
            </Box>
          </Tooltip>
        </>
      )}
    </>
  );
}

/** The bar on top of each pane of a layout: what the pane holds, and the pane's own actions. */
export function PaneHeading({ tab, label }: { tab: TerminalTab; label: TabLabel }) {
  const headers = useTabsStore((s) => s.groupHeaders);
  const sessionHostIcon = useSessionHostIcon();
  // In a group the label in the strip wears the host's color, once for all its panes.
  const color = headers || tab.status === 'closed' ? undefined : tab.color;
  const title = headers ? memberName(tab) : tabTitleHint(tab);
  const addedTo = useTabsStore((s) => s.tabs.find((item) => item.id === tab.newPane?.source));
  const owner = tab.profile && (headers || tab.autoTitle !== undefined || tab.newPane) ? groupName(addedTo ?? tab) : '';
  const closeAction = usePrefsStore((s) => s.keptTabCloseAction);
  const closeLabel = useTabsStore((s) => closeButtonLabel(tab, closeAction, s.tabs));
  const focused = useTabsStore((s) => s.activeId === tab.id);
  const store = useTabsStore.getState;
  const tabId = tab.id;
  const actionSlot = useCallback(
    (element: HTMLDivElement) => {
      offerPaneActionSlot(tabId, element);
      return () => withdrawPaneActionSlot(tabId, element);
    },
    [tabId],
  );
  return (
    <Stack
      direction="row"
      data-muxus-pane-heading={tab.id}
      data-muxus-layout={label.tile?.index}
      data-pane-id={tab.paneId}
      component="header"
      data-muxus-linked={label.number}
      aria-label={title}
      {...tabDragHandlers(tab)}
      onMouseDown={(event) => {
        keepFocusOnPress(event);
        // There is no menu here: a right click leaves the keyboard where it is.
        if (event.button === 2) event.preventDefault();
      }}
      onClick={(event) => {
        // A press that did not become a drag has taken the keyboard from the pane all the same.
        if (!(event.target as Element).closest('button')) focusTab(tab.id);
      }}
      onDoubleClick={() => store().toggleZoom(tab.paneId)}
      style={color ? ({ [TAB_COLOR_VAR]: color } as CSSProperties) : undefined}
      sx={(theme) => ({
        ...(color && tabInkSx(theme)),
        height: 30,
        flexShrink: 0,
        cursor: 'grab',
        userSelect: 'none',
        bgcolor: focused
          ? `color-mix(in srgb, ${layoutAccent(theme, label.tile?.index ?? 0)} 9%, ${theme.palette.sidebar})`
          : 'sidebar',
        pl: 1.25,
        pr: 0.5,
        gap: 0.75,
        alignItems: 'center',
        borderBottom: 1,
        borderColor: 'divider',
        // A sliver of a pane keeps its name and its close button.
        containerType: 'inline-size',
        '@container (max-width: 200px)': { '& .muxus-pane-heading-extra': { display: 'none' } },
        '& .MuiIconButton-root': { cursor: 'pointer' },
        '@media (hover: hover)': {
          '&:not(:hover):not(:focus-within) > .MuiIconButton-root': { opacity: 0 },
        },
        color: focused ? 'text.primary' : 'text.secondary',
      })}
    >
      <Box component="span" sx={{ display: 'flex', flexShrink: 0, color: color ? 'var(--tab-ink)' : 'inherit' }}>
        <TabMark tab={tab} grouped={headers} hostIcon={sessionHostIcon} size={15} />
      </Box>
      <Typography
        noWrap
        title="Drag to move this pane or drop it on the sidebar to remove it from the split. Double-click to maximize."
        sx={{ ...stripTextSx, fontWeight: focused ? 600 : 500, color: 'inherit' }}
      >
        {title}
      </Typography>
      <Typography noWrap sx={{ ...stripTextSx, fontSize: 12, fontWeight: 450, color: 'text.secondary', flex: 1 }}>
        {owner === title ? '' : owner}
      </Typography>
      {/* What the pane shows puts its own actions here, apart from the pane's. */}
      <Box
        ref={actionSlot}
        className="muxus-pane-heading-extra"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          '&:empty': { display: 'none' },
          '&::after': { content: '""', width: '1px', height: 14, ml: 0.25, bgcolor: 'divider' },
          '& .MuiIconButton-root': { p: '5px' },
          '& .MuiSvgIcon-root': { fontSize: 15 },
          '& .MuiCircularProgress-root': { width: '15px !important', height: '15px !important' },
        }}
      />
      {tab.profile && tab.tool !== 'new' && (
        <Tooltip title="Add pane beside this one">
          <IconButton
            className="muxus-pane-heading-extra"
            size="small"
            aria-label="Add pane beside this one"
            onClick={() => choosePane({ source: tab.id })}
          >
            {/* The sign of a pane still to be filled, as its own tab wears it. */}
            <AddIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      )}
      {/* A heading is drawn only while several panes share the screen, so one can always leave. */}
      <Tooltip title="Remove from this split and keep the tab open">
        <IconButton
          className="muxus-pane-heading-extra"
          size="small"
          aria-label="Hide pane"
          onClick={() => void store().hidePanes([tab.id])}
        >
          <VisibilityOffOutlinedIcon sx={{ fontSize: 15 }} />
        </IconButton>
      </Tooltip>
      <Tooltip title="Maximize pane">
        <IconButton
          className="muxus-pane-heading-extra"
          size="small"
          aria-label="Maximize pane"
          onClick={() => {
            store().toggleZoom(tab.paneId);
            focusActiveTab();
          }}
        >
          <OpenInFullOutlinedIcon sx={{ fontSize: 14 }} />
        </IconButton>
      </Tooltip>
      <Tooltip title={closeLabel}>
        <IconButton size="small" aria-label={closeLabel} onClick={() => void requestCloseTabTerminal(tab)}>
          <CloseIcon sx={{ fontSize: 15 }} />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}
