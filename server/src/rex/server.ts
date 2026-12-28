import net from 'node:net';
import type {
  EnvironmentActionResponse,
  RexAction,
  RexEnvironment,
  RexLayout,
  RexProgramStatus,
  RexSession,
  RexTerminal as RexTerminalInfo,
  RexWindow,
} from '@muxus/shared';
import { probeFailure, type Probe, type ProbeResult, type ProbeRunner } from '../environments/probe-runner.js';
import type { SshTransport } from '../ssh/engine.js';
import { RexControl } from './control.js';
import { plainTitle, programName, titleByProgram, type RexProcess, type RexTitleOwner } from './names.js';
import type { RexStatusRecord } from './program-status.js';
import {
  REX_SHELL_FLAVOR,
  REX_TERMINAL,
  RexError,
  isRexError,
  type RexClientInfo,
  type RexDial,
  type RexView,
  type RexViewBlock,
  type RexViewLayout,
  type RexViewWindow,
} from './protocol.js';

/**
 * Asks the host's own `rex` where its server listens. `--autostart=false`
 * keeps the question from starting one.
 */
export const REX_STATUS_PROBE: Probe = {
  id: 'rex-status',
  argv: ['rex', '--autostart=false', '--color', 'never', 'server', 'status', '--json'],
};

const REX_START_PROBE: Probe = { id: 'rex-start', argv: ['rex', '--color', 'never', 'server', 'start'] };

/** What a host's `rex` says about its server. */
export interface RexServerStatus {
  installed: boolean;
  running: boolean;
  /** The Unix socket the server listens on. */
  socket?: string;
  version?: string;
  /** Why Muxus cannot use a server that is there. */
  problem?: string;
}

/**
 * The path in a `unix://` endpoint. Rex escapes it as a URL, so a socket
 * under ~/Library/Application Support reads `Application%20Support`.
 */
export function unixSocket(endpoint: string | undefined): string | undefined {
  if (!endpoint?.startsWith('unix://')) return undefined;
  const path = endpoint.slice('unix://'.length);
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function parseRexStatus(result: ProbeResult | undefined): RexServerStatus {
  if (!result || result.status === 'missing') return { installed: false, running: false };
  if (result.exitCode !== 0) {
    const said = `${result.stderr}\n${result.stdout}`;
    if (/server is not running/i.test(said)) return { installed: true, running: false };
    return { installed: true, running: false, problem: probeFailure(result) ?? 'rex did not answer' };
  }
  let status: { endpoint?: unknown; rex_version?: unknown };
  try {
    status = JSON.parse(result.stdout) as typeof status;
  } catch {
    return { installed: true, running: false, problem: 'rex answered with something Muxus cannot read' };
  }
  const version = typeof status.rex_version === 'string' ? status.rex_version : undefined;
  const endpoint = typeof status.endpoint === 'string' ? status.endpoint : undefined;
  const socket = unixSocket(endpoint);
  if (!socket) {
    return {
      installed: true,
      running: true,
      version,
      problem: `the server listens on ${endpoint ?? 'an unknown address'}, which Muxus cannot reach`,
    };
  }
  return { installed: true, running: true, socket, version };
}

export async function rexServerStatus(run: ProbeRunner): Promise<RexServerStatus> {
  return parseRexStatus((await run([REX_STATUS_PROBE])).get(REX_STATUS_PROBE.id));
}

/** Start the user's server on a host and say where it listens. It outlives the command that started it. */
export async function startRexServer(run: ProbeRunner): Promise<RexServerStatus> {
  const started = (await run([REX_START_PROBE])).get(REX_START_PROBE.id);
  if (!started || started.status === 'missing') return { installed: false, running: false };
  if (started.exitCode !== 0) {
    return { installed: true, running: false, problem: probeFailure(started) ?? 'rex could not start its server' };
  }
  return rexServerStatus(run);
}

/** Streams to a Rex socket on the far side of an SSH connection, as `ssh -L` would open them. */
export function sshRexDial(transport: SshTransport, socket: string): RexDial {
  return async () => {
    try {
      return await transport.openUnix(socket);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // OpenSSH refuses a channel it is configured not to open with the same
      // "connect failed" it answers when nothing listens on the socket. The
      // host has just said its server runs there, so name the setting too.
      throw new RexError(
        /prohibited|disabled|open fail|connect failed/i.test(message)
          ? `The SSH server did not open a connection to the Rex socket ${socket}. It has to allow connections to Unix sockets (AllowStreamLocalForwarding in sshd_config).`
          : `Could not reach the Rex socket ${socket} over SSH: ${message}`,
        'connection',
      );
    }
  };
}

/** Streams to a Rex socket on this computer. */
export function localRexDial(socket: string): RexDial {
  return () =>
    new Promise((resolve, reject) => {
      const stream = net.connect(socket);
      stream.once('connect', () => {
        stream.removeAllListeners('error');
        resolve(stream);
      });
      stream.once('error', (error) =>
        reject(new RexError(`Could not reach the Rex socket ${socket}: ${error.message}`, 'connection')),
      );
    });
}

// --- What a server runs -----------------------------------------------------

/** A terminal's own account of itself, asked one terminal at a time. */
interface TerminalDetails {
  title?: string;
  titled?: boolean;
  process?: string;
  cwd?: string;
  status?: RexProgramStatus;
}

/** Most urgent first: a program waiting for the user outranks one that is busy. */
const STATE_RANK = ['blocked', 'error', 'working', 'done', 'idle'];

type StatusRecord = RexStatusRecord;

/** What a blocked program may say it waits for. */
const BLOCKED_KINDS = new Set(['permission', 'question', 'auth']);

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 300) : undefined;

