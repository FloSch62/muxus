import {
  isKeptTarget,
  sessionServer,
  type EnvironmentActionResponse,
  type KeptAction,
  type RexSession,
  type RexTerminal,
  type SessionServer,
} from '@muxus/shared';
import type { DialHandlers } from './api/dial.js';
import { fetchKeptSessions, runEnvironmentAction, type EnvironmentSource } from './api/environments.js';
import { ApiError } from './api/http.js';
import { confirmDiscardRemoteEditors } from './editor/remote-editor-registry.js';
import { windowDialHandlers } from './dial-prompts.js';
import {
  connectionKept,
  dropConnection,
  environmentSource,
  hostConnected,
  keepConnection,
  keptConnectionKeys,
  keepsRexCurrent,
  liveConnectionFor,
  releaseKeptConnection,
} from './environments.js';
import { useEnvironmentsStore, type EnvironmentHost } from './state/environments.js';
import { refreshWslDistributions, wslRunning } from './wsl-hosts.js';
import { usePrefsStore } from './state/prefs.js';
import {
  recordHasServer,
  recordKeepsSessions,
  rexRecordHost,
  useRexHostsStore,
  type KeptFound,
} from './state/rex-hosts.js';
import { groupKey, keptSession } from './state/tab-groups.js';
import { useTabsStore, type TerminalTab } from './state/tabs.js';
import { showToast } from './state/toast.js';
import { automaticTitle, automaticTitlePatch } from './tab-titles.js';
import { serverName, rexTerminalById } from './rex-session-info.js';
import {
  rexProfile,
  hostSuffix,
  tabKeptSource,
  rexTabs,
  rexSessionTabs,
  attachedTab,
  openRexTerminal,
  openRexSession,
  rexHostOfTab,
  followRexReading,
} from './rex-tabs.js';

export {
  serverName,
  keptServersLabel,
  rexTerminals,
  rexOwnTitle,
  rexWindowOf,
  rexGivenName,
  rexCalled,
  rexTerminalName,
  rexOnlyTerminalCalled,
  rexWhereabouts,
  rexWindowName,
  rexTabTitle,
  rexStatusLabel,
  rexWaitsFor,
  rexStatusHint,
  rexMostUrgent,
  rexWaiting,
} from './rex-session-info.js';
export {
  rexProfile,
  rexTabs,
  rexSessionTabs,
  closeRexSessionTabs,
  closeEndedRexTabs,
  closeRexTabs,
  openRexTerminal,
  rexLayoutTerminals,
  openRexWindow,
  openRexSession,
  connectInRex,
  sessionServersOf,
  startableServersOf,
  newTerminalServers,
  newTerminalsServer,
  newKeptSession,
  rexTabAttached,
  tabServer,
  isRexTab,
  showsRexTerminal,
  keptTerminalCwd,
  rexSiblingProfile,
  followRexReading,
} from './rex-tabs.js';

/*
 * Sessions a server on a host keeps running, whether or not a tab shows them.
 * Two servers do that: Rex, and tmux. Both are described the same way, as
 * sessions of windows of terminals, each session saying which server keeps
 * it, so one set of rules lists, opens and follows them. Rex was the first,
 * which is why the names here say `rex` where they mean either.
 */

/** How often a host is read again because its server said that something changed. */
const NEWS_READ_MS = 700;
/** Hosts with a reading on the way for news, and whether more news came in since it was asked for. */
const newsReads = new Map<string, { timer: ReturnType<typeof setTimeout>; again: boolean }>();

function readForNews(host: EnvironmentHost): void {
  const under = newsReads.get(host.key);
  if (under) {
    under.again = true;
    return;
  }
  const entry = {
    // A reading that is on its way may have been taken before the news.
    again: reading.has(host.key),
    timer: setTimeout(() => {
      newsReads.delete(host.key);
      if (entry.again) readForNews(host);
    }, NEWS_READ_MS),
  };
  newsReads.set(host.key, entry);
  void refreshRex(host);
}

/**
 * The server of the session a tab shows said that something about it changed.
 * With a `name` the session was renamed, by a person or by a program in it:
 * the tab asks for it by that name from now on, and a title Muxus gave the
 * tab follows at once. Either way the host is read again right away, so the
 * lists and the other tabs of the session say the same without waiting for
 * the next look, and also while no list is on screen to look.
 */
