import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
  type BaseWindow,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions,
} from 'electron';
import { startServer, SystemVaultKeyStore, type RunningServer } from '@muxus/server';
import type {
  AppWindowLaunch,
  CommandLineLaunch,
  SavedHostProfilesResponse,
  SshConfigResponse,
  WorkspaceSummary,
} from '@muxus/shared';
import {
  canHandleCommandLineLaunch,
  linkLaunch,
  parseCommandLineLaunch,
  parseCommandLineLaunchData,
} from './command-line.js';
import { AlwaysOnTop } from './always-on-top.js';
import { APP_USER_MODEL_ID, dockMenuEntries, jumpListCategories, recentLaunches } from './launch-menu.js';
import { developmentUserDataPath, seedDevelopmentDatabase } from './development-database.js';
import { purgeStaleLocalCopies } from './local-open.js';
import { allowRestrictedFolders } from './file-system-access.js';
import { ignoreClosedConsole } from './console-output.js';
import { importLoginShellEnvironmentInBackground } from './login-shell-environment.js';
import { initMainLog, installCrashCapture, mainLog, mainLogPath } from './main-log.js';
import { workspaceOwnershipUpdate } from './workspace-window-state.js';
import { pointInsideAnyWindow } from './tab-detach.js';
import { closeAllWebPages } from './web-pages.js';
import { forwardWindowChord } from './window-keys.js';
import {
  parseWindowPlacement,
  trafficLightPosition,
  windowBounds,
  type WindowPlacement,
} from './window-placement.js';
import { isStoreDistribution, type DistributionMetadata } from './store-updates.js';
import { focusWindow, managedWindows, senderWindow, isManagedWindowSender } from './managed-windows.js';
import {
  flushClientState,
  importInstalledFolderStyles,
  registerClientStateHandlers,
} from './client-state-ipc.js';
import { registerClipboardHandlers } from './clipboard-ipc.js';
import { registerDesktopDialogs } from './desktop-dialogs.js';
import { localCopyRoot, registerFileHandlers } from './file-ipc.js';
import { registerLinkHandlers } from './link-ipc.js';
import { registerUpdateHandlers } from './update-ipc.js';
import { UnsavedFiles, type UnsavedFilesReply } from './unsaved-files.js';
import { parseWindowLaunch } from './window-launch.js';

// Name first: userData (and with it the log location) derives from it.
app.setName('Muxus');
const installedUserDataPath = app.getPath('userData');
const isDevelopment = !app.isPackaged;
const distributionMetadata = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')) as DistributionMetadata;
if (isDevelopment) {
  const userDataPath = developmentUserDataPath(installedUserDataPath);
  mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
  app.setPath('userData', userDataPath);
}
initMainLog(app.getPath('userData'));
installCrashCapture();
ignoreClosedConsole();
mainLog(
  'info',
  `Muxus ${app.getVersion()} starting on ${process.platform}/${process.arch} (Electron ${process.versions.electron})`,
);
const environmentReady = importLoginShellEnvironmentInBackground((err) =>
  mainLog('warn', 'could not import the login shell environment', err),
);

// Keep the native Wayland app_id (and the X11 fallback's WM_CLASS) aligned
// with the installed desktop file. Electron selects Wayland automatically
// when the session supports it; no display-backend flag is needed.
if (process.platform === 'linux') app.setDesktopName('muxus.desktop');

// Chromium cancels a file or folder picker of the page as soon as the page
// counts as covered, and the picker's own dialog can cover a small window
// completely. Windows, X11 and macOS all report covered windows, so no
// platform backgrounds them.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// The installer's shortcut ID, so windows and the jump list share its taskbar button.
// Store packages keep the package's identity and get no jump list.
const hasJumpList =
  process.platform === 'win32' && !isStoreDistribution(distributionMetadata, process.windowsStore === true);
if (hasJumpList) {
  app.setAppUserModelId(isDevelopment ? `${APP_USER_MODEL_ID}.development` : APP_USER_MODEL_ID);
}

// Not named __dirname: the esbuild banner defines that identifier for the
// bundled CJS deps, and banner names can't be renamed around.
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const isLinux = process.platform === 'linux';
const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

// Must match the client TopBar height: its toolbar doubles as the titlebar.
const TITLEBAR_HEIGHT = 52;

