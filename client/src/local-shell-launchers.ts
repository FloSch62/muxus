import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { wslDistributionOf, type WslDistribution, type WslDistributionsResponse } from '@muxus/shared';
import { apiFetch } from './api/http.js';
import { useAppInfo, useWslDistributions, WSL_DISTRIBUTIONS_KEY } from './api/queries.js';
import {
  newLocalShellProfileId,
  opensWslDistribution,
  wslShellProfiles,
} from './local-shell-profile.js';
import { wslManagedHosts, type ManagedHost } from './managed-hosts.js';
import { confirmAction } from './state/dialogs.js';
import type { EnvironmentHost } from './state/environments.js';
import { useWslStore, wslEnvironmentHost } from './wsl-hosts.js';
import { usePrefsStore, type LocalShellProfileConfig } from './state/prefs.js';
import { showErrorToast } from './state/toast.js';

const NO_PROFILES: LocalShellProfileConfig[] = [];

/** Installed WSL distributions to offer beside the saved local shell
 * profiles; empty unless the server runs on Windows and the list is enabled. */
export function useWslShellProfiles(): LocalShellProfileConfig[] {
  const platform = useAppInfo().data?.platform;
  const enabled = usePrefsStore((state) => state.showWslDistributions);
  const saved = usePrefsStore((state) => state.localShellProfiles);
  const { data } = useWslDistributions(enabled && platform === 'win32');
  const distributions = data?.distributions;
  return useMemo(
    () =>
      enabled && distributions?.length ? wslShellProfiles(distributions, saved) : NO_PROFILES,
    [distributions, enabled, saved],
  );
}

/** The installed WSL distribution a shell launch starts; saved profiles and
 * open tabs match by name. */
export function useWslDistribution(launch: {
  shell?: string;
  args?: readonly string[];
}): WslDistribution | undefined {
  const platform = useAppInfo().data?.platform;
  const { data } = useWslDistributions(platform === 'win32');
  return data?.distributions.find(({ name }) => opensWslDistribution(launch, name));
}

/**
 * The launchers that stand for a WSL distribution in a list, by their id: for
 * each installed distribution the first one that opens it in its login shell.
 * What the distribution keeps running is listed beneath that row.
 */
export function wslLauncherHosts(
  launchers: readonly LocalShellProfileConfig[],
  distributions: readonly Pick<WslDistribution, 'name'>[],
): Map<string, EnvironmentHost> {
  const names = new Map(distributions.map(({ name }) => [name.toLowerCase(), name]));
  const hosts = new Map<string, EnvironmentHost>();
  const taken = new Set<string>();
  for (const launcher of launchers) {
    const name = names.get(wslDistributionOf(launcher)?.toLowerCase() ?? '');
    if (!name || taken.has(name)) continue;
    taken.add(name);
    hosts.set(launcher.id, wslEnvironmentHost(name));
  }
  return hosts;
}

const NO_HOSTS: ReadonlyMap<string, EnvironmentHost> = new Map();
const NO_MANAGED_HOSTS: ManagedHost[] = [];

/**
 * The WSL distributions of this computer as hosts, each in the folder it was
 * filed in: the automatic entry of each, or the saved profile that stands for it.
 */
export function useWslManagedHosts(): ManagedHost[] {
  const saved = usePrefsStore((state) => state.localShellProfiles);
  const automatic = useWslShellProfiles();
  const placement = usePrefsStore((state) => state.wslHostPlacement);
  const launchers = useMemo(() => [...saved, ...automatic], [saved, automatic]);
  const hosts = useWslLauncherHosts(launchers);
  return useMemo(
    () => (hosts.size > 0 ? wslManagedHosts(launchers, hosts, placement, automatic) : NO_MANAGED_HOSTS),
    [launchers, hosts, placement, automatic],
  );
}

/** {@link wslLauncherHosts} of the distributions installed now; empty off Windows. */
export function useWslLauncherHosts(
  launchers: readonly LocalShellProfileConfig[],
): ReadonlyMap<string, EnvironmentHost> {
  const platform = useAppInfo().data?.platform;
  const { data } = useWslDistributions(platform === 'win32');
  const distributions = data?.distributions;
  return useMemo(
    () => (distributions?.length ? wslLauncherHosts(launchers, distributions) : NO_HOSTS),
    [distributions, launchers],
  );
}

/** Whether a distribution runs, in a few words; undefined when WSL did not say. */
export function wslStateLabel(
  distribution: Pick<WslDistribution, 'running' | 'kept' | 'sessions'>,
): string | undefined {
  if (distribution.running === undefined) return undefined;
  if (!distribution.running) return 'Stopped';
  if (distribution.kept) return 'Kept running';
  const sessions = distribution.sessions ?? 0;
  return sessions > 0 ? `Kept running for its ${sessions === 1 ? 'session' : `${sessions} sessions`}` : 'Running';
}

const WSL_ACTION_KEY = ['wsl-distribution-action'];

interface WslActionRequest {
  action: 'start' | 'stop';
  name: string;
}

/**
 * Starting and stopping distributions, from wherever one is listed. `start`
 * also keeps it running: WSL stops a distribution soon after its last
 * terminal is closed.
 */
export function useWslActions(): {
  start: (name: string) => void;
  /** Asks first: everything in the distribution ends with it. */
  stop: (name: string) => void;
} {
  const queryClient = useQueryClient();
  const { mutate } = useMutation({
    mutationKey: WSL_ACTION_KEY,
    mutationFn: ({ action, name }: WslActionRequest) =>
      apiFetch<WslDistributionsResponse>(`/api/local-shells/wsl/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      }),
    onSuccess: (data) => queryClient.setQueryData(WSL_DISTRIBUTIONS_KEY, data),
    onError: (error) => {
      showErrorToast(error);
      void queryClient.invalidateQueries({ queryKey: WSL_DISTRIBUTIONS_KEY });
    },
  });
  return useMemo(
    () => ({
      start: (name) => mutate({ action: 'start', name }),
      stop: (name) => {
        void confirmAction({
          title: `Stop “${name}”?`,
          description:
            'Every terminal, program and container running in this WSL distribution ends. Its files are kept.',
          confirmLabel: 'Stop',
          destructive: true,
        }).then((confirmed) => {
          if (confirmed) mutate({ action: 'stop', name });
        });
      },
    }),
    [mutate],
  );
}

/** Whether a distribution is being started or stopped right now. */
export function useWslActionPending(name: string | undefined): boolean {
  return (
    useIsMutating({
      mutationKey: WSL_ACTION_KEY,
      predicate: (mutation) =>
        name !== undefined && (mutation.state.variables as WslActionRequest | undefined)?.name === name,
    }) > 0
  );
}

/** Copy an automatically listed distribution into the saved profiles, where
 * it can be customized; the automatic entry then stops being listed. */
export function saveWslShellProfile(profile: LocalShellProfileConfig): void {
  const { localShellProfiles, set } = usePrefsStore.getState();
  set({
    localShellProfiles: [
      ...localShellProfiles,
      { ...profile, id: newLocalShellProfileId(localShellProfiles.length) },
    ],
  });
}

/** Whether the distribution a WSL host stands for runs, in a few words; undefined for any other host. */
export function useWslHostState(host: ManagedHost): string | undefined {
  const name = host.kind === 'wsl' ? host.entry.name.toLowerCase() : undefined;
  const distribution = useWslStore((state) =>
    name === undefined
      ? undefined
      : state.distributions.find((candidate) => candidate.name.toLowerCase() === name),
  );
  return distribution && wslStateLabel(distribution);
}
