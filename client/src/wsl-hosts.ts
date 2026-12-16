import { create } from 'zustand';
import { wslLaunch, type EnvironmentTarget, type LocalProfile, type SessionProfile, type WslDistribution } from '@muxus/shared';
import { apiFetch } from './api/http.js';
import type { EnvironmentHost } from './state/environments.js';

/**
 * A WSL distribution as a host of its own: what Rex and tmux keep running in
 * it, and its containers, are listed beneath it like those of an SSH host.
 * Muxus reaches it through `wsl.exe`, so there is no login and nothing to
 * connect: it can be read whenever it runs, and never is while it is stopped,
 * since reading it would start it.
 */

const WSL_HOST_PREFIX = 'wsl:';

/** The key a distribution's sessions and workloads are kept under. WSL takes its names in any case. */
export function wslHostKey(distribution: string): string {
  return `${WSL_HOST_PREFIX}${distribution.toLowerCase()}`;
}

export function isWslHostKey(key: string): boolean {
  return key.startsWith(WSL_HOST_PREFIX);
}

export function wslEnvironmentHost(distribution: string): EnvironmentHost {
  return { key: wslHostKey(distribution), label: distribution, wsl: distribution };
}

/**
 * The profile of a tab that shows something a distribution runs: a session
 * its Rex server or its tmux keeps, a container. It names the distribution
 * the way a shell profile does.
 */
export function wslProfile(distribution: string, environment: EnvironmentTarget): LocalProfile {
  return { kind: 'local', shell: 'wsl.exe', args: ['-d', distribution], environment };
}

/**
 * The distribution a local tab is in: the one its launch names, or for plain
 * `wsl.exe` the default one, which the server names once the tab is open.
 */
export function tabWslDistribution(tab: {
  profile?: SessionProfile | null;
  wsl?: { distribution: string };
}): string | undefined {
  const profile = tab.profile;
  if (profile?.kind !== 'local') return undefined;
  const launch = wslLaunch(profile);
  if (!launch) return undefined;
  return launch.distribution ?? tab.wsl?.distribution;
}

interface WslState {
  /** The installed distributions as last listed; empty off Windows. */
  distributions: readonly WslDistribution[];
  set: (distributions: readonly WslDistribution[]) => void;
}

/**
 * What the server last said of the distributions, for code outside React:
 * whether one runs decides whether it may be read.
 */
export const useWslStore = create<WslState>()((set) => ({
  distributions: [],
  set: (distributions) => set({ distributions }),
}));

export function knownWslDistribution(name: string): WslDistribution | undefined {
  const wanted = name.toLowerCase();
  return useWslStore.getState().distributions.find((distribution) => distribution.name.toLowerCase() === wanted);
}

/** Whether a distribution runs, as far as is known; one WSL did not speak of is taken to. */
export function wslRunning(name: string): boolean {
  const distribution = knownWslDistribution(name);
  return !!distribution && distribution.running !== false;
}

let publish: ((distributions: readonly WslDistribution[]) => void) | undefined;

/** Where a list of the distributions read here is passed on to, so that every view of them follows. */
export function setWslPublisher(listener: typeof publish): void {
  publish = listener;
}

/**
 * Ask which distributions run now, without waiting for the list to be read
 * again by itself: something was just started in one, or one turned out to
 * have stopped.
 */
export async function refreshWslDistributions(): Promise<void> {
  const { distributions } = await apiFetch<{ distributions: WslDistribution[] }>('/api/local-shells/wsl');
  useWslStore.getState().set(distributions);
  publish?.(distributions);
}
