import { describe, expect, it, vi } from 'vitest';
import type { WebPreferences } from 'electron';

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  BrowserWindow: class {},
  clipboard: {},
  dialog: {},
  ipcMain: { handle: vi.fn() },
  Menu: {},
  session: {},
}));

const { admitWebview, forwardOfRequest, isWebUrl, parseWebPageRoute, webPagePartition } = await import(
  '../../../electron/src/web-pages.js'
);

describe('web page routes', () => {
  it('accepts a direct route and a route through a gateway', () => {
    expect(parseWebPageRoute({ key: 'abc_1' })).toEqual({ key: 'abc_1' });
    const through = { key: 'abc_1', proxy: 'socks5://127.0.0.1:50123', forwardId: 'Ab3_-x9', gateway: 'bastion-a' };
    expect(parseWebPageRoute(through)).toEqual(through);
  });

  it('refuses a proxy that is not a local SOCKS5 forward', () => {
    expect(parseWebPageRoute({ key: 'a', proxy: 'socks5://10.0.0.1:1080' })).toBeUndefined();
    expect(parseWebPageRoute({ key: 'a', proxy: 'http://127.0.0.1:8080' })).toBeUndefined();
    expect(parseWebPageRoute({ key: 'a', proxy: 'socks5://127.0.0.1:1080/x' })).toBeUndefined();
  });

  it('refuses names that could leave their place', () => {
    expect(parseWebPageRoute({ key: 'a b' })).toBeUndefined();
    expect(parseWebPageRoute({ key: '../x' })).toBeUndefined();
    expect(parseWebPageRoute({ key: 'a', proxy: 'socks5://127.0.0.1:1', forwardId: '../../x' })).toBeUndefined();
    expect(parseWebPageRoute(null)).toBeUndefined();
  });

  it('refuses a forward or a gateway without the proxy they belong to', () => {
    expect(parseWebPageRoute({ key: 'a', forwardId: 'f1' })).toBeUndefined();
    expect(parseWebPageRoute({ key: 'a', gateway: 'bastion-a' })).toBeUndefined();
  });

  it('still names the forward of a refused request, so it can be stopped', () => {
    expect(forwardOfRequest({ key: 'a b', forwardId: 'f1' })).toBe('f1');
    expect(forwardOfRequest({ forwardId: '../x' })).toBeUndefined();
    expect(forwardOfRequest(null)).toBeUndefined();
  });

  it('knows web addresses from the rest', () => {
    expect(isWebUrl('https://ilo.lab/')).toBe(true);
    expect(isWebUrl('http://10.0.0.5:8080/x')).toBe(true);
    expect(isWebUrl('file:///etc/passwd')).toBe(false);
    expect(isWebUrl('javascript:alert(1)')).toBe(false);
    expect(isWebUrl('not an address')).toBe(false);
  });
});

describe('embedded views an app window may attach', () => {
  const known = new Set(['abc_1']);
  const params = (over: Record<string, string> = {}) => ({
    partition: webPagePartition('abc_1'),
    src: 'https://ilo.lab/',
    ...over,
  });

  it('admits a page whose session a tab set up, with every preference fixed', () => {
    const preferences = {
      preload: '/tmp/evil.js',
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
      webSecurity: false,
      webviewTag: true,
    } as WebPreferences;
    expect(admitWebview(preferences, params(), known)).toBe(true);
    expect(preferences).toMatchObject({
      partition: 'persist:muxus-web-abc_1',
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    });
    expect(preferences.preload).toBeUndefined();
  });

  it('refuses a session no tab set up, or one that is not a page session', () => {
    expect(admitWebview({}, params({ partition: webPagePartition('other') }), known)).toBe(false);
    expect(admitWebview({}, params({ partition: 'persist:something-else' }), known)).toBe(false);
    expect(admitWebview({}, params({ partition: '' }), known)).toBe(false);
  });

  it('refuses an address that is not a web page', () => {
    expect(admitWebview({}, params({ src: 'file:///etc/passwd' }), known)).toBe(false);
    expect(admitWebview({}, params({ src: '' }), known)).toBe(false);
  });
});
