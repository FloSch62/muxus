import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  session,
  type Event,
  type Input,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron';
import { eventSignature, type WebPageKey, type WebPageRoute, type WebPageSession } from '@muxus/shared';
import { forwardWindowChord } from './window-keys.js';
import { isWebUrl } from './web-url.js';

export { isWebUrl };

/**
 * Saved web pages shown inside Muxus tabs. A page is an embedded view
 * (`<webview>`) in an app window, kept apart from Muxus itself: it has no
 * preload, no Node, its own renderer sandbox and its own cookie jar.
 *
 * Every saved page has one session: a persistent partition named after the
 * host, so logins survive and are never shared with another page or with
 * Muxus. The session also holds the page's route. With a gateway, every
 * request, DNS lookups included, goes through a SOCKS5 forward on that SSH
 * host; names only the gateway knows resolve there.
 */

const KEY = /^[A-Za-z0-9_-]{1,200}$/;
const PROXY = /^socks5:\/\/127\.0\.0\.1:\d{1,5}$/;
const FORWARD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PARTITION_PREFIX = 'persist:muxus-web-';
/** A route waits this long for its first view before it is given up. */
const FIRST_VIEW_GRACE_MS = 30_000;
/**
 * A session outlives its last view by this much, so a tab that moves to
 * another window, or an app window that reloads, keeps its route.
 */
const LAST_VIEW_GRACE_MS = 5_000;
const MAX_SHORTCUTS = 2_000;

interface PageSession extends WebPageSession {
  key: string;
  session: Session;
  /** The embedded views showing the page. */
  views: Set<WebContents>;
  /** Windows the page opened (`window.open`), closed with the session. */
  popups: Set<BrowserWindow>;
  /** Certificates the person accepted, as `host fingerprint`. */
  acceptedCertificates: Set<string>;
  pendingCertificates: Map<string, Promise<boolean>>;
  release?: ReturnType<typeof setTimeout>;
}

const sessions = new Map<string, PageSession>();
/** Chords of the app's own commands, per app window, that a page must not swallow. */
const reservedChords = new Map<number, Set<string>>();
/** Stops a page's proxy forward; set by {@link registerWebPages}. */
let stopForward: (id: string) => void = () => {};

export function webPagePartition(key: string): string {
  return `${PARTITION_PREFIX}${key}`;
}

export function isPageKey(value: unknown): value is string {
  return typeof value === 'string' && KEY.test(value);
}

export function isPageProxy(value: unknown): value is string {
  return typeof value === 'string' && PROXY.test(value);
}

export function parseWebPageRoute(value: unknown): WebPageRoute | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { key, proxy, forwardId, gateway } = value as Record<string, unknown>;
  if (!isPageKey(key)) return undefined;
  if (proxy !== undefined && !isPageProxy(proxy)) return undefined;
  if (forwardId !== undefined && (typeof forwardId !== 'string' || !FORWARD_ID.test(forwardId))) return undefined;
  if (gateway !== undefined && (typeof gateway !== 'string' || gateway.length === 0 || gateway.length > 500)) {
    return undefined;
  }
  // A forward or a gateway without the proxy they belong to means nothing.
  if (!proxy && (forwardId || gateway)) return undefined;
  return {
    key,
    ...(proxy ? { proxy } : {}),
    ...(forwardId ? { forwardId } : {}),
    ...(gateway ? { gateway } : {}),
  };
}

/** The forward a rejected request names, so it can be stopped instead of leaking. */
export function forwardOfRequest(value: unknown): string | undefined {
  const forwardId = (value as { forwardId?: unknown } | null)?.forwardId;
  return typeof forwardId === 'string' && FORWARD_ID.test(forwardId) ? forwardId : undefined;
}

/**
 * The embedded views an app window may attach: a page whose session a tab has
 * set up, at an http(s) address, with every preference that could reach
 * beyond the page fixed. Anything else is refused.
 */
