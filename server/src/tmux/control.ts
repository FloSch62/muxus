import type { Duplex } from 'node:stream';

/**
 * tmux keeps shells running on a host, grouped into sessions of windows and
 * panes. Muxus talks to it the way iTerm2 does: through a client in control
 * mode (`tmux -C`), which takes tmux commands as lines of text and answers in
 * lines of text. Such a client is a process on the host, started over an SSH
 * exec channel or on this computer, and its standard input and output are the
 * connection.
 *
 * Every command is answered by one block, `%begin … %end` or `%begin …
 * %error`. Between blocks the server sends notifications, each one line
 * starting with `%`: what a pane printed (`%output`), and what changed.
 */

/** Opens a control client: a stream whose writes are its input and whose data is its output. */
export type TmuxOpen = (argv: readonly string[]) => Promise<Duplex>;

/**
 * `command`: tmux refused a command. `connection`: the client or the link to
 * it failed. `not_found`: what was asked for is not there. `not_supported`:
 * this host's tmux cannot be used.
 */
export type TmuxErrorCode = 'command' | 'connection' | 'not_found' | 'not_supported';

export class TmuxError extends Error {
  constructor(
    message: string,
    readonly code: TmuxErrorCode,
  ) {
    super(message);
    this.name = 'TmuxError';
  }
}

export function isTmuxError(error: unknown, ...codes: TmuxErrorCode[]): error is TmuxError {
  return error instanceof TmuxError && (codes.length === 0 || codes.includes(error.code));
}

/**
 * One argument in the words of tmux's own command parser. Inside single
 * quotes nothing is special to it: no `$VAR`, no `#` comment, no `;`. A line
 * is one command, so a line break has no place in one.
 */
