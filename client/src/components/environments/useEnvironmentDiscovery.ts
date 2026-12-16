import { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { WslDistributionsResponse } from '@muxus/shared';
import {
  useAppInfo,
  useSavedHostProfiles,
  useSshConfig,
  useWslDistributions,
  WSL_DISTRIBUTIONS_KEY,
} from '../../api/queries.js';
import {
  LOCAL_ENVIRONMENT_HOST,
  discoverHost,
  discoveryEnabledFor,
  environmentHostForProfile,
  forgetDisconnectedHosts,
  refreshConnectedHosts,
  tabRunsCommands,
} from '../../environments.js';
import { useWslLauncherHosts, useWslShellProfiles } from '../../local-shell-launchers.js';
import { refreshRex } from '../../rex-sessions.js';
import { useEnvironmentsStore, type EnvironmentHost } from '../../state/environments.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { isWslHostKey, setWslPublisher, useWslStore, wslEnvironmentHost } from '../../wsl-hosts.js';
import { useTabsStore } from '../../state/tabs.js';
import { useUiStore } from '../../state/ui.js';

/**
 * Read this computer when the window opens, and each SSH host when a tab to
 * it connects, so the sidebar can show what they run; read them again on the
 * refresh interval while they stay connected. A host nobody is connected to
 * shows nothing. Hosts are read over the tab's own connection and only when
 * their server runs commands.
 *
 * A WSL distribution is read when it is seen to run, through `wsl.exe`, and
 * never while it is stopped: reading it would start it. What a distribution
 * kept running ends when it stops, and is taken out of the lists then.
 */
export function useEnvironmentDiscovery(): void {
  const enabled = usePrefsStore((state) => state.discoverEnvironments);
  const refreshSeconds = usePrefsStore((state) => state.environmentRefreshSeconds);
  const tabs = useTabsStore((state) => state.tabs);
  const panel = useUiStore((state) => state.environmentsPanel);
  const { data: config } = useSshConfig();
  const { data: saved } = useSavedHostProfiles();
  const scopedKey = panel === false ? undefined : panel.hostKey;
  const platform = useAppInfo().data?.platform;
  const { data: wsl } = useWslDistributions(platform === 'win32');
  const queryClient = useQueryClient();
  // The distributions that have a row to list under: the others are left alone.
  const savedShells = usePrefsStore((state) => state.localShellProfiles);
  const wslShells = useWslShellProfiles();
  const listed = useWslLauncherHosts(useMemo(() => [...savedShells, ...wslShells], [savedShells, wslShells]));

  // A list of the distributions read outside React reaches every view of them.
  useEffect(() => {
    setWslPublisher((distributions) =>
      queryClient.setQueryData<WslDistributionsResponse>(WSL_DISTRIBUTIONS_KEY, { distributions: [...distributions] }),
    );
    return () => setWslPublisher(undefined);
  }, [queryClient]);

  // WSL distributions, as they start and stop.
  const wslRead = useRef(new Map<string, boolean>());
  useEffect(() => {
    const distributions = wsl?.distributions;
    if (!distributions) return;
    useWslStore.getState().set(distributions);
    const environments = useEnvironmentsStore.getState();
    const rex = useRexHostsStore.getState();
    const installed = new Set<string>();
    const rows = new Set([...listed.values()].map((host) => host.key));
    for (const distribution of distributions) {
      const host = wslEnvironmentHost(distribution.name);
      if (!rows.has(host.key)) continue;
      installed.add(host.key);
      if (distribution.running === false) {
        // Nothing it kept running is left, and nothing of it can be read.
        if (environments.entries[host.key]) environments.remove(host.key);
        rex.stopped(host.key);
        if (rex.hosts[host.key]) rex.setLink(host.key, { state: 'offline' });
        wslRead.current.delete(host.key);
        continue;
      }
      // Read once when it is first seen to run; the lists keep it current from there.
      const started = wslRead.current.get(host.key) !== enabled;
      wslRead.current.set(host.key, enabled);
      if (enabled) {
        if (started && !environments.entries[host.key]) {
          void discoverHost(host, { automatic: true, interactive: false });
        }
      } else {
        if (environments.entries[host.key]?.automatic) environments.remove(host.key);
        if (started) void refreshRex(host);
      }
    }
    // A distribution that was removed or has no row any more takes what was known of it along.
    for (const key of [...environments.order, ...rex.order]) {
      if (!isWslHostKey(key) || installed.has(key)) continue;
      environments.remove(key);
      rex.forget(key);
    }
  }, [enabled, wsl, listed]);

  // This computer, at startup and when the setting comes back on.
  useEffect(() => {
    const store = useEnvironmentsStore.getState();
    const entry = store.entries[LOCAL_ENVIRONMENT_HOST.key];
    if (!enabled) {
      if (entry?.automatic) store.remove(LOCAL_ENVIRONMENT_HOST.key);
      return;
    }
    if (!entry) void discoverHost(LOCAL_ENVIRONMENT_HOST, { automatic: true, interactive: false });
  }, [enabled]);

  // SSH hosts, as their tabs connect and disconnect.
  useEffect(() => {
    if (!config || !saved) return;
    const store = useEnvironmentsStore.getState();
    const connected = new Map<string, EnvironmentHost>();
    for (const tab of tabs) {
      if (tab.profile?.kind !== 'ssh' || tab.status !== 'connected' || !tab.connId) continue;
      if (!tabRunsCommands(tab)) continue;
      const host = environmentHostForProfile(tab.profile, config.hosts, saved.profiles);
      if (host) connected.set(host.key, host);
    }
    for (const host of connected.values()) {
      const entry = store.entries[host.key];
      if (entry) {
        // The host editor may have changed the host's own choice.
        if (entry.discover !== host.discover || entry.systemOpenSsh !== host.systemOpenSsh) {
          store.update(host, {});
        }
        if (entry.automatic && !discoveryEnabledFor(host)) store.remove(host.key);
        continue;
      }
      if (discoveryEnabledFor(host)) void discoverHost(host, { automatic: true, interactive: false });
    }
    forgetDisconnectedHosts(scopedKey);
  }, [enabled, tabs, config, saved, scopedKey]);

  useEffect(() => {
    if (refreshSeconds <= 0) return;
    const timer = window.setInterval(refreshConnectedHosts, refreshSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [refreshSeconds]);
}