export function admitWebview(
  webPreferences: WebPreferences,
  params: Record<string, string>,
  knownKeys: ReadonlySet<string> | ReadonlyMap<string, unknown> = sessions,
): boolean {
  const partition = params.partition ?? '';
  if (!partition.startsWith(PARTITION_PREFIX)) return false;
  const key = partition.slice(PARTITION_PREFIX.length);
  if (!KEY.test(key) || !knownKeys.has(key)) return false;
  if (!isWebUrl(params.src ?? '')) return false;
  const preferences = webPreferences as WebPreferences & { preloadURL?: string; disablePopups?: boolean };
  delete preferences.preload;
  delete preferences.preloadURL;
  // A page may ask for a window; `confine` decides which ones it gets.
  preferences.disablePopups = false;
  preferences.partition = partition;
  preferences.nodeIntegration = false;
  preferences.nodeIntegrationInSubFrames = false;
  preferences.nodeIntegrationInWorker = false;
  preferences.contextIsolation = true;
  preferences.sandbox = true;
  preferences.webSecurity = true;
  preferences.allowRunningInsecureContent = false;
  preferences.webviewTag = false;
  preferences.plugins = false;
  return true;
}

/**
 * Set the route of a page's session, for the first view or when a lost route
 * was found again. Views already showing the page go on through the new one;
 * the forward of the route it replaces is stopped.
 */
export async function setWebPageRoute(route: WebPageRoute): Promise<WebPageSession> {
  const partition = webPagePartition(route.key);
  const webSession = session.fromPartition(partition);
  await webSession.setProxy(
    route.proxy
      ? // `<-loopback>` sends localhost through the gateway too, so a page
        // served on the gateway's own loopback interface opens.
        { proxyRules: route.proxy, proxyBypassRules: '<-loopback>' }
      : { mode: 'direct' },
  );
  // Connections kept alive on the route before would go on using it.
  await webSession.closeAllConnections();
  // Pages never get the camera, microphone, location or notifications.
  webSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  let entry = sessions.get(route.key);
  if (!entry) {
    entry = {
      key: route.key,
      partition,
      session: webSession,
      views: new Set(),
      popups: new Set(),
      acceptedCertificates: new Set(),
      pendingCertificates: new Map(),
    };
    sessions.set(route.key, entry);
  }
  const replaced = entry.forwardId;
  entry.proxy = route.proxy;
  entry.forwardId = route.forwardId;
  entry.gateway = route.gateway;
  if (replaced && replaced !== route.forwardId) stopForward(replaced);
  if (entry.views.size === 0) releaseLater(entry, FIRST_VIEW_GRACE_MS);
  return describe(entry);
}

/**
 * The session of a page some view is showing, for a tab that joins it. A
 * session between views (its tab is moving to another window) waits for the
 * one that asked.
 */
export function webPageSession(key: string): WebPageSession | undefined {
  const entry = sessions.get(key);
  if (!entry) return undefined;
  if (entry.views.size === 0) releaseLater(entry, FIRST_VIEW_GRACE_MS);
  return describe(entry);
}

function describe(entry: PageSession): WebPageSession {
  return {
    partition: entry.partition,
    ...(entry.proxy ? { proxy: entry.proxy } : {}),
    ...(entry.forwardId ? { forwardId: entry.forwardId } : {}),
    ...(entry.gateway ? { gateway: entry.gateway } : {}),
  };
}

function releaseLater(entry: PageSession, delayMs: number): void {
  clearTimeout(entry.release);
  entry.release = setTimeout(() => release(entry), delayMs);
}

/** The page has no view left: its popups close and its route stops. */
function release(entry: PageSession): void {
  clearTimeout(entry.release);
  if (sessions.get(entry.key) === entry) sessions.delete(entry.key);
  for (const popup of entry.popups) if (!popup.isDestroyed()) popup.close();
  entry.popups.clear();
  if (entry.forwardId) stopForward(entry.forwardId);
  entry.forwardId = undefined;
}

/** Stop every page's route and close what the pages opened, as the app's last window closes. */
export function closeAllWebPages(): void {
  for (const entry of sessions.values()) release(entry);
}

function sessionOf(contents: WebContents): PageSession | undefined {
  for (const entry of sessions.values()) if (entry.session === contents.session) return entry;
  return undefined;
}