export function tmuxQuote(value: string): string {
  if (/[\r\n]/.test(value)) throw new TmuxError('A tmux argument cannot hold a line break.', 'command');
  if (/^[A-Za-z0-9_+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A command as one line: its words, each quoted where it needs to be. */
export function tmuxCommand(...words: readonly string[]): string {
  return words.map(tmuxQuote).join(' ');
}

const BACKSLASH = 0x5c;
const isOctal = (byte: number | undefined): byte is number => byte !== undefined && byte >= 0x30 && byte <= 0x37;

/**
 * What a pane printed, from how a notification carries it: bytes below a
 * space and the backslash travel as `\ooo`, everything else as it is.
 */
export function unescapeOutput(data: Buffer): Buffer {
  const first = data.indexOf(BACKSLASH);
  if (first < 0) return data;
  const out = Buffer.allocUnsafe(data.length);
  let length = data.copy(out, 0, 0, first);
  for (let index = first; index < data.length; ) {
    const one = data[index + 1];
    const two = data[index + 2];
    const three = data[index + 3];
    if (data[index] === BACKSLASH && isOctal(one) && isOctal(two) && isOctal(three)) {
      out[length++] = (((one - 0x30) << 6) | ((two - 0x30) << 3) | (three - 0x30)) & 0xff;
      index += 4;
    } else {
      out[length++] = data[index++]!;
    }
  }
  return out.subarray(0, length);
}

export interface TmuxControlHandlers {
  /** A pane of the attached session printed something. `pane` is tmux's id, such as `%7`. */
  output(pane: string, data: Buffer): void;
  /** Any other notification: its name without the `%`, and the rest of its line. */
  notification(name: string, rest: string): void;
  /**
   * The client is gone. `exited`: tmux ended it and said so, with `reason`
   * where it gave one; otherwise the stream to it broke off.
   */
  closed(exited: boolean, reason?: string): void;
}

/** No line of a client comes near this; a longer one is a stream that is not tmux's. */
const MAX_LINE_BYTES = 64 * 1024 * 1024;
const NEWLINE = 0x0a;
const PERCENT = 0x25;
const SPACE = 0x20;

interface Waiting {
  blocks: number;
  got: string[][];
  answered?: (blocks: string[][]) => void;
  resolve: (blocks: string[][]) => void;
  reject: (error: Error) => void;
}

/**
 * One control client. Commands go out as they are asked for and are answered
 * in the order they were sent, so nothing waits for the answer before it.
 */
export class TmuxControl {
  /** Settles when the client has attached, or says why it could not. */
  readonly ready: Promise<void>;
  private settleReady!: { resolve: () => void; reject: (error: Error) => void };
  private greeted = false;
  private ended = false;
  private released = false;
  /** Bytes of a line whose end has not arrived. */
  private partial: Buffer[] = [];
  private partialBytes = 0;
  /** The block being read: the words of its `%begin`, which its end repeats. */
  private block: { guard: string; lines: string[]; own: boolean } | undefined;
  private readonly waiting: Waiting[] = [];
  private paused = 0;

  constructor(
    private readonly stream: Duplex,
    private readonly handlers: TmuxControlHandlers,
  ) {
    this.ready = new Promise<void>((resolve, reject) => {
      this.settleReady = { resolve, reject };
    });
    // Whoever opened the client hears of a failure through the commands it sends.
    this.ready.catch(() => undefined);
    stream.on('data', (chunk: Buffer | string) => this.read(typeof chunk === 'string' ? Buffer.from(chunk) : chunk));
    stream.once('error', (error) => this.finish(error.message));
    stream.once('close', () => this.finish());
    stream.once('end', () => this.finish());
  }

  get closed(): boolean {
    return this.ended;
  }

  /** Run one command; its answer is the lines it printed. */
  async command(line: string): Promise<string[]> {
    return (await this.commands([line]))[0]!;
  }

  /**
   * Run several commands as one line, so that tmux runs them without anything
   * happening in between: a pane printing, or another client's command. Each
   * is answered by a block of its own. When one fails the ones after it are
   * not run, and none of the answers is returned.
   *
   * `answered` runs the moment the last answer has been read, before any
   * line after it: what a pane prints from there on came after the commands.
   */
  commands(lines: readonly string[], answered?: (blocks: string[][]) => void): Promise<string[][]> {
    if (lines.length === 0) return Promise.resolve([]);
    if (this.ended) return Promise.reject(new TmuxError('The tmux client is not connected.', 'connection'));
    return new Promise((resolve, reject) => {
      this.waiting.push({ blocks: lines.length, got: [], ...(answered ? { answered } : {}), resolve, reject });
      this.stream.write(`${lines.join(' ; ')}\n`, (error) => {
        if (error) this.finish(error.message);
      });
    });
  }

  /** Stop reading, so the client holds back what the panes print. Nested: one `resume` per `pause`. */
  pause(): void {
    this.paused += 1;
    if (this.paused === 1) this.stream.pause();
  }

  resume(): void {
    if (this.paused === 0) return;
    this.paused -= 1;
    if (this.paused === 0 && !this.ended) this.stream.resume();
  }

  /** Detach. The session and everything in it keep running. */
  close(): void {
    if (this.ended) return;
    // An empty line is how a control client is told to detach.
    this.release('\n');
    this.finish();
  }

  /**
   * Let go of the stream, so that the client at its other end exits and a
   * channel that carried it is the host's to give out again.
   */
  private release(last?: string): void {
    if (this.released) return;
    this.released = true;
    if (!this.stream.destroyed && !this.stream.writableEnded) this.stream.end(last);
    const destroy = setTimeout(() => this.stream.destroy(), 1_000);
    destroy.unref();
  }

  private read(chunk: Buffer): void {
    let start = 0;
    for (;;) {
      if (this.ended) return;
      const end = chunk.indexOf(NEWLINE, start);
      if (end < 0) break;
      const piece = chunk.subarray(start, end);
      const line = this.partial.length > 0 ? Buffer.concat([...this.partial, piece]) : piece;
      this.partial = [];
      this.partialBytes = 0;
      start = end + 1;
      this.line(line);
    }
    if (start >= chunk.length) return;
    const rest = chunk.subarray(start);
    this.partial.push(rest);
    this.partialBytes += rest.length;
    if (this.partialBytes > MAX_LINE_BYTES) this.fail('tmux sent something Muxus cannot read.');
  }

  private line(line: Buffer): void {
    if (this.block) {
      // A block ends with the very words it began with. What a pane shows may
      // hold a line that looks like an end; it would have to guess those words.
      const ends = startsWith(line, '%end ') ? 5 : startsWith(line, '%error ') ? 7 : 0;
      if (ends > 0 && line.subarray(ends).toString('latin1') === this.block.guard) {
        const block = this.block;
        this.block = undefined;
        this.answered(block, ends === 7);
        return;
      }
      this.block.lines.push(line.toString('utf8'));
      return;
    }
    if (line[0] !== PERCENT) return;
    const space = line.indexOf(SPACE);
    const name = line.subarray(1, space < 0 ? line.length : space).toString('latin1');
    const rest = space < 0 ? line.subarray(line.length) : line.subarray(space + 1);
    switch (name) {
      case 'begin': {
        const guard = rest.toString('latin1');
        // The last word says whether the command came from this client.
        this.block = { guard, lines: [], own: guard.endsWith(' 1') };
        return;
      }
      case 'output': {
        const cut = rest.indexOf(SPACE);
        if (cut < 0) return;
        this.handlers.output(rest.subarray(0, cut).toString('latin1'), unescapeOutput(rest.subarray(cut + 1)));
        return;
      }
      case 'extended-output': {
        // `%7 1234 … : data`: the pane, how long the data was held back, and room for more.
        const cut = rest.indexOf(SPACE);
        const colon = rest.indexOf(' : ');
        if (cut < 0 || colon < 0) return;
        this.handlers.output(rest.subarray(0, cut).toString('latin1'), unescapeOutput(rest.subarray(colon + 3)));
        return;
      }
      case 'exit':
        this.finish(rest.toString('utf8').trim() || undefined, true);
        return;
      default:
        this.handlers.notification(name, rest.toString('utf8'));
    }
  }

  private answered(block: { lines: string[]; own: boolean }, failed: boolean): void {
    if (!this.greeted) {
      // The first block answers the command the client was started with.
      this.greeted = true;
      if (failed) {
        const said = block.lines.join(' ').trim();
        this.settleReady.reject(
          new TmuxError(said || 'tmux refused to attach.', /no sessions|can't find session|no server/i.test(said) ? 'not_found' : 'command'),
        );
      } else {
        this.settleReady.resolve();
      }
      return;
    }
    if (!block.own) return;
    const waiting = this.waiting[0];
    if (!waiting) return;
    if (failed) {
      this.waiting.shift();
      const said = block.lines.join('\n').trim();
      waiting.reject(new TmuxError(said || 'tmux refused.', /can't find (?:pane|window|session)/i.test(said) ? 'not_found' : 'command'));
      return;
    }
    waiting.got.push(block.lines);
    if (waiting.got.length < waiting.blocks) return;
    this.waiting.shift();
    try {
      waiting.answered?.(waiting.got);
    } catch (error) {
      waiting.reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    waiting.resolve(waiting.got);
  }

  private fail(message: string): void {
    this.finish(message);
    this.stream.destroy();
  }

  private finish(reason?: string, exited = false): void {
    if (this.ended) return;
    this.ended = true;
    const error = new TmuxError(reason ? `The tmux client ended: ${reason}.` : 'The tmux client ended.', 'connection');
    if (!this.greeted) {
      this.greeted = true;
      this.settleReady.reject(error);
    }
    for (const waiting of this.waiting.splice(0)) waiting.reject(error);
    this.release();
    this.handlers.closed(exited, reason);
  }
}

function startsWith(line: Buffer, prefix: string): boolean {
  if (line.length < prefix.length) return false;
  for (let index = 0; index < prefix.length; index++) {
    if (line[index] !== prefix.charCodeAt(index)) return false;
  }
  return true;
}
