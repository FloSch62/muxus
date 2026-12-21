import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { useQueryClient } from '@tanstack/react-query';
import type { AppWindowLaunch } from '@muxus/shared';
import { setDebugLogging } from './api/logs.js';
import { putX11Settings, X11_STATUS_KEY } from './api/x11.js';
import { applyInterfaceZoom } from './interface-zoom.js';
import { themeForMode } from './appearance.js';
import { buildTheme } from './theme.js';
import { setTitleBarTheme } from './titlebar-overlay.js';
import { usePrefsStore } from './state/prefs.js';
import { useUiStore } from './state/ui.js';
import { AppShell } from './layout/AppShell.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { BackendStatusBanner } from './components/BackendStatusBanner.js';
import { UpdateNotification } from './components/UpdateNotification.js';
import { WindowDialPrompts } from './components/WindowDialPrompts.js';
import { ScriptsDialog } from './components/ScriptsDialog.js';
import { useDialogStore } from './state/dialogs.js';
import { useToastStore } from './state/toast.js';
import { useLocalCopiesStore } from './state/local-copies.js';
import { useFileTransfersStore } from './state/file-transfers.js';
import type { WorkspaceInitialSelection } from './workspace-persistence.js';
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
  loadSessionHistoryDialog,
  loadLogViewerDialog,
  loadCompareDialog,
  loadQuickLauncherDialog,
  loadWorkspaceDialog,
} from './lazy-features.js';

