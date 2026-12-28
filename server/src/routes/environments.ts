import net from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CONTAINER_NAME_PATTERN,
  CONTAINER_RUNTIMES,
  KUBE_CONTEXT_PATTERN,
  KUBE_NAME_PATTERN,
  LIBVIRT_DOMAIN_PATTERN,
  LIBVIRT_URIS,
  PROXMOX_MAX_VMID,
  PROXMOX_MIN_VMID,
  REX_ID_PATTERN,
  REX_LABEL_PATTERN,
  TMUX_ID_PATTERN,
  TMUX_NAME_PATTERN,
  type EnvironmentActionResponse,
  type EnvironmentPortResponse,
  type EnvironmentsResponse,
  type KeptSessionsResponse,
  type ListeningPortsResponse,
} from '@muxus/shared';
import type { AppContext } from '../app.js';
import {
  containerlabTopology,
  discoverEnvironments,
  kubernetesNamespaces,
  kubernetesPods,
  libvirtAddresses,
  libvirtDisplay,
  proxmoxAddresses,
  runEnvironmentAction,
} from '../environments/discovery.js';
import { listeningPorts } from '../environments/ports.js';
import {
  localProbeRunner,
  remoteProbeRunner,
  scriptProbeRunner,
  type ProbeRunner,
} from '../environments/probe-runner.js';
import { HttpProblem, sendError } from '../util/errors.js';
import type { RexHost } from '../rex/hosts.js';
import { isRexError } from '../rex/protocol.js';
import { localRexDial, sshRexDial } from '../rex/server.js';
import { localTmuxOpen, sshTmuxOpen, type TmuxHost } from '../tmux/hosts.js';
import { wslHostKey, wslProbeRunner, wslRexHost, wslTmuxHost } from '../local/wsl-hosts.js';

const contextSchema = z.string().regex(KUBE_CONTEXT_PATTERN).optional();
const vmidSchema = z.coerce.number().int().min(PROXMOX_MIN_VMID).max(PROXMOX_MAX_VMID);
const uriSchema = z.enum(LIBVIRT_URIS).optional();
const domainSchema = z.string().regex(LIBVIRT_DOMAIN_PATTERN);

const discoveryQuery = z.object({ auto: z.literal('1').optional() });
const namespacesQuery = z.object({ context: contextSchema });
const podsQuery = z.object({
  context: contextSchema,
  /** Absent lists every namespace. */
  namespace: z.string().regex(KUBE_NAME_PATTERN).optional(),
});
const topologyQuery = z.object({
  runtime: z.enum(CONTAINER_RUNTIMES),
  lab: z.string().min(1).max(128),
});
const libvirtQuery = z.object({ uri: uriSchema, domain: domainSchema });
const proxmoxQuery = z.object({ type: z.enum(['qemu', 'lxc']), vmid: vmidSchema });

const actionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('container'),
    runtime: z.enum(CONTAINER_RUNTIMES),
    container: z.string().regex(CONTAINER_NAME_PATTERN),
    action: z.enum(['start', 'stop', 'restart', 'pause', 'unpause', 'remove']),
  }),
  z.object({
    kind: z.literal('compose'),
    runtime: z.enum(CONTAINER_RUNTIMES),
    project: z.string().min(1).max(128),
    action: z.enum(['start', 'stop', 'restart']),
  }),
  z.object({
    kind: z.literal('proxmox'),
    type: z.enum(['qemu', 'lxc']),
    vmid: z.number().int().min(PROXMOX_MIN_VMID).max(PROXMOX_MAX_VMID),
    action: z.enum(['start', 'shutdown', 'reboot', 'stop']),
  }),
  z.object({
    kind: z.literal('libvirt'),
    uri: uriSchema,
    domain: domainSchema,
    action: z.enum(['start', 'shutdown', 'reboot', 'destroy']),
  }),
]);

