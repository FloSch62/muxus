import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SR_LANGUAGE_WS_PATH, type SrLanguageClientMessage, type SrLanguageServerMessage } from '@muxus/shared';
import type { AppContext } from '../app.js';

const language = z.enum(['sros', 'srlinux']);
const doc = z.string().min(1).max(4096);
/** A running config of a large router is a few megabytes; the socket takes 16 MiB frames. */
const text = z.string().max(15 * 1024 * 1024);
const position = z.object({
  line: z.number().int().min(0).max(10_000_000),
  character: z.number().int().min(0).max(1_000_000),
});

const callSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('completion'), doc, position }),
  z.object({ method: z.literal('hover'), doc, position }),
  z.object({ method: z.literal('symbols'), doc }),
  z.object({ method: z.literal('folding'), doc }),
  z.object({
    method: z.literal('format'),
    doc,
    tabSize: z.number().int().min(1).max(16),
    insertSpaces: z.boolean(),
  }),
  z.object({ method: z.literal('semanticTokens'), doc }),
  z.object({ method: z.literal('convert'), doc, cursorLine: z.number().int().min(-1).max(10_000_000) }),
  z.object({ method: z.literal('setVersion'), doc, version: z.string().min(1).max(64) }),
  z.object({ method: z.literal('setPlatform'), doc, platform: z.string().min(1).max(128) }),
  z.object({ method: z.literal('gotoPath'), doc, path: z.string().min(1).max(4096) }),
  z.object({ method: z.literal('documentPaths'), doc }),
  z.object({ method: z.literal('inventory'), doc }),
  z.object({ method: z.literal('platforms'), language }),
  z.object({ method: z.literal('versions'), language }),
]);

const messageSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('open'), doc, language, text }),
  z.object({ op: z.literal('change'), doc, text }),
  z.object({ op: z.literal('close'), doc }),
  z.object({ op: z.literal('call'), id: z.number().int().min(0), call: callSchema }),
  z.object({ op: z.literal('setup'), language, version: z.string().min(1).max(64).optional() }),
  z.object({ op: z.literal('restart'), language }),
]);

/**
 * Nokia SR config files: one socket per window carries its open files to
 * the srpls language servers and their answers back.
 */
export function registerSrLanguageSocket(app: FastifyInstance, ctx: Pick<AppContext, 'srLanguage'>): void {
  app.get(SR_LANGUAGE_WS_PATH, { websocket: true }, (socket) => {
    const session = ctx.srLanguage.openSession((message: SrLanguageServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    });
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }
      const message = messageSchema.safeParse(parsed);
      if (message.success) session.handle(message.data as SrLanguageClientMessage);
    });
    socket.once('close', () => session.close());
    socket.once('error', () => session.close());
  });
}