/** The one status worth a line: the most urgent of what a terminal's programs report. */
export function mostUrgentStatus(records: readonly StatusRecord[] | null | undefined): RexProgramStatus | undefined {
  let best: RexProgramStatus | undefined;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const record of records ?? []) {
    const state = text(record.state);
    if (!state) continue;
    const known = STATE_RANK.indexOf(state);
    const rank = known < 0 ? STATE_RANK.length : known;
    if (rank >= bestRank) continue;
    bestRank = rank;
    const progress = typeof record.progress === 'number' && Number.isFinite(record.progress) ? record.progress : undefined;
    const kind = state === 'blocked' ? text(record.kind) : undefined;
    best = {
      state,
      ...(kind && BLOCKED_KINDS.has(kind) ? { kind } : {}),
      ...(text(record.effective_app) ?? text(record.app) ? { app: text(record.effective_app) ?? text(record.app) } : {}),
      ...(text(record.title) ? { title: text(record.title) } : {}),
      ...(text(record.msg) ? { message: text(record.msg) } : {}),
      ...(progress !== undefined ? { progress } : {}),
    };
  }
  return best;
}

function layoutOf(node: RexViewLayout | undefined, terminals: ReadonlySet<string>): RexLayout | undefined {
  if (!node) return undefined;
  if (node.split) {
    const first = layoutOf(node.split.before, terminals);
    const second = layoutOf(node.split.after, terminals);
    if (!first || !second) return first ?? second;
    const ratio = typeof node.split.ratio === 'number' && node.split.ratio > 0 && node.split.ratio < 1 ? node.split.ratio : 0.5;
    return { direction: node.split.direction === 'vertical' ? 'vertical' : 'horizontal', ratio, first, second };
  }
  return node.block_id && terminals.has(node.block_id) ? { terminal: node.block_id } : undefined;
}

/** The end of an id, which Rex names a window or a terminal by when it has no name: `Window 89abcdef`. */
const idTail = (id: string) => id.slice(-8).toLowerCase();

/**
 * Whether a window's label is one somebody gave it. Until then a window is
 * called `Window` and the end of its id, which tells a person nothing.
 */
export function windowNamed(window: Pick<RexViewWindow, 'window_id' | 'label'>): boolean {
  const label = window.label?.trim();
  return !!label && label.toLowerCase() !== `window ${idTail(window.window_id)}`;
}

/**
 * Whether a terminal's label is one somebody gave it. A new terminal is
 * called after its flavor, `shell`, and one whose name was taken away after
 * its id: `Block 89abcdef`.
 */
export function terminalNamed(block: Pick<RexViewBlock, 'block_id' | 'label' | 'flavor'>): boolean {
  const label = block.label?.trim().toLowerCase();
  if (!label || label === `block ${idTail(block.block_id)}`) return false;
  return label !== (block.flavor?.split('.').pop()?.toLowerCase() ?? 'shell');
}

/** A session as Muxus lists it, from the server's view of it and what its terminals say of themselves. */
export function sessionFromView(view: RexView, details: ReadonlyMap<string, TerminalDetails> = new Map()): RexSession {
  const windows: RexWindow[] = (view.windows ?? []).map((window) => {
    const terminals: RexTerminalInfo[] = [];
    for (const layer of window.layers ?? []) {
      for (const block of layer.blocks ?? []) {
        if (block.creator_name !== undefined && block.creator_name !== REX_TERMINAL) continue;
        terminals.push({
          id: block.block_id,
          label: block.label ?? 'terminal',
          ...(terminalNamed(block) ? { named: true } : {}),
          ...details.get(block.block_id),
        });
      }
    }
    const ids = new Set(terminals.map((terminal) => terminal.id));
    // The tiled layer is the window's own layout; floating layers sit above it.
    const tiled = (window.layers ?? []).find((layer) => layer.kind === undefined || layer.kind === 'tiled');
    const layout = layoutOf(tiled?.layout, ids);
    return {
      id: window.window_id,
      label: window.label ?? 'window',
      ...(windowNamed(window) ? { named: true } : {}),
      ...(window.focused_block_id && ids.has(window.focused_block_id) ? { focused: window.focused_block_id } : {}),
      terminals,
      ...(layout ? { layout } : {}),
    };
  });
  return {
    id: view.session_id,
    label: view.label ?? view.session_id,
    ...(view.active_window_id ? { activeWindow: view.active_window_id } : {}),
    windows,
  };
}