/** A view an app window attached: it holds its page's session until it is gone. */
function adoptView(host: WebContents, view: WebContents): void {
  const entry = sessionOf(view);
  if (!entry) {
    // No tab set this session up; `admitWebview` should have refused it.
    view.close();
    return;
  }
  clearTimeout(entry.release);
  entry.release = undefined;
  entry.views.add(view);
  view.once('destroyed', () => {
    entry.views.delete(view);
    if (entry.views.size === 0 && sessions.get(entry.key) === entry) releaseLater(entry, LAST_VIEW_GRACE_MS);
  });
  confine(entry, view);
  view.on('before-input-event', (event, input) => {
    if (!host.isDestroyed() && forwardWindowChord(host, event, input)) return;
    if (!host.isDestroyed() && forwardReservedChord(host, view, event, input)) return;
    if (!host.isDestroyed() && closesTab(input)) {
      event.preventDefault();
      host.send('muxus:close-tab');
      return;
    }
    browserKey(view, event, input);
  });
  // A press inside a page never reaches the pane around it, and a click from
  // one page into another moves no focus in the window: say which view it was.
  view.on('before-mouse-event', (_event, mouse) => {
    if (mouse.type === 'mouseDown' && !host.isDestroyed()) host.send('muxus:web:press', view.id);
  });
  view.on('context-menu', (_event, params) => {
    const window = BrowserWindow.fromWebContents(host);
    Menu.buildFromTemplate(pageMenu(view, params)).popup(window ? { window } : undefined);
  });
}

/**
 * A page, or a window it opened, stays on http(s) and in its session and
 * route; windows it opens get the same rules and close with the session.
 */
function confine(entry: PageSession, contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) =>
    isWebUrl(url)
      ? {
          action: 'allow',
          overrideBrowserWindowOptions: {
            autoHideMenuBar: true,
            webPreferences: {
              partition: entry.partition,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              webviewTag: false,
            },
          },
        }
      : { action: 'deny' },
  );
  contents.on('did-create-window', (child) => {
    entry.popups.add(child);
    child.on('closed', () => entry.popups.delete(child));
    confine(entry, child.webContents);
    child.webContents.on('before-input-event', (event, input) => browserKey(child.webContents, event, input));
    child.webContents.on('context-menu', (_event, params) => {
      Menu.buildFromTemplate(pageMenu(child.webContents, params)).popup({ window: child });
    });
  });
  contents.on('will-navigate', (event, url) => {
    if (!isWebUrl(url)) event.preventDefault();
  });
}

function pageMenu(
  contents: WebContents,
  params: { linkURL: string; editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean } },
): MenuItemConstructorOptions[] {
  const history = contents.navigationHistory;
  const link = isWebUrl(params.linkURL) ? params.linkURL : undefined;
  return [
    { label: 'Back', enabled: history.canGoBack(), click: () => history.goBack() },
    { label: 'Forward', enabled: history.canGoForward(), click: () => history.goForward() },
    { label: 'Reload', click: () => contents.reload() },
    { type: 'separator' },
    ...(link
      ? ([
          { label: 'Copy link address', click: () => clipboard.writeText(link) },
          { type: 'separator' },
        ] satisfies MenuItemConstructorOptions[])
      : []),
    { label: 'Cut', role: 'cut', enabled: params.editFlags.canCut },
    { label: 'Copy', role: 'copy', enabled: params.editFlags.canCopy },
    { label: 'Paste', role: 'paste', enabled: params.editFlags.canPaste },
  ];
}

/**
 * Ctrl+W in a page closes its tab, as it does in a browser. Left to the
 * window it would be the menu's Close, which takes every tab with it. On
 * macOS Command+W already goes to the tab (see `forwardWindowChord`).
 */
function closesTab(input: Input): boolean {
  return (
    process.platform !== 'darwin' &&
    input.type === 'keyDown' &&
    input.control &&
    !input.alt &&
    !input.shift &&
    !input.meta &&
    input.key.toLowerCase() === 'w'
  );
}

/** Back, forward and reload on the keys a browser gives them. */
function browserKey(contents: WebContents, event: Event, input: Input): void {
  if (input.type !== 'keyDown') return;
  const mac = process.platform === 'darwin';
  const mod = mac ? input.meta : input.control;
  // Option+arrow moves by word in a text field on macOS, so it is no history key there.
  const arrows = !mac && input.alt && !input.shift;
  const history = contents.navigationHistory;
  if ((arrows && input.key === 'ArrowLeft') || (mod && input.key === '[')) {
    if (history.canGoBack()) history.goBack();
    event.preventDefault();
  } else if ((arrows && input.key === 'ArrowRight') || (mod && input.key === ']')) {
    if (history.canGoForward()) history.goForward();
    event.preventDefault();
  } else if (input.key === 'F5' || (mod && input.key.toLowerCase() === 'r')) {
    // With Shift the page is fetched again in full, as a browser's hard reload.
    if (input.shift) contents.reloadIgnoringCache();
    else contents.reload();
    event.preventDefault();
  }
}

