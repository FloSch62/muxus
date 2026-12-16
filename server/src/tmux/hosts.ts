import { spawn } from 'node:child_process';
import { Duplex } from 'node:stream';
import { shellQuote, type EnvironmentActionResponse, type TmuxAction, type TmuxReadingResponse } from '@muxus/shared';
import { HOST_TOOL_PATH, type ProbeRunner } from '../environments/probe-runner.js';
import type { SshTransport } from '../ssh/engine.js';
import { TmuxError, type TmuxOpen } from './control.js';
import { TmuxGone, TmuxLink, type TmuxTerminal } from './link.js';
import {
  TMUX_LIST_FORMAT,
  newTmuxWindow,
  parseTmuxList,
  readTmux,
  runTmuxAction,
  splitTmuxId,
  startTmuxSession,
  tmuxReading,
  tmuxUnsupported,
  type ListedSession,
  type TmuxListing,
} from './listing.js';

/**
 * How Muxus reaches one host's tmux: `run` runs its commands, `open` starts a
 * client that stays, for the tabs. A host Muxus can run commands on but hold
 * no stream open to has no `open`.
 */
export interface TmuxHost {
  /** Names the host's connection: `local`, or the id of an SSH connection. */
  key: string;
  run: ProbeRunner;
  open?: TmuxOpen;
}

const NO_OPEN =
  'tmux is attached through Muxus\'s own SSH connection, which this host is set up not to use (system OpenSSH).';

/**
 * What a client is started under: the host's tools on the PATH, and no tmux pane's own surroundings.
 *
 * What the client prints passes through `cat`, and goes nowhere once nobody reads it any
 * more. tmux lets a client go only after it has written everything it had for it. A client
 * whose reader is gone, because the connection closed while a pane was printing, would
 * otherwise stay attached for good, and a server told to exit would wait for it forever.
 */
const CLIENT = `${HOST_TOOL_PATH}; export PATH; unset TMUX TMUX_PANE; "$@" | { cat; cat >/dev/null; }`;

/** A control client on a host, over a channel of its SSH connection. */
export function sshTmuxOpen(transport: SshTransport): TmuxOpen {
  return async (argv) => {
    const channel = await transport.exec(`sh -c ${shellQuote(CLIENT)} muxus ${argv.map(shellQuote).join(' ')}`);
    channel.stderr.resume();
    return channel;
  };
}

/**
 * A control client behind a program of this computer that runs an `sh`: its
 * own, or one inside something the program reaches into, as `wsl.exe` does.
 * `args` end with that `sh`.
 */
