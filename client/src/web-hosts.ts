import {
  STOP_FALLBACK,
  type ForwardInfo,
  type ReachableResponse,
  type SavedHostProfile,
  type SshGateway,
  type SshProfile,
  type WebPageBrowsers,
  type WebPageSession,
  type WebProfile,
} from '@muxus/shared';
import { useEffect, useState } from 'react';
import { dialProfile, type DialHandlers } from './api/dial.js';
import { apiFetch } from './api/http.js';
import { windowDialHandlers } from './dial-prompts.js';
import { savedHostDisplayName } from './saved-hosts.js';
import { showErrorToast, showToast } from './state/toast.js';

/**
 * Saved web pages. In the desktop app a page is shown in a tab, in a session
 * of its own (see `WebPageView`); it can also be handed to a browser of the
 * computer. Either way the page needs a route first: straight from this
 * computer, or through an SSH gateway, where Muxus connects to the gateway
 * (asking for passwords and host keys like a tunnel does) and starts a SOCKS5
 * forward on a free local port that carries every request of the page.
 */

/** A way to reach a page: from this computer, or through an SSH host. */
export type WebRouteCandidate = 'direct' | SshGateway;

/** The route a page was given. */
export type WebRoute =
  | { kind: 'direct' }
  | { kind: 'gateway'; gateway: SshGateway; forwardId: string; port: number };

type RouteProfile = Pick<WebProfile, 'url' | 'sshGateway' | 'sshGatewayFallbacks' | 'directFirst'>;

/**
 * The routes of a page in the order they are tried: its gateway, then the
 * fallback gateways, with a direct connection before them when the page asks
 * for it. A page without a gateway is only ever reached directly.
 */
export function webRouteCandidates(profile: Omit<RouteProfile, 'url'>): WebRouteCandidate[] {
  const gateways = profile.sshGateway ? [profile.sshGateway, ...(profile.sshGatewayFallbacks ?? [])] : [];
  if (gateways.length === 0) return ['direct'];
  return profile.directFirst ? ['direct', ...gateways] : gateways;
}

/** The host and port a page's address names, as a TCP connection needs them. */
export function webAddress(url: string): { host: string; port: number } | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    return parsed.hostname ? { host: parsed.hostname, port } : undefined;
  } catch {
    return undefined;
  }
}

/** A page that did not load, as Chromium reports it. */
export interface LoadFailure {
  code: number;
  description: string;
  url: string;
}

/** Chromium's "the load was replaced by another one", which is not a failure. */
export const LOAD_ABORTED = -3;

/** What went wrong with a page, in words; the code stays beside it for searching. */
export function loadFailureText(failure: LoadFailure, gateway?: string): string {
  const host = webAddress(failure.url)?.host ?? failure.url;
  const via = gateway ? ` through ${gateway}` : '';
  switch (failure.code) {
    case -105: // ERR_NAME_NOT_RESOLVED
    case -137: // ERR_NAME_RESOLUTION_FAILED
      return `The name ${host} could not be found${via}.`;
    case -102: // ERR_CONNECTION_REFUSED
      return `${host} refused the connection${via}.`;
    case -7: // ERR_TIMED_OUT
    case -118: // ERR_CONNECTION_TIMED_OUT
      return `${host} did not answer${via}.`;
    case -106: // ERR_INTERNET_DISCONNECTED
    case -109: // ERR_ADDRESS_UNREACHABLE
      return `${host} cannot be reached${via}.`;
    case -120: // ERR_SOCKS_CONNECTION_FAILED
      return gateway ? `The SSH gateway ${gateway} could not connect to ${host}.` : `${host} cannot be reached.`;
    case -130: // ERR_PROXY_CONNECTION_FAILED
      return gateway ? `The route through ${gateway} is no longer there.` : `${host} cannot be reached.`;
    default:
      if (failure.code <= -200 && failure.code > -300) return `The certificate of ${host} was not accepted.`;
      return `${host} could not be loaded.`;
  }
}

/** A route search the person ended: a cancelled sign-in or a refused host key. */
export class RouteStopped extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RouteStopped';
  }
}

export interface RouteOptions {
  /** What the page is called, for a gateway's sign-in to name. Its address, if left out. */
  title?: string;
  /** What is being tried, for the tab to show while it waits. */
  onStatus?: (message: string) => void;
  /** Gives up on a search in progress, sign-in prompts included. */
  signal?: AbortSignal;
}

export interface RouteDeps {
  reachable: (host: string, port: number, signal?: AbortSignal) => Promise<boolean>;
  startProxy: (gateway: SshGateway, options: RouteOptions, destination?: string) => Promise<{ forwardId: string; port: number }>;
}

