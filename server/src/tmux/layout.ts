import type { RexLayout } from '@muxus/shared';

/**
 * How tmux divides a window among its panes: a tree of boxes, each a pane or
 * a row or column of further boxes, measured in character cells. Neighbours
 * are one cell apart, for the border between them.
 */
export type TmuxLayout = TmuxBox & ({ pane: string } | { split: 'row' | 'column'; children: TmuxLayout[] });

interface TmuxBox {
  cols: number;
  rows: number;
}

/**
 * Read a layout as tmux writes it. The form it has always had:
 * `eb8b,100x30,0,0{50x30,0,0,0,49x30,51,0,2}`, a checksum, then a box with
 * its size and place and either the number of its pane or its children,
 * side by side in braces or stacked in brackets. And the form since tmux 3.8:
 * `{"V":2,"L":{"t":"h","w":100,"h":30,"c":[{"t":"p","w":50,"h":30,"I":"%0"},…]}}`.
 */
export function parseTmuxLayout(text: string): TmuxLayout | undefined {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) return parseJsonLayout(trimmed);
  const comma = trimmed.indexOf(',');
  if (comma < 0) return undefined;
  const reader = { text: trimmed, at: comma + 1 };
  try {
    const layout = readBox(reader, 0);
    return reader.at === trimmed.length ? layout : undefined;
  } catch {
    return undefined;
  }
}

/** Deeper than any window is split; a string nested further is not a layout. */
const MAX_DEPTH = 64;

function readNumber(reader: { text: string; at: number }): number {
  const start = reader.at;
  while (reader.at < reader.text.length && /[0-9]/.test(reader.text[reader.at]!)) reader.at += 1;
  if (reader.at === start) throw new Error('number expected');
  return Number(reader.text.slice(start, reader.at));
}

function expect(reader: { text: string; at: number }, character: string): void {
  if (reader.text[reader.at] !== character) throw new Error(`${character} expected`);
  reader.at += 1;
}

function readBox(reader: { text: string; at: number }, depth: number): TmuxLayout {
  if (depth > MAX_DEPTH) throw new Error('too deep');
  const cols = readNumber(reader);
  expect(reader, 'x');
  const rows = readNumber(reader);
  expect(reader, ',');
  readNumber(reader);
  expect(reader, ',');
  readNumber(reader);
  const next = reader.text[reader.at];
  if (next === ',') {
    reader.at += 1;
    return { cols, rows, pane: `%${readNumber(reader)}` };
  }
  if (next !== '{' && next !== '[') throw new Error('pane or children expected');
  const close = next === '{' ? '}' : ']';
  reader.at += 1;
  const children: TmuxLayout[] = [readBox(reader, depth + 1)];
  while (reader.text[reader.at] === ',') {
    reader.at += 1;
    children.push(readBox(reader, depth + 1));
  }
  expect(reader, close);
  return { cols, rows, split: next === '{' ? 'row' : 'column', children };
}

function parseJsonLayout(text: string): TmuxLayout | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const root = (parsed as { L?: unknown } | null)?.L;
  return jsonBox(root, 0);
}

function jsonBox(value: unknown, depth: number): TmuxLayout | undefined {
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return undefined;
  const box = value as { t?: unknown; w?: unknown; h?: unknown; c?: unknown; I?: unknown };
  if (typeof box.w !== 'number' || typeof box.h !== 'number') return undefined;
  const size = { cols: box.w, rows: box.h };
  if (box.t === 'p') return typeof box.I === 'string' && /^%\d+$/.test(box.I) ? { ...size, pane: box.I } : undefined;
  if ((box.t !== 'h' && box.t !== 'v') || !Array.isArray(box.c)) return undefined;
  const children = box.c.map((child) => jsonBox(child, depth + 1)).filter((child): child is TmuxLayout => !!child);
  if (children.length === 0) return undefined;
  return { ...size, split: box.t === 'h' ? 'row' : 'column', children };
}

/** The panes of a layout in reading order, each with the size tmux gives it. */
export function layoutPanes(layout: TmuxLayout | undefined): Array<{ pane: string; cols: number; rows: number }> {
  if (!layout) return [];
  if ('pane' in layout) return [{ pane: layout.pane, cols: layout.cols, rows: layout.rows }];
  return layout.children.flatMap(layoutPanes);
}

/**
 * A layout the way Muxus lays panes out: every split has two parts. A row of
 * three is the first beside a row of the other two.
 */