const rexId = z.string().regex(REX_ID_PATTERN);
const rexName = z.string().regex(REX_LABEL_PATTERN);
const rexActionSchema = z.discriminatedUnion('action', [
  z.object({ kind: z.literal('rex'), action: z.literal('start-server') }),
  z.object({ kind: z.literal('rex'), action: z.literal('new-session'), name: rexName.optional() }),
  z.object({ kind: z.literal('rex'), action: z.literal('new-window'), session: rexId, folderOf: rexId.optional() }),
  z.object({
    kind: z.literal('rex'),
    action: z.literal('split'),
    session: rexId,
    block: rexId,
    direction: z.enum(['left', 'right', 'up', 'down']),
  }),
  z.object({ kind: z.literal('rex'), action: z.literal('rename-session'), session: rexId, name: rexName }),
  // An empty name takes the name away again.
  z.object({
    kind: z.literal('rex'),
    action: z.literal('rename-window'),
    session: rexId,
    window: rexId,
    name: rexName.or(z.literal('')),
  }),
  z.object({
    kind: z.literal('rex'),
    action: z.literal('rename-terminal'),
    session: rexId,
    block: rexId,
    name: rexName.or(z.literal('')),
  }),
  z.object({ kind: z.literal('rex'), action: z.literal('close-terminal'), session: rexId, block: rexId }),
  z.object({ kind: z.literal('rex'), action: z.literal('close-window'), session: rexId, window: rexId }),
  z.object({ kind: z.literal('rex'), action: z.literal('end-session'), session: rexId }),
]);

const tmuxId = z.string().regex(TMUX_ID_PATTERN);
const tmuxName = z.string().regex(TMUX_NAME_PATTERN);
const tmuxActionSchema = z.discriminatedUnion('action', [
  z.object({ kind: z.literal('tmux'), action: z.literal('new-session'), name: tmuxName.optional() }),
  z.object({ kind: z.literal('tmux'), action: z.literal('new-window'), session: tmuxId, folderOf: tmuxId.optional() }),
  z.object({
    kind: z.literal('tmux'),
    action: z.literal('split'),
    session: tmuxId,
    block: tmuxId,
    direction: z.enum(['left', 'right', 'up', 'down']),
  }),
  z.object({ kind: z.literal('tmux'), action: z.literal('rename-session'), session: tmuxId, name: tmuxName }),
  // An empty name lets tmux name the window after its program again.
  z.object({
    kind: z.literal('tmux'),
    action: z.literal('rename-window'),
    session: tmuxId,
    window: tmuxId,
    name: tmuxName.or(z.literal('')),
  }),
  z.object({ kind: z.literal('tmux'), action: z.literal('close-terminal'), session: tmuxId, block: tmuxId }),
  z.object({ kind: z.literal('tmux'), action: z.literal('close-window'), session: tmuxId, window: tmuxId }),
  z.object({ kind: z.literal('tmux'), action: z.literal('end-session'), session: tmuxId }),
]);

/** How old a reading of a host's tmux may be for a list that asks every few seconds. */
const TMUX_READING_AGE_MS = 10_000;

const sessionsQuery = z.object({ fresh: z.literal('1').optional() });

/**
 * How seldom a WSL distribution is read that nothing of Muxus keeps running.
 * Every command run in one puts off the moment WSL stops it, and a list that
 * asked every few seconds would keep it running for good.
 */
const WSL_IDLE_READ_MS = 60_000;

/** The actions that leave a session behind that was not there before. */
const STARTS_SESSION = new Set(['new-session', 'new-window', 'split']);

const portSchema = z.object({
  /** As seen from the SSH host: 127.0.0.1 for a published port, or a guest's address. */
  host: z
    .string()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9.:_-]+$/),
  port: z.number().int().min(1).max(65535),
  /** Listen on the same port number here when it is free, as `ssh -L 8080:…:8080` would. */
  samePort: z.boolean().optional(),
});

/** Ports below this need privileges to listen on. */
const FIRST_UNPRIVILEGED_PORT = 1024;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpProblem(400, parsed.error.issues[0]?.message ?? 'invalid request');
  return parsed.data;
}

/** Whether nothing listens on a loopback port yet. */
function localPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

/** A free loopback port for a new listener. */
function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

/**
 * Containers, clusters, labs and VMs on the computer running Muxus
 * (`/api/environments/local`), on the far end of a live SSH connection
 * (`/api/environments/ssh/:connId`) or in one of the computer's WSL
 * distributions (`/api/environments/wsl/:distribution`). Each request runs
 * the host's own tools over one exec channel of that connection, or through
 * `wsl.exe`; nothing is installed.
 *
 * Automatic discovery (`?auto=1`) skips a connection whose server never ran
 * a command, the way the status bar does: some network devices drop the
 * whole connection when a second channel asks to exec.
 */
