import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  sessionServer,
  type RexEnvironment,
  type RexSession,
  type SessionServer,
  type SshProfile,
  type TmuxEnvironment,
} from '@muxus/shared';
import type { EnvironmentHost } from './environments.js';
import { muxusStateStorage, onStateItemChange } from './persist-storage.js';

/** Enough for every host a person has Rex on; the oldest are dropped beyond it. */
const MAX_HOSTS = 200;

/** Folded hosts remembered; the oldest are unfolded again beyond it. */
const MAX_COLLAPSED = 500;

/** How exactly the time of a reading is kept while nothing else changes. */
const SEEN_GRAIN_MS = 60_000;

/**
 * A host on which something was found that keeps sessions running, Rex or
 * tmux, with its sessions as they were last read.
 */
export interface RexHostRecord {
  key: string;
  label: string;
  /** How sessions on the host connect; absent for this computer and for a WSL distribution on it. */
  profile?: SshProfile;
  /** The WSL distribution the host is. */
  wsl?: string;
  color?: string;
  systemOpenSsh?: boolean;
  /** The version of the host's Rex. */
  version?: string;
  /** Whether the user's Rex server was running at the last reading. */
  running: boolean;
  /**
   * What was found on the host that keeps sessions. Absent: Rex alone, which
   * is what a record from before tmux was read says.
   */
  servers?: SessionServer[];
  /** The host's tmux: its version, and why tabs cannot attach to it when they cannot. */
  tmux?: { version?: string; unsupported?: string };
  /** The sessions of every server found, each saying which one keeps it. */
  sessions: RexSession[];
  /**
   * The ids of its sessions in the order the person arranged them. Absent
   * until they did: the sessions are then listed as the server lists them.
   */
  sessionOrder?: string[];
  /** When the sessions were last read, in milliseconds since the epoch. */
  seenAt: number;
  /** Taken out of the sidebar by hand; finding Rex there again does not bring it back. */
  hidden?: boolean;
  /** Explicitly monitor this host even when no terminal is open. */
  monitorSessions?: boolean;
  /**
   * The host's login asks for something only a person can give: a password, a
   * code, a passphrase, its host key, a security key to touch. Muxus does not
   * connect to such a host in the background; it waits to be asked.
   */
  asks?: boolean;
}

/**
 * How current a host's sessions are. `live` is read over a connection that is
 * up, `connecting` is on its way there, and `offline` shows what was last
 * seen: nothing is connected to the host.
 */
export type RexLinkState = 'live' | 'connecting' | 'offline';

export interface RexLink {
  state: RexLinkState;
  /**
   * Why nothing is connected, when Muxus tried: `login` waits for the person
   * to sign in, `unreachable` is a host the network does not lead to now.
   * Absent while nothing was tried, and after the person disconnected.
   */
  reason?: 'login' | 'unreachable';
  /** What the last try said, or what the Rex server reported. */
  problem?: string;
}

interface RexHostsState {
  hosts: Record<string, RexHostRecord>;
  /** Host keys in the order Rex was found on them. */
  order: string[];
  /**
   * Sidebar hosts whose sessions are folded away, by the key of their row.
   * Any host that lists something beneath it: its Rex sessions, or the tabs
   * open to it, so a key here need not be a host Rex was found on.
   */
  collapsed: string[];
  /** Per host, for this run only. */
  links: Record<string, RexLink>;
  /**
   * Keep what a host's servers said. A host on which neither was found is
   * forgotten.
   */
  remember: (host: EnvironmentHost, found: KeptFound) => void;
  /** Nothing keeps sessions on the host any more, or the host itself is gone. */
  forget: (key: string) => void;
  /**
   * A host that was only typed has been saved: what was read of it goes on
   * under the saved host, which is read again from there on.
   */
  adopt: (from: string, host: EnvironmentHost) => void;
  setHidden: (key: string, hidden: boolean) => void;
  setMonitoring: (key: string, enabled: boolean) => void;
  setAsks: (key: string, asks: boolean) => void;
  setCollapsed: (key: string, collapsed: boolean) => void;
  setLink: (key: string, link: RexLink) => void;
  /**
   * The host itself stopped, as a WSL distribution does: nothing it kept
   * running is left. What was found on it stays known, so that a session can
   * be started there again.
   */
  stopped: (key: string) => void;
  /** Move one of a host's sessions to sit before or after another of them. */
  placeSession: (key: string, session: string, target: string, edge: 'before' | 'after') => void;
}

/**
 * What a reading found on a host. A server that is absent is not there; one
 * that is `unread` could not be asked just now, and what was known of it stays.
 */
export interface KeptFound {
  rex?: RexEnvironment | 'unread';
  tmux?: TmuxEnvironment | 'unread';
}

