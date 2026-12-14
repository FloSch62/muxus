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
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import KeyboardDoubleArrowLeftIcon from '@mui/icons-material/KeyboardDoubleArrowLeft';
import KeyboardDoubleArrowRightIcon from '@mui/icons-material/KeyboardDoubleArrowRight';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInFullOutlinedIcon from '@mui/icons-material/OpenInFullOutlined';
import TabOutlinedIcon from '@mui/icons-material/TabOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { useChordLabel } from '../keymap/hints.js';
import { choosePane, closeButtonLabel, connectionProtocol, groupName, memberName } from '../pane-actions.js';
import { askEndGroupSession } from '../rex-actions.js';
import { canEndTabSession, serverName } from '../rex-sessions.js';
import { requestCloseTabTerminal, requestCloseTabs } from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type PaneNode, type SessionTab, type TerminalTab } from '../state/tabs.js';
import {
  arrangeGroup,
  composeGroups,
  groupMembers,
  groupOf,
  keptSession,
  type GroupLayout,
  type StripGroup,
  type TabGroup,
} from '../state/tab-groups.js';
import { flattenPaneLayout } from '../state/workspace-layout.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import { statusTextColor } from '../theme.js';
import { ChordHint, withChord } from './ChordHint.js';
import { EnvironmentLogo } from './environments/environment-icons.js';
import { useSessionHostIcon } from './host-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { offerPaneActionSlot, withdrawPaneActionSlot } from './pane-action-slots.js';
import { paneIcon, viewTabIcon } from './pane-icons.js';
import { TAB_COLOR_VAR, groupSurfaceSx } from './tab-style.js';

/** Chrome text beside the tabs: their size, weight and tracking (see treeLabelSx). */
const stripTextSx = { fontSize: 13, lineHeight: '16px', letterSpacing: -0.1 } as const;

/** A pane layout in miniature. It takes the text color; the pane in `active` stands out. */
export function LayoutDiagram({ root, active, width = 48 }: { root: PaneNode; active: string; width?: number }) {
  const { panes } = flattenPaneLayout(root);
  return (
    <Box component="svg" aria-hidden viewBox="0 0 64 42" sx={{ width, flexShrink: 0, display: 'block' }}>
      {panes.map(({ rect, pane }) => (
        <rect
          key={pane.id}
          x={rect.x * 64 + 1}
          y={rect.y * 42 + 1}
          width={Math.max(1, rect.width * 64 - 2)}
          height={Math.max(1, rect.height * 42 - 2)}
          fill="currentColor"
          rx={2}
          opacity={active === pane.id ? 0.85 : 0.28}
        />
      ))}
    </Box>
  );
}

/** The first action is also available directly beside the group name. */
const PLACEMENT_ACTIONS = {
  single: [],
  background: [
    {
      label: 'Show to the right',
      Icon: VerticalSplitOutlinedIcon,
      run: (group: TabGroup) => useTabsStore.getState().showBeside(group.focused, 'right'),
    },
    {
      label: 'Show below',
      Icon: HorizontalSplitOutlinedIcon,
      run: (group: TabGroup) => useTabsStore.getState().showBeside(group.focused, 'down'),
    },
  ],
  split: [
    {
      label: 'Move to background',
      Icon: VisibilityOffOutlinedIcon,
      run: (group: TabGroup) => useTabsStore.getState().removeGroupFromSplit(group.key),
    },
  ],
};

/** Standalone views share the same placement choices as session groups. */
export function groupPlacementItems({ group, placement }: StripGroup, onClose?: () => void) {
  return PLACEMENT_ACTIONS[placement].map(({ label, Icon, run }) => (
    <MenuItem
      key={label}
      onClick={() => {
        run(group);
        onClose?.();
      }}
    >
      <ListItemIcon>
        <Icon fontSize="small" />
      </ListItemIcon>
      <ListItemText>{label}</ListItemText>
    </MenuItem>
  ));
}

/**
 * What a group is, at a glance: the mark of the Rex or tmux session it shows,
 * or the icon of its host. What each of its panes holds is the tabs' to say.
 */
export function GroupMark({ tab }: { tab: SessionTab }) {
  const sessionHostIcon = useSessionHostIcon();
  const kept = keptSession(tab.profile);
  if (kept) return <EnvironmentLogo kind={kept.kind} size={15} />;
  if (tab.profile.kind === 'local') {
    // This computer, as the file browser and the forwarding diagrams draw it.
    return <LocalShellIcon launch={tab.profile} size={15} fallback={<ComputerOutlinedIcon sx={{ fontSize: 16 }} />} />;
  }
  const HostIcon = sessionHostIcon(tab.profile);
  return <HostIcon sx={{ fontSize: 16 }} />;
}

