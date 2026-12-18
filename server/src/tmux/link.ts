import type { TerminalColors } from '@muxus/shared';
import type { TerminalEnding, TerminalTransport } from '../transports/terminal-transport.js';
import { TmuxControl, TmuxError, isTmuxError, tmuxCommand, type TmuxOpen } from './control.js';
import { fitLayout, layoutPanes, parseTmuxLayout, type TmuxLayout } from './layout.js';
import { tmuxAtLeast, type TmuxVersion } from './listing.js';
import { captureCommands, drawPane, paneStateCommand, parsePaneState } from './screen.js';
import { WindowNameFilter } from './window-name.js';

/** What a tmux server says of a session a tab is attached to, as it happens. */
export type TmuxTerminalNotice =
  /** The session has another name now. */
  | { type: 'renamed'; name: string }
  /** Something a list of the session shows changed: worth reading the host again. */
  | { type: 'changed' }
  /** The size tmux gives the pane, which may not be the one the window asked for. */
  | { type: 'size'; cols: number; rows: number }
  /** The folder the pane's program is in. tmux knows it, whether or not the shell reports one. */
  | { type: 'folder'; path: string };

/**
 * What a tab was attached to is no longer on the server, and the tab came
 * back without anybody asking, so nothing is started in its place. This is
 * how the tab's session ends, not a failure of the connection.
 */
export class TmuxGone extends Error {
  constructor(
    readonly what: 'session' | 'terminal',
    sessionName: string | undefined,
  ) {
    super(
      what === 'session'
        ? `The tmux session${sessionName ? ` ${sessionName}` : ''} has ended. Reconnecting starts it again.`
        : 'This terminal was closed on the tmux server. Reconnecting opens a new one.',
    );
    this.name = 'TmuxGone';
  }
}

/** Bytes of input one command carries, each as two hex digits. */
const INPUT_CHUNK_BYTES = 256;
/** Sizes asked for within this long are given to tmux as one request. */
const SIZE_SETTLE_MS = 15;
/** News of a session is passed on at most this often. */
const NEWS_MS = 300;
/** How often a screen is read again when a program changed screens while it was read. */
const DRAW_TRIES = 3;

/** What is watched of every pane, so a list hears of a new title or program without asking. */
const WATCHED = '#{pane_title}|#{pane_current_command}|#{pane_current_path}';
const SUBSCRIPTION = 'muxus';
/**
 * Watched once more on its own, for the tab that shows the pane: what tmux
 * then tells is the folder and nothing else, with no title beside it that may
 * hold the sign the parts are divided by.
 */
const FOLDER = '#{pane_current_path}';
const FOLDER_SUBSCRIPTION = 'muxus-folder';
/** `name $session @window index %pane : value`: how tmux tells of a pane whose watched value changed. */
const PANE_VALUE = /^(\S+) \$\d+ @\d+ \d+ (%\d+) : (.*)$/;
/** A folder's name is no longer than this to the window that follows it. */
const MAX_FOLDER_CHARS = 4096;

const LIST_FORMAT = ['window_id', 'pane_id', 'pane_dead', 'window_layout'].map((field) => `#{${field}}`).join('\t');

export interface TmuxLinkOptions {
  open: TmuxOpen;
  /** The session, by tmux's own id for it, such as `$3`. */
  session: string;
  version?: TmuxVersion;
  /**
   * Whether the session still runs, asked when the client was ended and tmux
   * did not say why: a session that ended and a client another one detached
   * look the same from here.
   */
  alive?: () => Promise<boolean>;
}

/**
 * One control client attached to one tmux session, shared by every tab that
 * shows a pane of it: tmux sends such a client what all panes of its session
 * print, and takes commands for any of them.
 */
