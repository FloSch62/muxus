import type { WebSocket } from 'ws';
import { openRexSocket } from './control.js';
import {
  DATA_HELLO,
  DATA_REJECT,
  DATA_TOKEN_BYTES,
  DATA_WELCOME,
  DATA_WELCOME_BYTES,
  REX_DATA_PATH,
  REX_DATA_PROTOCOL,
  RexError,
  dataRejectReason,
  type RexDial,
  type RexStreamMessage,
} from './protocol.js';
import { SnapshotSkipper } from './snapshot.js';
import { RexStreamFilter } from './stream-filter.js';

/** The server waits five seconds for the hello and answers at once. */
const WELCOME_TIMEOUT_MS = 10_000;

export interface RexDataHandlers {
  /** The program's output from the end of the opening snapshot on, the server's messages taken out. */
  output(data: Buffer): void;
  message(message: RexStreamMessage): void;
  /** The stream is over: the code and reason the server closed it with, or 1006 when it just broke. */
  closed(code: number, reason: string): void;
}

/**
 * One terminal's output: a data connection opened with a ticket from
 * `data.connect`. Bytes only flow from the server; input goes over control.
 */
export class RexDataStream {
  private readonly snapshot = new SnapshotSkipper();
  private readonly filter: RexStreamFilter;
  private ended = false;
  private snapshotPassed!: () => void;
  /** Settles once the opening snapshot has gone by, or the stream ended before that. */
  readonly live = new Promise<void>((resolve) => {
    this.snapshotPassed = resolve;
  });

  private constructor(
    private readonly socket: WebSocket,
    nonce: bigint,
    private readonly handlers: RexDataHandlers,
  ) {
    this.filter = new RexStreamFilter(nonce, (message) => handlers.message(message));
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) this.receive(data);
    });
    socket.on('error', () => this.end(1006, 'the connection failed'));
    socket.on('close', (code: number, reason: Buffer) => this.end(code, reason.toString('utf8')));
  }

  static async open(dial: RexDial, ticket: string, handlers: RexDataHandlers): Promise<RexDataStream> {
    const token = Buffer.from(ticket, 'base64url');
    if (token.length !== DATA_TOKEN_BYTES) {
      throw new RexError('The Rex server gave a stream ticket Muxus cannot use.', 'bad_request');
    }
    const socket = await openRexSocket(dial, REX_DATA_PATH, REX_DATA_PROTOCOL);
    return new Promise<RexDataStream>((resolve, reject) => {
      const fail = (message: string) => {
        clearTimeout(timer);
        socket.removeAllListeners();
        socket.on('error', () => undefined);
        socket.terminate();
        reject(new RexError(message, 'connection'));
      };
      const timer = setTimeout(() => fail('The Rex server did not open the terminal stream.'), WELCOME_TIMEOUT_MS);
      socket.once('error', (error: Error) => fail(`The terminal stream failed: ${error.message}`));
      socket.once('close', (code: number, reason: Buffer) =>
        fail(`The Rex server closed the terminal stream (${reason.toString('utf8') || code}).`),
      );
      socket.once('message', (data: Buffer) => {
        if (data[0] === DATA_REJECT) {
          fail(`The Rex server refused the terminal stream: ${dataRejectReason(data[1])}.`);
          return;
        }
        if (data[0] !== DATA_WELCOME || data.length !== DATA_WELCOME_BYTES) {
          fail('The Rex server opened the terminal stream with something Muxus cannot read.');
          return;
        }
        clearTimeout(timer);
        socket.removeAllListeners();
        // The nonce marks the server's own messages in the stream.
        resolve(new RexDataStream(socket, data.readBigUInt64LE(24), handlers));
      });
      socket.send(Buffer.concat([Buffer.from([DATA_HELLO]), token]));
    });
  }

  /** Stop reading until {@link resume}, so a window that falls behind slows the stream down. */
  pause(): void {
    if (!this.ended) this.socket.pause();
  }

  resume(): void {
    if (!this.ended) this.socket.resume();
  }

  /** Let the stream go without reporting its end. */
  close(): void {
    if (this.ended) return;
    this.ended = true;
    this.socket.removeAllListeners();
    this.socket.on('error', () => undefined);
    this.socket.terminate();
    this.snapshotPassed();
  }

  private receive(data: Buffer): void {
    let rest: Buffer | undefined = data;
    if (!this.snapshot.done) {
      try {
        rest = this.snapshot.push(data);
      } catch (error) {
        this.end(1002, error instanceof Error ? error.message : String(error));
        return;
      }
      if (this.snapshot.done) this.snapshotPassed();
      if (!rest) return;
    }
    const output = this.filter.push(rest);
    if (output.length > 0 && !this.ended) this.handlers.output(output);
  }

  private end(code: number, reason: string): void {
    if (this.ended) return;
    this.close();
    this.handlers.closed(code, reason);
  }
}
