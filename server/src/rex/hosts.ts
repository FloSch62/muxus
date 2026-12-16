import type { EnvironmentActionResponse, RexAction, RexReadingResponse } from '@muxus/shared';
import type { ProbeResult, ProbeRunner } from '../environments/probe-runner.js';
import {
  RexObservers,
  parseRexStatus,
  readRexSessions,
  rexEnvironment,
  rexServerStatus,
  runRexAction,
  startRexServer,
  type RexServerStatus,
} from './server.js';
import { RexError, isRexError, type RexClientInfo, type RexDial } from './protocol.js';

/**
 * How Muxus reaches one host's Rex server: `run` asks the host's `rex` where
 * it listens, `dial` opens streams to that socket. A host Muxus can run
 * commands on but cannot open sockets on has no `dial`.
 */
export interface RexHost {
  /** Names the host's connection: `local`, or the id of an SSH connection. */
  key: string;
  run: ProbeRunner;
  dial?: (socket: string) => RexDial;
}

export type RexReading = RexReadingResponse;

const NO_DIAL = 'Rex is reached through Muxus\'s own SSH connection, which this host is set up not to use (system OpenSSH).';

/**
 * The Rex servers of the hosts Muxus is connected to: where each listens,
 * and one shared connection to each for reading its sessions and acting on
 * them. Terminals open connections of their own.
 */
export class RexHosts {
  private readonly observers: RexObservers;
  /** What each host's `rex` last said, so reading again needs no command. */
  private readonly known = new Map<string, RexServerStatus>();
  /** The last piece of work each host's tabs do one at a time. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(readonly client: RexClientInfo) {
    this.observers = new RexObservers(client);
  }

  /** Read a host's sessions. `probed` is the status command's result when a caller already ran it. */
  async read(host: RexHost, probed?: ProbeResult): Promise<RexReading> {
    let status = probed ? parseRexStatus(probed) : this.known.get(host.key);
    for (let attempt = 0; ; attempt++) {
      status ??= await rexServerStatus(host.run);
      this.known.set(host.key, status);
      if (!status.installed) return {};
      if (status.problem) return { environment: rexEnvironment(status, []), problem: status.problem };
      if (!status.running || !status.socket) return { environment: rexEnvironment({ ...status, running: false }, []) };
      if (!host.dial) return { problem: NO_DIAL };
      try {
        const sessions = await this.observers.use(this.observerKey(host, status.socket), host.dial(status.socket), readRexSessions);
        return { environment: rexEnvironment(status, sessions) };
      } catch (error) {
        // What was remembered may be out of date: the server stopped, or moved.
        if (attempt === 0 && !probed && isRexError(error, 'connection')) {
          status = undefined;
          continue;
        }
        return {
          environment: rexEnvironment(status, []),
          problem: error instanceof Error ? error.message : String(error),
        };
      }
    }
  }

  async act(host: RexHost, action: RexAction): Promise<EnvironmentActionResponse> {
    if (action.action === 'start-server') {
      const status = await startRexServer(host.run);
      this.known.set(host.key, status);
      if (!status.installed) return { ok: false, output: 'rex is not installed on this host' };
      return status.running && !status.problem
        ? { ok: true, output: '' }
        : { ok: false, output: status.problem ?? 'The server did not start.' };
    }
    const dial = await this.dial(host);
    const status = this.known.get(host.key)!;
    return this.observers.use(this.observerKey(host, status.socket!), dial, (control) => runRexAction(control, action));
  }

  /**
   * Streams to a host's server, for a terminal. `start` starts a server that
   * is not running, for a tab that wants a terminal there.
   */
  async dial(host: RexHost, options: { start?: boolean; fresh?: boolean } = {}): Promise<RexDial> {
    let status = options.fresh ? undefined : this.known.get(host.key);
    if (!status?.running || !status.socket) status = await rexServerStatus(host.run);
    if (status.installed && !status.running && !status.problem && options.start) {
      status = await startRexServer(host.run);
    }
    this.known.set(host.key, status);
    if (!status.installed) {
      throw new RexError('Rex is not installed on this host: there is no rex on its PATH, in ~/.local/bin or in the Rex app for macOS.', 'not_found');
    }
    if (status.problem) throw new RexError(`Rex on this host: ${status.problem}.`, 'connection');
    if (!status.running || !status.socket) throw new RexError('No Rex server is running on this host.', 'not_found');
    if (!host.dial) throw new RexError(NO_DIAL, 'not_supported');
    return host.dial(status.socket);
  }

  /**
   * Run `work` for a host after whatever was queued for it before. Tabs that
   * open together look for their terminals one after another, so two of them
   * never both start the session, or the terminal, that is missing.
   */
  exclusive<T>(host: RexHost, work: () => Promise<T>): Promise<T> {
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

  /** Forget a host whose connection is gone. */
  forget(key: string): void {
    this.known.delete(key);
    this.observers.dropHost(`${key}\n`);
  }

  close(): void {
    this.observers.close();
  }

  private observerKey(host: RexHost, socket: string): string {
    return `${host.key}\n${socket}`;
  }
}