export class TmuxLink {
  private readonly panes = new Map<string, Set<TmuxTerminal>>();
  /** What takes the window names out of each pane's output, which no tab can read. */
  private readonly names = new Map<string, WindowNameFilter>();
  /** The size each pane was last asked to have, by the tab resized last. */
  private readonly wanted = new Map<string, { cols: number; rows: number }>();
  private layouts = new Map<string, TmuxLayout>();
  private paneWindows = new Map<string, string>();
  private known = new Set<string>();
  /** What was last asked of tmux for a window, so the same is not asked twice. */
  private readonly asked = new Map<string, string>();
  private askedWhole: string | undefined;
  private holds = 0;
  private ended = false;
  private detaching = false;
  private sizeTimer: NodeJS.Timeout | undefined;
  private sizing: Promise<void> | undefined;
  private syncing: Promise<void> | undefined;
  private syncAgain = false;
  private newsTimer: NodeJS.Timeout | undefined;
  private inputs = 0;
  private drained: Array<() => void> = [];
  private readonly closeListeners = new Set<() => void>();
  name = '';

  private constructor(
    private readonly control: TmuxControl,
    private readonly options: TmuxLinkOptions,
  ) {}

  /** Attach a control client to a session. Fails as `not_found` when the session is not there. */
  static async open(options: TmuxLinkOptions): Promise<TmuxLink> {
    let stream;
    try {
      stream = await options.open(['tmux', '-u', '-C', 'attach-session', '-t', options.session]);
    } catch (error) {
      throw describeOpenFailure(error);
    }
    let link: TmuxLink;
    const control = new TmuxControl(stream, {
      output: (pane, data) => link?.output(pane, data),
      notification: (name, rest) => link?.notification(name, rest),
      closed: (exited, reason) => link?.clientClosed(exited, reason),
    });
    link = new TmuxLink(control, options);
    try {
      await control.ready;
      await link.start();
    } catch (error) {
      link.detaching = true;
      control.close();
      throw error;
    }
    return link;
  }

  get closed(): boolean {
    return this.ended;
  }

  /** Keep the link open while something is about to use it. */
  hold(): void {
    this.holds += 1;
  }

  release(): void {
    this.holds = Math.max(0, this.holds - 1);
    this.closeIfUnused();
  }