export function rexTabNews(tabId: string, name?: string): void {
  const store = useTabsStore.getState();
  const tab = store.tabs.find((candidate) => candidate.id === tabId);
  const profile = tab?.profile;
  if (!tab || !profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return;
  const target = profile.environment;
  if (!isKeptTarget(target) || !target.session || !target.block) return;
  const host = rexHostOfTab(tab);
  if (name && name !== target.name) {
    store.setRexTerminal(tabId, { session: target.session, block: target.block, name });
    // Where the host's sessions are listed the reading below renames the tab,
    // as it knows the session's terminals. Without one the name is all there is.
    const title = automaticTitle(tab);
    if (!host && target.name && (title === target.name || title.startsWith(`${target.name} · `))) {
      store.update(tabId, automaticTitlePatch(tab, `${name}${title.slice(target.name.length)}`));
    }
  }
  if (host) readForNews(host);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const reading = new Set<string>();
/** Readings in a row that failed over a connection that still looks up, by host key. */
const failedReadings = new Map<string, number>();
/** What the last reading of a host found: something that keeps sessions, or why there was nothing to list. */
const lastReadings = new Map<string, { found: boolean; problem?: string }>();

/**
 * Read what a host keeps running again, in Rex and in tmux, over whatever
 * connection there is. The result is what the sidebar lists and is kept for
 * the next run; the panel's entry for the host, when it has one, follows.
 * `fresh` asks the host itself where a reading of the last seconds would do.
 */
export async function refreshRex(host: EnvironmentHost, options: { fresh?: boolean } = {}): Promise<void> {
  if (reading.has(host.key)) return;
  reading.add(host.key);
  const rex = useRexHostsStore.getState();
  let source: EnvironmentSource | undefined;
  try {
    source = await environmentSource(host, false);
    if (!source) {
      if (host.wsl) rex.stopped(host.key);
      if (rex.links[host.key]?.state === 'live') rex.setLink(host.key, { state: 'offline' });
      return;
    }
    const result = await fetchKeptSessions(source, options.fresh);
    failedReadings.delete(host.key);
    // A server that could not be asked just now keeps the sessions it was known to have.
    const found: KeptFound = {
      ...(result.rex.environment ? { rex: result.rex.environment } : result.rex.problem ? { rex: 'unread' } : {}),
      ...(result.tmux.problem ? { tmux: 'unread' } : result.tmux.environment ? { tmux: result.tmux.environment } : {}),
    };
    const problem = result.rex.problem ?? (result.tmux.problem ? `tmux: ${result.tmux.problem}` : undefined);
    rex.remember(host, found);
    const record = useRexHostsStore.getState().hosts[host.key];
    lastReadings.set(host.key, { found: recordKeepsSessions(record), ...(problem ? { problem } : {}) });
    if (record || problem) rex.setLink(host.key, { state: 'live', ...(problem ? { problem } : {}) });
    // Nothing there keeps a session, or no longer: nothing to stay connected for.
    if (!recordKeepsSessions(record) && !problem) stopKeepingRex(host.key);
    const store = useEnvironmentsStore.getState();
    const entry = store.entries[host.key];
    if (!entry) return;
    const others = entry.environments.filter((environment) => environment.kind !== 'rex' && environment.kind !== 'tmux');
    const problems = entry.problems.filter((entry) => entry.provider !== 'rex' && entry.provider !== 'tmux');
    store.update(host, {
      environments: [
        ...others,
        ...(result.rex.environment ? [result.rex.environment] : []),
        ...(result.tmux.environment ? [result.tmux.environment] : []),
      ],
      problems: [
        ...problems,
        ...(result.rex.problem ? [{ provider: 'rex' as const, message: result.rex.problem }] : []),
        ...(result.tmux.problem ? [{ provider: 'tmux' as const, message: result.tmux.problem }] : []),
      ],
    });
  } catch (error) {
    if (!source) return;
    if (error instanceof ApiError && error.status === 404) {
      // The connection the reading went over is gone: the next look finds another, or none.
      dropConnection(host, source);
      return;
    }
    if (error instanceof ApiError && error.status === 409 && source.kind === 'wsl') {
      // The distribution stopped since it was last listed, and what it kept with it.
      rex.stopped(host.key);
      rex.setLink(host.key, { state: 'offline' });
      void refreshWslDistributions().catch(() => undefined);
      return;
    }
    // The connection is there, but the reading did not come back over it:
    // a network that stopped answering, or a host that lets no further
    // command in beside a shell (MaxSessions). One slip is let pass; after two
    // in a row the list says that it is not current, and why. A connection
    // that is in fact dead notices by itself and is then made again.
    const failures = (failedReadings.get(host.key) ?? 0) + 1;
    failedReadings.set(host.key, failures);
    if (failures >= 2) {
      const said = error instanceof Error ? error.message : String(error);
      rex.setLink(host.key, { state: 'live', problem: `The sessions could not be read just now: ${said}` });
    }
  } finally {
    reading.delete(host.key);
  }
}

// ---------------------------------------------------------------------------
// Staying connected for the list
// ---------------------------------------------------------------------------
//
// The sidebar can display cached sessions with no SSH connection. Only hosts
// selected for monitoring keep a separate login beyond a tab or a user action.

/** What the background has tried for a host in this run. */
interface QuietTries {
  /** A connection was up at some point in this run. */
  reached: boolean;
  triedAt: number;
  /** Tries in a row that did not get through. */
  failures: number;
}
const quietTries = new Map<string, QuietTries>();
/** How soon a connection that dropped is made again. */
const QUIET_REDIAL_MS = 3_000;
/** The first wait after a try that did not get through; it doubles up to the longest. */
const QUIET_RETRY_MS = 15_000;
const QUIET_RETRY_MAX_MS = 5 * 60_000;
/** After this many tries in a row the background stops until something changes. */
const QUIET_RETRY_LIMIT = 12;
/** Background logins under way at once: a list of unreachable hosts must not hold up the rest for long. */
const QUIET_PARALLEL = 6;
let quietRunning = 0;

function quietTryDue(key: string): boolean {
  const tries = quietTries.get(key);
  if (!tries) return true;
  if (tries.failures >= QUIET_RETRY_LIMIT) return false;
  const wait =
    tries.failures === 0 ? QUIET_REDIAL_MS : Math.min(QUIET_RETRY_MAX_MS, QUIET_RETRY_MS * 2 ** (tries.failures - 1));
  return Date.now() - tries.triedAt >= wait;
}

/**
 * The network may lead somewhere else now: the computer came back online, or
 * the person came back to the window, perhaps after joining a VPN. Hosts that
 * could not be reached are tried again at the next look instead of after the
 * rest of their wait. Tries of the last seconds stand, so coming and going
 * between windows does not turn into a stream of logins.
 */
export function retryUnreachableRexHosts(): void {
  const now = Date.now();
  for (const [key, tries] of quietTries) {
    if (tries.failures === 0 || now - tries.triedAt < QUIET_RETRY_MS) continue;
    quietTries.set(key, { ...tries, failures: 1, triedAt: 0 });
  }
}

/**
 * Hosts the person disconnected from: nothing connects to them again in the
 * background until they ask for the host, by connecting or by opening one of
 * its sessions. Kept for this run only.
 */
const released = new Set<string>();
/** Logins a person asked for that are under way: a second request for the host waits for the first. */
const asking = new Map<string, { abort: AbortController; done: Promise<boolean> }>();
/** The tab connection last tried to hold on to, by host key, so one that cannot be shared is tried once. */
const adoptionTried = new Map<string, string>();

function monitoring(host: EnvironmentHost): boolean {
  return !host.systemOpenSsh && !released.has(host.key) && keepsRexCurrent(host.key);
}

/** A read, attach or command may share a single login with another action. */
const activeRequests = new Map<string, number>();
const handoffs = new Map<string, () => void>();

function releaseAfterUse(host: EnvironmentHost): void {
  const { key } = host;
  if (activeRequests.has(key) || !connectionKept(key) || monitoring(host)) return;
  // A newly opened tab acquires its own SSH lease asynchronously. Keep the
  // login until it attaches, fails or closes so it needn't authenticate twice.
  const attaching = () =>
    !liveConnectionFor(host) &&
    rexTabs(useTabsStore.getState().tabs, host).some((tab) => tab.connectOnMount && tab.status === 'connecting');
  if (attaching()) {
    if (!handoffs.has(key)) {
      handoffs.set(key, useTabsStore.subscribe((state, previous) => {
        if (state.tabs === previous.tabs || attaching()) return;
        clearHandoff(key);
        releaseAfterUse(host);
      }));
    }
    return;
  }
  stopKeepingRex(key);
  if (!hostConnected(host)) useRexHostsStore.getState().setLink(key, { state: 'offline' });
}

function clearHandoff(key: string): void {
  handoffs.get(key)?.();
  handoffs.delete(key);
}

async function withRexAccess<T>(host: EnvironmentHost, run: () => Promise<T>): Promise<T> {
  if (!host.profile) return run();
  const { key } = host;
  activeRequests.set(key, (activeRequests.get(key) ?? 0) + 1);
  try {
    return await run();
  } finally {
    const remaining = activeRequests.get(key)! - 1;
    if (remaining) activeRequests.set(key, remaining);
    else {
      activeRequests.delete(key);
      releaseAfterUse(host);
    }
  }
}

export function setRexMonitoring(host: EnvironmentHost, enabled: boolean): void {
  if (enabled) released.delete(host.key);
  useRexHostsStore.getState().setMonitoring(host.key, enabled);
  if (enabled) void tendRexHost(host);
}

/** What happens when a connection kept for a host goes away by itself. */
function keptClosed(host: EnvironmentHost): () => void {
  return () => {
    // It was up, so it is made again soon, where that takes no answer.
    quietTries.set(host.key, { reached: true, triedAt: Date.now(), failures: 0 });
    if (hostConnected(host)) return;
    const asks = useRexHostsStore.getState().hosts[host.key]?.asks;
    useRexHostsStore.getState().setLink(host.key, { state: 'offline', ...(asks ? { reason: 'login' as const } : {}) });
  };
}

/** One background login. Nothing on screen says it is under way: only its result shows. */
async function connectQuietly(host: EnvironmentHost): Promise<boolean> {
  const rex = useRexHostsStore.getState();
  const previous = quietTries.get(host.key);
  quietRunning += 1;
  let result: Awaited<ReturnType<typeof keepConnection>>;
  try {
    result = await keepConnection(host, 'quiet', { onClosed: keptClosed(host) });
  } finally {
    quietRunning -= 1;
  }
  if (result.reached && !monitoring(host)) {
    releaseAfterUse(host);
    return false;
  }
  if (result.reached) {
    quietTries.set(host.key, { reached: true, triedAt: Date.now(), failures: 0 });
    rex.setAsks(host.key, false);
    await refreshRex(host);
    return true;
  }
  // A person's own attempt took over: its result is the one that counts.
  if (result.cancelled) return false;
  if (result.unanswered) {
    // Not something waiting helps with, and not something to knock for again.
    rex.setAsks(host.key, true);
    rex.setLink(host.key, { state: 'offline', reason: 'login' });
    return false;
  }
  quietTries.set(host.key, {
    reached: previous?.reached ?? false,
    triedAt: Date.now(),
    failures: (previous?.failures ?? 0) + 1,
  });
  rex.setLink(host.key, {
    state: 'offline',
    reason: 'unreachable',
    ...(result.problem ? { problem: result.problem } : {}),
  });
  return false;
}

/** Read the list on demand. A successful read does not require staying connected. */
export function connectRexHost(host: EnvironmentHost): Promise<boolean> {
  return withRexAccess(host, () => ensureRexConnection(host));
}

function ensureRexConnection(host: EnvironmentHost): Promise<boolean> {
  // Asking for the host takes back an earlier "disconnect".
  released.delete(host.key);
  if (hostConnected(host)) return Promise.resolve(true);
  if (!host.profile || host.systemOpenSsh) return Promise.resolve(false);
  const under = asking.get(host.key);
  if (under) return under.done;
  const abort = new AbortController();
  const done = askedConnect(host, abort.signal).finally(() => {
    if (asking.get(host.key)?.abort === abort) asking.delete(host.key);
  });
  asking.set(host.key, { abort, done });
  return done;
}

async function askedConnect(host: EnvironmentHost, signal: AbortSignal): Promise<boolean> {
  const rex = useRexHostsStore.getState();
  let handlers: DialHandlers;
  try {
    handlers = windowDialHandlers(signal);
  } catch (error) {
    showToast('error', `Could not connect to ${host.label}.`, error instanceof Error ? error.message : String(error));
    return false;
  }
  rex.setLink(host.key, { state: 'connecting' });
  // What the login needed from the person decides how the host is treated in
  // the background afterwards.
  let asked = false;
  let dismissed = false;
  const result = await keepConnection(
    host,
    {
      onAuthPrompt: async (request) => {
        asked = true;
        const answer = await handlers.onAuthPrompt(request);
        if (answer === null) dismissed = true;
        return answer;
      },
      onHostKey: async (request) => {
        const accept = await handlers.onHostKey(request);
        // A key that was accepted is known from now on: only a refusal leaves the question open.
        if (!accept) {
          asked = true;
          dismissed = true;
        }
        return accept;
      },
    },
    { onClosed: keptClosed(host), signal },
  );
  if (result.reached) {
    quietTries.set(host.key, { reached: true, triedAt: Date.now(), failures: 0 });
    await refreshRex(host);
    // After the reading: a host that was added just now is only known from there on.
    rex.setAsks(host.key, asked);
    // Nothing was read over it after all: say so rather than leave "connecting".
    if (useRexHostsStore.getState().links[host.key]?.state === 'connecting') {
      useRexHostsStore.getState().setLink(host.key, { state: 'live' });
    }
    return true;
  }
  if (asked) rex.setAsks(host.key, true);
  const asks = asked || !!useRexHostsStore.getState().hosts[host.key]?.asks;
  if (result.cancelled || dismissed) {
    // Their own doing: nothing to tell them.
    rex.setLink(host.key, { state: 'offline', ...(asks ? { reason: 'login' as const } : {}) });
    return false;
  }
  rex.setLink(host.key, {
    state: 'offline',
    reason: asked ? 'login' : 'unreachable',
    ...(result.problem ? { problem: result.problem } : {}),
  });
  showToast('error', `Could not connect to ${host.label}.`, result.problem);
  return false;
}

/** Give up on a login the person asked for and is waiting on. */
export function cancelRexConnect(key: string): void {
  asking.get(key)?.abort.abort();
}

/** Let go of the connection kept for a host's sessions. Tabs keep theirs. */
export function stopKeepingRex(key: string): void {
  clearHandoff(key);
  if (connectionKept(key)) releaseKeptConnection(key);
  quietTries.delete(key);
  adoptionTried.delete(key);
}

/** Whether Muxus holds a connection of its own to the host for its sessions. */
export function rexConnectionKept(key: string): boolean {
  return connectionKept(key);
}

/**
 * Close the connection Muxus keeps to a host for its sessions, and leave it
 * closed. The sessions run on; they are listed as last read. Tabs keep their
 * own connection, and the list stays current through it while one is open.
 */
export function disconnectRexHost(host: EnvironmentHost): void {
  released.add(host.key);
  cancelRexConnect(host.key);
  stopKeepingRex(host.key);
  if (!hostConnected(host)) useRexHostsStore.getState().setLink(host.key, { state: 'offline' });
}

// A settings window can disable monitoring even with the sidebar unmounted.
usePrefsStore.subscribe((prefs, previous) => {
  if (!previous.rexStayConnected || prefs.rexStayConnected) return;
  for (const key of keptConnectionKeys()) {
    const record = useRexHostsStore.getState().hosts[key];
    if (record) releaseAfterUse(rexRecordHost(record));
  }
});

/**
 * One look at a host the list shows. A host that can be read is read, and a
 * connection a tab made to it is held on to, so the list stays current after
 * the tab closes without another login. A host that cannot is connected to in
 * the background when the setting allows it, its login asks nothing, and a
 * try is due.
 */
export async function tendRexHost(host: EnvironmentHost): Promise<void> {
  const key = host.key;
  const background = monitoring(host);
  if (hostConnected(host)) {
    await refreshRex(host);
    if (!background || !monitoring(host) || !host.profile || connectionKept(key)) return;
    const tab = liveConnectionFor(host);
    if (!tab || adoptionTried.get(key) === tab) return;
    adoptionTried.set(key, tab);
    // Joins the tab's transport: no login, and none is attempted behind it.
    void keepConnection(host, 'quiet', { onClosed: keptClosed(host) }).then(() => releaseAfterUse(host));
    return;
  }
  const rex = useRexHostsStore.getState();
  const link = rex.links[key];
  if (host.wsl) {
    // Never started for a list: what a stopped distribution kept is gone, and it says so.
    rex.stopped(key);
    if (link?.state !== 'offline') rex.setLink(key, { state: 'offline' });
    return;
  }
  if (link?.state === 'connecting') return;
  const asks = !!rex.hosts[key]?.asks;
  if (!background) {
    if (link?.state !== 'offline') rex.setLink(key, { state: 'offline', ...(asks ? { reason: 'login' as const } : {}) });
    return;
  }
  if (asks) {
    if (link?.state !== 'offline' || link.reason !== 'login') rex.setLink(key, { state: 'offline', reason: 'login' });
    return;
  }
  // What the last try said stays on screen until the next one replaces it.
  if (link?.state !== 'offline') rex.setLink(key, { state: 'offline' });
  if (!quietTryDue(key) || quietRunning >= QUIET_PARALLEL) return;
  await connectQuietly(host);
}

/**
 * Open a session, or one terminal of it, from the list. What is listed of a
 * host nothing is connected to is what was last read, so the host is read
 * first: a session that ended in the meantime is said to be gone instead of
 * being started again under its name, and one that changed opens as it is now.
 * Connecting asks what the login needs once, here; the tabs ride on that
 * connection.
 */
export async function openListedRexSession(
  host: EnvironmentHost,
  session: RexSession,
  terminal?: RexTerminal,
): Promise<void> {
  const open = () => (terminal ? void openRexTerminal(host, session, terminal) : openRexSession(host, session));
  // Its tabs are on screen: showing them needs no reading.
  if (rexTabs(useTabsStore.getState().tabs, host, session).length > 0) return open();
  if (hostConnected(host) && useRexHostsStore.getState().links[host.key]?.state === 'live') return open();
  return withRexAccess(host, () => attachListedSession(host, session, terminal));
}

async function attachListedSession(host: EnvironmentHost, session: RexSession, terminal?: RexTerminal): Promise<void> {
  if (!(await ensureRexConnection(host))) return;
  await refreshRex(host);
  const record = useRexHostsStore.getState().hosts[host.key];
  const current = record?.sessions.find((candidate) => candidate.id === session.id);
  if (!current) {
    showToast('info', `${session.label} no longer runs on ${host.label}.`);
    return;
  }
  const still = terminal && rexTerminalById(current, terminal.id);
  if (terminal && !still) {
    showToast('info', `That terminal of ${session.label} has been closed.`);
    return;
  }
  if (still) openRexTerminal(host, current, still);
  else openRexSession(host, current);
}

/**
 * The host a typed destination stands for: `user@host`, an alias from the SSH
 * config, `host:port`. Keyed like a tab that was opened by typing the same.
 */
export function typedRexHost(text: string): EnvironmentHost | undefined {
  const target = text.trim();
  if (!target || /\s/.test(target)) return undefined;
  return { key: `target:${target}`, label: target, profile: { kind: 'ssh', target } };
}

/** How asking for a host's Rex sessions ended. */
export type RexHostAdded =
  /** Its sessions are in the list. */
  | { added: true }
  /** Not in the list, and why, unless the person was already told or gave up themselves. */
  | { added: false; problem?: string };

/**
 * Put a host's Rex sessions in the list because the person asked for them:
 * the host itself, without waiting for Muxus to come across Rex there. It is
 * connected to, which asks what its login needs, and its Rex server is read.
 * A host without Rex is said to have none and is not listed.
 */
export function addRexHost(host: EnvironmentHost): Promise<RexHostAdded> {
  return withRexAccess(host, () => readNewHost(host));
}

async function readNewHost(host: EnvironmentHost): Promise<RexHostAdded> {
  const connected = hostConnected(host);
  lastReadings.delete(host.key);
  // A failed connection has been told to the person where they asked for it.
  if (!(await ensureRexConnection(host))) return { added: false };
  // Connecting reads the host; a host that was connected already is read now.
  if (connected || !lastReadings.has(host.key)) await refreshRex(host);
  const rex = useRexHostsStore.getState();
  if (recordKeepsSessions(rex.hosts[host.key])) {
    rex.setHidden(host.key, false);
    rex.setCollapsed(host.key, false);
    return { added: true };
  }
  // Nothing to list, so nothing to keep a connection for.
  stopKeepingRex(host.key);
  const reading = lastReadings.get(host.key);
  if (reading?.problem) return { added: false, problem: reading.problem };
  if (reading) {
    const where = host.profile ? `on ${host.label}` : host.wsl ? `in ${host.label}` : 'on this computer';
    return {
      added: false,
      problem: recordHasServer(rex.hosts[host.key], 'tmux')
        ? `tmux keeps no session ${where}, and Rex is not installed there.`
        : `Neither Rex nor tmux is installed ${where}.`,
    };
  }
  return { added: false, problem: `${host.label} could not be read.` };
}

// ---------------------------------------------------------------------------
// Acting
// ---------------------------------------------------------------------------

/**
 * Where to ask a host's Rex server for something. A host nothing is connected
 * to is connected to first, which asks the person what its login needs;
 * nothing when that did not work out, which they have been told.
 */
async function rexSource(host: EnvironmentHost): Promise<EnvironmentSource | undefined> {
  // A distribution that is stopped is started by what is asked of it.
  if (host.wsl) return { kind: 'wsl', distribution: host.wsl };
  const ready = await environmentSource(host, false);
  if (ready) return ready;
  return (await ensureRexConnection(host)) ? environmentSource(host, false) : undefined;
}

/** Ask a host's Rex server or its tmux for something and read it again. Failures are shown, not thrown. */
export function rexAct(
  host: EnvironmentHost,
  action: KeptAction,
  onSuccess?: (result: EnvironmentActionResponse) => void,
): Promise<EnvironmentActionResponse | undefined> {
  return withRexAccess(host, async () => {
    const result = await performKeptAction(host, action, rexSource(host));
    if (result) onSuccess?.(result);
    return result;
  });
}

async function performKeptAction(
  host: EnvironmentHost | undefined,
  action: KeptAction,
  destination: EnvironmentSource | Promise<EnvironmentSource | undefined>,
): Promise<EnvironmentActionResponse | undefined> {
  try {
    const source = await destination;
    if (!source) return undefined;
    const result = await runEnvironmentAction(source, action);
    if (!result.ok) {
      showToast('error', result.output || `${serverName(action.kind)} refused.`);
      return undefined;
    }
    return result;
  } catch (error) {
    showToast('error', error instanceof Error ? error.message : String(error));
    return undefined;
  } finally {
    // What was asked may have started the distribution: it is read as running from here on.
    if (host?.wsl && !wslRunning(host.wsl)) await refreshWslDistributions().catch(() => undefined);
    if (host) {
      // Finish the read before returning a temporary login. An existing
      // terminal or monitor can refresh without delaying the action.
      const refresh = refreshRex(host);
      if (connectionKept(host.key) && !monitoring(host)) await refresh;
    }
  }
}

export function canEndTabSession(tab: TerminalTab): boolean {
  return !tab.tool && tab.status === 'connected' && !!keptSession(tab.profile)?.session &&
    (tab.profile?.kind === 'local' || !!tab.connId);
}

export function canEndTabTerminal(tab: TerminalTab): boolean {
  return canEndTabSession(tab) && !!keptSession(tab.profile)?.block;
}

/** A terminal may have been replaced or reattached while a confirmation was open. */
function sameAttachment(current: TerminalTab, requested: TerminalTab): boolean {
  return current.id === requested.id && groupKey(current) === groupKey(requested) &&
    keptSession(current.profile)?.block === keptSession(requested.profile)?.block &&
    current.reconnectRequest === requested.reconnectRequest;
}

/** Use the live attachment's exact login, even if the host isn't listed in the sidebar. */
export async function closeKeptAttachment(
  tab: TerminalTab,
  action: 'detach' | 'close-terminal' | 'end-session',
): Promise<void> {
  const target = keptSession(tab.profile);
  if (!target?.session || !canEndTabSession(tab)) return;
  if (action !== 'end-session' && !target.block) return;
  const affected = action === 'end-session' ? rexSessionTabs(useTabsStore.getState().tabs, tab) : [tab];
  if (!(await confirmDiscardRemoteEditors(affected.map((item) => item.id)))) return;
  const current = useTabsStore.getState().tabs.find((item) => item.id === tab.id);
  if (!current || !canEndTabSession(current) || current.connId !== tab.connId || !sameAttachment(current, tab)) {
    showToast('warning', 'The terminal changed. Check the tab and try again.');
    return;
  }
  if (action === 'detach') {
    useTabsStore.getState().close(tab.id);
    return;
  }
  const request: KeptAction = action === 'end-session'
    ? { kind: target.kind, action, session: target.session }
    : { kind: target.kind, action, session: target.session, block: target.block! };
  const ended = await performKeptAction(rexHostOfTab(tab), request, Promise.resolve(tabKeptSource(tab)));
  if (!ended) return;
  const store = useTabsStore.getState();
  const remaining = new Map(store.tabs.map((item) => [item.id, item]));
  // An exit event can clear the connection id before the action response arrives.
  for (const previous of affected) {
    const item = remaining.get(previous.id);
    if (item && sameAttachment(item, previous)) store.close(item.id);
  }
}

/** Open the terminal an action made. */
function openMade(
  host: EnvironmentHost,
  made: EnvironmentActionResponse | undefined,
  server: SessionServer,
  session?: RexSession,
  split?: { source: string; direction: 'right' | 'down' },
): void {
  const terminal = made?.made;
  if (!terminal) return;
  const name = terminal.name ?? session?.label ?? serverName(server);
  const store = useTabsStore.getState();
  const profile = rexProfile(host, { session: terminal.session, ...(terminal.block ? { block: terminal.block } : {}), name }, server);
  const title = `${name}${hostSuffix(host)}`;
  if (split && store.groups) {
    store.openPane({ profile, title, color: host.color }, undefined, split);
    return;
  }
  const id = store.open(profile, title);
  if (host.color) store.update(id, { color: host.color });
}

/** Start a session with one shell and attach to it. An empty name lets the server pick one. */
export async function newRexSession(host: EnvironmentHost, name?: string, server: SessionServer = 'rex'): Promise<void> {
  await rexAct(host, { kind: server, action: 'new-session', ...(name ? { name } : {}) },
    (made) => openMade(host, made, server));
}

/** A new terminal in a window of its own in a session, attached in a new tab. */
export async function newRexTerminal(host: EnvironmentHost, session: RexSession): Promise<void> {
  const server = sessionServer(session);
  await rexAct(host, { kind: server, action: 'new-window', session: session.id },
    (made) => openMade(host, made, server, session));
}

/**
 * A new terminal beside or below an existing one, split off on the server
 * that keeps it, and opened here in a pane on the same side of the tab that
 * shows the existing one.
 */
export async function splitRexTerminal(
  host: EnvironmentHost,
  session: RexSession,
  terminal: RexTerminal,
  direction: 'right' | 'down',
): Promise<void> {
  const server = sessionServer(session);
  await rexAct(host, { kind: server, action: 'split', session: session.id, block: terminal.id, direction }, (made) => {
    if (!made.made) return;
    const beside = attachedTab(host, session, terminal.id);
    const pane = beside ? useTabsStore.getState().tabs.find((tab) => tab.id === beside)?.paneId : undefined;
    if (pane) {
      const added = useTabsStore.getState().split(pane, direction);
      if (added) useTabsStore.getState().focusPane(added);
    }
    openMade(host, made, server, session, beside ? { source: beside, direction } : undefined);
  });
}

useRexHostsStore.subscribe((state, earlier) => {
  if (state.hosts === earlier.hosts) return;
  // A second window can turn off monitoring, hide the host or forget it.
  for (const key of keptConnectionKeys()) {
    const before = earlier.hosts[key];
    if (before && before !== state.hosts[key] && !keepsRexCurrent(key)) releaseAfterUse(rexRecordHost(before));
  }
  for (const [key, record] of Object.entries(state.hosts)) {
    const previous = earlier.hosts[key];
    if (previous && previous !== record && previous.sessions !== record.sessions) followRexReading(record);
  }
});
