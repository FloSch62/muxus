import type { FastifyBaseLogger } from 'fastify';
import { SshError, SshTransport, type SshTunnel } from './engine.js';
import {
  KnownHostsStore,
  fingerprintLike,
  fingerprintSha256,
  hostKeyMatchesFingerprint,
  hostKeyType,
} from './known-hosts.js';
import { resolveAgentSocket } from './key-scan.js';
import {
  DEFAULT_AGENT_OPERATION_TIMEOUT_MS,
  DEFAULT_AGENT_WAIT_STATUS_MS,
  ResponsiveAgent,
  type ResponsiveAgentOptions,
} from './responsive-agent.js';
import { securityKeyLabel } from './security-keys.js';
import { connectionAlgorithms, hostKeyAlgorithmsForKnown, hostKeyAlgorithmsPreferring } from './algorithms.js';
import type { ResolvedTarget } from './ssh-config.js';
import { type ChainHop, expandedProxyCommand } from './dial-plan.js';
import type {
  ConnectIo,
  HandshakeFacts,
  InteractionRunner,
  ConnectionOptions,
} from './connection-types.js';
import { AuthLadder } from './auth-ladder.js';

/**
 * Translate OpenSSH keepalive settings without inventing a probe interval.
 * OpenSSH's ServerAliveInterval default is zero (disabled), while
 * ServerAliveCountMax defaults to three when an interval is explicitly set.
 * The interval is in milliseconds.
 */
export function sshKeepaliveOptions(
  resolved: Pick<ResolvedTarget, 'serverAliveInterval' | 'serverAliveCountMax'>,
): { keepaliveInterval: number; keepaliveCountMax: number } {
  return {
    keepaliveInterval: (resolved.serverAliveInterval ?? 0) * 1000,
    keepaliveCountMax: resolved.serverAliveCountMax ?? 3,
  };
}

/** How an attempt ends that nobody waits for any more. */
export const DIAL_CANCELLED = 'connection cancelled';

export interface DialedHop {
  transport: SshTransport;
  facts: HandshakeFacts;
  postAuth: Promise<void>;
}

export class HopDialer {
  constructor(
    private readonly log: FastifyBaseLogger,
    private readonly knownHosts: KnownHostsStore,
    private readonly options: ConnectionOptions,
  ) {}

