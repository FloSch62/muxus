import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import { isKeptTarget, type ConfigForward } from '@muxus/shared';
import { terminalClientMessageSchema, type TerminalClientMessage } from '@muxus/shared/ws-protocol';
import type { AppContext } from '../app.js';
import type { ConnectIo } from '../ssh/connection-manager.js';
import { DEFAULT_TERM } from '../local/pty-manager.js';
import { SerialTransport } from '../serial/serial-transport.js';
import { TelnetTransport } from '../telnet/telnet-transport.js';
import { SessionRecorder, type SessionLoggingState } from '../session-logging/session-recorder.js';
import { resolveLoginSequence, type LoginSequenceHost } from '../login-sequence/resolve.js';
import { LoginSequenceSession } from '../login-sequence/session.js';
import { AntiIdleTimer } from './anti-idle.js';
import { PastePacer } from './paste-pacer.js';
import type { TransferableTerminalSocket } from './terminal-socket.js';
import {
  ControlChannel,
  type TerminalSession,
  terminalOutput,
  terminalExit,
  attachTerminalTransport,
  answerBreak,
  sendControl,
} from './terminal-channel.js';
import { attachKeptTerminal } from './kept-terminal.js';
import { attachLocalTerminal } from './local-terminal.js';

const KEEPALIVE_MS = 30_000;

export async function handleSession(
  socket: TransferableTerminalSocket,
  ctx: AppContext,
  app: FastifyInstance,
  connectMsg: Extract<TerminalClientMessage, { op: 'connect' | 'dial' }>,
): Promise<void> {
  const { terminalId } = socket;
  const abandoned = new AbortController();
  const control = new ControlChannel();
  let writeInput: ((data: Buffer) => void) | undefined;
  let recorder: SessionRecorder | undefined;
  let antiIdle: AntiIdleTimer | undefined;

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
    abandoned.abort();
    pastePacer.close();
    control.close();
    antiIdle?.close();
    clearInterval(keepalive);
  });

  const keepalive = setInterval(() => {
    if (socket.readyState === socket.OPEN) socket.ping();
  }, KEEPALIVE_MS);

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
    signal: abandoned.signal,
  };

  if (connectMsg.op === 'dial') return dialTransport(socket, ctx, app, io, connectMsg);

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
      if (socket.readyState !== socket.OPEN || !writeInput) return false;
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
    connectMsg.logging,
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
      if (!setting || socket.readyState !== socket.OPEN) return;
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

  const session: TerminalSession = {
    socket, control, recorder, pastePacer,
    setInput(write, paste) {
      writeInput = write;
      writePastedInput = paste;
    },
  };
  if ((profile.kind === 'local' || profile.kind === 'ssh') && isKeptTarget(profile.environment)) {
    return attachKeptTerminal(session, ctx, app, io, profile, profile.environment, connectMsg);
  }
  if (profile.kind === 'local') return attachLocalTerminal(session, ctx, io, profile, cols, rows, connectMsg.cwd);

  if (profile.kind === 'serial' || profile.kind === 'telnet') {
    const message = profile.kind === 'serial'
      ? `Opening ${profile.path} at ${profile.baudRate} baud …`
      : `Connecting to ${profile.host}:${profile.port} over Telnet …`;
    io.status(message, { transient: true });
    const transport = profile.kind === 'serial'
      ? await SerialTransport.connect(profile)
      : await TelnetTransport.connect(profile, cols, rows, io.signal);
    if (socket.readyState !== socket.OPEN) {
      transport.close();
      return;
    }
    const savedHost = () => (profile.profileId ? { profileId: profile.profileId } : undefined);
    attachTerminalTransport(session, transport, `${profile.kind}-${nanoid(10)}`, prepareLoginSequence(savedHost));
    startAntiIdle(savedHost, { afterFirstInput: true });
    if (profile.kind === 'serial') {
      app.log.info({ path: profile.path, baudRate: profile.baudRate }, 'serial session established');
    } else {
      app.log.info({ host: profile.host, port: profile.port }, 'telnet session established');
    }
    if (profile.profileId) ctx.database.recordSavedHostConnection(profile.profileId);
    return;
  }

  if (ctx.connections.usesSystemOpenSsh(profile)) {
    const transport = ctx.systemOpenSsh.start(
      profile,
      cols,
      rows,
      ctx.connections.sftpAllowedFor(profile),
    );
    if (socket.readyState !== socket.OPEN) {
      transport.close();
      return;
    }
    attachTerminalTransport(
      session,
      transport,
      transport.id,
      // A container or console session never shows the host's own prompts.
      profile.environment ? undefined : prepareLoginSequence(keysHost),
      { sftpAvailable: transport.sftpAvailable, systemOpenSsh: true },
    );
    // ssh may be asking for a password, which anti-idle text must not answer.
    startAntiIdle(keysHost, { afterFirstInput: true });
    app.log.info({ target: profile.target, connId: transport.id }, 'system openssh session started');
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
  if (socket.readyState !== socket.OPEN) {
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
    if (socket.readyState !== socket.OPEN) break;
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

  if (socket.readyState !== socket.OPEN) {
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

  const output = terminalOutput(socket, recorder, stream);
  stream.on('data', (chunk: Buffer) => {
    recorder?.output(chunk);
    sshLoginSequence?.output(chunk);
    pastePacer.output(chunk);
    output.send(chunk);
  });
  let exitCode: number | undefined;
  let receivedExit = false;
  stream.on('exit', (code: number | null) => {
    receivedExit = true;
    exitCode = code ?? undefined;
  });
  const exit = terminalExit(session);
  const finish = (reason: 'completed' | 'failed' | 'disconnected', message?: string) =>
    exit(reason, message, exitCode);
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
    output.close();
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

async function dialTransport(
  socket: TransferableTerminalSocket,
  ctx: AppContext,
  app: FastifyInstance,
  io: ConnectIo,
  connectMsg: Extract<TerminalClientMessage, { op: 'dial' }>,
): Promise<void> {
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
        signal: io.signal,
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
  if (socket.readyState !== socket.OPEN) {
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
  if (socket.readyState !== socket.OPEN) {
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
}