let primaryWindow: BrowserWindow | undefined;
let lastFocusedWindow: BrowserWindow | undefined;
/** The one settings window; it is managed, but not an app window. */
let settingsWindow: BrowserWindow | undefined;
let quitting = false;
/** The person was asked about the edited files, and quitting goes ahead. */
let quitAgreed = false;
const unsavedFiles = new UnsavedFiles((win) => focusWindow(win as BrowserWindow));
const alwaysOnTop = new AlwaysOnTop({ appWindows, current: () => lastFocusedWindow });
let appUrl: string | undefined;
const windowLaunches = new Map<number, AppWindowLaunch>();
const commandLineLaunches = new Map<number, CommandLineLaunch>();
const deferredCommandLineLaunches: CommandLineLaunch[] = [];
const activeWorkspaceByWebContents = new Map<number, string>();
let server: RunningServer | undefined;
let closing: Promise<void> | undefined;

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  maximized?: boolean;
}

interface AppInfo {
  name: string;
  version: string;
}

const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json');
const settingsWindowStateFile = () => path.join(app.getPath('userData'), 'settings-window-state.json');

const SETTINGS_WINDOW_SIZE = { width: 1000, height: 720 };

/** Windows that hold tabs and workspaces: every managed window but settings. */
function appWindows(): BrowserWindow[] {
  return [...managedWindows].filter((win) => win !== settingsWindow && !win.isDestroyed());
}

function loadWindowState(): WindowState {
  const fallback: WindowState = { width: 1440, height: 900 };
  try {
    const state = JSON.parse(readFileSync(windowStateFile(), 'utf8')) as WindowState;
    if (typeof state.width !== 'number' || typeof state.height !== 'number') return fallback;
    return state;
  } catch {
    return fallback;
  }
}

function saveWindowState(win: BrowserWindow): void {
  const bounds = win.getNormalBounds();
  const state: WindowState = { ...bounds, maximized: win.isMaximized() };
  try {
    writeFileSync(windowStateFile(), JSON.stringify(state));
  } catch {
    /* state is a nicety; never block shutdown on it */
  }
}

function loadSettingsWindowPlacement(): WindowPlacement | undefined {
  try {
    return parseWindowPlacement(JSON.parse(readFileSync(settingsWindowStateFile(), 'utf8')));
  } catch {
    return undefined;
  }
}

function saveSettingsWindowPlacement(win: BrowserWindow): void {
  const { width, height } = win.getNormalBounds();
  const placement: WindowPlacement = { width, height, maximized: win.isMaximized() };
  try {
    writeFileSync(settingsWindowStateFile(), JSON.stringify(placement));
  } catch {
    /* placement is a nicety; never block closing on it */
  }
}

function buildMenu(): void {
  // The stock app menu, except About opens Settings → About: the native panel
  // can't carry a link back to the repository, docs or issue tracker.
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      {
        label: `About ${app.name}`,
        click: () => showSettingsWindow({ kind: 'settings', section: 'about' }, lastFocusedWindow),
      },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  };
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [appMenu] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      // The stock view menu claims Cmd/Ctrl +/-/0 for page zoom, which would
      // scale the whole window out from under the terminal's own font zoom.
      // Window scale is a preference instead (Settings → Appearance).
      label: 'View',
      submenu: [
        // Not the stock items: a reload would take edited files with it unasked.
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: (_item, win) => reloadWindow(win, false) },
        { label: 'Force Reload', accelerator: 'Shift+CmdOrCtrl+R', click: (_item, win) => reloadWindow(win, true) },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    // The stock menu and one item. Its bar shows on macOS only.
    isMac
      ? {
          role: 'windowMenu',
          submenu: [
            { role: 'minimize' },
            { role: 'zoom' },
            { type: 'separator' },
            alwaysOnTop.menuItem(),
            { type: 'separator' },
            { role: 'front' },
          ],
        }
      : { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function windowIcon(): string | undefined {
  if (process.platform !== 'linux') return undefined; // win: exe icon, mac: bundle icon
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.resolve(moduleDir, '../build/icons/256x256.png');
}

function overlayColors(): { color: string; symbolColor: string } {
  // Match the client's default theme (prefers-color-scheme) until the app
  // reports its actual theme over the bridge; values = titleBarColors() in
  // client/src/theme.ts (the TopBar's AppBar background).
  // On Linux the overlay background is fully transparent: the web AppBar (and
  // any modal backdrop) shows through, so that region dims in the same
  // compositor frame as the rest of the page — only the glyphs are native.
  const dark = nativeTheme.shouldUseDarkColors;
  return {
    color: isLinux ? '#00000000' : dark ? '#1d1d22' : '#f1f1f3',
    symbolColor: dark ? '#ececf0' : '#1c1c21',
  };
}

function openAllowedExternalUrl(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl);
    if (!EXTERNAL_PROTOCOLS.has(parsed.protocol)) return;
    // What opens it is started with the environment of this process.
    void environmentReady.then(() => shell.openExternal(parsed.toString())).catch(() => undefined);
  } catch {
    /* malformed or relative URLs are never handed to the OS */
  }
}