  /**
   * Reach one hop and log in to it: over `tunnel` when it sits behind a jump
   * host, else through its ProxyCommand or a TCP connection of its own.
   * `signal` gives the attempt up.
   */
  async dial(
    hop: ChainHop,
    tunnel: SshTunnel | undefined,
    io: ConnectIo,
    signal: AbortSignal,
  ): Promise<DialedHop> {
    const agentSocket = resolveAgentSocket(hop.resolved.identityAgent);
    const hopName = hop.hopLabel ?? hop.spec.host;
    let readyDeadline: PausableDeadline | undefined;
    const runInteraction: InteractionRunner = async (interaction) => {
      readyDeadline?.pause();
      try {
        return await interaction();
      } finally {
        readyDeadline?.resume();
      }
    };
    // A security key signs only once touched: user time, like any prompt.
    const agentHooks: ResponsiveAgentOptions = {
      pauseDeadline: () => readyDeadline?.pause(),
      resumeDeadline: () => readyDeadline?.resume(),
      onSecurityKey: (key) => {
        // Nobody is there to touch it, and a key that blinks for a
        // connection nobody asked for would be a puzzle.
        if (io.unattended?.()) throw new Error('A security key is not used for a background connection.');
        const label = securityKeyLabel(key);
        this.log.info({ host: hop.resolved.hostname, key: label }, 'waiting for a security key touch');
        io.status(`Touch your security key to log in to ${hopName} (${label})…`, { transient: true });
      },
      onSignature: (algorithm) => auth.noteSignature(algorithm),
    };
    const authAgent =
      agentSocket && !hop.resolved.identitiesOnly
        ? new ResponsiveAgent(agentSocket, {
            ...agentHooks,
            onWaiting: (operation) => {
              this.log.info(
                { host: hop.resolved.hostname, operation, agentSocket },
                'waiting for the ssh agent to respond',
              );
              io.status(
                operation === 'sign'
                  ? 'Waiting for the SSH agent to approve signing…'
                  : 'Waiting for the SSH agent to list identities…',
                { transient: true },
              );
            },
            waitStatusMs: this.options.agentWaitStatusMs ?? DEFAULT_AGENT_WAIT_STATUS_MS,
            operationTimeoutMs: this.options.agentOperationTimeoutMs ?? DEFAULT_AGENT_OPERATION_TIMEOUT_MS,
          })
        : undefined;
    const auth = new AuthLadder(
      hop,
      io,
      this.options.vault,
      runInteraction,
      authAgent,
      this.log,
      agentHooks,
      this.options.passwordManagers,
    );
    const { algorithms, notes } = connectionAlgorithms(hostKeyPreference(hop, this.knownHostsFor(hop)));
    for (const note of notes) {
      this.log.debug({ host: hop.resolved.hostname }, note);
      io.status(note);
    }
    const proxyCommand = !tunnel && hop.resolved.proxyCommand ? expandedProxyCommand(hop) : undefined;
    const readyTimeoutMs = (hop.resolved.connectTimeout ?? 20) * 1000;
    const keepalive = sshKeepaliveOptions(hop.resolved);
    this.log.debug(
      {
        host: hop.resolved.hostname,
        port: hop.port,
        user: hop.user,
        agent: !!agentSocket,
        identitiesOnly: !!hop.resolved.identitiesOnly,
        proxyCommand: !!hop.resolved.proxyCommand,
        viaJump: !!tunnel,
        readyTimeoutMs,
      },
      'dialing ssh host',
    );
    let hostKeyDeclined = false;
    const transport = new SshTransport({
      host: hop.resolved.hostname,
      port: hop.port,
      ...(proxyCommand ? { proxyCommand } : {}),
      ...(tunnel ? { tunnel } : {}),
      ...algorithms,
      keepaliveIntervalMs: keepalive.keepaliveInterval,
      keepaliveCountMax: keepalive.keepaliveCountMax,
      // Sessions ask for agent forwarding, and the server's agent channels reach this agent.
      ...(agentSocket && hop.resolved.forwardAgent ? { agentForward: agentSocket } : {}),
      verifyHostKey: (key) =>
        this.verifyHostKey(hop, key, io, runInteraction, () => (hostKeyDeclined = true)).catch((err: unknown) => {
          this.log.warn({ err, host: hop.resolved.hostname }, 'host key verification failed');
          return false;
        }),
      onBanner: (message) => io.status(message.trimEnd()),
    });

    // The deadline covers reaching the host and logging in, less the time
    // spent in prompts, which only the user controls.
    let facts: HandshakeFacts;
    let timedOut = false;
    readyDeadline = new PausableDeadline(readyTimeoutMs, () => {
      timedOut = true;
      transport.close();
    });
    const giveUp = () => transport.close();
    signal.addEventListener('abort', giveUp);
    try {
      const handshake = await transport.connect();
      await auth.login(transport);
      facts = {
        serverSoftware: handshake.serverSoftware,
        kex: handshake.kex,
        cipher: handshake.cipher,
        compression: handshake.compression,
        authMethods: auth.acceptedMethods(),
        authKeyAlgorithm: auth.acceptedKeyAlgorithm(),
        compressionRequested: hop.resolved.compression === true,
        agentForwarding: !hop.resolved.forwardAgent ? 'off' : agentSocket ? 'on' : 'no-agent',
      };
    } catch (cause) {
      const err = signal.aborted ? new Error(DIAL_CANCELLED) : cause;
      readyDeadline.clear();
      auth.dispose();
      transport.close();
      const failure = timedOut
        ? new Error('Timed out while waiting for SSH readiness.')
        : auth.cancelled
          ? new Error('authentication cancelled')
          : hostKeyDeclined
            ? new Error('the host key was not accepted')
            : err instanceof Error
              ? err
              : new Error(String(err));
      // The raw error, before friendlyConnectError() rewrites it — an agent
      // stall and a network timeout look identical to the user otherwise.
      // A background attempt is repeated while a host is out of reach: not a warning each time.
      this.log[io.unattended ? 'debug' : 'warn'](
        { err: failure, host: hop.resolved.hostname, port: hop.port, user: hop.user },
        'ssh dial failed',
      );
      throw friendlyConnectError(failure, hop, auth.securityKeyProblem());
    } finally {
      // From here on the connection may be shared, and ends with its last user.
      signal.removeEventListener('abort', giveUp);
    }
    readyDeadline.clear();
    this.log.debug(
      { host: hop.resolved.hostname, port: hop.port, user: hop.user },
      'ssh connection ready',
    );
    const postAuth = auth
      .commitRememberedPassword()
      .catch((err) => {
        io.status(
          err instanceof Error
            ? `Connected, but the password was not remembered: ${err.message}`
            : 'Connected, but the password was not remembered.',
        );
      })
      .finally(() => {
        auth.dispose();
      });
    return { transport, postAuth, facts };
  }

