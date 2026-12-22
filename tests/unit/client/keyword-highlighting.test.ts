import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IDecorationOptions, Terminal } from '@xterm/xterm';
import type { KeywordHighlightRule } from '@muxus/shared';
import {
  attachKeywordHighlighter,
  resolveKeywordHighlights,
} from '../../../client/src/terminal/keyword-highlighting.js';
import {
  KeywordMatchClient,
  type KeywordMatchWorker,
} from '../../../client/src/terminal/keyword-match-client.js';
import type { KeywordMatchRequest } from '../../../client/src/terminal/keyword-match-worker.js';
import {
  MAX_KEYWORD_DECORATIONS,
  completeKeywordLines,
  findKeywordMatches,
  groupKeywordMatches,
  isSlowKeywordPattern,
  keywordHighlightRulesProblem,
  keywordPatternError,
  markSlowKeywordPattern,
  matchKeywordLines,
  slowKeywordPatternCount,
  subscribeSlowKeywordPatterns,
} from '../../../client/src/terminal/keyword-matching.js';

const rule = (
  id: string,
  keyword: string,
  patch: Partial<KeywordHighlightRule> = {},
): KeywordHighlightRule => ({
  id,
  keyword,
  foreground: '#ffffff',
  caseSensitive: false,
  wholeWord: false,
  ...patch,
});

describe('findKeywordMatches', () => {
  it('finds every literal occurrence case-insensitively', () => {
    const matches = findKeywordMatches('error: ERROR and error', [rule('error', 'ERROR')]);
    expect(matches.map(({ start, end }) => [start, end])).toEqual([
      [0, 5],
      [7, 12],
      [17, 22],
    ]);
  });

  it('supports case-sensitive and whole-word rules', () => {
    const text = 'WARN warning preWARN WARN_ WARN';
    expect(
      findKeywordMatches(text, [
        rule('warn', 'WARN', { caseSensitive: true, wholeWord: true }),
      ]).map(({ start }) => start),
    ).toEqual([0, 27]);
  });

  it('takes letters of any language as part of a word', () => {
    const word = rule('ber', 'ber', { wholeWord: true });
    expect(findKeywordMatches('über ber berät', [word]).map((match) => match.start)).toEqual([5]);
  });

  it('matches regex rules, honoring case and whole-word options', () => {
    const text = 'Port 1/1/1 Up, port 1/1/12 up, 21/1/1x';
    const port = rule('port', String.raw`\d+/\d+/\d+`, { regex: true, wholeWord: true });
    expect(
      findKeywordMatches(text, [port]).map(({ start, end }) => text.slice(start, end)),
    ).toEqual(['1/1/1', '1/1/12']);
    const up = rule('up', String.raw`\bup\b`, { regex: true });
    expect(
      findKeywordMatches(text, [{ ...up, caseSensitive: true }]).map(({ start }) => start),
    ).toEqual([27]);
    expect(findKeywordMatches(text, [up])).toHaveLength(2);
  });

  it('treats a regex keyword literally unless the rule opts in', () => {
    expect(findKeywordMatches('a.c abc', [rule('dot', 'a.c')]).map(({ start }) => start)).toEqual([
      0,
    ]);
    expect(
      findKeywordMatches('a.c abc', [rule('dot', 'a.c', { regex: true })]).map(({ start }) => start),
    ).toEqual([0, 4]);
  });

  it('skips empty regex matches without looping and ignores invalid patterns', () => {
    expect(findKeywordMatches('abc', [rule('empty', 'x*', { regex: true })])).toEqual([]);
    expect(findKeywordMatches('abc', [rule('anchor', '^', { regex: true })])).toEqual([]);
    expect(findKeywordMatches('(abc', [rule('broken', '(abc', { regex: true })])).toEqual([]);
  });

  it('stops at the decoration limit', () => {
    expect(findKeywordMatches('a a a a', [rule('a', 'a', { regex: true })], 2)).toHaveLength(2);
  });

  it('keeps rule order so later host decorations can override globals', () => {
    const matches = findKeywordMatches('down', [
      rule('global', 'down'),
      rule('host', 'down'),
    ]);
    expect(matches.map((match) => match.rule.id)).toEqual(['global', 'host']);
  });
});