export function registerEnvironmentRoutes(app: FastifyInstance, ctx: AppContext): void {
  const inFlight = new Map<string, Promise<EnvironmentsResponse>>();

  /** Connections whose end is being watched, to forget their Rex server and their tmux with them. */
  const watched = new Set<string>();

  /** What a distribution nothing keeps running last answered, by the kind of reading and its host. */
  const idleReadings = new Map<string, { at: number; value: unknown }>();

  /**
   * Run `work` in a WSL distribution. One that is stopped is left stopped
   * unless `start` says a person asked for something there. `polled` names a
   * reading that lists ask for again and again: for a distribution nothing of
   * Muxus keeps running it is taken seldom, and no connection is left open to
   * it, so that it stops when WSL would stop it.
   */
  const inWsl = async <T>(
    name: string,
    work: (run: ProbeRunner, rex: RexHost, tmux: TmuxHost, wsl?: string) => Promise<T>,
    options: { start?: boolean; polled?: string; fresh?: boolean },
  ): Promise<T> => {
    if (process.platform !== 'win32') throw new HttpProblem(404, 'WSL is part of Windows.');
    const distribution = await ctx.wsl.resolve(name).catch((error: unknown) => {
      throw new HttpProblem(404, error instanceof Error ? error.message : String(error));
    });
    const target = { distribution };
    const key = wslHostKey(target);
    const readings = ['environments', 'sessions'].map((kind) => `${kind}\n${key}`);
    if (!(await ctx.wsl.isRunning(distribution))) {
      for (const reading of readings) idleReadings.delete(reading);
      ctx.rex.forget(key);
      ctx.tmux.forget(key, `“${distribution}” was stopped.`);
      if (!options.start) throw new HttpProblem(409, `“${distribution}” is not running.`);
      await ctx.wsl.prepare({ distribution, options: ['-d', distribution], command: true }).catch((error: unknown) => {
        throw new HttpProblem(502, error instanceof Error ? error.message : String(error));
      });
    }
    const reading = options.polled ? `${options.polled}\n${key}` : undefined;
    if (reading && !options.fresh && !ctx.wsl.held(distribution)) {
      const last = idleReadings.get(reading);
      if (last && Date.now() - last.at < WSL_IDLE_READ_MS) return last.value as T;
    }
    try {
      const value = await work(wslProbeRunner(target), wslRexHost(target), wslTmuxHost(target), distribution);
      if (reading) idleReadings.set(reading, { at: Date.now(), value });
      // What was read before something was asked for there is out of date.
      else if (options.start) for (const stale of readings) idleReadings.delete(stale);
      return value;
    } finally {
      // The connection the sessions are read over would keep the distribution running by itself.
      if (!ctx.wsl.held(distribution)) ctx.rex.forget(key);
    }
  };

  /** Tell the distribution's keeper how many sessions a reading found. A server that could not be read says nothing. */
  const noteWslSessions = (
    distribution: string | undefined,
    kept: ReadonlyArray<{ environment?: { sessions: readonly unknown[] }; problem?: string } | undefined>,
  ): void => {
    if (!distribution) return;
    const count = kept.reduce((sum, reading) => sum + (reading?.environment?.sessions.length ?? 0), 0);
    if (count > 0 || kept.every((reading) => !reading?.problem)) ctx.wsl.noteSessions(distribution, count);
  };

  const withRunner = async <T>(
    req: FastifyRequest,
    work: (run: ProbeRunner, rex: RexHost, tmux: TmuxHost, wsl?: string) => Promise<T>,
    options: { auto?: boolean; start?: boolean; polled?: string; fresh?: boolean } = {},
  ): Promise<T | EnvironmentsResponse> => {
    const { connId, distribution } = (req.params ?? {}) as { connId?: string; distribution?: string };
    if (distribution !== undefined) return inWsl(distribution, work, options);
    if (!connId) {
      const run = localProbeRunner();
      return work(run, { key: 'local', run, dial: localRexDial }, { key: 'local', run, open: localTmuxOpen() });
    }
    const system = ctx.systemOpenSsh.acquire(connId);
    if (system) {
      try {
        if (options.auto && !(await system.connection.runsCommands())) {
          return { status: 'unsupported', message: 'The host does not run commands.' };
        }
        // Commands run over the user's ssh; a Rex socket and a tmux client need a channel of Muxus's own.
        const run = scriptProbeRunner(system.connection.runScript);
        return await work(run, { key: connId, run }, { key: connId, run });
      } finally {
        system.release();
      }
    }
    const lease = ctx.connections.acquire(connId, 'environments');
    if (!lease) throw new HttpProblem(404, 'connection not found');
    try {
      if (options.auto && !lease.connection.ranCommand()) {
        return { status: 'unsupported', message: 'The host does not run commands.' };
      }
      const { transport } = lease.connection;
      if (!watched.has(connId)) {
        watched.add(connId);
        lease.connection.onClose(() => {
          watched.delete(connId);
          ctx.rex.forget(connId);
          ctx.tmux.forget(connId);
        });
      }
      const run = remoteProbeRunner(transport);
      return await work(
        run,
        { key: connId, run, dial: (socket) => sshRexDial(transport, socket) },
        { key: connId, run, open: sshTmuxOpen(transport) },
      );
    } finally {
      lease.release();
    }
  };

  const handle =
    <T>(work: (req: FastifyRequest) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        return await work(req);
      } catch (err) {
        return sendError(reply, err);
      }
    };

  for (const prefix of [
    '/api/environments/local',
    '/api/environments/ssh/:connId',
    '/api/environments/wsl/:distribution',
  ]) {
    app.get(
      prefix,
      handle(async (req) => {
        const { auto } = parse(discoveryQuery, req.query);
        const { connId, distribution } = (req.params ?? {}) as { connId?: string; distribution?: string };
        const host = connId ?? (distribution !== undefined ? `wsl:${distribution.toLowerCase()}` : 'local');
        const key = `${host}:${auto ?? ''}`;
        let pending = inFlight.get(key);
        if (!pending) {
          pending = withRunner(
            req,
            async (run, rex, _tmux, wsl): Promise<EnvironmentsResponse> => {
              let rexReading: Awaited<ReturnType<typeof ctx.rex.read>> | undefined;
              const found = await discoverEnvironments(run, async (status) => {
                rexReading = await ctx.rex.read(rex, status);
                return rexReading;
              });
              const tmux = found.environments.find((environment) => environment.kind === 'tmux');
              noteWslSessions(wsl, [
                rexReading,
                {
                  ...(tmux?.kind === 'tmux' ? { environment: tmux } : {}),
                  ...(found.problems.some((problem) => problem.provider === 'tmux') ? { problem: 'unread' } : {}),
                },
              ]);
              return { status: 'ok', sampledAt: Date.now(), ...found };
            },
            // Read when a person asks; the lists that ask by themselves say so.
            { auto: auto === '1', polled: 'environments', fresh: auto !== '1' },
          ).finally(() => inFlight.delete(key));
          inFlight.set(key, pending);
        }
        return pending;
      }),
    );

    app.get(
      `${prefix}/kubernetes/namespaces`,
      handle(async (req) => {
        const { context } = parse(namespacesQuery, req.query);
        return withRunner(req, async (run) => ({ namespaces: await kubernetesNamespaces(run, context) }));
      }),
    );

    app.get(
      `${prefix}/kubernetes/pods`,
      handle(async (req) => {
        const { context, namespace } = parse(podsQuery, req.query);
        return withRunner(req, async (run) => ({ pods: await kubernetesPods(run, context, namespace) }));
      }),
    );

    app.get(
      `${prefix}/containerlab/topology`,
      handle(async (req) => {
        const { runtime, lab } = parse(topologyQuery, req.query);
        return withRunner(req, (run) => containerlabTopology(run, runtime, lab));
      }),
    );

    app.get(
      `${prefix}/libvirt/addresses`,
      handle(async (req) => {
        const { uri, domain } = parse(libvirtQuery, req.query);
        return withRunner(req, async (run) => ({ addresses: await libvirtAddresses(run, uri, domain) }));
      }),
    );

    app.get(
      `${prefix}/libvirt/display`,
      handle(async (req) => {
        const { uri, domain } = parse(libvirtQuery, req.query);
        return withRunner(req, async (run) => {
          const vnc = await libvirtDisplay(run, uri, domain);
          return vnc ? { vnc } : {};
        });
      }),
    );

    app.get(
      `${prefix}/proxmox/addresses`,
      handle(async (req) => {
        const { type, vmid } = parse(proxmoxQuery, req.query);
        return withRunner(req, async (run) => ({ addresses: await proxmoxAddresses(run, type, vmid) }));
      }),
    );

    app.get(
      `${prefix}/ports`,
      handle(
        (req) =>
          withRunner(req, (run) => listeningPorts(run)) as Promise<ListeningPortsResponse>,
      ),
    );

    /**
     * Only what the host keeps running, for a list that keeps its sessions
     * current. Rex is read over a connection that stays open between
     * requests, without running a command once the server's address is
     * known. tmux is asked through a client a tab is attached with; with no
     * tab there it takes a command, so a reading is good for a few seconds
     * unless `fresh` asks for a new one.
     */
    app.get(
      `${prefix}/sessions`,
      handle((req) => {
        const { fresh } = parse(sessionsQuery, req.query);
        return withRunner(
          req,
          async (_run, rex, tmux, wsl): Promise<KeptSessionsResponse> => {
            const [rexReading, tmuxReading] = await Promise.all([
              ctx.rex.read(rex),
              ctx.tmux.read(tmux, fresh ? {} : { maxAgeMs: TMUX_READING_AGE_MS }),
            ]);
            noteWslSessions(wsl, [rexReading, tmuxReading]);
            return { rex: rexReading, tmux: tmuxReading };
          },
          { polled: 'sessions', fresh: !!fresh },
        );
      }),
    );

    app.post(
      `${prefix}/actions`,
      handle(async (req) => {
        if ((req.body as { kind?: unknown } | null)?.kind === 'rex') {
          const action = parse(rexActionSchema, req.body);
          return withRunner(
            req,
            async (_run, rex, _tmux, wsl): Promise<EnvironmentActionResponse> => {
              try {
                const done = await ctx.rex.act(rex, action);
                if (wsl && done.ok && STARTS_SESSION.has(action.action)) ctx.wsl.sessionStarted(wsl);
                return done;
              } catch (error) {
                if (!isRexError(error)) throw error;
                return { ok: false, output: error.message };
              }
            },
            // A person asked: a distribution that is stopped is started for it.
            { start: true },
          );
        }
        if ((req.body as { kind?: unknown } | null)?.kind === 'tmux') {
          const action = parse(tmuxActionSchema, req.body);
          return withRunner(
            req,
            async (_run, _rex, tmux, wsl) => {
              const done = await ctx.tmux.act(tmux, action);
              if (wsl && done.ok && STARTS_SESSION.has(action.action)) ctx.wsl.sessionStarted(wsl);
              return done;
            },
            { start: true },
          );
        }
        const action = parse(actionSchema, req.body);
        return withRunner(req, (run) => runEnvironmentAction(run, action));
      }),
    );
  }

  /**
   * Open a port on the far side of an SSH host on this computer: a published
   * container port, a hypervisor's web interface, a guest's service. An
   * existing forward to the same place is reused.
   */
  app.post(
    '/api/environments/ssh/:connId/ports',
    handle(async (req): Promise<EnvironmentPortResponse> => {
      const { connId } = req.params as { connId: string };
      const { host, port, samePort } = parse(portSchema, req.body);
      const system = ctx.systemOpenSsh.acquire(connId);
      if (system) {
        system.release();
        throw new HttpProblem(400, 'Opening ports is not available with system OpenSSH.');
      }
      const existing = ctx.forwards
        .list(connId)
        .find(
          (forward) =>
            forward.type === 'local' &&
            forward.status === 'active' &&
            forward.targetHost === host &&
            forward.targetPort === port,
        );
      if (existing) return { forwardId: existing.id, localPort: existing.bindPort };
      const request = { connId, type: 'local' as const, targetHost: host, targetPort: port };
      if (samePort && port >= FIRST_UNPRIVILEGED_PORT && (await localPortFree(port))) {
        try {
          const info = await ctx.forwards.start({ ...request, bindPort: port });
          return { forwardId: info.id, localPort: info.bindPort };
        } catch (error) {
          // Someone took the number meanwhile: any free one will do.
          if (!(error instanceof HttpProblem) || error.status !== 400) throw error;
        }
      }
      const info = await ctx.forwards.start({ ...request, bindPort: await freeLocalPort() });
      return { forwardId: info.id, localPort: info.bindPort };
    }),
  );
}