const HostEditorDialog = lazy(() =>
  loadHostEditorDialog().then((module) => ({ default: module.HostEditorDialog })),
);
const HostOrganizationDialog = lazy(() =>
  loadHostOrganizationDialog().then((module) => ({ default: module.HostOrganizationDialog })),
);
const HostBulkEditDialog = lazy(() =>
  loadHostBulkEditDialog().then((module) => ({ default: module.HostBulkEditDialog })),
);
const FolderDialog = lazy(() =>
  loadFolderDialog().then((module) => ({ default: module.FolderDialog })),
);
const SettingsDialog = lazy(() =>
  loadSettingsDialog().then((module) => ({ default: module.SettingsDialog })),
);
const PasswordVaultStartupUnlock = lazy(() =>
  import('./components/PasswordVaultStartupUnlock.js').then((module) => ({
    default: module.PasswordVaultStartupUnlock,
  })),
);
const DialogHost = lazy(() =>
  import('./components/DialogHost.js').then((module) => ({
    default: module.DialogHost,
  })),
);
const ToastHost = lazy(() =>
  import('./components/ToastHost.js').then((module) => ({
    default: module.ToastHost,
  })),
);
const SharedSessionsWindowDialog = lazy(() =>
  import('./components/SharedSessionsWindowDialog.js').then((module) => ({
    default: module.SharedSessionsWindowDialog,
  })),
);
const SharedSessionsSync = lazy(() =>
  import('./components/SharedSessionsSync.js').then((module) => ({
    default: module.SharedSessionsSync,
  })),
);
const LocalCopySync = lazy(() =>
  import('./components/LocalCopySync.js').then((module) => ({
    default: module.LocalCopySync,
  })),
);
const BackgroundTransferProgress = lazy(() =>
  import('./components/BackgroundTransferProgress.js').then((module) => ({
    default: module.BackgroundTransferProgress,
  })),
);
const CommandButtonMenu = lazy(() =>
  loadCommandButtonMenu().then((module) => ({ default: module.CommandButtonMenu })),
);
const CommandButtonsDialog = lazy(() =>
  loadCommandButtonsDialog().then((module) => ({ default: module.CommandButtonsDialog })),
);
const SendSecretMenu = lazy(() =>
  loadSendSecretMenu().then((module) => ({ default: module.SendSecretMenu })),
);
const ShortcutsDialog = lazy(() =>
  loadShortcutsDialog().then((module) => ({ default: module.ShortcutsDialog })),
);
const SessionHistoryDialog = lazy(() =>
  loadSessionHistoryDialog().then((module) => ({ default: module.SessionHistoryDialog })),
);
const LogViewerDialog = lazy(() =>
  loadLogViewerDialog().then((module) => ({ default: module.LogViewerDialog })),
);
const CompareDialog = lazy(() =>
  loadCompareDialog().then((module) => ({ default: module.CompareDialog })),
);
const QuickLauncherDialog = lazy(() =>
  loadQuickLauncherDialog().then((module) => ({ default: module.QuickLauncherDialog })),
);
const WorkspaceDialog = lazy(() =>
  loadWorkspaceDialog().then((module) => ({ default: module.WorkspaceDialog })),
);
const SftpWindow = lazy(() =>
  import('./layout/SftpWindow.js').then((module) => ({ default: module.SftpWindow })),
);
const SettingsWindow = lazy(() =>
  import('./layout/SettingsWindow.js').then((module) => ({ default: module.SettingsWindow })),
);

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
  const commandLineLaunch = window.muxusDesktop?.commandLineLaunch;
  const dialogOpen = useDialogStore((s) => s.queue.length > 0);
  const toastOpen = useToastStore((s) => !!s.toast);
  const localCopiesOpened = useLocalCopiesStore((s) => Object.keys(s.copies).length > 0);
  const transferring = useFileTransfersStore((s) => Object.keys(s.transfers).length > 0);
  const standaloneLaunch = launch?.kind === 'session' || launch?.kind === 'tab-transfer';
  const [startupReady, setStartupReady] = useState(standaloneLaunch);
  const [newWorkspaceId] = useState(() =>
    launch?.kind === 'workspace' && !launch.workspaceId
      ? (globalThis.crypto?.randomUUID?.() ??
        `workspace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)
      : undefined,
  );
  const [osTheme, setOsTheme] = useState<'light' | 'dark'>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  );
  const finishStartup = useCallback(() => setStartupReady(true), []);
  const appTheme = usePrefsStore((prefs) =>
    themeForMode(prefs, prefs.themeMode === 'os' ? osTheme : prefs.themeMode),
  );
  const theme = useMemo(() => buildTheme(appTheme), [appTheme]);
  const initialWorkspace: WorkspaceInitialSelection | undefined =
    standaloneLaunch
      ? { kind: 'blank' }
      : launch?.kind === 'workspace'
        ? launch.workspaceId
          ? { kind: 'open', id: launch.workspaceId }
          : { kind: 'new', id: newWorkspaceId!, name: launch.title }
        : commandLineLaunch?.kind === 'workspace'
          ? { kind: 'open-name', name: commandLineLaunch.name }
          : commandLineLaunch
            ? { kind: 'blank' }
            : undefined;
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
          <Suspense fallback={null}>
            <SftpWindow launch={launch} />
          </Suspense>
        ) : launch?.kind === 'settings' ? (
          <Suspense fallback={null}>
            <SettingsWindow launch={launch} />
          </Suspense>
        ) : (
          <AppShell persistWorkspace={startupReady} initialWorkspace={initialWorkspace} />
        )}
      </ErrorBoundary>
      <Suspense fallback={null}>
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
        {/* Its own boundary: loading Monaco must not hide the dialog it opens from. */}
        {compareSource ? (
          <Suspense fallback={null}>
            <CompareDialog key={compareId} source={compareSource} />
          </Suspense>
        ) : null}
        {quickLauncherOpen ? <QuickLauncherDialog /> : null}
        {workspacesOpen ? <WorkspaceDialog /> : null}
        {!launch || launch.kind === 'workspace' ? (
          <PasswordVaultStartupUnlock onReady={finishStartup} />
        ) : null}
        {dialogOpen ? <DialogHost /> : null}
        {toastOpen ? <ToastHost /> : null}
        {localCopiesOpened ? <LocalCopySync /> : null}
        {!launch || launch.kind === 'workspace' ? <SharedSessionsSync /> : null}
      </Suspense>
      {/* Its own boundary: a dialog or toast loading must not hide transfer progress. */}
      {transferring ? (
        <Suspense fallback={null}>
          <BackgroundTransferProgress />
        </Suspense>
      ) : null}
      <BackendStatusBanner />
      {!launch ? <UpdateNotification /> : null}
    </ThemeProvider>
  );
}
