import { StringDecoder } from 'node:string_decoder';
import type { TerminalColors } from '@muxus/shared';
import type { TerminalEnding, TerminalTransport } from '../transports/terminal-transport.js';
import { RexControl } from './control.js';
import { RexDataStream } from './data-stream.js';
import { plainTitle, programName, titleByProgram, type RexProcess, type RexTitleOwner } from './names.js';
import { liveStatusReports, type RexStatusRecord } from './program-status.js';
import {
  DATA_CLOSE_BLOCK_CLOSED,
  REX_DATA_PROTOCOL,
  REX_OPEN_URL_ACTION,
  REX_SHELL_FLAVOR,
  RexError,
  isRexError,
  viewTerminals,
  type RexClientInfo,
  type RexClientRequest,
  type RexDial,
  type RexSessionEvent,
  type RexStreamMessage,
  type RexView,
} from './protocol.js';

/** How long a terminal must stay silent after its screen was read for the reading to count as current. */
const SETTLE_MS = 60;
/** A terminal that never falls silent is drawn from the last reading after this many. */
const SCREEN_READINGS = 4;
/** One part of a screen reading; the server's limit for a reply is 960 KiB. */
const SCREEN_PAGE_BYTES = 512 * 1024;
/** Scrollback beyond this is left on the server: the newest end of it is what a window shows. */
const SCREEN_TAIL_BYTES = 3 * 1024 * 1024;
/** Input larger than this goes out in several requests, each well under the server's message limit. */
const INPUT_CHUNK_CHARS = 64 * 1024;
/** A full reset: the screen, the scrollback and every mode, before the server's rendering draws them anew. */
const RESET = '\x1bc';

/**
 * What the rendering restores besides the cells. The palette is left out:
 * the window keeps its own colors.
 */
const SCREEN_EXTRAS = {
  extra_charsets: true,
  extra_cursor: true,
  extra_hyperlink: true,
  extra_keyboard: true,
  extra_kitty_keyboard: true,
  extra_modes: true,
  extra_protection: true,
  extra_pwd: true,
  extra_scrolling_region: true,
  extra_style: true,
  extra_tabstops: true,
} as const;

