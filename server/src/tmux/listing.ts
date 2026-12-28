import { shellQuote } from '@muxus/shared';
import type {
  EnvironmentActionResponse,
  RexProgramStatus,
  RexSession,
  RexTerminal,
  RexWindow,
  TmuxAction,
  TmuxEnvironment,
  TmuxReadingResponse,
} from '@muxus/shared';
import { probeFailure, type Probe, type ProbeResult, type ProbeRunner } from '../environments/probe-runner.js';
import { PI_DEFAULTS, TERMINAL_DEFAULTS } from '../terminal-environment.js';
import { parseTmuxLayout, toSessionLayout } from './layout.js';

/**
 * What a host's tmux keeps running, read with tmux's own command line: one
 * command lists every pane of every session, and each action is one more.
 * Nothing is attached for it, so it works wherever commands run.
 */

/** The oldest tmux a tab attaches to: control clients are told apart from 3.2 on. */
export const TMUX_MIN_VERSION: TmuxVersion = { major: 3, minor: 2 };

export interface TmuxVersion {
  major: number;
  minor: number;
}

/** `tmux 3.4`, `tmux 3.3a`, `tmux next-3.5`: the numbers, or nothing for a build that has none. */
export function parseTmuxVersion(text: string | undefined): { text?: string; version?: TmuxVersion } {
  const said = /^tmux\s+(\S+)/m.exec(text ?? '')?.[1];
  if (!said) return {};
  const numbers = /(\d+)\.(\d+)/.exec(said);
  return {
    text: said,
    ...(numbers ? { version: { major: Number(numbers[1]), minor: Number(numbers[2]) } } : {}),
  };
}

/** Whether a tmux is at least a version. One that names no number is a build from its sources, and new. */
export function tmuxAtLeast(version: TmuxVersion | undefined, major: number, minor: number): boolean {
  if (!version) return true;
  return version.major > major || (version.major === major && version.minor >= minor);
}

// --- Ids ---------------------------------------------------------------------

const ID = /^(\d{1,12})([$@%]\d{1,9})$/;

/** The id Muxus gives something tmux numbers: the second its server started, then tmux's id. */
export function tmuxId(stamp: string, own: string): string {
  return `${stamp}${own}`;
}

/** An id apart again: the server it belongs to, and what that server calls it. */
export function splitTmuxId(id: string): { stamp: string; own: string } | undefined {
  const parts = ID.exec(id);
  return parts ? { stamp: parts[1]!, own: parts[2]! } : undefined;
}

// --- Reading -----------------------------------------------------------------

/** A session's user option that names the tab a session was started for. */
export const START_KEY_OPTION = '@muxus-start';

const FIELDS = [
  'start_time',
  'session_id',
  'session_name',
  START_KEY_OPTION,
  'window_id',
  'window_name',
  'automatic-rename',
  'window_active',
  'window_layout',
  'pane_id',
  'pane_active',
  'pane_dead',
  'pane_width',
  'pane_height',
  'pane_current_command',
  'pane_program_state',
  'pane_program_name',
  'pane_program_message',
  'host',
  'host_short',
  'pane_title',
  'pane_current_path',
] as const;

type Field = (typeof FIELDS)[number];

/**
 * One line per pane, its fields apart by tabs. Names and titles hold no tab:
 * tmux keeps control characters out of them.
 */
export const TMUX_LIST_FORMAT = FIELDS.map((field) => `#{${field}}`).join('\t');

/**
 * tmux as a host's user would run it by hand. A Muxus started from inside a
 * tmux pane carries that pane's `TMUX` along, which would point every command
 * at that pane's server and make an attach refuse to nest.
 */
const OWN_SERVER = 'unset TMUX TMUX_PANE';

export const TMUX_VERSION_PROBE: Probe = { id: 'tmux-version', argv: ['tmux', '-V'] };
/** `-u`: tmux prints names as they are instead of replacing what is not ASCII. */
export const TMUX_LIST_PROBE: Probe = {
  id: 'tmux-list',
  argv: ['sh', '-c', `${OWN_SERVER}; exec tmux "$@"`, 'muxus', '-u', 'list-panes', '-a', '-F', TMUX_LIST_FORMAT],
};

/** What tmux says when no server runs for the user: nothing is kept, and nothing is wrong. */
const NO_SERVER = /no server running|no sessions|error connecting to .*\(No such file or directory\)|failed to connect to server/i;

