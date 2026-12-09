import { Fragment, useEffect, useRef } from 'react';
import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import PushPinOutlinedIcon from '@mui/icons-material/PushPinOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import ViewQuiltOutlinedIcon from '@mui/icons-material/ViewQuiltOutlined';
import {
  type RexEnvironment,
  type RexSession,
  type RexTerminal,
  type RexWindow,
  type TmuxEnvironment,
} from '@muxus/shared';
import {
  askCloseRexTerminal,
  askCloseRexWindow,
  askEndRexSession,
  askNewRexSession,
  askRenameRexSession,
  askRenameRexTerminal,
  askRenameRexWindow,
  canRenameRexTerminal,
} from '../../rex-actions.js';
import {
  newRexTerminal,
  openRexSession,
  openRexTerminal,
  openRexWindow,
  refreshRex,
  rexAct,
  rexMostUrgent,
  rexStatusLabel,
  rexTerminalName,
  rexWhereabouts,
  rexTerminals,
  rexWaitsFor,
  rexWindowName,
  splitRexTerminal,
} from '../../rex-sessions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { EnvironmentLogo } from './environment-icons.js';
import type { SectionProps } from './EnvironmentSections.js';
import { LineAction, LineMenu, NoteLine, TreeLine } from './EnvironmentTree.js';
import { RexStateIcon } from './RexStateIcon.js';

/** How often the sessions on screen are read again: what their programs report changes by the second. */
const REFRESH_MS = 3_000;

function matches(filter: string, ...values: Array<string | undefined>): boolean {
  return !filter || values.some((value) => value?.toLowerCase().includes(filter));
}

