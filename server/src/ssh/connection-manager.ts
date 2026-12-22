import type { FastifyBaseLogger } from 'fastify';
import {
  type ConfigForward,
  type ConnectionInfo,
  type SshProfile,
  type SshSessionSummary,
  type TerminalBackspaceKey,
  STOP_FALLBACK,
} from '@muxus/shared';
import { isSshError, type SshTransport, type SshChannel, type SshTunnel } from './engine.js';
import { KnownHostsStore } from './known-hosts.js';
import { ConnectionLeaseRegistry, type ConnectionLeaseOwner } from './connection-leases.js';
import { jumpHostIo } from './jump-host-io.js';
import { JumpHopRegistry, type JumpHop } from './jump-hops.js';
import { RemoteShellTransportLostError } from './remote-shell-integration.js';
import {
  loadConfigDocument,
  parseHostSpec,
  type ConfigDocument,
  type ResolvedTarget,
} from './ssh-config.js';
import {
  type ChainHop,
  type RoutePlan,
  lastRouteKey,
  muxKey,
  buildChain,
  findMetadataAlias,
  listedMetadataAlias,
} from './dial-plan.js';
import type {
  ConnectIo,
  ManagedConnection,
  ConnectionLease,
  MuxedConnectionLease,
  TerminalShell,
  ConnectionOptions,
} from './connection-types.js';
import { DIAL_CANCELLED, type DialedHop, HopDialer } from './hop-dialer.js';
import { sessionSettings, environmentSession, registerConnection } from './managed-connection.js';

export {
  type ChainHop,
  muxKey,
  type PasswordRefLookups,
  buildChain,
  expandProxyCommand,
  expandedProxyCommand,
  findMetadataAlias,
  listedMetadataAlias,
} from './dial-plan.js';
export type {
  HostKeyChallenge,
  ConnectIo,
  SessionSettings,
  TransportFacts,
  ManagedConnection,
  ConnectionLease,
  SshTransportHealth,
  MuxedConnectionLease,
  TerminalShell,
} from './connection-types.js';
export { sshKeepaliveOptions } from './hop-dialer.js';
export {
  sessionSettings,
  environmentSession,
  terminalPtyOptions,
  terminalEnvironment,
} from './managed-connection.js';

interface ConnectOptions {
  /** Force-reconnect group token: skip transports established before this
   *  request; requests sharing a token share one replacement connection. */
  freshTransport?: string;
  /** Internal fallbacks (MaxSessions overflow, plain-console retry): dial
   *  an own transport without joining or retiring anyone else's. */
  dedicatedTransport?: boolean;
  forcePlainShell?: boolean;
  /** A dial nobody waits for at a prompt: a request somebody does wait
   *  for never joins it, so its giving up cannot fail their login. */
  unattended?: boolean;
  /** What the person calls the target, when the profile does not say it. */
  destination?: string;
}

/**
 * Dials SSH targets exactly the way `ssh <target>` would, using OpenSSH as
 * the source for connection details: alias resolution, ProxyJump chains
 * (each hop resolved, verified and authenticated in its own right),
 * ProxyCommand transports, agent + CertificateFile/IdentityFile +
 * keyboard-interactive + password auth in OpenSSH order, and host keys
 * checked against the real known_hosts files.
 */
export class SshConnectionManager {
  private readonly connections = new ConnectionLeaseRegistry<ManagedConnection>();
  private readonly jumpHops: JumpHopRegistry;
  private readonly closeReasons = new WeakMap<SshTransport, string>();
  private readonly dialer: HopDialer;
  private readonly options: ConnectionOptions;
  /**
   * In-flight dials by mux key, so simultaneous sessions share one TCP
   * connection and one auth round-trip. A list, not a single slot: overlapping
   * force-reconnect gestures each keep their own dial joinable until it
   * settles, so a straggler always finds the dial of its own gesture.
   */
  private readonly pendingDials = new Map<
    string,
    Array<{
      promise: Promise<ManagedConnection>;
      waiters: DialWaiters;
      freshToken?: string;
      unattended?: boolean;
    }>
  >();
  /** Dial plans whose optional integration setup killed the remote transport; reset on app restart. */
  private readonly automaticPlainShellKeys = new Set<string>();
  /**
   * Dial plans that opened a shell on a host that answered the shell probe;
   * reset on app restart. Such a host runs commands and lived through the
   * setup. When it is silent later, or its connection ends while a shell is
   * set up, the network is the cause, and no reason to give up on integration.
   */
  private readonly shellProbeAnswered = new Set<string>();
  /** Those of them where Muxus set up a shell it integrates, so SFTP opened as well. */
  private readonly shellIntegrated = new Set<string>();
  private readonly loadConfig: () => ConfigDocument;
  /** Per host, which of its jump routes (0 = the primary) connected last. */
  private readonly lastWorkingRoute = new Map<string, number>();
  readonly knownHosts: KnownHostsStore;

