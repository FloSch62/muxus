import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { WslDistributionsResponse } from '@muxus/shared';
import type { AppContext } from '../app.js';
import { HttpProblem, sendError } from '../util/errors.js';

const distributionSchema = z.object({ name: z.string().min(1).max(256) });

/** Local shells the server can offer beyond the configured ones. */
export function registerLocalShellRoutes(app: FastifyInstance, ctx: Pick<AppContext, 'wsl'>): void {
  const distributions = async (): Promise<WslDistributionsResponse> => ({
    distributions: await ctx.wsl.list(),
  });

  // Read on every request, so a distribution installed or removed while Muxus
  // runs shows up the next time the list is asked for.
  app.get('/api/local-shells/wsl', distributions);

  for (const action of ['start', 'stop'] as const) {
    app.post(`/api/local-shells/wsl/${action}`, async (req, reply) => {
      try {
        const parsed = distributionSchema.safeParse(req.body);
        if (!parsed.success) throw new HttpProblem(400, 'a distribution name is required');
        await ctx.wsl[action](parsed.data.name).catch((error: unknown) => {
          throw new HttpProblem(502, error instanceof Error ? error.message : String(error));
        });
        return await distributions();
      } catch (error) {
        return sendError(reply, error);
      }
    });
  }
}
