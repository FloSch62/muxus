import type { WebSocket } from 'ws';
import type { TerminalServerMessage } from '@muxus/shared';
import type { TerminalClientMessage } from '@muxus/shared/ws-protocol';
import type { TerminalTransport } from '../transports/terminal-transport.js';
import type { SessionRecorder } from '../session-logging/session-recorder.js';
import type { LoginSequenceSession } from '../login-sequence/session.js';
import type { PastePacer } from './paste-pacer.js';
import type { TransferableTerminalSocket } from './terminal-socket.js';

/** Pause the upstream when the browser socket buffers more than this. */
export const BACKPRESSURE_HIGH = 4 * 1024 * 1024;
const BACKPRESSURE_POLL_MS = 50;

/** How long a WSL distribution may take to answer before the terminal says it is starting. */
export const WSL_BOOT_NOTICE_MS = 300;

/** Only answers to interactive prompts can settle a pending login. */
const CONTROL_ANSWER_OPS = new Set<TerminalClientMessage['op']>([
  'auth-response',
  'host-key-response',
]);

/** Control frames split from the binary stream, with a waiter for the auth round-trips. */
export class ControlChannel {
  private waiters: Array<{
    resolve: (msg: TerminalClientMessage) => void;
    reject: (error: Error) => void;
  }> = [];
  private closed = false;
  private handler: ((msg: TerminalClientMessage) => void) | undefined;
  /** The newest size the window reported before a session could take it. */
  private pendingResize: TerminalClientMessage | undefined;
  intercept: ((msg: TerminalClientMessage) => boolean) | undefined;

  get onMessage(): ((msg: TerminalClientMessage) => void) | undefined {
    return this.handler;
  }

  /** Attaching a session hands it the size the window reached while it connected. */
  set onMessage(handler: ((msg: TerminalClientMessage) => void) | undefined) {
    this.handler = handler;
    const resize = this.pendingResize;
    if (!handler || !resize) return;
    this.pendingResize = undefined;
    handler(resize);
  }

  push(msg: TerminalClientMessage): void {
    if (this.intercept?.(msg)) return;
    // Only an answer may settle a waiter: a window resized while a password
    // or host-key dialog is open must not cancel the login.
    if (CONTROL_ANSWER_OPS.has(msg.op)) {
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter.resolve(msg);
        return;
      }
    }
    if (this.handler) this.handler(msg);
    // A BREAK has no line to go to until the session is attached; a resize
    // waits for it.
    else if (msg.op === 'resize') this.pendingResize = msg;
  }

  /** Await the next auth or host key response. */
  next(): Promise<TerminalClientMessage> {
    if (this.closed) return Promise.reject(new Error('connection closed'));
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const error = new Error('connection closed');
    for (const waiter of this.waiters.splice(0)) waiter.reject(error);
  }
}

export type ConnectMessage = Extract<TerminalClientMessage, { op: 'connect' }>;
export type ReadyFields = Partial<Omit<Extract<TerminalServerMessage, { op: 'ready' }>, 'op' | 'connId'>>;

export interface TerminalSession {
  socket: TransferableTerminalSocket;
  control: ControlChannel;
  recorder: SessionRecorder;
  pastePacer: PastePacer;
  setInput(write: (data: Buffer) => void, paste: (data: Buffer) => Promise<void>): void;
}

/**
 * Poll only while paused. Both the renderer and the history writer must catch up; the
 * writer also says when it has, as it would otherwise stand idle until the next look.
 */