  /** The default store, or a per-host one when the config redirects the files. */
  private knownHostsFor(hop: ChainHop): KnownHostsStore {
    const { userKnownHostsFiles, globalKnownHostsFiles } = hop.resolved;
    if (!userKnownHostsFiles && !globalKnownHostsFiles) return this.knownHosts;
    return new KnownHostsStore(userKnownHostsFiles, globalKnownHostsFiles);
  }

  private async verifyHostKey(
    hop: ChainHop,
    key: Buffer,
    io: ConnectIo,
    runInteraction: InteractionRunner,
    onDeclined: () => void,
  ): Promise<boolean> {
    const host = hop.resolved.hostname;
    const port = hop.port;
    const pinned = hop.hostKeyFingerprint;
    if (pinned) {
      // Checked before known_hosts: no stored key or StrictHostKeyChecking
      // setting may let a key through that the link rules out.
      if (!hostKeyMatchesFingerprint(key, pinned)) {
        this.log.warn(
          { host, port, keyType: hostKeyType(key) },
          'host key does not match the fingerprint in the link',
        );
        io.status(
          `HOST KEY MISMATCH for ${host}: the link expects ${pinned}, the server offered ${hostKeyType(key)} ${fingerprintLike(key, pinned)} — refusing to connect.`,
        );
        return false;
      }
      io.status(`The ${hostKeyType(key)} host key of ${host} matches the fingerprint in the link.`);
    }
    const store = this.knownHostsFor(hop);
    const verdict = store.verify(host, port, key);
    this.log.debug(
      { host, port, keyType: hostKeyType(key), verdict: verdict.state },
      'host key verified against known_hosts',
    );
    if (verdict.state === 'ok') return true;
    if (verdict.state === 'revoked') {
      this.log.warn({ host, port }, 'host key is revoked in known_hosts');
      io.status(`HOST KEY REVOKED for ${host} — remove the @revoked entry from known_hosts if this is intentional.`);
      return false;
    }
    const strict = hop.resolved.strictHostKeyChecking ?? 'ask';
    if (strict === 'yes') {
      this.log.warn(
        { host, port, verdict: verdict.state },
        'refusing host key under StrictHostKeyChecking=yes',
      );
      io.status(
        verdict.state === 'changed'
          ? `HOST KEY CHANGED for ${host} and StrictHostKeyChecking is yes — refusing to connect.`
          : `No ${hostKeyType(key)} host key for ${host} in known_hosts and StrictHostKeyChecking is yes — refusing to connect.`,
      );
      return false;
    }
    // `no` on a *changed* key still asks below: silently trusting a swapped
    // key is a footgun OpenSSH's degraded continue-mode doesn't map to.
    if (verdict.state === 'unknown' && (strict === 'accept-new' || strict === 'no')) {
      store.record(host, port, key);
      io.status(`Automatically accepted the new host key for ${host} (${fingerprintSha256(key)}).`);
      return true;
    }
    const accepted = await runInteraction(() =>
      io.hostKey({
        host,
        port,
        keyType: hostKeyType(key),
        fingerprint: fingerprintSha256(key),
        state: verdict.state === 'changed' ? 'mismatch' : 'new',
        previous: verdict.state === 'changed' ? verdict.previous : undefined,
        hop: hop.hopLabel,
      }),
    ).catch(() => false);
    this.log.debug({ host, port, accepted }, 'host key decision from the user');
    if (accepted) store.record(host, port, key);
    else onDeclined();
    return accepted;
  }
}

/**
 * A fingerprint in the draft's `<key type>-<md5>` form names one key type, so
 * a server holding several host keys is asked for that one first. Otherwise
 * the types known_hosts holds for the host come first, or a known server could
 * offer a key of another type and be met as a new host. A configured
 * HostKeyAlgorithms list is left alone.
 */