const systemDeps: RouteDeps = { reachable: addressReachable, startProxy };

/**
 * Find the first route that works. A direct connection is tested only when
 * a gateway could take over: with nothing to fall back to, the page itself
 * says what is wrong with it. A gateway that fails passes the attempt to the
 * next one; a cancelled sign-in or a refused host key stops there, since the
 * person chose to stop. The last failure is thrown.
 */
export async function findWebRoute(
  profile: RouteProfile,
  options: RouteOptions = {},
  deps: RouteDeps = systemDeps,
): Promise<WebRoute> {
  const { onStatus, signal } = options;
  const candidates = webRouteCandidates(profile);
  for (let i = 0; ; i++) {
    const candidate = candidates[i]!;
    const next = candidates[i + 1];
    if (signal?.aborted) throw new RouteStopped('cancelled');
    if (candidate === 'direct') {
      const address = webAddress(profile.url);
      if (!next || next === 'direct' || !address) return { kind: 'direct' };
      onStatus?.(`Trying ${address.host} from this computer …`);
      if (await deps.reachable(address.host, address.port, signal)) return { kind: 'direct' };
      onStatus?.(`${address.host} does not answer from this computer — trying the SSH gateway ${next.target} …`);
      continue;
    }
    onStatus?.(`Connecting to the SSH gateway ${candidate.target} …`);
    try {
      const proxy = await deps.startProxy(candidate, options, options.title ?? webAddress(profile.url)?.host);
      return { kind: 'gateway', gateway: candidate, ...proxy };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (
        !next ||
        next === 'direct' ||
        signal?.aborted ||
        err instanceof RouteStopped ||
        STOP_FALLBACK.test(message)
      ) {
        throw err;
      }
      onStatus?.(`The SSH gateway ${candidate.target} failed (${message}) — trying ${next.target} …`);
    }
  }
}

async function addressReachable(host: string, port: number, signal?: AbortSignal): Promise<boolean> {
  try {
    const { reachable } = await apiFetch<ReachableResponse>('/api/diagnostics/reachable', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ host, port }),
      signal,
    });
    return reachable;
  } catch {
    // Not knowing is no reason to skip the gateways.
    return false;
  }
}

/**
 * Dial the gateway and start a SOCKS5 forward on a free local port. The
 * forward is independent of terminal tabs on the same connection, so
 * closing one does not stop the page's proxy. A dial that fails takes its
 * waiting sign-in prompts with it.
 */
async function startProxy(
  gateway: SshGateway,
  { onStatus, signal }: RouteOptions = {},
  destination?: string,
): Promise<{ forwardId: string; port: number }> {
  const profile: SshProfile = {
    kind: 'ssh',
    target: gateway.target,
    ...(gateway.profileId ? { profileId: gateway.profileId } : {}),
  };
  const abort = new AbortController();
  const giveUp = () => abort.abort();
  signal?.addEventListener('abort', giveUp, { once: true });
  const prompts = windowDialHandlers(abort.signal);
  // An answer of "no" from the person is not a failure another gateway should paper over.
  let stopped = false;
  const handlers: DialHandlers = {
    onStatus,
    onAuthPrompt: async (request) => {
      const answer = await prompts.onAuthPrompt(request.host ? { ...request, destination } : request);
      if (answer === null && !abort.signal.aborted) stopped = true;
      return answer;
    },
    onHostKey: async (request) => {
      const accept = await prompts.onHostKey({ ...request, destination });
      if (!accept && !abort.signal.aborted) stopped = true;
      return accept;
    },
  };
  let dialed;
  try {
    dialed = await dialProfile(profile, handlers, abort.signal);
  } catch (err) {
    if (stopped) throw new RouteStopped(err instanceof Error ? err.message : String(err));
    throw err;
  } finally {
    abort.abort();
    signal?.removeEventListener('abort', giveUp);
  }
  try {
    const started = await apiFetch<ForwardInfo>('/api/forwards', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ connId: dialed.connId, type: 'dynamic', bindPort: 0, independent: true }),
    });
    return { forwardId: started.id, port: started.bindPort };
  } finally {
    // The forward holds its own lease on the connection now.
    dialed.close();
  }
}

function proxyUrl(port: number): string {
  return `socks5://127.0.0.1:${port}`;
}

async function forwardRunning(forwardId: string): Promise<boolean> {
  try {
    const { forwards } = await apiFetch<{ forwards: ForwardInfo[] }>('/api/forwards');
    return forwards.some((forward) => forward.id === forwardId && forward.status === 'active');
  } catch {
    return false;
  }
}

/**
 * The session a page is shown in: one per saved host, so its tabs share the
 * logins and the route. A page opened by its address alone gets a session
 * named after the site.
 */
