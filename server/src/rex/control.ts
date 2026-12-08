import type net from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocket } from 'ws';
import {
  REX_API_REVISION,
  REX_CONTROL_PATH,
  REX_CONTROL_PROTOCOL,
  REX_TERMINAL,
  RexError,
  isRexError,
  type RexClientInfo,
  type RexDial,
  type RexErrorBody,
  type RexSessionEvent,
  type RexWelcome,
} from './protocol.js';

/** The server waits five seconds for the hello; the welcome follows at once. */
const HANDSHAKE_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 20_000;
/** The server's own limit for one control message. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

function platformName(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  return platform;
}

/**
 * Open a WebSocket to a Rex server over a stream that already reaches it.
 * Any host name does: the address is the socket, not the URL.
 */
export async function openRexSocket(dial: RexDial, path: string, protocol: string): Promise<WebSocket> {
  let stream: Duplex;
  try {
    stream = await dial();
  } catch (error) {
    // However the way there failed, it is the link and not the server's answer.
    if (isRexError(error)) throw error;
    throw new RexError(
      `Could not reach the Rex server: ${error instanceof Error ? error.message : String(error)}`,
      'connection',
    );
  }
  return new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(`ws://rex${path}`, [protocol], {
      createConnection: () => stream as net.Socket,
      perMessageDeflate: false,
      maxPayload: 16 * MAX_MESSAGE_BYTES,
    });
    const fail = (error: Error) => {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.on('error', () => undefined);
      socket.terminate();
      stream.destroy();
      reject(new RexError(`Could not reach the Rex server: ${error.message}`, 'connection'));
    };
    const timer = setTimeout(() => fail(new Error('it did not answer')), HANDSHAKE_TIMEOUT_MS);
    socket.once('error', fail);
    socket.once('unexpected-response', (_request, response) => {
      fail(new Error(`it answered with HTTP ${response.statusCode}`));
    });
    socket.once('open', () => {
      clearTimeout(timer);
      socket.removeAllListeners('error');
      socket.removeAllListeners('unexpected-response');
      if (socket.protocol !== protocol) {
        fail(new Error(`it does not speak ${protocol}`));
        return;
      }
      resolve(socket);
    });
  });
}

interface Pending {
  resolve(payload: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

/**
 * One control connection: requests in, responses and events out. Requests
 * may be sent side by side; each response names the request it answers.
 */
export class RexControl {
  private readonly pending = new Map<string, Pending>();
  private readonly eventListeners = new Set<(event: RexSessionEvent) => void>();
  private readonly closeListeners = new Set<(reason: string) => void>();
  private nextId = 1;
  private closedReason: string | undefined;

  private constructor(
    private readonly socket: WebSocket,
    readonly welcome: RexWelcome,
  ) {
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (!isBinary) this.receive(data);
    });
    socket.on('error', (error: Error) => this.ended(error.message));
    socket.on('close', (code: number, reason: Buffer) => {
      const text = reason.toString('utf8');
      this.ended(text ? `The Rex server closed the connection: ${text}.` : `The connection to the Rex server closed (${code}).`);
    });
  }

  /** Connect and introduce this client. Rejects when the server speaks no revision this client does. */
  static async open(dial: RexDial, client: RexClientInfo): Promise<RexControl> {
    const socket = await openRexSocket(dial, REX_CONTROL_PATH, REX_CONTROL_PROTOCOL);
    return new Promise<RexControl>((resolve, reject) => {
      const fail = (message: string) => {
        clearTimeout(timer);
        socket.removeAllListeners();
        socket.on('error', () => undefined);
        socket.terminate();
        reject(new RexError(message, 'connection'));
      };
      const timer = setTimeout(() => fail('The Rex server did not answer the greeting.'), HANDSHAKE_TIMEOUT_MS);
      socket.once('error', (error: Error) => fail(`The connection to the Rex server failed: ${error.message}`));
      socket.once('close', (code: number, reason: Buffer) => {
        const text = reason.toString('utf8');
        fail(
          /no common api revision/i.test(text)
            ? 'This Rex server speaks no version of its protocol that Muxus knows. Update Rex or Muxus.'
            : `The Rex server closed the connection${text ? `: ${text}` : ` (${code})`}.`,
        );
      });
      socket.once('message', (data: Buffer) => {
        let message: RexWelcome | undefined;
        try {
          message = JSON.parse(data.toString('utf8')) as RexWelcome;
        } catch {
          message = undefined;
        }
        if (message?.type !== 'welcome') {
          fail('The Rex server answered the greeting with something else.');
          return;
        }
        clearTimeout(timer);
        socket.removeAllListeners();
        resolve(new RexControl(socket, message));
      });
      // The hello stays well under the 512 bytes the server reads it into.
      socket.send(
        JSON.stringify({
          type: 'hello',
          api_revision: REX_API_REVISION,
          client: {
            kind: 'app',
            platform: platformName(),
            name: client.name.slice(0, 40),
            version: client.version.slice(0, 40),
            ...(client.label ? { label: client.label.slice(0, 80) } : {}),
          },
        }),
      );
    });
  }

