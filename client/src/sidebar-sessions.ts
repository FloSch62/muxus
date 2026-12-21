import { isKeptTarget, sessionServer, type RexSession, type RexTerminal } from '@muxus/shared';
import { tabHostKey } from './host-sessions.js';
import type { ManagedHostGroup } from './managed-hosts.js';
import { managedHostKey } from './managed-hosts.js';
import { rexTerminalName, rexTerminals, rexWindowOf } from './rex-sessions.js';
import { LOCAL_ENVIRONMENT_KEY, type EnvironmentHost } from './state/environments.js';
import { orderRexSessions, recordListed, rexLinkOf, type RexHostRecord, type RexLink } from './state/rex-hosts.js';
import type { TabStatus, TerminalTab } from './state/tabs.js';
import { tabTitle } from './tab-titles.js';
import { wslPath } from './terminal/drop-paths.js';
import { isWslHostKey, tabWslDistribution, wslHostKey } from './wsl-hosts.js';

/**
 * What the sidebar lists beneath a host: everything that runs there. The
 * sessions its Rex server or its tmux keeps, whether or not a tab shows them,
 * and the tabs of this window open to it. One kind of row for all of them, so
 * a host reads the same whatever keeps its sessions alive. The rows and the
 * names here say `rex` for a session either server keeps.
 *
 * Kept free of React, so the rules can be tested.
 */

/** What the sidebar shows of a tab, and no more: output and focus leave it alone. */
export interface SidebarTab {
  id: string;
  /** The row it belongs under: a sidebar host's key, that of a WSL distribution, or `local`. */
  hostKey: string;
  title: string;
  status: TabStatus;
  cwd?: string;
  /** Why its connection ended or was interrupted. */
  failure?: string;
  /** The terminal a server keeps that it is attached to. */
  rex?: { session?: string; block?: string };
}

/** The row a tab is listed under, or undefined for a tab of no host. */
export function sidebarTabHostKey(tab: TerminalTab): string | undefined {
  if (!tab.profile) return undefined;
  if (tab.profile.kind !== 'local') return tabHostKey(tab);
  // A tab in a WSL distribution belongs to the distribution, whatever it shows there.
  const distribution = tabWslDistribution(tab);
  return distribution ? wslHostKey(distribution) : LOCAL_ENVIRONMENT_KEY;
}

/** The tabs the sidebar lists, in the order they were opened. */
export function sidebarTabs(tabs: readonly TerminalTab[]): SidebarTab[] {
  const listed: SidebarTab[] = [];
  for (const tab of tabs) {
    const profile = tab.profile;
    if (!profile) continue;
    const hostKey = sidebarTabHostKey(tab);
    if (!hostKey) continue;
    const target = profile.kind === 'ssh' || profile.kind === 'local' ? profile.environment : undefined;
    // A shell in WSL is in /home/me, whatever Windows calls it.
    const cwd =
      tab.terminalCwd && tab.wsl ? wslPath(tab.terminalCwd, tab.wsl.distribution) : tab.terminalCwd;
    listed.push({
      id: tab.id,
      hostKey,
      title: tabTitle(tab),
      status: tab.status,
      ...(cwd ? { cwd } : {}),
      ...(tab.failureReason ? { failure: tab.failureReason } : {}),
      ...(isKeptTarget(target)
        ? {
            rex: {
              ...(target.session ? { session: target.session } : {}),
              ...(target.block ? { block: target.block } : {}),
            },
          }
        : {}),
    });
  }
  return listed;
}

/**
 * The tabs and the one in front as text, for a store selector: it changes
 * only when something the sidebar shows does.
 */
export function sidebarTabsSignature(tabs: readonly TerminalTab[], activeId: string | null | undefined): string {
  return JSON.stringify({ active: activeId ?? null, tabs: sidebarTabs(tabs) });
}

export function parseSidebarTabs(signature: string): { active: string | null; tabs: SidebarTab[] } {
  return JSON.parse(signature) as { active: string | null; tabs: SidebarTab[] };
}