/**
 * Frameless look on every platform: the client's top bar is the titlebar
 * (drag region + env(titlebar-area-*) paddings live in the client CSS). The
 * renderer is sandboxed and isolated from the preload bridge.
 */
function appWindowOptions(): BrowserWindowConstructorOptions {
  return {
    // Restored terminals can keep `ready-to-show` from firing on some Windows
    // GPU paths. Show immediately with the titlebar's background color so the
    // native window can participate in composition while the UI initializes.
    show: true,
    backgroundColor: overlayColors().color,
    icon: windowIcon(),
    titleBarStyle: 'hidden',
    trafficLightPosition: trafficLightPosition(TITLEBAR_HEIGHT),
    titleBarOverlay: isMac ? true : { ...overlayColors(), height: TITLEBAR_HEIGHT },
    webPreferences: {
      preload: path.join(moduleDir, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // Saved web pages are shown in tabs; web-pages.ts decides which views attach.
      webviewTag: true,
      navigateOnDragDrop: false,
    },
  };
}

/** Keep a window on the app's own origin; anything else opens in the OS, if at all. */
function confineToAppOrigin(win: BrowserWindow, appOrigin: string): void {
  // A dead renderer looks like "the app won't start" — leave its exit trace.
  win.webContents.on('render-process-gone', (_event, details) => {
    mainLog('error', `window renderer gone (${details.reason}, exit code ${details.exitCode})`);
  });
  win.webContents.setWindowOpenHandler(({ url: external }) => {
    openAllowedExternalUrl(external);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, destination) => {
    try {
      if (new URL(destination).origin === appOrigin) return;
    } catch {
      /* malformed destinations are blocked below */
    }
    event.preventDefault();
    openAllowedExternalUrl(destination);
  });
  win.webContents.on('will-redirect', (event, destination) => {
    try {
      if (new URL(destination).origin === appOrigin) return;
    } catch {
      /* malformed destinations are blocked below */
    }
    event.preventDefault();
    openAllowedExternalUrl(destination);
  });
}

type SettingsWindowLaunch = Extract<AppWindowLaunch, { kind: 'settings' }>;

function createWindow(
  url: string,
  launch?: Exclude<AppWindowLaunch, SettingsWindowLaunch>,
  commandLineLaunch?: CommandLineLaunch,
): BrowserWindow {
  const state = loadWindowState();
  const isPrimary = !primaryWindow;
  const win = new BrowserWindow({
    width: launch?.kind === 'sftp' ? Math.max(960, Math.min(state.width, 1280)) : state.width,
    height: launch?.kind === 'sftp' ? Math.max(640, Math.min(state.height, 900)) : state.height,
    x: state.x === undefined || isPrimary ? state.x : state.x + 28,
    y: state.y === undefined || isPrimary ? state.y : state.y + 28,
    minWidth: 800,
    minHeight: 500,
    title: launch ? `${launch.title} — Muxus` : 'Muxus',
    alwaysOnTop: alwaysOnTop.forNewWindow,
    ...appWindowOptions(),
  });
  managedWindows.add(win);
  const webContentsId = win.webContents.id;
  if (launch) windowLaunches.set(webContentsId, launch);
  if (commandLineLaunch) commandLineLaunches.set(webContentsId, commandLineLaunch);
  if (isPrimary) primaryWindow = win;
  alwaysOnTop.watch(win);
  win.on('focus', () => {
    lastFocusedWindow = win;
    alwaysOnTop.settle();
  });
  if (state.maximized && isPrimary) win.maximize();
  // The menu stays installed so its accelerators (zoom, reload, devtools,
  // fullscreen) keep working, but the bar itself is macOS-only chrome.
  if (!isMac) win.setMenuBarVisibility(false);
  win.on('close', (event) => {
    if (win === primaryWindow) saveWindowState(win);
    if (quitting || !unsavedFiles.holds(win)) return;
    event.preventDefault();
    void unsavedFiles.closeWhenSettled(win);
  });
  // A page that crashed or was loaded anew has no edited files any more.
  win.webContents.on('render-process-gone', () => unsavedFiles.forget(webContentsId));
  win.webContents.on('did-navigate', () => unsavedFiles.forget(webContentsId));
  win.on('closed', () => {
    managedWindows.delete(win);
    windowLaunches.delete(webContentsId);
    commandLineLaunches.delete(webContentsId);
    activeWorkspaceByWebContents.delete(webContentsId);
    unsavedFiles.forget(webContentsId);
    if (primaryWindow === win) primaryWindow = undefined;
    if (lastFocusedWindow === win) lastFocusedWindow = undefined;
    alwaysOnTop.settle();
    // Settings or web pages outliving every app window would keep Muxus
    // running headless.
    if (appWindows().length === 0) {
      settingsWindow?.close();
      closeAllWebPages();
    }
  });
  confineToAppOrigin(win, new URL(url).origin);
  // Chords the OS claims first (Cmd+W, Ctrl+Tab and friends) go to the
  // renderer, which closes or cycles tabs.
  win.webContents.on('before-input-event', (event, input) => {
    forwardWindowChord(win.webContents, event, input);
  });
  void win.loadURL(url);
  return win;
}

/**
 * Bring up the one settings window. It is a window of its own so it can sit
 * beside the app or on another display, and it reopens wherever it was left.
 */
function showSettingsWindow(launch: SettingsWindowLaunch, opener: BrowserWindow | undefined): void {
  const existing = settingsWindow;
  if (existing && !existing.isDestroyed()) {
    if (launch.section) {
      // Also what a reload of the window comes back to.
      windowLaunches.set(existing.webContents.id, launch);
      existing.webContents.send('muxus:settings-target', launch);
    }
    focusWindow(existing);
    return;
  }
  if (appUrl) settingsWindow = createSettingsWindow(appUrl, launch, opener ?? primaryWindow);
}

function createSettingsWindow(
  url: string,
  launch: SettingsWindowLaunch,
  opener: BrowserWindow | undefined,
): BrowserWindow {
  const placement = loadSettingsWindowPlacement();
  const win = new BrowserWindow({
    ...windowBounds(
      placement ?? SETTINGS_WINDOW_SIZE,
      opener && !opener.isDestroyed() ? opener.getBounds() : undefined,
      screen.getAllDisplays().map((display) => display.workArea),
    ),
    minWidth: 560,
    minHeight: 420,
    title: 'Settings — Muxus',
    ...appWindowOptions(),
  });
  managedWindows.add(win);
  const webContentsId = win.webContents.id;
  windowLaunches.set(webContentsId, launch);
  if (placement?.maximized) win.maximize();
  if (!isMac) win.setMenuBarVisibility(false);
  win.on('close', () => saveSettingsWindowPlacement(win));
  win.on('closed', () => {
    managedWindows.delete(win);
    windowLaunches.delete(webContentsId);
    if (settingsWindow === win) settingsWindow = undefined;
  });
  // Unsaved session logging edits hold the page (beforeunload). Electron
  // shows no prompt of its own, so ask here — except when Muxus is quitting
  // or its last app window has gone, where the window closes regardless.
  win.webContents.on('will-prevent-unload', (event) => {
    if (quitting || appWindows().length === 0) {
      event.preventDefault();
      return;
    }
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Discard changes', 'Keep editing'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Settings',
      message: 'Discard unsaved logging settings?',
      detail: 'Session logging changes are not applied until you save them. Leaving now loses your edits.',
    });
    if (choice === 0) event.preventDefault();
  });
  confineToAppOrigin(win, new URL(url).origin);
  void win.loadURL(url);
  return win;
}

