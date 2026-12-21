import {
  sessionServer,
  type RexEnvironment,
  type RexProgramStatus,
  type RexSession,
  type RexTerminal,
  type RexWindow,
  type SessionServer,
} from '@muxus/shared';
import { recordHasServer, type RexHostRecord } from './state/rex-hosts.js';

/** A server's name as it is written for the person. */
export function serverName(server: SessionServer): string {
  return server === 'tmux' ? 'tmux' : 'Rex';
}

/**
 * What keeps a host's sessions, in words: `Rex`, `tmux`, or both. tmux is
 * installed nearly everywhere, so it is only named where it keeps something
 * or is all there is.
 */
export function keptServersLabel(record: Pick<RexHostRecord, 'servers' | 'sessions'> | undefined): string {
  const rex = !record || recordHasServer(record, 'rex');
  const tmux =
    !!record &&
    recordHasServer(record, 'tmux') &&
    (!rex || record.sessions.some((session) => sessionServer(session) === 'tmux'));
  return rex && tmux ? 'Rex and tmux' : tmux ? 'tmux' : 'Rex';
}

/** Every terminal of a session, window by window. */
export function rexTerminals(session: RexSession): RexTerminal[] {
  return session.windows.flatMap((window) => window.terminals);
}

/**
 * A title that only says where a shell is: `user@host: ~/dir`, as a shell's
 * prompt writes it unless told otherwise, or the directory alone. A terminal
 * is listed beneath its host with its directory beside it, so such a title
 * would say both again, and at length.
 */
const WHERE_TITLE = /^(?:[^\s@:]+@[^\s@:]+(?::\s*[~/].*)?|[~/]\S*)$/;

/**
 * The title of a terminal where it says what runs in it. The title a program
 * set does, whatever it looks like: `user@host` from a program is a shell
 * somewhere else. One a shell wrote at its prompt, or one nobody can say who
 * set, does unless it only says where the shell is.
 */
export function rexOwnTitle(terminal: Pick<RexTerminal, 'title' | 'titled'>): string | undefined {
  const title = terminal.title?.trim();
  if (!title) return undefined;
  return terminal.titled || !WHERE_TITLE.test(title) ? title : undefined;
}

/** The window of a session that holds a terminal. */
export function rexWindowOf(session: RexSession, terminal: Pick<RexTerminal, 'id'>): RexWindow | undefined {
  return session.windows.find((window) => window.terminals.some((candidate) => candidate.id === terminal.id));
}

/**
 * The name somebody gave a terminal, a person or a program in it: its own
 * (`rex block rename`, `rex split --label`), or the one of its window when it
 * has the window to itself (`rex window rename`, `rex window new Tests`).
 */
export function rexGivenName(terminal: RexTerminal, window?: RexWindow): string | undefined {
  if (terminal.named) return terminal.label;
  return window?.named && window.terminals.length === 1 ? window.label : undefined;
}

/**
 * What a terminal is called beyond its program: the name it was given, else
 * the title its program set.
 */
export function rexCalled(terminal: RexTerminal, window?: RexWindow): string | undefined {
  return rexGivenName(terminal, window) ?? rexOwnTitle(terminal);
}

/**
 * What a terminal is best called: the name it was given, else the title its
 * program gave it, else the program, else Rex's own name for it. A title that
 * is only the shell's `user@host: directory` is no name, and the program is
 * taken instead.
 */
export function rexTerminalName(terminal: RexTerminal, window?: RexWindow): string {
  return rexCalled(terminal, window) || terminal.process || terminal.label;
}

const sameName = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();

/**
 * What a session's only terminal is called, where that says more than the
 * session's own name. A program that names its session after what it does
 * mostly sets its title to the same.
 */
export function rexOnlyTerminalCalled(session: RexSession, terminal: RexTerminal): string | undefined {
  const called = rexCalled(terminal, rexWindowOf(session, terminal));
  return called && !sameName(called, session.label) ? called : undefined;
}

/**
 * What tells a session with one terminal from its neighbours, beside its
 * name: what the terminal is called or else its program, and where it runs.
 */