/** Details are asked for this many terminals; a server with more lists the rest by name only. */
const MAX_DETAILED_TERMINALS = 200;

async function terminalDetails(control: RexControl, sessionId: string, blockId: string): Promise<TerminalDetails> {
  const ask = <T>(method: string) => control.terminal<T>(sessionId, blockId, method).catch(() => undefined);
  const [title, process, status] = await Promise.all([
    ask<{ title?: string; owner?: RexTitleOwner | null }>('title'),
    ask<{ foreground?: RexProcess | null; child?: RexProcess | null }>('process'),
    ask<{ records?: StatusRecord[] | null }>('program_status'),
  ]);
  const program = process?.foreground ?? process?.child ?? undefined;
  const urgent = mostUrgentStatus(status?.records);
  const shown = plainTitle(title?.title);
  const called = programName(program);
  return {
    ...(shown ? { title: shown } : {}),
    ...(shown && titleByProgram(title?.owner) ? { titled: true } : {}),
    ...(called ? { process: called } : {}),
    ...(text(program?.cwd) ? { cwd: text(program?.cwd) } : {}),
    ...(urgent ? { status: urgent } : {}),
  };
}

/** Every session of a server with its windows and terminals. */
export async function readRexSessions(control: RexControl): Promise<RexSession[]> {
  const { sessions } = await control.request<{ sessions?: Array<{ session_id: string }> | null }>('session.list');
  const views = await Promise.all(
    (sessions ?? []).map((session) =>
      control.request<RexView>('session.view', { session_id: session.session_id }).catch(() => undefined),
    ),
  );
  const present = views.filter((view): view is RexView => !!view && typeof view.session_id === 'string');
  const details = new Map<string, TerminalDetails>();
  const wanted: Array<{ session: string; block: string }> = [];
  for (const view of present) {
    for (const window of sessionFromView(view).windows) {
      for (const terminal of window.terminals) wanted.push({ session: view.session_id, block: terminal.id });
    }
  }
  await Promise.all(
    wanted.slice(0, MAX_DETAILED_TERMINALS).map(async ({ session, block }) => {
      details.set(block, await terminalDetails(control, session, block));
    }),
  );
  return present.map((view) => sessionFromView(view, details));
}

// --- A connection kept for looking and for actions --------------------------

/** How long a connection nobody uses stays open, so a panel that reads every few seconds keeps one. */
const OBSERVER_IDLE_MS = 45_000;

interface Observer {
  control: Promise<RexControl>;
  timer?: NodeJS.Timeout;
}

/**
 * One control connection per server for reading what it runs and for acting
 * on it. It may use every session without attaching to any, so the server
 * does not count it among a session's clients.
 */
export class RexObservers {
  private readonly open = new Map<string, Observer>();

  constructor(private readonly client: RexClientInfo) {}

  /** Run `work` on the connection for `key`, opening it with `dial` when there is none. */
  async use<T>(key: string, dial: RexDial, work: (control: RexControl) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const control = await this.connection(key, dial);
      try {
        return await work(control);
      } catch (error) {
        // A connection that died while idle: once more on a new one.
        if (attempt === 0 && isRexError(error, 'connection')) {
          this.drop(key);
          continue;
        }
        throw error;
      }
    }
  }

  private connection(key: string, dial: RexDial): Promise<RexControl> {
    let observer = this.open.get(key);
    if (!observer) {
      const opening = (async () => {
        const control = await RexControl.open(dial, this.client);
        try {
          await control.request('session.attach_all', { event_scope: 'session' });
        } catch (error) {
          control.close();
          throw error;
        }
        control.onClose(() => {
          if (this.open.get(key)?.control === opening) this.drop(key);
        });
        return control;
      })();
      observer = { control: opening };
      this.open.set(key, observer);
      opening.catch(() => {
        if (this.open.get(key)?.control === opening) this.open.delete(key);
      });
    }
    clearTimeout(observer.timer);
    observer.timer = setTimeout(() => this.drop(key), OBSERVER_IDLE_MS);
    observer.timer.unref();
    return observer.control;
  }

  drop(key: string): void {
    const observer = this.open.get(key);
    if (!observer) return;
    this.open.delete(key);
    clearTimeout(observer.timer);
    observer.control.then(
      (control) => control.close(),
      () => undefined,
    );
  }

  /** Let go of every connection whose key starts with `prefix`. */
  dropHost(prefix: string): void {
    for (const key of this.open.keys()) if (key.startsWith(prefix)) this.drop(key);
  }

  close(): void {
    for (const key of this.open.keys()) this.drop(key);
  }
}