/** What a host keeps running, in Rex and in tmux, as the sidebar lists it. */
export interface RexListing {
  host: EnvironmentHost;
  record: RexHostRecord;
  link: RexLink;
}

export type HostSessionRow =
  | {
      kind: 'rex-session';
      host: EnvironmentHost;
      session: RexSession;
      terminals: RexTerminal[];
      /** The tabs of this window that show it. */
      tabIds: string[];
      /** Attached tabs whose terminal has no program report from the server. */
      fallbackTabIds: string[];
      /** Read over a connection that is up; otherwise this is what was last seen. */
      live: boolean;
      /** One of its tabs is the one in front. */
      current: boolean;
    }
  | {
      kind: 'rex-terminal';
      host: EnvironmentHost;
      session: RexSession;
      terminal: RexTerminal;
      tabId?: string;
      live: boolean;
      current: boolean;
    }
  | {
      kind: 'tab';
      tabId: string;
      title: string;
      status: TabStatus;
      cwd?: string;
      failure?: string;
      /** Attached to a Rex terminal the list does not name: closing it ends nothing. */
      detaches: boolean;
      current: boolean;
    };

/** A row beneath a host. The tree lays it out and folds it; `row` says what it stands for. */
export interface SessionNode {
  kind: 'session';
  key: string;
  /** The host row it is listed under. */
  hostKey: string;
  label: string;
  row: HostSessionRow;
  /** The terminals of a session that has several. */
  children?: SessionNode[];
}

/** Everything listed beneath one host. */
export interface HostSessions {
  /** The host's Rex server, when its sessions are listed. */
  rex?: RexListing;
  rows: SessionNode[];
  /** Every tab of this window on the host: what closing its tabs closes. */
  tabIds: string[];
  /** How many of them are connected or connecting. */
  liveTabs: number;
}

/** Keys of session rows start with one of these; no host key does. */
const REX_ROW_PREFIX = 'rex:';
const TAB_ROW_PREFIX = 'tab:';

export function isSessionRowKey(key: string): boolean {
  return key.startsWith(REX_ROW_PREFIX) || key.startsWith(TAB_ROW_PREFIX);
}

function contains(needle: string, ...values: Array<string | undefined>): boolean {
  return values.some((value) => value?.toLowerCase().includes(needle));
}

/** Whether a search finds a terminal: by what runs in it, or by a name it or its window was given. */
function terminalMatches(needle: string, session: RexSession, terminal: RexTerminal): boolean {
  const window = rexWindowOf(session, terminal);
  return contains(
    needle,
    terminal.title,
    terminal.process,
    terminal.cwd,
    terminal.label,
    window?.named ? window.label : undefined,
  );
}

/** Whether a search finds a session: by its name, or by what runs in one of its terminals. */
export function rexSessionMatches(needle: string, session: RexSession): boolean {
  return (
    contains(needle, session.label, sessionServer(session)) ||
    rexTerminals(session).some((terminal) => terminalMatches(needle, session, terminal))
  );
}

export interface HostSessionsInput {
  /** The key of the host's row. */
  key: string;
  rex?: RexListing;
  /** The host's tabs in this window. */
  tabs: readonly SidebarTab[];
  /** The tab in front. */
  activeId?: string | null;
  /** The sidebar's search text, lower case. */
  needle?: string;
  /** The search found the host itself: everything beneath it stays listed. */
  hostMatches?: boolean;
}

/**
 * The rows beneath a host. Rex sessions come first, in the order the person
 * gave them or else the server's: a session with one terminal is one row, one
 * with several unfolds into them. The other tabs open to the host follow. A
 * tab attached to a listed session is that session's row, not one of its own.
 */