describe('resolveKeywordHighlights', () => {
  const global = [rule('global', 'ERROR')];
  const profile = [rule('profile', 'WARNING')];
  const host = [rule('host', 'FAILED')];

  it('uses globals for terminals without host configuration', () => {
    expect(resolveKeywordHighlights(global)).toEqual(global);
  });

  it('adds inherited host rules after global rules', () => {
    expect(
      resolveKeywordHighlights(global, { inheritGlobal: true, rules: host }),
    ).toEqual([...global, ...host]);
  });

  it('can replace global rules for one host', () => {
    expect(
      resolveKeywordHighlights(global, { inheritGlobal: false, rules: host }),
    ).toEqual(host);
  });

  it('applies an assigned profile between global and host-specific rules', () => {
    expect(
      resolveKeywordHighlights(
        global,
        { inheritGlobal: true, profileId: 'nokia-sros', rules: host },
        profile,
      ),
    ).toEqual([...global, ...profile, ...host]);
  });

  it('keeps an assigned profile when global rules are disabled', () => {
    expect(
      resolveKeywordHighlights(
        global,
        { inheritGlobal: false, profileId: 'nokia-sros', rules: host },
        profile,
      ),
    ).toEqual([...profile, ...host]);
  });
});

describe('matchKeywordLines', () => {
  const literal = rule('down', 'down');
  const regex = rule('port', String.raw`\d+/\d+`, { regex: true });

  it('matches rule by rule and announces each regex rule before it runs', () => {
    const started: number[] = [];
    const flat = matchKeywordLines([literal, regex], ['1/1 down', 'down 2/2'], (index) =>
      started.push(index),
    );
    expect(started).toEqual([1]);
    expect(flat).toEqual([0, 0, 4, 8, 1, 0, 0, 4, 0, 1, 0, 3, 1, 1, 5, 8]);
  });

  it('regroups by line in rule order, keeping the first matches in line order', () => {
    const rules = [literal, regex];
    const flat = matchKeywordLines(rules, ['1/1 down', 'down 2/2']);
    const lines = groupKeywordMatches(flat, rules, 2);
    expect(lines.map((matches) => matches.map((match) => match.rule.id))).toEqual([
      ['down', 'port'],
      ['down', 'port'],
    ]);
    // Same order and content as matching each line directly.
    expect(lines[0]).toEqual(findKeywordMatches('1/1 down', rules));
    expect(
      groupKeywordMatches(flat, rules, 2, 3).map((matches) => matches.length),
    ).toEqual([2, 1]);
  });

  it('caps each rule so a busy pattern cannot flood the result', () => {
    const flat = matchKeywordLines([rule('a', 'a')], ['a a a', 'a a'], undefined, 4);
    expect(flat.length / 4).toBe(4);
  });

  it('reports the leading lines a capped rule left complete', () => {
    const a = [rule('a', 'a')];
    expect(completeKeywordLines(matchKeywordLines(a, ['a a', 'a a a', 'a'], undefined, 4), 3, 4)).toBe(1);
    expect(completeKeywordLines(matchKeywordLines(a, ['a', 'a', 'a'], undefined, 4), 3, 4)).toBe(3);
    // A line can never show more than the limit, so the first line is always complete.
    expect(completeKeywordLines(matchKeywordLines(a, ['a a a a a', 'a'], undefined, 4), 2, 4)).toBe(1);
  });
});

describe('slow keyword patterns', () => {
  it('pauses a regex pattern, reports it, and notifies subscribers once', () => {
    const slow = rule('slow', '(a+)+$', { regex: true });
    const listener = vi.fn();
    const unsubscribe = subscribeSlowKeywordPatterns(listener);
    const before = slowKeywordPatternCount();

    markSlowKeywordPattern(slow);
    markSlowKeywordPattern(slow);

    expect(listener).toHaveBeenCalledTimes(1);
    expect(slowKeywordPatternCount()).toBe(before + 1);
    expect(isSlowKeywordPattern(slow)).toBe(true);
    // The same text as a literal keyword cannot backtrack, so it is not paused.
    expect(isSlowKeywordPattern({ ...slow, regex: false })).toBe(false);
    expect(keywordPatternError(slow)).toMatch(/took too long/);
    expect(keywordHighlightRulesProblem([slow])).toMatch(/^Highlighting: This pattern took too long/);
    unsubscribe();
  });
});