  constructor(
    private readonly log: FastifyBaseLogger,
    options: ConnectionOptions = {},
  ) {
    this.options = { ...options };
    this.knownHosts = options.knownHosts ?? new KnownHostsStore();
    this.loadConfig = options.loadConfig ?? (() => loadConfigDocument());
    this.dialer = new HopDialer(log, this.knownHosts, this.options);
    this.jumpHops = new JumpHopRegistry(options.jumpHopIdleMs);
  }

  /** Acquire an independent consumer lease on an existing SSH transport. */
  acquire(id: string, owner: ConnectionLeaseOwner): ConnectionLease | undefined {
    return this.connections.acquire(id, owner);
  }

  /** Live lease count on a connection, optionally restricted to owner kinds. */
  leaseCount(id: string, owners?: readonly ConnectionLeaseOwner[]): number {
    return this.connections.leaseCount(id, owners);
  }

  /** Live transports (forwarding panel, connection reuse when starting tunnels). */
  list(): ConnectionInfo[] {
    // A superseded transport still carries its existing tunnels, but new
    // consumers must land on the replacement, not the corpse-to-be.
    return this.connections
      .list()
      .filter((conn) => !conn.superseded)
      .map((conn) => ({
        id: conn.id,
        target: conn.profile.target,
        host: conn.host,
        port: conn.port,
        user: conn.user,
        metadataAlias: conn.metadataAlias,
        ...(conn.profile.profileId ? { profileId: conn.profile.profileId } : {}),
        ...(conn.profile.useConfig === false ? { useConfig: false } : {}),
        sftpAvailable: conn.sftpAvailable,
      }));
  }

  /**
   * Connect with OpenSSH-ControlMaster-style multiplexing: a session whose
   * dial plan matches a live, healthy transport attaches to it as a new
   * lease instead of opening another TCP connection — split panes, SFTP,
   * tunnels and repeated connects to one host share a single SSH connection,
   * which also keeps Muxus inside server-side connection caps (MaxStartups,
   * per-user limits). Concurrent dials to the same plan (workspace restore)
   * collapse into one connection and one auth round-trip. A transport that
   * still has to be dialed rides any jump hop already connected for its route.
   */
  async connect(
    profile: SshProfile,
    io: ConnectIo,
    owner: ConnectionLeaseOwner = 'terminal',
    opts: ConnectOptions = {},
  ): Promise<MuxedConnectionLease> {
    profile = this.resolveProfile(profile);
    if (this.usesSystemOpenSsh(profile)) {
      // Tunnels and the like need the built-in client, which this host was set up not to use.
      throw new Error(
        'This host uses system OpenSSH, so Muxus cannot open a connection of its own to it. Use a terminal to the host, or turn the option off in the host settings.',
      );
    }
    const doc = this.loadConfig();
    const fallbacks = this.jumpFallbacksFor(doc, profile);
    if (fallbacks.length === 0) return this.connectRoute(doc, profile, io, owner, opts);

    // Alternative jump routes: each is the same host with another ProxyJump
    // chain. The route that worked last for this host goes first, so a retry
    // (a reconnect, an overflow transport) does not wait on a dead primary.
    const routeKey = lastRouteKey(profile);
    const all: SshProfile[] = [
      profile,
      ...fallbacks.map((proxyJump) => ({ ...profile, proxyJump, proxyCommand: undefined })),
    ];
    const remembered = this.lastWorkingRoute.get(routeKey);
    const routes =
      remembered && remembered > 0 && remembered < all.length
        ? [all[remembered]!, ...all.filter((_, i) => i !== remembered)]
        : all;
    // A route that cannot even be planned (a saved jump host that was
    // deleted, a loop) is skipped like one that cannot be reached.
    const plans = routes.map((route) => {
      try {
        return this.routePlan(doc, route, opts);
      } catch (err) {
        return err instanceof Error ? err : new Error(String(err));
      }
    });
    if (!opts.dedicatedTransport && !opts.freshTransport) {
      // A live transport over any route serves the request first.
      for (const plan of plans) {
        if (plan instanceof Error) continue;
        const shared = this.tryShare(plan, owner);
        if (shared) {
          io.status(`Reusing the SSH connection to ${shared.connection.host} (multiplexed).`, {
            transient: true,
          });
          return shared;
        }
      }
    }
    for (let i = 0; ; i++) {
      const route = routes[i]!;
      const plan = plans[i]!;
      const next = routes[i + 1];
      let failedRoute: string | undefined;
      let failure: unknown;
      if (plan instanceof Error) {
        failedRoute = this.routeLabel(doc, route);
        failure = plan;
      } else {
        try {
          const lease = await this.connectRoute(doc, route, io, owner, opts, plan);
          this.lastWorkingRoute.set(routeKey, all.indexOf(route));
          if (opts.freshTransport && !opts.dedicatedTransport) {
            // A forced reconnect replaces the transports of every route to
            // this host, not just the one it landed on.
            for (const other of plans) {
              if (!(other instanceof Error) && other.key !== plan.key) {
                this.retireReplacedTransports(other.key, lease.connection.id);
              }
            }
          }
          return lease;
        } catch (err) {
          failedRoute = err instanceof Error ? routeFailures.get(err) : undefined;
          failure = err;
        }
      }
      if (failedRoute === undefined || !next) throw failure;
      const nextRoute = this.routeLabel(doc, next);
      const reason = failure instanceof Error ? failure.message : String(failure);
      this.log.info(
        { target: profile.target, failedRoute, nextRoute, err: reason },
        'ssh jump route failed; trying the next one',
      );
      io.status(
        `${failedRoute ? `Route via ${failedRoute}` : 'Direct connection'} failed (${reason}) — trying via ${nextRoute} …`,
      );
    }
  }

