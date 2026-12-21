import type { RexStreamMessage } from './protocol.js';

const ESC = 0x1b;
const BACKSLASH = 0x5c;
/** A message is a size, a theme or an exit code: far smaller than this. */
const MAX_MESSAGE_BYTES = 256 * 1024;

/**
 * Takes the server's own messages out of a terminal's output. They travel
 * between the program's bytes as `ESC _ rex1;<nonce>;<json> ESC \`, where the
 * nonce is a number only this connection was told, so a program cannot forge
 * one. Everything else, other application commands included, passes through
 * untouched, however the stream is cut into chunks.
 */
export class RexStreamFilter {
  private readonly prefix: Buffer;
  /** Bytes that may be the start of a message: an ESC, or part of the prefix. */
  private held: Buffer | undefined;
  /** The JSON of a message whose end has not arrived yet. */
  private body: Buffer[] | undefined;
  private bodyBytes = 0;

  constructor(
    nonce: bigint,
    private readonly onMessage: (message: RexStreamMessage) => void,
  ) {
    this.prefix = Buffer.from(`\x1b_rex1;${nonce.toString(10)};`, 'latin1');
  }

  /** The program's output in `chunk`. Messages found on the way are reported before it returns. */
  push(chunk: Buffer): Buffer {
    let data = chunk;
    if (this.held) {
      data = Buffer.concat([this.held, chunk]);
      this.held = undefined;
    }
    const output: Buffer[] = [];
    /** Start of the program's bytes that are not in `output` yet. */
    let from = 0;
    let offset = 0;
    while (offset < data.length) {
      if (this.body) {
        offset = from = this.readBody(data, offset, output);
        continue;
      }
      const start = data.indexOf(ESC, offset);
      if (start < 0) break;
      const available = data.length - start;
      const compared = Math.min(available, this.prefix.length);
      if (data.compare(this.prefix, 0, compared, start, start + compared) !== 0) {
        // Some other escape sequence: the ESC is the program's.
        offset = start + 1;
        continue;
      }
      if (start > from) output.push(data.subarray(from, start));
      if (available < this.prefix.length) {
        this.held = Buffer.from(data.subarray(start));
        from = data.length;
        break;
      }
      this.body = [];
      this.bodyBytes = 0;
      offset = from = start + this.prefix.length;
    }
    if (from < data.length) output.push(data.subarray(from));
    return output.length === 1 ? output[0]! : Buffer.concat(output);
  }

  /** Collect a message's JSON up to its terminator; returns where to go on reading. */
  private readBody(data: Buffer, offset: number, output: Buffer[]): number {
    const body = this.body!;
    const end = data.indexOf(ESC, offset);
    if (end < 0 || end === data.length - 1) {
      // No terminator yet. An ESC at the very end waits for the byte after it.
      const stop = end < 0 ? data.length : end;
      this.keep(data.subarray(offset, stop), output);
      if (!this.body) return stop;
      if (end >= 0) this.held = Buffer.from(data.subarray(end));
      return data.length;
    }
    this.keep(data.subarray(offset, end), output);
    if (!this.body) return end;
    this.body = undefined;
    if (data[end + 1] !== BACKSLASH) {
      // Cut short by another escape sequence: not a message after all.
      output.push(this.prefix, ...body);
      return end;
    }
    try {
      const message = JSON.parse(Buffer.concat(body).toString('utf8')) as RexStreamMessage;
      if (message && typeof message === 'object' && typeof message.type === 'string') this.onMessage(message);
    } catch {
      // Unreadable: skipped, like a kind of message this client does not know.
    }
    return end + 2;
  }

  private keep(part: Buffer, output: Buffer[]): void {
    const body = this.body!;
    if (this.bodyBytes + part.length > MAX_MESSAGE_BYTES) {
      // Never a message of the server's: give the bytes back to the terminal.
      output.push(this.prefix, ...body, part);
      this.body = undefined;
      return;
    }
    if (part.length > 0) body.push(Buffer.from(part));
    this.bodyBytes += part.length;
  }
}
