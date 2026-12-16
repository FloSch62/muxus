import { useEffect, useMemo, useRef } from 'react';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { environmentHostForManaged, LOCAL_ENVIRONMENT_HOST } from '../../environments.js';
import { managedHostKey, type ManagedHost } from '../../managed-hosts.js';
import { releaseRexConnections, retryUnreachableRexHosts, tendRexHost } from '../../rex-sessions.js';
import {
  buildSidebarSessions,
  listRexHosts,
  parseSidebarTabs,
  shareSidebarSessions,
  sidebarTabsSignature,
  type RexListing,
  type SidebarSessions,
} from '../../sidebar-sessions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { useTabsStore } from '../../state/tabs.js';

const NO_WSL_HOSTS: readonly EnvironmentHost[] = [];

/** How often the sessions on screen are read again while the window is visible. */
const TEND_MS = 4_000;

/**
 * The lists on screen whose hosts are kept current: the sidebar's, and the
 * hosts tab's while it is open. They name the same hosts, which are read once
 * however many lists show them.
 */
const watched = new Set<{ current: readonly RexListing[] }>();
let stopTending: (() => void) | undefined;

function tend(): void {
  if (document.visibilityState !== 'visible') return;
  const read = new Set<string>();
  for (const listings of watched) {
    for (const { host } of listings.current) {
      if (read.has(host.key)) continue;
      read.add(host.key);
      void tendRexHost(host);
    }
  }
}

/**
 * Keep what a list shows current: read the hosts that can be reached, and
 * reach for the others quietly when the setting allows it. Returns what
 * stops it for that list.
 */
function watch(listings: { current: readonly RexListing[] }): () => void {
  watched.add(listings);
  if (!stopTending) {
    // Back online, or back at the window, perhaps on another network or a
    // VPN: hosts that were out of reach are worth another try now.
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      retryUnreachableRexHosts();
      tend();
    };
    const timer = setInterval(tend, TEND_MS);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    window.addEventListener('online', again);
    stopTending = () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
      window.removeEventListener('online', again);
    };
    tend();
  }
  return () => {
    watched.delete(listings);
    if (watched.size > 0) return;
    stopTending?.();
    stopTending = undefined;
  };
}

/**
 * What runs on the saved hosts, for the sidebar and for the hosts tab: the Rex
 * sessions their servers keep, and the tabs of this window open to them.
 *
 * A Rex session goes on whether or not anything is connected to its host, so
 * it is listed whether or not anything is: from what was last read, and from
 * the server itself as soon as the host can be reached, which is seen to in
 * the background where the login asks nothing.
 *
 * The tabs change with every step of every session, and the servers are read
 * every few seconds. Both are cut down to what the sidebar shows, and a host
 * for which none of that changed keeps the object it had, so its rows are
 * left alone.
 */
export function useSidebarSessions({
  managed,
  wslHosts = NO_WSL_HOSTS,
  needle,
  hostMatches,
  paused = false,
}: {
  /** Every host of the sidebar, whatever the search hides. */
  managed: readonly ManagedHost[];
  /** The WSL distributions that have a row, beneath which what they keep running is listed. */
  wslHosts?: readonly EnvironmentHost[];
  /** The sidebar's search text, lower case. */
  needle: string;
  /** The hosts the search found by themselves. */
  hostMatches?: ReadonlySet<string>;
  /**
   * The list is out of sight, as a tab behind another is: it keeps what it
   * had, so that the tabs' every step does not draw it again, and it reads
   * no servers.
   */
  paused?: boolean;
}): SidebarSessions {
  const records = useRexHostsStore((state) => state.hosts);
  const order = useRexHostsStore((state) => state.order);
  const links = useRexHostsStore((state) => state.links);
  const { isSuccess: configReady } = useSshConfig();
  const { isSuccess: savedReady } = useSavedHostProfiles();
  const lastSignature = useRef<string | undefined>(undefined);
  const signature = useTabsStore((state) => {
    if (!paused || lastSignature.current === undefined) {
      lastSignature.current = sidebarTabsSignature(state.tabs, state.activeId);
    }
    return lastSignature.current;
  });
  const stayConnected = usePrefsStore((state) => state.rexStayConnected);

  const hostKeys = useMemo(() => new Set(managed.map(managedHostKey)), [managed]);
  // A distribution listed among the hosts has a row as well: its tabs go beneath it.
  const wslKeys = useMemo(
    () =>
      new Set([
        ...wslHosts.map((host) => host.key),
        ...managed.flatMap((host) => (host.kind === 'wsl' ? [managedHostKey(host)] : [])),
      ]),
    [managed, wslHosts],
  );
  const listings = useMemo<RexListing[]>(() => {
    const hosts = new Map<string, EnvironmentHost>();
    for (const host of managed) {
      const environmentHost = environmentHostForManaged(host);
      if (environmentHost) hosts.set(environmentHost.key, environmentHost);
    }
    for (const host of wslHosts) hosts.set(host.key, host);
    return listRexHosts({ order, records, links, hosts, local: LOCAL_ENVIRONMENT_HOST, configReady, savedReady });
  }, [configReady, links, managed, order, records, savedReady, wslHosts]);

  const shared = useRef<SidebarSessions | undefined>(undefined);
  const sessions = useMemo(() => {
    const { tabs, active } = parseSidebarTabs(signature);
    shared.current = shareSidebarSessions(
      shared.current,
      buildSidebarSessions({ listings, hostKeys, wslKeys, tabs, activeId: active, needle, hostMatches }),
    );
    return shared.current;
  }, [hostKeys, hostMatches, listings, needle, signature, wslKeys]);

  const listingsRef = useRef<readonly RexListing[]>(listings);
  listingsRef.current = listings;
  const listed = listings.length > 0;
  useEffect(() => (listed && !paused ? watch(listingsRef) : undefined), [listed, paused]);

  // Turning the setting off lets go of the connections it kept.
  const stayedConnected = useRef(stayConnected);
  useEffect(() => {
    if (stayedConnected.current && !stayConnected) releaseRexConnections();
    stayedConnected.current = stayConnected;
  }, [stayConnected]);

  return sessions;
}