  onClose(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  private async start(): Promise<void> {
    const [name] = await this.control.commands([tmuxCommand('display-message', '-p', '#{session_name}')]);
    this.name = name?.[0] ?? '';
    await this.sync();
    // Not every tmux Muxus attaches to has it, and the lists are read every few seconds anyway.
    this.control
      .command(tmuxCommand('refresh-client', '-B', `${SUBSCRIPTION}:%*:${WATCHED}`))
      .catch(() => undefined);
    this.control
      .command(tmuxCommand('refresh-client', '-B', `${FOLDER_SUBSCRIPTION}:%*:${FOLDER}`))
      .catch(() => undefined);
  }

  /**
   * Every pane of every session of the server, in the given format. A client
   * that is attached anyway asks without a command having to be started.
   */
  list(format: string): Promise<string[]> {
    return this.control.command(tmuxCommand('list-panes', '-a', '-F', format));
  }

  // --- Panes ---------------------------------------------------------------

  /**
   * Attach to a pane: give it the window's size, as far as tmux lets this
   * client decide it, and draw its screen. Everything the pane prints from
   * then on follows.
   */
  async attachPane(
    pane: string,
    ids: { session: string; block: string },
    cols: number,
    rows: number,
  ): Promise<TmuxTerminal> {
    if (this.ended) throw new TmuxError('The tmux client is not connected.', 'connection');
    if (!this.known.has(pane)) throw new TmuxError(`can't find pane: ${pane}`, 'not_found');
    const terminal = new TmuxTerminal(this, pane, ids.session, ids.block, this.name || undefined);
    let attached = this.panes.get(pane);
    if (!attached) {
      attached = new Set();
      this.panes.set(pane, attached);
    }
    attached.add(terminal);
    // Where the pane is now: tmux tells of a folder only when it changes. Read
    // as the answer arrives, so that a change told right after it comes after it.
    this.control
      .commands([tmuxCommand('display-message', '-p', '-t', pane, FOLDER)], (blocks) =>
        terminal.folder(blocks[0]?.[0] ?? ''),
      )
      .catch(() => undefined);
    try {
      this.wanted.set(pane, { cols, rows });
      await this.applySizes();
      await this.draw(terminal);
    } catch (error) {
      this.detach(terminal);
      throw error;
    }
    return terminal;
  }

  /**
   * Read a pane's screen and hand it to a tab. Which commands read it depends
   * on whether a full-screen program has the screen, so that is asked first;
   * the reading itself is one line, state and screen together, and what the
   * pane prints after it is what the tab gets next.
   */
  private async draw(terminal: TmuxTerminal): Promise<void> {
    const pane = terminal.pane;
    for (let attempt = 0; attempt < DRAW_TRIES; attempt++) {
      const before = parsePaneState(await this.control.command(paneStateCommand(pane)));
      if (!before) throw new TmuxError('tmux did not describe the pane.', 'command');
      let drawn = false;
      await this.control.commands([paneStateCommand(pane), ...captureCommands(pane, before)], (blocks) => {
        const state = parsePaneState(blocks[0] ?? []);
        if (!state) return;
        // The commands were chosen for the screen the pane showed a moment ago.
        if (!!state.alternate_on !== !!before.alternate_on) return;
        if (state.alternate_on && state.history_size > 0 !== before.history_size > 0) return;
        // What the pane prints next carries on from what tmux holds of an unfinished sequence.
        const names = this.nameFilter(pane);
        terminal.drawn(
          drawPane(state, blocks.slice(1), (pending) => names.resume(pending)),
          state.pane_width,
          state.pane_height,
        );
        drawn = true;
      });
      if (drawn) return;
    }
    throw new TmuxError('The pane kept changing screens while it was read.', 'command');
  }

  /** A tab lets go of its pane. The last one to leave detaches the client. */
  detach(terminal: TmuxTerminal): void {
    const attached = this.panes.get(terminal.pane);
    if (!attached?.delete(terminal)) return;
    if (attached.size === 0) {
      this.panes.delete(terminal.pane);
      this.names.delete(terminal.pane);
      this.wanted.delete(terminal.pane);
    }
    this.closeIfUnused();
  }

  private closeIfUnused(): void {
    if (this.ended || this.holds > 0 || this.panes.size > 0) return;
    this.detaching = true;
    this.control.close();
  }

  private output(pane: string, data: Buffer): void {
    const attached = this.panes.get(pane);
    if (!attached) return;
    const shown = this.nameFilter(pane).push(data);
    if (shown.length === 0) return;
    for (const terminal of attached) terminal.output(shown);
  }

  private nameFilter(pane: string): WindowNameFilter {
    let filter = this.names.get(pane);
    if (!filter) {
      filter = new WindowNameFilter();
      this.names.set(pane, filter);
    }
    return filter;
  }

  // --- Input ---------------------------------------------------------------

  /** Type bytes into a pane, as they are. */
  send(pane: string, data: Buffer): void {
    if (this.ended) return;
    for (let offset = 0; offset < data.length; offset += INPUT_CHUNK_BYTES) {
      const chunk = data.subarray(offset, offset + INPUT_CHUNK_BYTES);
      const keys = Array.from(chunk, (byte) => byte.toString(16).padStart(2, '0'));
      this.inputs += 1;
      this.control
        .command(tmuxCommand('send-keys', '-H', '-t', pane, ...keys))
        .catch((error: unknown) => {
          // The pane is gone: the tabs that show it are told once that is confirmed.
          if (isTmuxError(error, 'not_found')) this.scheduleSync();
        })
        .finally(() => {
          this.inputs -= 1;
          if (this.inputs === 0) for (const resolve of this.drained.splice(0)) resolve();
        });
    }
  }

  drain(): Promise<void> {
    if (this.ended || this.inputs === 0) return Promise.resolve();
    return new Promise((resolve) => this.drained.push(resolve));
  }

  pause(): void {
    this.control.pause();
  }

  resume(): void {
    this.control.resume();
  }

  /**
   * Tell tmux the colors a pane is drawn in, for programs that ask their
   * terminal for them. tmux takes such an answer from a control client since
   * 3.5; an older one answers with what it has, which is nothing.
   */
  colors(pane: string, colors: TerminalColors): void {
    if (this.ended || !this.options.version || !tmuxAtLeast(this.options.version, 3, 5)) return;
    const report = (code: number, color: string | undefined): string | undefined => {
      const parts = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color ?? '');
      if (!parts) return undefined;
      const [, red, green, blue] = parts;
      // In double quotes tmux reads `\033` as the escape character and `\\` as a backslash.
      return `refresh-client -r "${pane}:\\033]${code};rgb:${red}${red}/${green}${green}/${blue}${blue}\\033\\\\"`;
    };
    for (const line of [report(10, colors.foreground), report(11, colors.background)]) {
      if (line) this.control.command(line).catch(() => undefined);
    }
  }

