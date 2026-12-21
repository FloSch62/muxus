import type { RexControl } from './control.js';
import {
  REX_SHELL_FLAVOR,
  RexError,
  isRexError,
  viewTerminals,
  type RexClientInfo,
  type RexDial,
  type RexView,
} from './protocol.js';

export interface RexTerminalOptions {
  dial: RexDial;
  client: RexClientInfo;
  /**
   * Absent: the session named `sessionName`, or without a name the server's
   * first session. Either is started when the server has none.
   */
  sessionId?: string;
  sessionName?: string;
  /**
   * Without a `sessionId`: start a session for this tab instead of looking
   * for one. The key is the tab's own, so that asking twice, as an attach
   * that is tried again does, still makes one session.
   */
  startKey?: string;
  /** Absent: the terminal the session had in focus, or a new one in a session that has none. */
  blockId?: string;
  /**
   * False for a tab that comes back by itself, restored with its workspace
   * or redialed after a drop: it attaches to what is there and starts
   * nothing. What is gone ends the attach as a `RexGone`, and the person who
   * then asks for the tab again gets it started.
   */
  create?: boolean;
  cols: number;
  rows: number;
  /**
   * Runs the search for the terminal one caller at a time per server, so
   * that tabs opening together agree on which of them starts what is missing.
   */
  exclusive?: <T>(work: () => Promise<T>) => Promise<T>;
}

/**
 * What a tab was attached to is no longer on the server, and the tab came
 * back without anybody asking, so nothing is started in its place. This is
 * how the tab's session ends, not a failure of the connection.
 */
export class RexGone extends Error {
  constructor(
    readonly what: 'session' | 'terminal',
    sessionName: string | undefined,
  ) {
    super(
      what === 'session'
        ? `The Rex session${sessionName ? ` ${sessionName}` : ''} has ended. Reconnecting starts it again.`
        : 'This terminal was closed on the Rex server. Reconnecting opens a new one.',
    );
    this.name = 'RexGone';
  }
}

/** The terminal a session shows first: the focused one of its active window. */
export function focusedTerminal(view: RexView): string | undefined {
  return selectFocused(view, viewTerminals(view));
}

function selectFocused(view: RexView, terminals: ReturnType<typeof viewTerminals>): string | undefined {
  const windows = view.windows ?? [];
  const active = windows.find((window) => window.window_id === view.active_window_id) ?? windows[0];
  if (active?.focused_block_id && terminals.some(({ block }) => block.block_id === active.focused_block_id)) return active.focused_block_id;
  const inActive = terminals.find(({ window }) => window.window_id === active?.window_id);
  return (inActive ?? terminals[0])?.block.block_id;
}

/**
 * The terminal a tab asks for, on a server where it may be gone by now. A
 * tab keeps asking for the terminal it showed last. When that terminal's
 * program has exited, a new shell in the same session takes its place,
 * whether the server took the old terminal away or left it there; when
 * the whole session has ended, the session of the same name does, started
 * anew if need be. So a tab that reconnects or is restored always comes back
 * with a shell.
 */