/** Whether a server was found on a host. */
export function recordHasServer(
  record: Pick<RexHostRecord, 'servers'> | undefined,
  server: SessionServer,
): boolean {
  return !!record && (record.servers ?? ['rex']).includes(server);
}

/**
 * Whether a host belongs in the lists of what hosts keep running: Rex was
 * found on it, or its tmux has a session. tmux is installed nearly everywhere,
 * and a host on which it keeps nothing has nothing to list.
 */
export function recordKeepsSessions(record: Pick<RexHostRecord, 'servers' | 'sessions'> | undefined): boolean {
  return !!record && (recordHasServer(record, 'rex') || record.sessions.length > 0);
}

/** Whether the lists show a host: it has something to list, and was not taken out of them by hand. */
export function recordListed(record: Pick<RexHostRecord, 'servers' | 'sessions' | 'hidden'> | undefined): boolean {
  return !!record && !record.hidden && recordKeepsSessions(record);
}

/** A host's record after a reading, or nothing when no server is left on it. */
function recordAfter(
  host: EnvironmentHost,
  previous: RexHostRecord | undefined,
  found: KeptFound,
): RexHostRecord | undefined {
  const rexKnown = found.rex === 'unread' ? recordHasServer(previous, 'rex') : !!found.rex;
  const tmuxKnown = found.tmux === 'unread' ? recordHasServer(previous, 'tmux') : !!found.tmux;
  if (!rexKnown && !tmuxKnown) return undefined;
  const before = (server: SessionServer) =>
    (previous?.sessions ?? []).filter((session) => sessionServer(session) === server);
  const rex = found.rex === 'unread' ? undefined : found.rex;
  const tmux = found.tmux === 'unread' ? undefined : found.tmux;
  const version = rex ? rex.version : rexKnown ? previous?.version : undefined;
  const tmuxInfo = tmux
    ? {
        ...(tmux.version ? { version: tmux.version } : {}),
        ...(tmux.unsupported ? { unsupported: tmux.unsupported } : {}),
      }
    : tmuxKnown
      ? previous?.tmux
      : undefined;
  return {
    key: host.key,
    label: host.label,
    ...(host.profile ? { profile: host.profile } : {}),
    ...(host.wsl ? { wsl: host.wsl } : {}),
    ...(host.color ? { color: host.color } : {}),
    ...(host.systemOpenSsh ? { systemOpenSsh: true } : {}),
    ...(version ? { version } : {}),
    running: rex ? rex.running : rexKnown ? !!previous?.running : false,
    // Only said where it is not Rex alone, so a host that has just Rex reads as it always did.
    ...(tmuxKnown ? { servers: [...(rexKnown ? (['rex'] as const) : []), 'tmux' as const] } : {}),
    ...(tmuxInfo ? { tmux: tmuxInfo } : {}),
    sessions: [
      ...(rex ? rex.sessions : rexKnown ? before('rex') : []),
      ...(tmux ? tmux.sessions : tmuxKnown ? before('tmux') : []),
    ],
    seenAt: previous?.seenAt ?? 0,
    ...(previous?.monitorSessions === true ? { monitorSessions: true } : {}),
    ...(previous?.hidden ? { hidden: true } : {}),
    ...(previous?.asks ? { asks: true } : {}),
  };
}

/** A state without a host. */
function without(state: RexHostsState, key: string): Partial<RexHostsState> | RexHostsState {
  if (!state.hosts[key]) return state;
  const { [key]: _gone, ...hosts } = state.hosts;
  const { [key]: _link, ...links } = state.links;
  return {
    hosts,
    links,
    order: state.order.filter((candidate) => candidate !== key),
    collapsed: state.collapsed.filter((candidate) => candidate !== key),
  };
}

/**
 * The hosts let go when there are more than are kept: those that list nothing
 * first, the ones found longest ago before the others.
 */
function overflow(order: readonly string[], hosts: Readonly<Record<string, RexHostRecord>>): string[] {
  const excess = order.length - MAX_HOSTS;
  if (excess <= 0) return [];
  const empty = order.filter((key) => {
    const record = hosts[key];
    return !!record && !recordKeepsSessions(record);
  });
  const first = empty.slice(0, excess);
  const rest = order.filter((key) => !first.includes(key)).slice(0, excess - first.length);
  return [...first, ...rest];
}

/**
 * A host's sessions in the order its row lists them: the person's own where
 * they arranged them, and the sessions that arrived since after those, as the
 * server lists them.
 */
