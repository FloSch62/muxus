import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { useQueryClient } from '@tanstack/react-query';
import type { AppWindowLaunch } from '@muxus/shared';
import { setDebugLogging } from './api/logs.js';
import { putX11Settings, X11_STATUS_KEY } from './api/x11.js';
import { applyInterfaceZoom } from './interface-zoom.js';
import { themeForMode } from './appearance.js';
import { buildTheme } from './theme.js';
import { dimsTitleBar, setTitleBarTheme } from './titlebar-overlay.js';
import { usePrefsStore } from './state/prefs.js';
import { useUiStore } from './state/ui.js';
import { AppShell } from './layout/AppShell.js';
import { BackdropFade } from './components/BackdropFade.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { BackendStatusBanner } from './components/BackendStatusBanner.js';
import { UpdateNotification } from './components/UpdateNotification.js';
import { PasswordVaultStartup } from './components/PasswordVaultStartup.js';
import { WindowDialPrompts } from './components/WindowDialPrompts.js';
import { ScriptsDialog } from './components/ScriptsDialog.js';
import { useDialogStore } from './state/dialogs.js';
import { useToastStore } from './state/toast.js';
import { useLocalCopiesStore } from './state/local-copies.js';
import { useFileTransfersStore } from './state/file-transfers.js';
import { startupSelection } from './startup.js';
import { whenIdle } from './when-idle.js';
import {
  loadHostEditorDialog,
  loadFolderDialog,
  loadHostOrganizationDialog,
  loadHostBulkEditDialog,
  loadCommandButtonMenu,
  loadSendSecretMenu,
  loadCommandButtonsDialog,
  loadSettingsDialog,
  loadShortcutsDialog,
  loadSidebarMenus,
  loadSessionHistoryDialog,
  loadLogViewerDialog,
  loadCompareDialog,
  loadQuickLauncherDialog,
  loadWorkspaceDialog,
} from './lazy-features.js';
import { lazyReady, remembering } from './lazy-ready.js';

const HostEditorDialog = lazyReady(loadHostEditorDialog, (module) => module.HostEditorDialog);
const HostOrganizationDialog = lazyReady(loadHostOrganizationDialog, (module) => module.HostOrganizationDialog);
const HostBulkEditDialog = lazyReady(loadHostBulkEditDialog, (module) => module.HostBulkEditDialog);
const FolderDialog = lazyReady(loadFolderDialog, (module) => module.FolderDialog);
const SettingsDialog = lazyReady(loadSettingsDialog, (module) => module.SettingsDialog);
const DialogHost = lazyReady(
  remembering(() => import('./components/DialogHost.js')),
  (module) => module.DialogHost,
);
const ToastHost = lazyReady(
  remembering(() => import('./components/ToastHost.js')),
  (module) => module.ToastHost,
);
const SharedSessionsWindowDialog = lazyReady(
  remembering(() => import('./components/SharedSessionsWindowDialog.js')),
  (module) => module.SharedSessionsWindowDialog,
);
const SharedSessionsSync = lazyReady(
  remembering(() => import('./components/SharedSessionsSync.js')),
  (module) => module.SharedSessionsSync,
);
const LocalCopySync = lazyReady(
  remembering(() => import('./components/LocalCopySync.js')),
  (module) => module.LocalCopySync,
);
const BackgroundTransferProgress = lazyReady(
  remembering(() => import('./components/BackgroundTransferProgress.js')),
  (module) => module.BackgroundTransferProgress,
);
const CommandButtonMenu = lazyReady(loadCommandButtonMenu, (module) => module.CommandButtonMenu);
const CommandButtonsDialog = lazyReady(loadCommandButtonsDialog, (module) => module.CommandButtonsDialog);
const SendSecretMenu = lazyReady(loadSendSecretMenu, (module) => module.SendSecretMenu);
const ShortcutsDialog = lazyReady(loadShortcutsDialog, (module) => module.ShortcutsDialog);
const SessionHistoryDialog = lazyReady(loadSessionHistoryDialog, (module) => module.SessionHistoryDialog);
const LogViewerDialog = lazyReady(loadLogViewerDialog, (module) => module.LogViewerDialog);
const CompareDialog = lazyReady(loadCompareDialog, (module) => module.CompareDialog);
const QuickLauncherDialog = lazyReady(loadQuickLauncherDialog, (module) => module.QuickLauncherDialog);
const WorkspaceDialog = lazyReady(loadWorkspaceDialog, (module) => module.WorkspaceDialog);
const SftpWindow = lazyReady(
  remembering(() => import('./layout/SftpWindow.js')),
  (module) => module.SftpWindow,
);
const SettingsWindow = lazyReady(
  remembering(() => import('./layout/SettingsWindow.js')),
  (module) => module.SettingsWindow,
);

