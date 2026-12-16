import type { IPty } from 'node-pty';

/** How long a shell gets to go before the next terminal is ended anyway. */
const END_WAIT_MS = 2000;

/** What ending a terminal needs of it. */
export type EndablePty = Pick<IPty, 'kill' | 'onExit'>;

/**
 * Ends terminals, on Windows one at a time.
 *
 * node-pty keeps its Windows terminals in a list that it does not lock, and
 * each terminal takes itself off that list on a thread of its own once its
 * shell has exited. Two that go in the same moment get in each other's way:
 * one no longer finds its entry, and the library stops the whole process with
 * a failed assertion. Closing the app, or a window with several terminals,
 * ends all of them at once. So each waits here until the one before it has
 * reported its exit.
 *
 * A terminal whose shell has already exited is not ended again: node-pty would
 * look up its processes and, finding none, end whatever has its process id by
 * then.
 */
export class PtyEndings {
  private readonly open = new Set<EndablePty>();
  private readonly ending = new Set<EndablePty>();
  private readonly exited = new WeakSet<EndablePty>();
  private last: Promise<void> = Promise.resolve();
  /** How many are being ended or wait for their turn. */
  private queued = 0;

  constructor(
    private readonly inTurn: boolean = process.platform === 'win32',
    private readonly waitMs: number = END_WAIT_MS,
  ) {}

  /** A terminal that was just started: it is ended with the others when the server closes. */
  track<T extends EndablePty>(pty: T): T {
    if (this.open.has(pty) || this.exited.has(pty)) return pty;
    this.open.add(pty);
    pty.onExit(() => {
      this.exited.add(pty);
      this.open.delete(pty);
      this.ending.delete(pty);
    });
    return pty;
  }

  /** End a terminal. Nothing happens to one that has exited, or that is being ended. */
  end(pty: EndablePty): void {
    if (this.exited.has(pty) || this.ending.has(pty)) return;
    // One that was never handed over is taken to run still.
    this.track(pty);
    this.ending.add(pty);
    if (!this.inTurn) {
      kill(pty);
      return;
    }
    // With none before it, it is ended here and now, as a caller expects of ending a terminal.
    const turn = this.queued === 0 ? this.endAndWait(pty) : this.last.then(() => this.endAndWait(pty));
    this.queued += 1;
    this.last = turn.then(() => {
      this.queued -= 1;
    });
  }

  /** End every terminal that still runs, and wait until they are gone. */
  async endAll(): Promise<void> {
    for (const pty of this.open) this.end(pty);
    // A terminal ended while this waited is waited for too.
    for (let waited: Promise<void> | undefined; waited !== this.last; ) {
      waited = this.last;
      await waited;
    }
  }

  private endAndWait(pty: EndablePty): Promise<void> {
    // Its shell exited while it waited for its turn.
    if (!this.open.has(pty)) return Promise.resolve();
    return new Promise((resolve) => {
      // A shell that will not go must not keep the others open.
      const timer = setTimeout(resolve, this.waitMs);
      pty.onExit(() => {
        clearTimeout(timer);
        resolve();
      });
      kill(pty);
    });
  }
}

function kill(pty: EndablePty): void {
  try {
    pty.kill();
  } catch {
    // It went in this moment.
  }
}

/** The terminals this server started. */
export const ptyEndings = new PtyEndings();
