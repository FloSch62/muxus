import type { IBuffer, IDecoration, IMarker, Terminal } from '@xterm/xterm';
import { waitPatternError } from '../login-sequence.js';
import { findKeywordMatches } from './keyword-matching.js';

export type Find = ReturnType<typeof attachFind>;

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface FindResult {
  /** Which of the counted matches is the current one, from the top; -1 for none of them. */
  index: number;
  count: number;
}

/** The newest matches are marked and counted, and no more: a single letter may be on every line. */
export const MAX_FIND_MATCHES = 1000;

/** How long output has to rest before its matches are marked. */
const SETTLE_MS = 200;

const MATCH_COLORS = { background: '#594b24', ruler: '#d7b84b' };
const CURRENT_COLORS = { background: '#b77b23', ruler: '#ffb74d' };

interface Place {
  row: number;
  column: number;
}

interface Match extends Place {
  /** A match may go on in the rows below. */
  cells: number;
}

/** Whether there is something to search for. A pattern may not be finished yet. */
export function canSearchFor(query: string, regex: boolean): boolean {
  return !!query && !(regex && waitPatternError(query));
}

const isBefore = (a: Place, b: Place) => a.row < b.row || (a.row === b.row && a.column < b.column);

interface PrintedLine {
  firstRow: number;
  rows: string[];
}

/** Where the line that was printed to this row begins. A long one takes several rows. */
function lineStart(buffer: IBuffer, row: number): number {
  while (row > 0 && buffer.getLine(row)?.isWrapped) row--;
  return row;
}

function printedLine(buffer: IBuffer, row: number): PrintedLine {
  const firstRow = lineStart(buffer, row);
  const rows: string[] = [];
  let line = buffer.getLine(firstRow);
  do {
    // Without the explicit end, xterm also drops the spaces somebody printed.
    rows.push(line?.translateToString(true, 0, line.length) ?? '');
    line = buffer.getLine(firstRow + rows.length);
  } while (line?.isWrapped);
  return { firstRow, rows };
}

/** The matches of a line from left to right, with the cells they are in. */
function matchesIn(buffer: IBuffer, { firstRow, rows }: PrintedLine, query: string, options: FindOptions): Match[] {
  const matches = findKeywordMatches(rows.join(''), [{ keyword: query, ...options }], Infinity);
  if (matches.length === 0) return [];
  const cell = buffer.getNullCell();
  const perRow = buffer.getLine(firstRow)!.length;
  let index = 0;
  let rowStart = 0;
  /** Counts the cells from the start of the line. The offsets asked for only go up. */
  const cellAt = (offset: number): { start: number; end: number } => {
    while (index < rows.length - 1 && offset >= rowStart + rows[index]!.length) rowStart += rows[index++]!.length;
    const line = buffer.getLine(firstRow + index)!;
    let column = 0;
    for (let passed = rowStart; column < line.length; column++) {
      line.getCell(column, cell);
      // The second half of a wide character has no text of its own.
      if (cell.getWidth() > 0) passed += cell.getChars().length || 1;
      if (passed > offset) break;
    }
    const start = index * perRow + column;
    return { start, end: start + cell.getWidth() };
  };
  return matches.map((match) => {
    const { start } = cellAt(match.start);
    const { end } = cellAt(match.end - 1);
    return { row: firstRow + Math.floor(start / perRow), column: start % perRow, cells: end - start };
  });
}

