import type { SftpEntry } from '@muxus/shared';
import { isFolderEntry, joinRemotePath } from './sftp-panel-state.js';
import { sortedSftpEntries, type SftpSort } from './sftp-sort.js';

// How the file browser lays a folder out, kept free of React so it can be
// tested: which rows a view shows, which of them are on screen, and where the
// arrow keys go.

/**
 * `details` is one row per entry with its size and time. `tree` is the same
 * with folders that open in place. The two icon views are grids, the large one
 * with room for a picture of each image.
 */
export type FileBrowserView = 'details' | 'tree' | 'icons' | 'large-icons';

export const FILE_BROWSER_VIEWS: readonly FileBrowserView[] = ['details', 'tree', 'icons', 'large-icons'];

export const FILE_BROWSER_VIEW_LABELS: Readonly<Record<FileBrowserView, string>> = {
  details: 'Details',
  tree: 'Tree',
  icons: 'Icons',
  'large-icons': 'Large icons',
};

export function isFileBrowserView(value: unknown): value is FileBrowserView {
  return FILE_BROWSER_VIEWS.includes(value as FileBrowserView);
}

/** The click that opens a file or folder; with a double-click, a single click selects. */
export type FileOpenGesture = 'click' | 'double-click';

export function isFileOpenGesture(value: unknown): value is FileOpenGesture {
  return value === 'click' || value === 'double-click';
}

export function isGridView(view: FileBrowserView): view is 'icons' | 'large-icons' {
  return view === 'icons' || view === 'large-icons';
}

/** One entry as a view shows it. */
export interface FileRow {
  /**
   * The entry's path below the folder on show, with `/` separators: its name,
   * or in the tree `logs/nginx/access.log`. What the selection is kept by.
   */
  key: string;
  entry: SftpEntry;
  /** The whole path. */
  path: string;
  /** Folders opened above it in the tree; 0 everywhere else. */
  depth: number;
  /** A folder of the tree showing what it holds. */
  expanded?: boolean;
  /** Opened, and still being listed. */
  loading?: boolean;
}

/** The folder a row is in. */
export function rowParentPath(row: Pick<FileRow, 'path'>): string {
  const index = row.path.lastIndexOf('/');
  return index <= 0 ? '/' : row.path.slice(0, index);
}

/**
 * The rows of `directory` in `sort` order, without dotfiles unless asked for,
 * and with only the names containing `filter`, ignoring case. A folder in
 * `expanded` is followed by what `children` has listed of it, one level in; a
 * folder that matches nothing stays while something inside it does.
 */
export function fileRows(
  directory: string,
  entries: readonly SftpEntry[],
  options: {
    sort: SftpSort;
    showHidden: boolean;
    filter: string;
    /** Keys of the folders opened in the tree. */
    expanded?: ReadonlySet<string>;
    /** What an opened folder holds, by its key; undefined until it is listed. */
    children?: (key: string) => readonly SftpEntry[] | undefined;
  },
): FileRow[] {
  const { sort, showHidden, expanded, children } = options;
  const needle = options.filter.trim().toLowerCase();
  const build = (parent: string, prefix: string, listed: readonly SftpEntry[], depth: number): FileRow[] => {
    const rows: FileRow[] = [];
    for (const entry of sortedSftpEntries(listed, sort)) {
      if (!showHidden && entry.name.startsWith('.')) continue;
      const key = prefix ? `${prefix}/${entry.name}` : entry.name;
      const path = joinRemotePath(parent, entry.name);
      const open = expanded?.has(key) === true && isFolderEntry(entry);
      const inside = open ? children?.(key) : undefined;
      const below = inside ? build(path, key, inside, depth + 1) : [];
      if (needle && below.length === 0 && !entry.name.toLowerCase().includes(needle)) continue;
      rows.push({
        key,
        entry,
        path,
        depth,
        ...(open ? { expanded: true, ...(inside ? {} : { loading: true }) } : {}),
      });
      for (const row of below) rows.push(row);
    }
    return rows;
  };
  return build(directory, '', entries, 0);
}

