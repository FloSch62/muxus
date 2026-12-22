import type { WorkspaceSummary } from '@muxus/shared';
import { confirmDiscardRemoteEditors } from './editor/remote-editor-registry.js';
import { confirmAction, promptForText } from './state/dialogs.js';
import { useTabsStore, type TerminalTab } from './state/tabs.js';
import { showErrorToast, showToast } from './state/toast.js';
import { useWorkspacesStore } from './state/workspaces.js';
import { focusActiveTabIfLost } from './tab-focus.js';
import { openAppWindow } from './window-management.js';
import {
  focusOpenWorkspace,
  nextWorkspaceName,
  openWorkspace,
  renameWorkspace,
  saveWorkspaceAs,
} from './workspace-persistence.js';

/** What the workspace dialog and the menu of the workspace name in the top bar have in common. */

export type WorkspaceNameAction =
  | { kind: 'save-as' }
  | { kind: 'new-window' }
  | { kind: 'rename'; id: string; previousName: string };

export const WORKSPACE_NAME_CONFIRM: Record<WorkspaceNameAction['kind'], string> = {
  'new-window': 'Create',
  'save-as': 'Save',
  rename: 'Rename',
};

/** The name offered for what the action makes or renames. */
export function suggestedWorkspaceName(action: WorkspaceNameAction): string {
  if (action.kind === 'rename') return action.previousName;
  const { activeName, workspaces } = useWorkspacesStore.getState();
  return action.kind === 'save-as' ? `${activeName} copy` : nextWorkspaceName(workspaces);
}

/** Carry the action out under a name. False when that failed, which a message then says. */
export async function nameWorkspace(action: WorkspaceNameAction, name: string): Promise<boolean> {
  try {
    if (action.kind === 'new-window') {
      openAppWindow({ kind: 'workspace', title: name });
      showToast('info', `Creating workspace “${name}” in a new window.`);
    } else if (action.kind === 'save-as') {
      await saveWorkspaceAs(name);
      showToast('success', `Saved workspace “${name}”.`);
    } else {
      await renameWorkspace(action.id, name);
      showToast('success', `Renamed workspace to “${name}”.`);
    }
    return true;
  } catch (error) {
    showErrorToast(error);
    return false;
  }
}

/** Ask for the name in a dialog of its own. */
export async function askWorkspaceName(action: WorkspaceNameAction): Promise<void> {
  const name = await promptForText({
    title:
      action.kind === 'rename'
        ? `Rename “${action.previousName}”`
        : action.kind === 'save-as'
          ? `Save a copy of “${useWorkspacesStore.getState().activeName}”`
          : 'New workspace',
    label: 'Workspace name',
    initialValue: suggestedWorkspaceName(action),
    confirmLabel: WORKSPACE_NAME_CONFIRM[action.kind],
  });
  focusActiveTabIfLost();
  if (name) await nameWorkspace(action, name);
}

/** The sessions that end when another workspace takes the place of these tabs. */
export function liveSessionCount(tabs: readonly TerminalTab[]): number {
  return tabs.filter((tab) => tab.profile && (tab.status === 'connected' || tab.status === 'connecting')).length;
}

export function endsSessions(count: number): string {
  return `This ends ${count} live or connecting session${count === 1 ? '' : 's'}.`;
}

/** Go to the window that shows the workspace. False when none does. */
export function showWorkspaceWindow(workspace: WorkspaceSummary): boolean {
  if (!focusOpenWorkspace(workspace.id)) return false;
  showToast('info', `Switched to the window showing “${workspace.name}”.`);
  return true;
}

/** Put the workspace in the place of what this window shows. False when it did not come to that. */
export async function openWorkspaceHere(id: string): Promise<boolean> {
  if (!(await confirmDiscardRemoteEditors(useTabsStore.getState().tabs.map((tab) => tab.id)))) return false;
  try {
    const workspace = await openWorkspace(id);
    showToast('success', `Opened workspace “${workspace.name}”.`);
    return true;
  } catch (error) {
    showErrorToast(error);
    return false;
  }
}

/** Open a workspace from outside the dialog, asking first when sessions would end. */
export async function switchWorkspace(workspace: WorkspaceSummary): Promise<void> {
  if (workspace.id === useWorkspacesStore.getState().activeId || showWorkspaceWindow(workspace)) return;
  const ending = liveSessionCount(useTabsStore.getState().tabs);
  const confirmed =
    ending === 0 ||
    (await confirmAction({
      title: `Open “${workspace.name}”?`,
      description: endsSessions(ending),
      confirmLabel: 'Open',
    }));
  if (confirmed) await openWorkspaceHere(workspace.id);
  focusActiveTabIfLost();
}
