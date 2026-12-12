import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { HttpProblem, sendError } from '../util/errors.js';

const targetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local') }),
  z.object({ kind: z.literal('ssh'), connId: z.string().min(1).max(64) }),
]);

/** A path of the host as its sh takes it: no NUL, no line breaks. */
const pathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\0\r\n]/.test(value));

const statusSchema = z.object({
  target: targetSchema,
  folders: z.array(pathSchema).max(64),
});

const fileSchema = z.object({
  target: targetSchema,
  root: pathSchema,
  path: pathSchema.refine((value) => !value.startsWith('-')),
  version: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('rev'), rev: z.string().max(80) }),
    z.object({ kind: z.literal('worktree') }),
  ]),
});

const commitSchema = z.object({
  target: targetSchema,
  root: pathSchema,
  hash: z.string().regex(/^[0-9a-f]{7,64}$/),
});

/**
 * The source control view: the repositories of the folders open in a
 * window's sessions, a file in one of their versions, and what a commit
 * changed. Nothing here writes to a repository.
 */
export function registerSourceControlRoutes(
  app: FastifyInstance,
  ctx: Pick<AppContext, 'sourceControl'>,
): void {
  app.post('/api/source-control/status', async (req, reply) => {
    try {
      const parsed = statusSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid source control request');
      return await ctx.sourceControl.status(parsed.data.target, parsed.data.folders);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/source-control/file', async (req, reply) => {
    try {
      const parsed = fileSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid source control request');
      const { target, root, path, version } = parsed.data;
      return await ctx.sourceControl.file(target, root, path, version);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/source-control/commit', async (req, reply) => {
    try {
      const parsed = commitSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid source control request');
      const { target, root, hash } = parsed.data;
      return await ctx.sourceControl.commit(target, root, hash);
    } catch (err) {
      return sendError(reply, err);
    }
  });
}