ipcMain.on('muxus:close-window', (event) => {
  senderWindow(event)?.close();
});

ipcMain.on('muxus:unsaved-files', (event, unsaved: unknown) => {
  if (isManagedWindowSender(event)) unsavedFiles.report(event.sender.id, unsaved === true);
});

const unsavedFilesReplies: readonly unknown[] = ['asking', 'leave', 'stay'] satisfies UnsavedFilesReply[];
ipcMain.on('muxus:unsaved-files-reply', (event, reply: unknown) => {
  if (!isManagedWindowSender(event) || !unsavedFilesReplies.includes(reply)) return;
  unsavedFiles.reply(event.sender.id, reply as UnsavedFilesReply);
});

function reloadWindow(target: BaseWindow | undefined, ignoreCache: boolean): void {
  if (!(target instanceof BrowserWindow)) return;
  void unsavedFiles.mayLeave(target).then((leave) => {
    if (!leave || target.isDestroyed()) return;
    if (ignoreCache) target.webContents.reloadIgnoringCache();
    else target.webContents.reload();
  });
}

function quitWithoutAsking(): void {
  quitAgreed = true;
  app.quit();
}

interface TitleBarOverlayOptions {
  color: string;
  symbolColor: string;
  height: number;
}

const overlayOptionsByWindow = new WeakMap<BrowserWindow, TitleBarOverlayOptions>();

