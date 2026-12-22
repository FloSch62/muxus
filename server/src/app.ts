import { timingSafeEqual } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import pino from 'pino';
import fastifyWebsocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { REQUEST_ID_HEADER } from '@muxus/shared';
import { DESKTOP_RDP_WS_PATH, TERMINAL_WS_PROTOCOL } from '@muxus/shared/ws-protocol';
import type { ServerConfig } from './config.js';
import { SshConnectionManager } from './ssh/connection-manager.js';
import { SystemOpenSshSessions } from './ssh/system-openssh.js';
import { ptyEndings } from './local/pty-endings.js';
import { WslDistributions } from './local/wsl.js';
import { LocalX11 } from './x11/local-x11.js';
import {
  folderAuthResolver,
  savedProfileFolderAuthResolver,
} from './ssh/folder-auth.js';
import { ForwardManager } from './forwards/forward-manager.js';
import { registerAppRoutes, serverVersion } from './routes/app.js';
import { RexHosts } from './rex/hosts.js';
import { TmuxHosts } from './tmux/hosts.js';
import { registerSshRoutes } from './routes/ssh.js';
import { registerSftpRoutes } from './routes/sftp.js';
import { registerForwardRoutes } from './routes/forwards.js';
import { registerTunnelRoutes } from './routes/tunnels.js';
import { registerTerminalSocket } from './ws/terminal-socket.js';
import { TerminalInputs } from './ws/terminal-inputs.js';
import { registerSftpLeaseSocket } from './ws/sftp-lease-socket.js';
import { registerHostMonitorSocket } from './ws/host-monitor-socket.js';
import { hostStatsReaderFor, type HostStatsReader } from './stats/host-stats-reader.js';
import { sourceControlFor, type SourceControl } from './source-control/source-control.js';
import { registerSourceControlRoutes } from './routes/source-control.js';
import { registerDesktopSockets } from './remote-desktop/desktop-socket.js';
import { registerManagementSocket } from './management/management-socket.js';
import { registerManagementRequestRoutes } from './routes/management-requests.js';
import { websocketHeaderHasToken } from './auth.js';
import { MuxusDatabase } from './persistence/database.js';
import { registerWorkspaceRoutes } from './routes/workspaces.js';
import { registerTerminalSnapshotRoutes } from './routes/terminal-snapshots.js';
import { registerSerialRoutes } from './routes/serial.js';
import { registerProfileRoutes } from './routes/profiles.js';
import { registerScriptRoutes } from './routes/scripts.js';
import { ScriptRuns } from './scripts/script-runs.js';
import { registerHostOrderRoutes } from './routes/host-order.js';
import { registerSessionHistoryRoutes } from './routes/session-history.js';
import { registerPasswordManagerRoutes } from './routes/password-managers.js';
import { registerPasswordVaultRoutes } from './routes/password-vault.js';
import { registerFolderRoutes } from './routes/folders.js';
import { registerLogRoutes } from './routes/logs.js';
import { registerLocalFileRoutes } from './routes/local-files.js';
import { registerLocalShellRoutes } from './routes/local-shells.js';
import { registerHostStatsRoutes } from './routes/host-stats.js';
import { registerEnvironmentRoutes } from './routes/environments.js';
import { registerDiagnosticsRoutes } from './routes/diagnostics.js';
import { registerSharedSessionRoutes } from './routes/shared-sessions.js';
import { registerSrLanguageRoutes } from './routes/sr-language.js';
import { registerSrLanguageSocket } from './ws/sr-language-socket.js';
import { SrLanguageService } from './sr-language/service.js';
import { appLogPinoSink } from './logging/log-buffer.js';
import { RequestLog } from './logging/request-log.js';
import {
  defaultHistoryRoot,
  SessionHistoryStore,
} from './session-logging/history-store.js';
import { PasswordManagers } from './password-managers/password-managers.js';
import { PasswordVault } from './security/password-vault.js';
import { EarlyAnswers } from './util/early-answers.js';
import { holdForEnvironment } from './environment-gate.js';

