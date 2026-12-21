import type { FastifyInstance } from 'fastify';

/**
 * What a window asks for before anything in it runs, answered from Muxus's own
 * data and the SSH config. Held back, it would show an empty host list, and
 * take the few connections a browser opens from the files of the page itself.
 */
const ANSWERED_AT_ONCE = new Set([
  'GET /api/app/info',
  'GET /api/folders/settings',
  'GET /api/forwards',
  'GET /api/password-vault',
  'GET /api/profiles',
  'GET /api/shared-sessions',
  'GET /api/ssh/config',
  'GET /api/terminal-snapshots/:tabId',
  'GET /api/workspaces',
  'GET /api/workspaces/:id',
  'GET /api/workspaces/latest',
  'GET /api/workspaces/startup',
  'POST /api/workspaces/:id/open',
  'PUT /api/logs/settings',
  'PUT /api/workspaces',
  'PUT /api/x11/settings',
]);

/**
 * Hold the rest of the API until `process.env` is final: the programs it
 * starts and the connections it opens find PATH and the SSH agent there. A new
 * route waits until it is known not to need them.
 */
export function holdForEnvironment(app: FastifyInstance, ready: Promise<void>): void {
  let state: 'waiting' | 'ready' | 'closing' = 'waiting';
  const closing = Promise.withResolvers<void>();
  void ready.then(() => {
    if (state === 'waiting') state = 'ready';
  });
  // A server that closes does not wait for the shell, nor for who waits for it.
  app.addHook('preClose', async () => {
    if (state !== 'waiting') return;
    state = 'closing';
    closing.resolve();
  });
  app.addHook('onRequest', async (req, reply) => {
    if (state === 'ready') return;
    const route = req.routeOptions.url;
    if (!route?.startsWith('/api/') && !route?.startsWith('/ws/')) return;
    if (ANSWERED_AT_ONCE.has(`${req.method} ${route}`)) return;
    await Promise.race([ready, closing.promise]);
    if (state === 'closing') await reply.code(503).send({ message: 'Muxus is closing' });
  });
}