/**
 * Fit the native window controls to the titlebar at the window's current scale:
 * repaint the overlay, or on macOS, which has none, recenter the traffic lights.
 */
function applyTitleBarOverlay(win: BrowserWindow, options: TitleBarOverlayOptions): void {
  overlayOptionsByWindow.set(win, options);
  try {
    const height = Math.round(options.height * win.webContents.getZoomFactor());
    if (isMac) {
      win.setWindowButtonPosition(trafficLightPosition(height));
    } else {
      win.setTitleBarOverlay({ color: options.color, symbolColor: options.symbolColor, height });
    }
  } catch {
    /* overlay not supported in this environment */
  }
}

ipcMain.on('muxus:set-titlebar-overlay', (event, options: unknown) => {
  const win = senderWindow(event);
  if (!win) return;
  const { color, symbolColor, height } = (options ?? {}) as {
    color?: unknown;
    symbolColor?: unknown;
    height?: unknown;
  };
  if (
    typeof color !== 'string' ||
    typeof symbolColor !== 'string' ||
    typeof height !== 'number' ||
    !Number.isFinite(height) ||
    height < 24 ||
    height > 200
  ) {
    return;
  }
  applyTitleBarOverlay(win, { color, symbolColor, height });
});

// Interface scale, driven by the preference rather than a zoom accelerator.
ipcMain.on('muxus:set-zoom-factor', (event, value: unknown) => {
  const win = senderWindow(event);
  if (!win || typeof value !== 'number' || !Number.isFinite(value)) return;
  win.webContents.setZoomFactor(Math.min(2, Math.max(0.5, value)));
  const options = overlayOptionsByWindow.get(win);
  if (options) applyTitleBarOverlay(win, options);
});

ipcMain.on('muxus:auth-token', (event) => {
  event.returnValue = isManagedWindowSender(event) ? (server?.token ?? '') : '';
});

ipcMain.on('muxus:window-launch', (event) => {
  event.returnValue = isManagedWindowSender(event)
    ? windowLaunches.get(event.sender.id)
    : undefined;
});

ipcMain.on('muxus:command-line-launch', (event) => {
  if (!isManagedWindowSender(event)) {
    event.returnValue = undefined;
    return;
  }
  event.returnValue = commandLineLaunches.get(event.sender.id);
  commandLineLaunches.delete(event.sender.id);
});

ipcMain.on('muxus:open-window', (event, value: unknown) => {
  if (!isManagedWindowSender(event) || !appUrl) return;
  const launch = parseWindowLaunch(value);
  if (!launch) return;
  if (launch.kind === 'settings') {
    showSettingsWindow(launch, senderWindow(event));
    return;
  }
  if (launch.kind === 'workspace' && launch.workspaceId) {
    const existing = [...managedWindows].find((candidate) => {
      const webContentsId = candidate.webContents.id;
      if (activeWorkspaceByWebContents.get(webContentsId) === launch.workspaceId) return true;
      const pending = windowLaunches.get(webContentsId);
      return pending?.kind === 'workspace' && pending.workspaceId === launch.workspaceId;
    });
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }
  }
  createWindow(appUrl, launch);
});

