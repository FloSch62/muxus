import type {
  ContainerInfo,
  HostEnvironment,
  KubernetesPod,
  SavedHostProfile,
  SessionProfile,
  SshHostEntry,
} from '@muxus/shared';
import { ApiError } from './api/http.js';
import { DialError, dialProfile, type DialedConnection, type DialHandlers } from './api/dial.js';
import { fetchEnvironments, type EnvironmentSource } from './api/environments.js';
import {
  editableManagedHostForProfile,
  managedHostDisplayName,
  managedHostKey,
  type ManagedHost,
} from './managed-hosts.js';
import {
  LOCAL_ENVIRONMENT_KEY,
  useEnvironmentsStore,
  type EnvironmentHost,
  type HostEnvironmentsEntry,
} from './state/environments.js';
import { usePrefsStore } from './state/prefs.js';
import { recordListed, useRexHostsStore } from './state/rex-hosts.js';
import { useTabsStore, type TerminalTab } from './state/tabs.js';
import { useUiStore } from './state/ui.js';
import { wslEnvironmentHost, wslRunning } from './wsl-hosts.js';

export const LOCAL_ENVIRONMENT_HOST: EnvironmentHost = {
  key: LOCAL_ENVIRONMENT_KEY,
  label: 'This computer',
};

/** The SSH host a sidebar entry stands for; other protocols run no commands. */
export function environmentHostForManaged(host: ManagedHost): EnvironmentHost | undefined {
  if (host.kind === 'wsl') return wslEnvironmentHost(host.entry.name);
  if (host.kind === 'ssh') {
    return {
      key: managedHostKey(host),
      label: managedHostDisplayName(host),
      profile: { kind: 'ssh', target: host.entry.alias },
      color: host.entry.metadata?.color,
      discover: host.entry.metadata?.discoverEnvironments,
      systemOpenSsh: host.entry.metadata?.systemOpenSsh,
    };
  }
  if (host.entry.profile.kind !== 'ssh') return undefined;
  return {
    key: managedHostKey(host),
    label: managedHostDisplayName(host),
    profile: { ...host.entry.profile, profileId: host.entry.id },
    color: host.entry.metadata.color,
    discover: host.entry.metadata.discoverEnvironments,
    systemOpenSsh: host.entry.metadata.systemOpenSsh,
  };
}

/** The host a live tab is connected to: a sidebar host, or an ad-hoc target. */
export function environmentHostForProfile(
  profile: SessionProfile,
  sshHosts: readonly SshHostEntry[],
  savedProfiles: readonly SavedHostProfile[],
): EnvironmentHost | undefined {
  if (profile.kind !== 'ssh') return undefined;
  const managed = editableManagedHostForProfile(profile, sshHosts, savedProfiles);
  if (managed) return environmentHostForManaged(managed);
  if (profile.profileId || profile.useConfig === false) return undefined;
  return { key: `target:${profile.target}`, label: profile.target, profile: { kind: 'ssh', target: profile.target } };
}

function sameHost(profile: SessionProfile | null, host: EnvironmentHost): boolean {
  if (profile?.kind !== 'ssh' || !host.profile) return false;
  if (host.profile.profileId) return profile.profileId === host.profile.profileId;
  return !profile.profileId && profile.target === host.profile.target;
}

/** Whether commands can reach the host over this tab: a system OpenSSH tab needs its login shared. */
export function tabRunsCommands(tab: Pick<TerminalTab, 'systemOpenSsh' | 'sftpAvailable'>): boolean {
  return !(tab.systemOpenSsh && tab.sftpAvailable === false);
}

/** A transport to the host some tab already holds. */
export function liveConnectionFor(host: EnvironmentHost): string | undefined {
  const tabs = useTabsStore.getState().tabs;
  return tabs.find(
    (tab) => tab.status === 'connected' && tab.connId && tabRunsCommands(tab) && sameHost(tab.profile, host),
  )?.connId;
}

/**
 * Shell-less transports dialed for the panel, by host key. They keep the
 * host readable while the panel shows it and are let go when it closes.
 */
const dials = new Map<string, DialedConnection>();
/**
 * Shell-less transports that stay when the panel closes, by host key: the
 * sidebar lists a host's Rex sessions whether or not a tab is open to it, and
 * reads them over these.
 */
