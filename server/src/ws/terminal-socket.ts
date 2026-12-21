import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { nanoid } from 'nanoid';
import { isKeptTarget, wslLaunch, type ConfigForward, type TerminalServerMessage } from '@muxus/shared';
import {
  TERMINAL_SESSION_CLOSE_REASON,
  terminalClientMessageSchema,
  type TerminalClientMessage,
} from '@muxus/shared/ws-protocol';
import type { AppContext } from '../app.js';
import type { ConnectIo } from '../ssh/connection-manager.js';
import {
  localShellPromptReady,
  localStartupInput,
  ptyStartFailure,
  spawnLocalPty,
  DEFAULT_TERM,
} from '../local/pty-manager.js';
import { ptyEndings } from '../local/pty-endings.js';
import type { WslSession } from '../local/wsl.js';
import { wslRexHost, wslTargetOf, wslTmuxHost, type WslTarget } from '../local/wsl-hosts.js';
import { SerialTransport } from '../serial/serial-transport.js';
import { TelnetTransport } from '../telnet/telnet-transport.js';
import type { TerminalTransport } from '../transports/terminal-transport.js';
import {
  SessionRecorder,
  type SessionLoggingState,
} from '../session-logging/session-recorder.js';
import { resolveLoginSequence, type LoginSequenceHost } from '../login-sequence/resolve.js';
import { LoginSequenceSession } from '../login-sequence/session.js';
import { localProbeRunner, remoteProbeRunner } from '../environments/probe-runner.js';
import type { RexHost } from '../rex/hosts.js';
import { isRexError } from '../rex/protocol.js';
import { localRexDial, sshRexDial } from '../rex/server.js';
import { RexGone, RexTerminal } from '../rex/terminal.js';
import { localTmuxOpen, sshTmuxOpen, type TmuxHost } from '../tmux/hosts.js';
import { TmuxGone, type TmuxTerminal } from '../tmux/link.js';
import { AntiIdleTimer } from './anti-idle.js';
import { PastePacer } from './paste-pacer.js';