export function buildHostSessions({ key, rex, tabs, activeId, needle = '', hostMatches = false }: HostSessionsInput): HostSessions {
  const rows: SessionNode[] = [];
  const all = !needle || hostMatches;
  const live = rex?.link.state === 'live';
  const listed = new Set<string>();

  for (const session of rex ? orderRexSessions(rex.record.sessions, rex.record.sessionOrder) : []) {
    listed.add(session.id);
    if (!all && !rexSessionMatches(needle, session)) continue;
    const terminals = rexTerminals(session);
    const attached = tabs.filter((tab) => tab.rex?.session === session.id);
    const sessionKey = `${REX_ROW_PREFIX}${key}:${session.id}`;
    // A search that found the session by its name shows all of its terminals.
    const everyTerminal = all || contains(needle, session.label, sessionServer(session));
    const children =
      terminals.length > 1
        ? terminals
            .filter((terminal) => everyTerminal || terminalMatches(needle, session, terminal))
            .map((terminal): SessionNode => {
              const tab = attached.find((candidate) => candidate.rex?.block === terminal.id);
              return {
                kind: 'session',
                key: `${sessionKey}:${terminal.id}`,
                hostKey: key,
                label: rexTerminalName(terminal, rexWindowOf(session, terminal)),
                row: {
                  kind: 'rex-terminal',
                  host: rex!.host,
                  session,
                  terminal,
                  ...(tab ? { tabId: tab.id } : {}),
                  live,
                  current: !!tab && tab.id === activeId,
                },
              };
            })
        : undefined;
    rows.push({
      kind: 'session',
      key: sessionKey,
      hostKey: key,
      label: session.label,
      row: {
        kind: 'rex-session',
        host: rex!.host,
        session,
        terminals,
        tabIds: attached.map((tab) => tab.id),
        fallbackTabIds: attached
          .filter((tab) => {
            const terminal = terminals.length === 1 ? terminals[0] : terminals.find((t) => t.id === tab.rex?.block);
            return terminal && !terminal.status;
          })
          .map((tab) => tab.id),
        live,
        current: attached.some((tab) => tab.id === activeId),
      },
      ...(children && children.length > 0 ? { children } : {}),
    });
  }

  for (const tab of tabs) {
    if (tab.rex?.session && listed.has(tab.rex.session)) continue;
    if (!all && !contains(needle, tab.title, tab.cwd)) continue;
    rows.push({
      kind: 'session',
      key: `${TAB_ROW_PREFIX}${tab.id}`,
      hostKey: key,
      label: tab.title,
      row: {
        kind: 'tab',
        tabId: tab.id,
        title: tab.title,
        status: tab.status,
        ...(tab.cwd ? { cwd: tab.cwd } : {}),
        ...(tab.failure ? { failure: tab.failure } : {}),
        detaches: !!tab.rex,
        current: tab.id === activeId,
      },
    });
  }

  return {
    ...(rex ? { rex } : {}),
    rows,
    tabIds: tabs.map((tab) => tab.id),
    liveTabs: tabs.filter((tab) => tab.status === 'connected' || tab.status === 'connecting').length,
  };
}

/**
 * The hosts whose kept sessions the sidebar lists, in the order they were
 * found: those with Rex, and those whose tmux keeps a session.
 */
export function listRexHosts({
  order,
  records,
  links,
  hosts,
  local,
  configReady,
  savedReady,
}: {
  order: readonly string[];
  records: Readonly<Record<string, RexHostRecord>>;
  links: Readonly<Record<string, RexLink>>;
  /** The sidebar's hosts that run commands and the WSL distributions it lists, by the key of their row. */
  hosts: ReadonlyMap<string, EnvironmentHost>;
  /** This computer. */
  local: EnvironmentHost;
  /** The SSH config and the saved hosts have been read: a host missing from them is gone. */
  configReady: boolean;
  savedReady: boolean;
}): RexListing[] {
  return order.flatMap((key): RexListing[] => {
    const record = records[key];
    if (!record || !recordListed(record)) return [];
    let host = key === LOCAL_ENVIRONMENT_KEY ? local : hosts.get(key);
    if (!host) {
      // A distribution that is not listed, or no longer installed, lists nothing.
      if (isWslHostKey(key)) return [];
      // A sidebar host that has been deleted takes its sessions with it; a
      // host that was only ever typed into the search field has no entry to lose.
      const deleted = key.startsWith('ssh:') ? configReady : key.startsWith('profile:') ? savedReady : false;
      if (deleted) return [];
      host = {
        key: record.key,
        label: record.label,
        ...(record.profile ? { profile: record.profile } : {}),
        ...(record.color ? { color: record.color } : {}),
        ...(record.systemOpenSsh ? { systemOpenSsh: true } : {}),
      };
    }
    return [{ host, record, link: rexLinkOf(links, host) }];
  });
}

