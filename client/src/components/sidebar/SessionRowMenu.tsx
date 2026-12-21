import type { ReactNode } from 'react';
import Divider from '@mui/material/Divider';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import CheckBoxOutlinedIcon from '@mui/icons-material/CheckBoxOutlined';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import AddIcon from '@mui/icons-material/Add';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import LinkOffOutlinedIcon from '@mui/icons-material/LinkOffOutlined';
import PlayCircleOutlinedIcon from '@mui/icons-material/PlayCircleOutlined';
import RefreshOutlinedIcon from '@mui/icons-material/RefreshOutlined';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { showHostEnvironments } from '../../environments.js';
import { loadEnvironmentsPanel } from '../../lazy-features.js';
import { ENVIRONMENTS_PANEL_LABEL } from '../../panel-names.js';
import {
  askCloseRexTerminal,
  askEndRexSession,
  askNewRexSession,
  askRenameRexSession,
  askRenameRexTerminal,
  canRenameRexTerminal,
} from '../../rex-actions.js';
import {
  cancelRexConnect,
  connectRexHost,
  disconnectRexHost,
  keptServersLabel,
  newRexTerminal,
  refreshRex,
  rexAct,
  rexConnectionKept,
  serverName,
  setRexMonitoring,
  sessionServersOf,
  startableServersOf,
  stopKeepingRex,
} from '../../rex-sessions.js';
import { connectTarget } from '../../session-actions.js';
import type { HostSessions, RexListing, SessionNode } from '../../sidebar-sessions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import { usePrefsStore } from '../../state/prefs.js';
import { recordHasServer, useRexHostsStore } from '../../state/rex-hosts.js';
import { statusTextColor } from '../../theme.js';

/**
 * What a host's menu offers for what keeps sessions on it, Rex or tmux:
 * start a session, bring the list up to date in whatever way its state calls
 * for, let go of the connection kept for it, and take its sessions out of
 * the sidebar.
 *
 * Returned as items, not as a menu: a sidebar host shows them among its own,
 * and so does this computer's row.
 */
export function rexHostMenuItems({
  rex,
  run,
  icons = false,
  compact = false,
  hideLabel,
}: {
  rex: RexListing;
  /** Wraps a handler so that the menu closes with it. */
  run: (action: () => unknown) => () => void;
  /** The menu the items join gives every item an icon. */
  icons?: boolean;
  /**
   * The menu is a long one already: leave out reading the sessions again
   * while they are read every few seconds anyway.
   */
  compact?: boolean;
  hideLabel?: string;
}): ReactNode[] {
  const { host, record, link } = rex;
  const icon = (node: ReactNode) => (icons ? <ListItemIcon>{node}</ListItemIcon> : null);
  const items: ReactNode[] = [];
  /** `Rex`, `tmux`, or both: what the host's sessions are. */
  const kept = keptServersLabel(record);
  const stopped = recordHasServer(record, 'rex') && link.state === 'live' && !record.running;

  if (stopped) {
    items.push(
      <MenuItem key="rex-start" onClick={run(() => rexAct(host, { kind: 'rex', action: 'start-server' }))}>
        {icon(<PlayCircleOutlinedIcon fontSize="small" />)}
        Start the Rex server
      </MenuItem>,
    );
  }
  for (const server of startableServersOf(record, link)) {
    items.push(
      <MenuItem key={`${server}-new`} onClick={run(() => askNewRexSession(host, server))}>
        {icon(<AddIcon fontSize="small" />)}
        New {serverName(server)} session…
      </MenuItem>,
    );
  }
  if (host.profile && link.state === 'connecting') {
    items.push(
      <MenuItem key="rex-stop" onClick={run(() => cancelRexConnect(host.key))}>
        {icon(<StopCircleOutlinedIcon fontSize="small" />)}
        Stop connecting
      </MenuItem>,
    );
  } else if (host.profile && link.state !== 'live') {
    items.push(
      <MenuItem key="rex-connect" onClick={run(() => connectRexHost(host))}>
        {icon(link.reason === 'login' ? <KeyOutlinedIcon fontSize="small" /> : <RefreshOutlinedIcon fontSize="small" />)}
        {link.reason === 'login'
          ? `Sign in for its ${kept} sessions…`
          : link.reason === 'unreachable'
            ? `Try its ${kept} sessions again`
            : `Read its ${kept} sessions`}
      </MenuItem>,
    );
  } else if (!compact) {
    items.push(
      <MenuItem key="rex-refresh" onClick={run(() => refreshRex(host, { fresh: true }))}>
        {icon(<RefreshOutlinedIcon fontSize="small" />)}
        Refresh its {kept} sessions
      </MenuItem>,
    );
  }
  if (host.profile && !host.systemOpenSsh && !usePrefsStore.getState().rexStayConnected) {
    const enabled = record.monitorSessions === true;
    const Check = enabled ? CheckBoxOutlinedIcon : CheckBoxOutlineBlankIcon;
    items.push(
      <MenuItem
        key="rex-monitor"
        role="menuitemcheckbox"
        aria-checked={enabled}
        onClick={run(() => setRexMonitoring(host, !enabled))}
      >
        <ListItemIcon><Check fontSize="small" /></ListItemIcon>
        Monitor {kept} in the background
      </MenuItem>,
    );
  }
  if (host.profile && rexConnectionKept(host.key)) {
    items.push(
      <MenuItem key="rex-disconnect" onClick={run(() => disconnectRexHost(host))}>
        {icon(<LinkOffOutlinedIcon fontSize="small" />)}
        Disconnect from {kept}
      </MenuItem>,
    );
  }
  items.push(
    <MenuItem
      key="rex-hide"
      onClick={run(() => {
        useRexHostsStore.getState().setHidden(host.key, true);
        stopKeepingRex(host.key);
      })}
    >
      {icon(<VisibilityOffOutlinedIcon fontSize="small" />)}
      {hideLabel ?? `Hide its ${kept} sessions`}
    </MenuItem>,
  );
  return items;
}

