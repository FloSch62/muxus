import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppWindowLaunch,
  CommandLineLaunch,
  ConnectionLinkScheme,
  DesktopUpdateState,
  LinkHandlerRegistration,
  LinkHandlerState,
  LocalCopyChange,
  LocalOpenApplication,
  LocalOpenResult,
  LocalOpenTarget,
  LocalProgramChoice,
  MobaXtermSessionSource,
  WebPageBrowserRequest,
  WebPageBrowserResult,
  WebPageBrowsers,
  WebPageKey,
  WebPageRoute,
  WebPageSession,
} from '@muxus/shared';

// Client state is mirrored here and persisted with fire-and-forget messages.
// sendSync is deliberately avoided for the steady-state path: it parks the
// renderer main thread in an untimed wait, and a single lost reply freezes
// the whole UI permanently. The one sync call left is the boot-time snapshot
// below, before the page loads.
const stateSnapshot: Record<string, string> = (() => {
  try {
    const all = ipcRenderer.sendSync('muxus:state:get-all') as unknown;
    return all && typeof all === 'object' ? (all as Record<string, string>) : {};
  } catch {
    return {};
  }
})();

const authToken: string = (() => {
  try {
    const value: unknown = ipcRenderer.sendSync('muxus:auth-token');
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
})();

const windowLaunch: AppWindowLaunch | undefined = (() => {
  try {
    const value: unknown = ipcRenderer.sendSync('muxus:window-launch');
    return value && typeof value === 'object' ? (value as AppWindowLaunch) : undefined;
  } catch {
    return undefined;
  }
})();

const commandLineLaunch: CommandLineLaunch | undefined = (() => {
  try {
    const value: unknown = ipcRenderer.sendSync('muxus:command-line-launch');
    return value && typeof value === 'object' ? (value as CommandLineLaunch) : undefined;
  } catch {
    return undefined;
  }
})();

/** Undefined where the system does not let a program keep its window on top. */
let alwaysOnTop: boolean | undefined = (() => {
  try {
    const value: unknown = ipcRenderer.sendSync('muxus:always-on-top');
    return typeof value === 'boolean' ? value : undefined;
  } catch {
    return undefined;
  }
})();

ipcRenderer.on('muxus:always-on-top-changed', (_event, on: unknown) => {
  alwaysOnTop = on === true;
});

const commandLineLaunchListeners = new Set<(launch: CommandLineLaunch) => void>();
const queuedCommandLineLaunches: CommandLineLaunch[] = [];

// Register in preload so a second executable invocation cannot race React's
// subscription while the first window is still loading.
ipcRenderer.on('muxus:command-line-launch-requested', (_event, value: unknown) => {
  if (!value || typeof value !== 'object') return;
  const launch = value as CommandLineLaunch;
  if (commandLineLaunchListeners.size === 0) {
    queuedCommandLineLaunches.push(launch);
    return;
  }
  for (const listener of commandLineLaunchListeners) listener(launch);
});

interface LocalFontData {
  family?: unknown;
}

type QueryLocalFonts = () => Promise<LocalFontData[]>;

type DesktopClipboardContent =
  | { kind: 'text'; text: string }
  | { kind: 'image'; png: Uint8Array<ArrayBuffer> }
  | { kind: 'empty' };

let localFontFamilies: Promise<string[] | undefined> | undefined;

/**
 * Chromium owns the cross-platform OS-font lookup. Keep the fingerprintable
 * result inside the trusted desktop app and expose family names only.
 */
function listLocalFontFamilies(): Promise<string[] | undefined> {
  localFontFamilies ??= (async () => {
    const fontWindow = globalThis as typeof globalThis & {
      queryLocalFonts?: QueryLocalFonts;
    };
    const query = fontWindow.queryLocalFonts;
    if (!query) return undefined;
    try {
      const fonts = await query.call(fontWindow);
      const families = new Map<string, string>();
      for (const font of fonts) {
        if (typeof font.family !== 'string') continue;
        const family = font.family.trim();
        if (!family || family.length > 200) continue;
        families.set(family.toLowerCase(), family);
      }
      return [...families.values()].sort((left, right) => left.localeCompare(right));
    } catch {
      return undefined;
    }
  })();
  return localFontFamilies;
}

const stateChangeListeners = new Set<(name: string) => void>();

// Another window saved or removed an item: keep this snapshot current and
// tell the stores that follow it.
ipcRenderer.on('muxus:state:changed', (_event, name: unknown, value: unknown) => {
  if (typeof name !== 'string') return;
  if (typeof value === 'string') stateSnapshot[name] = value;
  else delete stateSnapshot[name];
  for (const listener of stateChangeListeners) listener(name);
});

// The disk-side write failed in the main process: mirror the snapshot into
// origin-scoped localStorage so a relaunch on the same origin can migrate it
// back (muxusStateStorage.getItem reads browser storage when the desktop
// store has no value).
ipcRenderer.on('muxus:state:write-failed', () => {
  try {
    for (const [name, value] of Object.entries(stateSnapshot)) window.localStorage.setItem(name, value);
  } catch {
    /* browser storage unavailable — nothing left to fall back to */
  }
});

// Desktop bridge for stable client state plus native window integrations.
contextBridge.exposeInMainWorld('muxusDesktop', {
  platform: process.platform,
  authToken,
  windowLaunch,
  commandLineLaunch,
  stateStorage: {
    getItem(name: string): string | null {
      return stateSnapshot[name] ?? null;
    },
    setItem(name: string, value: string): void {
      stateSnapshot[name] = value;
      ipcRenderer.send('muxus:state:set-item', name, value);
    },
    removeItem(name: string): void {
      delete stateSnapshot[name];
      ipcRenderer.send('muxus:state:remove-item', name);
    },
    /** Subscribe to items another window saved or removed; returns unsubscribe. */
    onChange(callback: (name: string) => void): () => void {
      stateChangeListeners.add(callback);
      return () => {
        stateChangeListeners.delete(callback);
      };
    },
  },
  setTitleBarOverlay(options: { color: string; symbolColor: string; height: number }) {
    ipcRenderer.send('muxus:set-titlebar-overlay', options);
  },
  setZoomFactor(factor: number) {
    ipcRenderer.send('muxus:set-zoom-factor', factor);
  },
  getAppInfo() {
    return ipcRenderer.invoke('muxus:get-app-info');
  },
  checkForUpdate(options?: { force?: boolean }) {
    return ipcRenderer.invoke('muxus:check-for-update', options);
  },
  getUpdateState(): Promise<DesktopUpdateState | undefined> {
    return ipcRenderer.invoke('muxus:update:state');
  },
  checkForUpdates(): Promise<DesktopUpdateState | undefined> {
    return ipcRenderer.invoke('muxus:update:check');
  },
  openStore(): Promise<void> {
    return ipcRenderer.invoke('muxus:update:open-store');
  },
  downloadUpdate(): Promise<DesktopUpdateState | undefined> {
    return ipcRenderer.invoke('muxus:update:download');
  },
  installUpdate(): Promise<boolean> {
    return ipcRenderer.invoke('muxus:update:install');
  },
  setAutomaticUpdateChecks(enabled: boolean): void {
    ipcRenderer.send('muxus:update:automatic-checks', enabled);
  },
  onUpdateState(callback: (state: DesktopUpdateState) => void): () => void {
    const listener = (_event: unknown, state: DesktopUpdateState): void => callback(state);
    ipcRenderer.on('muxus:update:changed', listener);
    return () => ipcRenderer.removeListener('muxus:update:changed', listener);
  },
  /** Capture OS clipboard text or a validated PNG in one main-process snapshot. */
  readClipboardContent(): Promise<DesktopClipboardContent | undefined> {
    return ipcRenderer.invoke('muxus:read-clipboard-content');
  },
  /** Whether the clipboard holds a picture and no text, so a paste would bring the picture. */
  clipboardHoldsOnlyImage(): Promise<boolean> {
    return ipcRenderer.invoke('muxus:clipboard-holds-only-image');
  },
  /** Open a native single-file picker and return only the user-selected path. */
  selectPrivateKey(): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:select-private-key');
  },
  /** Pick a KeePass database, its key file, or a password store folder. */
  selectPasswordManagerFile(target: 'database' | 'key-file' | 'store'): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:select-password-manager-file', target);
  },
  /** Pick a PEM file for gNMI TLS: a CA bundle, a client certificate or its key. */
  selectCertificateFile(kind: 'ca' | 'cert' | 'key'): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:select-certificate-file', kind);
  },
  /** Pick the file of a shared session list, such as one on a shared drive. */
  selectSharedSessionsFile(): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:select-shared-sessions-file');
  },
  /** Open a native save dialog for a session log file; resolves to the chosen path. */
  selectLogFile(defaultPath: string): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:select-log-file', defaultPath);
  },
  /** Reveal a file in the operating system's file manager. */
  showItemInFolder(file: string): void {
    ipcRenderer.send('muxus:show-item-in-folder', file);
  },
  /** Linux: installed programs ranked for a file of this name. */
  listLocalApplications(fileName: string): Promise<LocalOpenApplication[] | undefined> {
    return ipcRenderer.invoke('muxus:local-open:applications', fileName);
  },
  /** Pick a program with the native file picker (macOS and Linux). */
  chooseLocalProgram(): Promise<LocalProgramChoice | undefined> {
    return ipcRenderer.invoke('muxus:local-open:choose-program');
  },
  /** Start a private local copy of a remote file; resolves to its handle. */
  beginLocalCopy(name: string): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:local-open:begin', name);
  },
  writeLocalCopy(id: string, chunk: Uint8Array): Promise<boolean> {
    return ipcRenderer.invoke('muxus:local-open:write', id, chunk);
  },
  cancelLocalCopy(id: string): Promise<void> {
    return ipcRenderer.invoke('muxus:local-open:cancel', id);
  },
  /** Close the copy and open it with the chosen program. */
  openLocalCopy(id: string, target: LocalOpenTarget): Promise<LocalOpenResult> {
    return ipcRenderer.invoke('muxus:local-open:finish', id, target);
  },
  /** Ask where to save a download; resolves to its handle, or undefined when dismissed. */
  pickDownloadFile(name: string): Promise<string | undefined> {
    return ipcRenderer.invoke('muxus:download:pick', name);
  },
  writeDownload(id: string, chunk: Uint8Array): Promise<LocalOpenResult> {
    return ipcRenderer.invoke('muxus:download:write', id, chunk);
  },
  /** Put the complete download in place under the picked name. */
  finishDownload(id: string): Promise<LocalOpenResult> {
    return ipcRenderer.invoke('muxus:download:finish', id);
  },
  cancelDownload(id: string): Promise<void> {
    return ipcRenderer.invoke('muxus:download:cancel', id);
  },
  /** Open a file of this computer where it is, with the chosen program. */
  openLocalFile(file: string, target: LocalOpenTarget): Promise<LocalOpenResult> {
    return ipcRenderer.invoke('muxus:local-open:file', file, target);
  },
  /** Read an opened copy back in slices, starting at 0; an empty slice ends it. */
  readLocalCopy(id: string, offset: number): Promise<Uint8Array | undefined> {
    return ipcRenderer.invoke('muxus:local-open:read', id, offset);
  },
  /** Subscribe to programs saving new contents into opened copies; returns unsubscribe. */
  onLocalCopyChanged(callback: (change: LocalCopyChange) => void): () => void {
    const listener = (_event: unknown, change: LocalCopyChange): void => callback(change);
    ipcRenderer.on('muxus:local-open:changed', listener);
    return () => ipcRenderer.removeListener('muxus:local-open:changed', listener);
  },
  /** Read bookmark-only session data from the current Windows user's MobaXterm install. */
  readMobaXtermSessions(): Promise<MobaXtermSessionSource | undefined> {
    return ipcRenderer.invoke('muxus:read-mobaxterm-sessions');
  },
  /** List font families exposed by the operating system to Chromium. */
  listLocalFontFamilies,
  openWindow(launch: AppWindowLaunch): void {
    ipcRenderer.send('muxus:open-window', launch);
  },
  onCommandLineLaunch(callback: (launch: CommandLineLaunch) => void): () => void {
    commandLineLaunchListeners.add(callback);
    for (const launch of queuedCommandLineLaunches.splice(0)) callback(launch);
    return () => commandLineLaunchListeners.delete(callback);
  },
  getLinkHandlers(): Promise<LinkHandlerState | undefined> {
    return ipcRenderer.invoke('muxus:link-handlers:get');
  },
  registerLinkHandler(scheme: ConnectionLinkScheme): Promise<LinkHandlerRegistration | undefined> {
    return ipcRenderer.invoke('muxus:link-handlers:register', scheme);
  },
  /**
   * Set the route of a saved web page's session before a tab shows the page.
   * The session owns `forwardId` and stops it when its last view closes.
   */
  setWebPageRoute(route: WebPageRoute): Promise<WebPageSession | undefined> {
    return ipcRenderer.invoke('muxus:web:route', route);
  },
  /** The session of a page that is being shown, for another tab that joins it. */
  webPageSession(key: string): Promise<WebPageSession | undefined> {
    return ipcRenderer.invoke('muxus:web:session', key);
  },
  /** The chords of the app's own commands, which a page must not swallow. */
  setWebPageShortcuts(chords: string[]): void {
    void ipcRenderer.invoke('muxus:web:shortcuts', chords);
  },
  /** A chord of the app pressed while a page had the keyboard; returns unsubscribe. */
  onWebPageKey(callback: (key: WebPageKey) => void): () => void {
    const listener = (_event: unknown, value: unknown): void => {
      if (value && typeof value === 'object') callback(value as WebPageKey);
    };
    ipcRenderer.on('muxus:web:key', listener);
    return () => ipcRenderer.removeListener('muxus:web:key', listener);
  },
  /** A mouse button went down inside the embedded view with this id; returns unsubscribe. */
  onWebPagePress(callback: (viewId: number) => void): () => void {
    const listener = (_event: unknown, value: unknown): void => {
      if (typeof value === 'number') callback(value);
    };
    ipcRenderer.on('muxus:web:press', listener);
    return () => ipcRenderer.removeListener('muxus:web:press', listener);
  },
  /** Which browsers of this computer a page can be opened in. */
  webPageBrowsers(key: string): Promise<WebPageBrowsers> {
    return ipcRenderer.invoke('muxus:web:browsers', key);
  },
  /** Open a page in a browser of this computer, which then owns (and stops) `forwardId`. */
  openWebPageInBrowser(request: WebPageBrowserRequest): Promise<WebPageBrowserResult> {
    return ipcRenderer.invoke('muxus:web:open-browser', request);
  },
  kubusAvailable(): Promise<boolean> {
    return ipcRenderer.invoke('muxus:kubus:available');
  },
  openKubus(route: string): Promise<boolean> {
    return ipcRenderer.invoke('muxus:kubus:open', route);
  },
  /** Detach a tab only when the native cursor is outside every Muxus window. */
  detachTab(launch: Extract<AppWindowLaunch, { kind: 'tab-transfer' }>): Promise<boolean> {
    return ipcRenderer.invoke('muxus:detach-tab', launch);
  },
  setActiveWorkspace(
    workspaceId?: string,
    workspaceTitle?: string,
    clearReloadLaunch?: boolean,
  ): void {
    ipcRenderer.send(
      'muxus:active-workspace',
      workspaceId,
      workspaceTitle,
      clearReloadLaunch,
    );
  },
  focusWindow(): void {
    ipcRenderer.send('muxus:focus-window');
  },
  ...(alwaysOnTop !== undefined && {
    isAlwaysOnTop(): boolean {
      return alwaysOnTop === true;
    },
    setAlwaysOnTop(on: boolean): void {
      ipcRenderer.send('muxus:set-always-on-top', on);
    },
  }),
  // Settings window only: another window asked for a particular section.
  onSettingsTarget(callback: (target: { section?: string; item?: string }) => void): () => void {
    const listener = (_event: unknown, value: unknown): void => {
      if (!value || typeof value !== 'object') return;
      const { section, item } = value as Record<string, unknown>;
      callback({
        section: typeof section === 'string' ? section : undefined,
        item: typeof item === 'string' ? item : undefined,
      });
    };
    ipcRenderer.on('muxus:settings-target', listener);
    return () => ipcRenderer.removeListener('muxus:settings-target', listener);
  },
  // Fires when the user presses the OS close-window chord (Cmd/Ctrl+W).
  // Returns an unsubscribe. The renderer closes the focused terminal tab; it
  // never closes the window from this chord.
  onCloseTab(callback: () => void): () => void {
    const listener = (): void => callback();
    ipcRenderer.on('muxus:close-tab', listener);
    return () => ipcRenderer.removeListener('muxus:close-tab', listener);
  },
  // Fires on the tab-cycling chords (Ctrl+Tab, macOS Cmd+Shift+[/]);
  // backwards=true cycles left. Returns an unsubscribe.
  onCycleTab(callback: (backwards: boolean) => void): () => void {
    const listener = (_event: unknown, backwards: unknown): void => callback(backwards === true);
    ipcRenderer.on('muxus:cycle-tab', listener);
    return () => ipcRenderer.removeListener('muxus:cycle-tab', listener);
  },
  closeWindow(): void {
    ipcRenderer.send('muxus:close-window');
  },
  // While a window has files with unsaved edits, closing it asks its page first.
  setUnsavedFiles(unsaved: boolean): void {
    ipcRenderer.send('muxus:unsaved-files', unsaved === true);
  },
  /** Asked before the window closes, reloads or Muxus quits; the callback says whether that may happen. */
  onUnsavedFilesQuestion(callback: () => Promise<boolean>): () => void {
    const reply = (value: 'asking' | 'leave' | 'stay'): void => ipcRenderer.send('muxus:unsaved-files-reply', value);
    const listener = (): void => {
      reply('asking');
      void callback().then((leave) => reply(leave ? 'leave' : 'stay'), () => reply('stay'));
    };
    ipcRenderer.on('muxus:unsaved-files-question', listener);
    return () => ipcRenderer.removeListener('muxus:unsaved-files-question', listener);
  },
  /** Where a file dropped into the window lives on disk; empty when it is not a file on disk. */
  getPathForFile(file: File): string {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
});
