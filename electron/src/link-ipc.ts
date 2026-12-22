import path from 'node:path';
import { app, ipcMain, type WebContents, shell } from 'electron';
import type {
  LinkHandlerRegistration,
  LinkHandlerState,
  WebPageBrowserResult,
  WebPageBrowsers,
} from '@muxus/shared';
import { launchEnvironment } from './local-open.js';
import { LinuxLinkHandlers, SystemLinkHandlers, withoutAppImagePaths } from './link-handlers.js';
import { mainLog } from './main-log.js';
import { forwardOfRequest, handleWebCertificateError, isPageKey, isPageProxy, isWebUrl, registerWebPages } from './web-pages.js';
import { knownBrowserNamed, PageBrowsers } from './web-browser.js';
import { isManagedWindowSender } from './managed-windows.js';

const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';

let linkHandlers: LinuxLinkHandlers | SystemLinkHandlers | null | undefined;

function systemLinkHandlers(): LinuxLinkHandlers | SystemLinkHandlers | null {
  if (linkHandlers !== undefined) return linkHandlers;
  const development = !app.isPackaged
    ? { executable: process.execPath, appPath: app.getAppPath() }
    : undefined;
  if (isLinux) {
    // An AppImage runs from a temporary mount; the file itself is what to start.
    const appImage = process.env.APPIMAGE;
    linkHandlers = new LinuxLinkHandlers({
      env: withoutAppImagePaths(launchEnvironment(process.env)),
      home: app.getPath('home'),
      command: appImage
        ? [appImage]
        : development
          ? [
              development.executable,
              development.appPath,
              ...(app.commandLine.hasSwitch('no-sandbox') ? ['--no-sandbox'] : []),
            ]
          : [process.execPath],
      installed: app.isPackaged && !appImage,
      aliasDirectory: app.getPath('userData'),
    });
  } else if (isMac || process.platform === 'win32') {
    linkHandlers = new SystemLinkHandlers({
      platform: isMac ? 'darwin' : 'win32',
      api: app,
      windowsStore: process.windowsStore === true,
      development,
      executable: process.execPath,
      openDefaultAppsSettings: () => shell.openExternal('ms-settings:defaultapps'),
    });
  } else {
    linkHandlers = null;
  }
  return linkHandlers;
}

/**
 * Kubus, the Kubernetes desktop app, takes `kubus://<route>` links. Only an
 * in-app route travels: a path that cannot reach another origin.
 */
const KUBUS_ROUTE = /^\/(?!\/)[A-Za-z0-9/._~%|=&?:@+-]*$/;

/**
 * `environmentReady` settles once the login shell's PATH is known. A window is
 * there before that, and what these handlers look for or start may be on it.
 */
export function registerLinkHandlers(
  isAppWindow: (contents: WebContents) => boolean,
  stopPageForward: (id: string) => void,
  environmentReady: Promise<void>,
): void {
  // Saved web pages are shown in tabs of the app windows (see web-pages.ts).
  registerWebPages(
    isManagedWindowSender,
    isAppWindow,
    stopPageForward,
  );

  /** What the OS calls its default browser: an app name, or a desktop entry on Linux. */
  function defaultBrowserName(): string | undefined {
    try {
      return app.getApplicationNameForProtocol('https://') || undefined;
    } catch {
      return undefined;
    }
  }

  // A page can also be opened in a browser of this computer (see web-browser.ts).
  const pageBrowsers = new PageBrowsers({
    profileRoot: () => path.join(app.getPath('userData'), 'web-browsers'),
    stopForward: stopPageForward,
    defaultBrowserName,
    environment: () => withoutAppImagePaths(launchEnvironment(process.env)),
  });
  app.on('will-quit', () => pageBrowsers.closeAll());

  ipcMain.handle('muxus:web:browsers', async (event, key: unknown): Promise<WebPageBrowsers> => {
    if (!isManagedWindowSender(event)) return { running: false };
    await environmentReady;
    const defaultName = knownBrowserNamed(defaultBrowserName())?.name;
    const gatewayName = pageBrowsers.browser()?.name;
    return {
      ...(defaultName ? { defaultName } : {}),
      ...(gatewayName ? { gatewayName } : {}),
      running: typeof key === 'string' && pageBrowsers.isRunning(key),
    };
  });

  ipcMain.handle('muxus:web:open-browser', async (event, value: unknown): Promise<WebPageBrowserResult> => {
    const { key, url, proxy, reuse } = (value ?? {}) as Record<string, unknown>;
    const forward = forwardOfRequest(value);
    const refuse = (): WebPageBrowserResult => {
      // The forward was started for this request; nothing will use it now.
      if (forward) stopPageForward(forward);
      return { ok: false, reason: 'invalid', message: 'This page cannot be opened in a browser.' };
    };
    if (!isManagedWindowSender(event)) return refuse();
    if (!isPageKey(key)) return refuse();
    if (typeof url !== 'string' || url.length > 4096 || !isWebUrl(url)) return refuse();
    if (proxy !== undefined && !isPageProxy(proxy)) return refuse();
    await environmentReady;
    if (reuse === true) return pageBrowsers.reuse(key, url);
    if (typeof proxy === 'string') return pageBrowsers.open({ key, url, proxy, ...(forward ? { forwardId: forward } : {}) });
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: 'failed', message: err instanceof Error ? err.message : String(err) };
    }
  });

  app.on('certificate-error', (event, contents, url, error, certificate, callback) => {
    // Only web pages may accept a certificate; app windows keep the refusal.
    if (handleWebCertificateError(contents, url, error, certificate.fingerprint, callback)) {
      event.preventDefault();
    }
  });

  ipcMain.handle('muxus:kubus:available', async (event): Promise<boolean> => {
    if (!isManagedWindowSender(event)) return false;
    await environmentReady;
    return !!app.getApplicationNameForProtocol('kubus://');
  });

  ipcMain.handle('muxus:kubus:open', async (event, route: unknown): Promise<boolean> => {
    if (!isManagedWindowSender(event) || typeof route !== 'string' || route.length > 2048) return false;
    if (!KUBUS_ROUTE.test(route)) return false;
    await environmentReady;
    try {
      await shell.openExternal(`kubus://${route.slice(1)}`);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('muxus:link-handlers:get', async (event): Promise<LinkHandlerState | undefined> => {
    if (!isManagedWindowSender(event)) return undefined;
    await environmentReady;
    return systemLinkHandlers()?.state();
  });

  ipcMain.handle(
    'muxus:link-handlers:register',
    async (event, scheme: unknown): Promise<LinkHandlerRegistration | undefined> => {
      if (!isManagedWindowSender(event) || (scheme !== 'ssh' && scheme !== 'telnet')) return undefined;
      await environmentReady;
      const handlers = systemLinkHandlers();
      if (!handlers) return undefined;
      const result = await handlers.register(scheme);
      mainLog(
        result.error ? 'warn' : 'info',
        result.error ?? `registered as the ${scheme}:// handler${result.openedSystemSettings ? ' (system settings opened)' : ''}`,
      );
      return result;
    },
  );
}
