import { ApiError } from './api/http.js';
import type { ByteProgress } from './api/transfers.js';
import type { TransferProgressState } from './transfer-progress.js';

// A small file takes several round trips to the host and next to no time to
// send, so a folder of them is transferred a few at a time. What the user sees
// stays that of files going one after the other.

/** From this size on a file fills the link by itself, and is transferred alone. */
const ALONE_FROM_BYTES = 1024 * 1024;
/** Requests a job has under way at most. */
const AT_ONCE = 3;
/**
 * Every job may have one request under way at any time. For more it needs one
 * of these places, which all windows share: they also share the browser's six
 * connections to the server, and saves, listings and other requests need some.
 */
const SHARED_PLACES = ['muxus-transfer-1', 'muxus-transfer-2'];
/**
 * The first files go one by one. A host that refuses them, or a folder that
 * holds them already, shows before others are under way.
 */
const ONE_BY_ONE_FIRST = 2;

/** Whether a file is transferred beside others. One of unknown size may be large. */
export function goesBesideOthers(size: number | undefined): boolean {
  return size !== undefined && size < ALONE_FROM_BYTES;
}

/**
 * The paths that a file system may take for one before them, as Windows takes
 * `makefile` for `Makefile`. Their files go alone, so that the second finds the
 * first and the user is asked.
 */
export function pathsLikeEarlierOnes(paths: Iterable<string>): Set<string> {
  const seen = new Set<string>();
  const alike = new Set<string>();
  for (const path of paths) {
    const folded = path.normalize('NFC').toLowerCase();
    if (seen.has(folded)) alike.add(path);
    seen.add(folded);
  }
  return alike;
}

/** Take a place shared by the app's windows, if one is free. Returns how to give it back. */
async function takePlace(): Promise<(() => void) | undefined> {
  // Pages served over plain HTTP from another machine have no locks, and go one by one.
  const locks = globalThis.navigator?.locks;
  if (!locks) return undefined;
  for (const place of SHARED_PLACES) {
    const release = await new Promise<(() => void) | undefined>((resolve) => {
      locks
        .request(place, { ifAvailable: true }, (lock) =>
          lock ? new Promise<void>((done) => resolve(done)) : resolve(undefined),
        )
        .catch(() => resolve(undefined));
    });
    if (release) return release;
  }
  return undefined;
}

/** The requests a job has under way, never more than its places allow. */
class UnderWay {
  private readonly requests = new Set<Promise<unknown>>();
  private started = 0;
  private withoutPlace = 0;

  get count(): number {
    return this.requests.size;
  }

  /** Settles when one of them has. */
  async one(): Promise<void> {
    await Promise.race(this.requests);
  }

  async all(): Promise<void> {
    while (this.requests.size > 0) await this.one();
  }

  /**
   * Run `request` if there is room and, once a place is found, it `may` still.
   * `done` receives its outcome, and whether others were under way meanwhile.
   */
  async start<T>(
    may: () => boolean,
    request: () => Promise<T>,
    done: (outcome: PromiseSettledResult<T>, beside: boolean) => void,
  ): Promise<boolean> {
    if (this.count >= AT_ONCE) return false;
    const release = this.withoutPlace > 0 ? await takePlace() : undefined;
    if ((this.withoutPlace > 0 && !release) || !may()) {
      release?.();
      return false;
    }
    if (!release) this.withoutPlace++;
    const count = ++this.started;
    const besideAtFirst = this.count > 0;
    const running = Promise.allSettled([request()]).then(([outcome]) => {
      this.requests.delete(running);
      if (release) release();
      else this.withoutPlace--;
      done(outcome, besideAtFirst || this.started !== count);
    });
    this.requests.add(running);
    return true;
  }
}

/** Nothing answered at all, Muxus refuses the request itself, or the job is over: asking again is of no use. */
function worthAnotherTry(error: unknown, signal: AbortSignal | undefined): boolean {
  return !signal?.aborted && !(error instanceof ApiError && (error.status === 0 || error.status === 400));
}

/**
 * Run a job's requests, one for each item, in the order of the items and a few
 * at a time where `beside` allows it.
 *
 * After a failure nothing new starts, and what is under way finishes. A host
 * may refuse only because it manages one file at a time, as some devices do:
 * what failed beside others is tried once more alone, and if that helps the
 * rest goes one by one. Otherwise its error is the job's.
 *
 * `answer` may deal with an error that is a question to the user instead, and
 * returns whether it did. It runs with nothing else under way, so there is one
 * question at a time, in the order of the items.
 */
export async function eachInTurn<T>(
  items: readonly T[],
  run: (item: T, index: number) => Promise<unknown>,
  options: {
    signal?: AbortSignal;
    beside?: (item: T) => boolean;
    answer?: (item: T, index: number, error: unknown) => Promise<boolean>;
  } = {},
): Promise<void> {
  const { signal, beside = () => true, answer = async () => false } = options;
  const underWay = new UnderWay();
  let failures: Array<{ index: number; error: unknown; beside: boolean }> = [];
  let alone = false;
  let next = 0;
  const mayStart = () => {
    if (next >= items.length || failures.length > 0 || signal?.aborted) return false;
    if (underWay.count === 0) return true;
    // A file that goes alone was started with nothing under way, and is the last one started.
    return !alone && next > ONE_BY_ONE_FIRST && beside(items[next]!) && beside(items[next - 1]!);
  };
  const start = () => {
    const index = next;
    return underWay.start(
      mayStart,
      () => run(items[next++]!, index),
      (outcome, beside) => {
        if (outcome.status === 'rejected') failures.push({ index, error: outcome.reason, beside });
      },
    );
  };

  for (;;) {
    while (mayStart()) if (!(await start())) break;
    if (underWay.count > 0) {
      await underWay.one();
      if (failures.length === 0 && !signal?.aborted) continue;
      await underWay.all();
    }
    if (failures.length === 0 && next >= items.length) return;
    signal?.throwIfAborted();
    const failed = failures.toSorted((a, b) => a.index - b.index);
    failures = [];
    for (const { index, error, beside } of failed) {
      const item = items[index]!;
      signal?.throwIfAborted();
      if (await answer(item, index, error)) continue;
      if (!beside || !worthAnotherTry(error, signal)) throw error;
      try {
        await run(item, index);
        alone = true;
      } catch (again) {
        if (await answer(item, index, again)) continue;
        signal?.throwIfAborted();
        // The first one tells more: by now the connection may be gone.
        throw error;
      }
    }
  }
}

