import { memo } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import TerminalIcon from '@mui/icons-material/Terminal';
import type { VisibleNode } from '../../host-tree.js';
import { loadHostEditorDialog, loadTerminalViewImpl } from '../../lazy-features.js';
import { useWslDistribution, wslStateLabel } from '../../local-shell-launchers.js';
import { keptServersLabel } from '../../rex-sessions.js';
import { openLocalShellProfile, openLocalTerminal, requestCloseTabs } from '../../session-actions.js';
import type { HostSessions, SessionNode } from '../../sidebar-sessions.js';
import { LOCAL_ENVIRONMENT_KEY, type EnvironmentHost } from '../../state/environments.js';
import type { LocalShellProfileConfig, SidebarOpenGesture } from '../../state/prefs.js';
import { EnvironmentBadges } from '../environments/EnvironmentBadges.js';
import { HostName } from '../HostName.js';
import { claimMiddleClick } from '../keep-focus.js';
import { LocalShellIcon } from '../LocalShellIcon.js';
import type { LocalShellMenuState } from './LocalShellContextMenu.js';
import { NewOnHost } from './NewOnHost.js';
import { NEW_PLAIN_SESSION, NEW_SESSION, onShiftEnter, type OpenGesture } from './open-host.js';
import { MarkLink, RexHostMark, RexHostNotes, rexHostMarkSpeaks, rexListingStale } from './RexHostMark.js';
import { clickOpensRow } from './row-clicks.js';
import { SessionRow } from './SessionRow.js';
import {
  RowAction,
  RowChevron,
  revealRowActionsSx,
  rowNameSx,
  rowNoteTextSx,
} from './session-row-parts.js';
import { TREE_CHEVRON_SLOT, treeLabelSx, treeRowSx } from './tree-row-style.js';
import { WslRunAction } from './WslRunAction.js';

/** What the rows beneath a host do, the same wherever the host is listed. */
export interface SessionRowHandlers {
  /** Click or Enter: show what the row stands for, attaching or reconnecting where it takes that. */
  onOpen: (node: SessionNode) => void;
  onToggle: (row: VisibleNode) => void;
  /** Close the tabs that show it. */
  onClose: (node: SessionNode) => void;
  onMenu: (node: SessionNode, position: { top: number; left: number }) => void;
  /** Move a kept session among the sessions of its host. */
  onMove?: (node: SessionNode, delta: -1 | 1) => void;
}

/** `kept` names what keeps the host's sessions, where something does. */
function closeTabsLabel(count: number, kept?: string): string {
  const tabs = count === 1 ? 'its tab' : `its ${count} tabs`;
  return kept ? `Close ${tabs}. ${kept} sessions keep running.` : `Close ${tabs}`;
}

/** The dot on a WSL launcher's icon while its distribution runs. */
function LiveDot() {
  return (
    <Box
      aria-hidden
      sx={{
        position: 'absolute',
        right: -3,
        bottom: -2,
        width: 7,
        height: 7,
        borderRadius: '50%',
        bgcolor: 'success.main',
        boxShadow: (theme) => `0 0 0 2px ${theme.palette.sidebar}`,
      }}
    />
  );
}

/** The rows beneath a host that is listed outside the tree, each a tab stop of its own. */
export function SessionRows({
  rows,
  openGesture,
  handlers,
}: {
  rows: readonly VisibleNode[];
  openGesture: SidebarOpenGesture;
  handlers: SessionRowHandlers;
}) {
  return rows.map((row) =>
    row.node.kind === 'session' ? (
      <SessionRow
        key={row.key}
        row={row}
        node={row.node}
        depth={row.depth}
        inTree={false}
        openGesture={openGesture}
        onOpen={handlers.onOpen}
        onToggle={handlers.onToggle}
        onClose={handlers.onClose}
        onMenu={handlers.onMenu}
        onMove={handlers.onMove}
      />
    ) : null,
  );
}

/**
 * A shell this computer can start. One that opens a WSL distribution another
 * way than the distribution's own row does, as another user or with a command,
 * shows whether that distribution runs.
 */
