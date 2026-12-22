import { nanoid } from 'nanoid';
import type { FastifyBaseLogger } from 'fastify';
import { environmentCommandLine, type SshProfile, type TerminalBackspaceKey } from '@muxus/shared';
import { TERMINAL_DEFAULTS } from '../terminal-environment.js';
import {
  isSshError,
  type SshTransport,
  type PtyRequest,
  type SessionOptions,
  type SftpClient,
  type SshChannel,
} from './engine.js';
import type { ConnectionLeaseRegistry, ConnectionLeaseOwner } from './connection-leases.js';
import type { JumpHop } from './jump-hops.js';
import { openRemoteShell, type ShellProbeMemo } from './remote-shell-integration.js';
import { sessionEnvironment, type ResolvedTarget } from './ssh-config.js';
import type { LocalX11, X11Transport } from '../x11/local-x11.js';
import type { RoutePlan } from './dial-plan.js';
import type {
  SessionSettings,
  ManagedConnection,
  ConnectionLease,
  SshTransportHealth,
} from './connection-types.js';
import { type DialedHop, friendlyConnectError } from './hop-dialer.js';

export function sessionSettings(resolved: ResolvedTarget): SessionSettings {
  return {
    env: sessionEnvironment(resolved),
    remoteCommand: resolved.remoteCommand,
    requestTty: resolved.requestTty,
    forwardX11: resolved.forwardX11,
  };
}

/**
 * A session into a container, pod or console runs that command on the host
 * instead of the login shell (or a configured RemoteCommand), always with a
 * terminal, the way `ssh -t host docker exec -it …` would.
 */
export function environmentSession(settings: SessionSettings, profile: SshProfile): SessionSettings {
  if (!profile.environment) return settings;
  return { ...settings, remoteCommand: environmentCommandLine(profile.environment), requestTty: 'force' };
}

/** RequestTTY the way ssh(1) treats it: auto ⇒ a tty only for plain shells. */
function wantsPty(requestTty: ResolvedTarget['requestTty'], hasCommand: boolean): boolean {
  if (requestTty === 'no') return false;
  if (requestTty === 'yes' || requestTty === 'force') return true;
  return !hasCommand;
}

/**
 * xterm sends DEL for Backspace, or ^H when the host asks for it. Advertising
 * the same erase character while requesting the remote PTY prevents it from
 * being echoed as visible input (and advancing the cursor) on hosts with a
 * different login default.
 */
export function terminalPtyOptions(
  cols: number,
  rows: number,
  term: string,
  backspaceKey: TerminalBackspaceKey = 'del',
): PtyRequest {
  return { term, cols, rows, erase: backspaceKey === 'ctrl-h' ? 0x08 : 0x7f };
}

/**
 * Advertise the same capabilities as a local terminal. SetEnv and SendEnv
 * in SSH config take precedence. Shell integration covers hosts whose
 * AcceptEnv drops the requests.
 */
export function terminalEnvironment(
  env: Record<string, string> | undefined,
  tty: boolean,
): Record<string, string> | undefined {
  return tty ? { ...TERMINAL_DEFAULTS, ...env } : env;
}

/**
 * Console appliances disagree about pty-req: some reject it, others refuse a
 * shell without one. Ask for the tty ssh(1) would and, like ssh(1), carry on
 * without it when the server says no. The refused request ended its channel,
 * so the retry opens a fresh one.
 */
async function openSession(
  transport: SshTransport,
  command: string | undefined,
  options: SessionOptions,
  retryWithoutPty: boolean,
): Promise<SshChannel> {
  const open = (request: SessionOptions) =>
    command ? transport.exec(command, request) : transport.shell(request);
  try {
    return await open(options);
  } catch (err) {
    if (!retryWithoutPty || !options.pty || !isSshError(err, 'PTY_REFUSED')) throw err;
    return open({ ...options, pty: undefined });
  }
}

interface ConnectionContext {
  connections: ConnectionLeaseRegistry<ManagedConnection>;
  closeReasons: WeakMap<SshTransport, string>;
  shellProbeAnswered: Set<string>;
  shellIntegrated: Set<string>;
  x11?: LocalX11;
  log: FastifyBaseLogger;
}