function terminalMatches(filter: string, terminal: RexTerminal, window?: RexWindow): boolean {
  return matches(
    filter,
    terminal.label,
    terminal.title,
    terminal.process,
    terminal.cwd,
    window?.named ? window.label : undefined,
  );
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The program and where it runs, for a terminal's detail. */
function whereabouts(terminal: RexTerminal, named: string): string | undefined {
  const parts = [terminal.process !== named ? terminal.process : undefined, terminal.cwd].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function TerminalLine({
  host,
  session,
  terminal,
  depth,
}: {
  host: EnvironmentHost;
  session: RexSession;
  terminal: RexTerminal;
  depth: number;
}) {
  const name = rexTerminalName(terminal);
  const attach = () => openRexTerminal(host, session, terminal);
  return (
    <TreeLine
      depth={depth}
      icon={<RexStateIcon terminals={[terminal]} />}
      title={name}
      detail={whereabouts(terminal, name)}
      status={rexStatusLabel(terminal.status)}
      hint={[
        ['Name', terminal.named ? terminal.label : undefined],
        ['Program', terminal.process],
        ['Directory', terminal.cwd],
        ['Title', terminal.title],
        ['Reports', terminal.status?.message ?? terminal.status?.title],
        ['Waits for', rexWaitsFor(terminal.status)],
        ['By', terminal.status?.app],
      ]}
      onOpen={attach}
      actions={
        <>
          <LineAction label="Attach in a tab" Icon={TerminalOutlinedIcon} onClick={attach} />
          <LineMenu
            label={`More actions for ${name}`}
            entries={[
              { label: 'New terminal to the right', onClick: () => void splitRexTerminal(host, session, terminal, 'right') },
              {
                label: 'New terminal below',
                onClick: () => void splitRexTerminal(host, session, terminal, 'down'),
              },
              // tmux names windows, not the panes that share one.
              ...(canRenameRexTerminal(session, terminal)
                ? [{ label: 'Rename…', onClick: () => void askRenameRexTerminal(host, session, terminal), divider: true }]
                : []),
              { label: 'Close terminal…', onClick: () => void askCloseRexTerminal(host, session, terminal), destructive: true },
            ]}
          />
        </>
      }
    />
  );
}

/**
 * The sessions a host's Rex server or its tmux keeps running. A session
 * holds windows, a window holds terminals side by side; a session with one
 * terminal is a single line. Attaching shows a terminal in a tab; closing
 * the tab leaves it running.
 */
export function RexSection({ environment, ...props }: SectionProps & { environment: RexEnvironment | TmuxEnvironment }) {
  const { host, depth, filter, expansion } = props;
  const tmux = environment.kind === 'tmux';
  const key = `${host.key}/${environment.kind}`;
  const open = expansion.isOpen(key, true);
  const hiddenFromSidebar = useRexHostsStore((state) => !!state.hosts[host.key]?.hidden);
  // tmux has no server to start: its first session starts one.
  const running = environment.kind === 'tmux' || environment.running;
  // Reading tmux takes a command on the host: one that keeps nothing is not asked again and again.
  const watched = environment.kind === 'tmux' ? environment.sessions.length > 0 : environment.running;

  // While its sessions are on screen the server is read every few seconds.
  const hostRef = useRef<EnvironmentHost>(host);
  hostRef.current = host;
  useEffect(() => {
    if (!open || !watched) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void refreshRex(hostRef.current);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open, watched, host.key]);

  const sessions = environment.sessions.filter(
    (session) =>
      matches(filter, session.label) ||
      session.windows.some((window) => window.terminals.some((terminal) => terminalMatches(filter, terminal, window))),
  );
  if (filter && sessions.length === 0) return null;

  const unsupported = environment.kind === 'tmux' ? environment.unsupported : undefined;
  const rexHeaderAction = unsupported || (tmux && host.systemOpenSsh) ? null : running ? (
    <LineAction
      label="New session"
      Icon={AddOutlinedIcon}
      onClick={() => void askNewRexSession(host, environment.kind)}
    />
  ) : (
    <LineAction
      label="Start the Rex server"
      Icon={PlayArrowOutlinedIcon}
      onClick={() => void rexAct(host, { kind: 'rex', action: 'start-server' })}
    />
  );

  return (
    <>
      <TreeLine
        depth={depth}
        open={open}
        onToggle={() => expansion.toggle(key, true)}
        icon={<EnvironmentLogo kind={environment.kind} />}
        title={tmux ? 'tmux' : 'Rex'}
        detail={environment.version ? `${environment.kind} ${environment.version}` : undefined}
        status={running ? plural(environment.sessions.length, 'session') : 'not running'}
        actions={
          <>
            {hiddenFromSidebar ? (
              <LineAction
                label="Show its sessions in the sidebar"
                Icon={PushPinOutlinedIcon}
                onClick={() => useRexHostsStore.getState().setHidden(host.key, false)}
              />
            ) : null}
            {rexHeaderAction}
          </>
        }
      />
      {open && !running ? (
        <NoteLine depth={depth + 1}>
          Rex is installed, but no server is running{host.profile ? ' for this user' : ''}. Start it to keep
          terminals running here.
        </NoteLine>
      ) : null}
      {open && unsupported ? <NoteLine depth={depth + 1}>{unsupported}</NoteLine> : null}
      {open && tmux && host.systemOpenSsh && !unsupported ? (
        <NoteLine depth={depth + 1}>
          Listed, but not attached to from here: a tmux tab takes Muxus's own SSH connection, which this host is set up
          not to use (system OpenSSH).
        </NoteLine>
      ) : null}
      {open && running && environment.sessions.length === 0 ? (
        <NoteLine depth={depth + 1}>
          No sessions yet. A session is a shell that keeps running when you close its tab or lose the connection.
        </NoteLine>
      ) : null}
      {open
        ? sessions.map((session) => {
            const terminals = rexTerminals(session);
            const single = terminals.length === 1 ? terminals[0] : undefined;
            const sessionKey = `${key}/${session.id}`;
            const expandable = terminals.length > 1;
            const sessionOpen = expandable ? expansion.isOpen(sessionKey, true) : false;
            const windows = session.windows.filter((window) => window.terminals.length > 0);
            const showWindows = windows.length > 1;
            const openSession = () => openRexSession(host, session);
            const urgent = rexMostUrgent(terminals);
            return (
              <Fragment key={session.id}>
                <TreeLine
                  depth={depth + 1}
                  open={expandable ? sessionOpen : undefined}
                  onToggle={() => expansion.toggle(sessionKey, true)}
                  icon={<RexStateIcon terminals={terminals} />}
                  title={session.label}
                  detail={
                    single
                      ? rexWhereabouts(session, single) || undefined
                      : terminals.length === 0
                        ? 'empty'
                        : `${showWindows ? `${plural(windows.length, 'window')} · ` : ''}${plural(terminals.length, 'terminal')}`
                  }
                  status={rexStatusLabel(urgent)}
                  hint={[
                    ['Session', session.label],
                    ['Terminals', terminals.length],
                    ['Program', single?.process],
                    ['Directory', single?.cwd],
                    ['Title', single?.title],
                    ['Reports', urgent?.message ?? urgent?.title],
                    ['Waits for', rexWaitsFor(urgent)],
                  ]}
                  onOpen={openSession}
                  actions={
                    <>
                      <LineAction
                        label={terminals.length > 1 ? 'Open with its layout' : 'Attach in a tab'}
                        Icon={terminals.length > 1 ? ViewQuiltOutlinedIcon : TerminalOutlinedIcon}
                        onClick={openSession}
                      />
                      <LineMenu
                        label={`More actions for ${session.label}`}
                        entries={[
                          { label: 'New terminal', onClick: () => void newRexTerminal(host, session) },
                          ...(single
                            ? [
                                {
                                  label: 'New terminal to the right',
                                  onClick: () => void splitRexTerminal(host, session, single, 'right'),
                                },
                                {
                                  label: 'New terminal below',
                                  onClick: () => void splitRexTerminal(host, session, single, 'down'),
                                },
                              ]
                            : []),
                          { label: 'Rename…', onClick: () => void askRenameRexSession(host, session), divider: true },
                          { label: 'End session…', onClick: () => void askEndRexSession(host, session), destructive: true },
                        ]}
                      />
                    </>
                  }
                />
                {sessionOpen
                  ? windows.map((window) => {
                      const shown = window.terminals.filter(
                        (terminal) => matches(filter, session.label) || terminalMatches(filter, terminal, window),
                      );
                      if (shown.length === 0) return null;
                      if (!showWindows) {
                        return shown.map((terminal) => (
                          <TerminalLine key={terminal.id} host={host} session={session} terminal={terminal} depth={depth + 2} />
                        ));
                      }
                      const windowKey = `${sessionKey}/${window.id}`;
                      const windowOpen = expansion.isOpen(windowKey, true);
                      const openWindow = () => openRexWindow(host, session, window);
                      const windowName = rexWindowName(session, window);
                      return (
                        <Fragment key={window.id}>
                          <TreeLine
                            depth={depth + 2}
                            open={windowOpen}
                            onToggle={() => expansion.toggle(windowKey, true)}
                            icon={<RexStateIcon terminals={window.terminals} />}
                            title={windowName}
                            detail={plural(window.terminals.length, 'terminal')}
                            status={rexStatusLabel(rexMostUrgent(window.terminals))}
                            onOpen={openWindow}
                            actions={
                              <>
                                <LineAction label="Open with its layout" Icon={ViewQuiltOutlinedIcon} onClick={openWindow} />
                                <LineMenu
                                  label={`More actions for ${windowName}`}
                                  entries={[
                                    {
                                      label: 'Rename…',
                                      onClick: () => void askRenameRexWindow(host, session, window),
                                      divider: true,
                                    },
                                    {
                                      label: 'Close window…',
                                      onClick: () => void askCloseRexWindow(host, session, window),
                                      destructive: true,
                                    },
                                  ]}
                                />
                              </>
                            }
                          />
                          {windowOpen
                            ? shown.map((terminal) => (
                                <TerminalLine
                                  key={terminal.id}
                                  host={host}
                                  session={session}
                                  terminal={terminal}
                                  depth={depth + 3}
                                />
                              ))
                            : null}
                        </Fragment>
                      );
                    })
                  : null}
              </Fragment>
            );
          })
        : null}
    </>
  );
}
