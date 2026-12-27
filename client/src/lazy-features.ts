import { remembering } from './lazy-ready.js';

/**
 * Statically analyzable feature loaders shared by lazyReady and intent preloads.
 * They remember, so that what was loaded ahead is shown at once.
 */
export const loadHostEditorDialog = remembering(() => import('./components/HostEditorDialog.js'));
export const loadHostOrganizationDialog = remembering(() => import('./components/HostOrganizationDialog.js'));
export const loadHostBulkEditDialog = remembering(() => import('./components/HostBulkEditDialog.js'));
export const loadFolderDialog = remembering(() => import('./components/sidebar/FolderDialog.js'));
/** Sidebar surfaces that only exist once the user right-clicks or launches. */
export const loadSidebarMenus = remembering(() => import('./components/sidebar/SidebarMenus.js'));
export const loadSettingsDialog = remembering(() => import('./components/SettingsDialog.js'));
export const loadCommandButtonMenu = remembering(() => import('./components/CommandButtonMenu.js'));
export const loadCommandButtonsDialog = remembering(() => import('./components/CommandButtonsDialog.js'));
export const loadSendSecretMenu = remembering(() => import('./components/SendSecretMenu.js'));
export const loadShortcutsDialog = remembering(() => import('./components/ShortcutsDialog.js'));
export const loadSessionHistoryDialog = remembering(() => import('./components/SessionHistoryDialog.js'));
export const loadLogViewerDialog = remembering(() => import('./components/LogViewerDialog.js'));
export const loadCompareDialog = remembering(() => import('./components/CompareDialog.js'));
export const loadQuickLauncherDialog = remembering(() => import('./components/QuickLauncherDialog.js'));
export const loadWorkspaceDialog = remembering(() => import('./components/WorkspaceDialog.js'));
export const loadSourceControlPanel = remembering(() => import('./components/SourceControlPanel.js'));
export const loadForwardingPanel = remembering(() => import('./components/ForwardingPanel.js'));
export const loadEnvironmentsPanel = remembering(() => import('./components/environments/EnvironmentsPanel.js'));
export const loadSftpPanel = remembering(() => import('./components/SftpPanel.js'));
// The editor is loaded ahead of the first file.
export const loadRemoteEditorWorkspace = remembering(() => import('./components/RemoteEditorWorkspace.js'));
// Loaded ahead of restored terminals.
export const loadTerminalViewImpl = remembering(() => import('./components/TerminalViewImpl.js'));
export const loadWebglAddon = () => import('@xterm/addon-webgl');
export const loadMonacoTextEditor = remembering(() => import('./components/MonacoTextEditor.js'));
export const loadMonacoDiffEditor = remembering(() => import('./components/MonacoDiffEditor.js'));
export const loadRemoteDesktopViewImpl = remembering(() => import('./components/RemoteDesktopViewImpl.js'));
export const loadManagementViewImpl = remembering(() => import('./components/ManagementViewImpl.js'));
export const loadHostMonitorViewImpl = remembering(() => import('./components/HostMonitorViewImpl.js'));
export const loadHostsViewImpl = remembering(() => import('./components/hosts/HostsViewImpl.js'));