/** What one reading of a host's tmux found. */
export interface TmuxListing {
  installed: boolean;
  versionText?: string;
  version?: TmuxVersion;
  /** The second the server started; absent when none runs. */
  stamp?: string;
  sessions: ListedSession[];
  problem?: string;
}

export interface ListedSession extends RexSession {
  /** The tab the session was started for, while tmux remembers it. */
  startKey?: string;
}

const text = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, 300) : undefined;
};

function programStatus(row: Record<Field, string>): RexProgramStatus | undefined {
  const state = text(row.pane_program_state);
  if (!state) return undefined;
  const app = text(row.pane_program_name);
  const message = text(row.pane_program_message);
  return { state, ...(app ? { app } : {}), ...(message ? { message } : {}) };
}

/** Sessions, windows and panes from the lines of the list command. */
export function parseTmuxList(output: string): { stamp?: string; sessions: ListedSession[] } {
  const sessions = new Map<string, ListedSession>();
  const windows = new Map<string, RexWindow>();
  let stamp: string | undefined;
  for (const line of output.split('\n')) {
    const values = line.split('\t');
    if (values.length !== FIELDS.length) continue;
    const row = Object.fromEntries(FIELDS.map((field, index) => [field, values[index]!])) as Record<Field, string>;
    if (!/^\d+$/.test(row.start_time) || !/^\$\d+$/.test(row.session_id)) continue;
    if (!/^@\d+$/.test(row.window_id) || !/^%\d+$/.test(row.pane_id)) continue;
    stamp ??= row.start_time;
    const id = (own: string) => tmuxId(row.start_time, own);

    let session = sessions.get(row.session_id);
    if (!session) {
      const startKey = text(row[START_KEY_OPTION]);
      session = {
        id: id(row.session_id),
        label: row.session_name || row.session_id,
        server: 'tmux',
        windows: [],
        ...(startKey ? { startKey } : {}),
      };
      sessions.set(row.session_id, session);
    }

    // A window linked into two sessions is listed with each of them.
    const windowKey = `${row.session_id}${row.window_id}`;
    let window = windows.get(windowKey);
    if (!window) {
      const layout = toSessionLayout(parseTmuxLayout(row.window_layout), id);
      window = {
        id: id(row.window_id),
        label: row.window_name || 'window',
        // tmux names a window after its program until somebody names it.
        ...(row['automatic-rename'] === '0' && row.window_name ? { named: true } : {}),
        terminals: [],
        ...(layout ? { layout } : {}),
      };
      windows.set(windowKey, window);
      session.windows.push(window);
      if (row.window_active === '1') session.activeWindow = window.id;
    }

    // A pane kept after its program ended has nothing to attach to.
    if (row.pane_dead === '1') continue;
    const process = text(row.pane_current_command);
    const title = text(row.pane_title);
    const cwd = text(row.pane_current_path);
    const status = programStatus(row);
    const cols = Number(row.pane_width);
    const rows = Number(row.pane_height);
    const terminal: RexTerminal = {
      id: id(row.pane_id),
      label: process ?? 'shell',
      // A pane is titled after its host until a program says otherwise.
      ...(title && title !== row.host && title !== row.host_short ? { title } : {}),
      ...(process ? { process } : {}),
      ...(cwd ? { cwd } : {}),
      ...(cols > 0 && rows > 0 ? { columns: cols, rows } : {}),
      ...(status ? { status } : {}),
    };
    window.terminals.push(terminal);
    if (row.pane_active === '1') window.focused = terminal.id;
  }
  for (const window of windows.values()) {
    if (!window.layout) continue;
    // The layout names every pane; one that is not listed has no place in it.
    const listed = new Set(window.terminals.map((terminal) => terminal.id));
    window.layout = pruneLayout(window.layout, listed);
    if (!window.layout) delete window.layout;
  }
  return { ...(stamp ? { stamp } : {}), sessions: [...sessions.values()] };
}

function pruneLayout(layout: NonNullable<RexWindow['layout']>, listed: ReadonlySet<string>): RexWindow['layout'] {
  if ('terminal' in layout) return listed.has(layout.terminal) ? layout : undefined;
  const first = pruneLayout(layout.first, listed);
  const second = pruneLayout(layout.second, listed);
  if (!first || !second) return first ?? second;
  return { ...layout, first, second };
}

