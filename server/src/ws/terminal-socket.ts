import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { nanoid } from 'nanoid';
import {
  TERMINAL_SESSION_CLOSE_REASON,
  terminalClientMessageSchema,
  type TerminalClientMessage,
} from '@muxus/shared/ws-protocol';
import type { AppContext } from '../app.js';
import { afterGathering, OutputBurst } from '../transports/output-burst.js';
import { BACKPRESSURE_HIGH, sendControl } from './terminal-channel.js';
import { handleSession } from './terminal-session.js';

const CONNECT_TIMEOUT_MS = 30_000;
/** Time for a renderer WebSocket to return after sleep or a network handoff. */
export const TERMINAL_REATTACH_GRACE_MS = 15_000;

/** Output gathered during a flood goes out as one frame, at the latest when it is this large. */
const GATHER_BYTES = 128 * 1024;

const REPLAYED_CONTROL_OPS = [
  'session',
  'status',
  'auth-prompt',
  'host-key',
  'ready',
  // A window that returns asks for nothing, and tmux tells of a folder only when it changes.
  'terminal-cwd',
  'logging-state',
  'connection-health',
  'paste-progress',
  'login-sequence',
] as const;
const replayedControlOps = new Set<string>(REPLAYED_CONTROL_OPS);

/**
 * Stable socket facade whose underlying browser socket can be replaced. The
 * terminal lifecycle listens to this facade's `close`, so swapping renderers
 * does not tear down the PTY, serial port, Telnet stream, or SSH channel.
 */
export class TransferableTerminalSocket extends EventEmitter {
  readonly OPEN = 1;
  private current: WebSocket;
  private closed = false;
  private detached = false;
  private detachTimer: NodeJS.Timeout | undefined;
  private readonly controls = new Map<string, string>();
  private bufferingTransfer = false;
  private bufferedTransferBytes = 0;
  private readonly transferBuffer: Buffer[] = [];
  private gathered: Buffer[] = [];
  private gatheredBytes = 0;
  private stopGathering: (() => void) | undefined;
  private readonly burst = new OutputBurst();

  constructor(
    readonly terminalId: string,
    socket: WebSocket,
    private readonly reattachGraceMs = TERMINAL_REATTACH_GRACE_MS,
  ) {
    super();
    this.current = socket;
    this.bind(socket);
  }

  get readyState(): number {
    // The facade remains writable while its renderer is detached. Binary
    // output is buffered below and control frames are replayed on attach.
    return this.closed ? 3 : this.OPEN;
  }

  get bufferedAmount(): number {
    return this.current.bufferedAmount + this.bufferedTransferBytes + this.gatheredBytes;
  }

  /** Feed the already-consumed first frame into the normal session handler. */
  push(data: Buffer, isBinary: boolean): void {
    this.handleMessage(data, isBinary);
  }

  /** Move this terminal to a new renderer without emitting lifecycle close. */
  attach(socket: WebSocket, cols: number, rows: number): boolean {
    if (this.closed) return false;
    this.flushGathered();
    if (this.detachTimer) clearTimeout(this.detachTimer);
    this.detachTimer = undefined;
    this.detached = false;
    const previous = this.current;
    this.unbind(previous);
    this.current = socket;
    this.bind(socket);
    if (previous.readyState === previous.OPEN) previous.close(1000, 'terminal transferred');
    for (const op of REPLAYED_CONTROL_OPS) {
      const frame = this.controls.get(op);
      if (frame && socket.readyState === socket.OPEN) socket.send(frame);
    }
    this.bufferingTransfer = false;
    this.flushTransferBuffer(socket);
    this.handleMessage(
      Buffer.from(JSON.stringify({ op: 'resize', cols, rows })),
      false,
    );
    return true;
  }

