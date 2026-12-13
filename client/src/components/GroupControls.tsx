import { useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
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
import LayersIcon from '@mui/icons-material/LayersOutlined';
import FolderIcon from '@mui/icons-material/FolderOutlined';
import GitIcon from '@mui/icons-material/AccountTreeOutlined';
import WorkIcon from '@mui/icons-material/ViewInArOutlined';
import PortsIcon from '@mui/icons-material/SwapHoriz';
import StatsIcon from '@mui/icons-material/MonitorHeartOutlined';
import LayoutIcon from '@mui/icons-material/DashboardCustomizeOutlined';
import SplitIcon from '@mui/icons-material/VerticalSplitOutlined';
import MoreIcon from '@mui/icons-material/MoreHoriz';
import HideTabsIcon from '@mui/icons-material/KeyboardDoubleArrowLeft';
import ShowTabsIcon from '@mui/icons-material/KeyboardDoubleArrowRight';
import ExpandIcon from '@mui/icons-material/OpenInFullOutlined';
import CollapseIcon from '@mui/icons-material/CloseFullscreenOutlined';
import CheckIcon from '@mui/icons-material/Check';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import CloseIcon from '@mui/icons-material/Close';
import { choosePane, closeButtonLabel, connectionProtocol, groupName, memberName } from '../pane-actions.js';
import { askEndGroupSession } from '../rex-actions.js';
import { canEndTabSession, serverName } from '../rex-sessions.js';
import { requestCloseTabTerminal, requestCloseTabs } from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type PaneNode, type TerminalTab } from '../state/tabs.js';
import {
  arrangeGroup,
  composeGroups,
  groupMembers,
  groupOf,
  keptSession,
  type GroupLayout,
  type TabGroup,
} from '../state/tab-groups.js';
import { findPane, flattenPaneLayout } from '../state/workspace-layout.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import { statusTextColor } from '../theme.js';
import { sessionPaneIcon } from './host-kind-icon.js';
import { TAB_COLOR_VAR, tabInkSx } from './tab-style.js';

export const toolIcons = {
  files: FolderIcon,
  ports: PortsIcon,
  git: GitIcon,
  workloads: WorkIcon,
  stats: StatsIcon,
};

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
          opacity={active === pane.id ? 1 : 0.4}
        />
      ))}
    </Box>
  );
}

/** Standalone views share the same split actions as session groups. */
export function groupSplitItem(group: TabGroup, stage: PaneNode | null, onClose?: () => void) {
  if (!stage) return null;
  const visible = !!findPane(stage, group.key);
  if (visible && stage.type !== 'split') return null;
  return (
    <MenuItem
      onClick={() => {
        const state = useTabsStore.getState();
        if (visible) state.removeGroupFromSplit(group.key);
        else state.showBeside(group.focused, 'right');
        onClose?.();
      }}
    >
      <ListItemIcon>{visible ? <CollapseIcon fontSize="small" /> : <SplitIcon fontSize="small" />}</ListItemIcon>
      {visible ? 'Remove from split' : 'Show alongside'}
    </MenuItem>
  );
}