  /**
   * Fallback jump routes for a host: a saved Muxus host keeps them in its
   * profile, an ssh_config alias in its Muxus metadata.
   */
  private jumpFallbacksFor(doc: ConfigDocument, profile: SshProfile): string[][] {
    if (profile.proxyJumpFallbacks) return profile.proxyJumpFallbacks;
    if (profile.useConfig === false || !this.options.jumpFallbacksForHost) return [];
    // A caller that chose its own route (a NETCONF gateway, an explicit
    // ProxyJump) gets that route, not the alias's saved alternatives.
    if (profile.proxyJump?.length || profile.proxyCommand) return [];
    const alias = findMetadataAlias(doc, parseHostSpec(profile.target).host);
    return alias ? this.options.jumpFallbacksForHost(alias) : [];
  }

  /** "bastion-a → bastion-b" for the jump hosts a route dials, '' when direct. */
  private routeLabel(doc: ConfigDocument, profile: SshProfile): string {
    try {
      const { folderAuth, profileFolderAuth, savedSshProfile, passwordRefs } = this.options;
      return buildChain(doc, profile, folderAuth, profileFolderAuth, savedSshProfile, passwordRefs)
        .slice(0, -1)
        .map((hop) => hop.spec.host)
        .join(' → ');
    } catch {
      return (profile.proxyJump ?? []).join(' → ');
    }
  }

  /**
   * A live transport already dialed for this plan, leased to `owner`, with
   * the plan's config forwards merged in. A force-reconnect passes its token
   * so it only ever joins its own replacement.
   */
  private tryShare(
    plan: RoutePlan,
    owner: ConnectionLeaseOwner,
    freshToken?: string,
  ): MuxedConnectionLease | undefined {
    const shared = this.acquireShared(plan.key, owner, plan.target, freshToken);
    if (shared) {
      shared.connection.configForwards = mergeConfigForwards(
        shared.connection.configForwards,
        plan.target.resolved.forwards,
      );
    }
    return shared;
  }

  /** The dial plan and multiplexing key `connectRoute` uses for one route. */
  private routePlan(
    doc: ConfigDocument,
    profile: SshProfile,
    opts: ConnectOptions,
  ): RoutePlan {
    const chain = this.buildChain(doc, profile);
    const target = chain[chain.length - 1]!;
    const metadataAlias =
      profile.useConfig === false ? undefined : findMetadataAlias(doc, target.spec.host);
    const regularKey = muxKey(chain);
    const consoleCompatibility =
      (metadataAlias ? (this.options.consoleCompatibilityForHost?.(metadataAlias) ?? false) : false) ||
      (profile.profileId
        ? (this.options.consoleCompatibilityForProfile?.(profile.profileId) ?? false)
        : false) ||
      this.automaticPlainShellKeys.has(regularKey) ||
      opts.forcePlainShell === true;
    const disableSftp =
      consoleCompatibility ||
      (metadataAlias ? (this.options.disableSftpForHost?.(metadataAlias) ?? false) : false) ||
      (profile.profileId
        ? (this.options.disableSftpForProfile?.(profile.profileId) ?? false)
        : false);
    const key = disableSftp ? muxKey(chain, true, consoleCompatibility) : regularKey;
    const destination =
      opts.destination ??
      (profile.profileId ? this.options.savedHostName?.(profile.profileId) : undefined) ??
      (metadataAlias ? this.options.openSshHostName?.(metadataAlias) : undefined) ??
      target.spec.host;
    return { chain, target, destination, metadataAlias, consoleCompatibility, disableSftp, key };
  }