export function orderRexSessions<Session extends { id: string }>(
  sessions: readonly Session[],
  order: readonly string[] | undefined,
): Session[] {
  if (!order || order.length === 0) return [...sessions];
  const rank = new Map(order.map((id, index) => [id, index]));
  return sessions
    .map((session, index) => ({ session, at: rank.get(session.id) ?? order.length + index }))
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.session);
}

/** What is kept of an arrangement once the server has been read again: the sessions still there. */
function keptSessionOrder(order: readonly string[] | undefined, sessions: readonly RexSession[]): string[] | undefined {
  if (!order) return undefined;
  // A reading without sessions is a server that stopped, which may bring them back.
  if (sessions.length === 0) return [...order];
  const present = new Set(sessions.map((session) => session.id));
  const kept = order.filter((id) => present.has(id));
  return kept.length > 0 ? kept : undefined;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const REX_HOSTS_STORAGE_NAME = 'muxus-rex-hosts';

/**
 * The hosts Rex or tmux was found on and their sessions, kept between runs.
 * Such a session outlives every connection to its host, so it belongs in the
 * sidebar whether or not anything is connected: it is listed from here, and
 * read again whenever the host can be reached.
 */
export const useRexHostsStore = create<RexHostsState>()(
  persist(
    (set) => ({
      hosts: {},
      order: [],
      collapsed: [],
      links: {},
      remember: (host, found) =>
        set((state) => {
          const previous = state.hosts[host.key];
          const record = recordAfter(host, previous, found);
          if (!record) return without(state, host.key);
          const sessionOrder = keptSessionOrder(previous?.sessionOrder, record.sessions);
          if (sessionOrder) record.sessionOrder = sessionOrder;
          // Polling reads the same thing most of the time: only a change is a new
          // state, apart from the time of the reading, which is kept to the minute.
          const now = Date.now();
          const unchanged = !!previous && sameJson({ ...previous, seenAt: 0 }, { ...record, seenAt: 0 });
          if (unchanged && now - previous!.seenAt < SEEN_GRAIN_MS) return state;
          record.seenAt = now;
          const order = previous ? state.order : [...state.order, host.key];
          const hosts = { ...state.hosts, [host.key]: record };
          const dropped = overflow(order, hosts).filter((key) => key !== host.key);
          for (const key of dropped) delete hosts[key];
          return { hosts, order: dropped.length > 0 ? order.filter((key) => !dropped.includes(key)) : order };
        }),
      forget: (key) => set((state) => without(state, key)),
      adopt: (from, host) =>
        set((state) => {
          const record = state.hosts[from];
          if (!record || from === host.key) return state;
          const { [from]: _gone, ...hosts } = state.hosts;
          const { [from]: _link, ...links } = state.links;
          const collapsed = state.collapsed.filter((candidate) => candidate !== from);
          // The saved host has been read itself already: that reading is the one to keep.
          if (hosts[host.key]) {
            return { hosts, links, collapsed, order: state.order.filter((candidate) => candidate !== from) };
          }
          const moved: RexHostRecord = {
            key: host.key,
            label: host.label,
            ...(host.profile ? { profile: host.profile } : {}),
            ...(host.color ? { color: host.color } : {}),
            ...(host.systemOpenSsh ? { systemOpenSsh: true } : {}),
            ...(record.version ? { version: record.version } : {}),
            running: record.running,
            ...(record.servers ? { servers: record.servers } : {}),
            ...(record.tmux ? { tmux: record.tmux } : {}),
            sessions: record.sessions,
            ...(record.sessionOrder ? { sessionOrder: record.sessionOrder } : {}),
            seenAt: record.seenAt,
            ...(record.monitorSessions === true ? { monitorSessions: true } : {}),
            ...(record.asks ? { asks: true } : {}),
          };
          return {
            hosts: { ...hosts, [host.key]: moved },
            links,
            collapsed,
            order: state.order.map((candidate) => (candidate === from ? host.key : candidate)),
          };
        }),
      setMonitoring: (key, enabled) =>
        set((state) => {
          const record = state.hosts[key];
          if (!record || !!record.monitorSessions === enabled) return state;
          const { monitorSessions: _was, ...rest } = record;
          return { hosts: { ...state.hosts, [key]: enabled ? { ...rest, monitorSessions: true } : rest } };
        }),
      setHidden: (key, hidden) =>
        set((state) => {
          const record = state.hosts[key];
          if (!record || !!record.hidden === hidden) return state;
          const { hidden: _was, ...rest } = record;
          return { hosts: { ...state.hosts, [key]: hidden ? { ...rest, hidden: true } : rest } };
        }),
      setAsks: (key, asks) =>
        set((state) => {
          const record = state.hosts[key];
          if (!record || !!record.asks === asks) return state;
          const { asks: _was, ...rest } = record;
          return { hosts: { ...state.hosts, [key]: asks ? { ...rest, asks: true } : rest } };
        }),
      setCollapsed: (key, collapsed) =>
        set((state) => {
          if (state.collapsed.includes(key) === collapsed) return state;
          return {
            collapsed: collapsed
              ? [...state.collapsed, key].slice(-MAX_COLLAPSED)
              : state.collapsed.filter((candidate) => candidate !== key),
          };
        }),
      setLink: (key, link) =>
        set((state) => {
          const previous = state.links[key];
          if (
            previous?.state === link.state &&
            previous.reason === link.reason &&
            previous.problem === link.problem
          ) {
            return state;
          }
          return { links: { ...state.links, [key]: link } };
        }),
      stopped: (key) =>
        set((state) => {
          const record = state.hosts[key];
          if (!record || (record.sessions.length === 0 && !record.running)) return state;
          return { hosts: { ...state.hosts, [key]: { ...record, running: false, sessions: [], seenAt: Date.now() } } };
        }),
      placeSession: (key, session, target, edge) =>
        set((state) => {
          const record = state.hosts[key];
          if (!record || session === target) return state;
          const before = orderRexSessions(record.sessions, record.sessionOrder).map((entry) => entry.id);
          if (!before.includes(session) || !before.includes(target)) return state;
          const after = before.filter((id) => id !== session);
          after.splice(after.indexOf(target) + (edge === 'after' ? 1 : 0), 0, session);
          if (sameJson(before, after)) return state;
          return { hosts: { ...state.hosts, [key]: { ...record, sessionOrder: after } } };
        }),
    }),
    {
      name: REX_HOSTS_STORAGE_NAME,
      version: 2,
      storage: createJSONStorage(() => muxusStateStorage),
      partialize: (state) => ({ hosts: state.hosts, order: state.order, collapsed: state.collapsed }),
      // The first shape only listed host keys; the hosts are found again when they are next read.
      migrate: (persisted, version) =>
        version < 2 || !persisted || typeof persisted !== 'object'
          ? { hosts: {}, order: [], collapsed: [] }
          : (persisted as Pick<RexHostsState, 'hosts' | 'order' | 'collapsed'>),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<Pick<RexHostsState, 'hosts' | 'order' | 'collapsed'>>;
        const hosts: Record<string, RexHostRecord> = {};
        const order: string[] = [];
        for (const key of Array.isArray(saved.order) ? saved.order : []) {
          const record = saved.hosts?.[key];
          if (!record || typeof record !== 'object' || record.key !== key || !Array.isArray(record.sessions)) continue;
          const { sessionOrder, ...rest } = record;
          // An arrangement that is no list of names is let go; the sessions list as the server has them.
          const arranged = Array.isArray(sessionOrder) && sessionOrder.every((id) => typeof id === 'string');
          hosts[key] = arranged || sessionOrder === undefined ? record : rest;
          order.push(key);
        }
        return {
          ...current,
          hosts,
          order,
          // Not only hosts with a record: a host that lists nothing but its open tabs folds too.
          collapsed: (Array.isArray(saved.collapsed) ? saved.collapsed : [])
            .filter((key): key is string => typeof key === 'string')
            .slice(-MAX_COLLAPSED),
        };
      },
    },
  ),
);