const CONNECT_TIMEOUT_MS = 30_000;
const KEEPALIVE_MS = 30_000;
/** Time for a renderer WebSocket to return after sleep or a network handoff. */
export const TERMINAL_REATTACH_GRACE_MS = 15_000;
/** Pause the upstream when the browser socket buffers more than this. */
const BACKPRESSURE_HIGH = 4 * 1024 * 1024;
const BACKPRESSURE_POLL_MS = 50;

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
    return this.current.bufferedAmount + this.bufferedTransferBytes;
  }

  /** Feed the already-consumed first frame into the normal session handler. */
  push(data: Buffer, isBinary: boolean): void {
    this.handleMessage(data, isBinary);
  }

  /** Move this terminal to a new renderer without emitting lifecycle close. */
  attach(socket: WebSocket, cols: number, rows: number): boolean {
    if (this.closed) return false;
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
    if (
      Buffer.isBuffer(data) &&
      options?.binary &&
      (this.bufferingTransfer || this.detached || this.current.readyState !== this.current.OPEN)
    ) {
      this.bufferTransferData(data);
      return;
    }
    if (this.current.readyState === this.current.OPEN) {
      if (options) this.current.send(data, options);
      else this.current.send(data);
    }
  }

  ping(): void {
    if (this.current.readyState === this.current.OPEN) this.current.ping();
  }

  close(code?: number, reason?: string): void {
    if (this.closed) return;
    const socket = this.current;
    this.finish();
    if (socket.readyState === socket.OPEN) socket.close(code, reason);
  }

  private readonly handleMessage = (data: Buffer, isBinary: boolean): void => {
    if (!isBinary) {
      try {
        const message = JSON.parse(data.toString('utf8')) as { op?: string };
        if (message.op === 'prepare-transfer') {
          this.bufferingTransfer = true;
          if (this.current.readyState === this.current.OPEN) {
            this.current.send(JSON.stringify({ op: 'transfer-ready' }));
          }
          return;
        }
        if (message.op === 'cancel-transfer') {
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
    let buffered = Buffer.from(data);
    if (buffered.byteLength >= BACKPRESSURE_HIGH) {
      this.transferBuffer.length = 0;
      buffered = buffered.subarray(buffered.byteLength - BACKPRESSURE_HIGH);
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
      if (!first || !['connect', 'dial', 'attach'].includes(first.op)) {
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
      const stableSocket = transferable as unknown as WebSocket;
      void handleSession(stableSocket, ctx, app, terminalId).catch((err) => {
        app.log.warn({ err }, 'terminal session failed');
        sendControl(stableSocket, {
          op: 'exit',
          code: 1,
          message: err instanceof Error ? err.message : String(err),
          reason: 'failed',
        });
        stableSocket.close();
      });
      transferable.push(data, false);
      sendControl(stableSocket, { op: 'session', terminalId });
    };
    socket.once('close', () => clearTimeout(timer));
    socket.on('message', firstMessage);
  });
}

/** The frames a session waits for: the opening request and the answers to its prompts. */
const CONTROL_ANSWER_OPS = new Set<TerminalClientMessage['op']>([
  'connect',
  'dial',
  'auth-response',
  'host-key-response',
]);

/** Control frames split from the binary stream, with a waiter for the auth round-trips. */
/** How long a WSL distribution may take to answer before the terminal says it is starting. */
const WSL_BOOT_NOTICE_MS = 300;

class ControlChannel {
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

  /** Await the next control frame (connect / auth-response / host-key-response). */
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

async function handleSession(
  socket: WebSocket,
  ctx: AppContext,
  app: FastifyInstance,
  terminalId: string,
): Promise<void> {
  const control = new ControlChannel();
  let writeInput: ((data: Buffer) => void) | undefined;
  let recorder: SessionRecorder | undefined;
  let antiIdle: AntiIdleTimer | undefined;
  let socketOpen = true;

  // Pasted input the backend paces; each kind of session sets how it is written.
  let writePastedInput: ((data: Buffer) => Promise<void>) | undefined;
  const pastePacer = new PastePacer(
    (data) => {
      if (!writePastedInput) return;
      recorder?.input(data);
      antiIdle?.input();
      return writePastedInput(data);
    },
    (progress) => {
      if (progress.state === 'stopped') recorder?.system(`Paste stopped: ${progress.message}`);
      sendControl(socket, { op: 'paste-progress', ...progress });
    },
  );
  // Closing the tab or losing the connection ends the session and the paste.
  socket.once('close', () => pastePacer.close());

  // Keys, and what the terminal sends by itself, such as a focus report. A
  // paced paste keeps its bracket open across its waits, where the program
  // would read them as pasted text; the pacer sends those once it has closed.
  const typeInput = (data: Buffer): void => {
    if (pastePacer.hold(data)) return;
    if (writeInput) recorder?.input(data);
    writeInput?.(data);
    antiIdle?.input();
  };

  socket.on('message', (data: Buffer, isBinary: boolean) => {
    if (isBinary) {
      typeInput(data);
      return;
    }
    try {
      const parsed = terminalClientMessageSchema.safeParse(JSON.parse(data.toString('utf8')));
      if (parsed.success) control.push(parsed.data);
    } catch {
      // Non-JSON text frames are treated as input (some clients send text).
      typeInput(Buffer.from(data.toString('utf8'), 'utf8'));
    }
  });
  socket.on('close', () => {
    socketOpen = false;
    control.close();
    antiIdle?.close();
  });

  let connectTimer: NodeJS.Timeout | undefined;
  const connectMsg = await Promise.race([
    control.next(),
    new Promise<never>((_resolve, reject) => {
      connectTimer = setTimeout(() => reject(new Error('timed out waiting for connect')), CONNECT_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(connectTimer));
  if (connectMsg.op !== 'connect' && connectMsg.op !== 'dial') {
    throw new Error(`expected connect or dial, got ${connectMsg.op}`);
  }
  if (!socketOpen) return;

  const keepalive = setInterval(() => {
    if (socket.readyState === socket.OPEN) socket.ping();
  }, KEEPALIVE_MS);
  socket.on('close', () => clearInterval(keepalive));

  const io: ConnectIo = {
    status: (message, options) => {
      recorder?.system(message);
      sendControl(socket, { op: 'status', message, transient: options?.transient });
    },
    prompt: async (info) => {
      sendControl(socket, { op: 'auth-prompt', ...info });
      const reply = await control.next();
      if (reply.op !== 'auth-response' || reply.cancelled) {
        throw new Error('authentication cancelled');
      }
      return {
        answers: reply.answers,
        rememberPassword: reply.rememberPassword,
        skipped: reply.skipped,
      };
    },
    hostKey: async (challenge) => {
      sendControl(socket, { op: 'host-key', ...challenge });
      const reply = await control.next();
      return reply.op === 'host-key-response' && reply.accept;
    },
  };

  if (connectMsg.op === 'dial') {
    // Shell-less transport (`ssh -N`): the socket holds a dial lease so the
    // client can start forwards on the connId; once those hold their own
    // leases the socket closes and the transport lives on with them.
    const profile = ctx.connections.resolveProfile(connectMsg.profile);
    // A quiet dial is made for something on screen, not for a person waiting
    // at a prompt: whatever the login would ask ends it, and the client is
    // told that an answer was wanted, not that the host cannot be reached.
    let unanswered = false;
    const decline = (): boolean => (unanswered = true);
    const dialIo: ConnectIo = connectMsg.quiet
      ? {
          status: (message, options) => io.status(message, options),
          prompt: () => {
            decline();
            return Promise.reject(new Error('authentication cancelled'));
          },
          hostKey: () => Promise.resolve(!decline()),
          unattended: decline,
        }
      : io;
    let dialLease: Awaited<ReturnType<typeof ctx.connections.connect>>;
    try {
      dialLease = await ctx.connections.connect(profile, dialIo, 'dial', { unattended: connectMsg.quiet === true });
    } catch (err) {
      // What a person asked for fails the way every session does. A quiet
      // dial is tried again and again while a host is out of reach: it tells
      // its client and stays out of the warnings.
      if (!connectMsg.quiet) throw err;
      app.log.debug({ err, target: profile.target, unanswered }, 'quiet dial did not get through');
      sendControl(socket, {
        op: 'exit',
        code: 1,
        message: unanswered
          ? 'The login asks for something only you can give.'
          : err instanceof Error
            ? err.message
            : String(err),
        reason: 'failed',
        ...(unanswered ? { unanswered: true } : {}),
      });
      socket.close();
      return;
    }
    if (!socketOpen) {
      dialLease.release();
      return;
    }
    const conn = dialLease.connection;
    socket.once('close', () => dialLease.release());
    const unsubscribeDialClose = conn.onClose((reason) => {
      sendControl(socket, {
        op: 'exit',
        message: reason ?? 'The SSH transport closed unexpectedly.',
        reason: 'disconnected',
      });
      socket.close();
    });
    socket.once('close', () => unsubscribeDialClose());
    app.log.info({ target: profile.target, host: conn.host, user: conn.user, connId: conn.id, reused: dialLease.reused }, 'ssh transport dialed');
    if (conn.metadataAlias) {
      try {
        ctx.database.recordOpenSshConnection(conn.metadataAlias);
      } catch (err) {
        app.log.warn({ err, target: conn.metadataAlias }, 'could not record recent connection');
      }
    }
    // A dial client closes this socket as soon as it has handed the connection
    // to a forward. Finish any post-auth vault prompt first so closing the dial
    // lease cannot reject the prompt before the password is saved.
    await conn.waitForPostAuth();
    if (!socketOpen) {
      dialLease.release();
      return;
    }
    sendControl(socket, {
      op: 'ready',
      connId: conn.id,
      host: conn.host,
      user: conn.user,
      sftpAvailable: conn.sftpAvailable,
    });
    return;
  }

  const { cols, rows } = connectMsg;
  const profile =
    connectMsg.profile.kind === 'ssh'
      ? ctx.connections.resolveProfile(connectMsg.profile)
      : connectMsg.profile;
  // The host whose keys this session uses, found as the window finds it: by
  // saved-host id, or by the plain ssh_config alias the tab dialed.
  const keysHost = (): LoginSequenceHost | undefined => {
    if (profile.kind === 'local') return undefined;
    if (profile.profileId) return { profileId: profile.profileId };
    const alias =
      profile.kind === 'ssh' ? ctx.connections.listedMetadataAliasFor(profile) : undefined;
    return alias ? { alias } : undefined;
  };
  const hostKeys = () => {
    try {
      const host = keysHost();
      return host ? ctx.database.hostInputKeys(host) : {};
    } catch (err) {
      app.log.warn({ err }, 'could not load the host keys');
      return {};
    }
  };
  const hostEnterKey = () => hostKeys().enterKey ?? 'cr';

  // Input the backend types for the user, such as a vault secret, goes to the
  // transport directly and never through the recorder below. Its Enter is the host's.
  const unregisterInput = ctx.terminalInputs.register(
    terminalId,
    (data) => {
      if (!socketOpen || !writeInput) return false;
      writeInput(data);
      antiIdle?.input();
      return true;
    },
    hostEnterKey,
  );
  socket.once('close', unregisterInput);

  recorder = SessionRecorder.start(
    ctx.database,
    ctx.history,
    app.log,
    profile,
    connectMsg.title,
  );
  const sendLoggingState = (state: SessionLoggingState = recorder.state) =>
    sendControl(socket, { op: 'logging-state', ...state });
  recorder.onStateChange(sendLoggingState);
  const handleLoggingControl = (msg: TerminalClientMessage): boolean => {
    if (msg.op === 'set-title') {
      recorder!.setTitle(msg.title);
      return true;
    }
    if (msg.op !== 'set-logging') return false;
    sendLoggingState(
      recorder!.setState({
        enabled: msg.enabled,
        paused: msg.paused,
        captureInput: msg.captureInput,
        logToFile: msg.logToFile,
        logFilePath: msg.logFilePath,
      }),
    );
    return true;
  };
  const handlePasteControl = (msg: TerminalClientMessage): boolean => {
    if (msg.op === 'paste') pastePacer.enqueue(msg);
    else if (msg.op === 'paste-cancel') pastePacer.cancel();
    else return false;
    return true;
  };
  let loginSequence: LoginSequenceSession | undefined;
  control.intercept = (msg) =>
    handleLoggingControl(msg) ||
    handlePasteControl(msg) ||
    (loginSequence?.handleControl(msg) ?? false);
  sendLoggingState();
  socket.once('close', () => recorder?.end('disconnected'));

  // A host's login sequence sees output from the moment the transport is
  // attached. It belongs to this connect: a reconnect runs it again, a
  // renderer reattaching to the live session does not.
  const prepareLoginSequence = (
    host: () => LoginSequenceHost | undefined,
  ): LoginSequenceSession | undefined => {
    const write = ctx.terminalInputs.writer(terminalId);
    if (!write) return undefined;
    try {
      const target = host();
      const sequence = target && resolveLoginSequence(ctx.database, target);
      if (!sequence) return undefined;
      const session = new LoginSequenceSession({
        sequence,
        vault: ctx.vault,
        write,
        enterKey: hostEnterKey,
        recorder: recorder!,
        send: (message) => sendControl(socket, message),
        log: app.log,
      });
      socket.once('close', () => session.close());
      loginSequence = session;
      return session;
    } catch (err) {
      app.log.warn({ err }, 'could not load the login sequence');
      return undefined;
    }
  };

  // A host's anti-idle text is typed here rather than by the tab, so multi-exec
  // never mirrors it; it is recorded like typed input. SSH, Telnet and serial only.
  // Telnet and serial log in inside the session, so there the first wait starts
  // at the first input, never at a login prompt nobody has answered.
  const startAntiIdle = (
    host: () => LoginSequenceHost | undefined,
    { afterFirstInput = false } = {},
  ): void => {
    try {
      const target = host();
      const setting = target && ctx.database.hostAntiIdle(target);
      if (!setting || !socketOpen) return;
      // Closed with the session by the close handler at the top.
      antiIdle = new AntiIdleTimer(setting, {
        write: (data) => {
          if (!writeInput) return;
          recorder?.input(data);
          writeInput(data);
        },
        busy: () => pastePacer.running || (loginSequence?.running ?? false),
        enterKey: hostEnterKey,
      });
      if (afterFirstInput) antiIdle.startAfterFirstInput();
      else antiIdle.start();
    } catch (err) {
      app.log.warn({ err }, 'could not load the anti-idle setting');
    }
  };

  // A terminal a server on the host keeps running, Rex or tmux: attached to
  // on this computer or through the host's SSH connection, instead of a shell
  // started for this tab. Closing the tab leaves it running.
  if ((profile.kind === 'local' || profile.kind === 'ssh') && isKeptTarget(profile.environment)) {
    const target = profile.environment;
    const lease =
      profile.kind === 'ssh'
        ? await ctx.connections.connect(profile, io, 'terminal', { freshTransport: connectMsg.freshTransport })
        : undefined;
    const conn = lease?.connection;
    const release = () => {
      if (!lease || !conn) return;
      lease.release();
      if (ctx.connections.leaseCount(conn.id, ['terminal']) === 0) {
        ctx.forwards.stopSessionForConnection(conn.id);
      }
    };
    if (!socketOpen) {
      release();
      return;
    }
    socket.once('close', release);
    // A session a WSL distribution keeps: reached through wsl.exe, in a distribution that runs.
    // A stopped one is started for the tab, also for one that comes back with the window, as
    // a host is dialed again for its tab. Only the lists of sessions start nothing.
    let inWsl: (WslTarget & { session?: WslSession }) | undefined;
    const asked = profile.kind === 'local' && process.platform === 'win32' ? wslTargetOf(profile) : undefined;
    if (asked) {
      const distribution = await ctx.wsl.resolve(asked.distribution);
      if (!socketOpen) return;
      const options = ['-d', distribution, ...(asked.user ? ['-u', asked.user] : [])];
      const booting = setTimeout(() => io.status(`Starting ${distribution} …`, { transient: true }), WSL_BOOT_NOTICE_MS);
      let session: WslSession | undefined;
      try {
        session = await ctx.wsl.prepare({ distribution, options, command: true });
      } finally {
        clearTimeout(booting);
      }
      if (!socketOpen) return;
      inWsl = { distribution, ...(asked.user ? { user: asked.user } : {}), ...(session ? { session } : {}) };
      // While the tab is attached the distribution runs anyway, and its lists are read live.
      socket.once('close', ctx.wsl.use(distribution));
    }
    // A tab that asked for a session of its own: one key for every try, so they make one.
    const startKey = target.startNew && !target.session ? nanoid() : undefined;
    const wanted = {
      sessionId: target.session,
      sessionName: target.name,
      ...(startKey ? { startKey } : {}),
      blockId: target.block,
      // A tab nobody asked for just now attaches to what is there and starts nothing.
      create: !connectMsg.unattended,
      cols,
      rows,
    };
    let terminal: RexTerminal | TmuxTerminal;
    try {
      if (target.kind === 'rex') {
        const host: RexHost = conn
          ? {
              key: conn.id,
              run: remoteProbeRunner(conn.transport),
              dial: (rexSocket) => sshRexDial(conn.transport, rexSocket),
            }
          : inWsl
            ? wslRexHost(inWsl)
            : { key: 'local', run: localProbeRunner(), dial: localRexDial };
        io.status('Attaching to the Rex terminal …', { transient: true });
        const attach = async (fresh: boolean) =>
          RexTerminal.attach({
            ...wanted,
            // A tab that wants a terminal there starts a server that is not running.
            dial: await ctx.rex.dial(host, { start: true, fresh }),
            client: ctx.rex.client,
            exclusive: (work) => ctx.rex.exclusive(host, work),
          });
        try {
          terminal = await attach(false);
        } catch (error) {
          // What was remembered about the server may be out of date: ask the host again.
          if (!isRexError(error, 'connection') || !socketOpen) throw error;
          terminal = await attach(true);
        }
      } else {
        const host: TmuxHost = conn
          ? { key: conn.id, run: remoteProbeRunner(conn.transport), open: sshTmuxOpen(conn.transport) }
          : inWsl
            ? wslTmuxHost(inWsl)
            : { key: 'local', run: localProbeRunner(), open: localTmuxOpen() };
        io.status('Attaching to the tmux pane …', { transient: true });
        terminal = await ctx.tmux.attach(host, wanted);
      }
    } catch (error) {
      if (!(error instanceof RexGone) && !(error instanceof TmuxGone)) throw error;
      // Not a failed connection: the session ended while nothing showed it.
      recorder.end('completed');
      sendControl(socket, { op: 'exit', message: error.message, reason: 'completed' });
      socket.close();
      return;
    }
    if (!socketOpen) {
      terminal.close();
      return;
    }
    const kept = terminal;
    // The session is to outlive this tab, and Muxus: its distribution is kept running for it.
    if (inWsl) ctx.wsl.sessionStarted(inWsl.distribution);
    if (conn) {
      // Reaching the server took a command on the host, so its other tools may be asked too.
      conn.noteRanCommand();
      const unsubscribeHealth = conn.onHealth((state) =>
        sendControl(socket, { op: 'connection-health', state }),
      );
      const unsubscribeClose = conn.onClose((reason) =>
        kept.lost(reason ?? 'The SSH transport closed unexpectedly.'),
      );
      socket.once('close', () => {
        unsubscribeHealth();
        unsubscribeClose();
      });
    }
    // What the server says of the session meanwhile: a new name, a change the
    // lists show, a link a program wants opened where the person sits, the
    // size a pane really has, the folder its program is in. Heard before the
    // screen is passed on, so that a window knows the size of what it is about
    // to draw.
    if (kept instanceof RexTerminal) {
      socket.once(
        'close',
        kept.onNotice((notice) => {
          if (notice.type === 'renamed') sendControl(socket, { op: 'kept-session', name: notice.name });
          else if (notice.type === 'changed') sendControl(socket, { op: 'kept-session' });
          else if (socket.readyState === socket.OPEN) {
            sendControl(socket, { op: 'rex-open', id: notice.id, url: notice.url });
          } else kept.answerOpen(notice.id, { ok: false, message: 'No Muxus window shows this terminal.' });
        }),
      );
    } else {
      socket.once(
        'close',
        kept.onNotice((notice) => {
          if (notice.type === 'renamed') sendControl(socket, { op: 'kept-session', name: notice.name });
          else if (notice.type === 'changed') sendControl(socket, { op: 'kept-session' });
          else if (notice.type === 'folder') sendControl(socket, { op: 'terminal-cwd', cwd: notice.path });
          else sendControl(socket, { op: 'terminal-size', cols: notice.cols, rows: notice.rows });
        }),
      );
    }
    attachTerminalTransport(
      socket,
      control,
      kept,
      (writer) => {
        writeInput = writer;
      },
      conn?.id ?? `local-${process.pid}`,
      recorder,
      handleLoggingControl,
      undefined,
      {
        ...(conn ? { host: conn.host, user: conn.user, sftpAvailable: conn.sftpAvailable } : {}),
        ...(inWsl?.session
          ? { wsl: { distribution: inWsl.session.distribution, home: inWsl.session.home, cwd: inWsl.session.home } }
          : {}),
        kept: {
          session: kept.sessionId,
          block: kept.blockId,
          ...(kept.sessionName ? { name: kept.sessionName } : {}),
        },
      },
    );
    socket.once('close', kept.onData((data) => pastePacer.output(data)));
    if (kept instanceof RexTerminal) {
      const handleControl = control.onMessage;
      control.onMessage = (msg) => {
        if (msg.op !== 'rex-open-result') {
          handleControl?.(msg);
          return;
        }
        kept.answerOpen(msg.id, msg.ok ? { ok: true } : { ok: false, ...(msg.message ? { message: msg.message } : {}) });
      };
    }
    writePastedInput = drainedWriter(kept);
    app.log.info(
      { host: conn?.host ?? 'local', session: kept.sessionId, block: kept.blockId },
      `${target.kind} terminal attached`,
    );
    try {
      if (profile.kind === 'ssh') {
        if (profile.profileId) ctx.database.recordSavedHostConnection(profile.profileId);
        else if (conn?.metadataAlias) ctx.database.recordOpenSshConnection(conn.metadataAlias);
      }
    } catch (err) {
      app.log.warn({ err }, 'could not record recent connection');
    }
    return;
  }

  if (profile.kind === 'local') {
    // A shell in a distribution, or a container, pod or console entered from inside one.
    const launch = process.platform === 'win32' ? wslLaunch(profile) : undefined;
    let wsl: WslSession | undefined;
    if (launch) {
      // A running distribution answers at once; a stopped one boots first. So does one whose
      // tab comes back with the window: the shells that were open are open again.
      const booting = setTimeout(
        () => io.status(`Starting ${launch.distribution ?? 'WSL'} …`, { transient: true }),
        WSL_BOOT_NOTICE_MS,
      );
      try {
        wsl = await ctx.wsl.prepare(profile.environment ? { ...launch, command: true } : launch);
      } finally {
        clearTimeout(booting);
      }
      if (!socketOpen) return;
      // While the tab is open the distribution runs anyway, and what it keeps is read live.
      if (wsl) socket.once('close', ctx.wsl.use(wsl.distribution));
    }
    const { pty, shell } = spawnLocalPty(profile, cols, rows, wsl, ctx.config.systemLocale);
    let startupInput = localStartupInput(profile.startupCommand);
    let startupOutput = '';
    writeInput = (data) => pty.write(data.toString('utf8'));
    writePastedInput = async (data) => {
      pty.write(data.toString('utf8'));
    };
    control.onMessage = (msg) => {
      if (handleLoggingControl(msg)) return;
      if (msg.op === 'resize') pty.resize(msg.cols, msg.rows);
    };
    // The PTY hands over about half a kilobyte at a time: output read within a
    // millisecond goes out as one frame, and a window or a session history that
    // falls behind pauses the shell, as it pauses every other transport.
    let pending: Buffer[] = [];
    let pendingBytes = 0;
    let paused = false;
    let shellExited = false;
    let resumeTimer: NodeJS.Timeout | undefined;
    const resumeWhenDrained = () => {
      if (socket.bufferedAmount >= BACKPRESSURE_HIGH / 2 || recorder?.historyBehind()) {
        // node-pty discards what a paused PTY still holds 200 ms after the shell
        // exits, so a shell that has exited is read to the end, backlog or not.
        if (processExists(pty.pid)) return;
        shellExited = true;
      }
      clearInterval(resumeTimer);
      paused = false;
      pty.resume();
    };
    const flushOutput = () => {
      if (pendingBytes === 0) return;
      const chunk = pending.length === 1 ? pending[0]! : Buffer.concat(pending, pendingBytes);
      pending = [];
      pendingBytes = 0;
      if (socket.readyState !== socket.OPEN) return;
      socket.send(chunk, { binary: true });
      if (!paused && !shellExited && (socket.bufferedAmount > BACKPRESSURE_HIGH || recorder?.historyBehind())) {
        paused = true;
        pty.pause();
        resumeTimer = setInterval(resumeWhenDrained, BACKPRESSURE_POLL_MS);
      }
    };
    pty.onData((data) => {
      recorder?.output(data);
      const chunk = Buffer.from(data, 'utf8');
      if (pendingBytes === 0) setTimeout(flushOutput, 1);
      pending.push(chunk);
      pendingBytes += chunk.length;
      if (startupInput) {
        startupOutput = `${startupOutput}${data}`.slice(-8192);
        if (localShellPromptReady(startupOutput)) {
          const input = startupInput;
          startupInput = undefined;
          startupOutput = '';
          pty.write(input);
        }
      }
    });
    pty.onExit(({ exitCode }) => {
      flushOutput();
      const failure = ptyStartFailure({ pid: pty.pid, exitCode, shell, cwd: profile.cwd });
      recorder?.end(failure ? 'failed' : 'completed');
      const end = (message?: string) => {
        sendControl(socket, {
          op: 'exit',
          code: exitCode,
          ...(message ? { message } : {}),
          reason: failure ? 'failed' : 'completed',
        });
        socket.close();
      };
      if (failure) {
        end(failure);
        return;
      }
      // Stopping a distribution ends its shells with a status that does not say so.
      if (!wsl || exitCode === 0) end();
      else {
        const { distribution } = wsl;
        void ctx.wsl
          .isRunning(distribution)
          .then((running) => end(running ? undefined : `“${distribution}” was stopped.`), () => end());
      }
    });
    socket.on('close', () => {
      clearInterval(resumeTimer);
      // ConPTY waits for its output to drain when it is closed.
      if (paused) pty.resume();
      ptyEndings.end(pty);
    });
    sendControl(socket, {
      op: 'ready',
      connId: `local-${process.pid}`,
      // A container's paths are its own, not those of the distribution it is entered from.
      ...(wsl && !profile.environment
        ? { wsl: { distribution: wsl.distribution, home: wsl.home, cwd: wsl.cwd } }
        : {}),
    });
    return;
  }

  if (profile.kind === 'serial') {
    io.status(`Opening ${profile.path} at ${profile.baudRate} baud …`, {
      transient: true,
    });
    const transport = await SerialTransport.connect(profile);
    if (!socketOpen) {
      transport.close();
      return;
    }
    const savedHost = () => (profile.profileId ? { profileId: profile.profileId } : undefined);
    attachTerminalTransport(
      socket,
      control,
      transport,
      (writer) => {
        writeInput = writer;
      },
      `serial-${nanoid(10)}`,
      recorder,
      handleLoggingControl,
      prepareLoginSequence(savedHost),
    );
    socket.once('close', transport.onData((data) => pastePacer.output(data)));
    writePastedInput = drainedWriter(transport);
    startAntiIdle(savedHost, { afterFirstInput: true });
    app.log.info(
      { path: profile.path, baudRate: profile.baudRate },
      'serial session established',
    );
    if (profile.profileId) ctx.database.recordSavedHostConnection(profile.profileId);
    return;
  }

  if (profile.kind === 'telnet') {
    io.status(`Connecting to ${profile.host}:${profile.port} over Telnet …`, {
      transient: true,
    });
    const transport = await TelnetTransport.connect(profile, cols, rows);
    if (!socketOpen) {
      transport.close();
      return;
    }
    const savedHost = () => (profile.profileId ? { profileId: profile.profileId } : undefined);
    attachTerminalTransport(
      socket,
      control,
      transport,
      (writer) => {
        writeInput = writer;
      },
      `telnet-${nanoid(10)}`,
      recorder,
      handleLoggingControl,
      prepareLoginSequence(savedHost),
    );
    socket.once('close', transport.onData((data) => pastePacer.output(data)));
    writePastedInput = drainedWriter(transport);
    startAntiIdle(savedHost, { afterFirstInput: true });
    app.log.info({ host: profile.host, port: profile.port }, 'telnet session established');
    if (profile.profileId) ctx.database.recordSavedHostConnection(profile.profileId);
    return;
  }

  if (ctx.connections.usesSystemOpenSsh(profile)) {
    const session = ctx.systemOpenSsh.start(
      profile,
      cols,
      rows,
      ctx.connections.sftpAllowedFor(profile),
    );
    if (!socketOpen) {
      session.close();
      return;
    }
    attachTerminalTransport(
      socket,
      control,
      session,
      (writer) => {
        writeInput = writer;
      },
      session.id,
      recorder,
      handleLoggingControl,
      // A container or console session never shows the host's own prompts.
      profile.environment ? undefined : prepareLoginSequence(keysHost),
      { sftpAvailable: session.sftpAvailable, systemOpenSsh: true },
    );
    socket.once('close', session.onData((data) => pastePacer.output(data)));
    writePastedInput = drainedWriter(session);
    // ssh may be asking for a password, which anti-idle text must not answer.
    startAntiIdle(keysHost, { afterFirstInput: true });
    app.log.info({ target: profile.target, connId: session.id }, 'system openssh session started');
    try {
      const alias = ctx.connections.listedMetadataAliasFor(profile);
      if (profile.profileId) ctx.database.recordSavedHostConnection(profile.profileId);
      else if (alias) ctx.database.recordOpenSshConnection(alias);
    } catch (err) {
      app.log.warn({ err, target: profile.target }, 'could not record recent connection');
    }
    return;
  }

  // --- SSH ---
  const { lease: terminalLease, stream, transport, summary } = await ctx.connections.connectShell(
    profile,
    io,
    cols,
    rows,
    DEFAULT_TERM,
    {
      freshTransport: connectMsg.freshTransport,
      cwd: connectMsg.cwd,
      // The pty advertises the Backspace the window sends as its erase character.
      backspaceKey: hostKeys().backspaceKey,
    },
  );
  const conn = terminalLease.connection;
  // The last terminal closes its session forwards even if a background
  // login shares the transport. Independent tunnels keep their own leases.
  const releaseSession = () => {
    // On a shared transport the connection (and the remote shell with it)
    // outlives this tab, so the channel must be closed explicitly.
    stream.close();
    terminalLease.release();
    if (ctx.connections.leaseCount(conn.id, ['terminal']) === 0) {
      ctx.forwards.stopSessionForConnection(conn.id);
    }
  };
  if (!socketOpen) {
    releaseSession();
    return;
  }
  socket.once('close', releaseSession);
  const unsubscribeHealth = conn.onHealth((state) =>
    sendControl(socket, { op: 'connection-health', state }),
  );
  socket.once('close', () => unsubscribeHealth());

  // Every multiplexed alias contributes its resolved *Forward rules to the
  // shared transport. startConfig deduplicates rules already started by a
  // sibling session and collapses concurrent attempts for the same listener.
  const configForwardIds: string[] = [];
  const runningForwards: ConfigForward[] = [];
  for (const fwd of conn.configForwards) {
    if (!socketOpen) break;
    try {
      const started = await ctx.forwards.startConfig({
        connId: conn.id,
        type: fwd.type,
        bindPort: fwd.bindPort,
        targetHost: fwd.targetHost,
        targetPort: fwd.targetPort,
      });
      if (started.started) configForwardIds.push(started.info.id);
      runningForwards.push(fwd);
    } catch (err) {
      sendControl(socket, { op: 'status', message: `forward -${fwd.type[0]?.toUpperCase()} ${fwd.bindPort} failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  if (!socketOpen) {
    // The tab disappeared before setup reached `ready`; do not leave
    // half-created config forwards running with no visible owning session.
    // releaseSession already ran via the close handler.
    if (ctx.connections.leaseCount(conn.id, ['terminal']) === 0) {
      for (const id of configForwardIds) ctx.forwards.stop(id);
    }
    return;
  }

  writeInput = (data) => stream.write(data);
  // The callback runs once the channel window has taken the data.
  writePastedInput = (data) =>
    new Promise((resolve) => {
      stream.write(data, () => resolve());
    });
  control.onMessage = (msg) => {
    if (handleLoggingControl(msg)) return;
    if (msg.op === 'resize') stream.resize(msg.cols, msg.rows);
    else if (msg.op === 'send-break') {
      // The window offers BREAK on serial and Telnet lines only.
      answerBreak(socket, () => Promise.resolve('BREAK is not available over SSH.'));
    }
  };
  const sshHost = (): LoginSequenceHost | undefined => {
    if (profile.profileId) return { profileId: profile.profileId };
    const alias = ctx.connections.metadataAliasFor(profile);
    return alias ? { alias } : undefined;
  };
  // A host's login sequence answers the host's own prompts; a container or
  // console session never shows them.
  const sshLoginSequence = profile.environment ? undefined : prepareLoginSequence(sshHost);

  // Flow control: a runaway `cat hugefile` must neither balloon the ws buffer
  // nor outrun session history. The drain poll only runs while paused, so an idle session sets no timer.
  let paused = false;
  let resumeTimer: NodeJS.Timeout | undefined;
  const resumeWhenDrained = () => {
    if (socket.bufferedAmount >= BACKPRESSURE_HIGH / 2 || recorder?.historyBehind()) return;
    clearInterval(resumeTimer);
    paused = false;
    stream.resume();
  };

  stream.on('data', (chunk: Buffer) => {
    recorder?.output(chunk);
    sshLoginSequence?.output(chunk);
    pastePacer.output(chunk);
    if (socket.readyState !== socket.OPEN) return;
    socket.send(chunk, { binary: true });
    if (!paused && (socket.bufferedAmount > BACKPRESSURE_HIGH || recorder?.historyBehind())) {
      paused = true;
      stream.pause();
      resumeTimer = setInterval(resumeWhenDrained, BACKPRESSURE_POLL_MS);
    }
  });
  let exitCode: number | undefined;
  let receivedExit = false;
  stream.on('exit', (code: number | null) => {
    receivedExit = true;
    exitCode = code ?? undefined;
  });
  let finished = false;
  const finish = (
    reason: 'completed' | 'failed' | 'disconnected',
    message?: string,
  ) => {
    if (finished) return;
    finished = true;
    recorder?.end(
      reason === 'failed'
        ? 'failed'
        : reason === 'disconnected'
          ? 'disconnected'
          : 'completed',
    );
    sendControl(socket, { op: 'exit', code: exitCode, message, reason });
    socket.close();
  };
  stream.on('error', (error: Error) => finish('failed', error.message));
  stream.on('close', () =>
    receivedExit
      ? finish('completed')
      : finish('disconnected', 'The SSH channel closed without an exit status.'),
  );
  const unsubscribeClose = conn.onClose((reason) =>
    finish('disconnected', reason ?? 'The SSH transport closed unexpectedly.'),
  );
  socket.on('close', () => {
    clearInterval(resumeTimer);
    unsubscribeClose();
  });

  app.log.info({ target: profile.target, host: conn.host, user: conn.user, connId: conn.id, transport }, 'ssh session established');
  if (profile.profileId) {
    try {
      ctx.database.recordSavedHostConnection(profile.profileId);
    } catch (err) {
      app.log.warn({ err, profileId: profile.profileId }, 'could not record recent connection');
    }
  }
  if (conn.metadataAlias) {
    try {
      ctx.database.recordOpenSshConnection(conn.metadataAlias);
    } catch (err) {
      app.log.warn({ err, target: conn.metadataAlias }, 'could not record recent connection');
    }
  }
  // Started before `ready`, so the tab learns a sequence is running before it
  // would type anything of its own (a tmux reattach waits for the sequence).
  sshLoginSequence?.start();
  sendControl(socket, {
    op: 'ready',
    connId: conn.id,
    host: conn.host,
    user: conn.user,
    sftpAvailable: conn.sftpAvailable,
    summary: { ...summary, forwards: runningForwards },
  });
  startAntiIdle(sshHost);
}

/** Attach a byte transport to the terminal socket with shared flow control. */
function attachTerminalTransport(
  socket: WebSocket,
  control: ControlChannel,
  transport: TerminalTransport,
  setWriteInput: (writer: (data: Buffer) => void) => void,
  connId: string,
  recorder: SessionRecorder,
  handleLoggingControl: (msg: TerminalClientMessage) => boolean,
  loginSequence: LoginSequenceSession | undefined,
  readyFields: Partial<Omit<Extract<TerminalServerMessage, { op: 'ready' }>, 'op' | 'connId'>> = {},
): void {
  setWriteInput((data) => transport.write(data));
  control.onMessage = (msg) => {
    if (handleLoggingControl(msg)) return;
    if (msg.op === 'resize') transport.resize(msg.cols, msg.rows);
    else if (msg.op === 'colors') {
      const { op: _op, ...colors } = msg;
      transport.setColors?.(colors);
    } else if (msg.op === 'send-break') {
      answerBreak(socket, () => transport.sendBreak().then(() => undefined));
    }
  };

  let paused = false;
  let closed = false;
  let resumeTimer: NodeJS.Timeout | undefined;
  const resumeWhenDrained = () => {
    if (socket.bufferedAmount >= BACKPRESSURE_HIGH / 2 || recorder.historyBehind()) return;
    clearInterval(resumeTimer);
    paused = false;
    transport.resume();
  };

  const unsubscribeData = transport.onData((data) => {
    recorder.output(data);
    loginSequence?.output(data);
    if (socket.readyState !== socket.OPEN) return;
    socket.send(data, { binary: true });
    if (!paused && (socket.bufferedAmount > BACKPRESSURE_HIGH || recorder.historyBehind())) {
      paused = true;
      transport.pause();
      resumeTimer = setInterval(resumeWhenDrained, BACKPRESSURE_POLL_MS);
    }
  });
  let finished = false;
  const finish = (
    reason: 'completed' | 'failed' | 'disconnected',
    message?: string,
    code?: number,
  ) => {
    if (finished) return;
    finished = true;
    recorder.end(reason === 'failed' ? 'failed' : reason === 'disconnected' ? 'disconnected' : 'completed');
    sendControl(socket, { op: 'exit', ...(code === undefined ? {} : { code }), message, reason });
    socket.close();
  };
  const unsubscribeError = transport.onError((error) => finish('failed', error.message));
  const unsubscribeClose = transport.onClose(() => {
    const ending = transport.ending?.();
    finish(ending?.reason ?? 'completed', ending?.message, ending?.code);
  });

  socket.once('close', () => {
    if (closed) return;
    closed = true;
    clearInterval(resumeTimer);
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
function answerBreak(socket: WebSocket, send: () => Promise<string | undefined>): void {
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

function sendControl(socket: WebSocket, msg: TerminalServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
}

/** Signal 0 only asks whether the process is still there. */
function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the shell became another user (su -), but it is still running.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