export interface SessionRowMenuState {
  position: { top: number; left: number };
  node: SessionNode;
}

/** Right-click on a row beneath a host: a session Rex or tmux keeps, one of its terminals, or a tab. */
export function SessionRowMenu({
  menu,
  onClose,
  onOpen,
  onCloseTabs,
  canMove,
  onMove,
}: {
  menu: SessionRowMenuState | null;
  onClose: () => void;
  /** What a click on the row does. */
  onOpen: (node: SessionNode) => void;
  /** Close the tabs that show the row. */
  onCloseTabs: (node: SessionNode) => void;
  /** Whether a session has another one to trade places with on that side. */
  canMove?: (node: SessionNode, delta: -1 | 1) => boolean;
  /** Move a session among the sessions of its host; the row is dragged to the same end. */
  onMove?: (node: SessionNode, delta: -1 | 1) => void;
}) {
  const node = menu?.node;
  const row = node?.row;
  const run = (action: () => unknown) => () => {
    onClose();
    void action();
  };

  let items: ReactNode[] = [];
  if (node && row?.kind === 'rex-terminal') {
    items = [
      <MenuItem key="attach" onClick={run(() => onOpen(node))}>
        {row.tabId ? 'Show its tab' : 'Attach in a tab'}
      </MenuItem>,
      // tmux names windows, not the panes that share one.
      ...(canRenameRexTerminal(row.session, row.terminal)
        ? [
            <MenuItem key="rename" onClick={run(() => askRenameRexTerminal(row.host, row.session, row.terminal))}>
              Rename…
            </MenuItem>,
          ]
        : []),
      <MenuItem key="close-tab" disabled={!row.tabId} onClick={run(() => onCloseTabs(node))}>
        Close its tab
      </MenuItem>,
      <Divider key="divider" />,
      <MenuItem
        key="close"
        sx={{ color: statusTextColor('error') }}
        onClick={run(() => askCloseRexTerminal(row.host, row.session, row.terminal))}
      >
        Close terminal…
      </MenuItem>,
    ];
  } else if (node && row?.kind === 'rex-session') {
    const open = row.tabIds.length;
    items = [
      <MenuItem key="open" onClick={run(() => onOpen(node))}>
        {open > 0 ? 'Show its tabs' : 'Open'}
      </MenuItem>,
      <MenuItem key="terminal" onClick={run(() => newRexTerminal(row.host, row.session))}>
        New terminal
      </MenuItem>,
      <MenuItem key="rename" onClick={run(() => askRenameRexSession(row.host, row.session))}>
        Rename…
      </MenuItem>,
      ...(onMove && (canMove?.(node, -1) || canMove?.(node, 1))
        ? [
            <Divider key="divider-move" />,
            <MenuItem key="up" disabled={!canMove?.(node, -1)} onClick={run(() => onMove(node, -1))}>
              Move up
            </MenuItem>,
            <MenuItem key="down" disabled={!canMove?.(node, 1)} onClick={run(() => onMove(node, 1))}>
              Move down
            </MenuItem>,
          ]
        : []),
      <Divider key="divider-tabs" />,
      <MenuItem key="close-tabs" disabled={open === 0} onClick={run(() => onCloseTabs(node))}>
        {open > 1 ? `Close its ${open} tabs` : 'Close its tab'}
      </MenuItem>,
      <MenuItem
        key="end"
        sx={{ color: statusTextColor('error') }}
        onClick={run(() => askEndRexSession(row.host, row.session))}
      >
        End session…
      </MenuItem>,
    ];
  } else if (node && row?.kind === 'tab') {
    items = [
      <MenuItem key="show" onClick={run(() => onOpen(node))}>
        {row.status === 'closed' ? 'Show and reconnect' : 'Show its tab'}
      </MenuItem>,
      <MenuItem key="close" onClick={run(() => onCloseTabs(node))}>
        Close tab
      </MenuItem>,
    ];
  }

  return (
    <Menu
      open={!!menu}
      onClose={onClose}
      anchorReference="anchorPosition"
      anchorPosition={menu?.position}
      slotProps={{ list: { dense: true } }}
    >
      {items}
    </Menu>
  );
}

