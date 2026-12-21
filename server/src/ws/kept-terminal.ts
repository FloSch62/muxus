import type { FastifyInstance } from 'fastify';
import { nanoid } from 'nanoid';
import type { KeptTarget, SshProfile, LocalProfile } from '@muxus/shared';
import type { AppContext } from '../app.js';
import type { ConnectIo } from '../ssh/connection-manager.js';
import type { WslSession } from '../local/wsl.js';
import { wslRexHost, wslTargetOf, wslTmuxHost, type WslTarget } from '../local/wsl-hosts.js';
import { localProbeRunner, remoteProbeRunner } from '../environments/probe-runner.js';
import type { RexHost } from '../rex/hosts.js';
import { isRexError } from '../rex/protocol.js';
import { localRexDial, sshRexDial } from '../rex/server.js';
import { RexGone, RexTerminal } from '../rex/terminal.js';
import { localTmuxOpen, sshTmuxOpen, type TmuxHost } from '../tmux/hosts.js';
import { TmuxGone, type TmuxTerminal } from '../tmux/link.js';
import {
  WSL_BOOT_NOTICE_MS,
  type ConnectMessage,
  type TerminalSession,
  attachTerminalTransport,
  sendControl,
} from './terminal-channel.js';

/** Attach a terminal that outlives this tab, locally, in WSL or over SSH. */
export async function attachKeptTerminal(
  session: TerminalSession,
  ctx: AppContext,
  app: FastifyInstance,
  io: ConnectIo,
  profile: LocalProfile | SshProfile,
  target: KeptTarget,
  connectMsg: ConnectMessage,
): Promise<void> {
  const { socket, control, recorder } = session;
  const { cols, rows } = connectMsg;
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
  if (socket.readyState !== socket.OPEN) {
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
    if (socket.readyState !== socket.OPEN) return;
    const options = ['-d', distribution, ...(asked.user ? ['-u', asked.user] : [])];
    const booting = setTimeout(() => io.status(`Starting ${distribution} …`, { transient: true }), WSL_BOOT_NOTICE_MS);
    let wsl: WslSession | undefined;
    try {
      wsl = await ctx.wsl.prepare({ distribution, options, command: true });
    } finally {
      clearTimeout(booting);
    }
    if (socket.readyState !== socket.OPEN) return;
    inWsl = { distribution, ...(asked.user ? { user: asked.user } : {}), ...(wsl ? { session: wsl } : {}) };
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
        if (!isRexError(error, 'connection') || socket.readyState !== socket.OPEN) throw error;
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
  if (socket.readyState !== socket.OPEN) {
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
  attachTerminalTransport(session, kept, conn?.id ?? `local-${process.pid}`, undefined, {
    ...(conn ? { host: conn.host, user: conn.user, sftpAvailable: conn.sftpAvailable } : {}),
    ...(inWsl?.session
      ? { wsl: { distribution: inWsl.session.distribution, home: inWsl.session.home, cwd: inWsl.session.home } }
      : {}),
    kept: {
      session: kept.sessionId,
      block: kept.blockId,
      ...(kept.sessionName ? { name: kept.sessionName } : {}),
    },
  });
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
}