const kept = new Map<string, DialedConnection>();
/** Attempts under way, by host key. A quiet one gives way to one a person waits for. */
const keeping = new Map<string, { quiet: boolean; run: Promise<KeptConnection>; abort: AbortController }>();

/** How an attempt to keep a connection to a host ended. */
export interface KeptConnection {
  reached: boolean;
  /** What the login said when it did not get through. */
  problem?: string;
  /** A quiet attempt stopped where a person would have been asked something. */
  unanswered?: boolean;
  /** Given up on from this side, before it got anywhere. */
  cancelled?: boolean;
}
/** Answers the panel gives to password and host key prompts while it is open. */
let dialHandlers: DialHandlers | undefined;

export function setEnvironmentDialHandlers(handlers: DialHandlers | undefined): void {
  dialHandlers = handlers;
}

/** Whether the sidebar lists the host's Rex or tmux sessions and is to keep them current. */
function keepsRexCurrent(key: string): boolean {
  return recordListed(useRexHostsStore.getState().hosts[key]) && usePrefsStore.getState().rexStayConnected;
}

export function releaseEnvironmentDials(): void {
  for (const [key, dial] of dials) {
    // The sidebar goes on listing the Rex sessions of a host the panel
    // connected to, so that connection is handed on instead of closed: the
    // person has logged in once and is not asked again for a session's tab.
    if (keepsRexCurrent(key) && !kept.has(key)) kept.set(key, dial);
    else dial.close();
  }
  dials.clear();
  forgetDisconnectedHosts();
}

/**
 * Whether Muxus can read the host now without connecting: this computer, a
 * WSL distribution that runs, a connected tab, or a connection of its own.
 */
export function hostConnected(host: EnvironmentHost): boolean {
  if (host.wsl) return wslRunning(host.wsl);
  return !host.profile || dials.has(host.key) || kept.has(host.key) || liveConnectionFor(host) !== undefined;
}

/** Whether a connection of Muxus's own is kept to the host. */
export function connectionKept(key: string): boolean {
  return kept.has(key);
}

/**
 * Connect to a host without a terminal and keep the connection until
 * {@link releaseKeptConnection}. With handlers, the login puts its questions
 * to the person through them. `'quiet'` is a connection nobody asked for: it
 * joins a transport that is already up, such as a tab's, or logs in where
 * nothing is asked, and comes back `unanswered` where a person would be asked.
 * An attempt a person waits for replaces a quiet one under way to the same
 * host. `onClosed` runs when a kept connection goes away by itself; aborting
 * `signal` gives up on an attempt.
 */
export function keepConnection(
  host: EnvironmentHost,
  handlers: DialHandlers | 'quiet',
  { onClosed, signal }: { onClosed?: (reason?: string) => void; signal?: AbortSignal } = {},
): Promise<KeptConnection> {
  if (!host.profile || host.systemOpenSsh) return Promise.resolve({ reached: hostConnected(host) });
  if (kept.has(host.key)) return Promise.resolve({ reached: true });
  const quiet = handlers === 'quiet';
  const pending = keeping.get(host.key);
  if (pending) {
    if (quiet || !pending.quiet) return pending.run;
    // Somebody asks now: the quiet attempt would only tell them that it was not answered.
    pending.abort.abort();
  }
  const profile = host.profile;
  const abort = new AbortController();
  const giveUp = () => abort.abort();
  if (signal?.aborted) giveUp();
  else signal?.addEventListener('abort', giveUp, { once: true });
  const run = (async (): Promise<KeptConnection> => {
    try {
      const dialed = await dialProfile(
        profile,
        {
          onAuthPrompt: () => Promise.resolve(null),
          onHostKey: () => Promise.resolve(false),
          ...(quiet ? {} : handlers),
          onClosed: (reason) => {
            if (kept.get(host.key) === dialed) kept.delete(host.key);
            markDisconnected(host.key);
            onClosed?.(reason);
          },
        },
        abort.signal,
        { quiet },
      );
      // A person's attempt may have got there first while this one was under way.
      const held = kept.get(host.key);
      if (held && held !== dialed) dialed.close();
      else kept.set(host.key, dialed);
      return { reached: true };
    } catch (error) {
      return {
        reached: false,
        problem: error instanceof Error ? error.message : String(error),
        ...(error instanceof DialError && error.unanswered ? { unanswered: true } : {}),
        ...(error instanceof DialError && error.cancelled ? { cancelled: true } : {}),
      };
    } finally {
      signal?.removeEventListener('abort', giveUp);
      if (keeping.get(host.key)?.abort === abort) keeping.delete(host.key);
    }
  })();
  keeping.set(host.key, { quiet, run, abort });
  return run;
}