  send(data: string | Buffer, options?: { binary?: boolean }): void {
    if (this.closed) return;
    if (Buffer.isBuffer(data) && options?.binary) {
      this.sendOutput(data);
      return;
    }
    // A control message must not overtake output.
    this.flushGathered();
    if (typeof data === 'string') {
      try {
        const message = JSON.parse(data) as { op?: string };
        if (message.op && replayedControlOps.has(message.op)) {
          this.controls.set(message.op, data);
          if (message.op === 'ready') {
            this.controls.delete('status');
            this.controls.delete('auth-prompt');
            this.controls.delete('host-key');
          }
        }
      } catch {
        /* ordinary text frame */
      }
    }
    if (this.current.readyState === this.current.OPEN) {
      if (options) this.current.send(data, options);
      else this.current.send(data);
    }
  }

  private sendOutput(data: Buffer): void {
    if (this.gatheredBytes === 0) {
      if (this.withoutWindow || !this.burst.add() || data.byteLength >= GATHER_BYTES) {
        this.deliverOutput(data);
        return;
      }
      this.stopGathering = afterGathering(() => this.flushGathered(), this.burst.flood);
    }
    this.gathered.push(data);
    this.gatheredBytes += data.byteLength;
    if (this.withoutWindow || this.gatheredBytes >= GATHER_BYTES) this.flushGathered();
  }

  private flushGathered(): void {
    if (this.gatheredBytes === 0) return;
    this.stopGathering?.();
    const data =
      this.gathered.length === 1 ? this.gathered[0]! : Buffer.concat(this.gathered, this.gatheredBytes);
    this.gathered = [];
    this.gatheredBytes = 0;
    this.burst.waited();
    this.deliverOutput(data);
  }

  private deliverOutput(data: Buffer): void {
    if (this.withoutWindow) this.bufferTransferData(data);
    else this.current.send(data, { binary: true });
  }

  /** No window takes output now, and none slows the program down: the newest is kept for the next. */
  private get withoutWindow(): boolean {
    return this.bufferingTransfer || this.detached || this.current.readyState !== this.current.OPEN;
  }

  ping(): void {
    if (this.current.readyState === this.current.OPEN) this.current.ping();
  }

  close(code?: number, reason?: string): void {
    if (this.closed) return;
    this.flushGathered();
    const socket = this.current;
    this.finish();
    if (socket.readyState === socket.OPEN) socket.close(code, reason);
  }

  private readonly handleMessage = (data: Buffer, isBinary: boolean): void => {
    if (!isBinary) {
      try {
        const message = JSON.parse(data.toString('utf8')) as { op?: string };
        if (message.op === 'prepare-transfer') {
          this.flushGathered();
          this.bufferingTransfer = true;
          if (this.current.readyState === this.current.OPEN) {
            this.current.send(JSON.stringify({ op: 'transfer-ready' }));
          }
          return;
        }
        if (message.op === 'cancel-transfer') {
          this.flushGathered();
          this.bufferingTransfer = false;
          this.flushTransferBuffer(this.current);
          return;
        }
        if (message.op === 'auth-response') this.controls.delete('auth-prompt');
        if (message.op === 'host-key-response') this.controls.delete('host-key');
      } catch {
        /* terminal text input */
      }
    }
    this.emit('message', data, isBinary);
  };

  private readonly handleClose = (code: number, reason: Buffer): void => {
    if (this.closed || this.detached) return;
    if (code === 1000 && reason.toString('utf8') === TERMINAL_SESSION_CLOSE_REASON) {
      this.finish();
      return;
    }
    this.detached = true;
    if (this.reattachGraceMs <= 0) {
      this.finish();
      return;
    }
    this.detachTimer = setTimeout(() => {
      this.detachTimer = undefined;
      this.finish();
    }, this.reattachGraceMs);
    this.detachTimer.unref?.();
  };

  private bind(socket: WebSocket): void {
    socket.on('message', this.handleMessage);
    socket.once('close', this.handleClose);
  }

  private unbind(socket: WebSocket): void {
    socket.removeListener('message', this.handleMessage);
    socket.removeListener('close', this.handleClose);
  }

  private flushTransferBuffer(socket: WebSocket): void {
    const buffered = this.transferBuffer.splice(0);
    this.bufferedTransferBytes = 0;
    if (socket.readyState !== socket.OPEN) return;
    for (const data of buffered) socket.send(data, { binary: true });
  }