  /** {@link connect} over one jump route. */
  private async connectRoute(
    doc: ConfigDocument,
    profile: SshProfile,
    io: ConnectIo,
    owner: ConnectionLeaseOwner,
    opts: ConnectOptions,
    plan: RoutePlan = this.routePlan(doc, profile, opts),
  ): Promise<MuxedConnectionLease> {
    if (io.signal?.aborted) throw new Error(DIAL_CANCELLED);
    const { chain, target, key } = plan;
    const configForwards = target.resolved.forwards;
    const label = `${target.user}@${target.resolved.hostname}:${target.port}`;
    this.log.debug(
      { target: profile.target, label, hops: chain.length, owner },
      'ssh connect requested',
    );

    const freshToken = opts.dedicatedTransport ? undefined : opts.freshTransport;
    if (!opts.dedicatedTransport) {
      // A force-reconnect request skips every pre-existing transport but may
      // still share the replacement its own gesture already established.
      const shared = this.tryShare(plan, owner, freshToken);
      if (shared) {
        this.log.debug({ label, connId: shared.connection.id }, 'reusing multiplexed ssh transport');
        io.status(`Reusing the SSH connection to ${label} (multiplexed).`, { transient: true });
        return shared;
      }
      const pendingList = (this.pendingDials.get(key) ?? []).filter(({ waiters }) => !waiters.signal.aborted);
      // A failed dial fails every session waiting on it — auth prompts and
      // errors surface on the session that started the dial. A fresh request
      // never waits on the dial it is trying to escape: it joins an in-flight
      // dial only when that dial belongs to its own force-reconnect group.
      // Regular requests join the newest dial. Nobody who may be asked
      // something joins an unattended dial, which gives up at the first
      // question: they dial for themselves and are asked.
      const joinable = opts.unattended ? pendingList : pendingList.filter((entry) => !entry.unattended);
      const pending = freshToken
        ? joinable.find((entry) => entry.freshToken === freshToken)
        : joinable.at(-1);
      if (pending) {
        pending.waiters.add(io.signal);
        io.status(`Waiting for the SSH connection to ${label} …`, { transient: true });
        const conn = await pending.promise;
        const lease = this.connections.acquire(conn.id, owner);
        if (lease) {
          conn.configForwards = mergeConfigForwards(conn.configForwards, configForwards);
          return { ...lease, reused: true, target };
        }
        // The transport died between ready and acquire; dial our own below.
      }
    }

    const waiters = new DialWaiters();
    waiters.add(io.signal);
    const dial = this.dialChain(plan, profile, io, owner, freshToken, waiters.signal).then((lease) => {
      if (freshToken) {
        // Tag before waiters observe the connection, and retire the replaced
        // transports so no later session multiplexes onto them.
        lease.connection.replacementToken = freshToken;
        this.retireReplacedTransports(key, lease.connection.id);
      }
      return lease;
    });
    const tracked = dial.then((lease) => lease.connection);
    tracked.catch(() => undefined); // waiters observe the rejection through their own await
    if (!opts.dedicatedTransport) {
      const entry = { promise: tracked, waiters, freshToken, ...(opts.unattended ? { unattended: true } : {}) };
      const list = this.pendingDials.get(key);
      if (list) list.push(entry);
      else this.pendingDials.set(key, [entry]);
    }
    try {
      const lease = await dial;
      return { ...lease, reused: false, target };
    } finally {
      const list = this.pendingDials.get(key);
      if (list) {
        const index = list.findIndex((entry) => entry.promise === tracked);
        if (index >= 0) list.splice(index, 1);
        if (list.length === 0) this.pendingDials.delete(key);
      }
    }
  }

  /** The hops `connect` dials for a profile, in dialing order, the target last. */
  dialPlan(profile: SshProfile): ChainHop[] {
    return this.buildChain(this.loadConfig(), this.resolveProfile(profile));
  }

  private buildChain(doc: ConfigDocument, profile: SshProfile): ChainHop[] {
    return buildChain(
      doc,
      profile,
      this.options.folderAuth,
      this.options.profileFolderAuth,
      this.options.savedSshProfile,
      this.options.passwordRefs,
      this.options.sharedSourceForProfile,
    );
  }