export function parseTmuxListing(version: ProbeResult | undefined, list: ProbeResult | undefined): TmuxListing {
  if (!list || list.status === 'missing' || !version || version.status === 'missing') {
    return { installed: false, sessions: [] };
  }
  const parsed = parseTmuxVersion(version?.status === 'ran' ? `${version.stdout}\n${version.stderr}` : undefined);
  const known = {
    installed: true,
    ...(parsed.text ? { versionText: parsed.text } : {}),
    ...(parsed.version ? { version: parsed.version } : {}),
  };
  if (list.exitCode !== 0) {
    if (NO_SERVER.test(`${list.stderr}\n${list.stdout}`)) return { ...known, sessions: [] };
    return { ...known, sessions: [], problem: probeFailure(list) ?? 'tmux did not answer' };
  }
  return { ...known, ...parseTmuxList(list.stdout) };
}

/** Read a host's tmux: its version, and every pane of every session. */
export async function readTmux(run: ProbeRunner): Promise<TmuxListing> {
  const results = await run([TMUX_VERSION_PROBE, TMUX_LIST_PROBE]);
  return parseTmuxListing(results.get(TMUX_VERSION_PROBE.id), results.get(TMUX_LIST_PROBE.id));
}

/** Why Muxus cannot attach to this host's tmux, when it cannot. */
export function tmuxUnsupported(listing: Pick<TmuxListing, 'version' | 'versionText'>): string | undefined {
  if (tmuxAtLeast(listing.version, TMUX_MIN_VERSION.major, TMUX_MIN_VERSION.minor)) return undefined;
  return `tmux ${listing.versionText ?? ''} is older than Muxus attaches to; it needs tmux ${TMUX_MIN_VERSION.major}.${TMUX_MIN_VERSION.minor} or newer.`.replace(
    '  ',
    ' ',
  );
}

/** What the panel and the sidebar are told about a host's tmux. */
export function tmuxReading(listing: TmuxListing): TmuxReadingResponse {
  if (!listing.installed) return {};
  const unsupported = tmuxUnsupported(listing);
  const environment: TmuxEnvironment = {
    kind: 'tmux',
    ...(listing.versionText ? { version: listing.versionText } : {}),
    sessions: listing.sessions.map(({ startKey: _key, ...session }) => session),
    ...(unsupported ? { unsupported } : {}),
  };
  return { environment, ...(listing.problem ? { problem: listing.problem } : {}) };
}

// --- Acting ------------------------------------------------------------------

/** What a command that made something prints: where it is. */
const MADE_FORMAT = ['start_time', 'session_id', 'pane_id', 'session_name'].map((field) => `#{${field}}`).join('\t');

/** The exit code of a command that was not run because tmux's server is not the one its ids are from. */
const STALE = 77;

/**
 * Runs tmux without the `LC_ALL=C` commands are otherwise run under: the
 * first command starts the server, and every shell in it would inherit that.
 */
const PLAIN = `${OWN_SERVER} LC_ALL; `;

/**
 * Runs tmux only if its server is the one an id came from. tmux numbers its
 * sessions from zero again after a restart, so an id from before would name
 * another session now, and ending that one would be a mistake nobody made.
 */
const GUARDED = `${PLAIN}[ "$(tmux display-message -p '#{start_time}' 2>/dev/null)" = "$1" ] || exit ${STALE}; shift; `;

function tmuxProbe(id: string, { stamp, setup = '' }: { stamp?: string; setup?: string }, ...args: string[]): Probe {
  const command = (stamp ? GUARDED : PLAIN) + setup + 'exec tmux "$@"';
  return { id, argv: ['sh', '-c', command, 'muxus', ...(stamp ? [stamp] : []), '-u', ...args] };
}

const GONE = 'That is no longer there: tmux on the host has been restarted since it was listed.';

function failure(result: ProbeResult | undefined): string | undefined {
  if (!result || result.status === 'missing') return 'tmux is not installed on this host.';
  if (result.exitCode === 0) return undefined;
  if (result.exitCode === STALE) return GONE;
  if (result.exitCode === 127) return 'tmux is not installed on this host.';
  return probeFailure(result) ?? 'tmux refused.';
}

/** What a `-P -F` command printed: the terminal it made. */
function parseMade(output: string): { session: string; block: string; name: string } | undefined {
  const [stamp, session, pane, name] = (output.trim().split('\n').at(-1) ?? '').split('\t');
  if (!stamp || !/^\d+$/.test(stamp) || !session || !/^\$\d+$/.test(session) || !pane || !/^%\d+$/.test(pane)) {
    return undefined;
  }
  return { session: tmuxId(stamp, session), block: tmuxId(stamp, pane), name: name ?? '' };
}