/**
 * Read `items`, which may grow meanwhile, a few ahead of `next`, which hands
 * out one result after the other in the order of the items. As in
 * {@link eachInTurn}, one that fails beside others is tried again alone.
 */
export function readAhead<T, R>(
  items: readonly T[],
  read: (item: T) => Promise<R>,
  signal?: AbortSignal,
): { next: () => Promise<R> } {
  const underWay = new UnderWay();
  const outcomes = new Map<number, { outcome: PromiseSettledResult<R>; beside: boolean }>();
  let started = 0;
  let handed = 0;
  let alone = false;
  const mayStart = () =>
    started < items.length && !signal?.aborted && (underWay.count === 0 || (!alone && started < handed + AT_ONCE));
  return {
    async next() {
      const index = handed++;
      for (;;) {
        signal?.throwIfAborted();
        const found = outcomes.get(index);
        if (found) {
          outcomes.delete(index);
          if (found.outcome.status === 'fulfilled') return found.outcome.value;
          const { reason } = found.outcome;
          await underWay.all();
          if (!found.beside || !worthAnotherTry(reason, signal)) throw reason;
          try {
            const result = await read(items[index]!);
            alone = true;
            return result;
          } catch {
            signal?.throwIfAborted();
            throw reason;
          }
        }
        while (mayStart()) {
          const at = started;
          const begun = await underWay.start(
            mayStart,
            () => read(items[started++]!),
            (outcome, beside) => outcomes.set(at, { outcome, beside }),
          );
          if (!begun) break;
        }
        if (!outcomes.has(index)) await underWay.one();
      }
    },
  };
}

/** How the transfer of one file is going, as {@link TransferMeter} hears it. */
export interface FileMeter {
  preparing: () => void;
  progress: (progress: ByteProgress) => void;
  finalizing: (loaded: number) => void;
  /** It is over; `bytes` count as done, none for a file that failed or was left out. */
  end: (bytes?: number) => void;
}

const SPEED_SAMPLE_MS = 250;

/**
 * Adds up the files of a job for its one progress bar. The bar never goes
 * back, not when a file starts over either, and shows the file started last.
 */
export class TransferMeter {
  /** Bytes of the files that are done. */
  completed = 0;
  private readonly files = new Map<object, { loaded: number; phase?: TransferProgressState['phase'] }>();
  private latest: { name: string; fileIndex: number } | undefined;
  private loaded = 0;
  private speed = 0;
  private sampledAt = performance.now();
  private sampledBytes = 0;

  constructor(
    private readonly total: number,
    private readonly report: (
      patch: Required<Pick<TransferProgressState, 'name' | 'loaded' | 'bytesPerSecond' | 'phase' | 'fileIndex'>> & {
        total: number | undefined;
      },
    ) => void,
  ) {}

  start(name: string, fileIndex: number, size: number | undefined): FileMeter {
    const file: { loaded: number; phase?: TransferProgressState['phase'] } = { loaded: 0 };
    this.files.set(file, file);
    this.latest = { name, fileIndex };
    const show = (phase: TransferProgressState['phase'], bytesPerSecond = 0) => {
      file.phase = phase;
      // Of a small file the speed says nothing; what counts is how fast they arrive together.
      this.show(goesBesideOthers(size) ? undefined : bytesPerSecond);
    };
    return {
      preparing: () => show('preparing'),
      progress: ({ loaded, bytesPerSecond }) => {
        file.loaded = loaded;
        show('transferring', bytesPerSecond);
      },
      finalizing: (loaded) => {
        file.loaded = loaded;
        show('finalizing');
      },
      end: (bytes = 0) => {
        this.files.delete(file);
        this.completed += bytes;
      },
    };
  }

  private show(ownSpeed: number | undefined): void {
    const files = [...this.files.values()];
    const loaded = files.reduce((sum, file) => sum + file.loaded, this.completed);
    this.loaded = Math.max(this.loaded, loaded);
    this.sample();
    // Cancel is offered as long as something can still be cancelled.
    const phase = (['transferring', 'preparing', 'finalizing'] as const).find((one) => files.some((file) => file.phase === one));
    this.report({
      ...this.latest!,
      loaded: this.loaded,
      // A file that grew since it was listed must not run past the end of the bar.
      total: Math.max(this.total, this.loaded) || undefined,
      bytesPerSecond: ownSpeed ?? this.speed,
      phase: phase ?? 'transferring',
    });
  }

  private sample(): void {
    const now = performance.now();
    const elapsed = now - this.sampledAt;
    if (elapsed < SPEED_SAMPLE_MS) return;
    const speed = ((this.loaded - this.sampledBytes) * 1000) / elapsed;
    this.speed = this.speed > 0 ? this.speed * 0.72 + speed * 0.28 : speed;
    this.sampledAt = now;
    this.sampledBytes = this.loaded;
  }
}