  /** The ssh_config alias whose Muxus metadata a session to this profile uses, as `connect` finds it. */
  metadataAliasFor(profile: SshProfile): string | undefined {
    if (profile.useConfig === false || profile.profileId) return undefined;
    return findMetadataAlias(this.loadConfig(), parseHostSpec(profile.target).host);
  }

  /** The ssh_config alias whose Muxus metadata the window applies to a tab dialing this profile. */
  listedMetadataAliasFor(profile: SshProfile): string | undefined {
    if (profile.useConfig === false || profile.profileId) return undefined;
    return listedMetadataAlias(this.loadConfig(), profile.target);
  }

  /** Whether a tab to this profile runs the computer's `ssh` program. */
  usesSystemOpenSsh(profile: SshProfile): boolean {
    if (profile.profileId) return this.options.systemOpenSshForProfile?.(profile.profileId) ?? false;
    if (!this.options.systemOpenSshForHost) return false;
    const alias = this.listedMetadataAliasFor(profile);
    return alias ? this.options.systemOpenSshForHost(alias) : false;
  }

  /** Whether a system OpenSSH host's settings leave SFTP on. Console compatibility shapes
   *  the built-in client's session, so the host editor greys it out for these hosts. */
  sftpAllowedFor(profile: SshProfile): boolean {
    if (profile.profileId) return !this.options.disableSftpForProfile?.(profile.profileId);
    const alias = this.listedMetadataAliasFor(profile);
    return !(alias && this.options.disableSftpForHost?.(alias));
  }

  /**
   * A stable database ID is a reference, not permission for a client or a
   * stale workspace to replace the saved connection fields. Resolve it at the
   * server boundary so edits and deletions take effect on the next dial.
   */
  resolveProfile(profile: SshProfile): SshProfile {
    if (!profile.profileId) return profile;
    const saved = this.options.savedSshProfile?.(profile.profileId);
    if (!saved || saved.profileId !== profile.profileId || saved.useConfig !== false) {
      throw new Error(`saved SSH profile "${profile.profileId}" was not found`);
    }
    // Connection fields come from the database. The keepalive fallback is an
    // application preference supplied by the current renderer, so the wire
    // value always wins — including its absence (preference set to
    // configuration-only), which must clear anything a client stored. So
    // does a link's host key fingerprint, which only tightens verification,
    // and the container or console a session enters, which is the session's
    // own choice rather than a connection setting.
    return {
      ...saved,
      keepaliveIntervalSeconds: profile.keepaliveIntervalSeconds,
      hostKeyFingerprint: profile.hostKeyFingerprint,
      environment: profile.environment,
    };
  }

  /**
   * Least-busy live, healthy transport with the same dial plan, if any.
   * A superseded transport is never handed out again; a force-reconnect
   * request reuses only the replacement its own gesture established.
   */
  private acquireShared(
    key: string,
    owner: ConnectionLeaseOwner,
    target: ChainHop,
    freshToken?: string,
  ): MuxedConnectionLease | undefined {
    const candidates = this.connections
      .list()
      .filter(
        (conn) =>
          conn.muxKey === key &&
          conn.health() === 'healthy' &&
          (freshToken ? conn.replacementToken === freshToken : !conn.superseded),
      )
      .sort((a, b) => this.connections.leaseCount(a.id) - this.connections.leaseCount(b.id));
    for (const conn of candidates) {
      const lease = this.connections.acquire(conn.id, owner);
      if (lease) return { ...lease, reused: true, target };
    }
    return undefined;
  }

  /**
   * A live replacement makes every older same-plan transport ineligible for
   * new consumers. Their existing leases (tunnels, transfers) stay valid, and
   * the transport still closes only after the last of them releases.
   */
  private retireReplacedTransports(key: string, replacementId: string): void {
    for (const conn of this.connections.list()) {
      if (conn.id === replacementId || conn.muxKey !== key || conn.superseded) continue;
      conn.superseded = true;
      this.log.info(
        { connId: conn.id, host: conn.host },
        'ssh transport superseded by a forced replacement',
      );
    }
  }

