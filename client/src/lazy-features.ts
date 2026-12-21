import { remembering } from './lazy-ready.js';

/** Statically analyzable feature loaders shared by React.lazy and intent preloads. */
export const loadHostEditorDialog = () => import('./components/HostEditorDialog.js');
export const loadHostOrganizationDialog = () => import('./components/HostOrganizationDialog.js');
export const loadHostBulkEditDialog = () => import('./components/HostBulkEditDialog.js');
export const loadFolderDialog = () => import('./components/sidebar/FolderDialog.js');
/** Sidebar surfaces that only exist once the user right-clicks or launches. */
export const loadSidebarMenus = () => import('./components/sidebar/SidebarMenus.js');
export const loadSettingsDialog = () => import('./components/SettingsDialog.js');
export const loadCommandButtonMenu = () => import('./components/CommandButtonMenu.js');
export const loadCommandButtonsDialog = () => import('./components/CommandButtonsDialog.js');
export const loadSendSecretMenu = () => import('./components/SendSecretMenu.js');
export const loadShortcutsDialog = () => import('./components/ShortcutsDialog.js');
export const loadSessionHistoryDialog = () => import('./components/SessionHistoryDialog.js');
export const loadLogViewerDialog = () => import('./components/LogViewerDialog.js');
export const loadCompareDialog = () => import('./components/CompareDialog.js');
export const loadQuickLauncherDialog = () => import('./components/QuickLauncherDialog.js');
export const loadWorkspaceDialog = () => import('./components/WorkspaceDialog.js');
export const loadSourceControlPanel = () => import('./components/SourceControlPanel.js');
export const loadForwardingPanel = () => import('./components/ForwardingPanel.js');
export const loadEnvironmentsPanel = () => import('./components/environments/EnvironmentsPanel.js');
export const loadSftpPanel = () => import('./components/SftpPanel.js');
// The editor is loaded ahead of the first file: both remember, so that it opens without a fallback.
export const loadRemoteEditorWorkspace = remembering(() => import('./components/RemoteEditorWorkspace.js'));
// Loaded ahead of restored terminals, for the same reason.
export const loadTerminalViewImpl = remembering(() => import('./components/TerminalViewImpl.js'));
export const loadWebglAddon = () => import('@xterm/addon-webgl');
export const loadMonacoTextEditor = remembering(() => import('./components/MonacoTextEditor.js'));
export const loadGitDiffView = () => import('./components/GitDiffView.js');
export const loadRemoteDesktopViewImpl = () => import('./components/RemoteDesktopViewImpl.js');
export const loadManagementViewImpl = () => import('./components/ManagementViewImpl.js');
export const loadHostMonitorViewImpl = () => import('./components/HostMonitorViewImpl.js');
export const loadHostsViewImpl = () => import('./components/hosts/HostsViewImpl.js');