/**
 * Take over what another window wrote: a host added or removed there, a
 * group folded, a fresher reading. Each window keeps the connections it
 * holds itself (`links`), which the stored list does not carry.
 * Rehydrating sets the state without saving it again, so nothing echoes.
 */
export function followRexHostsFromOtherWindows(): () => void {
  return onStateItemChange(REX_HOSTS_STORAGE_NAME, () => {
    void useRexHostsStore.persist.rehydrate();
  });
}

/**
 * How current a host's sessions are. Until something was tried, a host that
 * takes a connection is not connected, and neither is a WSL distribution
 * that has not been seen to run; this computer needs no connection.
 */
export function rexLinkOf(
  links: Readonly<Record<string, RexLink>>,
  host: Pick<EnvironmentHost, 'key' | 'profile' | 'wsl'>,
): RexLink {
  return links[host.key] ?? { state: host.profile || host.wsl ? 'offline' : 'live' };
}

/** The environment host a record stands for, to connect to it or read it. */
export function rexRecordHost(record: RexHostRecord): EnvironmentHost {
  return {
    key: record.key,
    label: record.label,
    ...(record.profile ? { profile: record.profile } : {}),
    ...(record.wsl ? { wsl: record.wsl } : {}),
    ...(record.color ? { color: record.color } : {}),
    ...(record.systemOpenSsh ? { systemOpenSsh: true } : {}),
  };
}