/** Everything the sidebar lists beneath its rows. */
export interface SidebarSessions {
  /** By the key of the row: a sidebar host's, this computer's, or that of a Rex host that is no sidebar host. */
  byKey: Map<string, HostSessions>;
  /** The Rex hosts that are no sidebar host, in the order Rex was found on them. */
  unsaved: string[];
  /** The rows something runs on: a Rex session, or a tab of this window. */
  active: Set<string>;
}

/** What a search for this computer's row goes by. */
const LOCAL_ROW_WORDS = ['local terminal', 'this computer'];

/** Whether a search, in lower case, finds this computer's row by itself. */
export function localRowMatches(needle: string): boolean {
  return !!needle && LOCAL_ROW_WORDS.some((words) => words.includes(needle));
}

/**
 * What every row of the sidebar lists beneath itself. A host on which nothing
 * runs and Rex was never found has no entry. While searching, a row that
 * the search did not find by itself keeps only what the search finds
 * beneath it, and a Rex host that is no sidebar host is listed only if it or
 * something on it is found.
 */
export function buildSidebarSessions({
  listings,
  hostKeys,
  wslKeys,
  tabs,
  activeId,
  needle = '',
  hostMatches,
}: {
  listings: readonly RexListing[];
  /** The keys of the sidebar's hosts. */
  hostKeys: ReadonlySet<string>;
  /**
   * The keys of the WSL distributions that have a row of their own beneath
   * this computer's. What runs in another is listed with this computer.
   */
  wslKeys?: ReadonlySet<string>;
  tabs: readonly SidebarTab[];
  activeId?: string | null;
  /** The sidebar's search text, lower case. */
  needle?: string;
  /** The hosts the search found by themselves. */
  hostMatches?: ReadonlySet<string>;
}): SidebarSessions {
  const tabsOf = tabsByHostKey(
    tabs.map((tab) =>
      isWslHostKey(tab.hostKey) && !wslKeys?.has(tab.hostKey) ? { ...tab, hostKey: LOCAL_ENVIRONMENT_KEY } : tab,
    ),
  );
  const rexOf = new Map(listings.map((listing) => [listing.host.key, listing]));
  const byKey = new Map<string, HostSessions>();
  const active = new Set<string>();
  const unsaved: string[] = [];

  const add = (key: string, rex: RexListing | undefined, rowTabs: readonly SidebarTab[], found: boolean): HostSessions | undefined => {
    if (!rex && rowTabs.length === 0) return undefined;
    const sessions = buildHostSessions({ key, rex, tabs: rowTabs, activeId, needle, hostMatches: found });
    byKey.set(key, sessions);
    if (rowTabs.length > 0 || (rex?.record.sessions.length ?? 0) > 0) active.add(key);
    return sessions;
  };

  add(
    LOCAL_ENVIRONMENT_KEY,
    rexOf.get(LOCAL_ENVIRONMENT_KEY),
    tabsOf.get(LOCAL_ENVIRONMENT_KEY) ?? [],
    localRowMatches(needle),
  );
  for (const key of [...hostKeys, ...(wslKeys ?? [])]) {
    add(key, rexOf.get(key), tabsOf.get(key) ?? [], hostMatches?.has(key) ?? false);
  }
  for (const listing of listings) {
    const key = listing.host.key;
    if (key === LOCAL_ENVIRONMENT_KEY || hostKeys.has(key) || isWslHostKey(key)) continue;
    // A tab typed the same way as a sidebar host's alias belongs to that host.
    const tabKey = typedHostTabKey(key);
    const rowTabs = tabKey && !hostKeys.has(tabKey) ? (tabsOf.get(tabKey) ?? []) : [];
    const found = !!needle && contains(needle, listing.host.label);
    const sessions = add(key, listing, rowTabs, found);
    if (!needle || found || (sessions?.rows.length ?? 0) > 0) unsaved.push(key);
  }
  return { byKey, unsaved, active };
}

