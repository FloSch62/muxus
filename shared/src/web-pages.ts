/**
 * What the desktop app's windows and its main process say to each other
 * about saved web pages shown in tabs.
 */

/** The route a tab sets for a page's session before it shows the page. */
export interface WebPageRoute {
  /** Saved host ID: one session and one cookie jar per host. */
  key: string;
  /** `socks5://127.0.0.1:<port>` through an SSH gateway; absent connects directly. */
  proxy?: string;
  /** The forward behind `proxy`; the session stops it when its last view closes. */
  forwardId?: string;
  /** The gateway the route goes through, as the person knows it. */
  gateway?: string;
}

/** A page session in use, as a tab that joins it sees it. */
export interface WebPageSession {
  /** The partition the page's view must name to be let in. */
  partition: string;
  proxy?: string;
  forwardId?: string;
  gateway?: string;
}

/** A key pressed inside a page that belongs to one of the app's shortcuts. */
export interface WebPageKey {
  /** The embedded view the key was pressed in, as its `getWebContentsId()` names it. */
  viewId: number;
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  repeat: boolean;
}

/** The browsers of this computer a page can be opened in. */
export interface WebPageBrowsers {
  /** Short name of the default browser when it is a known one: "Chrome", "Firefox". */
  defaultName?: string;
  /**
   * The browser a page behind an SSH gateway opens in, with a profile of its
   * own. Absent when no installed browser can be given a proxy.
   */
  gatewayName?: string;
  /** A browser Muxus started for this page is still open. */
  running: boolean;
}

/** A page to open in a browser of this computer. */
export interface WebPageBrowserRequest {
  key: string;
  url: string;
  /** Through this proxy, in the page's own browser profile; absent opens the default browser. */
  proxy?: string;
  /** The forward behind `proxy`; the browser stops it when it closes. */
  forwardId?: string;
  /** Hand the address to the browser already open for this page. */
  reuse?: boolean;
}

export type WebPageBrowserResult =
  | { ok: true; browser?: string }
  | { ok: false; reason: 'invalid' | 'no-browser' | 'not-running' | 'failed'; message: string };