export async function findTerminal(
  control: RexControl,
  options: RexTerminalOptions,
): Promise<{ sessionId: string; sessionName?: string; blockId: string }> {
  const create = options.create !== false;
  const attach = (id: string) => control.request<{ view: RexView }>('session.attach', { session_id: id });
  let sessionId = options.sessionId;
  let view: RexView | undefined;
  if (sessionId) {
    try {
      ({ view } = await attach(sessionId));
    } catch (error) {
      if (!isRexError(error, 'session_not_found')) throw error;
    }
  }
  /** The first terminal of a session started just now. */
  let started: string | undefined;
  if (!sessionId || !view) {
    // Known by an id alone that is gone: the server's first session is not this tab's.
    if (!create && sessionId && !options.sessionName) throw new RexGone('session', undefined);
    // A tab that asked for a session of its own has none to come back to until it made one.
    const own = !sessionId && options.startKey ? options.startKey : undefined;
    const named = own
      ? create
        ? await startSession(control, options.sessionName, `muxus-new-${own}`)
        : undefined
      : await sessionNamed(control, options.sessionName, create);
    if (!named) throw new RexGone('session', options.sessionName);
    sessionId = named.sessionId;
    started = named.blockId;
    ({ view } = await attach(sessionId));
  }
  const terminals = viewTerminals(view);
  const exists = (id: string) => terminals.some(({ block }) => block.block_id === id);
  const session = sessionId;
  const sessionName = view.label || options.sessionName;
  const found = (blockId: string) => ({ sessionId: session, ...(sessionName ? { sessionName } : {}), blockId });
  /** Take a terminal nothing runs in any more out of the session; whether it is one says the answer. */
  const ended = async (id: string): Promise<boolean> => {
    if (!(await programEnded(control, session, id))) return false;
    await control.request('block.close', { session_id: session, block_id: id }).catch(() => undefined);
    return true;
  };
  if (options.blockId && exists(options.blockId) && !(await ended(options.blockId))) {
    return found(options.blockId);
  }
  // Without a terminal asked for, the one in focus. In place of one that is
  // gone, never a terminal another tab may show: a new one.
  let blockId = options.blockId ? (started && exists(started) ? started : undefined) : selectFocused(view, terminals);
  if (blockId && !options.blockId && (await ended(blockId))) blockId = undefined;
  if (!blockId && !create) throw new RexGone('terminal', sessionName);
  if (!blockId) {
    const created = await control.request<{ block_ids?: string[] }>('session.new_window', {
      session_id: sessionId,
      layout: { block: { flavor: REX_SHELL_FLAVOR } },
    });
    blockId = created.block_ids?.[0];
  }
  if (!blockId) throw new RexError('The Rex session has no terminal to attach to.', 'not_found');
  return found(blockId);
}

/**
 * Whether a terminal is one the server kept after its program ended. It is
 * listed like the others, and attaching to it shows a screen nothing will
 * ever be typed into again. A server that does not say counts as running.
 */
async function programEnded(control: RexControl, sessionId: string, blockId: string): Promise<boolean> {
  const process = await control
    .terminal<{ last_exit?: unknown; child?: unknown }>(sessionId, blockId, 'process')
    .catch(() => undefined);
  return !!process && !!process.last_exit && !process.child;
}

/**
 * The session with this name, or without a name the first the server lists,
 * started with one shell when there is none and `create` allows it. Callers
 * that ask at once still get one session: the server answers a repeated
 * request with what the first one made.
 */
async function sessionNamed(
  control: RexControl,
  name: string | undefined,
  create: boolean,
): Promise<{ sessionId: string; blockId?: string } | undefined> {
  const { sessions } = await control.request<{ sessions?: Array<{ session_id: string; label?: string }> | null }>(
    'session.list',
  );
  const existing = name ? (sessions ?? []).find((session) => session.label === name) : sessions?.[0];
  if (existing) return { sessionId: existing.session_id };
  if (!create) return undefined;
  return startSession(control, name, `muxus-session-${name ?? ''}`);
}

/**
 * Start a session with one shell. The server answers a request it has seen,
 * by its key, with what the first one made.
 */
async function startSession(
  control: RexControl,
  name: string | undefined,
  key: string,
): Promise<{ sessionId: string; blockId?: string }> {
  const created = await control.request<{
    session_id: string;
    initial_windows?: Array<{ block_ids?: string[] }> | null;
  }>('session.create', {
    // Without a name the server picks one.
    ...(name ? { label: name } : {}),
    initial_windows: [{ layout: { block: { flavor: REX_SHELL_FLAVOR } } }],
    idempotency_key: key.slice(0, 128),
  });
  const blockId = created.initial_windows?.[0]?.block_ids?.[0];
  return { sessionId: created.session_id, ...(blockId ? { blockId } : {}) };
}