export function SessionTabGroup({
  group,
  tab,
  children,
  headerRef,
  current,
  folded,
  toggleLabels,
}: {
  group: TabGroup;
  tab: TerminalTab;
  children: ReactNode;
  headerRef?: Ref<HTMLDivElement>;
  current: boolean;
  folded: boolean;
  toggleLabels: () => void;
}) {
  const tabs = useTabsStore((s) => s.tabs);
  const unread = useTabsStore((s) => s.unreadOutputIds);
  const stage = useTabsStore((s) => s.stage);
  const visible = stage && !!findPane(stage, group.key);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const members = groupMembers(group, tabs);
  const kept = keptSession(tab.profile);
  const sessionTab = kept && (canEndTabSession(tab) ? tab : members.find(canEndTabSession));
  const label = groupName(tab);
  const kind = kept ? serverName(kept.kind) : connectionProtocol(tab.profile) ?? 'Normal';
  const expanded = current && !folded;
  const showCount = !expanded && members.length > 1;
  const hint = `${label} · ${kind}${kept ? ' session' : ''}`;
  const state = useTabsStore.getState();
  const color = members.find((item) => item.color)?.color;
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
        ml: 0.75,
        gap: '2px',
        borderRadius: '7px',
        ...(color && tabInkSx(theme)),
        '--group-bg': current
          ? `color-mix(in oklab, ${color ? 'var(--tab-ink)' : theme.palette.primary.main} ${theme.palette.mode === 'dark' ? 20 : 12}%, ${theme.palette.sidebar})`
          : visible ? theme.palette.action.selected : theme.palette.action.hover,
        bgcolor: 'var(--group-bg)',
      })}
    >
      <Stack
        ref={headerRef}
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
            bgcolor: 'var(--group-bg)',
            pr: '4px',
            '&::after': {
              content: '""',
              height: 13,
              width: '1px',
              bgcolor: 'divider',
            },
          }),
        }}
      >
        <Tooltip title={group.root.type === 'split' ? hint + ' · Show split layout' : hint}>
          <ButtonBase
            onClick={() => {
              state.activate(tab.id, { showSplits: true });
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
              gap: 0.625,
              borderRadius: '5px',
              '&:focus-visible': { outline: '1px solid currentColor', outlineOffset: -1 },
              '&:hover': { bgcolor: 'action.hover' },
              // Reserve half the visible space for the selected tab, then allow for the menu.
              maxWidth: expanded ? 'clamp(68px, var(--tab-room, 100cqw) / 2 - 32px, 224px)' : 224,
              textAlign: 'left',
              color: visible ? 'text.primary' : 'text.secondary',
            }}
          >
            <LayersIcon sx={{ fontSize: 16, color: color ? 'var(--tab-ink)' : current ? 'primary.main' : 'text.secondary' }} />
            <Typography component="span" noWrap sx={{ fontSize: 12.5, lineHeight: '16px', fontWeight: 600 }}>
              {label}
            </Typography>
            <Box
              component="span"
              sx={{
                flexShrink: 0,
                whiteSpace: 'nowrap',
                color: kept ? statusTextColor(kept.kind === 'rex' ? 'warning' : 'success') : 'text.secondary',
                fontSize: 11,
                fontWeight: 500,
                lineHeight: '14px',
                ...(expanded && { '@container (max-width: 480px)': { display: 'none' } }),
              }}
            >
              {kind}
              {showCount && <Box component="span" sx={{ color: 'text.secondary' }}> · {members.length}</Box>}
            </Box>
            {members.some((item) => unread.has(item.id)) && (
              <Box sx={{ width: 6, height: 6, flexShrink: 0, borderRadius: '50%', bgcolor: 'primary.main' }} />
            )}
          </ButtonBase>
        </Tooltip>
        <IconButton
          size="small"
          sx={{ width: 23, height: 23, color: 'text.secondary' }}
          aria-label={'Actions for ' + label}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <MoreIcon sx={{ fontSize: 15 }} />
        </IconButton>
      </Stack>
      {children}
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        onClick={() => setAnchor(null)}
        slotProps={{ list: { sx: { '& .MuiMenuItem-root .MuiListItemIcon-root': { minWidth: 28 } } } }}
      >
        {members.length > 1 && members.map((entry) => (
          <MenuItem key={entry.id} selected={entry.id === group.focused} onClick={() => state.activate(entry.id)}>
            <ListItemIcon>{entry.id === group.focused && <CheckIcon fontSize="small" />}</ListItemIcon>
            <Typography noWrap sx={{ maxWidth: 300 }}>{memberName(entry, tabs)}</Typography>
          </MenuItem>
        ))}
        {members.length > 1 && <Divider />}
        {current && members.length > 1 && (
          <MenuItem onClick={toggleLabels}>
            <ListItemIcon>{folded ? <ShowTabsIcon fontSize="small" /> : <HideTabsIcon fontSize="small" />}</ListItemIcon>
            {folded ? 'Show tab labels' : 'Hide tab labels'}
          </MenuItem>
        )}
        {groupSplitItem(group, stage)}
        <MenuItem onClick={() => void requestCloseTabs(members.map((item) => item.id))}>
          <ListItemIcon>{kept ? <LinkOffIcon fontSize="small" /> : <CloseIcon fontSize="small" />}</ListItemIcon>
          {kept ? 'Detach session' : 'Close group'}
        </MenuItem>
        {kept && (
          <MenuItem
            disabled={!sessionTab}
            sx={{ color: statusTextColor('error') }}
            onClick={() => { if (sessionTab) void askEndGroupSession(sessionTab); }}
          >
            <ListItemIcon sx={{ color: 'inherit' }}><CloseIcon fontSize="small" /></ListItemIcon>
            <ListItemText secondary={!sessionTab && 'Reconnect to end this session'}>End session…</ListItemText>
          </MenuItem>
        )}
      </Menu>
    </Stack>
  );
}