ipcMain.handle('muxus:detach-tab', (event, value: unknown): boolean => {
  if (!isManagedWindowSender(event) || !appUrl) return false;
  const launch = parseWindowLaunch(value);
  if (launch?.kind !== 'tab-transfer') return false;
  const cursor = screen.getCursorScreenPoint();
  const bounds = [...managedWindows]
    .filter(
      (candidate) =>
        !candidate.isDestroyed() && candidate.isVisible() && !candidate.isMinimized(),
    )
    .map((candidate) => candidate.getBounds());
  if (pointInsideAnyWindow(cursor, bounds)) return false;
  createWindow(appUrl, launch);
  return true;
});

ipcMain.on(
  'muxus:active-workspace',
  (event, value: unknown, title: unknown, clearLaunch: unknown) => {
    if (!isManagedWindowSender(event)) return;
    const update = workspaceOwnershipUpdate(
      windowLaunches.get(event.sender.id),
      value,
      title,
      clearLaunch,
    );
    if (!update.accepted) return;

    if (update.reloadLaunch) windowLaunches.set(event.sender.id, update.reloadLaunch);
    else windowLaunches.delete(event.sender.id);
    if (!update.activeWorkspaceId) {
      activeWorkspaceByWebContents.delete(event.sender.id);
      return;
    }
    activeWorkspaceByWebContents.set(event.sender.id, update.activeWorkspaceId);
  },
);

ipcMain.on('muxus:focus-window', (event) => {
  const win = senderWindow(event);
  if (win) focusWindow(win);
});

ipcMain.handle('muxus:get-app-info', (event): AppInfo | undefined => {
  if (!isManagedWindowSender(event)) return undefined;
  return { name: app.getName(), version: app.getVersion() };
});

/** Stop a proxy forward that a web page was using. */
function stopPageForward(forwardId: string): void {
  const running = server;
  if (!running) return;
  void running.app
    .inject({
      method: 'DELETE',
      url: `/api/forwards/${encodeURIComponent(forwardId)}`,
      headers: { authorization: `Bearer ${running.token}` },
    })
    .catch(() => undefined);
}

alwaysOnTop.register();
registerClientStateHandlers();
registerClipboardHandlers();
registerDesktopDialogs();
registerFileHandlers(environmentReady);
registerLinkHandlers(
  (contents) => appWindows().some((win) => win.webContents === contents),
  stopPageForward,
  environmentReady,
);
const updates = registerUpdateHandlers(distributionMetadata, {
  primary: () => primaryWindow,
  persist: () => {
    flushClientState();
    if (primaryWindow && !primaryWindow.isDestroyed()) saveWindowState(primaryWindow);
  },
  mayLeave: () => unsavedFiles.mayLeaveAll(appWindows()),
  quit: quitWithoutAsking,
});

const initialCommandLineLaunch = parseCommandLineLaunch(process.argv);

/** The focused window, else the one used last: where a link click was meant to land. */
function commandLineLaunchWindow(): BrowserWindow | undefined {
  return [BrowserWindow.getFocusedWindow(), lastFocusedWindow, ...managedWindows].find(
    (candidate): candidate is BrowserWindow =>
      !!candidate &&
      managedWindows.has(candidate) &&
      !candidate.isDestroyed() &&
      canHandleCommandLineLaunch(windowLaunches.get(candidate.webContents.id)),
  );
}

/** Hand a later launch request to a window, or hold it until the first one exists. */
function deliverCommandLineLaunch(launch: CommandLineLaunch | undefined): void {
  if (launch?.kind === 'new-window') {
    // Before the first window exists, starting up brings one anyway.
    if (appUrl) createWindow(appUrl, undefined, launch);
    return;
  }
  const win = launch
    ? (commandLineLaunchWindow() ?? (appUrl ? createWindow(appUrl) : undefined))
    : (primaryWindow ?? appWindows()[0]);
  if (!win) {
    if (launch) deferredCommandLineLaunches.push(launch);
    return;
  }
  focusWindow(win);
  if (launch) {
    const send = () => {
      if (!win.isDestroyed()) {
        win.webContents.send('muxus:command-line-launch-requested', launch);
      }
    };
    if (win.webContents.isLoadingMainFrame()) {
      win.webContents.once('did-finish-load', send);
    } else {
      send();
    }
  }
}

