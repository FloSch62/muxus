import { memo, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';
import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import LinkOffOutlinedIcon from '@mui/icons-material/LinkOffOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import type { RexSession, RexTerminal } from '@muxus/shared';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { environmentHostForManaged, LOCAL_ENVIRONMENT_HOST, showHostEnvironments } from '../../environments.js';
import { loadEnvironmentsPanel, loadTerminalViewImpl } from '../../lazy-features.js';
import {
  askCloseRexTerminal,
  askEndRexSession,
  askNewRexSession,
  askRenameRexSession,
} from '../../rex-actions.js';
import {
  cancelRexConnect,
  closeRexTabs,
  connectRexHost,
  disconnectRexHost,
  isRexTab,
  newRexTerminal,
  openListedRexSession,
  refreshRex,
  releaseRexConnections,
  retryUnreachableRexHosts,
  rexAct,
  rexConnectionKept,
  rexMostUrgent,
  rexStatusLabel,
  rexTabs,
  rexTerminalName,
  rexTerminals,
  stopKeepingRex,
  tendRexHost,
} from '../../rex-sessions.js';
import { LOCAL_ENVIRONMENT_KEY, type EnvironmentHost } from '../../state/environments.js';
import { usePrefsStore, type SidebarOpenGesture } from '../../state/prefs.js';
import { rexRecordHost, useRexHostsStore, type RexHostRecord, type RexLink } from '../../state/rex-hosts.js';
import { useTabsStore } from '../../state/tabs.js';
import { statusTextColor } from '../../theme.js';
import { EnvironmentLogo } from '../environments/environment-icons.js';
import { RexStateIcon } from '../environments/RexStateIcon.js';
import { ENVIRONMENTS_PANEL_LABEL } from '../../panel-names.js';
import { clickOpensRow } from './row-clicks.js';
import { TREE_CHEVRON_SLOT, treeLabelSx, treeRowSx } from './tree-row-style.js';
import { useAllManagedHosts } from './useAllManagedHosts.js';

/** How often the sessions on screen are read again while the window is visible. */
const TEND_MS = 4_000;

interface ShownHost {
  host: EnvironmentHost;
  record: RexHostRecord;
}

interface MenuState {
  position: { top: number; left: number };
  shown: ShownHost;
  session?: RexSession;
  terminal?: RexTerminal;
}

const detailSx = {
  flex: '0 100 auto',
  minWidth: 0,
  fontSize: 11.5,
  letterSpacing: -0.1,
  color: 'text.secondary',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/** What fills the row after its name, and is the first to give way in a narrow sidebar. */
const fillingDetailSx = { ...detailSx, flex: '1 1000 0px' } as const;

/** What a program reports: kept whole while there is room, cut before the name is. */
const statusSx = { ...detailSx, flex: '0 20 auto' } as const;

/** The name of a row: the last thing to be cut short. */
const nameSx = { ...treeLabelSx, flex: '0 1 auto', minWidth: 28 } as const;

/** A row's button that only shows while the row is hovered or the button has focus. */
const hoverActionSx = {
  flexShrink: 0,
  overflow: 'hidden',
  p: { xs: 0.125, md: 0 },
  width: { md: 0 },
  ml: { md: -0.75 },
  opacity: { xs: 1, md: 0 },
  transition: 'opacity 120ms ease',
} as const;

const revealActionsSx = {
  '&:hover .rex-row-action, & .rex-row-action:focus-visible': { opacity: 1, width: 'auto', p: 0.125, ml: 0 },
} as const;

function matches(needle: string, ...values: Array<string | undefined>): boolean {
  return values.some((value) => value?.toLowerCase().includes(needle));
}

function sessionMatches(needle: string, host: EnvironmentHost, session: RexSession): boolean {
  return (
    matches(needle, session.label, host.label, 'rex') ||
    rexTerminals(session).some((terminal) => matches(needle, terminal.title, terminal.process, terminal.cwd, terminal.label))
  );
}

function ago(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The program and where it runs: what tells one shell from another. */
function whereabouts(terminal: RexTerminal): string | undefined {
  const parts = [terminal.process, terminal.cwd].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** Which Rex terminals have a tab in this window, as text: it only changes when one of them does. */
function openTabsSignature(tabs: ReturnType<typeof useTabsStore.getState>['tabs']): string {
  const parts: string[] = [];
  for (const tab of tabs) {
    if (!isRexTab(tab)) continue;
    const profile = tab.profile;
    if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) continue;
    const target = profile.environment;
    if (target?.kind !== 'rex') continue;
    const where = profile.kind === 'ssh' ? (profile.profileId ?? profile.target) : '';
    parts.push(`${tab.id}:${where}:${target.session ?? ''}`);
  }
  return parts.join('|');
}

function Chevron({ open, hidden = false }: { open: boolean; hidden?: boolean }) {
  return (
    <Box sx={{ width: TREE_CHEVRON_SLOT - 6, display: 'flex', flexShrink: 0, visibility: hidden ? 'hidden' : 'visible' }}>
      <ChevronRightIcon
        sx={{
          fontSize: 14,
          color: 'text.secondary',
          transition: 'transform 120ms ease',
          transform: open ? 'rotate(90deg)' : 'none',
        }}
      />
    </Box>
  );
}

function RowAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Tooltip title={label} disableInteractive>
      <IconButton
        className="rex-row-action"
        size="small"
        tabIndex={-1}
        aria-label={label}
        sx={hoverActionSx}
        onMouseDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onClick(event);
        }}
      >
        {children}
      </IconButton>
    </Tooltip>
  );
}

