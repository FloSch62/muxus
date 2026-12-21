import type { QueryClient } from '@tanstack/react-query';
import type { AppWindowLaunch, WorkspaceNode, WorkspaceRecord } from '@muxus/shared';
import { folderSettingsQuery } from './api/folder-settings.js';
import { passwordVaultStatusQuery } from './api/password-vault-queries.js';
import { savedHostProfilesQuery, sshConfigQuery } from './api/queries.js';
import { loadTerminalFonts } from './components/terminal/terminal-fonts.js';
import { loadTerminalViewImpl, loadWebglAddon } from './lazy-features.js';
import { terminalFontStack, usePrefsStore } from './state/prefs.js';
import { preloadStartupWorkspace, type WorkspaceInitialSelection } from './workspace-persistence.js';

/** The workspace a window opens with; undefined for the startup or the latest one. */
export function startupSelection(launch: AppWindowLaunch | undefined): WorkspaceInitialSelection | undefined {
  if (launch?.kind === 'session' || launch?.kind === 'tab-transfer') return { kind: 'blank' };
  if (launch?.kind === 'workspace') {
    if (launch.workspaceId) return { kind: 'open', id: launch.workspaceId };
    const id =
      globalThis.crypto?.randomUUID?.() ??
      `workspace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return { kind: 'new', id, name: launch.title };
  }
  const commandLineLaunch = window.muxusDesktop?.commandLineLaunch;
  if (commandLineLaunch?.kind === 'workspace') return { kind: 'open-name', name: commandLineLaunch.name };
  return commandLineLaunch ? { kind: 'blank' } : undefined;
}

function holdsTerminal(node: WorkspaceNode | null): boolean {
  if (!node) return false;
  if (node.type === 'split') return node.children.some(holdsTerminal);
  return node.tabs.some(
    (tab) =>
      tab.kind === 'terminal' &&
      !tab.tool &&
      ['local', 'ssh', 'telnet', 'serial'].includes(tab.profile.kind),
  );
}

/** Fetch the terminal's code before the terminals are there: a tab shown without it starts as a placeholder. */
async function loadTerminalCode(workspace: WorkspaceRecord | null): Promise<void> {
  if (!workspace || !holdsTerminal(workspace.layout.root)) return;
  const { webglRenderer, monoFontSize, fontFamily } = usePrefsStore.getState();
  if (webglRenderer) void loadWebglAddon().catch(() => undefined);
  void loadTerminalFonts(monoFontSize, terminalFontStack(fontFamily)).catch(() => undefined);
  // Code that cannot be loaded is reported where the terminals ask for it again.
  await loadTerminalViewImpl().catch(() => undefined);
}

/** The answers usually beat the page's own code; the window does not stay blank for late ones. */
const FIRST_QUERIES_WAIT_MS = 50;

/**
 * Ask for what a restored window needs before it renders for the first time:
 * the server answers while React is still at work. The restore itself keeps
 * waiting for the password vault. Settles when the window should render: with
 * its hosts, instead of an empty list first, if they are there in time.
 */
export function preloadStartup(queryClient: QueryClient, launch: AppWindowLaunch | undefined): Promise<void> {
  if (launch && launch.kind !== 'workspace') return Promise.resolve();
  // What the first render reads: the gate of the restore, and the host list.
  const first = Promise.all([
    queryClient.prefetchQuery(passwordVaultStatusQuery),
    queryClient.prefetchQuery(sshConfigQuery),
    queryClient.prefetchQuery(savedHostProfilesQuery),
    queryClient.prefetchQuery(folderSettingsQuery),
  ]);
  const selection = startupSelection(launch);
  if (selection?.kind !== 'new') preloadStartupWorkspace(selection, loadTerminalCode);
  return Promise.race([
    first.then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, FIRST_QUERIES_WAIT_MS)),
  ]);
}