const LAUNCH_MENU_REFRESH_MS = 15_000;
let launchMenuTimer: NodeJS.Timeout | undefined;
let launchMenuKey: string | undefined;
/** The last failure is logged once, not on every retry. */
let lastJumpListResult: string | undefined;
/** Entries removed from the jump list; Windows reports them only until it is next set. */
const removedJumpListArgs = new Set<string>();

/**
 * The Windows jump list or the macOS Dock menu: a new window and the recent
 * hosts and workspaces. Only the server sees every connection, from any
 * window, so they are read from it as often as windows reread the host list.
 */
async function refreshLaunchMenu(): Promise<void> {
  const running = server;
  if (!running || quitting) return;
  const read = async <T>(url: string): Promise<T> => {
    const response = await running.app.inject({
      method: 'GET',
      url,
      headers: { authorization: `Bearer ${running.token}` },
    });
    if (response.statusCode !== 200) throw new Error(`${url} answered ${response.statusCode}`);
    return response.json<T>();
  };
  const [ssh, saved, catalog] = await Promise.all([
    read<SshConfigResponse>('/api/ssh/config'),
    read<SavedHostProfilesResponse>('/api/profiles'),
    read<{ workspaces: WorkspaceSummary[] }>('/api/workspaces'),
  ]);
  const recent = recentLaunches(ssh.hosts, saved.profiles, catalog.workspaces);
  if (isMac) {
    const entries = dockMenuEntries(recent);
    const key = JSON.stringify(entries);
    if (key === launchMenuKey) return;
    launchMenuKey = key;
    app.dock?.setMenu(
      Menu.buildFromTemplate(
        entries.map((entry) =>
          'launch' in entry
            ? { label: entry.label, click: () => deliverCommandLineLaunch(entry.launch) }
            : entry,
        ),
      ),
    );
    return;
  }
  for (const item of app.getJumpListSettings().removedItems) {
    if (item.args) removedJumpListArgs.add(item.args);
  }
  const categories = jumpListCategories(
    recent,
    // From a source checkout the executable is Electron, which needs the app folder.
    { program: process.execPath, args: isDevelopment ? [app.getAppPath()] : [] },
    removedJumpListArgs,
  );
  const key = JSON.stringify(categories);
  if (key === launchMenuKey) return;
  const result = app.setJumpList(categories);
  // Kept only once it is set, so the next refresh tries a failed list again.
  if (result === 'ok') launchMenuKey = key;
  else if (result !== lastJumpListResult) mainLog('warn', `the jump list was only partly set (${result})`);
  lastJumpListResult = result;
}

function startLaunchMenu(): void {
  if (!isMac && !hasJumpList) return;
  const refresh = () => {
    void refreshLaunchMenu().catch((err: unknown) =>
      mainLog('warn', 'could not update the jump list or Dock menu', err),
    );
  };
  refresh();
  launchMenuTimer = setInterval(refresh, LAUNCH_MENU_REFRESH_MS);
}