export function processTmuxOpen(file: string, args: readonly string[]): TmuxOpen {
  return (argv) =>
    new Promise((resolve, reject) => {
      const child = spawn(file, [...args, '-c', CLIENT, 'muxus', ...argv], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      child.once('error', (error) => reject(new TmuxError(`Could not start tmux: ${error.message}`, 'connection')));
      child.stdin.on('error', () => {});
      child.once('spawn', () => resolve(Duplex.from({ writable: child.stdin, readable: child.stdout })));
    });
}

/** A control client on this computer. */
export function localTmuxOpen(): TmuxOpen {
  return processTmuxOpen('sh', []);
}

export interface TmuxAttachOptions {
  /** The session the tab showed last. */
  sessionId?: string;
  /** Its name, which finds it again when the id is another server's. */
  sessionName?: string;
  /** The pane the tab showed last. */
  blockId?: string;
  /** Names a tab that asked for a session of its own, so that asking twice starts one. */
  startKey?: string;
  /** Whether what is missing may be started. A tab nobody asked for just now starts nothing. */
  create: boolean;
  cols: number;
  rows: number;
}

/**
 * The tmux of the hosts Muxus is connected to: what each keeps running, and
 * one client per session that tabs are attached to.
 */
export class TmuxHosts {
  private readonly links = new Map<string, Promise<TmuxLink>>();
  /** The clients that are attached, by the same names. */
  private readonly attached = new Map<string, TmuxLink>();
  /** What each host's tmux last listed, and when. */
  private readonly known = new Map<string, { at: number; listing: TmuxListing }>();
  /** The last piece of work each host's tabs do one at a time. */
  private readonly queues = new Map<string, Promise<void>>();

  /**
   * Read a host's sessions. A reading no older than `maxAgeMs` is given
   * again: every other one costs the host a command, which a list that is
   * kept current asks for every few seconds. While a tab is attached its
   * client is asked instead, which costs nothing and is always fresh.
   */
  async read(host: TmuxHost, options: { maxAgeMs?: number } = {}): Promise<TmuxReadingResponse> {
    try {
      return tmuxReading(await this.listing(host, options.maxAgeMs));
    } catch (error) {
      return { problem: error instanceof Error ? error.message : String(error) };
    }
  }

  async act(host: TmuxHost, action: TmuxAction): Promise<EnvironmentActionResponse> {
    try {
      // After the tabs that are attaching, so that none of them finds half of what is being made.
      return await this.exclusive(host, async () => {
        // Which tmux it is does not change while it runs, so any reading tells.
        // A host that cannot be read says why when the action itself is run.
        const version = await this.listing(host, Number.POSITIVE_INFINITY).then(
          (listing) => listing.version,
          () => undefined,
        );
        return runTmuxAction(host.run, action, version);
      });
    } finally {
      const known = this.known.get(host.key);
      if (known) known.at = 0;
    }
  }

  private async listing(host: TmuxHost, maxAgeMs = 0): Promise<TmuxListing> {
    const known = this.known.get(host.key);
    const link = [...this.attached].find(([name, attached]) => name.startsWith(`${host.key}\n`) && !attached.closed)?.[1];
    if (link && known?.listing.installed) {
      try {
        const lines = await link.list(TMUX_LIST_FORMAT);
        const { problem: _problem, stamp: _stamp, ...version } = known.listing;
        const listing: TmuxListing = { ...version, ...parseTmuxList(lines.join('\n')) };
        this.known.set(host.key, { at: Date.now(), listing });
        return listing;
      } catch {
        // The client is on its way out: ask the host itself.
      }
    }
    if (known && maxAgeMs > 0 && Date.now() - known.at <= maxAgeMs) return known.listing;
    const listing = await readTmux(host.run);
    this.known.set(host.key, { at: Date.now(), listing });
    return listing;
  }

  /**
   * Attach to the pane a tab asks for, on a server where it may be gone by
   * now. A tab keeps asking for the pane it showed last. When that pane is
   * gone, a new window in the same session takes its place; when the whole
   * session has ended, the session of the same name does, started anew if
   * need be. So a tab that reconnects or is restored comes back with a shell.
   */
  async attach(host: TmuxHost, options: TmuxAttachOptions): Promise<TmuxTerminal> {
    if (!host.open) throw new TmuxError(NO_OPEN, 'not_supported');
    const found = await this.exclusive(host, () => this.find(host, options));
    const session = splitTmuxId(found.session)!;
    const pane = splitTmuxId(found.block)!;
    for (let attempt = 0; ; attempt++) {
      const link = await this.link(host, found.session, session.own, found.listing);
      if (link.closed) continue;
      link.hold();
      try {
        return await link.attachPane(pane.own, { session: found.session, block: found.block }, options.cols, options.rows);
      } catch (error) {
        // The client went away while this tab was on its way to it: start another.
        if (attempt === 0 && link.closed) continue;
        throw error;
      } finally {
        link.release();
      }
    }
  }

  private async find(
    host: TmuxHost,
    options: TmuxAttachOptions,
  ): Promise<{ session: string; block: string; listing: TmuxListing }> {
    const listing = await this.listing(host);
    if (!listing.installed) throw new TmuxError('tmux is not installed on this host.', 'not_found');
    const unsupported = tmuxUnsupported(listing);
    if (unsupported) throw new TmuxError(unsupported, 'not_supported');
    if (listing.problem) throw new TmuxError(`tmux on this host: ${listing.problem}.`, 'connection');
    const { create } = options;
    const size = { cols: options.cols, rows: options.rows };

    let session: ListedSession | undefined = options.sessionId
      ? listing.sessions.find((listed) => listed.id === options.sessionId)
      : undefined;
    if (!session) {
      // Known by an id alone that is gone: the server's first session is not this tab's.
      if (!create && options.sessionId && !options.sessionName) throw new TmuxGone('session', undefined);
      // A tab that asked for a session of its own has none to come back to until it made one.
      const own = !options.sessionId && options.startKey ? options.startKey : undefined;
      session = own
        ? listing.sessions.find((listed) => listed.startKey === own)
        : options.sessionName
          ? listing.sessions.find((listed) => listed.label === options.sessionName)
          : listing.sessions[0];
      if (!session) {
        if (!create) throw new TmuxGone('session', options.sessionName);
        // tmux has one session of a name. A tab that wants its own beside one of that name lets tmux number it.
        const taken = !!options.sessionName && listing.sessions.some((listed) => listed.label === options.sessionName);
        const made = await startTmuxSession(host.run, {
          ...(options.sessionName && !taken ? { name: options.sessionName } : {}),
          ...(own ? { startKey: own } : {}),
          ...size,
          ...(listing.version ? { version: listing.version } : {}),
        });
        this.stale(host);
        return { session: made.session, block: made.block, listing };
      }
    }

    const panes = session.windows.flatMap((window) => window.terminals.map((terminal) => terminal.id));
    if (options.blockId && panes.includes(options.blockId)) {
      return { session: session.id, block: options.blockId, listing };
    }
    // Without a pane asked for, the one in focus. In place of one that is
    // gone, never a pane another tab may show: a new one.
    let block: string | undefined;
    if (!options.blockId) {
      const active = session.windows.find((window) => window.id === session!.activeWindow) ?? session.windows[0];
      block = (active?.focused && panes.includes(active.focused) ? active.focused : undefined) ?? panes[0];
    }
    if (!block && !create) throw new TmuxGone('terminal', session.label);
    if (!block) {
      block = (await newTmuxWindow(host.run, session.id, listing.version)).block;
      this.stale(host);
    }
    return { session: session.id, block, listing };
  }

  /** The client attached to a session, started when no tab holds one. */
  private link(host: TmuxHost, session: string, own: string, listing: TmuxListing): Promise<TmuxLink> {
    const key = `${host.key}\n${session}`;
    const existing = this.links.get(key);
    if (existing) return existing;
    const opening = TmuxLink.open({
      open: host.open!,
      session: own,
      ...(listing.version ? { version: listing.version } : {}),
      alive: async () => (await readTmux(host.run)).sessions.some((listed) => listed.id === session),
    });
    this.links.set(key, opening);
    const forget = () => {
      if (this.links.get(key) !== opening) return;
      this.links.delete(key);
      this.attached.delete(key);
    };
    opening.then((link) => {
      if (link.closed) return forget();
      if (this.links.get(key) === opening) this.attached.set(key, link);
      link.onClose(forget);
    }, forget);
    return opening;
  }

  /** What was listed is out of date: something was just made. */
  private stale(host: TmuxHost): void {
    const known = this.known.get(host.key);
    if (known) known.at = 0;
  }

  /**
   * Run `work` for a host after whatever was queued for it before. Tabs that
   * open together look for their panes one after another, so two of them
   * never both start the session, or the window, that is missing.
   */
  exclusive<T>(host: TmuxHost, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(host.key) ?? Promise.resolve();
    const run = before.then(work);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(host.key, settled);
    void settled.then(() => {
      if (this.queues.get(host.key) === settled) this.queues.delete(host.key);
    });
    return run;
  }

  /** Forget a host whose connection is gone, and tell the tabs still attached through it. */
  forget(key: string, reason = 'The connection to the host closed.'): void {
    this.known.delete(key);
    for (const [name, opening] of this.links) {
      if (!name.startsWith(`${key}\n`)) continue;
      this.links.delete(name);
      this.attached.delete(name);
      void opening.then(
        (link) => link.lost(reason),
        () => undefined,
      );
    }
  }

  close(): void {
    for (const opening of this.links.values()) {
      void opening.then(
        (link) => link.lost('Muxus is closing.'),
        () => undefined,
      );
    }
    this.links.clear();
    this.attached.clear();
    this.known.clear();
  }
}
