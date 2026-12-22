import { describe, expect, it, vi } from 'vitest';
import type { SshGateway } from '@muxus/shared';
import { runWebPageKey, registerWebPageView } from '../../../client/src/web-page-views.js';
import {
  findWebRoute,
  loadFailureText,
  RouteStopped,
  webAddress,
  webBrowserOffer,
  webPageKey,
  webRouteCandidates,
  type RouteDeps,
} from '../../../client/src/web-hosts.js';

const a: SshGateway = { target: 'bastion-a' };
const b: SshGateway = { target: 'bastion-b' };
const url = 'https://ilo.lab/';

/** Gateways that fail with the given message; the rest start a proxy. */
function deps(failing: Record<string, Error> = {}, reachable = false) {
  const tried: string[] = [];
  const found: RouteDeps = {
    reachable: vi.fn(async () => {
      tried.push('direct');
      return reachable;
    }),
    startProxy: vi.fn(async (gateway: SshGateway) => {
      tried.push(gateway.target);
      const failure = failing[gateway.target];
      if (failure) throw failure;
      return { forwardId: `f-${gateway.target}`, port: 50123 };
    }),
  };
  return { found, tried };
}

describe('the routes of a page', () => {
  it('is reached directly without a gateway, whatever else is set', () => {
    expect(webRouteCandidates({})).toEqual(['direct']);
    expect(webRouteCandidates({ directFirst: true, sshGatewayFallbacks: [b] })).toEqual(['direct']);
  });

  it('tries its gateway, then the fallbacks, with a direct connection first when asked', () => {
    expect(webRouteCandidates({ sshGateway: a, sshGatewayFallbacks: [b] })).toEqual([a, b]);
    expect(webRouteCandidates({ sshGateway: a, sshGatewayFallbacks: [b], directFirst: true })).toEqual(['direct', a, b]);
  });

  it('reads the host and port of an address', () => {
    expect(webAddress('https://ilo.lab/x')).toEqual({ host: 'ilo.lab', port: 443 });
    expect(webAddress('http://10.0.0.5:8080')).toEqual({ host: '10.0.0.5', port: 8080 });
    expect(webAddress('http://[fd00::1]/')).toEqual({ host: '[fd00::1]', port: 80 });
    expect(webAddress('ftp://files.lab')).toBeUndefined();
    expect(webAddress('nonsense')).toBeUndefined();
  });
});