/** What to click a host's mark for, by why its sessions are not shown as they are now. */
function linkAction(host: EnvironmentHost, link: RexLink): string {
  if (link.reason === 'login') return `Sign in to ${host.label}`;
  if (link.reason === 'unreachable') return `Try ${host.label} again`;
  return `Connect to ${host.label}`;
}

/**
 * Beside a host whose sessions are not read now: why, how old what is shown
 * is, and one click to do something about it. Nothing beside a host that is read.
 */
function LinkMark({ host, link, seenAt }: { host: EnvironmentHost; link: RexLink; seenAt: number }) {
  if (link.state === 'live') return null;
  const stop = (event: MouseEvent) => event.stopPropagation();
  if (link.state === 'connecting') {
    return (
      <Tooltip title="Connecting… Click to stop." disableInteractive>
        <IconButton
          size="small"
          aria-label={`Stop connecting to ${host.label}`}
          sx={{ p: 0.25, flexShrink: 0 }}
          onMouseDown={stop}
          onDoubleClick={stop}
          onClick={(event) => {
            event.stopPropagation();
            cancelRexConnect(host.key);
          }}
        >
          <CircularProgress size={11} thickness={5} sx={{ color: 'text.secondary' }} />
        </IconButton>
      </Tooltip>
    );
  }
  const read = `Its sessions are shown as read ${ago(seenAt)}.`;
  const said = link.problem?.replace(/[.\s]+$/, '');
  const [Icon, why] =
    link.reason === 'login'
      ? [KeyOutlinedIcon, `Sign in to see the sessions on ${host.label} as they are now. ${read}`]
      : link.reason === 'unreachable'
        ? [CloudOffOutlinedIcon, `${host.label} cannot be reached${said ? `: ${said}` : ''}. ${read} Click to try again.`]
        : [LinkOffOutlinedIcon, `Not connected. ${read} Click to connect.`];
  return (
    <Tooltip title={why} disableInteractive>
      <IconButton
        size="small"
        aria-label={linkAction(host, link)}
        sx={{ p: 0.125, flexShrink: 0 }}
        onMouseDown={stop}
        onDoubleClick={stop}
        onClick={(event) => {
          event.stopPropagation();
          void connectRexHost(host);
        }}
      >
        <Icon sx={{ fontSize: 14, color: link.reason === 'login' ? 'text.secondary' : 'text.disabled' }} />
      </IconButton>
    </Tooltip>
  );
}

function Note({ depth, children, action }: { depth: number; children: ReactNode; action?: ReactNode }) {
  return (
    <Box
      component="li"
      sx={[treeRowSx(depth, undefined), { display: 'flex', alignItems: 'center', gap: 0.75, pl: undefined }]}
    >
      <Box component="span" sx={{ ...detailSx, flex: 1, ml: `${TREE_CHEVRON_SLOT}px` }}>
        {children}
      </Box>
      {action}
    </Box>
  );
}

/**
 * The Rex sessions of every host Rex was found on, at the top of the sidebar
 * beside the local terminal. A Rex session keeps running whether or not
 * anything is connected to its host, so it is listed whether or not anything
 * is: from what was last read, and from the server itself as soon as the host
 * can be reached, which Muxus sees to in the background where the login asks
 * nothing. Opening a session connects by itself.
 */