/** The keys of every folder to list for the tree: the opened ones whose parents are all open too. */
export function expandedFolderPaths(directory: string, expanded: ReadonlySet<string>): Array<{ key: string; path: string }> {
  return [...expanded]
    .filter((key) => {
      for (let index = key.lastIndexOf('/'); index > 0; index = key.lastIndexOf('/', index - 1)) {
        if (!expanded.has(key.slice(0, index))) return false;
      }
      return true;
    })
    .toSorted()
    .map((key) => ({ key, path: joinRemotePath(directory, key) }));
}

/** Row height of the details and tree views. */
export const FILE_ROW_HEIGHT = 26;
/** The column header above them. */
export const FILE_HEADER_HEIGHT = 28;

export interface GridMetrics {
  /** The narrowest a cell gets; cells share what is left over. */
  minCellWidth: number;
  cellHeight: number;
  /** Side of the square the icon or picture is drawn in. */
  icon: number;
  /** Lines the name may take. */
  nameLines: number;
}

export const GRID_METRICS: Readonly<Record<'icons' | 'large-icons', GridMetrics>> = {
  icons: { minCellWidth: 84, cellHeight: 82, icon: 34, nameLines: 2 },
  'large-icons': { minCellWidth: 132, cellHeight: 140, icon: 84, nameLines: 2 },
};

/** Space around the grid. */
export const GRID_PADDING = 6;

/** How many cells fit side by side in `width`. */
export function gridColumns(width: number, minCellWidth: number): number {
  return Math.max(1, Math.floor((width - GRID_PADDING * 2) / minCellWidth));
}

/**
 * The lines to mount: those in view and `overscan` more either side, so a
 * scroll shows rows before the next render. `end` is exclusive.
 */
export function windowRange(
  scrollTop: number,
  viewportHeight: number,
  count: number,
  pitch: number,
  overscan: number,
): { start: number; end: number } {
  if (count <= 0 || pitch <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / pitch);
  const visible = Math.ceil(Math.max(0, viewportHeight) / pitch) + 1;
  const start = Math.max(0, Math.min(count, first - overscan));
  const end = Math.max(start, Math.min(count, first + visible + overscan));
  return { start, end };
}

/**
 * Where a key moves the cursor from `index` among `count` entries laid out
 * `columns` to a line, with `pageLines` lines in view. Undefined for a key that
 * does not move it. From nowhere (-1) the first move lands on the first entry,
 * or on the last for End and the up arrow.
 */
export function movedCursor(
  index: number,
  count: number,
  key: string,
  columns: number,
  pageLines: number,
): number | undefined {
  if (count <= 0) return undefined;
  const last = count - 1;
  const clamp = (value: number) => Math.max(0, Math.min(last, value));
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  const grid = columns > 1;
  const step =
    key === 'ArrowDown'
      ? columns
      : key === 'ArrowUp'
        ? -columns
        : key === 'PageDown'
          ? columns * Math.max(1, pageLines)
          : key === 'PageUp'
            ? -columns * Math.max(1, pageLines)
            : grid && key === 'ArrowRight'
              ? 1
              : grid && key === 'ArrowLeft'
                ? -1
                : undefined;
  if (step === undefined) return undefined;
  if (index < 0) return step < 0 ? last : 0;
  // In a grid, down from the last full line stays in its column only when a cell is there.
  if (grid && (key === 'ArrowDown' || key === 'ArrowUp')) {
    const next = index + step;
    return next < 0 || next > last ? index : next;
  }
  return clamp(index + step);
}

/** The first entry after `from` whose name starts with `typed`, ignoring case, wrapping round. */
export function typeAheadIndex(names: readonly string[], typed: string, from: number): number {
  const needle = typed.toLowerCase();
  if (!needle) return -1;
  for (let offset = 0; offset < names.length; offset++) {
    const index = (Math.max(0, from) + offset) % names.length;
    if (names[index]!.toLowerCase().startsWith(needle)) return index;
  }
  return -1;
}