describe('finding a route', () => {
  it('opens a page without a gateway directly, without testing it first', async () => {
    const { found, tried } = deps();
    expect(await findWebRoute({ url }, {}, found)).toEqual({ kind: 'direct' });
    expect(tried).toEqual([]);
  });

  it('uses the gateway', async () => {
    const { found, tried } = deps();
    expect(await findWebRoute({ url, sshGateway: a, sshGatewayFallbacks: [b] }, {}, found)).toEqual({
      kind: 'gateway',
      gateway: a,
      forwardId: 'f-bastion-a',
      port: 50123,
    });
    expect(tried).toEqual(['bastion-a']);
    // The gateway's sign-in names the page's host, or the page where it has a name.
    expect(found.startProxy).toHaveBeenCalledWith(a, {}, 'ilo.lab');
    await findWebRoute({ url, sshGateway: a }, { title: 'Rack 4 iLO' }, found);
    expect(found.startProxy).toHaveBeenLastCalledWith(a, { title: 'Rack 4 iLO' }, 'Rack 4 iLO');
  });

  it('falls back to the next gateway and says what happened', async () => {
    const { found, tried } = deps({ 'bastion-a': new Error('connection refused') });
    const status: string[] = [];
    const route = await findWebRoute(
      { url, sshGateway: a, sshGatewayFallbacks: [b] },
      { onStatus: (message) => status.push(message) },
      found,
    );
    expect(route).toMatchObject({ kind: 'gateway', gateway: b });
    expect(tried).toEqual(['bastion-a', 'bastion-b']);
    expect(status.some((message) => /bastion-a failed \(connection refused\).*bastion-b/.test(message))).toBe(true);
  });

  it('throws the last failure when every gateway fails', async () => {
    const { found } = deps({ 'bastion-a': new Error('refused'), 'bastion-b': new Error('timed out') });
    await expect(findWebRoute({ url, sshGateway: a, sshGatewayFallbacks: [b] }, {}, found)).rejects.toThrow('timed out');
  });

  it('stops at a cancelled sign-in or a refused host key instead of trying the next gateway', async () => {
    for (const failure of [
      new RouteStopped('cancelled'),
      new Error('Authentication cancelled'),
      new Error('Host key verification failed'),
    ]) {
      const { found, tried } = deps({ 'bastion-a': failure });
      await expect(findWebRoute({ url, sshGateway: a, sshGatewayFallbacks: [b] }, {}, found)).rejects.toBe(failure);
      expect(tried).toEqual(['bastion-a']);
    }
  });

  it('with direct first, skips the gateways when the address answers', async () => {
    const { found, tried } = deps({}, true);
    expect(await findWebRoute({ url, sshGateway: a, directFirst: true }, {}, found)).toEqual({ kind: 'direct' });
    expect(found.reachable).toHaveBeenCalledWith('ilo.lab', 443, undefined);
    expect(tried).toEqual(['direct']);
  });

  it('with direct first, goes through the gateway when the address does not answer', async () => {
    const { found, tried } = deps({}, false);
    expect(await findWebRoute({ url, sshGateway: a, directFirst: true }, {}, found)).toMatchObject({
      kind: 'gateway',
      gateway: a,
    });
    expect(tried).toEqual(['direct', 'bastion-a']);
  });

  it('gives up when the search is cancelled', async () => {
    const { found, tried } = deps();
    const abort = new AbortController();
    abort.abort();
    await expect(findWebRoute({ url, sshGateway: a }, { signal: abort.signal }, found)).rejects.toBeInstanceOf(
      RouteStopped,
    );
    expect(tried).toEqual([]);
  });
});

describe('the session a page is shown in', () => {
  it('is the saved host, or a stable name for the site', () => {
    expect(webPageKey({ profileId: 'h_1-a', url })).toBe('h_1-a');
    const site = webPageKey({ url: 'https://ilo.lab/a' });
    expect(site).toMatch(/^site-[a-z0-9]+$/);
    expect(webPageKey({ url: 'https://ilo.lab/b?x=1' })).toBe(site);
    expect(webPageKey({ url: 'https://other.lab/' })).not.toBe(site);
    // An id that could not name a session falls back to the site.
    expect(webPageKey({ profileId: 'a b', url: 'https://ilo.lab/' })).toBe(site);
  });
});

describe('offering a browser', () => {
  it('names the default browser for a page reached directly', () => {
    expect(webBrowserOffer({}, { defaultName: 'Edge', gatewayName: 'Chrome', running: false }, true)).toEqual({
      label: 'Open in Edge',
    });
    expect(webBrowserOffer({}, { running: false }, true)).toEqual({ label: 'Open in browser' });
    expect(webBrowserOffer({}, undefined, true)).toEqual({ label: 'Open in browser' });
  });

  it('names the browser that will take the proxy for a page behind a gateway', () => {
    expect(webBrowserOffer({ sshGateway: a }, { defaultName: 'Edge', gatewayName: 'Edge', running: false }, true)).toEqual({
      label: 'Open in Edge',
    });
    // Safari is the default: the page opens in the browser that can take a proxy.
    expect(webBrowserOffer({ sshGateway: a }, { gatewayName: 'Chrome', running: false }, true)).toEqual({
      label: 'Open in Chrome',
    });
  });

  it('offers nothing behind a gateway when no browser can take a proxy', () => {
    expect(webBrowserOffer({ sshGateway: a }, { running: false }, true)).toBeUndefined();
    expect(webBrowserOffer({ sshGateway: a }, undefined, true)).toBeUndefined();
  });

  it('does not name the browser when the route decides which one it is', () => {
    expect(
      webBrowserOffer({ sshGateway: a, directFirst: true }, { defaultName: 'Edge', gatewayName: 'Chrome', running: false }, true),
    ).toEqual({ label: 'Open in browser' });
  });

  it('always offers the browser outside the desktop app', () => {
    expect(webBrowserOffer({ sshGateway: a }, undefined, false)).toEqual({ label: 'Open in browser' });
  });
});

