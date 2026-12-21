import os from 'node:os';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppInfo, EarlyAnswer, UpdateCheckResult, X11Status } from '@muxus/shared';
import type { AppContext } from '../app.js';
import { defaultShell } from '../local/pty-manager.js';
import { supportedAlgorithms } from '../ssh/algorithms.js';
import { checkUpdateManifest } from '../update-manifest.js';
import { HttpProblem, sendError } from '../util/errors.js';

const x11SettingsSchema = z.object({
  enabled: z.boolean().optional(),
  forwardByDefault: z.boolean().optional(),
  clipboard: z.boolean(),
});

let updateCheck: Promise<UpdateCheckResult> | undefined;

export function serverVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    // Bundled main process (Electron): package.json is not on disk next to us.
    return process.env.MUXUS_VERSION ?? '0.0.0';
  }
}

function appInfo(): AppInfo {
  return {
    name: 'Muxus',
    version: serverVersion(),
    platform: process.platform,
    homeDir: os.homedir(),
    defaultShell: defaultShell(),
    sshAlgorithms: supportedAlgorithms(),
  };
}

export function registerAppRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/api/app/info', async () => appInfo());
  // Live, so installing an X server or changing DISPLAY shows without a restart.
  app.get('/api/x11', (): X11Status => ctx.x11.status());
  // The settings live client-side and are sent on boot and on every change.
  app.put('/api/x11/settings', async (req, reply) => {
    const parsed = x11SettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(reply, new HttpProblem(400, parsed.error.issues[0]?.message ?? 'invalid X11 settings'));
    }
    ctx.x11.applySettings(parsed.data);
    return ctx.x11.status();
  });
  app.get<{ Querystring: { force?: string } }>('/api/app/update-check', async (req) => {
    if (req.query.force === 'true') updateCheck = checkUpdateManifest(serverVersion(), true);
    updateCheck ??= checkUpdateManifest(serverVersion());
    return updateCheck;
  });
  // What an upload was answered before its body had arrived, for a client
  // whose connection failed before it read that.
  app.get<{ Params: { id: string } }>('/api/early-answers/:id', async (req, reply): Promise<EarlyAnswer | void> => {
    const answer = ctx.earlyAnswers.take(req.params.id);
    if (!answer) return sendError(reply, new HttpProblem(404, 'no answer is kept for this request'));
    return answer;
  });
}