// --- Actions ----------------------------------------------------------------

const SHELL = { block: { flavor: REX_SHELL_FLAVOR } };

/**
 * A shell that starts in the folder the program of a terminal is in. The
 * server starts it in the home folder when that folder is gone, and so does
 * this when the terminal does not tell where its program is.
 */
async function shellWhere(control: RexControl, sessionId: string, blockId: string) {
  const process = await control
    .terminal<{ foreground?: RexProcess | null; child?: RexProcess | null }>(sessionId, blockId, 'process')
    .catch(() => undefined);
  const cwd = text(process?.foreground?.cwd) ?? text(process?.child?.cwd);
  return cwd ? { block: { flavor: REX_SHELL_FLAVOR, options: { cwd } } } : SHELL;
}

const done = (made?: EnvironmentActionResponse['made']): EnvironmentActionResponse => ({
  ok: true,
  output: '',
  ...(made ? { made } : {}),
});

async function sessionLabel(control: RexControl, sessionId: string): Promise<string | undefined> {
  const { sessions } = await control.request<{ sessions?: Array<{ session_id: string; label?: string }> | null }>(
    'session.list',
  );
  return (sessions ?? []).find((session) => session.session_id === sessionId)?.label;
}

/** Carry out one action on a running server. `start-server` is a command on the host, not a request. */
export async function runRexAction(control: RexControl, action: Exclude<RexAction, { action: 'start-server' }>): Promise<EnvironmentActionResponse> {
  try {
    switch (action.action) {
      case 'new-session': {
        const created = await control.request<{
          session_id: string;
          initial_windows?: Array<{ block_ids?: string[] | null }> | null;
        }>('session.create', {
          ...(action.name ? { label: action.name } : {}),
          initial_windows: [{ layout: SHELL }],
        });
        const name = action.name ?? (await sessionLabel(control, created.session_id).catch(() => undefined));
        return done({
          session: created.session_id,
          block: created.initial_windows?.[0]?.block_ids?.[0],
          ...(name ? { name } : {}),
        });
      }
      case 'new-window': {
        const created = await control.request<{ block_ids?: string[] | null }>('session.new_window', {
          session_id: action.session,
          layout: action.folderOf ? await shellWhere(control, action.session, action.folderOf) : SHELL,
        });
        return done({ session: action.session, block: created.block_ids?.[0] });
      }
      case 'split': {
        const created = await control.request<{ block_ids?: string[] | null }>('session.new_split', {
          session_id: action.session,
          anchor_id: action.block,
          // Rex calls a split horizontal when its terminals sit side by side.
          direction: action.direction === 'left' || action.direction === 'right' ? 'horizontal' : 'vertical',
          side: action.direction === 'left' || action.direction === 'up' ? 'before' : 'after',
          layout: await shellWhere(control, action.session, action.block),
        });
        return done({ session: action.session, block: created.block_ids?.[0] });
      }
      case 'rename-session':
        await control.request('session.set_label', { session_id: action.session, label: action.name });
        return done();
      case 'rename-window':
        await control.request('session.set_window_label', {
          session_id: action.session,
          window_id: action.window,
          label: action.name,
        });
        return done();
      case 'rename-terminal':
        await control.request('session.set_block_label', {
          session_id: action.session,
          block_id: action.block,
          label: action.name,
        });
        return done();
      case 'close-terminal':
        await control.request('block.close', { session_id: action.session, block_id: action.block });
        return done();
      case 'close-window':
        await control.request('session.close_window', { session_id: action.session, window_id: action.window });
        return done();
      case 'end-session':
        await control.request('session.destroy', { session_id: action.session });
        return done();
    }
  } catch (error) {
    if (isRexError(error, 'connection')) throw error;
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}

/** What the panel shows for a host that has Rex: its sessions, or that no server runs. */
export function rexEnvironment(status: RexServerStatus, sessions: RexSession[]): RexEnvironment {
  return {
    kind: 'rex',
    ...(status.version ? { version: status.version } : {}),
    running: status.running,
    sessions,
  };
}
