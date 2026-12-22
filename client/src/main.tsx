import '@azurity/pure-nerd-font/pure-nerd-font.css';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './fonts/box-drawing.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, initAuthToken } from './api/http.js';
import { confirmDiscardAllRemoteEditors } from './editor/remote-editor-registry.js';
import { showErrorToast } from './state/toast.js';
import { installShortcuts } from './shortcuts.js';
import { followPrefsFromOtherWindows } from './state/prefs.js';
import { followRexHostsFromOtherWindows } from './state/rex-hosts.js';
import { useTabsStore } from './state/tabs.js';
import { shareQueryChanges } from './query-sync.js';
import { consumeAppWindowLaunch } from './window-management.js';
import { preloadStartup } from './startup.js';
import App from './App.js';

initAuthToken();
followPrefsFromOtherWindows();
followRexHostsFromOtherWindows();
window.muxusDesktop?.onUnsavedFilesQuestion?.(confirmDiscardAllRemoteEditors);
const windowLaunch = consumeAppWindowLaunch();
if (windowLaunch?.kind === 'session') {
  const id = useTabsStore.getState().open(windowLaunch.profile, windowLaunch.title);
  const { color, autoTitle } = windowLaunch;
  if (color || autoTitle !== undefined) useTabsStore.getState().update(id, { color, autoTitle });
}
if (windowLaunch?.kind === 'tab-transfer') {
  const paneId = useTabsStore.getState().activePaneId;
  void import('./tab-transfer.js').then((module) =>
    module.receiveTabTransfer(windowLaunch.transferId, paneId),
  );
}

const queryClient = new QueryClient({
  mutationCache: new MutationCache({
    // Safety net so a failed action is never silent: mutations that handle
    // their own errors keep doing so. Unreachable-backend and stale-token
    // failures are excluded — the global status banner owns those.
    onError: (error, _variables, _context, mutation) => {
      if (mutation.options.onError) return;
      if (error instanceof ApiError && (error.status === 0 || error.status === 401)) return;
      showErrorToast(error);
    },
  }),
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 15_000 },
  },
});
shareQueryChanges(queryClient);
const firstData = preloadStartup(queryClient, windowLaunch);
// SFTP and settings windows hold no tabs or panes for the shortcuts to drive.
if (windowLaunch?.kind !== 'sftp' && windowLaunch?.kind !== 'settings') {
  installShortcuts(queryClient);
}

void firstData.then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <App launch={windowLaunch} />
      </QueryClientProvider>
    </React.StrictMode>,
  );
});