const themeOptions = {
  instantOverlays: !!window.muxusDesktop,
  backdropTransition: dimsTitleBar ? BackdropFade : undefined,
};
/** How long after startup to preload common actions where the browser does not say when it is idle. */
const ACTION_PRELOAD_DELAY_MS = 1000;

export default function App({ launch }: { launch?: AppWindowLaunch }) {
  const interfaceZoom = usePrefsStore((s) => s.interfaceZoom);
  const debugMode = usePrefsStore((s) => s.debugMode);
  const x11Enabled = usePrefsStore((s) => s.x11Enabled);
  const x11ForwardByDefault = usePrefsStore((s) => s.x11ForwardByDefault);
  const x11ClipboardSharing = usePrefsStore((s) => s.x11ClipboardSharing);
  const queryClient = useQueryClient();
  const hostEditorOpen = useUiStore((s) => !!s.hostEditor);
  const hostOrganizerOpen = useUiStore((s) => !!s.hostOrganizer);
  const hostBulkEditorOpen = useUiStore((s) => !!s.hostBulkEditor);
  const folderDialogOpen = useUiStore((s) => !!s.folderDialog);
  const sharedSessionsDialogOpen = useUiStore((s) => !!s.sharedSessionsDialog);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const commandButtonMenuOpen = useUiStore((s) => s.commandButtonMenuOpen);
  const commandButtonsOpen = useUiStore((s) => s.commandButtonsOpen);
  const scriptsDialog = useUiStore((s) => s.scriptsDialog);
  const sendSecretMenuOpen = useUiStore((s) => s.sendSecretMenuOpen);
  const shortcutsOpen = useUiStore((s) => s.shortcutsOpen);
  const historyOpen = useUiStore((s) => s.historyOpen);
  const logViewerOpen = useUiStore((s) => s.logViewerOpen);
  const compareSource = useUiStore((s) => s.compareSource);
  const compareId = useUiStore((s) => s.compareId);
  const quickLauncherOpen = useUiStore((s) => s.quickLauncherOpen);
  const workspacesOpen = useUiStore((s) => s.workspacesOpen);
  const dialogOpen = useDialogStore((s) => s.queue.length > 0);
  const toastOpen = useToastStore((s) => !!s.toast);
  const localCopiesOpened = useLocalCopiesStore((s) => Object.keys(s.copies).length > 0);
  const transferring = useFileTransfersStore((s) => Object.keys(s.transfers).length > 0);
  const standaloneLaunch = launch?.kind === 'session' || launch?.kind === 'tab-transfer';
  const [startupReady, setStartupReady] = useState(standaloneLaunch);
  const [initialWorkspace] = useState(() => startupSelection(launch));
  const [osTheme, setOsTheme] = useState<'light' | 'dark'>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  );
  const finishStartup = useCallback(() => setStartupReady(true), []);
  const hasLauncher = launch?.kind !== 'sftp' && launch?.kind !== 'settings';
  useEffect(() => {
    if (!startupReady || !hasLauncher) return undefined;
    // A shortcut opens the launcher, and whoever pressed it types on at once.
    // Loading it only then would let the first keys through to the terminal.
    return whenIdle(() => {
      void loadQuickLauncherDialog().catch(() => undefined);
      // A keyboard shortcut or a right-click can arrive without a prior hover.
      if (window.muxusDesktop) {
        void loadSidebarMenus().catch(() => undefined);
        void loadShortcutsDialog().catch(() => undefined);
      }
    }, ACTION_PRELOAD_DELAY_MS);
  }, [startupReady, hasLauncher]);
  const appTheme = usePrefsStore((prefs) =>
    themeForMode(prefs, prefs.themeMode === 'os' ? osTheme : prefs.themeMode),
  );
  const theme = useMemo(() => buildTheme(appTheme, themeOptions), [appTheme]);
  useLayoutEffect(() => {
    // Keep the desktop app's native window controls in sync with the theme.
    setTitleBarTheme(appTheme);
  }, [appTheme]);
  useLayoutEffect(() => {
    applyInterfaceZoom(interfaceZoom);
  }, [interfaceZoom]);
  useEffect(() => {
    // The debug pref lives client-side; tell the server its log level on boot
    // and on every toggle. Failures are ignored — the pref re-syncs next time.
    void setDebugLogging(debugMode).catch(() => undefined);
  }, [debugMode]);
  useEffect(() => {
    // Same for the X11 settings; unset switches keep the server's platform default.
    void putX11Settings({
      ...(x11Enabled === null ? {} : { enabled: x11Enabled }),
      ...(x11ForwardByDefault === null ? {} : { forwardByDefault: x11ForwardByDefault }),
      clipboard: x11ClipboardSharing,
    })
      .then((status) => queryClient.setQueryData(X11_STATUS_KEY, status))
      .catch(() => undefined);
  }, [x11Enabled, x11ForwardByDefault, x11ClipboardSharing, queryClient]);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setOsTheme(e.matches ? 'dark' : 'light');
    setOsTheme(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ErrorBoundary label="Muxus">
        {launch?.kind === 'sftp' ? (
          <SftpWindow launch={launch} />
        ) : launch?.kind === 'settings' ? (
          <SettingsWindow launch={launch} />
        ) : (
          <AppShell persistWorkspace={startupReady} initialWorkspace={initialWorkspace} />
        )}
      </ErrorBoundary>
      {hostEditorOpen ? <HostEditorDialog /> : null}
      <WindowDialPrompts />
      {hostOrganizerOpen ? <HostOrganizationDialog /> : null}
      {hostBulkEditorOpen ? <HostBulkEditDialog /> : null}
      {folderDialogOpen ? <FolderDialog /> : null}
      {sharedSessionsDialogOpen ? <SharedSessionsWindowDialog /> : null}
      {settingsOpen ? <SettingsDialog /> : null}
      {commandButtonMenuOpen ? <CommandButtonMenu /> : null}
      {commandButtonsOpen ? <CommandButtonsDialog /> : null}
      {scriptsDialog ? <ScriptsDialog /> : null}
      {sendSecretMenuOpen ? <SendSecretMenu /> : null}
      {shortcutsOpen ? <ShortcutsDialog /> : null}
      {historyOpen ? <SessionHistoryDialog /> : null}
      {logViewerOpen ? <LogViewerDialog /> : null}
      {compareSource ? <CompareDialog key={compareId} source={compareSource} /> : null}
      {quickLauncherOpen ? <QuickLauncherDialog /> : null}
      {workspacesOpen ? <WorkspaceDialog /> : null}
      {dialogOpen ? <DialogHost /> : null}
      {toastOpen ? <ToastHost /> : null}
      {localCopiesOpened ? <LocalCopySync /> : null}
      {!launch || launch.kind === 'workspace' ? <SharedSessionsSync /> : null}
      {!launch || launch.kind === 'workspace' ? <PasswordVaultStartup onReady={finishStartup} /> : null}
      {transferring ? <BackgroundTransferProgress /> : null}
      <BackendStatusBanner />
      {!launch ? <UpdateNotification /> : null}
    </ThemeProvider>
  );
}