/**
 * The sessions as they were, wherever nothing that shows changed: a row that
 * is handed the same object does not draw again, and a list that is the
 * same throughout is the same list. How long ago a server was read only
 * shows while nothing reads it, so that alone is no change while it is read.
 */
export function shareSidebarSessions(previous: SidebarSessions | undefined, next: SidebarSessions): SidebarSessions {
  if (!previous) return next;
  let same = previous.byKey.size === next.byKey.size;
  const byKey = new Map<string, HostSessions>();
  for (const [key, sessions] of next.byKey) {
    const before = previous.byKey.get(key);
    if (before && sessionsSignature(before) === sessionsSignature(sessions)) {
      byKey.set(key, before);
    } else {
      byKey.set(key, before ? { ...sessions, rows: shareRows(before.rows, sessions.rows) } : sessions);
      same = false;
    }
  }
  const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key, index) => key === b[index]);
  const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((key) => b.has(key));
  const unsaved = sameList(previous.unsaved, next.unsaved) ? previous.unsaved : next.unsaved;
  const active = sameSet(previous.active, next.active) ? previous.active : next.active;
  if (same && unsaved === previous.unsaved && active === previous.active) return previous;
  return { byKey: same ? previous.byKey : byKey, unsaved, active };
}

/** Where one tab of a host changed, or came to the front, the rows of the others stay the ones they were. */
function shareRows(previous: readonly SessionNode[], next: readonly SessionNode[]): SessionNode[] {
  const before = new Map(previous.map((row) => [row.key, row]));
  return next.map((row) => {
    const old = before.get(row.key);
    return old && JSON.stringify(old) === JSON.stringify(row) ? old : row;
  });
}

const signatures = new WeakMap<HostSessions, string>();

function sessionsSignature(sessions: HostSessions): string {
  let signature = signatures.get(sessions);
  if (signature === undefined) {
    const read = sessions.rex?.link.state === 'live';
    signature = JSON.stringify(sessions, (key, value: unknown) => (read && key === 'seenAt' ? undefined : value));
    signatures.set(sessions, signature);
  }
  return signature;
}

/**
 * The session a row would trade places with: the one before or after it among
 * the sessions listed with it, which a search may have cut down.
 */
export function rexSessionNeighbour(
  sessions: HostSessions | undefined,
  node: SessionNode,
  delta: -1 | 1,
): SessionNode | undefined {
  if (node.row.kind !== 'rex-session') return undefined;
  const listed = (sessions?.rows ?? []).filter((candidate) => candidate.row.kind === 'rex-session');
  const index = listed.findIndex((candidate) => candidate.key === node.key);
  return index < 0 ? undefined : listed[index + delta];
}

/** The tabs of each row, by the key of the row. */
export function tabsByHostKey(tabs: readonly SidebarTab[]): Map<string, SidebarTab[]> {
  const byKey = new Map<string, SidebarTab[]>();
  for (const tab of tabs) {
    const list = byKey.get(tab.hostKey);
    if (list) list.push(tab);
    else byKey.set(tab.hostKey, [tab]);
  }
  return byKey;
}

/**
 * The key a tab to a Rex host that is no sidebar host is listed under. Such a
 * host is kept by the destination that was typed (`target:alice@build-01`),
 * and a tab opened by typing the same is keyed `ssh:alice@build-01`.
 */
export function typedHostTabKey(recordKey: string): string | undefined {
  return recordKey.startsWith('target:') ? `ssh:${recordKey.slice('target:'.length)}` : undefined;
}

/** Groups cut down to the hosts in `keep`; a group left without hosts goes. */
export function narrowHostGroups(
  groups: readonly ManagedHostGroup[],
  keep: ReadonlySet<string>,
): ManagedHostGroup[] {
  return groups.flatMap((group) => {
    const hosts = group.hosts.filter((host) => keep.has(managedHostKey(host)));
    return hosts.length > 0 ? [{ ...group, hosts }] : [];
  });
}

/** How long ago something was read, in a few words. */
export function readAgo(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
