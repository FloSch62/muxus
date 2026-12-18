import { useCallback, useState, type ComponentType, type CSSProperties, type ReactNode, type Ref } from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import SvgIcon, { type SvgIconProps } from '@mui/material/SvgIcon';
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
import SaveAsOutlinedIcon from '@mui/icons-material/SaveAsOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import TabOutlinedIcon from '@mui/icons-material/TabOutlined';
import { useChordLabel } from '../keymap/hints.js';
import {
  chooseInTabView, choosePane, closeButtonLabel, connectionProtocol, groupName, memberName,
} from '../pane-actions.js';
import { askEndGroupSession } from '../rex-actions.js';
import { canEndTabSession, serverName } from '../rex-sessions.js';
import {
  requestCloseTabTerminal, requestCloseTabs, splitBeside, splitCopiesSession, splitTabView,
} from '../session-actions.js';
import { promptForText } from '../state/dialogs.js';
import { usePrefsStore } from '../state/prefs.js';
import { showErrorToast, showToast } from '../state/toast.js';
import { useWorkspacesStore } from '../state/workspaces.js';
import { nextWorkspaceName, saveSplitAsWorkspace } from '../workspace-persistence.js';
import {
  canHidePane,
  isOnScreen,
  tabLayout,
  tabViewOf,
  useTabsStore,
  type PaneDirection,
  type PaneNode,
  type SessionTab,
  type TerminalTab,
} from '../state/tabs.js';
import { canAddTabView, canMoveToNewView } from '../state/tab-views.js';
import { tabTitleHint } from '../tab-titles.js';
import {
  arrangePanes,
  composeGroups,
  keptSession,
  type GroupLayout,
  type StripGroup,
  type TabLabel,
} from '../state/tab-groups.js';
import { countPanes, flattenPaneLayout, panesInOrder } from '../state/workspace-layout.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import { statusTextColor } from '../theme.js';
import { ChordHint, withChord } from './ChordHint.js';
import { EnvironmentLogo } from './environments/environment-icons.js';
import { useSessionHostIcon } from './host-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { offerPaneActionSlot, withdrawPaneActionSlot } from './pane-action-slots.js';
import { paneIcon, tabIcon } from './pane-icons.js';
import { splitLabel } from './SplitMenuItems.js';
import { STICKY_GROUP_WIDTH, TAB_COLOR_VAR, groupSurfaceSx, layoutAccent, tabInkSx } from './tab-style.js';
import { tabDragHandlers } from './tab-drag-handlers.js';

/** Chrome text beside the tabs: their size, weight and tracking (see treeLabelSx). */
const stripTextSx = { fontSize: 13, lineHeight: '16px', letterSpacing: -0.1 } as const;
const groupButtonSx = { width: 27, height: 27, color: 'text.secondary' };

