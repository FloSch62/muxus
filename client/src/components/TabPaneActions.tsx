import { memo, useState } from 'react';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu, { type MenuProps } from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import SvgIcon, { type SvgIconProps } from '@mui/material/SvgIcon';
import Tooltip from '@mui/material/Tooltip';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import CloseFullscreenOutlinedIcon from '@mui/icons-material/CloseFullscreenOutlined';
import CloseIcon from '@mui/icons-material/Close';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import HorizontalSplitOutlinedIcon from '@mui/icons-material/HorizontalSplitOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInFullOutlinedIcon from '@mui/icons-material/OpenInFullOutlined';
import TabOutlinedIcon from '@mui/icons-material/TabOutlined';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import { useChordLabel } from '../keymap/hints.js';
import { ChordHint, withChord } from './ChordHint.js';
import { arrangeOpenTabs, openEmptyTab, requestClosePane, splitActivePane } from '../session-actions.js';
import { VIEW_TAB_DETAILS, useTabsStore, type PaneDirection, type TabArrangement, type TerminalTab } from '../state/tabs.js';
import { focusActiveTab } from '../tab-focus.js';
import { runningTabFolder, tabTitle } from '../tab-titles.js';
import { useSessionHostIcon } from './host-icon.js';
import { viewTabIcon } from './pane-icons.js';
import { environmentTabIcon } from './host-kind-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { ProgramStatusBadge } from './ProgramStatusBadge.js';

export function PinIcon(props: SvgIconProps) {
  return (
    <SvgIcon {...props}>
      <path d="M9 2h6v8l4 3v2h-6v7h-2v-7H5v-2l4-3z" />
    </SvgIcon>
  );
}

const LAYOUTS: Array<{ value: TabArrangement; label: string; Icon: typeof TabOutlinedIcon }> = [
  { value: 'tabs', label: 'Tabs', Icon: TabOutlinedIcon },
  { value: 'columns', label: 'Tile tabs vertically', Icon: ViewColumnOutlinedIcon },
  { value: 'rows', label: 'Tile tabs horizontally', Icon: TableRowsOutlinedIcon },
];

export function tabStatusLabel(tab: TerminalTab): string {
  if (tab.view) return VIEW_TAB_DETAILS[tab.view];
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

type MenuPosition = { top: number; left: number } | null;

/** Every tab of a strip, for the ones that do not fit in it. */
export function AllTabsMenu({
  tabs,
  activeId,
  onClose,
  ...menu
}: Pick<MenuProps, 'id' | 'open' | 'anchorEl' | 'anchorReference' | 'anchorPosition'> & {
  tabs: readonly TerminalTab[];
  activeId: string | null;
  onClose: () => void;
}) {
  const sessionHostIcon = useSessionHostIcon();
  const unreadOutputIds = useTabsStore((s) => s.unreadOutputIds);
  const activate = useTabsStore((s) => s.activate);

  return (
    <Menu
      {...menu}
      onClose={onClose}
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
              onClose();
              activate(tab.id);
              focusActiveTab();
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
              // The folder tells the terminals of one host apart.
              secondary={runningTabFolder(tab) ?? tabStatusLabel(tab)}
              slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }}
            />
            <ProgramStatusBadge tabId={tab.id} sx={{ ml: 1 }} />
            {tab.pinned ? <PinIcon aria-label="Pinned" sx={{ ml: 1, fontSize: 14 }} /> : null}
            {active ? <CheckIcon aria-label="Active tab" sx={{ ml: 0.5, fontSize: 18 }} /> : null}
          </MenuItem>
        );
      })}
    </Menu>
  );
}

/** Independent pane controls and the menus anchored to this strip. */
export const TabPaneActions = memo(function TabPaneActions({
  paneId,
  zoomed,
  overflow,
  tabs,
  activeId,
  paneMenu,
  setPaneMenu,
}: {
  paneId: string;
  zoomed: boolean;
  overflow: boolean;
  tabs: readonly TerminalTab[];
  activeId: string | null;
  paneMenu: MenuPosition;
  setPaneMenu: (menu: MenuPosition) => void;
}) {
  const tabCount = useTabsStore((s) => s.tabs.length);
  const canClosePane = useTabsStore((s) => s.root.type === 'split');
  const tiling = useTabsStore((s) => s.tiling);
  const focusPane = useTabsStore((s) => s.focusPane);
  const toggleZoom = useTabsStore((s) => s.toggleZoom);
  const equalizePanes = useTabsStore((s) => s.equalizePanes);
  const [allTabsMenuAnchor, setAllTabsMenuAnchor] = useState<HTMLElement | null>(null);
  const [layoutMenuAnchor, setLayoutMenuAnchor] = useState<HTMLElement | null>(null);
  const newTabChord = useChordLabel('tab.new');
  const splitRightChord = useChordLabel('pane.split.right');
  const splitDownChord = useChordLabel('pane.split.down');
  const splitLeftChord = useChordLabel('pane.split.left');
  const splitUpChord = useChordLabel('pane.split.up');
  const zoomChord = useChordLabel('pane.zoom');
  const closePaneChord = useChordLabel('pane.close');

  const splitPane = (direction: PaneDirection) => {
    focusPane(paneId);
    splitActivePane(direction);
  };

  /** The layouts of the window's tabs, the current one checked; for both menus that offer them. */
  const layoutItems = (closeMenu: () => void) =>
    LAYOUTS.map(({ value, label, Icon }) => (
      <MenuItem
        key={value}
        disabled={value === 'tabs' && !tiling && (!canClosePane || tabCount < 2)}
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

  return (
    <>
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
              color: overflow ? 'text.primary' : 'text.secondary',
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
        <Tooltip title={withChord(zoomed ? 'Restore panes' : 'Maximize pane', zoomChord)}>
          <IconButton
            className="muxus-pane-action-full"
            size="small"
            aria-label={zoomed ? 'Restore panes' : 'Maximize pane'}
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

      <AllTabsMenu
        id={`pane-${paneId}-all-tabs-menu`}
        open={!!allTabsMenuAnchor}
        anchorEl={allTabsMenuAnchor}
        onClose={() => setAllTabsMenuAnchor(null)}
        tabs={tabs}
        activeId={activeId}
      />

      <Menu
        open={!!paneMenu}
        onClose={() => setPaneMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={paneMenu ?? undefined}
      >
        {([
          { direction: 'right', Icon: VerticalSplitOutlinedIcon, chord: splitRightChord, transform: undefined },
          { direction: 'down', Icon: HorizontalSplitOutlinedIcon, chord: splitDownChord, transform: undefined },
          { direction: 'left', Icon: VerticalSplitOutlinedIcon, chord: splitLeftChord, transform: 'scaleX(-1)' },
          { direction: 'up', Icon: HorizontalSplitOutlinedIcon, chord: splitUpChord, transform: 'scaleY(-1)' },
        ] as const).map(({ direction, Icon, chord, transform }) => (
          <MenuItem
            key={direction}
            onClick={() => {
              setPaneMenu(null);
              splitPane(direction);
            }}
          >
            <ListItemIcon>
              <Icon fontSize="small" sx={{ transform }} />
            </ListItemIcon>
            <ListItemText>Split {direction}</ListItemText>
            <ChordHint chord={chord} />
          </MenuItem>
        ))}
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
          <ListItemText>{zoomed ? 'Restore panes' : 'Maximize pane'}</ListItemText>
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
    </>
  );
});
