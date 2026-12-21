import type { AppInfo } from '@muxus/shared';
import { isKeptTarget, wslWindowsPath } from '@muxus/shared';
import { apiFetch } from '../../api/http.js';
import { loadMonacoTextEditor, loadRemoteEditorWorkspace } from '../../lazy-features.js';
import type { EditorPosition } from '../../editor-tabs.js';
import { keptTerminalCwd, tabServer } from '../../rex-sessions.js';
import { showToast } from '../../state/toast.js';
import { useTabsStore } from '../../state/tabs.js';
import { resolveTerminalFilePath, wslTerminalFilePath } from '../../terminal/file-links.js';

export async function openLinkedTerminalFile(tabId: string, candidate: string, position?: EditorPosition): Promise<void> {
  const tab = useTabsStore.getState().tabs.find((entry) => entry.id === tabId);
  const profile = tab?.profile;
  if (!tab || !profile || (profile.kind !== 'local' && profile.kind !== 'ssh')) return;

  const local = profile.kind === 'local';
  if (!local && tab.sftpAvailable === false) {
    showToast('warning', 'SFTP is disabled for this host, so remote files cannot be edited.');
    return;
  }
  if (!local && !tab.connId) {
    showToast('warning', 'Reconnect the SSH session before opening a remote file.');
    return;
  }

  // A program in WSL prints the distribution's paths; the files are opened by the Windows ones.
  const wsl = local ? tab.wsl : undefined;
  const source = local ? 'local' : 'posix';
  // tmux tells of a pane's folder up to a second after the shell moved, and a
  // name printed since then belongs to the new one: its server is asked below.
  const known = tabServer(tab) === 'tmux' ? undefined : tab.terminalCwd;
  let path = wsl
    ? wslTerminalFilePath(candidate, known, wsl)
    : resolveTerminalFilePath(candidate, known, undefined, source);
  if (!path) {
    const where = local ? 'local' : 'remote';
    const home = candidate.startsWith('~/');
    try {
      if (home) {
        const directory = local
          ? (await apiFetch<AppInfo>('/api/app/info')).homeDir
          : (await apiFetch<{ path: string }>(`/api/sftp/${tab.connId}/home`)).path;
        path = resolveTerminalFilePath(candidate, tab.terminalCwd, directory, source);
      } else if (isKeptTarget(profile.environment)) {
        // What the tab was last told serves where the server has no answer.
        const cwd = await keptTerminalCwd(tab);
        path = wsl
          ? wslTerminalFilePath(candidate, cwd ? wslWindowsPath(cwd, wsl.distribution) : tab.terminalCwd, wsl)
          : resolveTerminalFilePath(candidate, cwd ?? tab.terminalCwd, undefined, source);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      showToast('warning', `Could not resolve the ${where} ${home ? 'home' : 'working'} directory. ${reason}`);
      return;
    }
    const current = useTabsStore.getState().tabs.find((entry) => entry.id === tabId);
    if (
      current?.profile?.kind !== profile.kind ||
      current.connId !== tab.connId ||
      current.terminalId !== tab.terminalId
    ) return;
    if (!path) {
      showToast('warning', `The ${where} working directory is unavailable. Click an absolute path instead.`);
      return;
    }
  }

  // Start both lazy chunks together; the editor still stays out of the
  // terminal bundle and is loaded only after an explicit file-open gesture.
  void Promise.all([loadRemoteEditorWorkspace(), loadMonacoTextEditor()]).catch(() => undefined);
  useTabsStore.getState().openEditor(tabId, path, false, position);
}