/** What Find does in a terminal: it marks the matches, and goes from one to the next and selects it. */
export function attachFind(term: Terminal, onResult: (result: FindResult) => void) {
  let query = '';
  let options: FindOptions = { caseSensitive: false, wholeWord: false, regex: false };
  let open = false;
  /** The matches that are marked, from the top. */
  let found: Match[] = [];
  let marks: IDecoration[] = [];
  /** Something was printed since they were marked, so they may be somewhere else by now. */
  let outdated = false;
  /** The terminal has a new size, and xterm has dropped the selection. */
  let resized = false;
  let settling: ReturnType<typeof setTimeout> | undefined;
  /**
   * The current match: where its line begins, how many cells further it is, and
   * how many it takes. The marker goes along with the line, also when that is
   * wrapped anew.
   */
  let current:
    | { line: IMarker; cells: number; length: number; screen: IBuffer['type']; marks: IDecoration[] }
    | undefined;
  /** Where the cursor was when Find was closed. */
  let closedAt: IMarker | undefined;
  /** Find changes the selection just now, not a person. */
  let selecting = false;
  /** The selection is the current match. */
  let selected = false;

  const markerAt = (row: number) => {
    const { baseY, cursorY } = term.buffer.active;
    return term.registerMarker(row - baseY - cursorY);
  };
  const mark = ({ row, column, cells }: Match, colors: typeof MATCH_COLORS, inRuler = true): IDecoration[] => {
    const parts: IDecoration[] = [];
    for (let left = cells; left > 0; row++, column = 0) {
      const width = Math.min(left, term.cols - column);
      left -= width;
      const part = term.registerDecoration({
        marker: markerAt(row),
        x: column,
        width,
        layer: colors === CURRENT_COLORS ? 'top' : 'bottom',
        backgroundColor: colors.background,
        overviewRulerOptions: inRuler ? { color: colors.ruler, position: 'center' } : undefined,
      });
      if (part) parts.push(part);
    }
    return parts;
  };
  const unmark = (parts: readonly IDecoration[]) => {
    for (const part of parts) {
      part.dispose();
      part.marker.dispose();
    }
  };

  /** From the newest match to the oldest, or from the one above a place. */
  function* upwards(from?: Place): Generator<Match> {
    const buffer = term.buffer.active;
    for (let row = from?.row ?? buffer.length - 1; row >= 0; ) {
      const line = printedLine(buffer, row);
      for (const match of matchesIn(buffer, line, query, options).reverse()) {
        if (!from || isBefore(match, from)) yield match;
      }
      row = line.firstRow - 1;
    }
  }
  /** From the oldest match to the newest, or from the one below a place. */
  function* downwards(from?: Place): Generator<Match> {
    const buffer = term.buffer.active;
    for (let row = from?.row ?? 0; row < buffer.length; ) {
      const line = printedLine(buffer, row);
      for (const match of matchesIn(buffer, line, query, options)) {
        if (!from || isBefore(from, match)) yield match;
      }
      row = line.firstRow + line.rows.length;
    }
  }
  const next = (matches: Generator<Match>): Match | undefined => matches.next().value ?? undefined;
  /** The match at a place, or one further right in the same line, or the next one up. */
  const nearest = (place: Place): Match | undefined => {
    const buffer = term.buffer.active;
    const line = matchesIn(buffer, printedLine(buffer, place.row), query, options);
    return line.find((match) => !isBefore(match, place)) ?? next(upwards(place)) ?? found.at(-1);
  };

  const markAll = () => {
    unmark(marks);
    outdated = false;
    found = [];
    for (const match of upwards()) {
      if (found.push(match) === MAX_FIND_MATCHES) break;
    }
    found.reverse();
    let inRuler = -1;
    marks = found.flatMap((match) => {
      const parts = mark(match, MATCH_COLORS, match.row !== inRuler);
      inRuler = match.row;
      return parts;
    });
  };
  const currentPlace = (): Place | undefined =>
    current && !current.line.isDisposed && current.screen === term.buffer.active.type
      ? { row: current.line.line + Math.floor(current.cells / term.cols), column: current.cells % term.cols }
      : undefined;
  /** Where the search goes on: at what is selected, by Find or by hand, or else at the current match. */
  const here = (): Place | undefined => {
    const start = term.getSelectionPosition()?.start;
    return start ? { row: start.y, column: start.x } : currentPlace();
  };
  const report = () => {
    const place = currentPlace();
    onResult({
      index: place ? found.findIndex(({ row, column }) => row === place.row && column === place.column) : -1,
      count: found.length,
    });
  };
  const select = (match: Match | undefined) => {
    selecting = true;
    if (match) term.select(match.column, match.row, match.cells);
    else term.clearSelection();
    selecting = false;
    selected = !!match;
  };
  const forgetCurrent = () => {
    if (!current) return;
    unmark(current.marks);
    current.line.dispose();
    current = undefined;
  };
  const makeCurrent = (match: Match | undefined) => {
    forgetCurrent();
    if (match) {
      const firstRow = lineStart(term.buffer.active, match.row);
      current = {
        line: markerAt(firstRow),
        cells: (match.row - firstRow) * term.cols + match.column,
        length: match.cells,
        screen: term.buffer.active.type,
        marks: mark(match, CURRENT_COLORS),
      };
    }
    report();
  };
  const goTo = (match: Match | undefined) => {
    makeCurrent(match);
    select(match);
    if (!match) return;
    const { viewportY } = term.buffer.active;
    if (match.row >= viewportY && match.row < viewportY + term.rows) return;
    term.scrollLines(match.row - viewportY - Math.floor(term.rows / 2));
  };

  const afterOutput = () => {
    const { viewportY, baseY } = term.buffer.active;
    // Whoever typed in the terminal has left the match, unless they read further up.
    const place = resized || term.hasSelection() || viewportY !== baseY ? currentPlace() : undefined;
    markAll();
    const match = place && found.length > 0 ? nearest(place) : found.at(-1);
    // A pattern may take more or less than before, once its line went on or was drawn anew.
    const stays =
      !resized && match && place && match.row === place.row && match.column === place.column && match.cells === current?.length;
    resized = false;
    if (stays) {
      report();
      return;
    }
    makeCurrent(match);
    if (selected) select(match);
  };
  const onOutput = () => {
    if (!open) return;
    outdated = true;
    clearTimeout(settling);
    settling = setTimeout(afterOutput, SETTLE_MS);
  };
  const listeners = [
    term.onWriteParsed(onOutput),
    term.onResize(() => {
      resized = open;
      onOutput();
    }),
    term.onSelectionChange(() => {
      if (!selecting) selected = false;
    }),
  ];

  return {
    selecting: () => selecting,
    selected: () => selected,
    /**
     * Search for what the field says now. A word that goes on from the last one
     * is looked for from the current match on, or from where Find was closed,
     * unless more has been printed since and nobody reads further up. Any other
     * starts at the newest match.
     */
    start(nextQuery: string, nextOptions: FindOptions) {
      const { baseY, cursorY, viewportY } = term.buffer.active;
      const passed = closedAt && viewportY === baseY && closedAt.line !== baseY + cursorY;
      closedAt?.dispose();
      closedAt = undefined;
      const goesOn = !!query && nextQuery.startsWith(query);
      if (!goesOn) select(undefined);
      if (!goesOn || passed) forgetCurrent();
      open = true;
      query = nextQuery;
      options = nextOptions;
      const place = here();
      markAll();
      goTo(place && found.length > 0 ? nearest(place) : found.at(-1));
    },
    /** Go up to the next match. After the oldest comes the newest. */
    older() {
      if (outdated) markAll();
      const place = here();
      goTo((place && next(upwards(place))) ?? found.at(-1));
    },
    /** Go down to the next match. After the newest comes the oldest. */
    newer() {
      if (outdated) markAll();
      const place = here();
      goTo((place && next(downwards(place))) ?? next(downwards()));
    },
    /** Take the marks away, but remember the place. */
    clear() {
      if (!open) return;
      open = false;
      resized = false;
      clearTimeout(settling);
      unmark(marks);
      marks = [];
      found = [];
      if (current) {
        unmark(current.marks);
        current.marks = [];
        closedAt = term.registerMarker();
      }
      if (selected) select(undefined);
      report();
    },
    dispose() {
      clearTimeout(settling);
      for (const listener of listeners) listener.dispose();
    },
  };
}
