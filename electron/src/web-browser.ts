import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebPageBrowserResult } from '@muxus/shared';

/**
 * Opening a saved web page in a browser of the computer instead of a Muxus
 * tab. A page reached directly is handed to the default browser like any
 * link. A page behind an SSH gateway needs a browser that can be given a
 * proxy for one profile: the Chromium family takes it on the command line,
 * Firefox reads it from the profile. Such a browser is started with a
 * profile folder Muxus keeps for the page, never the person's own profile: a
 * browser that is already running ignores proxy settings handed to it. Safari
 * only knows the system-wide proxy, so it cannot show a page behind a gateway.
 */

export type BrowserFamily = 'chromium' | 'firefox';

export interface PageBrowser {
  id: string;
  /** Short name for buttons: "Chrome", "Edge", "Firefox". */
  name: string;
  family: BrowserFamily;
  /** The executable to start. */
  path: string;
}

interface KnownBrowser {
  id: string;
  name: string;
  family: BrowserFamily;
  /** Matches what the OS calls the browser: an app name or a desktop entry. */
  match: RegExp;
  /** Commands on PATH. */
  linux: readonly string[];
  /** Executables below an Applications folder. */
  mac: readonly string[];
  /** Executables below Program Files or the user's local app data. */
  windows: readonly string[];
}

