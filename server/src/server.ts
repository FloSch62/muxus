import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { resolveConfig, type ServerConfig } from './config.js';
import { buildApp } from './app.js';
import { serverUrls } from './auth.js';

// The Electron shell logs its own milestones (boot, crashes) into the same
// in-process buffer the /api/logs viewer reads.
export { appendAppLog } from './logging/log-buffer.js';
export { checkUpdateManifest } from './update-manifest.js';
export { SystemVaultKeyStore } from './security/vault-key-store.js';

/** How long requests still running when the server closes get to finish. */
const CLOSE_GRACE_MS = 2_000;

export interface RunningServer {
  app: FastifyInstance;
  port: number;
  token: string;
  /** Public URL safe to show in logs. It never contains the bearer token. */
  url: string;
  /** Standalone-browser bootstrap URL. The fragment is never sent in an HTTP request. */
  browserUrl: string;
  close(): Promise<void>;
}

/** Start the server programmatically (used by the CLI entry and the Electron shell). */
export async function startServer(overrides: Partial<ServerConfig> = {}): Promise<RunningServer> {
  const config = resolveConfig(overrides);
  const { app, ctx } = await buildApp(config);
  await app.listen({ host: config.host, port: config.port });
  let closed = false;
  const autostart = () => {
    if (!closed) ctx.forwards.autostart(ctx.database.listTunnels());
  };
  // Tunnels may need the SSH agent the login shell names.
  if (config.environmentReady) {
    void config.environmentReady
      .then(autostart)
      .catch((err: unknown) => app.log.error({ err }, 'could not start the tunnels'));
  } else autostart();
  // config.port may be 0 (pick any free port); read the real one back.
  const port = (app.server.address() as AddressInfo).port;
  const urls = serverUrls(config.host, port, config.token);
  return {
    app,
    port,
    token: config.token,
    url: urls.publicUrl,
    browserUrl: urls.browserUrl,
    close: async () => {
      closed = true;
      // Fastify waits for every open request to end; an upload whose body is
      // no longer read can hold its connection for good, and Muxus with it.
      const force = setTimeout(() => app.server.closeAllConnections(), CLOSE_GRACE_MS);
      try {
        await app.close();
      } finally {
        clearTimeout(force);
      }
    },
  };
}