function hostKeyPreference(hop: ChainHop, knownHosts: KnownHostsStore): ResolvedTarget {
  if (hop.resolved.hostKeyAlgorithms) return hop.resolved;
  const pinned = hop.hostKeyFingerprint;
  const space = pinned?.indexOf(' ') ?? -1;
  // It may be the fingerprint of a key known_hosts does not hold.
  if (pinned && space < 0) return hop.resolved;
  const hostKeyAlgorithms = pinned
    ? hostKeyAlgorithmsPreferring(pinned.slice(0, space))
    : hostKeyAlgorithmsForKnown(knownHosts.keyTypes(hop.resolved.hostname, hop.port));
  return { ...hop.resolved, hostKeyAlgorithms };
}

class PausableDeadline {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private remainingMs: number;
  private startedAt = 0;
  private pauseDepth = 0;
  private active: boolean;

  constructor(
    durationMs: number,
    private readonly expire: () => void,
  ) {
    this.remainingMs = durationMs;
    this.active = durationMs > 0;
    this.arm();
  }

  pause(): void {
    if (!this.active) return;
    this.pauseDepth += 1;
    if (this.pauseDepth !== 1) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.remainingMs = Math.max(
        0,
        this.remainingMs - (Date.now() - this.startedAt),
      );
    }
  }

  resume(): void {
    if (!this.active || this.pauseDepth === 0) return;
    this.pauseDepth -= 1;
    if (this.pauseDepth === 0) this.arm();
  }

  clear(): void {
    this.active = false;
    this.pauseDepth = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private arm(): void {
    if (!this.active || this.pauseDepth > 0) return;
    this.startedAt = Date.now();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.active) return;
      this.active = false;
      this.expire();
    }, this.remainingMs);
    this.timer.unref?.();
  }
}

/**
 * Translate the common connect failures into user-actionable messages.
 * `securityKeyProblem` explains why a security key could not take part.
 */
export function friendlyConnectError(err: Error, hop: ChainHop, securityKeyProblem?: string): Error {
  const msg = err.message;
  const code = err instanceof SshError ? err.code : undefined;
  const where = `${hop.resolved.hostname}:${hop.port}`;
  if (code === 'ECONNREFUSED' || /ECONNREFUSED/.test(msg)) {
    return new Error(`connection refused by ${where} — is sshd running?`);
  }
  if (code === 'ENOTFOUND' || /ENOTFOUND|EAI_AGAIN/.test(msg)) {
    return new Error(`could not resolve host ${hop.resolved.hostname}`);
  }
  if (code === 'ETIMEDOUT' || /ETIMEDOUT|Timed out/i.test(msg)) {
    return new Error(`connection to ${where} timed out`);
  }
  if (code === 'EHOSTUNREACH' || /EHOSTUNREACH/.test(msg)) return new Error(`no route to ${where}`);
  if (code === 'ENETUNREACH' || /ENETUNREACH/.test(msg)) {
    return new Error(`the network is unreachable for ${where}`);
  }
  if (code === 'ECONNRESET' || code === 'EPIPE' || /ECONNRESET|EPIPE/.test(msg)) {
    return new Error(`connection reset by ${where}`);
  }
  if (code === 'KEEPALIVE_TIMEOUT' || /^Keepalive timeout$/.test(msg)) {
    return new Error(`${where} stopped answering keepalives`);
  }
  if (/All configured authentication methods failed/.test(msg)) {
    return new Error(
      securityKeyProblem
        ? `authentication to ${where} failed: ${securityKeyProblem}`
        : `authentication to ${where} failed`,
    );
  }
  if (code === 'NO_MATCHING_ALGORITHM' || /Handshake failed: no matching/i.test(msg)) {
    const fix = hop.savedHost
      ? 'set KexAlgorithms/Ciphers/HostKeyAlgorithms for this host (Advanced → Algorithms in the host editor)'
      : "add KexAlgorithms/Ciphers/HostKeyAlgorithms lines to this host's ssh config (Advanced options in the host editor)";
    return new Error(`${msg} — if ${where} only speaks legacy algorithms, ${fix}`);
  }
  // The engine's code names nothing the user needs; its message does.
  return err instanceof SshError ? new Error(msg) : err;
}