/** Browsers that can be given a proxy for one profile, most common first. */
export const KNOWN_BROWSERS: readonly KnownBrowser[] = [
  {
    id: 'chrome',
    name: 'Chrome',
    family: 'chromium',
    match: /google[\s._-]*chrome/i,
    linux: ['google-chrome', 'google-chrome-stable'],
    mac: ['Google Chrome.app/Contents/MacOS/Google Chrome'],
    windows: ['Google/Chrome/Application/chrome.exe'],
  },
  {
    id: 'edge',
    name: 'Edge',
    family: 'chromium',
    match: /microsoft[\s._-]*edge|msedge/i,
    linux: ['microsoft-edge', 'microsoft-edge-stable'],
    mac: ['Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
    windows: ['Microsoft/Edge/Application/msedge.exe'],
  },
  {
    id: 'brave',
    name: 'Brave',
    family: 'chromium',
    match: /brave/i,
    linux: ['brave-browser', 'brave'],
    mac: ['Brave Browser.app/Contents/MacOS/Brave Browser'],
    windows: ['BraveSoftware/Brave-Browser/Application/brave.exe'],
  },
  {
    id: 'vivaldi',
    name: 'Vivaldi',
    family: 'chromium',
    match: /vivaldi/i,
    linux: ['vivaldi', 'vivaldi-stable'],
    mac: ['Vivaldi.app/Contents/MacOS/Vivaldi'],
    windows: ['Vivaldi/Application/vivaldi.exe'],
  },
  {
    id: 'chromium',
    name: 'Chromium',
    family: 'chromium',
    match: /chromium/i,
    linux: ['chromium', 'chromium-browser'],
    mac: ['Chromium.app/Contents/MacOS/Chromium'],
    windows: ['Chromium/Application/chrome.exe'],
  },
  {
    id: 'firefox',
    name: 'Firefox',
    family: 'firefox',
    match: /firefox/i,
    linux: ['firefox'],
    mac: ['Firefox.app/Contents/MacOS/firefox'],
    windows: ['Mozilla Firefox/firefox.exe'],
  },
];

export interface BrowserSearch {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  /** Whether a path is a file that can be started. */
  isExecutable(file: string): boolean;
  /** The start of a file as text, for telling a launcher script from a program. */
  readHead(file: string): string | undefined;
  realPath(file: string): string;
}

export const systemSearch: BrowserSearch = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  isExecutable(file) {
    try {
      if (!fs.statSync(file).isFile()) return false;
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  readHead(file) {
    try {
      const handle = fs.openSync(file, 'r');
      try {
        const buffer = Buffer.alloc(4096);
        return buffer.subarray(0, fs.readSync(handle, buffer, 0, buffer.length, 0)).toString('utf8');
      } finally {
        fs.closeSync(handle);
      }
    } catch {
      return undefined;
    }
  },
  realPath(file) {
    try {
      return fs.realpathSync(file);
    } catch {
      return file;
    }
  },
};

/**
 * A browser packaged as a snap is confined to its own folders and cannot
 * read a profile Muxus keeps elsewhere. Its command is the snap launcher, or
 * a script that calls it.
 */
function isConfined(file: string, search: BrowserSearch): boolean {
  const real = search.realPath(file);
  if (/(^|\/)snap$/.test(real) || real.startsWith('/snap/') || real.startsWith('/var/lib/snapd/')) return true;
  const head = search.readHead(real);
  return head !== undefined && head.startsWith('#!') && /\/snap\/bin\/|\bsnap run\b/.test(head);
}

function candidates(browser: KnownBrowser, search: BrowserSearch): string[] {
  const { platform, env, home } = search;
  if (platform === 'darwin') {
    return ['/Applications', path.posix.join(home, 'Applications')].flatMap((root) =>
      browser.mac.map((file) => path.posix.join(root, file)),
    );
  }
  if (platform === 'win32') {
    const roots = [env['ProgramFiles'], env['ProgramFiles(x86)'], env['LOCALAPPDATA']].filter(
      (root): root is string => !!root,
    );
    return roots.flatMap((root) => browser.windows.map((file) => path.win32.join(root, ...file.split('/'))));
  }
  const folders = (env['PATH'] ?? '').split(':').filter(Boolean);
  return browser.linux.flatMap((command) => folders.map((folder) => path.posix.join(folder, command)));
}

/** The known browsers installed on this computer, in the order of {@link KNOWN_BROWSERS}. */
export function installedBrowsers(search: BrowserSearch = systemSearch): PageBrowser[] {
  const found: PageBrowser[] = [];
  for (const browser of KNOWN_BROWSERS) {
    const file = candidates(browser, search).find(
      (candidate) =>
        search.isExecutable(candidate) && (search.platform !== 'linux' || !isConfined(candidate, search)),
    );
    if (file) found.push({ id: browser.id, name: browser.name, family: browser.family, path: file });
  }
  return found;
}

/** The known browser the OS names as its default (`Google Chrome`, `firefox_firefox.desktop`), if any. */
export function knownBrowserNamed(name: string | undefined): KnownBrowser | undefined {
  if (!name) return undefined;
  return KNOWN_BROWSERS.find((browser) => browser.match.test(name));
}

/**
 * The browser that shows a page behind a gateway: the default browser when
 * it can take a proxy and is installed where Muxus can start it, else the
 * first installed one that can.
 */
export function gatewayBrowser(defaultName: string | undefined, installed: readonly PageBrowser[]): PageBrowser | undefined {
  const preferred = knownBrowserNamed(defaultName);
  return installed.find((browser) => browser.id === preferred?.id) ?? installed[0];
}

/** `socks5://127.0.0.1:1080` as its host and port. */
function proxyPort(proxy: string): number {
  return Number(new URL(proxy).port);
}

/**
 * The proxy of a Firefox profile. `user.js` is read at every start and wins
 * over what the profile saved, so the port of this run replaces the last one.
 */
export function firefoxProxyPrefs(proxy: string): string {
  const prefs: Record<string, string | number | boolean> = {
    'network.proxy.type': 1,
    'network.proxy.socks': '127.0.0.1',
    'network.proxy.socks_port': proxyPort(proxy),
    'network.proxy.socks_version': 5,
    // Names resolve on the gateway, like every request.
    'network.proxy.socks_remote_dns': true,
    'network.proxy.socks5_remote_dns': true,
    // `localhost` means the gateway, for a page served on its loopback interface.
    'network.proxy.no_proxies_on': '',
    'network.proxy.allow_hijacking_localhost': true,
    'browser.shell.checkDefaultBrowser': false,
    'browser.aboutwelcome.enabled': false,
    'datareporting.policy.dataSubmissionPolicyBypassNotification': true,
  };
  return Object.entries(prefs)
    .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`)
    .join('');
}

/** What starts `browser` on `url`; with a proxy, through it and in the page's own profile folder. */
export function browserArguments(
  browser: Pick<PageBrowser, 'family'>,
  profileDir: string,
  url: string,
  proxy?: string,
): string[] {
  if (browser.family === 'firefox') return ['--profile', profileDir, url];
  return [
    `--user-data-dir=${profileDir}`,
    ...(proxy ? [`--proxy-server=${proxy}`, '--proxy-bypass-list=<-loopback>'] : []),
    '--no-first-run',
    '--no-default-browser-check',
    url,
  ];
}

export type BrowserOpenResult = WebPageBrowserResult;

interface RunningBrowser {
  browser: PageBrowser;
  child: ChildProcess;
  profileDir: string;
  forwardId?: string;
}

/** A browser that stops this soon handed the page to another process, or failed. */
const SETTLE_MS = 1_500;

/**
 * The browsers Muxus started for pages behind a gateway, one per page. A
 * browser owns its page's proxy forward and stops it when it closes; Muxus
 * closes the browsers it started when it quits, since their route ends with it.
 */
export class PageBrowsers {
  private readonly running = new Map<string, RunningBrowser>();

  constructor(
    private readonly options: {
      /** Folder below which every page gets its browser profile. */
      profileRoot: () => string;
      stopForward: (forwardId: string) => void;
      installed?: () => PageBrowser[];
      defaultBrowserName?: () => string | undefined;
      /** The environment a browser starts in: the app's own, without what only suits the app. */
      environment?: () => NodeJS.ProcessEnv;
      start?: (file: string, args: string[], env: NodeJS.ProcessEnv | undefined) => ChildProcess;
      settleMs?: number;
    },
  ) {}

  private installed(): PageBrowser[] {
    return (this.options.installed ?? installedBrowsers)();
  }

  /** The browser a page behind a gateway would open in, if this computer has one. */
  browser(): PageBrowser | undefined {
    return gatewayBrowser(this.options.defaultBrowserName?.(), this.installed());
  }

  /** Whether a browser Muxus started for this page is still open. */
  isRunning(key: string): boolean {
    return this.running.has(key);
  }

  /** Hand another address to the browser already open for this page. */
  reuse(key: string, url: string): BrowserOpenResult {
    const current = this.running.get(key);
    if (!current) {
      return { ok: false, reason: 'not-running', message: 'The browser for this page is no longer open.' };
    }
    try {
      // With the profile already in use, the browser passes the address on and exits.
      this.start(current.browser.path, browserArguments(current.browser, current.profileDir, url)).unref();
    } catch (err) {
      return { ok: false, reason: 'failed', message: errorMessage(err) };
    }
    return { ok: true, browser: current.browser.name };
  }

  /**
   * Start the page's browser on `proxy`. The browser owns `forwardId` from
   * here on: it is stopped when the browser closes, or at once when the
   * browser could not be started.
   */
  async open(request: { key: string; url: string; proxy: string; forwardId?: string }): Promise<BrowserOpenResult> {
    const fail = (result: BrowserOpenResult): BrowserOpenResult => {
      if (request.forwardId) this.options.stopForward(request.forwardId);
      return result;
    };
    if (this.running.has(request.key)) {
      // The open browser keeps its own route; this one is not needed.
      return fail(this.reuse(request.key, request.url));
    }
    const browser = this.browser();
    if (!browser) {
      return fail({
        ok: false,
        reason: 'no-browser',
        message:
          'No browser that can be given a proxy was found. Chrome, Edge, Brave, Vivaldi, Chromium and Firefox can.',
      });
    }
    const profileDir = path.join(this.options.profileRoot(), browser.id, request.key);
    let child: ChildProcess;
    try {
      fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
      if (browser.family === 'firefox') {
        fs.writeFileSync(path.join(profileDir, 'user.js'), firefoxProxyPrefs(request.proxy), { mode: 0o600 });
      }
      child = this.start(browser.path, browserArguments(browser, profileDir, request.url, request.proxy));
    } catch (err) {
      return fail({ ok: false, reason: 'failed', message: errorMessage(err) });
    }
    const entry: RunningBrowser = { browser, child, profileDir, forwardId: request.forwardId };
    this.running.set(request.key, entry);
    const ended = new Promise<string | undefined>((resolve) => {
      child.once('error', (err) => resolve(errorMessage(err)));
      child.once('exit', () => resolve(undefined));
    });
    void ended.then(() => {
      if (this.running.get(request.key) !== entry) return;
      this.running.delete(request.key);
      if (entry.forwardId) this.options.stopForward(entry.forwardId);
    });
    const early = await Promise.race([
      ended.then((error) => ({ error })),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), this.options.settleMs ?? SETTLE_MS)),
    ]);
    if (early) {
      return {
        ok: false,
        reason: 'failed',
        message:
          early.error ??
          `${browser.name} closed right away. If a ${browser.name} window for this page is still open from an earlier run of Muxus, close it and try again.`,
      };
    }
    return { ok: true, browser: browser.name };
  }

  /** Close the browsers Muxus started; their routes end with the app. */
  closeAll(): void {
    for (const [key, entry] of this.running) {
      this.running.delete(key);
      if (entry.forwardId) this.options.stopForward(entry.forwardId);
      entry.child.kill();
    }
  }

  private start(file: string, args: string[]): ChildProcess {
    return (this.options.start ?? startBrowser)(file, args, this.options.environment?.());
  }
}

function startBrowser(file: string, args: string[], env: NodeJS.ProcessEnv | undefined): ChildProcess {
  return spawn(file, args, { stdio: 'ignore', windowsHide: false, ...(env ? { env } : {}) });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
