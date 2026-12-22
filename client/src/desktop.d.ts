import type {
  AppInfo,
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
  UpdateCheckResult,
  WebPageBrowserRequest,
  WebPageBrowserResult,
  WebPageBrowsers,
  WebPageKey,
  WebPageRoute,
  WebPageSession,
} from '@muxus/shared';

type DesktopClipboardContent =
  | { kind: 'text'; text: string }
  | { kind: 'image'; png: Uint8Array<ArrayBuffer> }
  | { kind: 'empty' };

declare global {
  /** Bridge exposed by the Electron preload (absent in regular browsers). */
  interface Window {
    muxusDesktop?: {
      /** Electron's process.platform ('linux', 'win32', 'darwin', …). */
      platform: string;
      /** Per-run backend credential delivered over the isolated preload bridge. */
      authToken: string;
      /** One-shot payload describing the content of a secondary app window. */
      windowLaunch?: AppWindowLaunch;
      /** One-shot host, folder, or workspace target supplied to the executable. */
      commandLineLaunch?: CommandLineLaunch;
      stateStorage: {
        getItem(name: string): string | null;
        setItem(name: string, value: string): void;
        removeItem(name: string): void;
        /** Subscribe to items another window saved or removed; returns unsubscribe. */
        onChange(callback: (name: string) => void): () => void;
      };
      setTitleBarOverlay(options: { color: string; symbolColor: string; height: number }): void;
      /**
       * Set the route of a saved web page's session before a tab shows the
       * page: through `proxy` (a SOCKS5 forward on an SSH gateway) when set.
       * The session owns `forwardId` and stops it when its last view closes.
       * Undefined when the route was refused.
       */
      setWebPageRoute?(route: WebPageRoute): Promise<WebPageSession | undefined>;
      /** The session of a page that is being shown, for another tab that joins it. */
      webPageSession?(key: string): Promise<WebPageSession | undefined>;
      /** The chords of the app's own commands, which a page must not swallow. */
      setWebPageShortcuts?(chords: string[]): void;
      /** A chord of the app pressed while a page had the keyboard; returns unsubscribe. */
      onWebPageKey?(callback: (key: WebPageKey) => void): () => void;
      /** A mouse button went down inside the embedded view with this id; returns unsubscribe. */
      onWebPagePress?(callback: (viewId: number) => void): () => void;
      /** Which browsers of this computer a page can be opened in. */
      webPageBrowsers?(key: string): Promise<WebPageBrowsers>;
      /** Open a page in a browser of this computer, which then owns (and stops) `forwardId`. */
      openWebPageInBrowser?(request: WebPageBrowserRequest): Promise<WebPageBrowserResult>;
      /** Scale the whole window natively (the interface zoom preference). */
      setZoomFactor(factor: number): void;
      getAppInfo(): Promise<AppInfo | undefined>;
      checkForUpdate(options?: { force?: boolean }): Promise<UpdateCheckResult>;
      /** In-app update state; `disabled` builds fall back to checkForUpdate. */
      getUpdateState(): Promise<DesktopUpdateState | undefined>;
      checkForUpdates(): Promise<DesktopUpdateState | undefined>;
      /** Store installations only: open the Muxus page in Microsoft Store. */
      openStore(): Promise<void>;
      downloadUpdate(): Promise<DesktopUpdateState | undefined>;
      /**
       * Restart into a downloaded update, or start a Store update. False when that
       * failed, undefined when the person kept a file with unsaved edits instead.
       */
      installUpdate(): Promise<boolean | undefined>;
      /** Turn background update checks on or off (the "Notify me" preference). */
      setAutomaticUpdateChecks(enabled: boolean): void;
      onUpdateState(callback: (state: DesktopUpdateState) => void): () => void;
      /** Capture OS clipboard text or a validated PNG in one main-process snapshot. */
      readClipboardContent(): Promise<DesktopClipboardContent | undefined>;
      /** Whether the clipboard holds a picture and no text, so a paste would bring the picture. */
      clipboardHoldsOnlyImage?(): Promise<boolean>;
      /** Choose an SSH private key with the operating system's file picker. */
      selectPrivateKey(): Promise<string | undefined>;
      /** Pick a KeePass database, its key file, or a password store folder. */
      selectPasswordManagerFile?(target: 'database' | 'key-file' | 'store'): Promise<string | undefined>;
      /** Pick a PEM file for gNMI TLS: a CA bundle, a client certificate or its key. */
      selectCertificateFile?(kind: 'ca' | 'cert' | 'key'): Promise<string | undefined>;
      /** Pick the file of a shared session list, such as one on a shared drive. */
      selectSharedSessionsFile?(): Promise<string | undefined>;
      /** Choose where a session log file goes, starting from `defaultPath`. */
      selectLogFile(defaultPath: string): Promise<string | undefined>;
      /** Reveal a file in the operating system's file manager. */
      showItemInFolder(file: string): void;
      /** Linux: installed programs ranked for a file of this name. */
      listLocalApplications?(fileName: string): Promise<LocalOpenApplication[] | undefined>;
      /** Pick a program with the native file picker (macOS and Linux). */
      chooseLocalProgram?(): Promise<LocalProgramChoice | undefined>;
      /** Start a private local copy of a remote file; resolves to its handle. */
      beginLocalCopy?(name: string): Promise<string | undefined>;
      /** Append the next chunk; false when the copy is gone or the chunk was refused. */
      writeLocalCopy?(id: string, chunk: Uint8Array): Promise<boolean>;
      cancelLocalCopy?(id: string): Promise<void>;
      /** Close the copy and open it with the chosen program. */
      openLocalCopy?(id: string, target: LocalOpenTarget): Promise<LocalOpenResult>;
      /**
       * Ask where to save a download named `name`; resolves to its handle, or
       * undefined when the dialog is dismissed. A file of the picked name stays
       * as it is until `finishDownload`.
       */
      pickDownloadFile?(name: string): Promise<string | undefined>;
      /** Append the next chunk of a picked download. */
      writeDownload?(id: string, chunk: Uint8Array): Promise<LocalOpenResult>;
      /** Every byte has arrived: put the file in place under the picked name. */
      finishDownload?(id: string): Promise<LocalOpenResult>;
      /** Drop a picked download and what it received. */
      cancelDownload?(id: string): Promise<void>;
      /** Open a file of this computer where it is, with the chosen program. */
      openLocalFile?(file: string, target: LocalOpenTarget): Promise<LocalOpenResult>;
      /** Read an opened copy back in slices, starting at 0; an empty slice ends it. */
      readLocalCopy?(id: string, offset: number): Promise<Uint8Array | undefined>;
      /** Subscribe to programs saving new contents into opened copies; returns unsubscribe. */
      onLocalCopyChanged?(callback: (change: LocalCopyChange) => void): () => void;
      /** Read bookmark-only sessions from the current Windows user's MobaXterm install. */
      readMobaXtermSessions(): Promise<MobaXtermSessionSource | undefined>;
      /** List font families installed for the current operating-system user. */
      listLocalFontFamilies(): Promise<string[] | undefined>;
      /** Open a secondary native application window. */
      openWindow(launch: AppWindowLaunch): void;
      /** Subscribe to launch targets forwarded by later executable invocations. */
      onCommandLineLaunch(callback: (launch: CommandLineLaunch) => void): () => void;
      /** Whether ssh:// and telnet:// links open in Muxus; undefined where unsupported. */
      getLinkHandlers?(): Promise<LinkHandlerState | undefined>;
      /** Make Muxus the system handler for one link scheme. */
      registerLinkHandler?(scheme: ConnectionLinkScheme): Promise<LinkHandlerRegistration | undefined>;
      /** Whether the Kubus desktop app is registered for kubus:// links. */
      kubusAvailable?(): Promise<boolean>;
      /** Open an in-app Kubus route, such as `/r/core/v1/pods?sel=…`, through its kubus:// link. */
      openKubus?(route: string): Promise<boolean>;
      /** Open a tab-transfer window when the native cursor is outside every app window. */
      detachTab(
        launch: Extract<AppWindowLaunch, { kind: 'tab-transfer' }>,
      ): Promise<boolean>;
      /** Register the saved workspace currently owned by this native window. */
      setActiveWorkspace(
        workspaceId?: string,
        workspaceTitle?: string,
        clearReloadLaunch?: boolean,
      ): void;
      /** Bring this native window to the foreground. */
      focusWindow(): void;
      /** Whether this window stays above other programs. Absent where the system does not allow it (Wayland). */
      isAlwaysOnTop?(): boolean;
      /** Keep this window above other programs until it closes; absent like `isAlwaysOnTop`. */
      setAlwaysOnTop?(on: boolean): void;
      /** Settings window: subscribe to sections other windows ask it to show; returns unsubscribe. */
      onSettingsTarget(callback: (target: { section?: string; item?: string }) => void): () => void;
      /** Subscribe to the OS close-window chord (Cmd/Ctrl+W); returns unsubscribe. */
      onCloseTab(callback: () => void): () => void;
      /** Subscribe to the tab-cycling chords (Ctrl+Tab & friends); backwards=true cycles left. */
      onCycleTab(callback: (backwards: boolean) => void): () => void;
      /** Close this window (the main window when no terminal tab is open). */
      closeWindow(): void;
      /** Whether this window has files with unsaved edits, which it then asks about before it closes. */
      setUnsavedFiles?(unsaved: boolean): void;
      /** Subscribe to that question; the callback resolves to whether the window may go. Returns unsubscribe. */
      onUnsavedFilesQuestion?(callback: () => Promise<boolean>): () => void;
      /** Where a file dropped into the window lives on disk; empty when it is not a file on disk. */
      getPathForFile?(file: File): string;
    };
  }
}

export {};