const DROP_HINTS = {
  join: { Icon: VerticalSplitOutlinedIcon, label: 'Tile right' },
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

/** A pane layout in miniature. It takes the text color; the pane in `active` stands out. */
export function LayoutDiagram({ root, active, width = 48 }: { root: PaneNode; active: string; width?: number }) {
  const { panes } = flattenPaneLayout(root);
  const gap = width < 30 ? 2.5 : 1;
  return (
    <Box component="svg" aria-hidden viewBox="0 0 64 42" sx={{ width, flexShrink: 0, display: 'block' }}>
      {panes.map(({ rect, pane }) => (
        <rect
          key={pane.id}
          x={rect.x * 64 + gap}
          y={rect.y * 42 + gap}
          width={Math.max(1, rect.width * 64 - 2 * gap)}
          height={Math.max(1, rect.height * 42 - 2 * gap)}
          fill="currentColor"
          rx={gap + 1}
          opacity={active === pane.id ? 1 : 0.3}
        />
      ))}
    </Box>
  );
}

/**
 * Two rows of tabs side by side, each over panes of its own: the window split
 * into tab views. `side` marks the one that is meant.
 */
export function TabViewIcon({ side, ...props }: SvgIconProps & { side?: 'left' | 'right' }) {
  return (
    <SvgIcon {...props}>
      {side && (
        <rect x={side === 'left' ? 3.8 : 12} y="5.8" width="8.2" height="12.4" rx="1.2" fill="currentColor" opacity="0.3" />
      )}
      <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M12 5v14M5.8 8.7h2.6M14.8 8.7h2.6" />
      </g>
    </SvgIcon>
  );
}
const TabViewLeftIcon = (props: SvgIconProps) => <TabViewIcon side="left" {...props} />;
const TabViewRightIcon = (props: SvgIconProps) => <TabViewIcon side="right" {...props} />;

/** Bring a tab into view beside the pane its own tab view has in focus. */
const showBesideFocus = (tabId: string, direction: PaneDirection) => {
  const state = useTabsStore.getState();
  const front = tabViewOf(state, tabId)?.front;
  const paneId = state.tabs.find((tab) => tab.id === front)?.paneId ?? state.activePaneId;
  state.placeTabBeside(tabId, paneId, direction);
};

interface PlacementAction {
  label: string;
  Icon: ComponentType<SvgIconProps>;
  run: () => void;
  /** Listed all the same, so that a menu reads alike wherever it is opened. */
  disabled?: boolean;
  /** The keys that do the same. */
  chord?: string;
}

function placementItems(actions: readonly PlacementAction[], onClose?: () => void) {
  return actions.map(({ label, Icon, run, disabled, chord }) => (
    <MenuItem
      key={label}
      disabled={disabled}
      onClick={() => {
        run();
        onClose?.();
      }}
    >
      <ListItemIcon>
        <Icon fontSize="small" />
      </ListItemIcon>
      <ListItemText>{label}</ListItemText>
      <ChordHint chord={chord} />
    </MenuItem>
  ));
}

/** The keys that split the pane in focus, as the menus and the buttons name them. */
export interface SplitChords {
  right?: string;
  down?: string;
}

async function saveSplit(tabId: string) {
  const { tabs } = useTabsStore.getState();
  const split = tabLayout(useTabsStore.getState(), tabId);
  if (!split) return;
  const { workspaces } = useWorkspacesStore.getState();
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const titles = panesInOrder(split).map((pane) => tabTitleHint(byId.get(pane.id)!));
  const name = await promptForText({
    title: 'Save split as workspace',
    description: (
      <Stack component="span" spacing={1}>
        <Stack component="span" direction="row" spacing={1.5} sx={{ alignItems: 'center', color: 'text.primary' }}>
          <LayoutDiagram root={split} active={tabId} />
          <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{titles.join(' · ')}</Box>
        </Stack>
        <span>Only these panes will be saved. Your current workspace will stay open.</span>
      </Stack>
    ),
    label: 'Workspace name',
    initialValue: nextWorkspaceName(workspaces),
    confirmLabel: 'Save',
    validate: (value) => {
      if (value.trim().length > 200) return 'Use at most 200 characters.';
      return workspaces.some((item) => item.name.toLocaleLowerCase() === value.trim().toLocaleLowerCase())
        ? 'A workspace with this name already exists.' : null;
    },
  });
  if (!name) return;
  try {
    const saved = await saveSplitAsWorkspace(tabId, name);
    showToast('success', `Saved workspace “${saved.name}”.`);
  } catch (error) {
    showErrorToast(error);
  }
}

function saveSplitAction(tabId: string): PlacementAction {
  const { ready, busy } = useWorkspacesStore.getState();
  return {
    label: 'Save split as workspace…', Icon: SaveAsOutlinedIcon, disabled: !ready || busy,
    run: () => void saveSplit(tabId),
  };
}

/** Out of sight, a tab comes to a side of the pane in focus. */
const showActions = (tabId: string): PlacementAction[] => [
  { label: 'Show to the right', Icon: VerticalSplitOutlinedIcon, run: () => showBesideFocus(tabId, 'right') },
  { label: 'Show below', Icon: HorizontalSplitOutlinedIcon, run: () => showBesideFocus(tabId, 'down') },
];

/**
 * What the tabs of a host can do together about their place on screen: one of
 * them comes into view, or those in view leave it or have it to themselves.
 * The first is also the button beside the group's name.
 */
function groupActions({ members, front, placement }: StripGroup): PlacementAction[] {
  if (placement === 'background') return showActions(front.id);
  if (placement === 'single') return [];
  const store = useTabsStore.getState;
  const ids = members.map((tab) => tab.id);
  return [
    { label: 'Hide', Icon: VisibilityOffOutlinedIcon, run: () => void store().hidePanes(ids) },
    { label: 'Show alone', Icon: CropSquareOutlinedIcon, run: () => store().showAlone(ids) },
  ];
}

/**
 * What a tab can do about its pane, in its own menu. Out of sight, it comes to
 * a side of the pane in focus. In view, it can be split, a pane of another
 * kind can be added beside it, and it can have the view to itself or leave it
 * while there is more on screen.
 */
/**
 * What a tab can do about the tab view it is in: take one of its own on a
 * side of it, or join the row of the tab view beside it.
 */
function tabViewActions(tab: TerminalTab): PlacementAction[] {
  const store = useTabsStore.getState;
  const state = store();
  const views = state.tabViews;
  const at = views.findIndex((view) => view.groups.some((group) => group.key === tab.id));
  if (at < 0) return [];
  const sides = ['left', 'right'] as const;
  const icon = { left: TabViewLeftIcon, right: TabViewRightIcon };
  return [
    ...sides.flatMap((side): PlacementAction[] => {
      const beside = views[at + (side === 'left' ? -1 : 1)];
      return beside
        ? [{ label: `Move to the tab view on the ${side}`, Icon: icon[side], run: () => void store().moveTabToView(tab.id, beside.id) }]
        : [];
    }),
    ...sides.map((side): PlacementAction => ({
      label: `Move to a new tab view on the ${side}`,
      Icon: icon[side],
      disabled: !canMoveToNewView(state, tab.id, { side }),
      run: () => void store().moveTabToNewView(tab.id, { side }),
    })),
  ];
}

export function tabPlacementItems(tab: TerminalTab, onClose?: () => void, chords: SplitChords = {}) {
  const store = useTabsStore.getState;
  const save = tabLayout(store(), tab.id) ? [saveSplitAction(tab.id)] : [];
  const views = [<Divider key="tab-views" />, ...placementItems(tabViewActions(tab), onClose)];
  if (!isOnScreen(store(), tab.id)) return [...placementItems([...showActions(tab.id), ...save], onClose), ...views];
  const alone = !canHidePane(store(), tab.id);
  // A pane that is still asking is the one to answer first.
  const addable = !!tab.profile && tab.tool !== 'new';
  const copies = splitCopiesSession(tab, usePrefsStore.getState().splitInheritsSession);
  // The keys split the pane in focus, so they are named on its tab only.
  const keys = store().activeId === tab.id ? chords : {};
  return placementItems(
    [
      // Its session again, at once. Where a split would only ask, "Add pane" below is that split.
      ...(copies
        ? [
            {
              label: splitLabel(true, 'right'),
              Icon: VerticalSplitOutlinedIcon,
              chord: keys.right,
              run: () => splitBeside(tab, 'right'),
            },
            {
              label: splitLabel(true, 'down'),
              Icon: HorizontalSplitOutlinedIcon,
              chord: keys.down,
              run: () => splitBeside(tab, 'down'),
            },
          ]
        : []),
      ...(addable
        ? [
            {
              label: splitLabel(false, 'right'),
              Icon: AddIcon,
              chord: copies ? undefined : keys.right,
              run: () => choosePane({ source: tab.id, direction: 'right' }),
            },
            {
              label: splitLabel(false, 'down'),
              Icon: AddIcon,
              chord: copies ? undefined : keys.down,
              run: () => choosePane({ source: tab.id, direction: 'down' }),
            },
          ]
        : []),
      { label: 'Show alone', Icon: CropSquareOutlinedIcon, disabled: alone, run: () => store().showAlone([tab.id]) },
      { label: 'Hide pane', Icon: VisibilityOffOutlinedIcon, disabled: alone, run: () => void store().hidePanes([tab.id]) },
      ...save,
    ],
    onClose,
  ).concat(views);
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
  const action = groupActions(entry)[0];
  const kept = keptSession(tab.profile);
  const sessionTab = kept && (canEndTabSession(tab) ? tab : members.find(canEndTabSession));
  const label = groupName(tab);
  const kind = kept
    ? serverName(kept.kind) + ' session'
    : (connectionProtocol(tab.profile) ?? (tab.profile.kind === 'local' ? 'Local terminals' : 'SSH'));
  const hint = `${label} · ${kind}`;
  const actionHint = visible ? `Hide ${label}` : `Show ${label} to the right`;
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
              // A terminal that is already active gets no new activation event.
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
                {label}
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
        {placementItems(groupActions(entry))}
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
/** The buttons at the end of a row of tabs. */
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
      {session && (
        <>
          <Divider orientation="vertical" flexItem sx={{ my: 0.75, mx: 0.25 }} />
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
      {tab && groups && stage && stagePanes > 1 && (
        <>
          <Tooltip title="Layout">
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
          </Tooltip>
          {zoomedPaneId && (
            <Tooltip title={withChord('Restore layout', zoomChord)}>
              <IconButton
                size="small"
                aria-label="Restore layout"
                onClick={() => store().toggleZoom(zoomedPaneId)}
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
                  store().arrangeTabs('tabs');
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
