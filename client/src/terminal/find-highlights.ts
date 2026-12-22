import type { ISearchOptions, SearchAddon } from '@xterm/addon-search';
import type { IMarker, Terminal } from '@xterm/xterm';
import { waitPatternError } from '../login-sequence.js';

export type FindHighlights = ReturnType<typeof attachFindHighlights>;

/** Whether there is something to search for. xterm throws on a pattern that is not finished yet. */
export function canSearchFor(query: string, regex: boolean): boolean {
  return !!query && !(regex && waitPatternError(query));
}

/** The searches of Find, and what they leave in a terminal: marks on the matches and a selection on the current one. */
export function attachFindHighlights(term: Terminal, search: SearchAddon) {
  let searching = false;
  let selected = false;
  /** Find asked for the search. After output xterm repeats the last one by itself. */
  let asked = false;
  /** What a person had selected when such a repeated search began. */
  let byHand: ReturnType<Terminal['getSelectionPosition']>;
  /** Where the current match was when Find let go of it. */
  let place: { marker: IMarker; column: number; screen: 'normal' | 'alternate' } | undefined;

  const select = (column: number, row: number, length: number) => {
    searching = true;
    term.select(column, row, length);
    searching = false;
  };
  const listeners = [
    search.onBeforeSearch(() => {
      searching = true;
      byHand = asked || selected ? undefined : term.getSelectionPosition();
    }),
    search.onAfterSearch(() => {
      searching = false;
      selected = !byHand && term.hasSelection();
      if (!byHand) return;
      const { start, end } = byHand;
      select(start.x, start.y, (end.y - start.y) * term.cols + end.x - start.x);
    }),
    term.onSelectionChange(() => {
      if (!searching) selected = false;
    }),
  ];

  const keepPlace = () => {
    const start = term.getSelectionPosition()?.start;
    if (!start) return;
    const { baseY, cursorY, type } = term.buffer.active;
    place?.marker.dispose();
    place = { marker: term.registerMarker(start.y - baseY - cursorY), column: start.x, screen: type };
  };
  /** xterm searches from the selection on: go on from the place, unless something else is selected by now. */
  const returnToPlace = () => {
    if (!place) return;
    const { marker, column, screen } = place;
    place = undefined;
    if (!marker.isDisposed && !term.hasSelection() && screen === term.buffer.active.type) {
      select(Math.min(column, term.cols - 1), marker.line, 1);
    }
    marker.dispose();
  };
  const next = (query: string, options: ISearchOptions) => {
    asked = true;
    search.findNext(query, options);
    asked = false;
  };

  return {
    /** Find changes the selection just now, not a person. */
    searching: () => searching,
    /** The selection is the current match. */
    selected: () => selected,
    /** Search for what the field says now, from the current match on or from where Find was closed. */
    start(query: string, options: ISearchOptions) {
      // xterm keeps the marks when only the options change.
      search.clearDecorations();
      returnToPlace();
      next(query, { ...options, incremental: true });
    },
    next,
    previous(query: string, options: ISearchOptions) {
      asked = true;
      search.findPrevious(query, options);
      asked = false;
    },
    clear() {
      search.clearDecorations();
      if (!selected) return;
      keepPlace();
      term.clearSelection();
    },
    dispose() {
      for (const listener of listeners) listener.dispose();
    },
  };
}