  /** Keep the newest bounded tail while no renderer can apply backpressure. */
  private bufferTransferData(data: Buffer): void {
    // Copy only the retained tail. A subarray of a large write would pin the entire write.
    const buffered = Buffer.from(data.subarray(-BACKPRESSURE_HIGH));
    if (buffered.byteLength === BACKPRESSURE_HIGH) {
      this.transferBuffer.length = 0;
      this.bufferedTransferBytes = 0;
    }
    while (
      this.transferBuffer.length > 0 &&
      this.bufferedTransferBytes + buffered.byteLength > BACKPRESSURE_HIGH
    ) {
      const removed = this.transferBuffer.shift()!;
      this.bufferedTransferBytes -= removed.byteLength;
    }
    this.transferBuffer.push(buffered);
    this.bufferedTransferBytes += buffered.byteLength;
  }

  private finish(): void {
    if (this.closed) return;
    this.closed = true;
    this.detached = false;
    if (this.detachTimer) clearTimeout(this.detachTimer);
    this.detachTimer = undefined;
    this.transferBuffer.length = 0;
    this.bufferedTransferBytes = 0;
    this.stopGathering?.();
    this.gathered = [];
    this.gatheredBytes = 0;
    this.unbind(this.current);
    this.emit('close');
  }
}

/**
 * /ws/terminal — one socket per terminal tab. Binary frames are terminal
 * bytes both ways; text frames are JSON control (see shared/ws-protocol).
 * The first client frame must be `connect` (shell session) or `dial`
 * (shell-less SSH transport for tunnels); SSH connections may interleave
 * `auth-prompt`/`host-key` round-trips before `ready`.
 */
export function registerTerminalSocket(
  app: FastifyInstance,
  ctx: AppContext,
  options: { reattachGraceMs?: number } = {},
): void {
  const sessions = new Map<string, TransferableTerminalSocket>();
  app.get('/ws/terminal', { websocket: true }, (socket) => {
    const timer = setTimeout(() => socket.close(1008, 'timed out waiting for connect'), CONNECT_TIMEOUT_MS);
    const firstMessage = (data: Buffer, isBinary: boolean): void => {
      clearTimeout(timer);
      socket.removeListener('message', firstMessage);
      if (isBinary) {
        socket.close(1008, 'expected connect or attach');
        return;
      }
      let first: TerminalClientMessage | undefined;
      try {
        const parsed = terminalClientMessageSchema.safeParse(JSON.parse(data.toString('utf8')));
        if (parsed.success) first = parsed.data;
      } catch {
        /* rejected below */
      }
      if (first?.op !== 'connect' && first?.op !== 'dial' && first?.op !== 'attach') {
        socket.close(1008, 'expected connect or attach');
        return;
      }
      if (first.op === 'attach') {
        const session = sessions.get(first.terminalId);
        if (!session?.attach(socket, first.cols, first.rows)) {
          sendControl(socket, {
            op: 'exit',
            code: 1,
            message: 'The terminal session is no longer available.',
            reason: 'disconnected',
          });
          socket.close();
        }
        return;
      }

      const terminalId = `terminal-${nanoid(16)}`;
      const transferable = new TransferableTerminalSocket(
        terminalId,
        socket,
        // Only terminal tabs reattach after a window reload. A shell-less
        // login belongs to its socket and a new window opens its own.
        first.op === 'dial' ? 0 : options.reattachGraceMs,
      );
      sessions.set(terminalId, transferable);
      transferable.once('close', () => sessions.delete(terminalId));
      sendControl(transferable, { op: 'session', terminalId });
      void handleSession(transferable, ctx, app, first).catch((err) => {
        app.log.warn({ err }, 'terminal session failed');
        sendControl(transferable, {
          op: 'exit',
          code: 1,
          message: err instanceof Error ? err.message : String(err),
          reason: 'failed',
        });
        transferable.close();
      });
    };
    socket.once('close', () => clearTimeout(timer));
    socket.on('message', firstMessage);
  });
}