/** The keys of the hosts a connection is kept to. */
export function keptConnectionKeys(): string[] {
  return [...kept.keys()];
}

export function releaseKeptConnection(key: string): void {
  kept.get(key)?.close();
  kept.delete(key);
  markDisconnected(key);
}

/**
 * What a host showed over a connection that is gone is not current any more:
 * it is marked as not connected, so the panel reads it again when it is asked for.
 */
function markDisconnected(key: string): void {
  const store = useEnvironmentsStore.getState();
  const entry = store.entries[key];
  if (!entry || entry.status !== 'ready' || reading.has(key) || hostConnected(entry)) return;
  store.update(entry, { status: 'offline', message: 'Not connected.' });
}

/**
 * Drop what is known about hosts nobody is connected to, so nothing is shown
 * for them. `keep` is the host the panel is open on, which may be connecting.
 */
export function forgetDisconnectedHosts(keep?: string): void {
  const store = useEnvironmentsStore.getState();
  for (const key of store.order) {
    const entry = store.entries[key];
    if (!entry || key === keep || reading.has(key) || hostConnected(entry)) continue;
    store.remove(key);
  }
}

/**
 * Where to run a host's tools. `interactive` may dial the host, asking for
 * passwords through the open panel; otherwise only an existing transport counts.
 */
export async function environmentSource(
  host: EnvironmentHost,
  interactive: boolean,
): Promise<EnvironmentSource | undefined> {
  // A stopped distribution is started only for something a person asked for.
  if (host.wsl) return interactive || wslRunning(host.wsl) ? { kind: 'wsl', distribution: host.wsl } : undefined;
  if (!host.profile) return { kind: 'local' };
  const live = liveConnectionFor(host);
  if (live) return { kind: 'ssh', connId: live };
  const held = dials.get(host.key) ?? kept.get(host.key);
  if (held) return { kind: 'ssh', connId: held.connId };
  if (!interactive || !dialHandlers) return undefined;
  const dialed = await dialProfile(host.profile, dialHandlers);
  dials.set(host.key, dialed);
  return { kind: 'ssh', connId: dialed.connId };
}

/** Forget a dial whose transport went away, so the next request dials again. */
function dropDial(host: EnvironmentHost, connId: string): void {
  for (const connections of [dials, kept]) {
    const held = connections.get(host.key);
    if (held?.connId !== connId) continue;
    held.close();
    connections.delete(host.key);
  }
}

/** Let go of a connection of Muxus's own that turned out to be gone. */
export function dropConnection(host: EnvironmentHost, source: EnvironmentSource): void {
  if (source.kind === 'ssh') dropDial(host, source.connId);
}

const reading = new Map<string, Promise<void>>();

interface ReadOptions {
  automatic: boolean;
  interactive: boolean;
  /** A background refresh: keep showing the last result until the new one arrives. */
  quiet?: boolean;
}

/** Read what a host runs and store it. Concurrent requests for one host share a reading. */
export function discoverHost(host: EnvironmentHost, options: ReadOptions): Promise<void> {
  const pending = reading.get(host.key);
  if (pending) return pending;
  const run = readHost(host, options).finally(() => reading.delete(host.key));
  reading.set(host.key, run);
  return run;
}

