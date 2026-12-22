import type { Terminal } from '@xterm/xterm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachFind, canSearchFor, MAX_FIND_MATCHES, type FindOptions, type FindResult,
} from '../../../client/src/terminal/find.js';

// The client's own copy, which is the patched one.
const xterm = (await import(
  new URL('../../../client/node_modules/@xterm/xterm/lib/xterm.mjs', import.meta.url).href
)) as typeof import('@xterm/xterm');

/** What xterm keeps to itself: what it draws on the lines, and the selection, which it only has in a page. */
interface Core {
  _decorationService: { decorations: Iterable<{ marker: { line: number }; options: { x: number; width: number; layer: string } }> };
  _selectionService: unknown;
  _onSelectionChange: { fire(): void };
}

const PLAIN: FindOptions = { caseSensitive: false, wholeWord: false, regex: false };
const PATTERN: FindOptions = { ...PLAIN, regex: true };
const WORDS: FindOptions = { ...PLAIN, wholeWord: true };

function newFind({ cols = 40, rows = 10 } = {}) {
  const term = new xterm.Terminal({ allowProposedApi: true, cols, rows, scrollback: 5000 }) as Terminal;
  const core = (term as unknown as { _core: Core })._core;
  let selection: { start: [number, number]; end: [number, number] } | undefined;
  const select = (next: typeof selection) => {
    if (!selection && !next) return;
    selection = next;
    core._onSelectionChange.fire();
  };
  core._selectionService = {
    get hasSelection() { return !!selection; },
    get selectionStart() { return selection?.start; },
    get selectionEnd() { return selection?.end; },
    setSelection: (x: number, y: number, cells: number) =>
      select({ start: [x, y], end: [(x + cells) % term.cols, y + Math.floor((x + cells) / term.cols)] }),
    clearSelection: () => select(undefined),
  };
  let result: FindResult | undefined;
  const find = attachFind(term, (next) => (result = next));
  const text = (range = term.getSelectionPosition()) => {
    if (!range) return undefined;
    let out = '';
    for (let row = range.start.y; row <= range.end.y; row++) {
      const line = term.buffer.active.getLine(row);
      out += line?.translateToString(true, row === range.start.y ? range.start.x : 0, row === range.end.y ? range.end.x : line.length) ?? '';
    }
    return out;
  };
  return {
    term, find,
    print: (data: string) => new Promise<void>((resolve) => term.write(data, resolve)),
    /** The text that is selected, with its row. */
    at: () => {
      const start = term.getSelectionPosition()?.start;
      return start && `${start.y}: ${text()}`;
    },
    /** "2/5", or "-/1000" for a match that is not among the counted ones. */
    count: () => result && `${result.index < 0 ? '-' : result.index + 1}/${result.count}`,
    /** What is marked, from the top. The current match is in brackets. */
    marked: () =>
      [...core._decorationService.decorations]
        .map(({ marker, options: { x, width, layer } }) => {
          const line = term.buffer.active.getLine(marker.line)?.translateToString(false, x, x + width);
          return { row: marker.line, x, layer, text: layer === 'top' ? `[${line}]` : `${line}` };
        })
        .sort((a, b) => a.row - b.row || a.x - b.x || a.layer.localeCompare(b.layer))
        .map((mark) => mark.text),
  };
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => void vi.useRealTimers());

/** xterm parses what it is given in a timer of its own. */
const settle = () => vi.advanceTimersByTimeAsync(1000);
async function show(test: ReturnType<typeof newFind>, data: string) {
  const printed = test.print(data);
  await settle();
  await printed;
}

