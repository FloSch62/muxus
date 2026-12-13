import { lazy, useCallback, useEffect, useMemo, Suspense } from 'react';
import { LOCAL_FILES_CONNECTION, localBrowserPath, localNativePath } from '@muxus/shared';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { useAppInfo, useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { useHostStats } from '../api/host-stats.js';
import { formatPercent, formatRate, formatUptime } from '../host-stats.js';
import { dialProfile, type DialedConnection } from '../api/dial.js';
import { windowDialHandlers } from '../dial-prompts.js';
import { discoverHost, environmentHostForProfile, LOCAL_ENVIRONMENT_HOST } from '../environments.js';
import { useTabsStore, type SessionTab } from '../state/tabs.js';
import type { SftpPlace } from '../sftp-panel-state.js';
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

function Stats({ connId, visible }: { connId: string; visible: boolean }) {
  const stats = useHostStats(
    !visible ? undefined : connId === LOCAL_FILES_CONNECTION ? { kind: 'local' } : { kind: 'ssh', connId },
  );
  if (stats?.status !== 'ok')
    return (
      <Typography sx={{ p: 2 }}>
        {stats?.status === 'unsupported'
          ? 'Host statistics unavailable'
          : stats?.status === 'error'
            ? stats.message
            : 'Reading statistics…'}
      </Typography>
    );
  const { sample, cpu, receiveRate, sendRate } = stats.view;
  return (
    <Stack spacing={1.5} sx={{ p: 2 }}>
      <Typography variant="subtitle1">
        {sample.hostname} · {sample.os}
      </Typography>
      {[
        ['CPU', cpu === undefined ? '…' : formatPercent(cpu)],
        ['Receive', receiveRate === undefined ? '…' : formatRate(receiveRate)],
        ['Send', sendRate === undefined ? '…' : formatRate(sendRate)],
        ['Uptime', sample.uptimeSeconds === undefined ? '…' : formatUptime(sample.uptimeSeconds)],
        ['Users', sample.users?.length],
      ].map(([label, value]) => (
        <Stack key={label} direction="row" sx={{ justifyContent: 'space-between' }}>
          <Typography color="textSecondary">{label}</Typography>
          <Typography>{value}</Typography>
        </Stack>
      ))}
    </Stack>
  );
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
  return key ? <Workloads fixedHostKey={key} /> : <Typography sx={{ p: 2 }}>Looking up host…</Typography>;
}

export function ToolPane({ tab, visible }: { tab: SessionTab; visible: boolean }) {
  useToolConnection(tab);
  const windows = useAppInfo().data?.platform === 'win32';
  const keepPlace = useCallback(
    (sftpPlace: SftpPlace) => {
      useTabsStore.getState().update(tab.id, { sftpPlace });
    },
    [tab.id],
  );
  const local = tab.profile.kind === 'local';
  const connId = local ? LOCAL_FILES_CONNECTION : tab.connId;
  if (!local && tab.profile.kind !== 'ssh') return <Typography>Unsupported target</Typography>;
  if (!connId)
    return (
      <Stack sx={{ p: 2, alignItems: 'center', justifyContent: 'center', height: '100%' }} spacing={1}>
        <Typography>
          {tab.status === 'connecting' ? 'Connecting…' : (tab.failureReason ?? 'Not connected')}
        </Typography>
        {tab.status !== 'connecting' && (
          <Button onClick={() => useTabsStore.getState().reconnect([tab.id])}>Connect</Button>
        )}
      </Stack>
    );
  return (
    <Suspense fallback={null}>
      <Stack sx={{ height: '100%', minWidth: 0, overflow: 'auto', bgcolor: 'sidebarSheet' }}>
        {tab.tool === 'files' &&
          (tab.sftpAvailable === false ? (
            <Typography sx={{ p: 2 }}>SFTP unavailable</Typography>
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
        {tab.tool === 'stats' && <Stats connId={connId} visible={visible} />}
      </Stack>
    </Suspense>
  );
}
