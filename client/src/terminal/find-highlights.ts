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
  /** What was searched for last. */
  let word = '';
  /** Where the current match and the cursor were when Find let go of the match. */
  let place: { match: IMarker; column: number; cursor: IMarker; screen: 'normal' | 'alternate' } | undefined;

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

  const forgetPlace = () => {
    place?.match.dispose();
    place?.cursor.dispose();
    place = undefined;
  };
  const keepPlace = () => {
    const start = term.getSelectionPosition()?.start;
    if (!start) return;
    const { baseY, cursorY, type } = term.buffer.active;
    forgetPlace();
    place = {
      match: term.registerMarker(start.y - baseY - cursorY),
      column: start.x,
      cursor: term.registerMarker(),
      screen: type,
    };
  };
  /**
   * xterm searches from the selection on, or from the end without one. Go on
   * from the place, unless something else is selected by now, or more has been
   * printed and nobody reads further up.
   */
  const returnToPlace = () => {
    if (!place) return;
    const { match, column, cursor, screen } = place;
    const { baseY, cursorY, viewportY, type } = term.buffer.active;
    const passed = viewportY === baseY && cursor.line !== baseY + cursorY;
    if (!match.isDisposed && !passed && !term.hasSelection() && screen === type) {
      select(Math.min(column, term.cols - 1), match.line, 1);
    }
    forgetPlace();
  };
  const older = (query: string, options: ISearchOptions) => {
    asked = true;
    search.findPrevious(query, options);
    asked = false;
  };

  return {
    /** Find changes the selection just now, not a person. */
    searching: () => searching,
    /** The selection is the current match. */
    selected: () => selected,
    /**
     * Search for what the field says now. A word that goes on from the last one
     * is looked for from the current match on, or from where Find was closed.
     * Any other starts at the newest match.
     */
    start(query: string, options: ISearchOptions) {
      // xterm keeps the marks when only the options change.
      search.clearDecorations();
      if (word && query.startsWith(word)) {
        returnToPlace();
      } else {
        forgetPlace();
        term.clearSelection();
      }
      word = query;
      older(query, { ...options, incremental: true });
    },
    older,
    newer(query: string, options: ISearchOptions) {
      asked = true;
      search.findNext(query, options);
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