/**
 * A chord of one of the app's own commands, pressed while a page has the
 * keyboard: the app window runs the command, as it would from a terminal,
 * and the page never sees the key. The window answers a key it has no use
 * for (no pane on that side) with the page's own meaning of it.
 */
function forwardReservedChord(host: WebContents, view: WebContents, event: Event, input: Input): boolean {
  if (input.type !== 'keyDown') return false;
  const chord = {
    key: input.key,
    code: input.code,
    ctrlKey: input.control,
    altKey: input.alt,
    shiftKey: input.shift,
    metaKey: input.meta,
  };
  if (!reservedChords.get(host.id)?.has(eventSignature(chord))) return false;
  event.preventDefault();
  host.send('muxus:web:key', { viewId: view.id, ...chord, repeat: input.isAutoRepeat } satisfies WebPageKey);
  return true;
}

/**
 * Internal web consoles often use self-signed certificates. Ask once per
 * certificate and page instead of refusing outright, the way a browser's
 * "proceed anyway" does; the answer holds while the page stays open. Only
 * pages get this; the app's own windows keep the default refusal.
 */
export function handleWebCertificateError(
  contents: WebContents,
  url: string,
  error: string,
  fingerprint: string,
  callback: (trust: boolean) => void,
): boolean {
  const entry = sessionOf(contents);
  if (!entry) return false;
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* keep the raw URL */
  }
  const key = `${host} ${fingerprint}`;
  if (entry.acceptedCertificates.has(key)) {
    callback(true);
    return true;
  }
  const options = {
    type: 'warning' as const,
    buttons: ['Go back', 'Continue anyway'],
    defaultId: 0,
    cancelId: 0,
    title: 'Certificate not trusted',
    message: `The certificate of ${host} is not trusted.`,
    detail: `${error}\n\n${fingerprint}\n\nContinue only if you expect this certificate, such as a device's self-signed one.`,
  };
  // A page loading many resources from one host asks once, not once per request.
  let answer = entry.pendingCertificates.get(key);
  if (!answer) {
    const embedder = contents.hostWebContents ?? contents;
    const owner = BrowserWindow.fromWebContents(embedder);
    answer = (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options)).then(
      ({ response }) => response === 1,
      () => false,
    );
    entry.pendingCertificates.set(key, answer);
    void answer.then((trust) => {
      entry.pendingCertificates.delete(key);
      if (trust) entry.acceptedCertificates.add(key);
    });
  }
  void answer.then(callback);
  return true;
}

/**
 * Wire the page sessions: `allowed` says whether an IPC sender is a Muxus
 * app window, `appWindow` whether a window's contents may embed pages, and
 * `stop` stops a proxy forward when its session is done with it.
 */
export function registerWebPages(
  allowed: (event: IpcMainInvokeEvent) => boolean,
  appWindow: (contents: WebContents) => boolean,
  stop: (forwardId: string) => void,
): void {
  stopForward = stop;
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      if (!appWindow(contents) || !admitWebview(webPreferences, params)) event.preventDefault();
    });
    contents.on('did-attach-webview', (_attached, view) => adoptView(contents, view));
    contents.once('destroyed', () => reservedChords.delete(contents.id));
  });
  ipcMain.handle('muxus:web:route', async (event, value: unknown): Promise<WebPageSession | undefined> => {
    const route = allowed(event) ? parseWebPageRoute(value) : undefined;
    if (!route) {
      const forwardId = forwardOfRequest(value);
      if (forwardId) stop(forwardId);
      return undefined;
    }
    return setWebPageRoute(route);
  });
  ipcMain.handle('muxus:web:session', (event, key: unknown): WebPageSession | undefined =>
    allowed(event) && isPageKey(key) ? webPageSession(key) : undefined,
  );
  ipcMain.handle('muxus:web:shortcuts', (event, value: unknown): void => {
    if (!allowed(event) || !Array.isArray(value)) return;
    const chords = value.filter((chord): chord is string => typeof chord === 'string' && chord.length <= 64);
    reservedChords.set(event.sender.id, new Set(chords.slice(0, MAX_SHORTCUTS)));
  });
}