export function webPageKey(profile: Pick<WebProfile, 'profileId' | 'url'>): string {
  if (profile.profileId && /^[A-Za-z0-9_-]{1,200}$/.test(profile.profileId)) return profile.profileId;
  let origin = profile.url;
  try {
    origin = new URL(profile.url).origin;
  } catch {
    /* an address that cannot be read still gets a stable name */
  }
  // FNV-1a: a short stable name, not a secret.
  let hash = 0x811c9dc5;
  for (let i = 0; i < origin.length; i++) {
    hash ^= origin.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `site-${hash.toString(36)}`;
}

/** Whether pages can be shown in tabs here: only the desktop app can. */
export function webTabsAvailable(): boolean {
  return !!window.muxusDesktop?.setWebPageRoute;
}

interface Preparation {
  promise: Promise<WebPageSession>;
  abort: AbortController;
  waiting: number;
}

/** Sessions being prepared, so two tabs of one page dial once. */
const preparing = new Map<string, Preparation>();

/**
 * Give a page's session a route and return the session to show it in. The
 * route its other tabs already use is kept while it works; `fresh` looks for
 * one again from the top of the list, for a route that seems lost.
 */
export function prepareWebPage(
  profile: WebProfile,
  { fresh = false, title, onStatus, signal }: RouteOptions & { fresh?: boolean } = {},
): Promise<WebPageSession> {
  const key = webPageKey(profile);
  let preparation = preparing.get(key);
  if (!preparation) {
    const abort = new AbortController();
    const started: Preparation = {
      abort,
      waiting: 0,
      promise: routePage(profile, key, fresh, { title, onStatus, signal: abort.signal }).finally(() => {
        if (preparing.get(key) === started) preparing.delete(key);
      }),
    };
    preparation = started;
    preparing.set(key, started);
  }
  const shared = preparation;
  shared.waiting += 1;
  return new Promise<WebPageSession>((resolve, reject) => {
    const leave = () => {
      signal?.removeEventListener('abort', onAbort);
      shared.waiting -= 1;
      // Nobody waits for it any more: stop dialing and take back the prompts.
      if (shared.waiting === 0) shared.abort.abort();
    };
    const onAbort = () => {
      leave();
      reject(new RouteStopped('cancelled'));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    shared.promise.then(
      (session) => {
        if (signal?.aborted) return;
        signal?.removeEventListener('abort', onAbort);
        shared.waiting -= 1;
        resolve(session);
      },
      (err: unknown) => {
        if (signal?.aborted) return;
        signal?.removeEventListener('abort', onAbort);
        shared.waiting -= 1;
        reject(err);
      },
    );
  });
}

async function routePage(
  profile: WebProfile,
  key: string,
  fresh: boolean,
  options: RouteOptions,
): Promise<WebPageSession> {
  const bridge = window.muxusDesktop;
  if (!bridge?.setWebPageRoute) throw new Error('Pages are shown in tabs in the Muxus desktop app only.');
  if (!fresh) {
    const current = await bridge.webPageSession?.(key);
    if (current && (!current.forwardId || (await forwardRunning(current.forwardId)))) return current;
  }
  const route = await findWebRoute(profile, options);
  const session = await bridge.setWebPageRoute(
    route.kind === 'gateway'
      ? { key, proxy: proxyUrl(route.port), forwardId: route.forwardId, gateway: route.gateway.target }
      : { key },
  );
  // A refused route has already had its forward stopped.
  if (!session) throw new Error(`${profile.url} is not an address a tab can show.`);
  return session;
}

/** How a page would open in a browser of this computer, and under which name. */
export interface WebBrowserOffer {
  /** "Open in Chrome", or "Open in browser" when the browser is not a known one. */
  label: string;
}

/**
 * Whether a page can be handed to a browser, and what to call it. A page
 * reached directly opens in the default browser. A page behind a gateway
 * needs a browser that takes a proxy for one profile; without one it can
 * still be tried when the page asks for a direct connection first.
 */
export function webBrowserOffer(
  profile: Pick<WebProfile, 'sshGateway' | 'directFirst'>,
  browsers: WebPageBrowsers | undefined,
  desktop = !!window.muxusDesktop?.openWebPageInBrowser,
): WebBrowserOffer | undefined {
  if (!desktop) return { label: 'Open in browser' };
  if (!profile.sshGateway) {
    return { label: browsers?.defaultName ? `Open in ${browsers.defaultName}` : 'Open in browser' };
  }
  if (!browsers) return undefined;
  if (profile.directFirst) {
    // Which browser it will be depends on the route that answers.
    return browsers.gatewayName || browsers.defaultName ? { label: 'Open in browser' } : undefined;
  }
  return browsers.gatewayName ? { label: `Open in ${browsers.gatewayName}` } : undefined;
}

/**
 * The browsers of this computer, asked from the desktop app when a page is
 * named: which are installed can change while Muxus runs.
 */
export function useWebBrowsers(key: string | undefined): WebPageBrowsers | undefined {
  const [browsers, setBrowsers] = useState<{ key: string; found: WebPageBrowsers }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    void window.muxusDesktop?.webPageBrowsers?.(key).then((found) => {
      if (live) setBrowsers({ key, found });
    });
    return () => {
      live = false;
    };
  }, [key]);
  return key !== undefined && browsers?.key === key ? browsers.found : undefined;
}