function LauncherRow({
  profile,
  hoverPlacement,
  openGesture,
  onMenu,
}: {
  profile: LocalShellProfileConfig;
  hoverPlacement: 'left' | 'right';
  openGesture: SidebarOpenGesture;
  onMenu: (position: { top: number; left: number }) => void;
}) {
  const distribution = useWslDistribution(profile);
  const state = distribution && wslStateLabel(distribution);
  const commandLine = [profile.shell || 'Automatic shell', ...profile.args].join(' ');
  const name = profile.name.trim() || 'Unnamed shell';
  return (
    <Tooltip
      // The row keeps its name for assistive technology.
      describeChild
      title={state ? `${state} · ${commandLine}` : commandLine}
      placement={hoverPlacement}
    >
      <ListItemButton
        component="li"
        sx={[treeRowSx(1, undefined), { gap: 0.75 }, revealRowActionsSx]}
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={(event) => {
          if (clickOpensRow(event.detail, openGesture)) openLocalShellProfile(profile);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu({ top: event.clientY, left: event.clientX });
        }}
      >
        <Box
          sx={{
            position: 'relative',
            display: 'flex',
            flexShrink: 0,
            ml: `${TREE_CHEVRON_SLOT}px`,
          }}
        >
          <LocalShellIcon
            launch={profile}
            size={15}
            fallback={<TerminalIcon sx={{ fontSize: 15, flexShrink: 0, color: 'text.secondary' }} />}
          />
          {distribution?.running ? <LiveDot /> : null}
        </Box>
        <Box component="span" sx={{ ...treeLabelSx, minWidth: 0, flex: 1 }}>
          {name}
        </Box>
        {distribution ? <WslRunAction distribution={distribution} /> : null}
      </ListItemButton>
    </Tooltip>
  );
}

/**
 * This computer, above the hosts and laid out like one of them: the row opens
 * a terminal, and beneath it are the shells it can start and what runs here,
 * its Rex and tmux sessions and the local tabs of this window.
 */
export const LocalTerminalRows = memo(function LocalTerminalRows({
  openGesture,
  hoverPlacement,
  launchers,
  wslLaunchers,
  sessions,
  expanded,
  onToggle,
  rows,
  handlers,
  onShellMenu,
}: {
  openGesture: SidebarOpenGesture;
  /** Side hover cards open on, toward the panes. */
  hoverPlacement: 'left' | 'right';
  /** The shells to list beneath the row. */
  launchers: readonly LocalShellProfileConfig[];
  /** Those of them that are installed WSL distributions, not saved profiles. */
  wslLaunchers: readonly LocalShellProfileConfig[];
  sessions?: HostSessions;
  expanded: boolean;
  onToggle: () => void;
  /** What runs here, as it shows while the row is unfolded. */
  rows: readonly VisibleNode[];
  handlers: SessionRowHandlers;
  onShellMenu: (menu: LocalShellMenuState) => void;
}) {
  const rex = sessions?.rex;
  const openTabs = sessions?.tabIds.length ?? 0;
  const foldable = launchers.length > 0 || (sessions?.rows.length ?? 0) > 0;
  const notedRex = rexListingStale(rex) ? rex : undefined;

  return (
    <>
      <ListItemButton
        component="li"
        aria-label="Local terminal"
        aria-expanded={foldable ? expanded : undefined}
        sx={[treeRowSx(0, undefined), { gap: 0.75 }, revealRowActionsSx]}
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={(event) => {
          if (clickOpensRow(event.detail, openGesture)) openLocalTerminal();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onShellMenu({
            position: { top: event.clientY, left: event.clientX },
            profile: null,
            wsl: false,
          });
        }}
      >
        {foldable ? (
          <RowChevron
            open={expanded}
            label={expanded ? 'Hide what runs on this computer' : 'Show what runs on this computer'}
            onToggle={onToggle}
          />
        ) : null}
        <Box
          sx={{
            position: 'relative',
            display: 'flex',
            flexShrink: 0,
            ml: foldable ? 0 : `${TREE_CHEVRON_SLOT}px`,
          }}
        >
          <TerminalIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
        </Box>
        <Box component="span" sx={{ ...treeLabelSx, minWidth: 0, flex: notedRex ? '0 1 auto' : 1 }}>
          Local terminal
        </Box>
        {!expanded && sessions?.liveTabs ? (
          <Box component="span" sx={rowNoteTextSx}>{sessions.liveTabs} open</Box>
        ) : null}
        {notedRex ? <RexHostNotes rex={notedRex} /> : null}
        {rex || openTabs > 0 ? (
          <NewOnHost
            plainLabel="New terminal"
            onNew={() => openLocalTerminal()}
            onPlain={() => openLocalTerminal(undefined, { plain: true })}
            hostKey={LOCAL_ENVIRONMENT_KEY}
          />
        ) : null}
        {openTabs > 0 ? (
          <RowAction
            label={closeTabsLabel(openTabs, rex ? keptServersLabel(rex.record) : undefined)}
            onClick={() => void requestCloseTabs(sessions!.tabIds)}
          >
            <CloseIcon sx={{ fontSize: 15 }} />
          </RowAction>
        ) : null}
        <EnvironmentBadges hostKey={LOCAL_ENVIRONMENT_KEY} />
        {rex ? <RexHostMark rex={rex} terse={!!notedRex} /> : null}
      </ListItemButton>
      {expanded
        ? launchers.map((profile) => (
            <LauncherRow
              key={profile.id}
              profile={profile}
              hoverPlacement={hoverPlacement}
              openGesture={openGesture}
              onMenu={(position) =>
                onShellMenu({ position, profile, wsl: wslLaunchers.includes(profile) })
              }
            />
          ))
        : null}
      {expanded ? <SessionRows rows={rows} openGesture={openGesture} handlers={handlers} /> : null}
    </>
  );
});