export function terminalOutput(
  socket: TransferableTerminalSocket,
  recorder: SessionRecorder,
  source: Pick<TerminalTransport, 'pause' | 'resume'>,
  mustDrain?: () => boolean,
) {
  let paused = false;
  let draining = false;
  let resumeTimer: NodeJS.Timeout | undefined;
  let stopWaiting: (() => void) | undefined;
  const caughtUp = () => socket.bufferedAmount < BACKPRESSURE_HIGH / 2 && !recorder.historyBehind();
  const stopWatching = () => {
    clearInterval(resumeTimer);
    stopWaiting?.();
    stopWaiting = undefined;
  };
  const resume = () => {
    stopWatching();
    paused = false;
    source.resume();
  };
  const resumeWhenDrained = () => {
    if (!caughtUp()) {
      if (!mustDrain?.()) return;
      draining = true;
    }
    resume();
  };
  return {
    send(data: Buffer) {
      if (socket.readyState !== socket.OPEN) return;
      socket.send(data, { binary: true });
      if (paused || draining) return;
      if (socket.bufferedAmount > BACKPRESSURE_HIGH || recorder.historyBehind()) {
        paused = true;
        source.pause();
        resumeTimer = setInterval(resumeWhenDrained, BACKPRESSURE_POLL_MS);
        stopWaiting = recorder.onHistoryCaughtUp(() => {
          if (caughtUp()) resume();
        });
      }
    },
    close() {
      stopWatching();
      return paused;
    },
  };
}

/** The channel and its upstream connection can both report the same exit. */
export function terminalExit({ socket, recorder }: TerminalSession) {
  let finished = false;
  return (
    reason: 'completed' | 'failed' | 'disconnected',
    message?: string,
    code?: number,
  ) => {
    if (finished) return;
    finished = true;
    recorder.end(reason);
    sendControl(socket, { op: 'exit', ...(code === undefined ? {} : { code }), message, reason });
    socket.close();
  };
}

/** Attach a byte transport to the terminal socket with shared flow control. */
export function attachTerminalTransport(
  session: TerminalSession,
  transport: TerminalTransport,
  connId: string,
  loginSequence?: LoginSequenceSession,
  readyFields: ReadyFields = {},
): void {
  const { socket, control, recorder, pastePacer } = session;
  session.setInput((data) => transport.write(data), drainedWriter(transport));
  control.onMessage = (msg) => {
    if (msg.op === 'resize') transport.resize(msg.cols, msg.rows);
    else if (msg.op === 'colors') {
      const { op: _op, ...colors } = msg;
      transport.setColors?.(colors);
    } else if (msg.op === 'send-break') {
      answerBreak(socket, () => transport.sendBreak().then(() => undefined));
    }
  };

  const output = terminalOutput(socket, recorder, transport);
  const unsubscribeData = transport.onData((data) => {
    recorder.output(data);
    loginSequence?.output(data);
    output.send(data);
    pastePacer.output(data);
  });
  const finish = terminalExit(session);
  const unsubscribeError = transport.onError((error) => finish('failed', error.message));
  const unsubscribeClose = transport.onClose(() => {
    const ending = transport.ending?.();
    finish(ending?.reason ?? 'completed', ending?.message, ending?.code);
  });

  socket.once('close', () => {
    output.close();
    unsubscribeData();
    unsubscribeError();
    unsubscribeClose();
    transport.close();
  });
  loginSequence?.start();
  sendControl(socket, { op: 'ready', connId, ...readyFields });
}

/** Write to a byte transport, settling once it has sent the bytes on. */
function drainedWriter(transport: TerminalTransport): (data: Buffer) => Promise<void> {
  return (data) => {
    transport.write(data);
    return transport.drain();
  };
}

/** Send a BREAK and report the outcome; `send` resolves to why it did not go out, if it did not. */
export function answerBreak(socket: TransferableTerminalSocket, send: () => Promise<string | undefined>): void {
  send().then(
    (problem) =>
      sendControl(
        socket,
        problem ? { op: 'break-result', ok: false, message: problem } : { op: 'break-result', ok: true },
      ),
    (error: unknown) =>
      sendControl(socket, {
        op: 'break-result',
        ok: false,
        message: `Could not send BREAK: ${error instanceof Error ? error.message : String(error)}`,
      }),
  );
}

export function sendControl(socket: WebSocket | TransferableTerminalSocket, msg: TerminalServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
}