export function rexWhereabouts(session: RexSession, terminal: RexTerminal | undefined): string {
  if (!terminal) return '';
  return [rexOnlyTerminalCalled(session, terminal) ?? terminal.process, terminal.cwd].filter(Boolean).join(' · ');
}

/**
 * What a window is called in a list: the name it was given, else its place
 * among the session's windows that hold a terminal, which are the ones a list
 * shows. Rex's own name for a window is made from its id.
 */
export function rexWindowName(session: RexSession, window: RexWindow): string {
  if (window.named) return window.label;
  const listed = session.windows.filter((candidate) => candidate.terminals.length > 0 || candidate.id === window.id);
  return `Window ${listed.findIndex((candidate) => candidate.id === window.id) + 1}`;
}

/**
 * The tab of a terminal: the session, and what the terminal is called, by
 * the name it was given or the title its program set. A terminal that is
 * called nothing is told from the others of its session by its program, and
 * one that has the session to itself needs no telling.
 */
export function rexTabTitle(session: RexSession, terminal: RexTerminal): string {
  const called = rexOnlyTerminalCalled(session, terminal);
  if (called) return `${session.label} · ${called}`;
  let count = 0;
  for (const window of session.windows) {
    count += window.terminals.length;
    if (count > 1) break;
  }
  if (count < 2) return session.label;
  return `${session.label} · ${terminal.process || terminal.label}`;
}

/** A program's own report in a few words, for the status column. */
export function rexStatusLabel(status: RexProgramStatus | undefined): string | undefined {
  if (!status) return undefined;
  const progress =
    status.progress !== undefined && status.state === 'working' ? ` ${Math.round(status.progress)}%` : '';
  switch (status.state) {
    case 'blocked':
      return 'waiting for you';
    case 'working':
      return `working${progress}`;
    case 'error':
      return 'failed';
    case 'done':
      return 'done';
    case 'idle':
      return undefined;
    default:
      return status.state;
  }
}

/** What a program that waits for the person waits for, where it said: for a tooltip, not for the row. */
export function rexWaitsFor(status: RexProgramStatus | undefined): string | undefined {
  if (status?.state !== 'blocked') return undefined;
  switch (status.kind) {
    case 'permission':
      return 'your permission';
    case 'question':
      return 'your answer';
    case 'auth':
      return 'you to sign in';
    default:
      return undefined;
  }
}

/** What a report says beyond the few words of the status column, for its tooltip. */
export function rexStatusHint(status: RexProgramStatus | undefined): string | undefined {
  if (!status) return undefined;
  const waits = rexWaitsFor(status);
  const parts = [waits ? `Waiting for ${waits}` : undefined, status.message ?? status.title].filter(Boolean);
  return parts.length > 0 ? parts.join(': ') : undefined;
}

/** The report that matters most among several terminals: one waiting for the user, then a failure, then work. */
export function rexMostUrgent(terminals: readonly Pick<RexTerminal, 'status'>[]): RexProgramStatus | undefined {
  const rank = ['blocked', 'error', 'working', 'done'];
  let best: RexProgramStatus | undefined;
  let bestRank = rank.length;
  for (const terminal of terminals) {
    const at = terminal.status ? rank.indexOf(terminal.status.state) : -1;
    if (at >= 0 && at < bestRank) {
      best = terminal.status;
      bestRank = at;
    }
  }
  return best;
}

/** How many terminals of a server wait for the user. */
export function rexWaiting(environment: Pick<RexEnvironment, 'sessions'>): number {
  let waiting = 0;
  for (const { windows } of environment.sessions) {
    for (const { terminals } of windows) {
      for (const terminal of terminals) {
        if (terminal.status?.state === 'blocked') waiting++;
      }
    }
  }
  return waiting;
}

/** Find one terminal without materializing the session's entire list. */
export function rexTerminalById(session: RexSession, id: string): RexTerminal | undefined {
  for (const window of session.windows) {
    const terminal = window.terminals.find((candidate) => candidate.id === id);
    if (terminal) return terminal;
  }
  return undefined;
}