/**
 * What a shell that Muxus starts in tmux is told: that 24-bit color is drawn.
 * A pane has its environment from tmux's server, which was started from
 * anywhere, and its `TERM` from tmux, which names no more than 256 colors.
 * Muxus shows what the pane itself prints, with every color in it. tmux
 * turns those colors into what its other clients can draw. `-e` is taken by
 * all three commands from tmux 3.2 on.
 *
 * `COLORTERM` is what programs look at. The second variable is for one that
 * holds back to 256 colors inside any tmux all the same, since it cannot see
 * whether more would get through, and reads this to be told that they do.
 */
const SHELL_ENVIRONMENT = [`COLORTERM=${TERMINAL_DEFAULTS.COLORTERM}`, 'CLAUDE_CODE_TMUX_TRUECOLOR=1'];

function shellEnvironment(version: TmuxVersion | undefined): string[] {
  return tmuxAtLeast(version, 3, 2) ? SHELL_ENVIRONMENT.flatMap((variable) => ['-e', variable]) : [];
}

/** tmux owns TERM, TERM_PROGRAM and the pane identifiers. Advertise the
 * graphics and links the control client receives without hiding tmux.
 * Respect the session and server environments, then the invoking shell.
 * All checks run on the host in the same SSH request as the creation. */
function paneDefaults(version: TmuxVersion | undefined, target?: string): string {
  if (!tmuxAtLeast(version, 3, 2)) return '';
  return Object.entries(PI_DEFAULTS).map(([name, value]) => {
    const session = target ? `tmux show-environment -t ${shellQuote(target)} ${name} >/dev/null 2>&1 || ` : '';
    const global = `tmux show-environment -g ${name} >/dev/null 2>&1 || `;
    return session + global + `set -- "$@" -e "${name}=\${${name}-${value}}"; `;
  }).join('');
}

/**
 * Has the terminal a command is about to make start in the folder a pane is
 * in. tmux reads `-c` as a format, and of the session's active pane, not of
 * the pane the command names: so the pane is asked for its folder first, and
 * the folder is passed on with every `#` doubled, which tmux reads as the
 * character itself. A pane that has no folder to tell changes nothing, and a
 * folder that is gone leaves the shell in the home folder.
 */
function startsWhere(pane: string): string {
  return (
    `__muxus_dir=$(tmux display-message -p -t ${shellQuote(pane)} '#{pane_current_path}' 2>/dev/null | sed 's/#/##/g'); ` +
    `[ -z "$__muxus_dir" ] || set -- "$@" -c "$__muxus_dir"; `
  );
}

/** Start a session with one shell. tmux starts its server with it when none runs. */
export async function startTmuxSession(
  run: ProbeRunner,
  options: { name?: string; startKey?: string; cols?: number; rows?: number; version?: TmuxVersion } = {},
): Promise<{ session: string; block: string; name: string }> {
  const size = options.cols && options.rows ? ['-x', String(options.cols), '-y', String(options.rows)] : [];
  const probe = tmuxProbe(
    'tmux-new-session',
    { setup: paneDefaults(options.version) },
    'new-session',
    '-d',
    '-P',
    '-F',
    MADE_FORMAT,
    ...shellEnvironment(options.version),
    ...size,
    ...(options.name ? ['-s', options.name] : []),
  );
  const result = (await run([probe])).get(probe.id);
  const problem = failure(result);
  const made = result?.status === 'ran' ? parseMade(result.stdout) : undefined;
  if (problem || !made) throw new Error(problem ?? 'tmux did not say which session it started.');
  if (options.startKey) {
    const { own } = splitTmuxId(made.session)!;
    await run([tmuxProbe('tmux-mark', {}, 'set-option', '-t', own, START_KEY_OPTION, options.startKey)]);
  }
  return made;
}