/** Tie the final transport to its jump hops and keep all per-connection state here. */
export function registerConnection(
  context: ConnectionContext,
  plan: RoutePlan,
  profile: SshProfile,
  owner: ConnectionLeaseOwner,
  dialed: DialedHop,
  jumpRoute: JumpHop | undefined,
  postAuth: Promise<void>[],
): ConnectionLease {
  const { chain, target, key, metadataAlias, disableSftp, consoleCompatibility } = plan;
  const { transport, facts } = dialed;
  const jumps = jumpRoute?.route() ?? [];
  const healthListeners = new Set<(state: SshTransportHealth) => void>();
  let targetHealth: SshTransportHealth = 'healthy';
  let transportHealth: SshTransportHealth = 'healthy';
  const updateHealth = () => {
    const next =
      targetHealth === 'suspect' || jumps.some((hop) => hop.health() === 'suspect')
        ? 'suspect'
        : 'healthy';
    if (next === transportHealth) return;
    transportHealth = next;
    for (const listener of healthListeners) listener(next);
  };
  const stopHealthObservers = [
    transport.onHealth((state) => {
      targetHealth = state;
      updateHealth();
    }),
    ...jumps.map((hop) => hop.onHealth(updateHealth)),
  ];
  const stopHealth = () => {
    for (const stop of stopHealthObservers.splice(0)) stop();
  };
  const x11: X11Transport | undefined = context.x11?.attach(transport);
  const id = nanoid(10);
  const closeListeners = new Set<(reason?: string) => void>();
  const postAuthSettled = Promise.all(postAuth).then(() => undefined);
  let sftpPromise: Promise<SftpClient> | undefined;
  let sftpOpened = false;
  const shellProbe: ShellProbeMemo = {
    ranCommand: false,
    execRefused: false,
    knownToAnswer: context.shellProbeAnswered.has(key),
  };
  let probeUnanswered = false;
  let closed = false;
  let ending = false;

  const getSftp = () => {
    if (sftpPromise) return sftpPromise;
    const pending = transport.sftp();
    sftpPromise = pending;
    void pending.then(
      (sftp) => {
        sftpOpened = true;
        sftp.onClose(() => {
          if (sftpPromise === pending) sftpPromise = undefined;
        });
      },
      () => {
        // A transient channel-open failure must not poison every future
        // SFTP operation on an otherwise healthy transport.
        if (sftpPromise === pending) sftpPromise = undefined;
      },
    );
    return pending;
  };

  const managed: ManagedConnection = {
    id,
    transport,
    profile,
    host: target.resolved.hostname,
    port: target.port,
    user: target.user,
    muxKey: key,
    metadataAlias,
    sftpAvailable: !disableSftp,
    ranCommand: () => shellProbe.ranCommand,
    noteRanCommand: () => {
      shellProbe.ranCommand = true;
    },
    commandsDeclined: () =>
      consoleCompatibility || (probeUnanswered && !shellProbe.ranCommand),
    health: () => transportHealth,
    configForwards: target.resolved.forwards,
    x11Refused: () => x11?.refused ?? false,
    x11Forwarded: (channel) => channel.x11Forwarded,
    facts: {
      ...facts,
      jumpHosts: chain.slice(0, -1).map((hop) => hop.spec.host),
      proxyCommand: chain[0]!.resolved.proxyCommand !== undefined,
    },
    shell: async (
      cols,
      rows,
      term,
      session = sessionSettings(target.resolved),
      cwd,
      backspaceKey,
    ) => {
      const pty = wantsPty(session.requestTty, !!session.remoteCommand)
        ? terminalPtyOptions(cols, rows, term, backspaceKey)
        : undefined;
      const env = consoleCompatibility ? undefined : terminalEnvironment(session.env, !!pty);
      // A serial console has no environment, and appliances behind console
      // servers are the hosts least sure what to do with an env request.
      // For the same reason console hosts only get x11-req when they ask for it.
      const x11Request =
        consoleCompatibility && session.forwardX11 !== true
          ? undefined
          : x11?.request(session.forwardX11);
      const options: SessionOptions = {
        ...(pty ? { pty } : {}),
        ...(env ? { env } : {}),
        ...(x11Request ? { x11: x11Request } : {}),
      };
      const probed = !session.remoteCommand && !!pty && !disableSftp;
      const opening = !session.remoteCommand && pty && !disableSftp
        ? openRemoteShell(transport, getSftp, { ...options, pty }, cwd, shellProbe)
        : openSession(transport, session.remoteCommand, options, consoleCompatibility);
      // The shell needs SFTP as soon as the probe has answered. A host that
      // took both on an earlier connection is asked for them at once; one that
      // does not take them together is asked again after the probe.
      if (probed && context.shellIntegrated.has(key)) getSftp().catch(() => undefined);
      const channel = await opening;
      if (probed) {
        if (!shellProbe.ranCommand) probeUnanswered = true;
        if (shellProbe.knownToAnswer) context.shellProbeAnswered.add(key);
        else context.shellProbeAnswered.delete(key);
        if (shellProbe.shell && sftpOpened) context.shellIntegrated.add(key);
        else context.shellIntegrated.delete(key);
      }
      if (x11Request && !channel.x11Forwarded) {
        // Like ssh(1), a refused x11-req costs X11, not the session.
        x11!.markRefused();
        context.log.info({ host: target.resolved.hostname }, 'ssh server refused X11 forwarding');
      }
      return channel;
    },
    // One SFTP channel per connection, shared by every file operation.
    sftp: () =>
      disableSftp
        ? Promise.reject(new Error('SFTP is disabled for this host.'))
        : getSftp(),
    onHealth: (listener) => {
      healthListeners.add(listener);
      if (transportHealth === 'suspect') {
        queueMicrotask(() => {
          if (healthListeners.has(listener)) listener(transportHealth);
        });
      }
      return () => healthListeners.delete(listener);
    },
    onClose: (listener) => {
      if (closed) {
        queueMicrotask(() => listener(context.closeReasons.get(transport)));
        return () => undefined;
      }
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    waitForPostAuth: () => postAuthSettled,
    close: () => {
      if (ending) return;
      ending = true;
      transport.close();
    },
  };

  // A dying hop takes the whole chain with it; surface that as a close.
  const stopJumpWatch = jumps.map((hop) =>
    hop.onClose(() => {
      if (closed || ending) return;
      context.closeReasons.set(transport, `SSH jump host ${hop.label} disconnected.`);
      transport.close();
    }),
  );
  transport.onClose((failure) => {
    closed = true;
    stopHealth();
    for (const stop of stopJumpWatch) stop();
    context.connections.markClosed(managed);
    // Jump hops end with the last chain routed through them.
    jumpRoute?.release();
    if (failure && !ending && !context.closeReasons.has(transport)) {
      const reason = friendlyConnectError(new Error(failure), target).message;
      context.closeReasons.set(transport, reason);
      context.log.warn({ err: failure, host: target.resolved.hostname }, 'ssh connection error');
    }
    const reason = context.closeReasons.get(transport);
    for (const listener of closeListeners) listener(reason);
    closeListeners.clear();
    healthListeners.clear();
  });
  return context.connections.register(managed, owner);
}