  // --- Sizes ---------------------------------------------------------------

  /** A tab's pane was resized: its pane on the server should follow. */
  want(pane: string, cols: number, rows: number): void {
    if (this.ended || !this.panes.has(pane)) return;
    const previous = this.wanted.get(pane);
    if (previous?.cols === cols && previous.rows === rows) return;
    this.wanted.set(pane, { cols, rows });
    clearTimeout(this.sizeTimer);
    this.sizeTimer = setTimeout(() => void this.applySizes().catch(() => undefined), SIZE_SETTLE_MS);
    this.sizeTimer.unref();
  }

  /**
   * Ask tmux for the sizes the tabs want. The panes of one window share its
   * space: they are fitted together so that none is larger than its tab. And
   * a window takes the size of the client that was typed into last, so with
   * another client on the session tmux may not follow. What tmux then gives
   * each pane is told to its tabs, which draw at that size.
   */
  private applySizes(): Promise<void> {
    clearTimeout(this.sizeTimer);
    this.sizeTimer = undefined;
    const run = async (): Promise<void> => {
      const lines: string[] = [];
      const perWindow = tmuxAtLeast(this.options.version, 3, 3);
      const windows: Array<{ cols: number; rows: number }> = [];
      for (const [window, layout] of this.layouts) {
        const panes = layoutPanes(layout).filter(({ pane }) => this.wanted.has(pane));
        if (panes.length === 0) continue;
        const size = fitLayout(layout, this.wanted);
        windows.push(size);
        const resized = layoutPanes(layout).length > 1 ? panes : [];
        const signature = `${perWindow ? `${size.cols}x${size.rows}` : ''} ${resized
          .map(({ pane }) => `${pane}=${size.panes.get(pane)!.cols}x${size.panes.get(pane)!.rows}`)
          .join(' ')}`;
        if (this.asked.get(window) === signature) continue;
        this.asked.set(window, signature);
        if (perWindow) lines.push(tmuxCommand('refresh-client', '-C', `${window}:${size.cols}x${size.rows}`));
        // Panes that share a window: each is given its place in it, in reading order,
        // so that the border a pane moves is the one towards those still to come.
        for (const { pane, cols, rows } of resized) {
          const fitted = size.panes.get(pane)!;
          if (fitted.cols !== cols) lines.push(tmuxCommand('resize-pane', '-t', pane, '-x', String(fitted.cols)));
          if (fitted.rows !== rows) lines.push(tmuxCommand('resize-pane', '-t', pane, '-y', String(fitted.rows)));
        }
      }
      if (!perWindow && windows.length > 0) {
        // Before tmux 3.3 a client has one size for all its windows: the largest every tab has room for.
        const cols = Math.min(...windows.map((size) => size.cols));
        const rows = Math.min(...windows.map((size) => size.rows));
        if (this.askedWhole !== `${cols}x${rows}`) {
          this.askedWhole = `${cols}x${rows}`;
          lines.unshift(tmuxCommand('refresh-client', '-C', `${cols}x${rows}`));
        }
      }
      // A command tmux refuses, such as a pane that is too small to shrink, leaves the rest as it is.
      for (const line of lines) await this.control.command(line).catch(() => undefined);
      await this.sync(true);
    };
    const next = (this.sizing ?? Promise.resolve()).then(run, run);
    const tracked = next.finally(() => {
      if (this.sizing === tracked) this.sizing = undefined;
    });
    tracked.catch(() => undefined);
    this.sizing = tracked;
    return next;
  }