  /**
   * Terminal entry point: connect (sharing a transport when possible) and
   * open the shell channel. When a shared transport refuses another session
   * channel (sshd MaxSessions and similar per-connection caps), falls back
   * to a dedicated transport — a new pane never fails just because the
   * multiplexed connection is full.
   */
  async connectShell(
    profile: SshProfile,
    io: ConnectIo,
    cols: number,
    rows: number,
    term: string,
    opts: { freshTransport?: string; cwd?: string; backspaceKey?: TerminalBackspaceKey } = {},
  ): Promise<TerminalShell> {
    const { cwd, backspaceKey, ...connectOpts } = opts;
    const lease = await this.connect(profile, io, 'terminal', connectOpts);
    const settings = (resolved: ResolvedTarget) => environmentSession(sessionSettings(resolved), profile);
    try {
      const stream = await lease.connection.shell(
        cols,
        rows,
        term,
        settings(lease.target.resolved),
        cwd,
        backspaceKey,
      );
      return this.opened(lease, stream, lease.reused ? 'shared' : 'new', io);
    } catch (err) {
      lease.release();
      if (err instanceof RemoteShellTransportLostError) {
        this.throwIfNetworkLost(lease, err);
        return this.retryPlainShell(profile, io, cols, rows, term, lease, 'new', err, backspaceKey);
      }
      if (!lease.reused) throw err;
      this.log.info(
        { host: lease.connection.host, err: String(err) },
        'shared ssh transport refused a session; dialing a dedicated connection',
      );
      io.status('The shared SSH connection refused another session — opening a dedicated one …', { transient: true });
      const dedicated = await this.connect(profile, io, 'terminal', { dedicatedTransport: true });
      try {
        const stream = await dedicated.connection.shell(
          cols,
          rows,
          term,
          settings(dedicated.target.resolved),
          cwd,
          backspaceKey,
        );
        return this.opened(dedicated, stream, 'overflow', io);
      } catch (retryErr) {
        dedicated.release();
        if (retryErr instanceof RemoteShellTransportLostError) {
          this.throwIfNetworkLost(dedicated, retryErr);
          return this.retryPlainShell(
            profile,
            io,
            cols,
            rows,
            term,
            dedicated,
            'overflow',
            retryErr,
            backspaceKey,
          );
        }
        throw retryErr;
      }
    }
  }

  /** Report X11 trouble and describe what the new session ended up with. */
  private opened(
    lease: MuxedConnectionLease,
    stream: SshChannel,
    transport: TerminalShell['transport'],
    io: ConnectIo,
  ): TerminalShell {
    this.reportX11(lease, io);
    const conn = lease.connection;
    const { facts } = conn;
    const compression = facts.compression;
    return {
      lease,
      stream,
      transport,
      summary: {
        user: conn.user,
        host: conn.host,
        port: conn.port,
        jumpHosts: facts.jumpHosts,
        proxyCommand: facts.proxyCommand,
        shared: transport === 'shared',
        serverSoftware: facts.serverSoftware,
        authMethods: facts.authMethods,
        authKeyAlgorithm: facts.authKeyAlgorithm,
        cipher: facts.cipher,
        kex: facts.kex,
        compression:
          compression && compression !== 'none'
            ? 'on'
            : facts.compressionRequested
              ? 'unsupported'
              : 'off',
        sftp: conn.sftpAvailable,
        x11: this.x11State(lease, stream),
        agentForwarding: facts.agentForwarding,
      },
    };
  }

  /** Mirrors reportX11: a reason is given only when the session asked for X11. */
  private x11State(
    lease: MuxedConnectionLease,
    stream: SshChannel,
  ): SshSessionSummary['x11'] {
    if (lease.connection.x11Forwarded(stream)) return 'on';
    if (!this.options.x11?.enabled()) return 'off';
    const forwardX11 = lease.target.resolved.forwardX11;
    if (this.options.x11.status().source === 'none') return forwardX11 === true ? 'no-server' : 'off';
    return lease.connection.x11Refused() && this.options.x11.wanted(forwardX11) ? 'refused' : 'off';
  }

  /**
   * A host that explicitly sets ForwardX11 yes hears why it did not happen.
   * The default (on only with the bundled Windows X server) stays silent,
   * as MobaXterm does on servers without X11 forwarding.
   */
  private reportX11(lease: MuxedConnectionLease, io: ConnectIo): void {
    // With X11 switched off in Settings, hosts' ForwardX11 is ignored silently.
    if (!this.options.x11?.enabled() || lease.target.resolved.forwardX11 !== true) return;
    if (this.options.x11.status().source === 'none') {
      io.status(this.options.x11.missingServerMessage());
    } else if (lease.connection.x11Refused()) {
      io.status(
        'This server refused X11 forwarding. It needs "X11Forwarding yes" in sshd_config and xauth installed.',
      );
    }
  }