export function toSessionLayout(layout: TmuxLayout | undefined, id: (pane: string) => string): RexLayout | undefined {
  if (!layout) return undefined;
  if ('pane' in layout) return { terminal: id(layout.pane) };
  const along = (box: TmuxBox) => (layout.split === 'row' ? box.cols : box.rows);
  const nest = (children: TmuxLayout[]): RexLayout | undefined => {
    const [first, ...rest] = children;
    if (!first) return undefined;
    const head = toSessionLayout(first, id);
    const tail = nest(rest);
    if (!head || !tail) return head ?? tail;
    // The cells of the rest, and the borders between them.
    const others = rest.reduce((sum, child) => sum + along(child), 0) + rest.length - 1;
    const ratio = along(first) / Math.max(1, along(first) + others);
    return {
      direction: layout.split === 'row' ? 'horizontal' : 'vertical',
      ratio: Math.min(0.95, Math.max(0.05, ratio)),
      first: head,
      second: tail,
    };
  };
  return nest(layout.children);
}

/** A size in character cells. */
interface Cells {
  cols: number;
  rows: number;
}

/**
 * The size a window should have for the tabs that show its panes, and the
 * size each pane then has. Along a split the panes add up, with a cell
 * between neighbours. Across it they are as large as each other, and that
 * is as large as the smallest that was asked for: a pane never gets more
 * than its tab has room for, so nothing of it is beyond the tab's edge, and
 * a tab with more room leaves the rest of it empty. A pane nobody asked a
 * size for keeps its share along the split and follows the others across.
 */
export function fitLayout(
  layout: TmuxLayout,
  wanted: ReadonlyMap<string, Cells>,
): Cells & { panes: Map<string, Cells> } {
  const { cols, rows } = sizeFor(layout, wanted);
  const panes = new Map<string, Cells>();
  place(layout, wanted, cols, rows, panes);
  return { cols, rows, panes };
}

function sizeFor(layout: TmuxLayout, wanted: ReadonlyMap<string, Cells>): Cells & { asked: boolean } {
  if ('pane' in layout) {
    const want = wanted.get(layout.pane);
    return want ? { ...want, asked: true } : { cols: layout.cols, rows: layout.rows, asked: false };
  }
  const sizes = layout.children.map((child) => sizeFor(child, wanted));
  const asked = sizes.filter((size) => size.asked);
  const sum = (pick: (size: Cells) => number) => sizes.reduce((total, size) => total + pick(size), 0) + sizes.length - 1;
  // Across the split, those that were asked decide; with none, it stays as it is.
  const least = (pick: (size: Cells) => number) => Math.min(...(asked.length > 0 ? asked : sizes).map(pick));
  return layout.split === 'row'
    ? { cols: sum((size) => size.cols), rows: least((size) => size.rows), asked: asked.length > 0 }
    : { cols: least((size) => size.cols), rows: sum((size) => size.rows), asked: asked.length > 0 };
}

/** Give a box its place in a window of the fitted size, and its panes theirs. */
function place(
  layout: TmuxLayout,
  wanted: ReadonlyMap<string, Cells>,
  cols: number,
  rows: number,
  panes: Map<string, Cells>,
): void {
  if ('pane' in layout) {
    panes.set(layout.pane, { cols, rows });
    return;
  }
  const row = layout.split === 'row';
  const wants = layout.children.map((child) => {
    const size = sizeFor(child, wanted);
    return row ? size.cols : size.rows;
  });
  const shares = divide((row ? cols : rows) - (wants.length - 1), wants);
  layout.children.forEach((child, index) => {
    if (row) place(child, wanted, shares[index]!, rows, panes);
    else place(child, wanted, cols, shares[index]!, panes);
  });
}

/**
 * Divide cells among boxes that want some each. When there are as many as
 * they want, each gets that; otherwise each gets its share of what there
 * is, a cell at least, and the last takes what rounding left.
 */
function divide(cells: number, wants: number[]): number[] {
  const total = wants.reduce((sum, want) => sum + want, 0);
  if (total === cells || total <= 0) return wants;
  let left = Math.max(cells, wants.length);
  return wants.map((want, index) => {
    const others = wants.length - 1 - index;
    if (others === 0) return left;
    const share = Math.max(1, Math.min(Math.round((cells * want) / total), left - others));
    left -= share;
    return share;
  });
}