  // --- Following the session -------------------------------------------------

  private scheduleSync(): void {
    void this.sync().catch(() => undefined);
  }

  /**
   * Read which panes the session has and how its windows are divided. A tab
   * whose pane is gone ends, and each tab hears the size of its pane, when it
   * changed or when `tell` asks for it.
   */
  private sync(tell = false): Promise<void> {
    if (this.syncing) {
      this.syncAgain = true;
      const pending = this.syncing;
      return tell ? pending.then(() => this.sync(true)) : pending;
    }
    const run = async (): Promise<void> => {
      do {
        this.syncAgain = false;
        const lines = await this.control.command(tmuxCommand('list-panes', '-s', '-F', LIST_FORMAT));
        this.read(lines, tell);
      } while (this.syncAgain && !this.ended);
    };
    this.syncing = run().finally(() => {
      this.syncing = undefined;
    });
    return this.syncing;
  }

  private read(lines: readonly string[], tell: boolean): void {
    const layouts = new Map<string, TmuxLayout>();
    const paneWindows = new Map<string, string>();
    const known = new Set<string>();
    for (const line of lines) {
      const [window, pane, dead, layout] = line.split('\t');
      if (!window || !pane || dead === '1') continue;
      known.add(pane);
      paneWindows.set(pane, window);
      if (!layouts.has(window)) {
        const parsed = parseTmuxLayout(layout ?? '');
        if (parsed) layouts.set(window, parsed);
      }
    }
    const structure = (panes: ReadonlySet<string>) => [...panes].sort().join(' ');
    const changed = structure(known) !== structure(this.known);
    const sizes = new Map<string, { cols: number; rows: number }>();
    for (const layout of layouts.values()) {
      for (const { pane, cols, rows } of layoutPanes(layout)) sizes.set(pane, { cols, rows });
    }
    this.layouts = layouts;
    this.paneWindows = paneWindows;
    this.known = known;
    for (const window of this.asked.keys()) if (!layouts.has(window)) this.asked.delete(window);
    for (const [pane, attached] of this.panes) {
      if (!known.has(pane)) {
        for (const terminal of attached) terminal.finish({ reason: 'completed' });
        continue;
      }
      const size = sizes.get(pane);
      if (size) for (const terminal of attached) terminal.sized(size.cols, size.rows, tell);
    }
    if (changed) this.news();
  }

  private notification(name: string, rest: string): void {
    switch (name) {
      case 'session-renamed': {
        // `$3 name` from most versions, the name alone from some.
        const own = /^(\$\d+) (.*)$/.exec(rest);
        if (own && own[1] !== this.options.session) return;
        const renamed = own ? own[2]! : rest;
        if (!renamed || renamed === this.name) return;
        this.name = renamed;
        for (const terminal of this.terminals()) terminal.renamed(renamed);
        return;
      }
      case 'session-changed': {
        // The session ended and tmux moved this client to another one: not what the tabs show.
        const session = rest.split(' ')[0];
        if (session && session !== this.options.session) this.end({ reason: 'completed', message: SESSION_ENDED });
        return;
      }
      case 'layout-change':
      case 'window-add':
      case 'window-close':
      case 'unlinked-window-close':
        this.scheduleSync();
        return;
      case 'subscription-changed': {
        const told = PANE_VALUE.exec(rest);
        if (told?.[1] === FOLDER_SUBSCRIPTION) {
          // The lists hear of the folder through what is watched for them.
          for (const terminal of this.panes.get(told[2]!) ?? []) terminal.folder(told[3]!);
          return;
        }
        this.news();
        return;
      }
      case 'window-renamed':
      case 'sessions-changed':
        this.news();
        return;
      default:
    }
  }