  /**
   * A connection that ends while a shell is set up means a server that
   * rejects shell integration only on a host not known to run commands. One
   * that answered the probe before was cut off by the network, so its session
   * fails like any other lost connection, and the next one is set up in full.
   */
  private throwIfNetworkLost(failed: MuxedConnectionLease, error: RemoteShellTransportLostError): void {
    const { connection } = failed;
    if (!this.shellProbeAnswered.has(connection.muxKey)) return;
    const reason = this.closeReasons.get(connection.transport) ?? error.transportError?.message;
    this.log.info(
      { host: connection.host, err: error.transportError ?? error },
      'ssh connection lost while a shell was starting on a host that runs commands',
    );
    throw new Error(`The SSH connection was lost while the shell was starting${reason ? `: ${reason}` : '.'}`);
  }

  private async retryPlainShell(
    profile: SshProfile,
    io: ConnectIo,
    cols: number,
    rows: number,
    term: string,
    failed: MuxedConnectionLease,
    transport: TerminalShell['transport'],
    error: RemoteShellTransportLostError,
    backspaceKey: TerminalBackspaceKey | undefined,
  ): Promise<TerminalShell> {
    // A probe-triggered disconnect can happen for config aliases and direct
    // profiles alike. The non-compatibility mux key is therefore the stable
    // runtime identity to remember, without silently persisting host edits.
    this.automaticPlainShellKeys.add(failed.connection.muxKey);
    this.log.info(
      { host: failed.connection.host, err: error.transportError ?? error },
      'remote shell integration disconnected the transport; retrying as a plain console',
    );
    io.status(
      'This server rejected SSH shell integration — reconnecting in plain-console mode …',
      { transient: true },
    );
    const compatible = await this.connect(profile, io, 'terminal', {
      dedicatedTransport: true,
      forcePlainShell: true,
    });
    try {
      const stream = await compatible.connection.shell(
        cols,
        rows,
        term,
        sessionSettings(compatible.target.resolved),
        undefined,
        backspaceKey,
      );
      return this.opened(compatible, stream, transport, io);
    } catch (retryError) {
      compatible.release();
      throw retryError;
    }
  }

  private async dialChain(
    plan: RoutePlan,
    profile: SshProfile,
    io: ConnectIo,
    owner: ConnectionLeaseOwner,
    freshToken: string | undefined,
    signal: AbortSignal,
    reuseJumpHops = true,
  ): Promise<ConnectionLease> {
    const { chain } = plan;
    // Ride the deepest jump hop this route is already logged in to, so a
    // second connection behind a jump host costs no second login there.
    let first = 0;
    let route: JumpHop | undefined;
    for (let i = chain.length - 2; reuseJumpHops && i >= 0 && !route; i--) {
      route = this.jumpHops.reusable(muxKey(chain.slice(0, i + 1)), freshToken);
      if (route) first = i + 1;
    }
    const reused = route;
    reused?.retain();
    const postAuth: Promise<void>[] = [];
    let dialed: DialedHop | undefined;
    // Where a failure happened decides whether another jump route may help.
    let failingHop = first;
    let openingChannel = false;
    try {
      for (let i = first; i < chain.length; i++) {
        if (signal.aborted) throw new Error(DIAL_CANCELLED);
        const hop = chain[i]!;
        failingHop = i;
        const reusing = route !== undefined && route === reused;
        const via = route
          ? ` via ${route.label}${reusing ? ' over its open connection' : ''}`
          : '';
        io.status(
          `Connecting to ${hop.user}@${hop.resolved.hostname}:${hop.port}${via} …`,
          { transient: true },
        );
        let tunnel: SshTunnel | undefined;
        if (route) {
          openingChannel = true;
          try {
            tunnel = await openJumpChannel(route.transport, hop.resolved.hostname, hop.port, signal);
            openingChannel = false;
          } catch (err) {
            // A refusal from a live jump host is about the target. Anything
            // else means the shared connection itself is gone or unusable.
            if (reusing && !signal.aborted && (route.isClosed || !isChannelOpenRefusal(err))) {
              throw new StaleJumpHopError(route, err);
            }
            throw err;
          }
        }
        const hopIo = i < chain.length - 1 ? jumpHostIo(io, plan.destination) : io;
        const result = await this.dialer.dial(hop, tunnel, hopIo, signal);
        postAuth.push(result.postAuth);
        if (i === chain.length - 1) {
          dialed = result;
          break;
        }
        const next = this.jumpHops.add({
          key: muxKey(chain.slice(0, i + 1)),
          label: hop.spec.host,
          transport: result.transport,
          parent: route,
          replacementToken: freshToken,
        });
        next.retain();
        route?.release();
        route = next;
      }
    } catch (err) {
      // Hops dialed for this chain close unless another chain rides them.
      route?.release();
      if (err instanceof StaleJumpHopError) {
        err.hop.superseded = true;
        this.log.info(
          { hop: err.hop.label, err: err.cause },
          'shared ssh jump host connection failed; dialing the jump host again',
        );
        return this.dialChain(plan, profile, io, owner, freshToken, signal, false);
      }
      // dial() already logged the raw failure; this adds which hop died.
      this.log.debug({ err, hops: chain.length, from: first }, 'ssh dial chain aborted');
      if (err instanceof Error && isRouteFailure(err, chain, failingHop, openingChannel)) {
        routeFailures.set(
          err,
          chain
            .slice(0, -1)
            .map((hop) => hop.spec.host)
            .join(' → '),
        );
      }
      throw err;
    }

    return registerConnection(
      {
        log: this.log,
        connections: this.connections,
        closeReasons: this.closeReasons,
        shellProbeAnswered: this.shellProbeAnswered,
        shellIntegrated: this.shellIntegrated,
        x11: this.options.x11,
      },
      plan,
      profile,
      owner,
      dialed!,
      route,
      postAuth,
    );
  }

