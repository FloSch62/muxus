import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MAX_COMMIT_MESSAGE_LENGTH } from '@muxus/shared';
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
  changesOnly: z.boolean().optional(),
});

const fileSchema = z.object({
  target: targetSchema,
  root: pathSchema,
  path: pathSchema.refine((value) => !value.startsWith('-')),
  version: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('rev'), rev: z.string().max(80) }),
    z.object({ kind: z.literal('worktree') }),
  ]),
  preview: z.boolean().optional(),
});

/** Paths as the status listed them, or every change. */
const pathsSchema = z.union([z.literal('all'), z.array(pathSchema).max(5000)]);
const operationSchema = z.enum(['merge', 'rebase', 'cherry-pick', 'revert', 'bisect']);
const stashSchema = z.object({ ref: z.string().max(32), hash: z.string().max(64) });

const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stage'), paths: pathsSchema }),
  z.object({ kind: z.literal('unstage'), paths: pathsSchema }),
  z.object({ kind: z.literal('discard'), tracked: pathsSchema, untracked: pathsSchema }),
  z.object({
    kind: z.literal('commit'),
    message: z
      .string()
      .max(MAX_COMMIT_MESSAGE_LENGTH)
      .refine((value) => !value.includes('\0')),
    all: z.boolean().optional(),
    amend: z.boolean().optional(),
    push: z.boolean().optional(),
    remote: z.string().max(200).optional(),
  }),
  z.object({ kind: z.literal('undo-commit') }),
  z.object({ kind: z.literal('fetch') }),
  z.object({ kind: z.literal('pull') }),
  z.object({ kind: z.literal('push'), remote: z.string().max(200).optional() }),
  z.object({ kind: z.literal('sync') }),
  z.object({
    kind: z.literal('stash'),
    untracked: z.boolean().optional(),
    message: z
      .string()
      .max(1000)
      .refine((value) => !/[\0\r\n]/.test(value))
      .optional(),
  }),
  z.object({ kind: z.literal('stash-apply'), stash: stashSchema }),
  z.object({ kind: z.literal('stash-pop'), stash: stashSchema }),
  z.object({ kind: z.literal('stash-drop'), stash: stashSchema }),
  z.object({ kind: z.literal('continue'), operation: operationSchema }),
  z.object({ kind: z.literal('abort'), operation: operationSchema }),
]);

const actionRequestSchema = z.object({
  target: targetSchema,
  root: pathSchema,
  action: actionSchema,
  folders: z.array(pathSchema).max(64),
});

const commitSchema = z.object({
  target: targetSchema,
  root: pathSchema,
  hash: z.string().regex(/^[0-9a-f]{7,64}$/),
});

/**
 * The source control view: the repositories of the folders open in a
 * window's sessions, a file in one of their versions, what a commit
 * changed, and the actions it takes: staging, discarding, committing,
 * pushing and pulling, stashing.
 */
export function registerSourceControlRoutes(
  app: FastifyInstance,
  ctx: Pick<AppContext, 'sourceControl'>,
): void {
  app.post('/api/source-control/status', async (req, reply) => {
    try {
      const parsed = statusSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid source control request');
      const { target, folders, changesOnly } = parsed.data;
      return await ctx.sourceControl.status(target, folders, changesOnly);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/source-control/file', async (req, reply) => {
    try {
      const parsed = fileSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid source control request');
      const { target, root, path, version, preview } = parsed.data;
      const file = await ctx.sourceControl.file(target, root, path, version, preview);
      return Buffer.isBuffer(file) ? reply.type('application/octet-stream').send(file) : file;
    } catch (err) {
      return sendError(reply, err);
    }
  });

  app.post('/api/source-control/action', async (req, reply) => {
    try {
      const parsed = actionRequestSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpProblem(400, 'invalid source control request');
      const { target, root, action, folders } = parsed.data;
      return await ctx.sourceControl.action(target, root, action, folders);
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
