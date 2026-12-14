import { lazy, useCallback, useEffect, useMemo, Suspense } from 'react';
import { LOCAL_FILES_CONNECTION, localBrowserPath, localNativePath } from '@muxus/shared';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import { useAppInfo, useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { dialProfile, type DialedConnection } from '../api/dial.js';
import { windowDialHandlers } from '../dial-prompts.js';
import { discoverHost, environmentHostForProfile, LOCAL_ENVIRONMENT_HOST } from '../environments.js';
import { useTabsStore, type SessionTab } from '../state/tabs.js';
import type { SftpPlace } from '../sftp-panel-state.js';
import { HostStatsPane } from './HostStatsPane.js';
import { PaneNotice } from './PaneNotice.js';
import { usePaneActionSlots } from './pane-action-slots.js';
import { PanelActionsSlotContext } from './sidebar/PanelHeader.js';
import {
  loadEnvironmentsPanel,
  loadForwardingPanel,
  loadSftpPanel,
  loadSourceControlPanel,
} from '../lazy-features.js';

const Files = lazy(() => loadSftpPanel().then((m) => ({ default: m.SftpPanel })));
const Forwarding = lazy(() => loadForwardingPanel().then((m) => ({ default: m.ForwardingPanel })));
const Git = lazy(() => loadSourceControlPanel().then((m) => ({ default: m.SourceControlPanel })));
const Workloads = lazy(() => loadEnvironmentsPanel().then((m) => ({ default: m.EnvironmentsPanel })));

/** Every remote tool holds a shell-less lease, independent of the lifetime of a terminal. */
function useToolConnection(tab: SessionTab) {
  const { id, profile, connectOnMount, reconnectRequest } = tab;
  const update = useTabsStore((s) => s.update);
  useEffect(() => {
    if (!connectOnMount) return;
    if (profile.kind === 'local') {
      update(id, { status: 'connected' });
      return;
    }
    if (profile.kind !== 'ssh') return;
    const controller = new AbortController();
    const { signal } = controller;
    let lease: DialedConnection | undefined;
    const lost = (reason?: string) => {
      if (!signal.aborted)
        update(id, { status: 'closed', connId: undefined, failureReason: reason ?? 'Connection closed' });
    };
    void dialProfile(profile, { ...windowDialHandlers(signal), onClosed: lost }, signal).then(
      (session) => {
        if (signal.aborted) return session.close();
        lease = session;
        update(id, {
          status: 'connected',
          connId: session.connId,
          sftpAvailable: session.sftpAvailable,
          failureReason: undefined,
        });
      },
      (error: unknown) => lost(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      controller.abort();
      lease?.close();
    };
  }, [id, profile, update, connectOnMount, reconnectRequest]);
}

function HostWorkloads({ tab }: { tab: SessionTab }) {
  const config = useSshConfig().data;
  const saved = useSavedHostProfiles().data;
  const host = useMemo(
    () =>
      tab.profile.kind === 'local'
        ? LOCAL_ENVIRONMENT_HOST
        : environmentHostForProfile(tab.profile, config?.hosts ?? [], saved?.profiles ?? []),
    [tab.profile, config, saved],
  );
  const key = host?.key;
  useEffect(() => {
    if (host) void discoverHost(host, { automatic: false, interactive: false });
  }, [host, tab.connId]);
  return key ? <Workloads fixedHostKey={key} /> : <PaneNotice>Looking up host…</PaneNotice>;
}

export function ToolPane({ tab, visible }: { tab: SessionTab; visible: boolean }) {
  useToolConnection(tab);
  const actionsSlot = usePaneActionSlots((s) => s.slots[tab.id] ?? null);
  const windows = useAppInfo().data?.platform === 'win32';
  const keepPlace = useCallback(
    (sftpPlace: SftpPlace) => {
      useTabsStore.getState().update(tab.id, { sftpPlace });
    },
    [tab.id],
  );
  const local = tab.profile.kind === 'local';
  const connId = local ? LOCAL_FILES_CONNECTION : tab.connId;
  if (!local && tab.profile.kind !== 'ssh') return <PaneNotice>This kind of session has no tools</PaneNotice>;
  if (!connId) {
    const connecting = tab.status === 'connecting';
    return (
      <PaneNotice
        action={
          connecting ? undefined : (
            <Button variant="outlined" color="inherit" onClick={() => useTabsStore.getState().reconnect([tab.id])}>
              Connect
            </Button>
          )
        }
      >
        {connecting ? 'Connecting…' : (tab.failureReason ?? 'Not connected')}
      </PaneNotice>
    );
  }
  return (
    <Suspense fallback={null}>
      <PanelActionsSlotContext.Provider value={actionsSlot}>
      <Stack sx={{ height: '100%', minWidth: 0, overflow: 'auto', bgcolor: 'sidebarSheet' }}>
        {tab.tool === 'files' &&
          (tab.sftpAvailable === false ? (
            <PaneNotice>This host offers no SFTP</PaneNotice>
          ) : (
            <Files
              connId={connId}
              tabId={tab.id}
              shown={visible}
              hostLabel={tab.title}
              place={tab.sftpPlace}
              initialPath={local && tab.terminalCwd ? localBrowserPath(tab.terminalCwd, windows) : tab.terminalCwd}
              onPlaceChange={keepPlace}
              onOpenFile={(path, preview) =>
                useTabsStore
                  .getState()
                  .openEditor(tab.id, local ? (localNativePath(path, windows) ?? path) : path, preview)
              }
            />
          ))}
        {tab.tool === 'ports' && !local && <Forwarding connId={connId} />}
        {tab.tool === 'git' && <Git tabId={tab.id} shown={visible} />}
        {tab.tool === 'workloads' && <HostWorkloads tab={tab} />}
        {tab.tool === 'stats' && <HostStatsPane connId={connId} visible={visible} />}
      </Stack>
      </PanelActionsSlotContext.Provider>
    </Suspense>
  );
}