  closeAll(): void {
    this.connections.closeAll();
    this.jumpHops.closeAll();
  }
}

function mergeConfigForwards(
  current: readonly ConfigForward[],
  requested: readonly ConfigForward[],
): ConfigForward[] {
  const merged = [...current];
  for (const forward of requested) {
    if (
      !merged.some(
        (existing) =>
          existing.type === forward.type &&
          existing.bindPort === forward.bindPort &&
          existing.targetHost === forward.targetHost &&
          existing.targetPort === forward.targetPort,
      )
    ) {
      merged.push(forward);
    }
  }
  return merged;
}

/** direct-tcpip channel from a jump host to the next hop — the `ssh -W` equivalent. */
async function openJumpChannel(
  transport: SshTransport,
  host: string,
  port: number,
  signal: AbortSignal,
): Promise<SshTunnel> {
  let giveUp: () => void = () => undefined;
  // The jump host's own attempt cannot be taken back, so it is left to end unheard.
  const cancelled = new Promise<never>((_resolve, reject) => {
    giveUp = () => reject(new Error(DIAL_CANCELLED));
    signal.addEventListener('abort', giveUp);
  });
  try {
    return await Promise.race([transport.openTunnel(host, port), cancelled]);
  } catch (err) {
    if (signal.aborted) throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`jump host could not reach ${host}:${port}: ${message}`, { cause: err });
  } finally {
    signal.removeEventListener('abort', giveUp);
  }
}

/** The attempts that wait for one dial, which is given up once each of them has been. */
class DialWaiters {
  private count = 0;
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;

  add(signal: AbortSignal | undefined): void {
    this.count += 1;
    signal?.addEventListener('abort', () => {
      this.count -= 1;
      if (this.count === 0) this.controller.abort();
    }, { once: true });
  }
}

/** The server answered a channel open with an explicit refusal (RFC 4254 reason code). */
function isChannelOpenRefusal(err: unknown): boolean {
  return isSshError(err instanceof Error ? err.cause : undefined, 'CHANNEL_OPEN_FAILED');
}

/**
 * Dial failures another jump route could avoid, mapped to the route that
 * failed ('' for a direct connection). A target that refuses the login is
 * the same target on every route, and a cancelled prompt is the user's
 * choice, so neither tries the next route.
 */
const routeFailures = new WeakMap<Error, string>();

export { STOP_FALLBACK };

const NETWORK_FAILURE =
  /connection refused|could not resolve|timed out|connection reset|no route to|network is unreachable|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE/i;

export function isRouteFailure(
  err: Error,
  chain: readonly ChainHop[],
  failingHop: number,
  openingChannel: boolean,
): boolean {
  // A cancelled prompt is the user's choice; a rejected or changed host key
  // must be seen, not quietly routed around.
  if (STOP_FALLBACK.test(err.message)) return false;
  // A jump host failed, or could not reach the next hop.
  if (failingHop < chain.length - 1 || openingChannel) return true;
  // The target itself: only a direct connection that never got through counts.
  return chain.length === 1 && NETWORK_FAILURE.test(err.message);
}

/** A shared jump hop could not carry another chain; the chain dials it again. */
class StaleJumpHopError extends Error {
  constructor(
    readonly hop: JumpHop,
    cause: unknown,
  ) {
    super(`shared connection to jump host ${hop.label} failed`, { cause });
  }
}