  /** The revision of the API both sides agreed on. */
  get revision(): number {
    return this.welcome.api_revision ?? 0;
  }

  get closed(): boolean {
    return this.closedReason !== undefined;
  }

  request<T = unknown>(method: string, payload?: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    if (this.closedReason !== undefined) return Promise.reject(new RexError(this.closedReason, 'connection'));
    const id = String(this.nextId++);
    const message = JSON.stringify({ type: 'request', id, method, ...(payload === undefined ? {} : { payload }) });
    if (Buffer.byteLength(message) > MAX_MESSAGE_BYTES) {
      return Promise.reject(new RexError('The request is larger than the Rex server accepts.', 'too_large'));
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RexError(`The Rex server did not answer ${method} in time.`, 'timeout'));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (payload: unknown) => void, reject, timer });
      this.socket.send(message);
    });
  }

  /** Call a method of one terminal, such as `write` or `format`. */
  terminal<T = unknown>(
    sessionId: string,
    blockId: string,
    method: string,
    args: Record<string, unknown> = {},
    timeoutMs?: number,
  ): Promise<T> {
    return this.request<T>(`${REX_TERMINAL}.${method}`, { session_id: sessionId, block_id: blockId, args }, timeoutMs);
  }

  /** Events of the sessions this connection attached to. */
  onEvent(listener: (event: RexSessionEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** Called once when the connection is gone, whoever closed it. */
  onClose(listener: (reason: string) => void): () => void {
    if (this.closedReason !== undefined) {
      const reason = this.closedReason;
      queueMicrotask(() => listener(reason));
      return () => undefined;
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(): void {
    this.ended('closed');
  }

  private receive(data: Buffer): void {
    let message: { type?: string; id?: string; payload?: unknown; error?: RexErrorBody };
    try {
      message = JSON.parse(data.toString('utf8')) as typeof message;
    } catch {
      return;
    }
    if (message.type === 'response' && typeof message.id === 'string') {
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.error) waiting.reject(new RexError(message.error.message || message.error.code, message.error.code));
      else waiting.resolve(message.payload ?? {});
      return;
    }
    if (message.type !== 'event') return;
    // Kinds of message and of event this client does not know are skipped.
    const envelope = message.payload as
      | { type?: string; payload?: { session_id?: string; event?: { type?: string; payload?: unknown } } }
      | undefined;
    if (envelope?.type !== 'session_event') return;
    const sessionId = envelope.payload?.session_id;
    const event = envelope.payload?.event;
    if (typeof sessionId !== 'string' || typeof event?.type !== 'string') return;
    const unwrapped: RexSessionEvent = {
      sessionId,
      type: event.type,
      payload: (event.payload ?? {}) as Record<string, unknown>,
    };
    for (const listener of this.eventListeners) listener(unwrapped);
  }

  private ended(reason: string): void {
    if (this.closedReason !== undefined) return;
    this.closedReason = reason;
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new RexError(reason, 'connection'));
    }
    this.pending.clear();
    this.socket.removeAllListeners();
    this.socket.on('error', () => undefined);
    if (this.socket.readyState === WebSocket.OPEN) this.socket.close(1000);
    else this.socket.terminate();
    for (const listener of this.closeListeners) listener(reason);
    this.closeListeners.clear();
    this.eventListeners.clear();
  }
}
