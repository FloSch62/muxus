import net from 'node:net';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ConnectionDiagnosticsResponse, ReachableResponse } from '@muxus/shared';
import { sshProfileSchema, telnetProfileSchema } from '@muxus/shared/ws-protocol';
import type { AppContext } from '../app.js';
import { diagnoseSsh, diagnoseTelnet } from '../diagnostics/connection-diagnostics.js';
import { HttpProblem, sendError } from '../util/errors.js';

const diagnoseSchema = z.object({
  profile: z.discriminatedUnion('kind', [sshProfileSchema, telnetProfileSchema]),
});

const reachableSchema = z.object({
  host: z.string().trim().min(1).max(253),
  port: z.number().int().min(1).max(65535),
});

/** How long a host gets to accept a connection before another route is tried. */
const REACHABLE_TIMEOUT_MS = 2500;

/**
 * Whether a TCP port accepts a connection from this computer. Nothing is
 * sent: the connection is closed as soon as it opens.
 */
export function tcpReachable(host: string, port: number, timeoutMs = REACHABLE_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    // A bracketed IPv6 literal, as a URL writes it, is the bare address here.
    const address = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    const socket = net.connect({ host: address, port, autoSelectFamily: true });
    let settled = false;
    const finish = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(reachable);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** Network checks for a session that failed to connect, run from this computer. */
export function registerDiagnosticsRoutes(app: FastifyInstance, ctx: AppContext): void {
  // A web page that tries a direct connection before its gateways asks here first.
  app.post('/api/diagnostics/reachable', async (req, reply) => {
    try {
      const parsed = reachableSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid reachability request');
      const response: ReachableResponse = {
        reachable: await tcpReachable(parsed.data.host, parsed.data.port),
      };
      return response;
    } catch (err) {
      return sendError(reply, err);
    }
  });
  app.post('/api/diagnostics/connection', async (req, reply) => {
    try {
      const parsed = diagnoseSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid diagnostics request');
      const { profile } = parsed.data;
      let response: ConnectionDiagnosticsResponse;
      if (profile.kind === 'telnet') {
        response = await diagnoseTelnet(profile);
      } else {
        let chain;
        try {
          chain = ctx.connections.dialPlan(profile);
        } catch (err) {
          // A broken plan (missing saved jump host, ProxyJump cycle) is
          // itself the diagnosis; nothing was dialed.
          throw new HttpProblem(422, err instanceof Error ? err.message : String(err));
        }
        response = await diagnoseSsh(chain);
      }
      req.log.info(
        { checked: response.checked, failed: response.checks.filter((c) => c.status === 'fail').map((c) => c.label) },
        'connection diagnostics',
      );
      return response;
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