describe('find', () => {
  it('starts at the newest match, goes up from there and starts over', async () => {
    const test = newFind();
    await show(test, 'error one\r\nfine\r\nan Error, two errors\r\n$ ');
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('2: error');
    expect(test.count()).toBe('3/3');
    expect(test.marked()).toEqual(['error', 'Error', 'error', '[error]']);
    test.find.older();
    expect(test.at()).toBe('2: Error');
    test.find.older();
    expect(test.at()).toBe('0: error');
    expect(test.count()).toBe('1/3');
    test.find.older();
    expect(test.count()).toBe('3/3');
    test.find.newer();
    expect(test.count()).toBe('1/3');
    test.find.newer();
    expect(test.count()).toBe('2/3');
  });

  it('takes all that a pattern matches, also on the way up', async () => {
    const test = newFind();
    await show(test, 'port 12345 open\r\nport 678 and 9012\r\n$ ');
    test.find.start('\\d+', PATTERN);
    const seen = [test.at()];
    for (let step = 0; step < 3; step++) {
      test.find.older();
      seen.push(test.at());
    }
    expect(seen).toEqual(['1: 9012', '1: 678', '0: 12345', '1: 9012']);
    test.find.start('\\d*', PATTERN);
    expect(test.count()).toBe('3/3');
  });

  it('finds a whole word behind and before one that only contains it', async () => {
    const test = newFind();
    await show(test, 'eth10 eth1\r\neth1 eth10\r\n$ ');
    test.find.start('eth1', WORDS);
    expect(test.at()).toBe('1: eth1');
    expect(test.count()).toBe('2/2');
    test.find.older();
    expect(test.at()).toBe('0: eth1');
    expect(test.term.getSelectionPosition()?.start.x).toBe(6);
  });

  it('knows where a match is behind wide characters and in a line of several rows', async () => {
    const test = newFind({ cols: 10 });
    await show(test, '日本語 err 🙂漢 err\r\n123456789日error\r\n$ ');
    test.find.start('err', PLAIN);
    // The wide character did not fit in the last cell of its row.
    expect(test.at()).toBe('3: err');
    expect(test.term.getSelectionPosition()?.start.x).toBe(2);
    test.find.older();
    expect(test.at()).toBe('1: err');
    expect(test.term.getSelectionPosition()?.start.x).toBe(5);
    test.find.older();
    expect(test.at()).toBe('0: err');
    expect(test.term.getSelectionPosition()?.start.x).toBe(7);

    test.find.start('9日error', PLAIN);
    expect(test.at()).toBe('2: 9日error');
    expect(test.marked()).toEqual(['9 ', '[9 ]', '日error', '[日error]']);
  });

  it('marks and counts the newest matches where there are too many', async () => {
    const test = newFind();
    await show(test, Array.from({ length: MAX_FIND_MATCHES + 200 }, (_, line) => `line ${line}`).join('\r\n'));
    test.find.start('line', PLAIN);
    expect(test.count()).toBe(`${MAX_FIND_MATCHES}/${MAX_FIND_MATCHES}`);
    expect(test.at()).toBe(`${MAX_FIND_MATCHES + 199}: line`);
    test.find.newer();
    expect(test.at()).toBe('0: line');
    expect(test.count()).toBe(`-/${MAX_FIND_MATCHES}`);
  });

  it('says when there is no match, and leaves nothing marked', async () => {
    const test = newFind();
    await show(test, 'error\r\n$ ');
    test.find.start('err', PLAIN);
    test.find.start('errand', PLAIN);
    expect(test.at()).toBeUndefined();
    expect(test.count()).toBe('-/0');
    test.find.older();
    test.find.newer();
    expect(test.marked()).toEqual([]);
  });

  it('goes on from the current match for a longer word, and starts anew for another one', async () => {
    const test = newFind();
    await show(test, 'error one\r\nerr two\r\nwarn error\r\n$ ');
    test.find.start('err', PLAIN);
    test.find.older();
    expect(test.at()).toBe('1: err');
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('0: error');
    test.find.start('erro', PLAIN);
    expect(test.at()).toBe('2: erro');
    // The nearest one is further right in the same line.
    test.find.start('r', PLAIN);
    test.find.older();
    test.find.older();
    test.find.older();
    expect(test.term.getSelectionPosition()?.start).toEqual({ x: 2, y: 2 });
    test.find.start('rr', PLAIN);
    expect(test.term.getSelectionPosition()?.start).toEqual({ x: 6, y: 2 });
  });

  it('goes on from the match it was closed on', async () => {
    const test = newFind();
    await show(test, 'error 1\r\nerror 2\r\nerror 3\r\n$ ');
    test.find.start('error', PLAIN);
    test.find.older();
    test.find.clear();
    expect(test.at()).toBeUndefined();
    expect(test.marked()).toEqual([]);
    expect(test.count()).toBe('-/0');
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('1: error');

    // Unless something else is selected by now.
    test.find.clear();
    test.term.select(0, 0, 3);
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('0: error');

    // Or another word is wanted.
    test.find.clear();
    test.find.start('err', PLAIN);
    expect(test.at()).toBe('2: err');
  });

  it('starts at the newest match once more was printed, unless one reads further up', async () => {
    const test = newFind({ rows: 4 });
    await show(test, 'error 1\r\nerror 2\r\nerror 3\r\n');
    test.find.start('error', PLAIN);
    test.find.older();
    test.find.clear();
    await show(test, 'error 4\r\nerror 5\r\n');
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('4: error');

    test.find.older();
    test.find.older();
    test.find.clear();
    test.term.scrollLines(-2);
    await show(test, 'error 6\r\n');
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('2: error');
  });

  it('marks what is printed later, and stays on its match', async () => {
    const test = newFind();
    await show(test, 'error 1\r\nerror 2\r\n');
    test.find.start('error', PLAIN);
    test.find.older();
    await show(test, 'error 3\r\n');
    expect(test.at()).toBe('0: error');
    expect(test.count()).toBe('1/3');
    expect(test.marked()).toEqual(['error', '[error]', 'error', 'error']);
    // Before the output has settled as well.
    void test.print('error 4\r\n');
    await vi.advanceTimersByTimeAsync(50);
    test.find.newer();
    expect(test.count()).toBe('2/4');

    // The match itself is gone.
    await show(test, '\x1b[H\x1b[2Jerror 5');
    expect(test.at()).toBe('0: error');
    expect(test.count()).toBe('1/1');
    await show(test, '\x1b[H\x1b[2Jfine');
    expect(test.at()).toBeUndefined();
    expect(test.marked()).toEqual([]);
  });

  it('takes in the rest of a match that is printed later', async () => {
    const test = newFind();
    await show(test, 'job 7\r\njob 123');
    test.find.start('\\d+', PATTERN);
    expect([test.at(), test.count()]).toEqual(['1: 123', '2/2']);
    await show(test, '45');
    expect([test.at(), test.count()]).toEqual(['1: 12345', '2/2']);
    expect(test.marked()).toEqual(['7', '12345', '[12345]']);

    // Drawn anew, it can be shorter. What a person has selected meanwhile stays.
    test.term.select(0, 0, 3);
    await show(test, '\r\x1b[Kjob 12');
    expect([test.at(), test.count()]).toEqual(['0: job', '2/2']);
    expect(test.marked()).toEqual(['7', '12', '[12]']);
  });

  it('keeps what a person selects, and clears only what it has selected itself', async () => {
    const test = newFind();
    const copied: unknown[] = [];
    test.term.onSelectionChange(() => {
      if (!test.find.selecting() && test.at()) copied.push(test.at());
    });
    await show(test, 'error 1\r\nerror 2\r\n');
    test.find.start('error', PLAIN);
    expect(test.find.selected()).toBe(true);
    expect(copied).toEqual([]);

    test.term.select(2, 0, 12);
    expect(test.find.selected()).toBe(false);
    await show(test, 'error 3\r\n');
    expect(test.term.getSelectionPosition()?.start).toEqual({ x: 2, y: 0 });
    expect(copied).toHaveLength(1);
    test.find.clear();
    expect(test.term.getSelectionPosition()?.start).toEqual({ x: 2, y: 0 });

    // Find goes on from there, and the match takes its place.
    test.find.start('error', PLAIN);
    expect(test.at()).toBe('0: error');
    expect(test.find.selected()).toBe(true);
  });

  it('follows the output while somebody types in the terminal', async () => {
    const test = newFind();
    await show(test, 'error 1\r\nerror 2\r\n$ ');
    test.find.start('error', PLAIN);
    test.find.older();
    // xterm takes the selection away with the first key.
    test.term.clearSelection();
    await show(test, 'make\r\nerror 3\r\n$ ');
    expect(test.count()).toBe('3/3');
    // Nothing is selected again behind the back of whoever types.
    expect(test.at()).toBeUndefined();
    test.find.older();
    expect(test.at()).toBe('1: error');
  });

  it('keeps its place when the terminal gets another size', async () => {
    const test = newFind({ cols: 20 });
    await show(test, 'error 1 and 1234567890 error 2\r\nerror 3\r\n$ ');
    test.find.start('error', PLAIN);
    test.find.older();
    expect(test.count()).toBe('2/3');
    // xterm drops the selection then.
    test.term.resize(40, 8);
    test.term.clearSelection();
    await settle();
    expect(test.count()).toBe('2/3');
    test.find.older();
    expect(test.count()).toBe('1/3');
  });

  it('leaves the lines of a full-screen program with it', async () => {
    const test = newFind();
    await show(test, 'error 1\r\n$ ');
    test.find.start('error', PLAIN);
    await show(test, '\x1b[?1049h\x1b[Herror a\r\nerror b');
    expect(test.count()).toBe('2/2');
    await show(test, '\x1b[?1049l');
    expect(test.count()).toBe('1/1');
    expect(test.marked()).toEqual(['error', '[error]']);
  });
});

describe('what Find can search for', () => {
  it('leaves out a pattern that is not finished yet', () => {
    expect(canSearchFor('err(', true)).toBe(false);
    expect(canSearchFor('err(or|now)', true)).toBe(true);
    expect(canSearchFor('err(', false)).toBe(true);
    expect(canSearchFor('', false)).toBe(false);
    expect(canSearchFor('', true)).toBe(false);
  });
});