async function readHost(host: EnvironmentHost, { automatic, interactive, quiet }: ReadOptions): Promise<void> {
  const store = useEnvironmentsStore.getState();
  const existing = store.entries[host.key];
  // An explicit request keeps the host listed even if it was found automatically.
  const keepAutomatic = automatic && (existing?.automatic ?? true);
  store.update(host, quiet && existing ? { automatic: keepAutomatic } : { status: 'loading', message: undefined, automatic: keepAutomatic });
  for (let attempt = 0; attempt < 2; attempt++) {
    let source: EnvironmentSource | undefined;
    try {
      source = await environmentSource(host, interactive);
    } catch (error) {
      store.update(host, { status: 'offline', message: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (!source) {
      store.update(host, { status: 'offline', message: 'Not connected.' });
      return;
    }
    try {
      // A distribution is not kept running by the readings nobody asked for.
      const response = await fetchEnvironments(source, automatic || (source.kind === 'wsl' && !!quiet));
      if (response.status === 'unsupported') {
        store.update(host, { status: 'unsupported', message: response.message });
        return;
      }
      // What keeps sessions there is remembered beyond this reading: the sidebar lists it.
      const rex = response.environments.find((environment) => environment.kind === 'rex');
      const tmux = response.environments.find((environment) => environment.kind === 'tmux');
      const unread = (provider: 'rex' | 'tmux') => response.problems.some((problem) => problem.provider === provider);
      if (rex?.kind === 'rex' || tmux?.kind === 'tmux' || useRexHostsStore.getState().hosts[host.key]) {
        useRexHostsStore.getState().remember(host, {
          ...(rex?.kind === 'rex' ? { rex } : unread('rex') ? { rex: 'unread' } : {}),
          ...(unread('tmux') ? { tmux: 'unread' } : tmux?.kind === 'tmux' ? { tmux } : {}),
        });
        if (useRexHostsStore.getState().hosts[host.key]) {
          useRexHostsStore.getState().setLink(host.key, { state: 'live' });
        }
      }
      store.update(host, {
        status: 'ready',
        environments: response.environments,
        problems: response.problems,
        sampledAt: response.sampledAt,
      });
      return;
    } catch (error) {
      // The transport closed under us: try once more over another one.
      if (error instanceof ApiError && error.status === 404 && source.kind === 'ssh') {
        dropDial(host, source.connId);
        continue;
      }
      // The distribution stopped since it was last listed.
      if (error instanceof ApiError && error.status === 409 && source.kind === 'wsl') {
        store.update(host, { status: 'offline', message: error.message });
        return;
      }
      store.update(host, { status: 'error', message: error instanceof Error ? error.message : String(error) });
      return;
    }
  }
  store.update(host, { status: 'offline', message: 'The connection closed.' });
}

/** Read a host again over whatever transport it has, dialing if the panel can ask. */
export function refreshHost(entry: HostEnvironmentsEntry): Promise<void> {
  return discoverHost(entry, { automatic: false, interactive: true });
}

/** Whether a host is read without being asked: its own choice, else the global setting. */
export function discoveryEnabledFor(host: EnvironmentHost): boolean {
  return host.discover ?? usePrefsStore.getState().discoverEnvironments;
}

/**
 * Read every host that can be read without connecting again, quietly. Hosts
 * that run no commands, and hosts found automatically whose discovery is now
 * off, are left alone. Nothing is read while the window is hidden or not
 * focused, when nobody watches the badges.
 */
export function refreshConnectedHosts(): void {
  if (document.visibilityState === 'hidden' || !document.hasFocus()) return;
  const { entries, order } = useEnvironmentsStore.getState();
  for (const key of order) {
    const entry = entries[key];
    if (!entry || entry.status === 'unsupported' || entry.status === 'loading' || !hostConnected(entry)) continue;
    if (entry.automatic && !discoveryEnabledFor(entry)) continue;
    void discoverHost(entry, { automatic: entry.automatic, interactive: false, quiet: true });
  }
}

// ---------------------------------------------------------------------------
// What a host runs, summarized for badges and the launcher
// ---------------------------------------------------------------------------

export type EnvironmentBadgeKind =
  | 'docker'
  | 'podman'
  | 'containerlab'
  | 'kubernetes'
  | 'proxmox'
  | 'libvirt'
  | 'rex'
  | 'tmux';

export interface EnvironmentBadge {
  kind: EnvironmentBadgeKind;
  count: number;
  label: string;
}

export function isRunning(state: string): boolean {
  const normalized = state.toLowerCase();
  return normalized === 'running' || normalized === 'up' || normalized.startsWith('up ');
}

/**
 * Containers of a runtime that belong to no lab. A lab's nodes are listed
 * under the lab, and containerlab's own helper containers are not listed.
 */
export function plainContainers(containers: readonly ContainerInfo[]): ContainerInfo[] {
  return containers.filter((container) => !container.containerlab);
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** One badge per kind of thing the host runs, counting what is up. */
export function environmentBadges(environments: readonly HostEnvironment[]): EnvironmentBadge[] {
  const badges: EnvironmentBadge[] = [];
  for (const environment of environments) {
    switch (environment.kind) {
      case 'containers': {
        const running = plainContainers(environment.containers).filter((c) => isRunning(c.state)).length;
        if (running > 0) {
          badges.push({
            kind: environment.runtime,
            count: running,
            label: `${environment.runtime === 'docker' ? 'Docker' : 'Podman'}: ${plural(running, 'running container')}`,
          });
        }
        break;
      }
      case 'containerlab':
        badges.push({
          kind: 'containerlab',
          count: environment.labs.length,
          label: `Containerlab: ${plural(environment.labs.length, 'lab')}`,
        });
        break;
      case 'kubernetes':
        badges.push({
          kind: 'kubernetes',
          count: environment.contexts.length,
          label: `Kubernetes: ${plural(environment.contexts.length, 'context')}`,
        });
        break;
      // A hypervisor counts its running guests, and shows even when all are
      // stopped: they are what the host is for.
      case 'proxmox': {
        if (environment.guests.length === 0) break;
        const running = environment.guests.filter((guest) => guest.status === 'running').length;
        badges.push({ kind: 'proxmox', count: running, label: `Proxmox: ${plural(running, 'running guest')}` });
        break;
      }
      case 'libvirt': {
        if (environment.domains.length === 0) break;
        const running = environment.domains.filter((domain) => domain.state === 'running').length;
        badges.push({ kind: 'libvirt', count: running, label: `libvirt: ${plural(running, 'running VM')}` });
        break;
      }
      // A server without sessions, or one that is not running, is nothing to point at.
      case 'rex':
      case 'tmux': {
        const terminals = environment.sessions.flatMap((session) => session.windows.flatMap((window) => window.terminals));
        if (terminals.length === 0) break;
        const waiting = terminals.filter((terminal) => terminal.status?.state === 'blocked').length;
        badges.push({
          kind: environment.kind,
          count: terminals.length,
          label: `${environment.kind === 'rex' ? 'Rex' : 'tmux'}: ${plural(terminals.length, 'terminal')} in ${plural(environment.sessions.length, 'session')}${waiting > 0 ? `, ${waiting} waiting for you` : ''}`,
        });
        break;
      }
    }
  }
  return badges;
}

/** Hosts a launcher search may open things on, with what they run. */
export function readyEntries(): HostEnvironmentsEntry[] {
  const { entries, order } = useEnvironmentsStore.getState();
  return order
    .map((key) => entries[key])
    .filter((entry): entry is HostEnvironmentsEntry => !!entry && listableEnvironments(entry.environments).length > 0);
}

/**
 * What a host runs that is worth listing it for. tmux is installed nearly
 * everywhere, and one that keeps no session is nothing a host runs.
 */
export function listableEnvironments(environments: readonly HostEnvironment[]): HostEnvironment[] {
  return environments.filter((environment) => environment.kind !== 'tmux' || environment.sessions.length > 0);
}

/** Open the panel on one host, reading it (and connecting, asking as needed) if nothing is known yet. */
export function showHostEnvironments(host: EnvironmentHost): void {
  const store = useEnvironmentsStore.getState();
  const entry = store.entries[host.key];
  store.update(host, entry ? { automatic: false } : { status: 'offline', automatic: false });
  useUiStore.getState().setEnvironmentsPanel({ hostKey: host.key });
}

/** The workload a pod belongs to: a ReplicaSet's pods belong to its Deployment. */
export function podWorkload(pod: KubernetesPod): { kind: string; name: string } | undefined {
  if (!pod.owner) return undefined;
  if (pod.owner.kind === 'ReplicaSet') {
    const deployment = /^(.+)-[a-z0-9]{5,10}$/.exec(pod.owner.name)?.[1];
    if (deployment) return { kind: 'Deployment', name: deployment };
  }
  return pod.owner;
}