describe('keyword rule validation', () => {
  it('reports regex syntax errors only for regex rules', () => {
    expect(keywordPatternError({ keyword: '(up', regex: true })).toMatch(/Invalid regular expression/);
    expect(keywordPatternError({ keyword: '(up' })).toBeUndefined();
    expect(keywordPatternError({ keyword: '(up|down)', regex: true })).toBeUndefined();
  });

  it('names the first rule that cannot be saved', () => {
    expect(keywordHighlightRulesProblem([rule('ok', 'up'), rule('empty', ' ')])).toBe(
      'Every highlighting rule needs a keyword.',
    );
    expect(keywordHighlightRulesProblem([rule('broken', '[a-', { regex: true })])).toMatch(
      /^Highlighting: Invalid regular expression/,
    );
    expect(keywordHighlightRulesProblem([rule('ok', '[a-z]+', { regex: true })])).toBeNull();
  });
});

/** An xterm stand-in: a viewport of `rows` over printed lines, with markers and decorations. */
function fakeTerminal(rows = 4, cols = 40) {
  const lines: string[] = [];
  const listeners = { write: new Set<() => void>(), scroll: new Set<() => void>(), buffer: new Set<() => void>() };
  const on = (set: Set<() => void>) => (listener: () => void) => {
    set.add(listener);
    return { dispose: () => set.delete(listener) };
  };
  const decorations: { options: IDecorationOptions; disposed: boolean }[] = [];
  const buffer = {
    type: 'normal' as 'normal' | 'alternate',
    viewportY: 0,
    baseY: 0,
    cursorY: 0,
    get length() {
      return lines.length;
    },
    getLine(index: number) {
      const text = lines[index];
      if (text === undefined) return undefined;
      return {
        length: cols,
        getCell: (x: number) => ({ getWidth: () => 1, getChars: () => text[x] ?? '' }),
        translateToString: (_trimRight?: boolean, start = 0, end = cols) => text.slice(start, end),
      };
    },
  };
  const terminal = {
    rows,
    cols,
    buffer: { active: buffer, onBufferChange: on(listeners.buffer) },
    onWriteParsed: on(listeners.write),
    onScroll: on(listeners.scroll),
    registerMarker(offset: number) {
      const marker = {
        line: buffer.baseY + buffer.cursorY + offset,
        isDisposed: false,
        dispose: () => {
          marker.isDisposed = true;
        },
      };
      return marker;
    },
    registerDecoration(options: IDecorationOptions) {
      const decoration = {
        options,
        disposed: false,
        dispose: () => {
          decoration.disposed = true;
        },
      };
      decorations.push(decoration);
      return decoration;
    },
  };
  const parsed = () => listeners.write.forEach((listener) => listener());
  return {
    terminal: terminal as unknown as Terminal,
    decorations,
    /** Print lines at the bottom, scrolling the viewport like xterm. */
    print(...text: string[]) {
      lines.push(...text);
      buffer.baseY = buffer.viewportY = Math.max(0, lines.length - rows);
      buffer.cursorY = lines.length - 1 - buffer.baseY;
      parsed();
    },
    rewrite(index: number, text: string) {
      lines[index] = text;
      parsed();
    },
    switchBuffer(type: 'normal' | 'alternate') {
      buffer.type = type;
      listeners.buffer.forEach((listener) => listener());
    },
    /** Live decorations as "line text-under-them". */
    shown() {
      return decorations
        .filter(({ disposed, options }) => !disposed && !options.marker.isDisposed)
        .map(({ options: { marker, x = 0, width = 1 } }) => `${marker.line} ${lines[marker.line]!.slice(x, x + width)}`);
    },
  };
}

class FakeWorker implements KeywordMatchWorker {
  onmessage: KeywordMatchWorker['onmessage'] = null;
  onerror: KeywordMatchWorker['onerror'] = null;
  readonly requests: KeywordMatchRequest[] = [];

  postMessage(request: KeywordMatchRequest): void {
    this.requests.push(request);
  }

  terminate(): void {}

  /** Answer the oldest request as the real worker would. */
  answer(): void {
    const request = this.requests.shift()!;
    this.onmessage?.({ data: { type: 'ready' } });
    this.onmessage?.({
      data: { type: 'result', id: request.id, matches: matchKeywordLines(request.rules, request.lines) },
    });
  }
}

function workerClient() {
  const workers: FakeWorker[] = [];
  const client = new KeywordMatchClient(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  }, markSlowKeywordPattern);
  return { client, workers, matcher: () => client };
}

