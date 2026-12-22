import type {} from '../../../client/src/desktop.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../client/src/api/http.js';
import { eachInTurn, goesBesideOthers, readAhead, TransferMeter } from '../../../client/src/transfer-queue.js';
import type { TransferProgressState } from '../../../client/src/transfer-progress.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

const wait = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const numbers = (count: number) => Array.from({ length: count }, (_, index) => index);

/** Requests that take a moment each. `most` were under way at once, and `late` started after the first failure. */
function host(options: { fail?: (item: number, underWay: number, attempt: number) => unknown } = {}) {
  const log = { started: [] as number[], finished: [] as number[], underWay: 0, most: 0, sizes: [] as number[], late: [] as number[] };
  let failed = false;
  const run = async (item: number) => {
    log.started.push(item);
    if (failed) log.late.push(item);
    log.underWay++;
    log.most = Math.max(log.most, log.underWay);
    log.sizes.push(log.underWay);
    const attempt = log.started.filter((one) => one === item).length;
    const error = options.fail?.(item, log.underWay, attempt);
    await wait();
    log.underWay--;
    if (error) {
      failed = true;
      throw error;
    }
    log.finished.push(item);
  };
  return { log, run };
}

/** A host that allows one open file: every request beside another is refused. */
const oneAtATime = (_item: number, underWay: number) =>
  underWay > 1 ? new ApiError(500, 'Too many open files') : undefined;

describe('running the requests of a job', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts them in order, the first two alone and then three at once', async () => {
    const { log, run } = host();
    await eachInTurn(numbers(12), run);
    expect(log.started).toEqual(numbers(12));
    expect(log.finished.toSorted((a, b) => a - b)).toEqual(numbers(12));
    expect(log.sizes.slice(0, 3)).toEqual([1, 1, 1]);
    expect(log.most).toBe(3);
  });

  it('leaves room for others when several jobs run at once', async () => {
    const jobs = [host(), host(), host()];
    let most = 0;
    await Promise.all(
      jobs.map(({ log, run }) =>
        eachInTurn(numbers(12), (item) => {
          const running = run(item);
          most = Math.max(most, jobs.reduce((sum, job) => sum + job.log.underWay, 0));
          return running;
        }).then(() => expect(log.finished).toHaveLength(12)),
      ),
    );
    // One for each job, and two more between them.
    expect(most).toBe(5);
  });

  it('goes one by one where windows cannot share their places', async () => {
    vi.stubGlobal('navigator', {});
    const { log, run } = host();
    await eachInTurn(numbers(6), run);
    expect(log.started).toEqual(numbers(6));
    expect(log.most).toBe(1);
  });

  it('runs an item that goes alone with nothing beside it', async () => {
    const { log, run } = host();
    const beside: Array<[number, number]> = [];
    await eachInTurn(
      numbers(10),
      (item) => {
        const running = run(item);
        beside.push([item, log.underWay]);
        return running;
      },
      { beside: (item) => item !== 5 },
    );
    expect(log.started).toEqual(numbers(10));
    expect(beside.find(([item]) => item === 5)).toEqual([5, 1]);
    expect(beside.find(([item]) => item === 6)).toEqual([6, 1]);
    expect(log.finished.indexOf(5)).toBe(5);
    expect(log.most).toBe(3);
  });

  it('finishes everything on a host that manages one at a time, and goes one by one from then on', async () => {
    const { log, run } = host({ fail: oneAtATime });
    await eachInTurn(numbers(10), run);
    expect(log.finished.toSorted((a, b) => a - b)).toEqual(numbers(10));
    // Only the first three that were tried beside others are asked for twice.
    expect(log.started.length).toBeLessThanOrEqual(13);
    expect(log.sizes.slice(6).every((size) => size === 1)).toBe(true);
  });

  it('lets the others finish after a failure, tries it once more alone, and starts nothing new', async () => {
    const failure = new ApiError(500, 'Permission denied');
    const { log, run } = host({ fail: (item) => (item === 3 ? failure : undefined) });
    await expect(eachInTurn(numbers(10), run)).rejects.toBe(failure);
    expect(log.late).toEqual([3]);
    expect(log.started).not.toContain(6);
    expect(log.finished).toContain(4);
    expect(log.sizes.at(-1)).toBe(1);
  });

  it('does not try again what failed with nothing beside it, or got no answer', async () => {
    const alone = host({ fail: (item) => (item === 1 ? new Error('no') : undefined) });
    await expect(eachInTurn(numbers(3), alone.run)).rejects.toThrow('no');
    expect(alone.log.started).toEqual([0, 1]);

    const gone = host({ fail: (item) => (item === 3 ? new ApiError(0, 'Cannot reach the Muxus backend') : undefined) });
    await expect(eachInTurn(numbers(9), gone.run)).rejects.toThrow('Cannot reach');
    expect(gone.log.late).toEqual([]);

    const refused = host({ fail: (item) => (item === 3 ? new ApiError(400, 'refusing to delete that many') : undefined) });
    await expect(eachInTurn(numbers(9), refused.run)).rejects.toThrow('refusing');
    expect(refused.log.late).toEqual([]);
  });

  it('reports what went wrong first when the second try fails for another reason', async () => {
    const lost = (item: number, _underWay: number, attempt: number) =>
      item === 3 ? new ApiError(attempt === 1 ? 500 : 404, attempt === 1 ? 'The session has ended' : 'connection not found') : undefined;
    await expect(eachInTurn(numbers(9), host({ fail: lost }).run)).rejects.toThrow('The session has ended');

    const ahead = readAhead(numbers(6), host({ fail: lost }).run);
    for (const _ of numbers(3)) await ahead.next();
    await expect(ahead.next()).rejects.toThrow('The session has ended');
  });

  it('asks one question at a time, in order and with nothing under way', async () => {
    const taken = new ApiError(409, 'exists');
    const { log, run } = host({ fail: (item) => (item === 3 || item === 4 ? taken : undefined) });
    const asked: Array<[number, number]> = [];
    let open = 0;
    await eachInTurn(numbers(8), run, {
      answer: async (item, _index, error) => {
        expect(error).toBe(taken);
        expect(open++).toBe(0);
        asked.push([item, log.underWay]);
        const started = log.started.length;
        await wait(10);
        expect(log.started).toHaveLength(started);
        open--;
        return true;
      },
    });
    expect(asked).toEqual([[3, 0], [4, 0]]);
    expect(log.started).toEqual(numbers(8));
  });

  it('starts nothing after a cancel, and settles once what was under way has', async () => {
    const controller = new AbortController();
    const { log, run } = host();
    const job = eachInTurn(
      numbers(20),
      (item) => {
        if (item === 4) controller.abort(new DOMException('cancelled', 'AbortError'));
        return run(item);
      },
      { signal: controller.signal },
    );
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(log.started).toEqual([0, 1, 2, 3, 4]);
    expect(log.underWay).toBe(0);
    expect(log.finished).toHaveLength(5);
  });

  it('starts nothing after a cancel while a question is open', async () => {
    const controller = new AbortController();
    const { log, run } = host({ fail: (item) => (item === 3 ? new ApiError(409, 'exists') : undefined) });
    const job = eachInTurn(numbers(20), run, {
      signal: controller.signal,
      answer: async () => {
        controller.abort();
        return true;
      },
    });
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(log.late).toEqual([]);
  });

  it('gives its places back, after a failure too', async () => {
    const failing = host({ fail: (item) => (item === 4 ? new Error('no') : undefined) });
    await expect(eachInTurn(numbers(9), failing.run)).rejects.toThrow('no');
    const { log, run } = host();
    await eachInTurn(numbers(9), run);
    expect(log.most).toBe(3);
  });
});