/** Leaving the alternate screen: `CSI ? … l` naming mode 47, 1047 or 1049. */
// oxlint-disable-next-line no-control-regex
const LEAVES_ALTERNATE_SCREEN = /\x1b\[\?(?:\d+;)*(?:1049|1047|47)(?:;\d+)*l/;
// oxlint-disable-next-line no-control-regex
const ENTERS_ALTERNATE_SCREEN = /\x1b\[\?(?:\d+;)*(?:1049|1047|47)(?:;\d+)*h/;
/** The longest such sequence worth looking for across two chunks. */
const SEQUENCE_CARRY = 32;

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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

/** How long a terminal whose program ended waits for the server to take it out of its session. */
const EXIT_TIDY_MS = 500;
/** How long the stream has to say how a program ended once the server reports its terminal closed. */
const EXIT_WORD_MS = 250;
/** Changes that follow one another faster than this are told as one. */
const CHANGE_GAP_MS = 250;
/** A link longer than this is not one a person can judge before it opens. */
const MAX_OPEN_URL_CHARS = 2048;
/** How long a link is remembered for the window's answer. The server stops waiting for one before that. */
const OPEN_ANSWER_MS = 30_000;

/** How a terminal ends that the server closed without a program's exit to tell of. */
const TERMINAL_GONE: TerminalEnding = { reason: 'completed', message: 'The terminal was closed on the Rex server.' };

/** What a terminal's server tells the window that shows it, between attaches. */
export type RexTerminalNotice =
  /** The session has another name: a person renamed it, or a program in it did. */
  | { type: 'renamed'; name: string }
  /**
   * Something the lists show of the session changed: a name, a window, a
   * terminal's title or program, what a program reports.
   */
  | { type: 'changed' }
  /**
   * A program asked for a link to be opened where the person sits, with
   * `rex open` or through `$BROWSER`. It waits for {@link RexTerminal.answerOpen}.
   */
  | { type: 'open'; id: string; url: string };

/** What of a terminal's own events shows in a list, by the event's name. */
function shownOf(name: string, fields: Record<string, unknown>): string | undefined {
  switch (name) {
    case 'title_changed': {
      // As a list shows it: a spinner that turns ahead of a title is no other title.
      const owner = fields.owner as RexTitleOwner | null | undefined;
      return `${plainTitle(fields.title) ?? ''}\n${titleByProgram(owner) ? 'program' : ''}`;
    }
    case 'pwd_changed':
      return typeof fields.pwd === 'string' ? fields.pwd : '';
    case 'process_changed': {
      const foreground = fields.foreground as RexProcess | null | undefined;
      return `${programName(foreground) ?? ''}\n${typeof foreground?.cwd === 'string' ? foreground.cwd : ''}`;
    }
    default:
      return undefined;
  }
}

/** Where a terminal's reports are filed among what it last showed, by the report's id. */
const STATUS_KEY = 'status:';

/**
 * What a program's report says apart from how far along it is. Progress alone
 * is no news: a list that is on screen reads it at its own pace.
 */
function statusShown(record: unknown): string {
  const fields = record && typeof record === 'object' ? (record as Record<string, unknown>) : {};
  return ['state', 'kind', 'effective_app', 'app', 'title', 'msg']
    .map((field) => (typeof fields[field] === 'string' ? fields[field] : ''))
    .join('\n');
}

/** The terminal a session shows first: the focused one of its active window. */
export function focusedTerminal(view: RexView): string | undefined {
  const terminals = viewTerminals(view);
  const ids = new Set(terminals.map(({ block }) => block.block_id));
  const windows = view.windows ?? [];
  const active = windows.find((window) => window.window_id === view.active_window_id) ?? windows[0];
  if (active?.focused_block_id && ids.has(active.focused_block_id)) return active.focused_block_id;
  const inActive = terminals.find(({ window }) => window.window_id === active?.window_id);
  return (inActive ?? terminals[0])?.block.block_id;
}

/**
 * A terminal on a Rex server as a byte transport: what a window types goes
 * out as write requests, and the terminal's output comes in on a data
 * connection of its own.
 *
 * The output stream opens with a snapshot in a format made for Ghostty. The
 * transport steps over it and draws the screen from the server's rendering as
 * escape sequences instead, once the terminal has been silent for a moment,
 * so that the rendering and the output that follows it fit together.
 */
export class RexTerminal implements TerminalTransport {
  private readonly dataListeners = new Set<(data: Buffer) => void>();
  private readonly closeListeners = new Set<() => void>();
  private readonly errorListeners = new Set<(error: Error) => void>();
  /** Output from before anybody listened. */
  private outbox: Buffer[] = [];
  private stream: RexDataStream | undefined;
  private end: TerminalEnding | undefined;
  /** How the program ended, from when it did until the terminal is let go. */
  private exit: TerminalEnding | undefined;
  private closed = false;
  private paused = false;

  // Drawing the screen: output is held back while a reading is under way.
  private drawing = false;
  private held: Buffer[] = [];
  /** Bytes of program output seen on the current stream. */
  private seen = 0;
  /** The screen was drawn while a full-screen program had it; the screen behind is drawn when it leaves. */
  private behindAlternate = false;
  private carry = '';
  private restarts = 0;

  // Input goes out one request at a time: the server runs writes side by side.
  private readonly decoder = new StringDecoder('utf8');
  private input = '';
  private sending = false;
  private drained: Array<() => void> = [];

  // The size this window wants, and the one the terminal has.
  private wanted: { cols: number; rows: number };
  private actual: { cols: number; rows: number } | undefined;
  private sizing: Promise<void> | undefined;
  private sizeStale = false;

  // The window's colors, sent one request at a time with the newest winning.
  private colors: TerminalColors | undefined;
  private coloring = false;

  // What the server says of the session while the window is attached.
  private readonly noticeListeners = new Set<(notice: RexTerminalNotice) => void>();
  private name: string | undefined;
  /** What each terminal of the session last showed in a list, by the event that said so. */
  private readonly shown = new Map<string, Map<string, string>>();
  private changeTimer: NodeJS.Timeout | undefined;
  private goneTimer: NodeJS.Timeout | undefined;
  private changeWaiting = false;
  /** Links the window was asked to open and has not answered for yet. */
  private readonly opening = new Map<string, NodeJS.Timeout>();

  private constructor(
    private readonly control: RexControl,
    private readonly dial: RexDial,
    readonly sessionId: string,
    readonly blockId: string,
    cols: number,
    rows: number,
    sessionName?: string,
  ) {
    this.wanted = { cols, rows };
    this.name = sessionName;
    control.onClose((reason) => this.finish({ reason: 'disconnected', message: reason }));
    control.onEvent((event) => {
      if (event.sessionId === sessionId) this.sessionEvent(event);
    });
    control.onClientRequest((request) => this.asked(request));
  }

  /** What the session is called, for a tab that has to ask for it by name later. */
  get sessionName(): string | undefined {
    return this.name;
  }

  /** Attach to a terminal of a session and draw its screen. */
  static async attach(options: RexTerminalOptions): Promise<RexTerminal> {
    const control = await RexControl.open(options.dial, options.client);
    try {
      const exclusive = options.exclusive ?? (<T>(work: () => Promise<T>) => work());
      const { sessionId, sessionName, blockId } = await exclusive(() => findTerminal(control, options));
      const terminal = new RexTerminal(
        control,
        options.dial,
        sessionId,
        blockId,
        options.cols,
        options.rows,
        sessionName,
      );
      await terminal.start();
      return terminal;
    } catch (error) {
      control.close();
      throw error instanceof RexGone ? error : describeFailure(error);
    }
  }

  private async start(): Promise<void> {
    await this.claimSize();
    this.drawing = true;
    await this.openStream();
    await this.draw();
  }

  // --- TerminalTransport ---------------------------------------------------

  write(data: Buffer): void {
    if (this.closed) return;
    this.input += this.decoder.write(data);
    this.pump();
  }

  drain(): Promise<void> {
    if (this.closed || (!this.sending && this.input === '')) return Promise.resolve();
    return new Promise((resolve) => this.drained.push(resolve));
  }

  resize(cols: number, rows: number): void {
    if (this.closed) return;
    this.wanted = { cols, rows };
    void this.claimSize().catch(() => undefined);
  }

  /**
   * Tell the server the colors this window draws in. The server answers a
   * program that asks for the foreground or background color, and without
   * these it has no answer to give. Like the size they are the owner's, so
   * they take effect while this window holds the terminal.
   */
  setColors(colors: TerminalColors): void {
    if (this.closed) return;
    this.colors = colors;
    if (this.coloring) return;
    this.coloring = true;
    void (async () => {
      try {
        while (this.colors && !this.closed) {
          const next = this.colors;
          this.colors = undefined;
          await this.control.terminal(this.sessionId, this.blockId, 'set_theme', {
            foreground: next.foreground ?? '',
            background: next.background ?? '',
            cursor: next.cursor ?? '',
            palette: (next.palette ?? []).map((entry) => `${entry.index}=${entry.color}`),
          });
        }
      } catch {
        // Colors are a courtesy to the programs inside; the terminal works without them.
      } finally {
        this.coloring = false;
      }
    })();
  }

  sendBreak(): Promise<void> {
    return Promise.reject(new Error('BREAK is not available in a Rex terminal.'));
  }

  pause(): void {
    this.paused = true;
    this.stream?.pause();
  }

  resume(): void {
    this.paused = false;
    this.stream?.resume();
  }

  /** Detach: the terminal and its program keep running on the server. */
  close(): void {
    this.finish(undefined);
  }

  /** The connection underneath is gone, for a reason the caller knows better. */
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

  ending(): TerminalEnding | undefined {
    return this.end;
  }

  // --- What the server says meanwhile --------------------------------------

  /** Hear what the server says of the session while this window is attached. */
  onNotice(listener: (notice: RexTerminalNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  }

  /** Tell the program that asked for a link what became of it. */
  answerOpen(id: string, outcome: { ok: true } | { ok: false; message?: string }): void {
    const waiting = this.opening.get(id);
    if (!waiting) return;
    clearTimeout(waiting);
    this.opening.delete(id);
    this.control.reply(
      id,
      outcome.ok
        ? { result: null }
        : { error: { code: 'refused', message: outcome.message || 'Muxus did not open the link.' } },
    );
  }

  private notify(notice: RexTerminalNotice): void {
    for (const listener of this.noticeListeners) listener(notice);
  }

  private sessionEvent(event: RexSessionEvent): void {
    const payload = event.payload;
    switch (event.type) {
      case 'block_closed':
        if (payload.block_id === this.blockId) {
          this.blockClosed();
          return;
        }
        if (typeof payload.block_id === 'string') this.shown.delete(payload.block_id);
        this.changed();
        return;
      case 'session_label_changed': {
        const label = payload.label;
        if (typeof label === 'string' && label !== '' && label !== this.name) {
          this.name = label;
          this.notify({ type: 'renamed', name: label });
        }
        this.changed();
        return;
      }
      case 'session_view_changed':
      case 'window_label_changed':
      case 'window_created':
      case 'window_closed':
      case 'block_created':
      case 'active_window_changed':
        this.changed();
        return;
      case 'block_event':
        this.blockEvent(payload);
        return;
    }
  }

  /**
   * The server took the terminal out of its session. When that is because its
   * program ended, how it ended is what the tab says, and that comes over the
   * stream: a connection of its own, so either may be first. The stream gets
   * a moment to say it, and ends the wait itself when it closes.
   */
  private blockClosed(): void {
    if (this.exit || !this.stream) {
      this.finish(this.exit ?? TERMINAL_GONE);
      return;
    }
    this.goneTimer ??= setTimeout(() => this.finish(this.exit ?? TERMINAL_GONE), EXIT_WORD_MS);
  }

  /** An event of one of the session's terminals: news when it changes what a list says of the terminal. */
  private blockEvent(payload: Record<string, unknown>): void {
    const blockId = payload.block_id;
    const name = payload.name;
    if (typeof blockId !== 'string' || typeof name !== 'string') return;
    const given = payload.payload;
    const fields = given && typeof given === 'object' ? (given as Record<string, unknown>) : {};
    let known = this.shown.get(blockId);
    if (!known) this.shown.set(blockId, (known = new Map()));
    if (name === 'program_status_removed') {
      for (const key of known.keys()) if (key.startsWith(STATUS_KEY)) known.delete(key);
      this.changed();
      return;
    }
    // A report is filed under its id, the rest under the event that said it.
    const key = name === 'program_status_changed' ? `${STATUS_KEY}${typeof fields.id === 'string' ? fields.id : ''}` : name;
    const shown = name === 'program_status_changed' ? statusShown(fields.record) : shownOf(name, fields);
    if (shown === undefined) return;
    // A shell sets its title before every prompt, mostly to what it was, and a
    // program that counts its progress up reports many times a second.
    if (known.get(key) === shown) return;
    known.set(key, shown);
    this.changed();
  }

  /** Say that something changed: at once, and once more for whatever follows within a moment. */
  private changed(): void {
    if (this.closed) return;
    if (this.changeTimer) {
      this.changeWaiting = true;
      return;
    }
    this.notify({ type: 'changed' });
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined;
      if (!this.changeWaiting) return;
      this.changeWaiting = false;
      this.changed();
    }, CHANGE_GAP_MS);
    this.changeTimer.unref();
  }

  /** A request the server passed on. Opening a link is the one a window can do. */
  private asked(request: RexClientRequest): boolean {
    if (request.kind !== 'perform' || request.action !== REX_OPEN_URL_ACTION) return false;
    if (this.closed || this.noticeListeners.size === 0) return false;
    const url = request.args.url;
    if (typeof url !== 'string' || url === '' || url.length > MAX_OPEN_URL_CHARS) {
      this.control.reply(request.callId, {
        error: { code: 'refused', message: 'Muxus was asked to open a link it cannot read.' },
      });
      return true;
    }
    const id = request.callId;
    const timer = setTimeout(() => this.opening.delete(id), OPEN_ANSWER_MS);
    timer.unref();
    this.opening.set(id, timer);
    this.notify({ type: 'open', id, url });
    return true;
  }

  // --- Size ----------------------------------------------------------------

  /**
   * Make the terminal this window's size. A terminal follows the client that
   * owns it, so the window takes it: the last one resized or typed into wins.
   */
  private claimSize(): Promise<void> {
    if (this.sizing) {
      this.sizeStale = true;
      return this.sizing;
    }
    const run = async () => {
      do {
        this.sizeStale = false;
        const { cols, rows } = this.wanted;
        await this.control.request('session.own_block', {
          session_id: this.sessionId,
          block_ids: [this.blockId],
          mode: 'take',
        });
        await this.control.terminal(this.sessionId, this.blockId, 'resize', { columns: cols, rows });
        this.actual = { cols, rows };
      } while (this.sizeStale && !this.closed);
    };
    this.sizing = run().finally(() => {
      this.sizing = undefined;
    });
    return this.sizing;
  }

  private sizeDiffers(): boolean {
    return !!this.actual && (this.actual.cols !== this.wanted.cols || this.actual.rows !== this.wanted.rows);
  }

  // --- Input ---------------------------------------------------------------

  private pump(): void {
    if (this.sending || this.closed || this.input === '') return;
    this.sending = true;
    void (async () => {
      try {
        // Another client resized the terminal meanwhile: typing here takes it back.
        if (this.sizeDiffers()) await this.claimSize().catch(() => undefined);
        while (this.input !== '' && !this.closed) {
          let cut = Math.min(this.input.length, INPUT_CHUNK_CHARS);
          // Never between the two halves of a character outside the basic plane.
          if (cut < this.input.length && isHighSurrogate(this.input.charCodeAt(cut - 1))) cut -= 1;
          const data = this.input.slice(0, cut);
          this.input = this.input.slice(cut);
          await this.control.terminal(this.sessionId, this.blockId, 'write', { data });
        }
      } catch (error) {
        this.input = '';
        if (isRexError(error, 'not_found', 'session_not_found')) {
          this.finish({ reason: 'completed', message: 'The terminal was closed on the Rex server.' });
        } else if (!isRexError(error, 'connection')) {
          this.fail(describeFailure(error));
        }
      } finally {
        this.sending = false;
        if (this.input !== '' && !this.closed) this.pump();
        else for (const resolve of this.drained.splice(0)) resolve();
      }
    })();
  }

  // --- Output --------------------------------------------------------------

  private async openStream(): Promise<void> {
    const { ticket } = await this.control.request<{ ticket: string }>('data.connect', {
      session_id: this.sessionId,
      block_id: this.blockId,
      data_ref_id: 'terminal',
      subprotocol: REX_DATA_PROTOCOL,
    });
    this.seen = 0;
    const stream = await RexDataStream.open(this.dial, ticket, {
      output: (data) => this.output(data),
      message: (message) => this.message(message),
      closed: (code, reason) => {
        if (this.stream === stream) void this.streamClosed(code, reason);
      },
    });
    if (this.closed) {
      stream.close();
      return;
    }
    this.stream = stream;
    if (this.paused) stream.pause();
    await stream.live;
  }

  private output(data: Buffer): void {
    this.seen += data.length;
    if (this.drawing) {
      this.held.push(data);
      return;
    }
    this.emit(data);
    if (this.behindAlternate) this.watchAlternateScreen(data);
  }

  private emit(data: Buffer): void {
    if (this.closed || data.length === 0) return;
    if (this.dataListeners.size === 0) {
      this.outbox.push(data);
      return;
    }
    for (const listener of this.dataListeners) listener(data);
  }

  private message(message: RexStreamMessage): void {
    if (message.type === 'resize') {
      const { cols, rows } = message as { cols?: unknown; rows?: unknown };
      if (typeof cols === 'number' && typeof rows === 'number') this.actual = { cols, rows };
    } else if (message.type === 'child_exited') {
      const code = (message as { exit_code?: unknown }).exit_code;
      this.exited({ reason: 'completed', ...(typeof code === 'number' ? { code } : {}) });
    }
  }

  /**
   * The program in the terminal ended. The server takes such a terminal out
   * of its session, but one whose program ends in the moment a window
   * attaches is left there with nothing running in it, listed like any other
   * and attached to again by the tab that reconnects. So the terminal is
   * closed from here as well, which changes nothing where the server already
   * did, and the tab is told once that is through.
   */
  private exited(end: TerminalEnding): void {
    if (this.closed || this.exit) return;
    this.exit = end;
    const tidied = this.control
      .request('block.close', { session_id: this.sessionId, block_id: this.blockId })
      .catch(() => undefined);
    void Promise.race([tidied, sleep(EXIT_TIDY_MS)]).then(() => this.finish(end));
  }

  /**
   * Draw the terminal as the server has it. Output that arrived before the
   * reading is part of it; output after it follows. Which is which is only
   * certain when nothing arrived around the reading, so a busy terminal is
   * read again, a few times at most.
   */
  private async draw(): Promise<void> {
    this.drawing = true;
    let screen = '';
    let cut = 0;
    for (let reading = 1; reading <= SCREEN_READINGS && !this.closed; reading++) {
      const before = this.seen;
      screen = await this.readScreen(() => {
        cut = this.seen;
      });
      if (reading === SCREEN_READINGS) break;
      await sleep(SETTLE_MS);
      if (this.seen === before) {
        cut = this.seen;
        break;
      }
    }
    if (this.closed) return;
    // The rendering holds what the programs printed, not what they reported about themselves.
    const reports = await this.statusReports();
    if (this.closed) return;
    // The rendering names the alternate screen among its modes when a full-screen program has it.
    this.behindAlternate = ENTERS_ALTERNATE_SCREEN.test(screen);
    this.carry = '';
    // What was held splits at the reading: the part before it is on the screen already.
    const held = Buffer.concat(this.held);
    this.held = [];
    const consumed = this.seen - held.length;
    const after = held.subarray(Math.max(0, Math.min(held.length, cut - consumed)));
    this.drawing = false;
    this.emit(Buffer.from(RESET + screen + reports, 'utf8'));
    if (after.length > 0) {
      this.emit(after);
      if (this.behindAlternate) this.watchAlternateScreen(after);
    }
  }

  /**
   * What the programs in the terminal say they are doing right now, as the
   * reports a window reads from the output. A window draws the screen after a
   * reset, which takes what it knew of the programs with it, and one that
   * attaches while a program waits for the person has never heard of it.
   */
  private async statusReports(): Promise<string> {
    const status = await this.control
      .terminal<{ records?: RexStatusRecord[] | null }>(this.sessionId, this.blockId, 'program_status')
      .catch(() => undefined);
    return liveStatusReports(status?.records);
  }

  /** The screen and scrollback as escape sequences; `answered` runs when the server has taken the reading. */
  private async readScreen(answered: () => void): Promise<string> {
    const first = await this.control.terminal<{ content?: string; id?: number; total?: number; eof?: boolean }>(
      this.sessionId,
      this.blockId,
      'format',
      { format: 'vt', unwrap: true, ...SCREEN_EXTRAS, max_bytes: SCREEN_PAGE_BYTES },
    );
    answered();
    const head = first.content ?? '';
    if (first.id === undefined || first.eof === true) return head;
    const headBytes = Buffer.byteLength(head);
    const total = first.total ?? headBytes;
    // A long scrollback keeps its newest end: the head carries the modes, the tail the screen.
    const skip = total - headBytes > SCREEN_TAIL_BYTES;
    let offset = skip ? total - SCREEN_TAIL_BYTES : headBytes;
    const parts: string[] = [];
    while (offset < total) {
      const page = await this.control.terminal<{ data?: string; eof?: boolean }>(
        this.sessionId,
        this.blockId,
        'blob_read',
        { id: first.id, offset, max_bytes: SCREEN_PAGE_BYTES },
      );
      const data = page.data ?? '';
      if (data === '') break;
      parts.push(data);
      offset += Buffer.byteLength(data);
      if (page.eof) break;
    }
    const rest = parts.join('');
    if (!skip) return head + rest;
    // Both cuts fall on a line end, and colors do not run across the gap.
    const headEnd = head.lastIndexOf('\r\n');
    const restStart = rest.indexOf('\r\n');
    return `${headEnd < 0 ? '' : head.slice(0, headEnd + 2)}\x1b[0m${restStart < 0 ? rest : rest.slice(restStart + 2)}`;
  }

  /**
   * A screen read while a full-screen program had it holds only that program's
   * screen. When the program leaves, the shell's screen and scrollback behind
   * it are drawn, which the window never saw.
   */
  private watchAlternateScreen(data: Buffer): void {
    const text = this.carry + data.toString('latin1');
    this.carry = text.slice(-SEQUENCE_CARRY);
    if (!LEAVES_ALTERNATE_SCREEN.test(text)) return;
    this.behindAlternate = false;
    this.carry = '';
    void this.redraw();
  }

  private async redraw(): Promise<void> {
    if (this.drawing || this.closed) return;
    try {
      await this.draw();
    } catch (error) {
      this.drawing = false;
      for (const chunk of this.held.splice(0)) this.emit(chunk);
      if (!isRexError(error, 'connection')) this.fail(describeFailure(error));
    }
  }

  /** The output stream ended while the control connection still stands. */
  private async streamClosed(code: number, reason: string): Promise<void> {
    this.stream = undefined;
    if (this.closed) return;
    if (code === DATA_CLOSE_BLOCK_CLOSED) {
      // The stream is in order: a program that ended has said so before this.
      this.finish(this.exit ?? TERMINAL_GONE);
      return;
    }
    if (code === 1000) {
      this.finish({ reason: 'completed' });
      return;
    }
    // Anything else is the link, not the terminal: open the stream again and draw the screen anew.
    if (this.control.closed || this.restarts >= 3) {
      this.finish({ reason: 'disconnected', message: `The terminal stream from the Rex server closed (${reason || code}).` });
      return;
    }
    this.restarts += 1;
    try {
      this.drawing = true;
      this.held = [];
      await this.openStream();
      await this.draw();
    } catch (error) {
      if (isRexError(error, 'not_found', 'session_not_found')) {
        this.finish({ reason: 'completed', message: 'The terminal was closed on the Rex server.' });
      } else {
        this.finish({ reason: 'disconnected', message: describeFailure(error).message });
      }
    }
  }

  // --- Ending --------------------------------------------------------------

  private fail(error: Error): void {
    if (this.closed) return;
    const listeners = [...this.errorListeners];
    this.release();
    for (const listener of listeners) listener(error);
  }

  private finish(end: TerminalEnding | undefined): void {
    if (this.closed) return;
    this.end = end;
    const listeners = [...this.closeListeners];
    this.release();
    for (const listener of listeners) listener();
  }

  private release(): void {
    this.closed = true;
    this.stream?.close();
    this.stream = undefined;
    this.control.close();
    this.held = [];
    this.input = '';
    for (const resolve of this.drained.splice(0)) resolve();
    clearTimeout(this.changeTimer);
    clearTimeout(this.goneTimer);
    for (const timer of this.opening.values()) clearTimeout(timer);
    this.opening.clear();
    this.shown.clear();
    this.dataListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
    this.noticeListeners.clear();
  }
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
async function findTerminal(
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
  const terminals = new Set(viewTerminals(view).map(({ block }) => block.block_id));
  const session = sessionId;
  const sessionName = view.label || options.sessionName;
  const found = (blockId: string) => ({ sessionId: session, ...(sessionName ? { sessionName } : {}), blockId });
  /** Take a terminal nothing runs in any more out of the session; whether it is one says the answer. */
  const ended = async (id: string): Promise<boolean> => {
    if (!(await programEnded(control, session, id))) return false;
    await control.request('block.close', { session_id: session, block_id: id }).catch(() => undefined);
    return true;
  };
  if (options.blockId && terminals.has(options.blockId) && !(await ended(options.blockId))) {
    return found(options.blockId);
  }
  // Without a terminal asked for, the one in focus. In place of one that is
  // gone, never a terminal another tab may show: a new one.
  let blockId = options.blockId ? (started && terminals.has(started) ? started : undefined) : focusedTerminal(view);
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

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** The server's refusals in words that say what to do about them. */
export function describeFailure(error: unknown): Error {
  if (isRexError(error, 'session_not_found')) {
    return new RexError('This session no longer exists on the Rex server.', error.code);
  }
  if (isRexError(error, 'method_not_found', 'not_supported', 'revision_too_low')) {
    return new RexError(
      `This Rex server is too old for Muxus (${error.message}). Update Rex on the host.`,
      error.code,
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}
