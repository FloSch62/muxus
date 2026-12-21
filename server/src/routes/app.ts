import os from 'node:os';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isNewerVersion } from '@muxus/shared';
import type { AppInfo, EarlyAnswer, UpdateCheckResult, X11Status } from '@muxus/shared';
import type { AppContext } from '../app.js';
import { defaultShell } from '../local/pty-manager.js';
import { supportedAlgorithms } from '../ssh/algorithms.js';
import { HttpProblem, sendError } from '../util/errors.js';

const x11SettingsSchema = z.object({
  enabled: z.boolean().optional(),
  forwardByDefault: z.boolean().optional(),
  clipboard: z.boolean(),
});

const UPDATE_MANIFEST_URL = 'https://muxus.app/latest.json';
const UPDATE_CHECK_TIMEOUT_MS = 10_000;

interface UpdateManifest {
  version?: unknown;
  releaseName?: unknown;
  releaseUrl?: unknown;
  publishedAt?: unknown;
}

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

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '');
}

function releaseUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') return undefined;
    if (!url.pathname.startsWith('/FloSch62/muxus/releases/')) return undefined;
    return url.toString();
  } catch {
    return undefined;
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

async function checkForUpdate(force = false): Promise<UpdateCheckResult> {
  const currentVersion = serverVersion();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPDATE_CHECK_TIMEOUT_MS);
  try {
    const url = new URL(UPDATE_MANIFEST_URL);
    if (force) url.searchParams.set('t', String(Date.now()));
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': `Muxus/${currentVersion}`,
      },
      signal: controller.signal,
    });
    if (response.status === 404) return { available: false, currentVersion, reason: 'no-release' };
    if (!response.ok) return { available: false, currentVersion, reason: `manifest-${response.status}` };

    const manifest = (await response.json()) as UpdateManifest;
    const version = typeof manifest.version === 'string' ? manifest.version : undefined;
    if (!version) return { available: false, currentVersion, reason: 'missing-version' };

    const latestVersion = normalizeVersion(version);
    if (!isNewerVersion(latestVersion, currentVersion)) return { available: false, currentVersion, latestVersion };

    const downloadUrl = releaseUrl(manifest.releaseUrl);
    if (!downloadUrl) return { available: false, currentVersion, latestVersion, reason: 'missing-release-url' };

    return {
      available: true,
      currentVersion,
      latestVersion,
      releaseName: typeof manifest.releaseName === 'string' && manifest.releaseName ? manifest.releaseName : undefined,
      releaseUrl: downloadUrl,
      publishedAt: typeof manifest.publishedAt === 'string' ? manifest.publishedAt : undefined,
    };
  } catch (err) {
    return {
      available: false,
      currentVersion,
      reason: err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network',
    };
  } finally {
    clearTimeout(timeout);
  }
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
    if (req.query.force === 'true') updateCheck = checkForUpdate(true);
    updateCheck ??= checkForUpdate();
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