export interface AppContext {
  config: ServerConfig;
  connections: SshConnectionManager;
  systemOpenSsh: SystemOpenSshSessions;
  /** Host statistics for the status bar and the monitor, read once for both. */
  hostStats: HostStatsReader;
  /** Git status of the folders open in sessions, read where they are. */
  sourceControl: SourceControl;
  forwards: ForwardManager;
  /** Scripts running on live SSH connections. */
  scriptRuns: ScriptRuns;
  database: MuxusDatabase;
  history: SessionHistoryStore;
  vault: PasswordVault;
  /** Connected external password managers (KeePass, 1Password, Bitwarden, …). */
  passwordManagers: PasswordManagers;
  x11: LocalX11;
  /** The WSL distributions of a Windows computer. */
  wsl: WslDistributions;
  /** Live terminal sessions the backend can type into (vault secrets). */
  terminalInputs: TerminalInputs;
  /** The Rex servers of connected hosts: their sessions, and streams to them. */
  rex: RexHosts;
  /** The tmux of connected hosts: its sessions, and the clients tabs are attached through. */
  tmux: TmuxHosts;
  /** The srpls language servers for Nokia SR OS and SR Linux config files. */
  srLanguage: SrLanguageService;
  /** Answers to uploads that were refused before their body had arrived. */
  earlyAnswers: EarlyAnswers;
}

// Not named __dirname: the Electron esbuild bundle defines that identifier
// in its banner for CJS interop, and banner names can't be renamed around.
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  // Files the file browser shows as themselves: sound and video are played,
  // and a PDF is read, from bytes the page fetched itself.
  "media-src 'self' blob:",
  "frame-src 'self' blob:",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Where the containerlab topology viewer is served (client/clab-viewer-plugin.ts). */
const CLAB_VIEWER_PATH = '/vendor/clab-viewer/';

/** The same policy, except that Muxus itself may frame the viewer. */
const CLAB_VIEWER_CONTENT_SECURITY_POLICY = CONTENT_SECURITY_POLICY.replace(
  "frame-ancestors 'none'",
  "frame-ancestors 'self'",
);

/** The level the server returns to when debug logging is switched off. */
export function baseLogLevel(): string {
  return process.env.LOG_LEVEL ?? 'info';
}

/**
 * All records go both to the console and to the in-memory buffer behind
 * /api/logs; the logger's own level is the only gate. Debug mode (settings)
 * raises that level at runtime.
 */
function buildLogger(config: ServerConfig): FastifyBaseLogger {
  const console = config.prettyLogs
    ? pino.transport({ target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } }) as pino.DestinationStream
    : process.stdout;
  return pino(
    { level: baseLogLevel() },
    pino.multistream([
      { level: 'trace', stream: console },
      { level: 'trace', stream: appLogPinoSink() },
    ]),
  ) as FastifyBaseLogger;
}