// Electron may reorder split-form custom switches in second-instance argv.
// Preserve the launch parsed by the invoking process as structured data.
if (!app.requestSingleInstanceLock(initialCommandLineLaunch ?? {})) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine, _workingDirectory, additionalData) => {
    deliverCommandLineLaunch(
      parseCommandLineLaunchData(additionalData) ?? parseCommandLineLaunch(commandLine),
    );
  });

  // macOS hands ssh:// and telnet:// links to the running app through Launch
  // Services, including the link that started it, which may arrive before ready.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverCommandLineLaunch(linkLaunch(url));
  });

  void app.whenReady().then(async () => {
    process.env.MUXUS_VERSION = app.getVersion();
    // Windows only ever load the embedded server on 127.0.0.1 (see the CSP),
    // yet under the system proxy setting Chromium holds every request,
    // loopback included, until the proxy configuration is known: a WPAD
    // lookup ("Automatically detect settings") or a PAC script download, which
    // VPN clients often set while connected. Either can leave a new window
    // blank for seconds. electron-updater has its own session and still
    // follows the system proxy.
    await session.defaultSession
      .setProxy({ mode: 'direct' })
      .catch((err: unknown) => mainLog('warn', 'could not bypass the system proxy for app windows', err));
    allowRestrictedFolders(session.defaultSession);
    try {
      if (isDevelopment) {
        const seed = await seedDevelopmentDatabase(
          installedUserDataPath,
          app.getPath('userData'),
          new SystemVaultKeyStore(),
        );
        if (seed.databaseCopied) {
          importInstalledFolderStyles(installedUserDataPath);
        }
        mainLog(
          'info',
          seed.databaseCopied
            ? 'refreshed the development database from the installed app'
            : 'installed app database not found; using the development database',
        );
        if (seed.automaticVaultKey === 'missing' || seed.automaticVaultKey === 'unavailable') {
          mainLog(
            'warn',
            'automatic password-vault access could not be copied; the development vault may require repair with its master password',
          );
        }
      }
      const userDataPath = app.getPath('userData');
      server = await startServer({
        port: 0,
        openBrowser: false,
        prettyLogs: false,
        // The windows ask for something about once a second, and on Linux each
        // line of an installed app is written to the system journal.
        logRequests: !app.isPackaged,
        databasePath: path.join(userDataPath, 'muxus.sqlite3'),
        historyPath: isDevelopment ? path.join(userDataPath, 'history') : undefined,
        staticRoot: app.isPackaged
          ? path.join(process.resourcesPath, 'client')
          : path.resolve(moduleDir, '../../client/dist'),
        // Windows builds ship VcXsrv for X11 forwarding (see scripts/vcxsrv.mjs).
        x11ServerDirectory:
          process.platform !== 'win32'
            ? undefined
            : app.isPackaged
              ? path.join(process.resourcesPath, 'vcxsrv')
              : path.resolve(moduleDir, '../vendor/vcxsrv'),
        // Inside the Store package VcXsrv cannot run its keymap compiler, so
        // it runs from a copy outside of it.
        x11ServerRunDirectory:
          process.platform === 'win32' && isStoreDistribution(distributionMetadata, process.windowsStore === true)
            ? path.join(
                process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'),
                'Muxus',
                'vcxsrv',
              )
            : undefined,
        // macOS starts the app without a locale, which a shell needs to read
        // what is typed: local terminals take this one, as Terminal's do.
        systemLocale: app.getSystemLocale(),
        environmentReady,
      });
    } catch (err) {
      mainLog('error', 'the embedded server failed to start', err);
      const logPath = mainLogPath();
      dialog.showErrorBox(
        'Muxus failed to start',
        `${err instanceof Error ? err.message : String(err)}${
          logPath ? `\n\nDetails were written to:\n${logPath}` : ''
        }`,
      );
      app.quit();
      return;
    }
    mainLog('info', `server listening at ${server.url}`);
    void purgeStaleLocalCopies(localCopyRoot());
    buildMenu();
    const url = server.url;
    appUrl = url;
    // Starting up already opens a window, with the startup workspace as usual.
    const win = createWindow(
      url,
      undefined,
      initialCommandLineLaunch?.kind === 'new-window' ? undefined : initialCommandLineLaunch,
    );
    updates.start();
    startLaunchMenu();
    if (deferredCommandLineLaunches.length > 0) {
      const launches = deferredCommandLineLaunches.splice(0);
      win.webContents.once('did-finish-load', () => {
        if (win.isDestroyed()) return;
        for (const launch of launches) {
          win.webContents.send('muxus:command-line-launch-requested', launch);
        }
      });
    }
  });

  // The server (and its SSH connections) is tied to the window, so quit
  // everywhere — including macOS — instead of lingering headless.
  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', (event) => {
    // Asked while the server still runs, which is what saves the files.
    if (!quitting && !quitAgreed && appWindows().some((win) => unsavedFiles.holds(win))) {
      event.preventDefault();
      void unsavedFiles.mayLeaveAll(appWindows()).then((leave) => {
        if (leave) quitWithoutAsking();
      });
      return;
    }
    quitting = true;
    clearInterval(launchMenuTimer);
    updates.stop();
    flushClientState();
    if (!server) return;
    if (!closing) {
      const done = server.close().catch(() => undefined);
      closing = done;
      void done.then(() => {
        server = undefined;
        // An accepted update installs only after the server and its sessions
        // have closed; the installer then quits and relaunches Muxus.
        if (updates.finishInstall()) return;
        app.quit();
      });
    }
    event.preventDefault();
  });
}