/** A new window with one shell in a session. With `folderOf`, a pane of the same server, the shell starts where that pane is. */
export async function newTmuxWindow(
  run: ProbeRunner,
  session: string,
  version?: TmuxVersion,
  folderOf?: string,
): Promise<{ session: string; block: string; name: string }> {
  const id = splitTmuxId(session);
  if (!id) throw new Error('Not a tmux session.');
  const from = folderOf ? splitTmuxId(folderOf) : undefined;
  const folder = from?.stamp === id.stamp && from.own.startsWith('%') ? startsWhere(from.own) : '';
  const probe = tmuxProbe(
    'tmux-new-window',
    { stamp: id.stamp, setup: paneDefaults(version, id.own) + folder },
    'new-window',
    // `-d`: the window other clients of the session look at stays the one they chose.
    '-d',
    '-P',
    '-F',
    MADE_FORMAT,
    ...shellEnvironment(version),
    '-t',
    `${id.own}:`,
  );
  const result = (await run([probe])).get(probe.id);
  const problem = failure(result);
  const made = result?.status === 'ran' ? parseMade(result.stdout) : undefined;
  if (problem || !made) throw new Error(problem ?? 'tmux did not say which window it made.');
  return made;
}

/**
 * A new pane beside or below an existing one, in half of its space and in
 * the folder it is in. tmux refuses when the pane is too small to be halved.
 */
export async function splitTmuxPane(
  run: ProbeRunner,
  block: string,
  direction: 'left' | 'right' | 'up' | 'down',
  version?: TmuxVersion,
): Promise<{ session: string; block: string; name: string }> {
  const id = splitTmuxId(block);
  if (!id || !id.own.startsWith('%')) throw new Error('Not a tmux pane.');
  const probe = tmuxProbe(
    'tmux-split',
    { stamp: id.stamp, setup: paneDefaults(version, id.own) + startsWhere(id.own) },
    'split-window',
    // `-d`: the pane other clients of the session type into stays the one they chose.
    '-d',
    '-P',
    '-F',
    MADE_FORMAT,
    ...shellEnvironment(version),
    direction === 'left' || direction === 'right' ? '-h' : '-v',
    // `-b`: before the pane, which is to its left or above it.
    ...(direction === 'left' || direction === 'up' ? ['-b'] : []),
    '-t',
    id.own,
  );
  const result = (await run([probe])).get(probe.id);
  const problem = failure(result);
  const made = result?.status === 'ran' ? parseMade(result.stdout) : undefined;
  if (problem || !made) throw new Error(problem ?? 'tmux did not say which pane it made.');
  return made;
}

const done = (made?: EnvironmentActionResponse['made']): EnvironmentActionResponse => ({
  ok: true,
  output: '',
  ...(made ? { made } : {}),
});

/** Carry out one action with the host's tmux, of the version it was listed as. */
export async function runTmuxAction(
  run: ProbeRunner,
  action: TmuxAction,
  version?: TmuxVersion,
): Promise<EnvironmentActionResponse> {
  try {
    if (action.action === 'new-session') {
      const made = await startTmuxSession(run, {
        ...(action.name ? { name: action.name } : {}),
        ...(version ? { version } : {}),
      });
      return done({ session: made.session, block: made.block, ...(made.name ? { name: made.name } : {}) });
    }
    if (action.action === 'new-window') {
      const made = await newTmuxWindow(run, action.session, version, action.folderOf);
      return done({ session: made.session, block: made.block });
    }
    if (action.action === 'split') {
      // A pane of another server than the session's is not this session's pane.
      if (splitTmuxId(action.session)?.stamp !== splitTmuxId(action.block)?.stamp) return { ok: false, output: GONE };
      const made = await splitTmuxPane(run, action.block, action.direction, version);
      return done({ session: made.session, block: made.block });
    }
    // One command on something of the session, run only while its server is the one that named it.
    const one = async (target: string, command: (own: string) => string[]): Promise<EnvironmentActionResponse> => {
      const id = splitTmuxId(target);
      if (!id || splitTmuxId(action.session)?.stamp !== id.stamp) return { ok: false, output: GONE };
      const probe = tmuxProbe('tmux-act', { stamp: id.stamp }, ...command(id.own));
      const problem = failure((await run([probe])).get(probe.id));
      return problem ? { ok: false, output: problem } : done();
    };
    switch (action.action) {
      case 'rename-session':
        return await one(action.session, (own) => ['rename-session', '-t', own, '--', action.name]);
      case 'rename-window':
        return await one(action.window, (own) =>
          action.name
            ? ['rename-window', '-t', own, '--', action.name]
            : ['set-option', '-w', '-t', own, 'automatic-rename', 'on'],
        );
      case 'close-terminal':
        return await one(action.block, (own) => ['kill-pane', '-t', own]);
      case 'close-window':
        return await one(action.window, (own) => ['kill-window', '-t', own]);
      case 'end-session':
        return await one(action.session, (own) => ['kill-session', '-t', own]);
    }
  } catch (error) {
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