export interface RexHostMenuState {
  position: { top: number; left: number };
  host: EnvironmentHost;
}

/**
 * The menu of a host with kept sessions that is no sidebar host: a
 * destination that was only typed. It has no row in the tree to carry these,
 * so it gets a menu of its own.
 */
export function RexHostMenu({
  menu,
  sessions,
  onClose,
  onSave,
  onCloseTabs,
}: {
  menu: RexHostMenuState | null;
  /** What is listed for the menu's host. */
  sessions?: HostSessions;
  onClose: () => void;
  /** Save the destination as a host of the sidebar. */
  onSave: (host: EnvironmentHost) => void;
  onCloseTabs: (tabIds: string[]) => void;
}) {
  const rex = sessions?.rex;
  const tabs = sessions?.tabIds ?? [];
  // Where a click on the host starts a session Rex or tmux keeps, the menu names the way to an ordinary one.
  const kind = usePrefsStore((state) => state.newTerminals);
  const server = (kind === 'rex' || kind === 'tmux') && sessionServersOf(rex?.record).includes(kind) ? kind : undefined;
  const target = server ? rex?.host.profile?.target : undefined;
  const run = (action: () => unknown) => () => {
    onClose();
    void action();
  };
  return (
    <Menu
      open={!!menu && !!rex}
      onClose={onClose}
      anchorReference="anchorPosition"
      anchorPosition={menu?.position}
      slotProps={{ list: { dense: true } }}
    >
      {rex
        ? [
            ...rexHostMenuItems({ rex, run, hideLabel: 'Remove from the sidebar' }).slice(0, -1),
            ...(target
              ? [
                  <MenuItem
                    key="plain"
                    onClick={run(() => connectTarget(target, undefined, undefined, { plain: true }))}
                  >
                    Connect without {server ? serverName(server) : 'Rex'}
                  </MenuItem>,
                ]
              : []),
            <MenuItem key="close-tabs" disabled={tabs.length === 0} onClick={run(() => onCloseTabs(tabs))}>
              {tabs.length > 1 ? `Close its ${tabs.length} tabs` : 'Close its tab'}
            </MenuItem>,
            <Divider key="divider" />,
            <MenuItem key="save" onClick={run(() => onSave(rex.host))}>
              Save as host…
            </MenuItem>,
            <MenuItem
              key="panel"
              onMouseEnter={() => void loadEnvironmentsPanel()}
              onClick={run(() => showHostEnvironments(rex.host))}
            >
              Show in {ENVIRONMENTS_PANEL_LABEL}
            </MenuItem>,
            ...rexHostMenuItems({ rex, run, hideLabel: 'Remove from the sidebar' }).slice(-1),
          ]
        : null}
    </Menu>
  );
}