  /** Tell the tabs that the lists are worth reading again, once for a burst of changes. */
  private news(): void {
    if (this.newsTimer || this.ended) return;
    this.newsTimer = setTimeout(() => {
      this.newsTimer = undefined;
      const first = this.terminals()[0];
      // One tab passes it on: the lists are read once however many tabs a session has.
      first?.changed();
    }, NEWS_MS);
    this.newsTimer.unref();
  }

  private terminals(): TmuxTerminal[] {
    return [...this.panes.values()].flatMap((attached) => [...attached]);
  }

  // --- Ending --------------------------------------------------------------

  private clientClosed(exited: boolean, reason: string | undefined): void {
    if (this.ended) return;
    if (this.detaching || this.panes.size === 0) {
      this.end(undefined);
      return;
    }
    if (!exited) {
      this.end({ reason: 'disconnected', message: reason ?? 'The connection to tmux closed.' });
      return;
    }
    if (reason && /server exited/i.test(reason)) {
      this.end({ reason: 'completed', message: 'The tmux server has exited.' });
      return;
    }
    // tmux ended the client: its session is over, or another client detached this one.
    const alive = this.options.alive ? this.options.alive().catch(() => undefined) : Promise.resolve(undefined);
    this.ended = true;
    void alive.then((running) => {
      this.ended = false;
      if (running === false) this.end({ reason: 'completed', message: SESSION_ENDED });
      else {
        this.end({
          reason: 'disconnected',
          message: reason ? `tmux detached this window: ${reason}.` : 'tmux detached this window.',
        });
      }
    });
  }

  private end(ending: TerminalEnding | undefined): void {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.sizeTimer);
    clearTimeout(this.newsTimer);
    const terminals = this.terminals();
    this.panes.clear();
    this.wanted.clear();
    for (const terminal of terminals) terminal.finish(ending);
    for (const resolve of this.drained.splice(0)) resolve();
    if (!this.control.closed) this.control.close();
    for (const listener of this.closeListeners) listener();
    this.closeListeners.clear();
  }

  /** The connection underneath is gone, for a reason the caller knows better. */
  lost(message: string): void {
    this.end({ reason: 'disconnected', message });
  }
}

const SESSION_ENDED = 'The tmux session has ended.';