export function GroupActions() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const groups = useTabsStore((s) => s.groups);
  const paneId = useTabsStore((s) => s.activePaneId);
  const stage = useTabsStore((s) => s.stage);
  const current = groups && groupOf(groups, paneId);
  const state = useTabsStore.getState();
  const tab = useTabsStore((s) => s.tabs.find((item) => item.id === current?.focused));
  const zoom = useTabsStore((s) => s.zoomedPaneId);
  const restoreLabel = stage?.type === 'split' ? 'Restore layout' : 'Show splits';
  const modes: [GroupLayout, string][] = [
    ['columns', 'Columns'],
    ['rows', 'Rows'],
    ['grid', 'Grid'],
    ['left', 'Main left'],
    ['right', 'Main right'],
  ];
  const arrangements = (tree: PaneNode, active: string, title: string, arrange: (mode: GroupLayout) => void) => {
    if (tree.type === 'pane') return null;
    const count = flattenPaneLayout(tree).panes.length;
    const preview = (mode: GroupLayout) => {
      const arranged = arrangeGroup(tree, active, mode);
      if (!groups || !current || !stage) return arranged;
      if (tree === stage) return composeGroups(groups, arranged);
      return composeGroups(
        groups.map((group) => (group === current ? { ...group, tabsOnly: false, root: arranged } : group)),
        stage,
      );
    };
    return (
      <Box sx={{ mx: 0.75 }}>
        <Typography variant="caption" color="textSecondary" sx={{ px: 1.25 }}>
          {title}
        </Typography>
        <Stack direction="row">
          {modes
            .filter(([mode]) => mode === 'columns' || mode === 'rows' || count >= (mode === 'grid' ? 4 : 3))
            .map(([mode, name]) => (
              <MenuItem
                key={mode}
                sx={{ flexDirection: 'column', px: 1.25, gap: 0.5, fontSize: 12 }}
                onClick={() => arrange(mode)}
              >
                <Box sx={{ color: 'primary.main' }}>
                  <LayoutDiagram root={preview(mode)} active={paneId} width={58} />
                </Box>
                {name}
              </MenuItem>
            ))}
        </Stack>
      </Box>
    );
  };
  return (
    <>
      <Tooltip title="Start a session">
        <IconButton aria-label="Start a session" size="small" onClick={() => choosePane({})}>
          <AddIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {current && tab?.profile && (
        <>
          <Button
            size="small"
            color="inherit"
            aria-label="Add pane"
            onClick={() => choosePane({ source: current.focused })}
            sx={{
              gap: 0.5,
              minWidth: 28,
              whiteSpace: 'nowrap',
              fontSize: 12.5,
              '@container (max-width: 700px)': { '& span': { display: 'none' } },
            }}
          >
            <SplitIcon sx={{ fontSize: 16 }} />
            <span>Add pane</span>
          </Button>
          {zoom && (
            <Tooltip title={restoreLabel}>
              <Button
                size="small"
                aria-label={restoreLabel}
                onClick={() => state.toggleZoom()}
                sx={{
                  minWidth: 28,
                  whiteSpace: 'nowrap',
                  '& svg': { display: 'none' },
                  '@container (max-width: 700px)': { '& span': { display: 'none' }, '& svg': { display: 'block' } },
                }}
              >
                <CollapseIcon sx={{ fontSize: 16 }} />
                <span>{restoreLabel}</span>
              </Button>
            </Tooltip>
          )}
          <Button
            color="inherit"
            aria-label="Layout"
            size="small"
            onClick={(e) => setAnchor(e.currentTarget)}
            sx={{
              gap: 0.5,
              minWidth: 28,
              fontSize: 12.5,
              '@container (max-width: 700px)': { '& span': { display: 'none' } },
            }}
          >
            {state.root.type === 'split' && !zoom ? (
              <LayoutDiagram root={state.root} active={paneId} width={22} />
            ) : (
              <LayoutIcon sx={{ fontSize: 16 }} />
            )}
            <span>Layout</span>
          </Button>
          <Menu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)} onClick={() => setAnchor(null)}>
            {stage && arrangements(stage, current.key, 'Visible groups', state.layoutTargets)}
            {arrangements(current.root, paneId, 'Panes · ' + groupName(tab), state.layoutGroup)}
            {current.root.type === 'split' && (
              <MenuItem onClick={state.toggleGroupTabs}>
                {current.tabsOnly ? 'Restore split layout' : 'View as tabs'}
              </MenuItem>
            )}
            <MenuItem onClick={() => choosePane({ source: current.focused, other: true })}>
              Split with another host…
            </MenuItem>
            {state.root.type === 'split' && <MenuItem onClick={state.equalizePanes}>Balance splits</MenuItem>}
          </Menu>
        </>
      )}
    </>
  );
}