export const RexSessionsSection = memo(function RexSessionsSection({
  filter,
  openGesture,
}: {
  /** The sidebar's search text. */
  filter: string;
  openGesture: SidebarOpenGesture;
}) {
  const records = useRexHostsStore((state) => state.hosts);
  const order = useRexHostsStore((state) => state.order);
  const collapsed = useRexHostsStore((state) => state.collapsed);
  const links = useRexHostsStore((state) => state.links);
  const managed = useAllManagedHosts();
  const { isSuccess: configReady } = useSshConfig();
  const { isSuccess: savedReady } = useSavedHostProfiles();
  const openSignature = useTabsStore((state) => openTabsSignature(state.tabs));
  const [expandedSessions, setExpandedSessions] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<MenuState | null>(null);
  const stayConnected = usePrefsStore((state) => state.rexStayConnected);

  const shown = useMemo<ShownHost[]>(() => {
    const current = new Map<string, EnvironmentHost>();
    for (const host of managed) {
      const environmentHost = environmentHostForManaged(host);
      if (environmentHost) current.set(environmentHost.key, environmentHost);
    }
    return order.flatMap((key): ShownHost[] => {
      const record = records[key];
      if (!record || record.hidden) return [];
      if (key === LOCAL_ENVIRONMENT_KEY) return [{ record, host: LOCAL_ENVIRONMENT_HOST }];
      const host = current.get(key);
      if (host) return [{ record, host }];
      // A sidebar host that has been deleted takes its sessions with it; a
      // host that was only ever typed into the search field has no entry to lose.
      const deleted = key.startsWith('ssh:') ? configReady : key.startsWith('profile:') ? savedReady : false;
      return deleted ? [] : [{ record, host: rexRecordHost(record) }];
    });
  }, [configReady, managed, order, records, savedReady]);

  // Keep what is listed current: read hosts that can be reached, and reach
  // for the others quietly when the setting allows it.
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const listed = shown.length > 0;
  useEffect(() => {
    if (!listed) return;
    const tend = () => {
      if (document.visibilityState !== 'visible') return;
      for (const { host } of shownRef.current) void tendRexHost(host);
    };
    // Back online, or back at the window, perhaps on another network or a
    // VPN: hosts that were out of reach are worth another try now.
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      retryUnreachableRexHosts();
      tend();
    };
    tend();
    const timer = setInterval(tend, TEND_MS);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    window.addEventListener('online', again);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
      window.removeEventListener('online', again);
    };
  }, [listed]);

  // "Read 5 min ago" moves on while nothing else does.
  const stale = shown.some(({ host }) => !!host.profile && links[host.key]?.state !== 'live');
  const [, setClock] = useState(0);
  useEffect(() => {
    if (!stale) return;
    const timer = setInterval(() => setClock((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, [stale]);

  // Turning the setting off lets go of the connections it kept.
  const stayedConnected = useRef(stayConnected);
  useEffect(() => {
    if (stayedConnected.current && !stayConnected) releaseRexConnections();
    stayedConnected.current = stayConnected;
  }, [stayConnected]);

  /** Open tabs per host and session. The signature is what says they changed. */
  const openTabs = useMemo(() => {
    const counts = new Map<string, number>();
    // No Rex tab, nothing to count.
    if (!openSignature) return counts;
    const tabs = useTabsStore.getState().tabs;
    for (const { host, record } of shown) {
      counts.set(host.key, rexTabs(tabs, host).length);
      for (const session of record.sessions) {
        const open = rexTabs(tabs, host, session).length;
        if (open > 0) counts.set(`${host.key}\n${session.id}`, open);
      }
    }
    return counts;
  }, [openSignature, shown]);

  const needle = filter.trim().toLowerCase();
  const visible = needle
    ? shown.flatMap((entry) => {
        const sessions = entry.record.sessions.filter((session) => sessionMatches(needle, entry.host, session));
        return sessions.length > 0 ? [{ ...entry, sessions }] : [];
      })
    : shown.map((entry) => ({ ...entry, sessions: entry.record.sessions }));
  if (visible.length === 0) return null;

  const openMenu = (event: MouseEvent, state: Omit<MenuState, 'position'>) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ position: { top: event.clientY, left: event.clientX }, ...state });
  };
  const menuFromButton = (event: MouseEvent<HTMLElement>, state: Omit<MenuState, 'position'>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({ position: { top: box.bottom, left: box.left }, ...state });
  };
  const closeMenu = () => setMenu(null);
  const run = (action: () => unknown) => () => {
    closeMenu();
    void action();
  };

  const menuHost = menu?.shown.host;
  const menuSession = menu?.session;
  const menuTerminal = menu?.terminal;
  const menuLink: RexLink | undefined = menuHost ? links[menuHost.key] : undefined;
  const menuOpenTabs = menuHost
    ? (openTabs.get(menuSession ? `${menuHost.key}\n${menuSession.id}` : menuHost.key) ?? 0)
    : 0;

  return (
    <>
      <List dense disablePadding aria-label="Rex sessions">
        {visible.map(({ host, record, sessions }) => {
          const link: RexLink = links[host.key] ?? { state: host.profile ? 'offline' : 'live' };
          const live = link.state === 'live';
          const folded = !needle && collapsed.includes(host.key);
          const hostTabs = openTabs.get(host.key) ?? 0;
          const state = { shown: { host, record } };
          return (
            <Box component="li" key={host.key} sx={{ listStyle: 'none' }}>
              <List dense disablePadding>
                <ListItemButton
                  component="li"
                  aria-label={`Rex sessions on ${host.label}`}
                  aria-expanded={!folded}
                  sx={[treeRowSx(0, undefined), { gap: 0.75 }, revealActionsSx]}
                  onClick={() => useRexHostsStore.getState().setCollapsed(host.key, !folded)}
                  onContextMenu={(event) => openMenu(event, state)}
                >
                  <Chevron open={!folded} />
                  <EnvironmentLogo kind="rex" size={15} />
                  <Box component="span" sx={nameSx}>
                    {host.label}
                  </Box>
                  <Box component="span" sx={fillingDetailSx}>
                    {folded ? plural(sessions.length, 'session') : live || link.state === 'connecting' ? 'Rex' : `Rex · ${ago(record.seenAt)}`}
                  </Box>
                  <LinkMark host={host} link={link} seenAt={record.seenAt} />
                  {hostTabs > 0 ? (
                    <RowAction
                      label={`Close ${plural(hostTabs, 'tab')}. The sessions keep running.`}
                      onClick={() => void closeRexTabs(host)}
                    >
                      <CloseIcon sx={{ fontSize: 15 }} />
                    </RowAction>
                  ) : null}
                  <RowAction label="New session" onClick={() => void askNewRexSession(host)}>
                    <AddIcon sx={{ fontSize: 15 }} />
                  </RowAction>
                  <RowAction label={`Options for Rex on ${host.label}`} onClick={(event) => menuFromButton(event, state)}>
                    <MoreVertIcon sx={{ fontSize: 15 }} />
                  </RowAction>
                </ListItemButton>

                {folded ? null : (
                  <>
                    {live && link.problem ? (
                      <Note depth={1}>
                        <Box component="span" sx={{ color: statusTextColor('warning') }}>
                          {link.problem}
                        </Box>
                      </Note>
                    ) : null}
                    {!record.running && !needle ? (
                      <Note
                        depth={1}
                        action={
                          <Box
                            component="button"
                            type="button"
                            onClick={() => void rexAct(host, { kind: 'rex', action: 'start-server' })}
                            sx={{
                              all: 'unset',
                              cursor: 'pointer',
                              fontSize: 11.5,
                              color: 'primary.main',
                              pr: 0.5,
                              '&:hover, &:focus-visible': { textDecoration: 'underline' },
                            }}
                          >
                            Start
                          </Box>
                        }
                      >
                        The Rex server is not running.
                      </Note>
                    ) : null}
                    {record.running && sessions.length === 0 && !needle ? <Note depth={1}>No sessions.</Note> : null}
                    {sessions.map((session) => {
                      const terminals = rexTerminals(session);
                      const several = terminals.length > 1;
                      const sessionKey = `${host.key}\n${session.id}`;
                      const expanded = several && (expandedSessions.has(sessionKey) || !!needle);
                      const open = openTabs.get(sessionKey) ?? 0;
                      const status = live ? rexStatusLabel(rexMostUrgent(terminals)) : undefined;
                      const waiting = live && rexMostUrgent(terminals)?.state === 'blocked';
                      const sessionState = { shown: { host, record }, session };
                      return (
                        <Box component="li" key={session.id} sx={{ listStyle: 'none' }}>
                          <List dense disablePadding>
                            <ListItemButton
                              component="li"
                              aria-label={`${session.label} on ${host.label}`}
                              aria-expanded={several ? expanded : undefined}
                              sx={[
                                treeRowSx(1, undefined),
                                { gap: 0.75, opacity: live ? 1 : 0.72 },
                                revealActionsSx,
                              ]}
                              onMouseEnter={() => void loadTerminalViewImpl()}
                              onFocus={() => void loadTerminalViewImpl()}
                              onClick={(event) => {
                                if (clickOpensRow(event.detail, openGesture)) void openListedRexSession(host, session);
                              }}
                              onContextMenu={(event) => openMenu(event, sessionState)}
                            >
                              <Box
                                component="span"
                                role={several ? 'button' : undefined}
                                aria-label={several ? (expanded ? 'Hide its terminals' : 'Show its terminals') : undefined}
                                onClick={(event) => {
                                  if (!several) return;
                                  event.stopPropagation();
                                  setExpandedSessions((current) => {
                                    const next = new Set(current);
                                    if (next.has(sessionKey)) next.delete(sessionKey);
                                    else next.add(sessionKey);
                                    return next;
                                  });
                                }}
                                onDoubleClick={(event) => several && event.stopPropagation()}
                                sx={{ display: 'flex' }}
                              >
                                <Chevron open={expanded} hidden={!several} />
                              </Box>
                              <RexStateIcon terminals={terminals} stale={!live} />
                              <Box component="span" sx={open > 0 ? { ...nameSx, color: 'text.primary' } : nameSx}>
                                {session.label}
                              </Box>
                              {open > 1 ? (
                                <Box
                                  component="span"
                                  aria-label={`${open} tabs open`}
                                  sx={{ fontSize: 10, flexShrink: 0, ml: -0.25, color: 'success.main' }}
                                >
                                  ×{open}
                                </Box>
                              ) : null}
                              <Box component="span" sx={fillingDetailSx}>
                                {several
                                  ? status
                                    ? ''
                                    : plural(terminals.length, 'terminal')
                                  : terminals[0]
                                    ? whereabouts(terminals[0])
                                    : ''}
                              </Box>
                              {status ? (
                                <Box
                                  component="span"
                                  sx={{ ...statusSx, color: waiting ? statusTextColor('warning') : 'text.secondary' }}
                                >
                                  {status}
                                </Box>
                              ) : null}
                              {open > 0 ? (
                                <RowAction
                                  label={`Close ${open === 1 ? 'its tab' : `its ${open} tabs`}. The session keeps running.`}
                                  onClick={() => void closeRexTabs(host, session)}
                                >
                                  <CloseIcon sx={{ fontSize: 15 }} />
                                </RowAction>
                              ) : null}
                              <RowAction
                                label={`Options for ${session.label}`}
                                onClick={(event) => menuFromButton(event, sessionState)}
                              >
                                <MoreVertIcon sx={{ fontSize: 15 }} />
                              </RowAction>
                            </ListItemButton>
                            {expanded
                              ? terminals
                                  .filter(
                                    (terminal) =>
                                      !needle ||
                                      matches(needle, session.label, host.label, terminal.title, terminal.process, terminal.cwd),
                                  )
                                  .map((terminal) => (
                                    <ListItemButton
                                      component="li"
                                      key={terminal.id}
                                      aria-label={`${rexTerminalName(terminal)} in ${session.label}`}
                                      sx={[treeRowSx(2, undefined), { gap: 0.75, opacity: live ? 1 : 0.72 }, revealActionsSx]}
                                      onClick={(event) => {
                                        if (clickOpensRow(event.detail, openGesture)) void openListedRexSession(host, session, terminal);
                                      }}
                                      onContextMenu={(event) => openMenu(event, { ...sessionState, terminal })}
                                    >
                                      <Chevron open={false} hidden />
                                      <RexStateIcon terminals={[terminal]} stale={!live} />
                                      <Box component="span" sx={nameSx}>
                                        {rexTerminalName(terminal)}
                                      </Box>
                                      <Box component="span" sx={fillingDetailSx}>
                                        {terminal.cwd ?? ''}
                                      </Box>
                                      {live && rexStatusLabel(terminal.status) ? (
                                        <Box
                                          component="span"
                                          sx={{
                                            ...statusSx,
                                            color:
                                              terminal.status?.state === 'blocked'
                                                ? statusTextColor('warning')
                                                : 'text.secondary',
                                          }}
                                        >
                                          {rexStatusLabel(terminal.status)}
                                        </Box>
                                      ) : null}
                                    </ListItemButton>
                                  ))
                              : null}
                          </List>
                        </Box>
                      );
                    })}
                  </>
                )}
              </List>
            </Box>
          );
        })}
      </List>

      <Menu
        open={!!menu}
        onClose={closeMenu}
        anchorReference="anchorPosition"
        anchorPosition={menu?.position}
        slotProps={{ list: { dense: true } }}
      >
        {menuHost && menuSession && menuTerminal
          ? [
              <MenuItem key="attach" onClick={run(() => openListedRexSession(menuHost, menuSession, menuTerminal))}>
                Attach in a tab
              </MenuItem>,
              <Divider key="divider" />,
              <MenuItem
                key="close"
                sx={{ color: statusTextColor('error') }}
                onClick={run(() => askCloseRexTerminal(menuHost, menuSession, menuTerminal))}
              >
                Close terminal…
              </MenuItem>,
            ]
          : menuHost && menuSession
            ? [
                <MenuItem key="open" onClick={run(() => openListedRexSession(menuHost, menuSession))}>
                  {menuOpenTabs > 0 ? 'Show its tabs' : 'Open'}
                </MenuItem>,
                <MenuItem key="terminal" onClick={run(() => newRexTerminal(menuHost, menuSession))}>
                  New terminal
                </MenuItem>,
                <MenuItem key="rename" onClick={run(() => askRenameRexSession(menuHost, menuSession))}>
                  Rename…
                </MenuItem>,
                <Divider key="divider-tabs" />,
                <MenuItem
                  key="close-tabs"
                  disabled={menuOpenTabs === 0}
                  onClick={run(() => closeRexTabs(menuHost, menuSession))}
                >
                  {menuOpenTabs > 1 ? `Close its ${menuOpenTabs} tabs` : 'Close its tab'}
                </MenuItem>,
                <MenuItem
                  key="end"
                  sx={{ color: statusTextColor('error') }}
                  onClick={run(() => askEndRexSession(menuHost, menuSession))}
                >
                  End session…
                </MenuItem>,
              ]
            : menuHost
              ? [
                  <MenuItem key="new" onClick={run(() => askNewRexSession(menuHost))}>
                    New session…
                  </MenuItem>,
                  menuHost.profile && menuLink?.state === 'connecting' ? (
                    <MenuItem key="stop" onClick={run(() => cancelRexConnect(menuHost.key))}>
                      Stop connecting
                    </MenuItem>
                  ) : menuHost.profile && menuLink?.state !== 'live' ? (
                    <MenuItem key="connect" onClick={run(() => connectRexHost(menuHost))}>
                      {menuLink?.reason === 'login' ? 'Sign in…' : menuLink?.reason === 'unreachable' ? 'Try again' : 'Connect'}
                    </MenuItem>
                  ) : (
                    <MenuItem key="refresh" onClick={run(() => refreshRex(menuHost))}>
                      Refresh
                    </MenuItem>
                  ),
                  menuHost.profile && rexConnectionKept(menuHost.key) ? (
                    <MenuItem key="disconnect" onClick={run(() => disconnectRexHost(menuHost))}>
                      Disconnect
                    </MenuItem>
                  ) : null,
                  <MenuItem
                    key="close-tabs"
                    disabled={menuOpenTabs === 0}
                    onClick={run(() => closeRexTabs(menuHost))}
                  >
                    {menuOpenTabs > 1 ? `Close all ${menuOpenTabs} tabs` : 'Close its tab'}
                  </MenuItem>,
                  <Divider key="divider" />,
                  <MenuItem
                    key="panel"
                    onMouseEnter={() => void loadEnvironmentsPanel()}
                    onClick={run(() => showHostEnvironments(menuHost))}
                  >
                    Show in {ENVIRONMENTS_PANEL_LABEL}
                  </MenuItem>,
                  <MenuItem
                    key="hide"
                    onClick={run(() => {
                      useRexHostsStore.getState().setHidden(menuHost.key, true);
                      stopKeepingRex(menuHost.key);
                    })}
                  >
                    Remove from the sidebar
                  </MenuItem>,
                ]
              : null}
      </Menu>

    </>
  );
});