export function SessionTabGroup({
  entry,
  tab,
  children,
  headerRef,
  current,
  toggleLabels,
}: {
  entry: StripGroup;
  /** The group's tab in front, which names the group. */
  tab: SessionTab;
  children: ReactNode;
  headerRef?: Ref<HTMLDivElement>;
  current: boolean;
  toggleLabels: () => void;
}) {
  const tabs = useTabsStore((s) => s.tabs);
  const unread = useTabsStore((s) => s.unreadOutputIds);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { group, members, placement, expanded, color } = entry;
  const visible = placement !== 'background';
  const action = PLACEMENT_ACTIONS[placement][0];
  const kept = keptSession(tab.profile);
  const sessionTab = kept && (canEndTabSession(tab) ? tab : members.find(canEndTabSession));
  const label = groupName(tab);
  const kind = kept
    ? serverName(kept.kind) + ' session'
    : (connectionProtocol(tab.profile) ?? (tab.profile.kind === 'local' ? 'Local terminals' : 'SSH'));
  const hint = `${label} · ${kind}`;
  const actionHint = visible ? `Move ${label} to the background` : `Show ${label} to the right`;
  const store = useTabsStore.getState;
  return (
    <Stack
      direction="row"
      component="fieldset"
      aria-label={hint}
      style={color ? ({ [TAB_COLOR_VAR]: color } as CSSProperties) : undefined}
      sx={(theme) => ({
        flexShrink: 0,
        alignSelf: 'center',
        alignItems: 'stretch',
        height: 27,
        border: 0,
        m: 0,
        p: '2px',
        mr: 0.75,
        gap: '2px',
        borderRadius: '7px',
        ...groupSurfaceSx(theme, { current, colored: !!color, expanded }),
      })}
    >
      <Stack
        ref={headerRef}
        data-muxus-group-header
        direction="row"
        sx={{
          alignItems: 'center',
          borderRadius: '5px',
          ...(expanded && {
            // Keep the group name in sight while its members scroll underneath.
            '@container (min-width: 400px)': {
              position: 'sticky',
              left: 'var(--group-inset)',
              zIndex: 1,
              boxShadow: '3px 0 4px var(--group-bg)',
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
        <Tooltip title={group.root.type === 'split' ? hint + ' · Show split layout' : hint}>
          <ButtonBase
            onClick={() => {
              store().activate(group.focused, { showSplits: true });
              // The already active terminal won't get a new activation event after zooming out.
              if (current && (!tab.activeEditorPath || tab.terminalShown)) terminalHandle(tab.id)?.focus();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setAnchor(e.currentTarget);
            }}
            aria-label={hint}
            aria-current={current}
            sx={{
              height: '100%',
              pl: 0.75,
              pr: 0.25,
              gap: 0.75,
              borderRadius: '5px',
              '&:focus-visible': { outline: '1px solid currentColor', outlineOffset: -1 },
              '&:hover': { bgcolor: 'action.hover' },
              // Reserve half the visible space for a tab, then allow for the group buttons.
              maxWidth: expanded ? `clamp(68px, var(--tab-room, 100cqw) / 2 - ${action ? 55 : 32}px, 224px)` : 224,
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
                {label}
              </Typography>
              {!expanded && members.length > 1 && (
                <Box
                  component="span"
                  aria-label={`${members.length} panes`}
                  sx={{ fontSize: 11.5, fontWeight: 450, lineHeight: 1, color: 'text.secondary' }}
                >
                  {members.length}
                </Box>
              )}
            </Box>
            {members.some((item) => unread.has(item.id)) && (
              <Box
                component="span"
                sx={{ width: 6, height: 6, flexShrink: 0, borderRadius: '50%', bgcolor: 'primary.main' }}
              />
            )}
          </ButtonBase>
        </Tooltip>
        {action && (
          <Tooltip title={actionHint}>
            <IconButton
              size="small"
              sx={{ width: 23, height: 23, color: 'text.secondary' }}
              aria-label={actionHint}
              onClick={() => action.run(group)}
            >
              <action.Icon sx={{ fontSize: 15 }} />
            </IconButton>
          </Tooltip>
        )}
        <IconButton
          size="small"
          sx={{ width: 23, height: 23, color: 'text.secondary' }}
          aria-label={'Actions for ' + label}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <MoreHorizIcon sx={{ fontSize: 15 }} />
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
              <MenuItem key={entry.id} selected={entry.id === group.focused} onClick={() => store().activate(entry.id)}>
                <ListItemIcon>
                  <Icon fontSize="small" />
                </ListItemIcon>
                <ListItemText slotProps={{ primary: { noWrap: true, sx: { maxWidth: 300 } } }}>
                  {memberName(entry, tabs)}
                </ListItemText>
                {entry.id === group.focused && <CheckIcon aria-label="In front" sx={{ ml: 1.5, fontSize: 18 }} />}
              </MenuItem>
            );
          })}
        {members.length > 1 && <Divider />}
        {visible && members.length > 1 && (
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
        {groupPlacementItems(entry)}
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
}: {
  title: string;
  count: number;
  preview: (mode: GroupLayout) => { root: PaneNode; active: string };
  onPick: (mode: GroupLayout) => void;
}) {
  return (
    <Box component="li" sx={{ listStyle: 'none', px: 0.75, pb: 0.5 }}>
      <Typography variant="caption" color="textSecondary" sx={{ display: 'block', px: 1.25, pt: 0.25 }}>
        {title}
      </Typography>
      <Stack direction="row" component="ul" sx={{ m: 0, p: 0 }}>
        {LAYOUTS.filter((layout) => count >= layout.from).map(({ mode, label }) => (
          <MenuItem
            key={mode}
            onClick={() => onPick(mode)}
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
            <LayoutDiagram {...preview(mode)} width={56} />
            {label}
          </MenuItem>
        ))}
      </Stack>
    </Box>
  );
}

/** The strip's own actions, at its far end: what to open, and how the panes are laid out. */
export function GroupActions() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const groups = useTabsStore((s) => s.groups);
  const paneId = useTabsStore((s) => s.activePaneId);
  const stage = useTabsStore((s) => s.stage);
  const split = useTabsStore((s) => s.root.type === 'split');
  const zoomed = useTabsStore((s) => !!s.zoomedPaneId);
  const current = groups && groupOf(groups, paneId);
  const tab = useTabsStore((s) => s.tabs.find((item) => item.id === current?.focused));
  // A pane that is still asking is not what its group is called after.
  const named = useTabsStore((s) =>
    current && tab?.newPane ? groupMembers(current, s.tabs).find((item) => !item.newPane) : undefined,
  );
  const newTabChord = useChordLabel('tab.new');
  const zoomChord = useChordLabel('pane.zoom');
  const equalizeChord = useChordLabel('pane.equalize');
  const store = useTabsStore.getState;
  const session = current && tab?.profile ? { group: current, tab } : undefined;
  // One group filling the window shows its panes as tabs; leaving that view lays them out again.
  const restoreLabel = stage?.type === 'split' ? 'Restore layout' : 'Show panes side by side';
  const stagePanes = stage ? flattenPaneLayout(stage).panes.length : 0;
  const groupPanes = current ? flattenPaneLayout(current.root).panes.length : 0;
  const buttonSx = { alignSelf: 'center' } as const;
  return (
    <>
      <Tooltip title={withChord('New tab', newTabChord)}>
        <IconButton size="small" aria-label="New tab" onClick={() => choosePane({})} sx={buttonSx}>
          <AddIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {session && (
        <>
          <Divider orientation="vertical" flexItem sx={{ my: 0.75, mx: 0.25 }} />
          <Tooltip title="Add pane to the right">
            <IconButton
              size="small"
              aria-label="Add pane to the right"
              onClick={() => choosePane({ source: session.group.focused, direction: 'right' })}
              sx={buttonSx}
            >
              <VerticalSplitOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
          <Tooltip title="Add pane below">
            <IconButton
              size="small"
              aria-label="Add pane below"
              onClick={() => choosePane({ source: session.group.focused, direction: 'down' })}
              sx={buttonSx}
            >
              <HorizontalSplitOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>
          {(stagePanes > 1 || groupPanes > 1) && <Tooltip title="Layout">
            <IconButton
              size="small"
              aria-label="Layout"
              aria-haspopup="menu"
              aria-expanded={anchor ? 'true' : undefined}
              // The layout is the window's: a terminal must not take the focus from the menu.
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => setAnchor(event.currentTarget)}
              sx={buttonSx}
            >
              <ViewQuiltOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
          </Tooltip>}
          {zoomed && (
            <Tooltip title={withChord(restoreLabel, zoomChord)}>
              <IconButton
                size="small"
                aria-label={restoreLabel}
                onClick={() => store().toggleZoom()}
                // Blue marks a pane zoomed out of a layout that is still there behind it.
                sx={{ ...buttonSx, color: stage?.type === 'split' ? 'primary.main' : undefined }}
              >
                <CloseFullscreenOutlinedIcon sx={{ fontSize: 15 }} />
              </IconButton>
            </Tooltip>
          )}
          <Menu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} onClick={() => setAnchor(null)}>
            {stage && groups && stagePanes > 1 && (
              <LayoutChoices
                title="Groups on screen"
                count={stagePanes}
                preview={(mode) => ({
                  root: composeGroups(groups, arrangeGroup(stage, session.group.key, mode)),
                  active: paneId,
                })}
                onPick={(mode) => store().layoutTargets(mode)}
              />
            )}
            {stage && groups && groupPanes > 1 && (
              <LayoutChoices
                title={'Panes of ' + groupName(named ?? session.tab)}
                count={groupPanes}
                preview={(mode) => {
                  const root = arrangeGroup(session.group.root, paneId, mode);
                  const arranged = groups.map((group) =>
                    group === session.group ? { ...group, tabsOnly: false, root } : group,
                  );
                  return { root: composeGroups(arranged, stage), active: paneId };
                }}
                onPick={(mode) => store().layoutGroup(mode)}
              />
            )}
            {(stagePanes > 1 || groupPanes > 1) && <Divider />}
            {groupPanes > 1 && (
              <MenuItem onClick={() => store().toggleGroupTabs()}>
                <ListItemIcon>
                  {session.group.tabsOnly ? (
                    <ViewColumnOutlinedIcon fontSize="small" />
                  ) : (
                    <TabOutlinedIcon fontSize="small" />
                  )}
                </ListItemIcon>
                <ListItemText>{session.group.tabsOnly ? 'Show panes side by side' : 'Show panes as tabs'}</ListItemText>
              </MenuItem>
            )}
            {split && (
              <MenuItem onClick={() => store().equalizePanes()}>
                <ListItemIcon>
                  <GridViewOutlinedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Even out panes</ListItemText>
                <ChordHint chord={equalizeChord} />
              </MenuItem>
            )}
          </Menu>
        </>
      )}
    </>
  );
}

/** The bar on top of each pane of a layout: what the pane holds, and the pane's own actions. */
export function PaneHeading({ tab }: { tab: TerminalTab }) {
  const Icon = tab.profile ? paneIcon(tab.profile, tab.tool) : viewTabIcon(tab.view);
  const title = useTabsStore((s) => memberName(tab, s.tabs));
  // One of Muxus's own views belongs to no host, and a lone pane may be named after its host.
  const addedTo = useTabsStore((s) => s.tabs.find((item) => item.id === tab.newPane?.source));
  const owner = tab.profile ? groupName(addedTo ?? tab) : '';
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
      draggable
      onDragStart={(event) => event.dataTransfer.setData('application/x-muxus-pane', tab.paneId)}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-muxus-pane')) event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        store().swapPanes(event.dataTransfer.getData('application/x-muxus-pane'), tab.paneId);
      }}
      onDoubleClick={() => store().toggleZoom(tab.paneId)}
      sx={{
        height: 30,
        flexShrink: 0,
        cursor: 'grab',
        bgcolor: 'sidebar',
        pl: 1.25,
        pr: 0.5,
        gap: 0.75,
        alignItems: 'center',
        borderBottom: 1,
        borderColor: 'divider',
        // A sliver of a pane keeps its name and its close button.
        containerType: 'inline-size',
        '@container (max-width: 200px)': { '& .muxus-pane-heading-extra': { display: 'none' } },
        // The pane that has the keyboard reads as text; the others step back. The
        // host's color stays with the group's label in the strip, and the heading
        // names the host.
        color: focused ? 'text.primary' : 'text.secondary',
      }}
    >
      <Icon sx={{ fontSize: 15, flexShrink: 0 }} />
      <Typography noWrap sx={{ ...stripTextSx, fontWeight: 450, color: 'inherit' }}>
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
            <VerticalSplitOutlinedIcon sx={{ fontSize: 15 }} />
          </IconButton>
        </Tooltip>
      )}
      <Tooltip title="Maximize pane">
        <IconButton
          className="muxus-pane-heading-extra"
          size="small"
          aria-label="Maximize pane"
          onClick={() => store().toggleZoom(tab.paneId)}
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