/** The offer for a saved page. */
export function useWebBrowserOffer(host: SavedHostProfile | undefined): WebBrowserOffer | undefined {
  const browsers = useWebBrowsers(host?.profile.kind === 'web' ? host.id : undefined);
  if (!host || host.profile.kind !== 'web') return undefined;
  return webBrowserOffer(host.profile, browsers);
}

/**
 * Whether opening a saved page starts a browser instead of a tab: the page
 * asks for it, and a browser of this computer can take it. A page behind a
 * gateway that no installed browser can use stays in its tab.
 */
export async function webHostOpensInBrowser(host: SavedHostProfile): Promise<boolean> {
  if (host.profile.kind !== 'web' || !host.profile.openInBrowser) return false;
  const browsers = await window.muxusDesktop?.webPageBrowsers?.(host.id);
  return !!webBrowserOffer(host.profile, browsers);
}

/** Pages being handed to a browser right now, so a double click does not dial twice. */
const opening = new Set<string>();
/** Browser build only: proxies started for pages, reused while they run. */
const browserProxies = new Map<string, { forwardId: string; port: number }>();

/**
 * Open a page in a browser of this computer. `url` is the address to show
 * when it is not the saved one, such as the page a tab is on.
 */
export function openWebPageInBrowser(profile: WebProfile, title: string, url = profile.url): void {
  const key = webPageKey(profile);
  if (opening.has(key)) return;
  opening.add(key);
  void openInBrowser(profile, key, title, url)
    .catch((err: unknown) => {
      if (!(err instanceof RouteStopped)) showErrorToast(err);
    })
    .finally(() => opening.delete(key));
}

export function openWebHostInBrowser(host: SavedHostProfile): void {
  if (host.profile.kind !== 'web') return;
  openWebPageInBrowser({ ...host.profile, profileId: host.id }, savedHostDisplayName(host));
}

async function openInBrowser(profile: WebProfile, key: string, title: string, url: string): Promise<void> {
  const bridge = window.muxusDesktop;
  if (!bridge?.openWebPageInBrowser) {
    await openInBrowserTab(profile, key, title, url);
    return;
  }
  const browsers = await bridge.webPageBrowsers?.(key);
  if (browsers?.running) {
    const reused = await bridge.openWebPageInBrowser({ key, url, reuse: true });
    if (reused.ok) return;
    // It closed meanwhile: open it again below.
  }
  const route = await findWebRoute(profile, { title });
  const result =
    route.kind === 'direct'
      ? await bridge.openWebPageInBrowser({ key, url })
      : await bridge.openWebPageInBrowser({
          key,
          url,
          proxy: proxyUrl(route.port),
          forwardId: route.forwardId,
        });
  if (!result.ok) throw new Error(`“${title}” could not be opened in a browser: ${result.message}`);
  if (route.kind === 'gateway') {
    showToast(
      'info',
      `“${title}” opened in ${result.browser ?? 'a browser'} through ${route.gateway.target}.`,
      'It runs with a profile of its own, kept for this page. The route stops when that browser closes.',
    );
  }
}

/**
 * Without the desktop app a browser tab cannot be given a proxy: open the
 * page directly, or start a proxy and say where it is.
 */
async function openInBrowserTab(profile: WebProfile, key: string, title: string, url: string): Promise<void> {
  let proxy = browserProxies.get(key);
  // The forward may have been stopped from the forwarding panel, or lost with its gateway.
  if (proxy && !(await forwardRunning(proxy.forwardId))) proxy = undefined;
  if (!proxy) {
    const route = await findWebRoute(profile, { title });
    if (route.kind === 'direct') {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    proxy = { forwardId: route.forwardId, port: route.port };
    browserProxies.set(key, proxy);
  }
  showToast(
    'info',
    `SOCKS5 proxy for “${title}” is running on 127.0.0.1:${proxy.port}.`,
    `Set it as your browser's SOCKS5 proxy (with remote DNS) and open ${url}. Stop it in the forwarding panel.`,
  );
}