export function PaneHeading({ tab }: { tab: TerminalTab }) {
  const Icon = tab.tool ? toolIcons[tab.tool] : sessionPaneIcon(tab.profile?.kind ?? 'local');
  const title = useTabsStore((s) => memberName(tab, s.tabs));
  const closeAction = usePrefsStore((s) => s.keptTabCloseAction);
  const closeLabel = useTabsStore((s) => closeButtonLabel(tab, closeAction, s.tabs));
  const focused = useTabsStore((s) => s.activeId === tab.id);
  const zoomed = useTabsStore((s) => s.zoomedPaneId === tab.paneId);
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
        useTabsStore.getState().swapPanes(event.dataTransfer.getData('application/x-muxus-pane'), tab.paneId);
      }}
      onDoubleClick={() => useTabsStore.getState().toggleZoom(tab.paneId)}
      sx={{
        height: 30,
        cursor: 'grab',
        bgcolor: focused ? 'action.selected' : 'sidebar',
        px: 0.75,
        gap: 0.5,
        alignItems: 'center',
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Icon sx={{ fontSize: 15, color: tab.color ?? 'primary.main' }} />
      <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 550 }}>
        {title}
      </Typography>
      <Typography noWrap sx={{ fontSize: 12, color: 'text.secondary', flex: 1 }}>
        {groupName(tab)}
      </Typography>
      <IconButton size="small" aria-label="Split this pane" onClick={() => choosePane({ source: tab.id })}>
        <SplitIcon sx={{ fontSize: 15 }} />
      </IconButton>
      <IconButton
        size="small"
        aria-label={zoomed ? 'Restore layout' : 'Maximize pane'}
        onClick={() => useTabsStore.getState().toggleZoom(tab.paneId)}
      >
        <ExpandIcon sx={{ fontSize: 15 }} />
      </IconButton>
      <Tooltip title={closeLabel}>
        <IconButton size="small" aria-label={closeLabel} onClick={() => void requestCloseTabTerminal(tab)}>
          <CloseIcon sx={{ fontSize: 15 }} />
        </IconButton>
      </Tooltip>
    </Stack>
  );
}
