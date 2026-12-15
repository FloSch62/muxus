import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  browserArguments,
  firefoxProxyPrefs,
  gatewayBrowser,
  installedBrowsers,
  knownBrowserNamed,
  PageBrowsers,
  type BrowserSearch,
  type PageBrowser,
} from '../../../electron/src/web-browser.js';

function search(over: Partial<BrowserSearch> & { files?: Record<string, string> }): BrowserSearch {
  const files = over.files ?? {};
  return {
    platform: 'linux',
    env: { PATH: '/usr/local/bin:/usr/bin' },
    home: '/home/me',
    isExecutable: (file) => file in files,
    readHead: (file) => files[file],
    realPath: (file) => file,
    ...over,
  };
}

const chrome: PageBrowser = { id: 'chrome', name: 'Chrome', family: 'chromium', path: '/usr/bin/google-chrome' };
const edge: PageBrowser = { id: 'edge', name: 'Edge', family: 'chromium', path: '/usr/bin/microsoft-edge' };
const firefox: PageBrowser = { id: 'firefox', name: 'Firefox', family: 'firefox', path: '/usr/bin/firefox' };

describe('browsers of this computer', () => {
  it('finds them on PATH on Linux', () => {
    const found = installedBrowsers(
      search({ files: { '/usr/bin/google-chrome': '\x7fELF', '/usr/bin/microsoft-edge': '\x7fELF', '/usr/bin/firefox': '\x7fELF' } }),
    );
    expect(found).toEqual([chrome, edge, firefox]);
  });

  it('leaves out a snap, which cannot read a profile kept elsewhere', () => {
    const found = installedBrowsers(
      search({
        files: {
          '/usr/bin/firefox': '#!/bin/sh\nexec /snap/bin/firefox "$@"\n',
          '/usr/bin/chromium': '\x7fELF',
          '/usr/bin/google-chrome': '#!/bin/bash\nexec -a "$0" "$HERE/chrome" "$@"\n',
        },
        realPath: (file) => (file === '/usr/bin/chromium' ? '/usr/bin/snap' : file),
      }),
    );
    expect(found.map((browser) => browser.id)).toEqual(['chrome']);
  });

  it('looks in the Applications folders on macOS', () => {
    const found = installedBrowsers(
      search({
        platform: 'darwin',
        files: {
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge': '',
          '/home/me/Applications/Firefox.app/Contents/MacOS/firefox': '',
        },
      }),
    );
    expect(found.map((browser) => browser.id)).toEqual(['edge', 'firefox']);
  });

  it('looks below Program Files and the local app data on Windows', () => {
    const found = installedBrowsers(
      search({
        platform: 'win32',
        env: { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
        files: {
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe': '',
          'C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe': '',
        },
      }),
    );
    expect(found.map((browser) => browser.id)).toEqual(['chrome', 'edge']);
  });

  it('recognizes the default browser by what the OS calls it', () => {
    expect(knownBrowserNamed('Google Chrome')?.id).toBe('chrome');
    expect(knownBrowserNamed('google-chrome.desktop')?.id).toBe('chrome');
    expect(knownBrowserNamed('Microsoft Edge')?.id).toBe('edge');
    expect(knownBrowserNamed('microsoft-edge.desktop')?.id).toBe('edge');
    expect(knownBrowserNamed('firefox_firefox.desktop')?.id).toBe('firefox');
    expect(knownBrowserNamed('Brave Browser')?.id).toBe('brave');
    expect(knownBrowserNamed('Safari')).toBeUndefined();
    expect(knownBrowserNamed(undefined)).toBeUndefined();
  });

  it('opens a page behind a gateway in the default browser when that one can take a proxy', () => {
    const installed = [chrome, edge, firefox];
    expect(gatewayBrowser('Microsoft Edge', installed)).toBe(edge);
    expect(gatewayBrowser('firefox.desktop', installed)).toBe(firefox);
    // Safari cannot; neither can a default that is not installed where Muxus can start it.
    expect(gatewayBrowser('Safari', installed)).toBe(chrome);
    expect(gatewayBrowser('Brave Browser', installed)).toBe(chrome);
    expect(gatewayBrowser(undefined, [firefox])).toBe(firefox);
    expect(gatewayBrowser('Google Chrome', [])).toBeUndefined();
  });
});

describe('starting a browser on a page', () => {
  it('gives the Chromium family its proxy and profile on the command line', () => {
    expect(browserArguments(chrome, '/profiles/p1', 'https://ilo.lab/', 'socks5://127.0.0.1:50123')).toEqual([
      '--user-data-dir=/profiles/p1',
      '--proxy-server=socks5://127.0.0.1:50123',
      '--proxy-bypass-list=<-loopback>',
      '--no-first-run',
      '--no-default-browser-check',
      'https://ilo.lab/',
    ]);
    // Handing another address to the browser that is already open needs no proxy.
    expect(browserArguments(chrome, '/profiles/p1', 'https://ilo.lab/x')).toEqual([
      '--user-data-dir=/profiles/p1',
      '--no-first-run',
      '--no-default-browser-check',
      'https://ilo.lab/x',
    ]);
  });

  it('gives Firefox its profile, which carries the proxy', () => {
    expect(browserArguments(firefox, '/profiles/p1', 'https://ilo.lab/', 'socks5://127.0.0.1:50123')).toEqual([
      '--profile',
      '/profiles/p1',
      'https://ilo.lab/',
    ]);
    const prefs = firefoxProxyPrefs('socks5://127.0.0.1:50123');
    expect(prefs).toContain('user_pref("network.proxy.type", 1);');
    expect(prefs).toContain('user_pref("network.proxy.socks", "127.0.0.1");');
    expect(prefs).toContain('user_pref("network.proxy.socks_port", 50123);');
    expect(prefs).toContain('user_pref("network.proxy.socks_remote_dns", true);');
    expect(prefs).toContain('user_pref("network.proxy.allow_hijacking_localhost", true);');
  });
});

describe('the browsers Muxus started', () => {
  let root: string;
  let stopped: string[];
  let started: { file: string; args: string[]; child: EventEmitter & { kill: ReturnType<typeof vi.fn>; unref: () => void } }[];

  const browsers = (installed: PageBrowser[], defaultName?: string) =>
    new PageBrowsers({
      profileRoot: () => root,
      stopForward: (id) => void stopped.push(id),
      installed: () => installed,
      defaultBrowserName: () => defaultName,
      settleMs: 5,
      start: (file, args) => {
        const child = Object.assign(new EventEmitter(), { kill: vi.fn(), unref: () => undefined });
        started.push({ file, args, child });
        return child as unknown as ChildProcess;
      },
    });
  const request = { key: 'p1', url: 'https://ilo.lab/', proxy: 'socks5://127.0.0.1:50123', forwardId: 'f1' };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'muxus-web-browser-'));
    stopped = [];
    started = [];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('starts the default browser with a profile kept for the page', async () => {
    const pages = browsers([chrome, edge], 'microsoft-edge.desktop');
    expect(await pages.open(request)).toEqual({ ok: true, browser: 'Edge' });
    expect(started).toHaveLength(1);
    expect(started[0]!.file).toBe(edge.path);
    expect(started[0]!.args[0]).toBe(`--user-data-dir=${path.join(root, 'edge', 'p1')}`);
    expect(pages.isRunning('p1')).toBe(true);
    expect(stopped).toEqual([]);
  });

  it('stops the route when the browser closes', async () => {
    const pages = browsers([chrome]);
    await pages.open(request);
    started[0]!.child.emit('exit', 0);
    await Promise.resolve();
    expect(pages.isRunning('p1')).toBe(false);
    expect(stopped).toEqual(['f1']);
  });

  it('writes the proxy into a Firefox profile before starting it', async () => {
    const pages = browsers([firefox]);
    expect(await pages.open(request)).toEqual({ ok: true, browser: 'Firefox' });
    const profile = path.join(root, 'firefox', 'p1');
    expect(started[0]!.args).toEqual(['--profile', profile, 'https://ilo.lab/']);
    expect(readFileSync(path.join(profile, 'user.js'), 'utf8')).toContain('"network.proxy.socks_port", 50123');
  });

  it('hands another address to the browser that is already open, and drops the spare route', async () => {
    const pages = browsers([chrome]);
    await pages.open(request);
    expect(await pages.open({ ...request, url: 'https://ilo.lab/x', forwardId: 'f2' })).toEqual({
      ok: true,
      browser: 'Chrome',
    });
    expect(started).toHaveLength(2);
    expect(started[1]!.args).not.toContain('--proxy-server=socks5://127.0.0.1:50123');
    expect(started[1]!.args.at(-1)).toBe('https://ilo.lab/x');
    expect(stopped).toEqual(['f2']);
    expect(pages.reuse('p1', 'https://ilo.lab/y')).toEqual({ ok: true, browser: 'Chrome' });
    expect(pages.reuse('other', 'https://ilo.lab/')).toMatchObject({ ok: false, reason: 'not-running' });
  });

  it('says so when no browser can take a proxy, and stops the route', async () => {
    const pages = browsers([], 'Safari');
    expect(await pages.open(request)).toMatchObject({ ok: false, reason: 'no-browser' });
    expect(stopped).toEqual(['f1']);
    expect(started).toEqual([]);
  });

  it('reports a browser that closes right away, and stops the route', async () => {
    const pages = browsers([chrome]);
    const opening = pages.open(request);
    started[0]!.child.emit('exit', 1);
    expect(await opening).toMatchObject({ ok: false, reason: 'failed' });
    expect(pages.isRunning('p1')).toBe(false);
    expect(stopped).toEqual(['f1']);
  });

  it('closes what it started when Muxus quits', async () => {
    const pages = browsers([chrome]);
    await pages.open(request);
    pages.closeAll();
    expect(started[0]!.child.kill).toHaveBeenCalled();
    expect(stopped).toEqual(['f1']);
    expect(pages.isRunning('p1')).toBe(false);
  });
});