/** The reasons a control client could not be started, in words that say what to do about them. */
function describeOpenFailure(error: unknown): Error {
  if (error instanceof TmuxError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new TmuxError(
    /open fail|prohibited|resource shortage|channel/i.test(message)
      ? `The SSH server did not open another channel for tmux (${message}). It allows a limited number per connection (MaxSessions in sshd_config).`
      : `Could not start a tmux client: ${message}`,
    'connection',
  );
}

/**
 * A pane of a tmux session as a byte transport: what a window types goes to
 * the pane as keys, and what the pane prints comes back from the control
 * client its session's tabs share.
 */
export class TmuxTerminal implements TerminalTransport {
  private readonly dataListeners = new Set<(data: Buffer) => void>();
  private readonly closeListeners = new Set<() => void>();
  private readonly errorListeners = new Set<(error: Error) => void>();
  private readonly noticeListeners = new Set<(notice: TmuxTerminalNotice) => void>();
  /** Output and notices from before anybody listened. */
  private outbox: Buffer[] = [];
  private notices: TmuxTerminalNotice[] = [];
  /** Until the screen has been drawn, what the pane prints is part of the screen that will be. */
  private live = false;
  private closed = false;
  private paused = false;
  private end: TerminalEnding | undefined;
  private size: { cols: number; rows: number } | undefined;
  private path: string | undefined;

  constructor(
    private readonly link: TmuxLink,
    /** tmux's own id of the pane, such as `%7`. */
    readonly pane: string,
    readonly sessionId: string,
    readonly blockId: string,
    public sessionName: string | undefined,
  ) {}

  // --- What the link tells it ------------------------------------------------

  output(data: Buffer): void {
    if (this.live) this.emit(data);
  }

  /** The screen as read just now; from here on the pane's output follows it. */
  drawn(screen: Buffer, cols: number, rows: number): void {
    if (this.closed) return;
    this.sized(cols, rows, true);
    this.emit(screen);
    this.live = true;
  }

  sized(cols: number, rows: number, tell = false): void {
    if (this.closed) return;
    if (!tell && this.size?.cols === cols && this.size.rows === rows) return;
    this.size = { cols, rows };
    this.notice({ type: 'size', cols, rows });
  }

  /** The folder the pane's program is in. tmux names none where it cannot tell, and the last one stands. */
  folder(path: string): void {
    if (this.closed || path === this.path) return;
    if (!path.startsWith('/') || path.length > MAX_FOLDER_CHARS) return;
    this.path = path;
    this.notice({ type: 'folder', path });
  }

  renamed(name: string): void {
    this.sessionName = name;
    this.notice({ type: 'renamed', name });
  }

  changed(): void {
    this.notice({ type: 'changed' });
  }

  // --- TerminalTransport ---------------------------------------------------

  write(data: Buffer): void {
    if (this.closed || data.length === 0) return;
    this.link.send(this.pane, data);
  }

  drain(): Promise<void> {
    return this.closed ? Promise.resolve() : this.link.drain();
  }

  resize(cols: number, rows: number): void {
    if (!this.closed) this.link.want(this.pane, cols, rows);
  }

  setColors(colors: TerminalColors): void {
    if (!this.closed) this.link.colors(this.pane, colors);
  }

  sendBreak(): Promise<void> {
    return Promise.reject(new Error('BREAK is not available in a tmux pane.'));
  }

  pause(): void {
    if (this.paused || this.closed) return;
    this.paused = true;
    this.link.pause();
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.link.resume();
  }

  /** Detach: the pane and its program keep running on the server. */
  close(): void {
    this.finish(undefined);
  }

  lost(message: string): void {
    this.finish({ reason: 'disconnected', message });
  }

  onData(listener: (data: Buffer) => void): () => void {
    this.dataListeners.add(listener);
    if (this.outbox.length > 0) {
      const waiting = this.outbox;
      this.outbox = [];
      for (const chunk of waiting) listener(chunk);
    }
    return () => this.dataListeners.delete(listener);
  }

  onClose(listener: () => void): () => void {
    if (this.closed) {
      // Ended before anybody listened, as a program that exits while its tab attaches does.
      let wanted = true;
      queueMicrotask(() => {
        if (wanted) listener();
      });
      return () => {
        wanted = false;
      };
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  onNotice(listener: (notice: TmuxTerminalNotice) => void): () => void {
    this.noticeListeners.add(listener);
    if (this.notices.length > 0) {
      const waiting = this.notices;
      this.notices = [];
      for (const notice of waiting) listener(notice);
    }
    return () => this.noticeListeners.delete(listener);
  }

  ending(): TerminalEnding | undefined {
    return this.end;
  }

  finish(end: TerminalEnding | undefined): void {
    if (this.closed) return;
    this.closed = true;
    this.end = end;
    if (this.paused) {
      this.paused = false;
      this.link.resume();
    }
    this.link.detach(this);
    const listeners = [...this.closeListeners];
    this.dataListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
    this.noticeListeners.clear();
    for (const listener of listeners) listener();
  }

  private emit(data: Buffer): void {
    if (this.closed || data.length === 0) return;
    if (this.dataListeners.size === 0) {
      this.outbox.push(data);
      return;
    }
    for (const listener of this.dataListeners) listener(data);
  }

  private notice(notice: TmuxTerminalNotice): void {
    if (this.closed) return;
    if (this.noticeListeners.size === 0) {
      // Only the newest size and folder matter to a listener that arrives later.
      if (notice.type === 'size' || notice.type === 'folder') {
        this.notices = this.notices.filter((held) => held.type !== notice.type);
      }
      this.notices.push(notice);
      return;
    }
    for (const listener of this.noticeListeners) listener(notice);
  }
}