/** A host with kept sessions that is no sidebar host, with what is listed beneath it. */
export interface UnsavedRexHost {
  key: string;
  sessions: HostSessions;
  /** Undefined while nothing is listed beneath it. */
  expanded?: boolean;
  rows: readonly VisibleNode[];
}

/**
 * The hosts kept sessions are listed for that are no hosts of the sidebar: a
 * destination that was only typed. They have no folder to be listed in, so
 * they get a group of their own above the tree, where each can be saved as
 * a host and filed like any other.
 */
export const UnsavedRexHosts = memo(function UnsavedRexHosts({
  hosts,
  open,
  onToggleOpen,
  onToggleHost,
  openGesture,
  handlers,
  onActivate,
  onSave,
  onMenu,
}: {
  hosts: readonly UnsavedRexHost[];
  /** The group is unfolded. */
  open: boolean;
  onToggleOpen: () => void;
  onToggleHost: (key: string, expanded: boolean) => void;
  openGesture: SidebarOpenGesture;
  handlers: SessionRowHandlers;
  /** The clicks of a saved host's row, but for those that select. */
  onActivate: (host: EnvironmentHost, anchor: HTMLElement | undefined, gesture: OpenGesture) => void;
  /** Save the destination as a host of the sidebar. */
  onSave: (host: EnvironmentHost) => void;
  onMenu: (host: EnvironmentHost, position: { top: number; left: number }) => void;
}) {
  if (hosts.length === 0) return null;
  return (
    <>
      <List dense disablePadding aria-label="Session hosts not saved">
        <ListItemButton
          component="li"
          aria-expanded={open}
          sx={[treeRowSx(0, undefined), { gap: 0.5 }]}
          onClick={onToggleOpen}
        >
          <ChevronRightIcon
            sx={{
              fontSize: 16,
              flexShrink: 0,
              color: 'text.disabled',
              transition: 'transform 150ms ease',
              transform: open ? 'rotate(90deg)' : 'none',
            }}
          />
          <Box
            component="span"
            sx={{ ...treeLabelSx, flex: 1, minWidth: 0, fontWeight: 550, fontSize: 12, color: 'text.secondary' }}
          >
            Session hosts not saved
          </Box>
          <Typography
            component="span"
            sx={{ fontSize: 11, color: 'text.disabled', minWidth: 14, textAlign: 'right' }}
          >
            {hosts.length}
          </Typography>
        </ListItemButton>
        {open
          ? hosts.map(({ key, sessions, expanded, rows }) => {
              const rex = sessions.rex;
              if (!rex) return null;
              const host = rex.host;
              const foldable = expanded !== undefined;
              const openTabs = sessions.tabIds.length;
              const menuAt = (position: { top: number; left: number }) => onMenu(host, position);
              return (
                <Box component="li" key={key} sx={{ listStyle: 'none' }}>
                  <List dense disablePadding>
                    <ListItemButton
                      component="li"
                      aria-label={host.label}
                      aria-expanded={foldable ? expanded : undefined}
                      sx={[treeRowSx(0, undefined), { gap: 0.75 }, revealRowActionsSx]}
                      onMouseEnter={() => void loadTerminalViewImpl()}
                      onFocus={() => void loadTerminalViewImpl()}
                      onClick={(event) => {
                        if (!clickOpensRow(event.detail, openGesture)) return;
                        const repeat = openGesture === 'click' && event.detail > 1;
                        onActivate(host, event.currentTarget, { newSession: false, repeat });
                      }}
                      onMouseDown={claimMiddleClick}
                      onMouseUp={claimMiddleClick}
                      onAuxClick={(event) => {
                        if (event.button === 1) onActivate(host, event.currentTarget, NEW_SESSION);
                      }}
                      onKeyDown={(event) =>
                        onShiftEnter(event, (gesture) => onActivate(host, event.currentTarget, gesture))
                      }
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        menuAt({ top: event.clientY, left: event.clientX });
                      }}
                    >
                      {foldable ? (
                        <RowChevron
                          open={expanded}
                          label={expanded ? `Hide what runs on ${host.label}` : `Show what runs on ${host.label}`}
                          onToggle={() => onToggleHost(key, !expanded)}
                        />
                      ) : null}
                      <Box
                        sx={{
                          position: 'relative',
                          display: 'flex',
                          flexShrink: 0,
                          ml: foldable ? 0 : `${TREE_CHEVRON_SLOT}px`,
                        }}
                      >
                        <DnsOutlinedIcon sx={{ fontSize: 16, color: host.color ?? 'text.secondary' }} />
                      </Box>
                      {/* Gives way before "Save as host" does, which would show dots for a hair's breadth. */}
                      <HostName name={host.label} sx={{ ...rowNameSx, flexShrink: 1e6 }} />
                      {!expanded && sessions.liveTabs ? (
                        <Box component="span" sx={rowNoteTextSx}>{sessions.liveTabs} open</Box>
                      ) : null}
                      <RexHostNotes rex={rex} />
                      <NewOnHost
                        plainLabel="New session"
                        onNew={() => onActivate(host, undefined, NEW_SESSION)}
                        onPlain={() => onActivate(host, undefined, NEW_PLAIN_SESSION)}
                        hostKey={host.key}
                      />
                      {openTabs > 0 ? (
                        <RowAction
                          label={closeTabsLabel(openTabs, keptServersLabel(rex.record))}
                          onClick={() => void requestCloseTabs(sessions.tabIds)}
                        >
                          <CloseIcon sx={{ fontSize: 15 }} />
                        </RowAction>
                      ) : null}
                      <RowAction
                        label={`Options for ${host.label}`}
                        onClick={(event) => {
                          const box = event.currentTarget.getBoundingClientRect();
                          menuAt({ top: box.bottom, left: box.left });
                        }}
                      >
                        <MoreVertIcon sx={{ fontSize: 15 }} />
                      </RowAction>
                      {/* Beside a mark that is spelled out there is no room for a second one: the menu saves too. */}
                      {rexHostMarkSpeaks(rex) ? null : (
                        <Box
                          component="span"
                          sx={{
                            display: 'flex',
                            minWidth: 0,
                            '& > button': { flexShrink: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
                          }}
                          onMouseEnter={() => void loadHostEditorDialog()}
                        >
                          <MarkLink
                            label={`Save ${host.label} as a host`}
                            tooltip="Save it as a host of the sidebar, so it can go in a folder"
                            onClick={() => onSave(host)}
                          >
                            Save as host
                          </MarkLink>
                        </Box>
                      )}
                      <RexHostMark rex={rex} terse />
                    </ListItemButton>
                    {expanded ? <SessionRows rows={rows} openGesture={openGesture} handlers={handlers} /> : null}
                  </List>
                </Box>
              );
            })
          : null}
      </List>
      <Divider sx={{ mx: 1, my: 0.5 }} />
    </>
  );
});