export async function buildApp(config: ServerConfig): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const app = Fastify({
    loggerInstance: buildLogger(config),
    logController: new RequestLog(config.logRequests),
  });

  const database = new MuxusDatabase(config.databasePath);
  const vault = new PasswordVault(database);
  await vault.initialize();
  const passwordManagers = new PasswordManagers(database);
  const x11 = new LocalX11({
    log: app.log,
    bundledServerDirectory: config.x11ServerDirectory,
    bundledServerRunDirectory: config.x11ServerRunDirectory,
  });
  const connections = new SshConnectionManager(app.log, {
    vault,
    passwordManagers,
    passwordRefs: {
      forHost: (alias) => database.passwordRefForAlias(alias),
      forProfile: (id) => database.passwordRefForSavedHost(id),
    },
    x11,
    savedSshProfile: (id) => {
      const profile = database.savedHostProfile(id)?.profile;
      return profile?.kind === 'ssh' ? profile : undefined;
    },
    savedHostName: (id) => database.savedHostName(id),
    openSshHostName: (alias) => database.openSshHostName(alias),
    sharedSourceForProfile: (id) => database.sharedSourceForSavedHost(id),
    folderAuth: folderAuthResolver(database),
    profileFolderAuth: savedProfileFolderAuthResolver(database),
    disableSftpForHost: (alias) => database.sftpDisabledForAlias(alias),
    consoleCompatibilityForHost: (alias) => database.consoleCompatibilityForAlias(alias),
    jumpFallbacksForHost: (alias) => database.jumpFallbacksForAlias(alias),
    disableSftpForProfile: (id) => database.sftpDisabledForSavedHost(id),
    consoleCompatibilityForProfile: (id) =>
      database.consoleCompatibilityForSavedHost(id),
    systemOpenSshForHost: (alias) => database.systemOpenSshForAlias(alias),
    systemOpenSshForProfile: (id) => database.systemOpenSshForSavedHost(id),
  });
  const systemOpenSsh = new SystemOpenSshSessions();
  const wsl = new WslDistributions();
  const forwards = new ForwardManager(connections, app.log, {
    tunnel: (id) => database.tunnel(id),
  });
  const historySettings = database.sessionHistorySettings();
  const configuredHistoryRoot =
    config.historyPath ??
    historySettings.storageLocation ??
    defaultHistoryRoot(config.databasePath);
  const hadLegacyHistory = database.hasLegacySessionHistory();
  const history = await SessionHistoryStore.open({
    root: configuredHistoryRoot
      ? path.resolve(configuredHistoryRoot)
      : undefined,
    settings: historySettings,
    legacyDatabasePath: hadLegacyHistory ? config.databasePath : undefined,
  });
  database.finalizeSessionHistorySeparation(hadLegacyHistory);
  const ctx: AppContext = {
    config,
    connections,
    systemOpenSsh,
    hostStats: hostStatsReaderFor({ connections, systemOpenSsh }),
    sourceControl: sourceControlFor({ connections, systemOpenSsh, wsl }),
    forwards,
    scriptRuns: new ScriptRuns({ acquire: (connId) => connections.acquire(connId, 'script') }),
    database,
    history,
    vault,
    passwordManagers,
    x11,
    wsl,
    terminalInputs: new TerminalInputs(),
    rex: new RexHosts({ name: 'Muxus', version: serverVersion() }),
    tmux: new TmuxHosts(),
    srLanguage: new SrLanguageService({
      // srpls and the list of Nokia's releases sit beside the database.
      dataDirectory:
        config.databasePath === ':memory:'
          ? path.join(os.tmpdir(), 'muxus-srpls')
          : path.join(path.dirname(config.databasePath), 'srpls'),
      log: app.log,
    }),
    earlyAnswers: new EarlyAnswers(),
  };
  database.pruneTerminalSnapshots();

  // SFTP uploads stream through as-is — no buffering, no size limit.
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => done(null, payload));

  // A browser reads no answer before it has sent the whole body. An upload
  // that fails before its body has arrived closes the connection, or its error
  // would only show when the keep-alive timeout closes it 72 s later.
  // `complete` alone is false for a body-less request answered while it is
  // parsed, and undefined under inject().
  app.addHook('onSend', async (req, reply, payload) => {
    const hasBody = Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'] !== undefined;
    if (hasBody && req.raw.complete === false) {
      void reply.header('connection', 'close');
      // On Windows the browser loses the answer with the connection, and asks for it.
      ctx.earlyAnswers.keep(req.headers[REQUEST_ID_HEADER], reply.statusCode, payload);
    }
  });

  await app.register(fastifyWebsocket, {
    options: {
      maxPayload: 16 * 1024 * 1024,
      handleProtocols: (protocols: Set<string>) => (protocols.has(TERMINAL_WS_PROTOCOL) ? TERMINAL_WS_PROTOCOL : false),
      verifyClient: (info: { origin?: string; req: { url?: string; headers: Record<string, unknown> } }) => {
        // Origin check: only same-host browser pages (or non-browser clients
        // without an Origin header) may open sockets — DNS-rebinding defense.
        const origin = info.origin;
        if (origin) {
          try {
            const u = new URL(origin);
            if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false;
          } catch {
            return false;
          }
        }
        // IronRDP opens this socket itself and cannot offer the token
        // subprotocol; its first PDU carries a single-use ticket instead.
        if (new URL(info.req.url ?? '/', 'http://localhost').pathname === DESKTOP_RDP_WS_PATH) return true;
        return websocketHeaderHasToken(info.req.headers['sec-websocket-protocol'], config.token);
      },
    },
  });

  app.addHook('onSend', async (req, reply) => {
    // The containerlab topology viewer is the one page Muxus frames itself.
    const framable = req.url.startsWith(CLAB_VIEWER_PATH);
    void reply
      .header(
        'content-security-policy',
        framable ? CLAB_VIEWER_CONTENT_SECURITY_POLICY : CONTENT_SECURITY_POLICY,
      )
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('x-frame-options', framable ? 'SAMEORIGIN' : 'DENY')
      .header(
        'permissions-policy',
        'camera=(), geolocation=(), microphone=(), clipboard-read=(self), clipboard-write=(self)',
      );
  });

  // Bearer-token auth for all /api routes.
  const expectedAuthorization = Buffer.from(`Bearer ${config.token}`);
  app.addHook('onRequest', async (req, reply) => {
    // A page on another name that resolves to 127.0.0.1 is DNS rebinding.
    if (req.hostname !== '127.0.0.1' && req.hostname !== 'localhost') {
      await reply.code(421).send({ message: 'misdirected request' });
      return;
    }
    // The route the router matched, not req.url: the router percent-decodes
    // paths, so /%61pi/... reaches the /api handlers too.
    const route = req.routeOptions.url;
    if (!route?.startsWith('/api/')) return;
    // Native HTML file drags cannot attach an Authorization header. This
    // one endpoint uses a short-lived, path-bound ticket issued only in an
    // authenticated SFTP listing response.
    if (req.method === 'GET' && route === '/api/sftp/:connId/drag-download') return;
    const header = Buffer.from(req.headers.authorization ?? '');
    const ok = header.length === expectedAuthorization.length && timingSafeEqual(header, expectedAuthorization);
    if (!ok) {
      await reply.code(401).send({ message: 'unauthorized' });
    }
  });

  if (config.environmentReady) holdForEnvironment(app, config.environmentReady);

  registerAppRoutes(app, ctx);
  registerSshRoutes(app, ctx);
  registerSftpRoutes(app, ctx);
  registerForwardRoutes(app, ctx);
  registerTunnelRoutes(app, ctx);
  registerWorkspaceRoutes(app, ctx);
  registerTerminalSnapshotRoutes(app, ctx);
  registerSerialRoutes(app);
  registerProfileRoutes(app, ctx);
  registerScriptRoutes(app, ctx);
  registerHostOrderRoutes(app, ctx);
  registerSessionHistoryRoutes(app, ctx);
  registerPasswordVaultRoutes(app, ctx);
  registerPasswordManagerRoutes(app, ctx);
  registerFolderRoutes(app, ctx);
  registerLogRoutes(app);
  registerLocalFileRoutes(app);
  registerLocalShellRoutes(app, ctx);
  registerHostStatsRoutes(app, ctx);
  registerSourceControlRoutes(app, ctx);
  registerEnvironmentRoutes(app, ctx);
  registerDiagnosticsRoutes(app, ctx);
  registerSharedSessionRoutes(app, ctx);
  registerSrLanguageRoutes(app, ctx);
  registerSrLanguageSocket(app, ctx);
  registerTerminalSocket(app, ctx);
  registerSftpLeaseSocket(app, ctx);
  registerHostMonitorSocket(app, ctx);
  registerDesktopSockets(app, ctx);
  registerManagementSocket(app, ctx);
  registerManagementRequestRoutes(app, ctx);

  // Serve the built client in production (same-origin, no CORS needed).
  const clientDist = config.staticRoot ?? path.resolve(moduleDir, '../../client/dist');
  if (existsSync(clientDist)) {
    await app.register(fastifyStatic, { root: clientDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws/')) {
        void reply.code(404).send({ message: 'not found' });
      } else {
        void reply.sendFile('index.html');
      }
    });
  }

  app.addHook('onClose', async () => {
    ctx.scriptRuns.stopAll();
    ctx.rex.close();
    ctx.tmux.close();
    await ctx.srLanguage.close();
    forwards.stopAll();
    connections.closeAll();
    systemOpenSsh.closeAll();
    // On Windows the terminals end one after the other, and all of them before the process does.
    await ptyEndings.endAll();
    wsl.close();
    x11.close();
    vault.dispose();
    passwordManagers.dispose();
    await history.close();
    database.close();
  });

  return { app, ctx };
}