describe('reading ahead', () => {
  it('hands results out in order while the list grows, and asks for three at once', async () => {
    const { log, run } = host();
    const items = [0];
    const ahead = readAhead(items, async (item) => {
      // The first of them takes longest.
      if (item === 1) await wait(20);
      await run(item);
      return item * 10;
    });
    const results: number[] = [];
    for (let index = 0; index < items.length; index++) {
      results.push(await ahead.next());
      if (index === 0) items.push(...numbers(7).slice(1));
    }
    expect(results).toEqual([0, 10, 20, 30, 40, 50, 60]);
    expect(log.started).toHaveLength(7);
    expect(log.most).toBeGreaterThan(1);
  });

  it('manages with a host that lists one folder at a time', async () => {
    const { log, run } = host({ fail: oneAtATime });
    const ahead = readAhead(numbers(6), async (item) => (await run(item), item));
    for (const item of numbers(6)) expect(await ahead.next()).toBe(item);
    expect(log.sizes.at(-1)).toBe(1);
  });

  it('reports a failure for the item that failed, tried again alone, and leaves no other behind', async () => {
    const { log, run } = host({ fail: (item) => (item > 0 ? new Error(`no ${item}`) : undefined) });
    const ahead = readAhead(numbers(6), run);
    await ahead.next();
    await expect(ahead.next()).rejects.toThrow('no 1');
    expect(log.underWay).toBe(0);
    expect(log.started.filter((item) => item === 1)).toHaveLength(2);
  });

  it('hands out nothing after a cancel', async () => {
    const controller = new AbortController();
    const { run } = host();
    const ahead = readAhead(numbers(3), run, controller.signal);
    await ahead.next();
    await wait(20);
    controller.abort();
    await expect(ahead.next()).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('the progress of several files at once', () => {
  it('adds them up, never goes back and never past the end', () => {
    const seen: TransferProgressState[] = [];
    const meter = new TransferMeter(300, (progress) => seen.push({ direction: 'upload', ...progress }));
    const speed = { bytesPerSecond: 0 };
    const first = meter.start('a', 1, 100);
    first.progress({ loaded: 60, ...speed });
    const second = meter.start('b', 2, 100);
    second.preparing();
    second.progress({ loaded: 50, ...speed });
    // The first one starts over.
    first.end();
    meter.start('a', 1, 100).progress({ loaded: 0, ...speed });
    second.finalizing(100);
    second.end(100);
    meter.start('c', 3, 100).progress({ loaded: 250, ...speed });

    expect(seen.map(({ name, loaded, phase }) => [name, loaded, phase])).toEqual([
      ['a', 60, 'transferring'],
      ['b', 60, 'transferring'],
      ['b', 110, 'transferring'],
      ['a', 110, 'transferring'],
      ['a', 110, 'transferring'],
      ['c', 350, 'transferring'],
    ]);
    expect(seen.every(({ loaded, total }) => loaded <= total!)).toBe(true);
    expect(meter.completed).toBe(100);
  });

  it('keeps large files and those of unknown size apart', () => {
    expect(goesBesideOthers(0)).toBe(true);
    expect(goesBesideOthers(1024 * 1024 - 1)).toBe(true);
    expect(goesBesideOthers(1024 * 1024)).toBe(false);
    expect(goesBesideOthers(undefined)).toBe(false);
  });
});