describe('a page that did not load', () => {
  const failure = (code: number) => ({ code, description: 'ERR', url: 'https://ilo.lab/x' });

  it('says what went wrong, and through which gateway', () => {
    expect(loadFailureText(failure(-105), 'bastion-a')).toBe('The name ilo.lab could not be found through bastion-a.');
    expect(loadFailureText(failure(-102))).toBe('ilo.lab refused the connection.');
    expect(loadFailureText(failure(-118), 'bastion-a')).toBe('ilo.lab did not answer through bastion-a.');
    expect(loadFailureText(failure(-120), 'bastion-a')).toBe('The SSH gateway bastion-a could not connect to ilo.lab.');
    expect(loadFailureText(failure(-130), 'bastion-a')).toBe('The route through bastion-a is no longer there.');
    expect(loadFailureText(failure(-202))).toBe('The certificate of ilo.lab was not accepted.');
    expect(loadFailureText(failure(-999))).toBe('ilo.lab could not be loaded.');
  });
});

describe('browser keys the app had no use for', () => {
  const key = (over: Record<string, unknown>) => ({
    viewId: 7,
    key: '',
    code: '',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    repeat: false,
    ...over,
  });

  it('go back, forward and reload the page they were pressed in', () => {
    let press: (viewId: number) => void = () => undefined;
    vi.stubGlobal('window', {
      muxusDesktop: {
        onWebPagePress: (callback: (viewId: number) => void) => {
          press = callback;
          return () => undefined;
        },
      },
    });
    const controls = { back: vi.fn(), forward: vi.fn(), reload: vi.fn(), pressed: vi.fn() };
    const unregister = registerWebPageView(7, controls);
    // A mouse press inside a page is reported by its view; other views do not hear of it.
    press(8);
    expect(controls.pressed).not.toHaveBeenCalled();
    press(7);
    expect(controls.pressed).toHaveBeenCalledTimes(1);
    expect(runWebPageKey(key({ key: 'ArrowLeft', altKey: true }), false)).toBe(true);
    expect(runWebPageKey(key({ key: 'ArrowRight', altKey: true }), false)).toBe(true);
    expect(runWebPageKey(key({ key: 'F5' }), false)).toBe(true);
    expect(runWebPageKey(key({ key: 'r', metaKey: true }), true)).toBe(true);
    expect(controls.back).toHaveBeenCalledTimes(1);
    expect(controls.forward).toHaveBeenCalledTimes(1);
    expect(controls.reload).toHaveBeenCalledTimes(2);
    // Option+arrow moves by word on macOS, and a tab-moving chord is not a history key.
    expect(runWebPageKey(key({ key: 'ArrowLeft', altKey: true }), true)).toBe(false);
    expect(runWebPageKey(key({ key: 'ArrowLeft', altKey: true, shiftKey: true }), false)).toBe(false);
    expect(runWebPageKey(key({ key: '[', metaKey: true }), true)).toBe(true);
    expect(controls.back).toHaveBeenCalledTimes(2);
    // Ctrl+R is the browser's reload on Linux and Windows, not on macOS.
    expect(runWebPageKey(key({ key: 'r', ctrlKey: true }), true)).toBe(false);
    expect(runWebPageKey(key({ key: 'a' }), false)).toBe(false);
    expect(runWebPageKey(key({ viewId: 8, key: 'F5' }), false)).toBe(false);
    unregister();
    expect(runWebPageKey(key({ key: 'F5' }), false)).toBe(false);
    vi.unstubAllGlobals();
  });
});
