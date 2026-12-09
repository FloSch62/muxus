import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { RexEnvironment, RexSession, SshProfile } from '@muxus/shared';
import type { EnvironmentHost } from './environments.js';
import { muxusStateStorage, onStateItemChange } from './persist-storage.js';

/** Enough for every host a person has Rex on; the oldest are dropped beyond it. */
const MAX_HOSTS = 200;

/** Folded hosts remembered; the oldest are unfolded again beyond it. */
const MAX_COLLAPSED = 500;

/** How exactly the time of a reading is kept while nothing else changes. */
const SEEN_GRAIN_MS = 60_000;

/** A host Rex was found on, with its sessions as they were last read. */
export interface RexHostRecord {
  key: string;
  label: string;
  /** How sessions on the host connect; absent for this computer. */
  profile?: SshProfile;
  color?: string;
  systemOpenSsh?: boolean;
  version?: string;
  /** Whether the user's server was running at the last reading. */
  running: boolean;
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
  /** Keep what a host's server said. `environment` absent: the host is known but was not read. */
  remember: (host: EnvironmentHost, environment: RexEnvironment) => void;
  /** Rex is gone from the host, or the host itself is. */
  forget: (key: string) => void;
  /**
   * A host that was only typed has been saved: what was read of it goes on
   * under the saved host, which is read again from there on.
   */
  adopt: (from: string, host: EnvironmentHost) => void;
  setHidden: (key: string, hidden: boolean) => void;
  setAsks: (key: string, asks: boolean) => void;
  setCollapsed: (key: string, collapsed: boolean) => void;
  setLink: (key: string, link: RexLink) => void;
  /** Move one of a host's sessions to sit before or after another of them. */
  placeSession: (key: string, session: string, target: string, edge: 'before' | 'after') => void;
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
 * The hosts Rex was found on and their sessions, kept between runs. A Rex
 * session outlives every connection to its host, so it belongs in the sidebar
 * whether or not anything is connected: it is listed from here, and read
 * again whenever the host can be reached.
 */
export const useRexHostsStore = create<RexHostsState>()(
  persist(
    (set) => ({
      hosts: {},
      order: [],
      collapsed: [],
      links: {},
      remember: (host, environment) =>
        set((state) => {
          const previous = state.hosts[host.key];
          const record: RexHostRecord = {
            key: host.key,
            label: host.label,
            ...(host.profile ? { profile: host.profile } : {}),
            ...(host.color ? { color: host.color } : {}),
            ...(host.systemOpenSsh ? { systemOpenSsh: true } : {}),
            ...(environment.version ? { version: environment.version } : {}),
            running: environment.running,
            sessions: environment.sessions,
            seenAt: previous?.seenAt ?? 0,
            ...(previous?.hidden ? { hidden: true } : {}),
            ...(previous?.asks ? { asks: true } : {}),
          };
          const sessionOrder = keptSessionOrder(previous?.sessionOrder, environment.sessions);
          if (sessionOrder) record.sessionOrder = sessionOrder;
          // Polling reads the same thing most of the time: only a change is a new
          // state, apart from the time of the reading, which is kept to the minute.
          const now = Date.now();
          const unchanged = !!previous && sameJson({ ...previous, seenAt: 0 }, { ...record, seenAt: 0 });
          if (unchanged && now - previous!.seenAt < SEEN_GRAIN_MS) return state;
          record.seenAt = now;
          const order = previous ? state.order : [...state.order, host.key];
          const dropped = order.slice(0, Math.max(0, order.length - MAX_HOSTS));
          const hosts = { ...state.hosts, [host.key]: record };
          for (const key of dropped) delete hosts[key];
          return { hosts, order: order.slice(dropped.length) };
        }),
      forget: (key) =>
        set((state) => {
          if (!state.hosts[key]) return state;
          const { [key]: _gone, ...hosts } = state.hosts;
          const { [key]: _link, ...links } = state.links;
          return {
            hosts,
            links,
            order: state.order.filter((candidate) => candidate !== key),
            collapsed: state.collapsed.filter((candidate) => candidate !== key),
          };
        }),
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
            sessions: record.sessions,
            ...(record.sessionOrder ? { sessionOrder: record.sessionOrder } : {}),
            seenAt: record.seenAt,
            ...(record.asks ? { asks: true } : {}),
          };
          return {
            hosts: { ...hosts, [host.key]: moved },
            links,
            collapsed,
            order: state.order.map((candidate) => (candidate === from ? host.key : candidate)),
          };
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
 * takes a connection is not connected, and this computer needs none.
 */
export function rexLinkOf(links: Record<string, RexLink>, host: Pick<EnvironmentHost, 'key' | 'profile'>): RexLink {
  return links[host.key] ?? { state: host.profile ? 'offline' : 'live' };
}

/** The environment host a record stands for, to connect to it or read it. */
export function rexRecordHost(record: RexHostRecord): EnvironmentHost {
  return {
    key: record.key,
    label: record.label,
    ...(record.profile ? { profile: record.profile } : {}),
    ...(record.color ? { color: record.color } : {}),
    ...(record.systemOpenSsh ? { systemOpenSsh: true } : {}),
  };
}
