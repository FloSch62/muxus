import type { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { attachFindHighlights, canSearchFor } from '../../../client/src/terminal/find-highlights.js';

function event() {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    fire: () => listeners.forEach((listener) => listener()),
  };
}

/** A terminal with its cursor on line 12, and a search that selects what it is told to find. */
function terminalWithSearch() {
  const before = event();
  const after = event();
  const change = event();
  let selection: { text: string; start: { x: number; y: number }; end: { x: number; y: number } } | undefined;
  let match: typeof selection;
  let from: { x: number; y: number } | undefined;
  const calls: string[] = [];
  const markers: Array<{ line: number; isDisposed: boolean }> = [];
  const active = { baseY: 10, cursorY: 2, type: 'normal' };
  const set = (next: typeof selection) => {
    selection = next;
    change.fire();
  };
  const at = (text: string, x: number, y: number) => ({ text, start: { x, y }, end: { x: x + text.length, y } });
  const term = {
    cols: 80,
    buffer: { active },
    registerMarker: (offset: number) => {
      const marker = { line: 12 + offset, isDisposed: false, dispose: () => (marker.isDisposed = true) };
      markers.push(marker);
      return marker;
    },
    select: (x: number, y: number, length: number) =>
      set({ text: `${length} cells`, start: { x, y }, end: { x: (x + length) % 80, y: y + Math.floor((x + length) / 80) } }),
    getSelectionPosition: () => selection,
    hasSelection: () => !!selection,
    clearSelection: () => set(undefined),
    onSelectionChange: change.subscribe,
  } as unknown as Terminal;
  const run = (name: string) => {
    calls.push(name);
    before.fire();
    from = selection?.start;
    set(match);
    after.fire();
  };
  const search = {
    onBeforeSearch: before.subscribe,
    onAfterSearch: after.subscribe,
    findNext: (query: string) => run(`next ${query}`),
    findPrevious: (query: string) => run(`previous ${query}`),
    clearDecorations: () => calls.push('clear marks'),
  } as unknown as Parameters<typeof attachFindHighlights>[1];
  return {
    calls, term, search, markers, active, at,
    /** What the searches from here on find. */
    finds: (next: typeof match) => (match = next),
    selectByHand: (next: typeof selection) => set(next),
    /** xterm searches once more after output, or after Find was closed in the middle of it. */
    repeat: () => run('repeat'),
    selected: () => selection,
    /** Where the last search began: at the selection, or at the top without one. */
    searchedFrom: () => from,
  };
}

describe('find highlights', () => {
  it('marks the matches afresh for what the field says now', () => {
    const { calls, finds, at, term, search } = terminalWithSearch();
    const highlights = attachFindHighlights(term, search);
    finds(at('error', 5, 4));
    highlights.start('error', {});
    highlights.next('error', {});
    highlights.previous('error', {});
    expect(calls).toEqual(['clear marks', 'next error', 'next error', 'previous error']);
  });

  it('clears the selection a search made and keeps one made by hand', () => {
    const { finds, at, selectByHand, selected, term, search } = terminalWithSearch();
    const highlights = attachFindHighlights(term, search);
    finds(at('error', 5, 4));
    highlights.start('error', {});
    expect(highlights.selected()).toBe(true);
    highlights.clear();
    expect(selected()).toBeUndefined();

    highlights.start('error', {});
    const line = at('an error in it', 2, 4);
    selectByHand(line);
    expect(highlights.selected()).toBe(false);
    highlights.clear();
    expect(selected()).toBe(line);
  });

  it('keeps what a person selected when xterm searches again after output', () => {
    const { finds, at, selectByHand, selected, repeat, term, search } = terminalWithSearch();
    const highlights = attachFindHighlights(term, search);
    const copied: unknown[] = [];
    term.onSelectionChange(() => {
      if (!highlights.searching() && selected()) copied.push(selected());
    });
    finds(at('error', 5, 4));
    highlights.start('error', {});
    const lines = { text: 'two lines', start: { x: 70, y: 4 }, end: { x: 20, y: 5 } };
    selectByHand(lines);
    repeat();
    expect(selected()).toMatchObject({ start: lines.start, end: lines.end });
    expect(highlights.selected()).toBe(false);
    expect(highlights.searching()).toBe(false);
    expect(copied).toEqual([lines]);

    // Asked for, the next match takes its place.
    highlights.next('error', {});
    expect(selected()).toMatchObject({ text: 'error' });
    expect(highlights.selected()).toBe(true);
    repeat();
    expect(highlights.selected()).toBe(true);
  });

  it('goes on from the match Find was closed on', () => {
    const { finds, at, selectByHand, searchedFrom, repeat, term, search, markers, active } = terminalWithSearch();
    const highlights = attachFindHighlights(term, search);
    finds(at('error', 5, 4));
    highlights.start('error', {});
    expect(searchedFrom()).toBeUndefined();
    highlights.clear();
    // Closed right after output, xterm still searches once, and finds nothing.
    finds(undefined);
    repeat();
    finds(at('error', 70, 4));
    highlights.start('error', {});
    expect(searchedFrom()).toEqual({ x: 5, y: 4 });

    // The line moved up as the scrollback was trimmed, and the terminal is narrower now.
    highlights.clear();
    markers.at(-1)!.line = 1;
    (term as { cols: number }).cols = 40;
    highlights.start('error', {});
    expect(searchedFrom()).toEqual({ x: 39, y: 1 });

    // Nowhere to go back to: something else is selected, the line is gone, or a full-screen program is on.
    highlights.clear();
    selectByHand(at('by hand', 1, 9));
    highlights.start('error', {});
    expect(searchedFrom()).toEqual({ x: 1, y: 9 });
    highlights.clear();
    markers.at(-1)!.isDisposed = true;
    highlights.start('error', {});
    expect(searchedFrom()).toBeUndefined();
    highlights.clear();
    active.type = 'alternate';
    highlights.start('error', {});
    expect(searchedFrom()).toBeUndefined();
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
