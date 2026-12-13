import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';

const modelParams = z.object({
  language: z.enum(['sros', 'srlinux']),
  version: z.string().regex(/^\d+\.\d+(?:\.R?\d+)?$/i),
});

/** What the settings show of the SR language servers, and the models to remove. */
export function registerSrLanguageRoutes(app: FastifyInstance, ctx: Pick<AppContext, 'srLanguage'>): void {
  app.get('/api/sr-language', async () => ctx.srLanguage.status());

  app.delete('/api/sr-language/models/:language/:version', async (req, reply) => {
    const params = modelParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ message: 'invalid release' });
    const removed = await ctx.srLanguage.removeModels(params.data.language, params.data.version);
    if (!removed) return reply.code(404).send({ message: 'no such models' });
    return { ok: true };
  });
}
