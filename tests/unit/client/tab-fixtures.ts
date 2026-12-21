import { resetTabs } from './reset-tabs.js';
import { beforeEach } from 'vitest';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useUiStore } from '../../../client/src/state/ui.js';

/** Let the close flow run up to the point where it raises its dialog. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Answer the dialog the way a click on Confirm/Cancel would. */
export const answerDialog = async (confirmed: boolean) => {
  useDialogStore.getState().resolveHead(confirmed);
  await settle();
};

beforeEach(() => {
  resetTabs();
  usePrefsStore.setState({
    confirmCloseConnected: true,
    splitInheritsSession: true,
    sidebarCollapsed: false,
  });
  useUiStore.setState({ sidebarView: 'hosts', sidebarPanelOpen: true });
  useDialogStore.setState({ queue: [] });
});