/** Literal rules never reach the worker. */
const noWorker = () =>
  ({
    available: true,
    match: () => Promise.reject(new Error('literal rules are matched in the frame')),
  }) as unknown as KeywordMatchClient;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('attachKeywordHighlighter', () => {
  const down = rule('down', 'down');
  const port = rule('port', String.raw`\d+/\d+`, { regex: true });
  let frames: FrameRequestCallback[] = [];

  /** Let pending work settle, then run the animation frame that follows. */
  const nextFrame = async () => {
    await settle();
    frames.splice(0).forEach((frame) => frame(0));
    await settle();
  };

  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('decorates parsed output before the next frame can paint it', async () => {
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [down], noWorker);

    fake.print('Gi0/1 is down');
    await Promise.resolve();

    expect(fake.shown()).toEqual(['0 down']);
    highlighter.dispose();
    expect(fake.shown()).toEqual([]);
  });

  it('keeps the decorations of lines that did not change', async () => {
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [down], noWorker);
    fake.print('Gi0/1 is down');
    await nextFrame();
    fake.print('Gi0/2 is down', 'Gi0/3 is up');
    await Promise.resolve();

    expect(fake.shown()).toEqual(['0 down', '1 down']);
    expect(fake.decorations).toHaveLength(2);
    highlighter.dispose();
  });

  it('matches up to a viewport of new lines a frame and holds back the rest', async () => {
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [down], noWorker);
    fake.print('Gi0/1 is down', 'Gi0/2 is down');
    await Promise.resolve();
    fake.print('Gi0/3 is down', 'Gi0/4 is down');
    await Promise.resolve();
    expect(fake.shown()).toEqual(['0 down', '1 down', '2 down', '3 down']);

    fake.print('Gi0/5 is down');
    await Promise.resolve();
    expect(fake.shown()).toEqual(['1 down', '2 down', '3 down']);
    await nextFrame();
    expect(fake.shown()).toEqual(['1 down', '2 down', '3 down', '4 down']);
    highlighter.dispose();
  });

  it('matches regex rules only in the worker, and only text it has not matched yet', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('1/1 up', '1/2 down');
    await settle();
    expect(fake.shown()).toEqual([]);
    expect(workers[0]!.requests.map((request) => request.lines)).toEqual([['1/1 up', '1/2 down']]);

    workers[0]!.answer();
    await settle();
    expect(fake.shown()).toEqual(['0 1/1', '1 1/2']);

    await nextFrame();
    fake.print('1/3 up');
    await settle();
    expect(workers[0]!.requests.map((request) => request.lines)).toEqual([['1/3 up']]);
    workers[0]!.answer();
    await settle();
    expect(fake.shown()).toEqual(['0 1/1', '1 1/2', '2 1/3']);
    highlighter.dispose();
    client.dispose();
  });

  it('decorates text it has matched before without asking the worker', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('1/1 up');
    await settle();
    workers[0]!.answer();
    await settle();

    fake.print('1/1 up');
    await Promise.resolve();
    expect(fake.shown()).toEqual(['0 1/1', '1 1/1']);
    expect(workers[0]!.requests).toEqual([]);
    highlighter.dispose();
    client.dispose();
  });

  it('keeps one frame requested until the worker answers', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('1/1 up');
    await nextFrame();
    expect(frames).toHaveLength(1);
    fake.print('1/2 up');
    workers[0]!.answer();
    await settle();
    expect(workers[0]!.requests).toHaveLength(1);
    expect(frames).toHaveLength(1);

    workers[0]!.answer();
    await nextFrame();
    expect(frames).toHaveLength(0);
    expect(fake.shown()).toEqual(['0 1/1', '1 1/2']);
    highlighter.dispose();
    client.dispose();
  });

  it('asks once more for everything printed while a request was out', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('1/1 up');
    await settle();
    fake.print('1/2 up');
    await settle();
    fake.print('1/3 up');
    await settle();
    expect(workers[0]!.requests).toHaveLength(1);

    workers[0]!.answer();
    await settle();
    expect(workers[0]!.requests.map((request) => request.lines)).toEqual([['1/2 up', '1/3 up']]);
    highlighter.dispose();
    client.dispose();
  });

  it('asks the worker for at most a viewport of new lines a frame, as in a flood', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('1/1 up', '1/2 up', '1/3 up', '1/4 up');
    await settle();
    fake.print('2/1 up', '2/2 up', '2/3 up', '2/4 up');
    workers[0]!.answer();
    await settle();
    expect(workers[0]!.requests).toEqual([]);

    await nextFrame();
    expect(workers[0]!.requests.map((request) => request.lines)).toEqual([
      ['2/1 up', '2/2 up', '2/3 up', '2/4 up'],
    ]);
    highlighter.dispose();
    client.dispose();
  });

  it('keeps a rewritten line decorated until the worker has matched its new text', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('port 1/1 down');
    await settle();
    workers[0]!.answer();
    await nextFrame();
    const before = fake.decorations[0]!;

    fake.rewrite(0, 'port 1/12 up');
    await settle();
    expect(before.disposed).toBe(false);

    workers[0]!.answer();
    await settle();
    expect(before.disposed).toBe(true);
    expect(fake.shown()).toEqual(['0 1/12']);
    highlighter.dispose();
    client.dispose();
  });

  it('drops an answer for rules that changed while the worker was matching', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [port], matcher);
    fake.print('1/1 down');
    await settle();
    const word = rule('word', 'd\\w+', { regex: true, foreground: '#ff0000' });
    highlighter.setRules([word]);
    await settle();

    workers[0]!.answer();
    await nextFrame();
    expect(fake.shown()).toEqual([]);
    expect(workers[0]!.requests[0]!.rules.map((matcher) => matcher.keyword)).toEqual([word.keyword]);
    workers[0]!.answer();
    await settle();
    expect(fake.shown()).toEqual(['0 down']);
    expect(fake.decorations[0]!.options.foregroundColor).toBe('#ff0000');
    highlighter.dispose();
    client.dispose();
  });

  it('pauses a pattern the worker hangs on and highlights with the remaining rules', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { client, workers, matcher } = workerClient();
    const hang = rule('hang', '(h+h+)+$ highlighter test', { regex: true });
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [hang, port], matcher);
    fake.print('hhhhhhhh 1/1');
    await vi.advanceTimersByTimeAsync(0);
    const stuck = workers[0]!;
    stuck.onmessage?.({ data: { type: 'ready' } });
    stuck.onmessage?.({ data: { type: 'rule', id: stuck.requests[0]!.id, rule: 0 } });
    await vi.advanceTimersByTimeAsync(250);
    frames.splice(0).forEach((frame) => frame(0));
    await vi.advanceTimersByTimeAsync(0);

    expect(isSlowKeywordPattern(hang)).toBe(true);
    expect(workers[1]!.requests[0]!.rules.map((matcher) => matcher.keyword)).toEqual([port.keyword]);
    workers[1]!.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.shown()).toEqual(['0 1/1']);
    highlighter.dispose();
    client.dispose();
  });

  it('clears decorations while a full-screen app uses the alternate buffer', async () => {
    const fake = fakeTerminal();
    const highlighter = attachKeywordHighlighter(fake.terminal, [down], noWorker);
    fake.print('link down');
    await Promise.resolve();
    fake.switchBuffer('alternate');
    await Promise.resolve();
    expect(fake.shown()).toEqual([]);

    fake.switchBuffer('normal');
    await Promise.resolve();
    expect(fake.shown()).toEqual(['0 down']);
    highlighter.dispose();
  });

  it('decorates the first matches in line order up to the limit as lines scroll', async () => {
    const fake = fakeTerminal(3, 300);
    const highlighter = attachKeywordHighlighter(fake.terminal, [rule('a', 'a')], noWorker);
    const perLine = () => [0, 1, 2, 3].map((line) => fake.shown().filter((entry) => entry.startsWith(`${line} `)).length);
    fake.print('a'.repeat(300), 'a'.repeat(300), 'a'.repeat(300));
    await nextFrame();
    expect(perLine()).toEqual([300, MAX_KEYWORD_DECORATIONS - 300, 0, 0]);

    fake.print('b');
    await nextFrame();
    expect(perLine()).toEqual([0, 300, MAX_KEYWORD_DECORATIONS - 300, 0]);
    highlighter.dispose();
  });

  it('asks again for lines a capped regex rule may have cut short', async () => {
    const { client, workers, matcher } = workerClient();
    const fake = fakeTerminal(3, 300);
    const highlighter = attachKeywordHighlighter(fake.terminal, [rule('a', 'a', { regex: true })], matcher);
    const texts = ['a'.repeat(300), `${'a'.repeat(299)}b`, `${'a'.repeat(298)}bb`];
    fake.print(...texts);
    for (let round = 0; round < 3; round++) {
      await nextFrame();
      expect(workers[0]!.requests[0]!.lines).toEqual(texts.slice(round));
      workers[0]!.answer();
    }
    await nextFrame();
    expect(workers[0]!.requests).toEqual([]);
    expect(fake.shown()).toHaveLength(MAX_KEYWORD_DECORATIONS);
    highlighter.dispose();
    client.dispose();
  });
});
