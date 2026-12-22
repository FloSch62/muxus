import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { alpha, type Theme } from '@mui/material/styles';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import FolderOffOutlinedIcon from '@mui/icons-material/FolderOffOutlined';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import type { SftpEntry } from '@muxus/shared';
import { IS_MAC } from '../../platform.js';
import { isFolderEntry } from '../../sftp-panel-state.js';
import {
  doubleClickOpensFile,
  fileClickOutcome,
  sftpSelectGesture,
  type SftpSelectGesture,
} from '../../sftp-selection.js';
import { nextSftpSort, type SftpSort, type SftpSortKey } from '../../sftp-sort.js';
import { useThumbnail } from '../../sftp-thumbnails.js';
import {
  FILE_HEADER_HEIGHT,
  FILE_ROW_HEIGHT,
  GRID_METRICS,
  GRID_PADDING,
  gridColumns,
  isGridView,
  movedCursor,
  typeAheadIndex,
  windowRange,
  type FileBrowserView,
  type FileRow,
  type GridMetrics,
} from '../../sftp-view.js';
import { FileTypeIcon } from '../FileTypeIcon.js';
import { formatSize } from '../TransferProgress.js';

/** Rows kept mounted beyond the ones in view, so a scroll never shows a gap. */
const OVERSCAN_ROWS = 10;
/** The same for a grid, whose lines each hold many cells. */
const OVERSCAN_GRID_LINES = 3;
/** A pause this long starts a new word for type-to-find. */
const TYPE_AHEAD_RESET_MS = 700;
/** The modification time's column: a date and a time in tabular figures, and the gap before them. */
const MODIFIED_WIDTH = 126;
const SIZE_WIDTH = 64;
const TREE_INDENT = 16;
const CHEVRON_SLOT = 18;
/** An entry of a listing that is no form control, which is all an `option` element can be part of. */
const ENTRY_ROLE = 'option';

/**
 * A listing too narrow for the modification times, such as the browser docked
 * in the sidebar. The file pane is the size container.
 */
const NARROW_LISTING = '@container (max-width: 359px)';

// A directory listing re-renders on every selection and transfer tick, and a
// timestamp always renders the same string.
const MTIME_LABELS = new Map<number, string>();
const MTIME_CACHE_LIMIT = 4_000;

function formatMtime(ms?: number): string {
  if (!ms) return '';
  const cached = MTIME_LABELS.get(ms);
  if (cached !== undefined) return cached;
  const date = new Date(ms);
  const label = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (MTIME_LABELS.size >= MTIME_CACHE_LIMIT) MTIME_LABELS.clear();
  MTIME_LABELS.set(ms, label);
  return label;
}

interface Viewport {
  /** The first line in view. */
  first: number;
  height: number;
  width: number;
  /** Width of the scrollbar, which the column header leaves free. */
  gutter: number;
}

/** What of a scroller is in view, in lines `pitch` tall that start `offset` down. */
function useViewport(ref: RefObject<HTMLElement | null>, pitch: number, offset: number): Viewport {
  const [viewport, setViewport] = useState<Viewport>({ first: 0, height: 0, width: 0, gutter: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const read = () =>
      setViewport((current) => {
        const next = {
          first: Math.floor(Math.max(0, element.scrollTop - offset) / pitch),
          height: element.clientHeight,
          width: element.clientWidth,
          gutter: element.offsetWidth - element.clientWidth,
        };
        return current.first === next.first &&
          current.height === next.height &&
          current.width === next.width &&
          current.gutter === next.gutter
          ? current
          : next;
      });
    read();
    element.addEventListener('scroll', read, { passive: true });
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => {
      element.removeEventListener('scroll', read);
      observer.disconnect();
    };
  }, [ref, pitch, offset]);
  return viewport;
}

/** What a row or cell tells the listing; one object for the life of the listing, so rows stay memoized. */
interface RowHandlers {
  click: (row: FileRow, event: MouseEvent) => void;
  doubleClick: (row: FileRow) => void;
  toggle: (row: FileRow) => void;
  contextMenu: (row: FileRow, event: MouseEvent) => void;
  pointerDown: (row: FileRow, event: PointerEvent) => void;
  dragStart: (row: FileRow, event: DragEvent<HTMLElement>) => void;
  dragEnd: () => void;
}

/** The entry's icon; a link shows what it leads to, marked as a link. Sized by the listing's classes. */
const EntryIcon = memo(function EntryIcon({ entry }: { entry: SftpEntry }) {
  const link = entry.type === 'link';
  const type = link ? (entry.target === 'dir' ? 'dir' : entry.target === 'file' ? 'file' : 'link') : entry.type;
  return (
    <span className="file-icon">
      <span className="file-icon-art">
        <FileTypeIcon name={entry.name} type={type} />
      </span>
      {link && type !== 'link' ? <LinkRoundedIcon aria-hidden className="file-icon-link" fontSize="inherit" /> : null}
    </span>
  );
});

/**
 * Every row and cell is drawn from these classes, declared once on the
 * listing, so mounting the lines a scroll brings into view computes no style
 * of its own. Spacing and radii are spelled out in pixels: a bare number
 * there would be read on the theme's scale.
 */
function listingSx(theme: Theme, metrics: GridMetrics | undefined) {
  const drop = {
    backgroundColor: alpha(theme.palette.primary.main, 0.16),
    outline: `1px solid ${theme.palette.primary.main}`,
    outlineOffset: -1,
  };
  return {
    '& .file-row, & .file-cell': { cursor: 'default', userSelect: 'none', boxSizing: 'border-box' },
    '& .file-row:hover, & .file-cell:hover': { backgroundColor: theme.palette.action.hover },
    '& [data-selected], & [data-selected]:hover': { backgroundColor: theme.palette.action.selected },
    '& [data-drop], & [data-drop]:hover': drop,
    // The keyboard's place, shown only while the listing has the keyboard.
    '&:focus-visible [data-cursor]': {
      outline: `1.5px solid ${theme.palette.primary.main}`,
      outlineOffset: -1.5,
    },
    '& .file-row': {
      height: FILE_ROW_HEIGHT,
      display: 'flex',
      alignItems: 'center',
      margin: '0 4px',
      paddingRight: '6px',
      borderRadius: '6px',
    },
    '& .file-chevron': {
      width: CHEVRON_SLOT,
      height: FILE_ROW_HEIGHT,
      flexShrink: 0,
      display: 'grid',
      placeItems: 'center',
      fontSize: 16,
      color: theme.palette.text.secondary,
    },
    '& .file-chevron[data-folder]': { cursor: 'pointer' },
    '& .file-chevron[data-folder]:hover': { color: theme.palette.text.primary },
    '& .file-chevron svg': {
      transition: 'transform 120ms',
      '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    },
    '& [aria-expanded="true"] > .file-chevron svg': { transform: 'rotate(90deg)' },
    '& .file-icon': {
      position: 'relative',
      width: 20,
      height: 20,
      flexShrink: 0,
      display: 'grid',
      placeItems: 'center',
    },
    '& .file-icon-art': { display: 'flex' },
    '& .file-icon-link': {
      position: 'absolute',
      right: -3,
      bottom: -2,
      fontSize: 10,
      color: theme.palette.text.secondary,
    },
    '& .file-name': {
      marginLeft: '6px',
      flex: 1,
      minWidth: 0,
      fontSize: 13,
      fontWeight: 450,
      letterSpacing: -0.1,
      color: theme.palette.sidebarInk,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
    '& .file-size, & .file-modified': {
      flexShrink: 0,
      fontSize: 12,
      color: theme.palette.text.secondary,
      whiteSpace: 'nowrap',
      fontVariantNumeric: 'tabular-nums',
    },
    '& .file-size': { width: SIZE_WIDTH, textAlign: 'right' },
    '& .file-modified': { width: MODIFIED_WIDTH, paddingLeft: '12px', boxSizing: 'border-box' },
    [NARROW_LISTING]: { '& .file-modified': { display: 'none' } },
    ...(metrics
      ? {
          '& .file-cell': {
            height: metrics.cellHeight - 4,
            margin: '2px',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '5px',
            padding: '7px 4px 0',
            borderRadius: '8px',
          },
          '& .file-cell .file-icon': { width: metrics.icon, height: metrics.icon },
          '& .file-cell .file-icon-art': { transform: `scale(${metrics.icon / 20})` },
          '& .file-cell .file-icon-link': {
            right: -metrics.icon * 0.14,
            bottom: -metrics.icon * 0.1,
            fontSize: Math.max(10, metrics.icon * 0.5),
          },
          '& .file-picture': {
            width: metrics.icon,
            height: metrics.icon,
            flexShrink: 0,
            objectFit: 'contain',
            borderRadius: '4px',
          },
          '& .file-cell-name': {
            maxWidth: '100%',
            fontSize: 12,
            fontWeight: 450,
            letterSpacing: -0.1,
            lineHeight: 1.25,
            color: theme.palette.sidebarInk,
            textAlign: 'center',
            overflow: 'hidden',
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: metrics.nameLines,
          },
        }
      : {}),
  } as const;
}

interface EntryProps {
  id: string;
  row: FileRow;
  selected: boolean;
  cursor: boolean;
  dropTarget: boolean;
  draggable: boolean;
  handlers: RowHandlers;
}

/** What every row and cell carries: its state for the classes above, and the listing's handlers. */
function entryProps({ id, row, selected, cursor, dropTarget, draggable, handlers }: EntryProps) {
  return {
    id,
    'aria-selected': selected,
    'data-file-row': row.key,
    'data-selected': selected ? '' : undefined,
    'data-cursor': cursor ? '' : undefined,
    'data-drop': dropTarget ? '' : undefined,
    draggable,
    onClick: (event: MouseEvent) => handlers.click(row, event),
    onDoubleClick: () => handlers.doubleClick(row),
    onPointerDown: (event: PointerEvent) => handlers.pointerDown(row, event),
    onContextMenu: (event: MouseEvent) => handlers.contextMenu(row, event),
    onDragStart: (event: DragEvent<HTMLElement>) => handlers.dragStart(row, event),
    onDragEnd: handlers.dragEnd,
  };
}

const ListRow = memo(function ListRow({ tree, ...props }: EntryProps & { tree: boolean }) {
  const { row, handlers } = props;
  const { entry } = row;
  const folder = isFolderEntry(entry);
  return (
    <div
      {...entryProps(props)}
      className="file-row"
      role={tree ? 'treeitem' : ENTRY_ROLE}
      {...(tree ? { 'aria-level': row.depth + 1 } : {})}
      {...(tree && folder ? { 'aria-expanded': row.expanded === true } : {})}
      style={{ paddingLeft: 6 + row.depth * TREE_INDENT }}
    >
      {tree ? (
        <span
          className="file-chevron"
          aria-hidden
          data-folder={folder ? '' : undefined}
          onClick={(event) => {
            if (!folder) return;
            event.stopPropagation();
            handlers.toggle(row);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {!folder ? null : row.loading ? (
            <CircularProgress size={10} thickness={5} color="inherit" />
          ) : (
            <ChevronRightRoundedIcon fontSize="inherit" />
          )}
        </span>
      ) : null}
      <EntryIcon entry={entry} />
      <span className="file-name" title={entry.name}>
        {entry.name}
      </span>
      <span className="file-size">{entry.type === 'file' ? formatSize(entry.size) : ''}</span>
      <span className="file-modified">{formatMtime(entry.mtimeMs)}</span>
    </div>
  );
});

const GridCell = memo(function GridCell({ connId, ...props }: EntryProps & { connId: string }) {
  const { row } = props;
  const { entry } = row;
  const picture = useThumbnail(connId, row.path, entry, true);
  return (
    <div
      {...entryProps(props)}
      className="file-cell"
      role={ENTRY_ROLE}
      title={entry.type === 'file' ? `${entry.name} · ${formatSize(entry.size)}` : entry.name}
    >
      {picture ? (
        <img className="file-picture" src={picture} alt="" draggable={false} />
      ) : (
        <EntryIcon entry={entry} />
      )}
      <span className="file-cell-name">{entry.name}</span>
    </div>
  );
});

function ColumnHeader({
  sort,
  gutter,
  tree,
  onSortChange,
}: {
  sort: SftpSort;
  gutter: number;
  tree: boolean;
  onSortChange: (sort: SftpSort) => void;
}) {
  const column = (key: SftpSortKey, label: string, sx: object) => {
    const active = sort.key === key;
    // On hover, an unsorted column's faint arrow shows where a click starts.
    const shown = active ? sort : nextSftpSort(sort, key);
    const Arrow = shown.descending ? ArrowDownwardRoundedIcon : ArrowUpwardRoundedIcon;
    return (
      <Box
        component="button"
        type="button"
        aria-label={`Sort by ${label.toLowerCase()}`}
        aria-pressed={active}
        data-sort={active ? (sort.descending ? 'descending' : 'ascending') : undefined}
        onClick={() => onSortChange(nextSftpSort(sort, key))}
        sx={{
          all: 'unset',
          boxSizing: 'border-box',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: '2px',
          cursor: 'pointer',
          fontSize: 11.5,
          fontWeight: 550,
          letterSpacing: 0.1,
          color: active ? 'text.primary' : 'text.secondary',
          whiteSpace: 'nowrap',
          '& .sort-arrow': { fontSize: 13, opacity: active ? 0.9 : 0 },
          '&:hover': { color: 'text.primary' },
          '&:hover .sort-arrow': { opacity: active ? 0.9 : 0.45 },
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: -2, borderRadius: '4px' },
          ...sx,
        }}
      >
        {label}
        <Arrow className="sort-arrow" />
      </Box>
    );
  };
  return (
    <Box
      sx={{
        height: FILE_HEADER_HEIGHT,
        flexShrink: 0,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        // Level with the rows' own insets, and clear of their scrollbar.
        pl: `${10 + (tree ? CHEVRON_SLOT : 0)}px`,
        pr: `${10 + gutter}px`,
        borderBottom: 1,
        borderColor: 'divider',
        [NARROW_LISTING]: { '& .file-modified': { display: 'none' } },
      }}
    >
      {column('name', 'Name', { flex: 1, minWidth: 0 })}
      {/* The arrow stands before the label, so the label ends where the sizes do. */}
      {column('size', 'Size', { width: SIZE_WIDTH, flexShrink: 0, flexDirection: 'row-reverse' })}
      <Box className="file-modified" sx={{ width: MODIFIED_WIDTH, flexShrink: 0, height: '100%', pl: 1.5, boxSizing: 'border-box' }}>
        {column('modified', 'Modified', {})}
      </Box>
    </Box>
  );
}

/**
 * The entries of a folder in one of the views. Only the lines in view are
 * mounted, so a folder of a hundred thousand files scrolls like one of ten.
 * The listing takes the keyboard: the arrows move through it, typing finds a
 * name, and what it does not use goes to `onKeyDown`.
 */
export function FileListing({
  connId,
  label,
  view,
  rows,
  selected,
  sort,
  onSortChange,
  resetKey,
  emptyLabel,
  busy,
  error,
  dropKey,
  rowsDraggable,
  onSelect,
  onClear,
  onOpen,
  clickAction,
  onToggle,
  onContextMenu,
  onRowPointerDown,
  onRowDragStart,
  onRowDragEnd,
  onKeyDown,
  children,
}: {
  connId: string;
  /** What the listing is called: whose files these are. */
  label: string;
  view: FileBrowserView;
  rows: readonly FileRow[];
  selected: ReadonlySet<string>;
  sort: SftpSort;
  onSortChange: (sort: SftpSort) => void;
  /** Changes when another folder is shown: the listing starts at its top again. */
  resetKey: string;
  /** Shown in place of the rows when there are none; undefined while they load. */
  emptyLabel?: string;
  /** Something is loading or being changed. */
  busy: boolean;
  error?: string;
  /** The row a drag would drop into. */
  dropKey?: string;
  /** Whether a row can be dragged; false and none can. */
  rowsDraggable: (row: FileRow) => boolean;
  onSelect: (key: string, gesture: SftpSelectGesture) => void;
  /** A click on the empty space around the rows. */
  onClear: () => void;
  /** A double-click, or Enter. */
  onOpen: (row: FileRow) => void;
  /**
   * Given where a single click opens: what a plain click does to a row
   * besides selecting it, undefined for a row a click only selects. A
   * double-click on a file is then still `onOpen`.
   */
  clickAction?: (row: FileRow) => (() => void) | undefined;
  /** Open or close a folder of the tree. */
  onToggle: (row: FileRow) => void;
  onContextMenu: (row: FileRow, x: number, y: number) => void;
  onRowPointerDown?: (row: FileRow, event: PointerEvent) => void;
  onRowDragStart: (row: FileRow, event: DragEvent<HTMLElement>) => void;
  onRowDragEnd?: () => void;
  /** Keys the listing itself has no use for. */
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  children?: ReactNode;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const grid = isGridView(view);
  const tree = view === 'tree';
  const metrics = grid ? GRID_METRICS[view] : undefined;
  const pitch = metrics ? metrics.cellHeight : FILE_ROW_HEIGHT;
  const offset = grid ? GRID_PADDING : 2;
  const viewport = useViewport(scrollerRef, pitch, offset);
  const columns = metrics ? gridColumns(viewport.width, metrics.minCellWidth) : 1;
  const lineCount = Math.ceil(rows.length / columns);
  const visibleLines = Math.ceil(viewport.height / pitch) + 1;
  const { start, end } = windowRange(
    viewport.first * pitch,
    viewport.height,
    lineCount,
    pitch,
    grid ? OVERSCAN_GRID_LINES : OVERSCAN_ROWS,
  );

  /** The row the keyboard is on, which a click moves too. */
  const [cursorKey, setCursorKey] = useState<string>();
  const typed = useRef({ text: '', at: 0 });
  const indexByKey = useMemo(() => new Map(rows.map((row, index) => [row.key, index])), [rows]);
  const cursorIndex = cursorKey === undefined ? -1 : (indexByKey.get(cursorKey) ?? -1);

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: 0 });
    setCursorKey(undefined);
  }, [resetKey]);

  const reveal = (index: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const top = offset + Math.floor(index / columns) * pitch;
    if (top < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - offset);
    else if (top + pitch > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = top + pitch - scroller.clientHeight + offset;
    }
  };

  // The newest props, read by handlers that keep their identity.
  const latest = useRef({ onSelect, onOpen, clickAction, onToggle, onContextMenu, onRowPointerDown, onRowDragStart, onRowDragEnd });
  latest.current = { onSelect, onOpen, clickAction, onToggle, onContextMenu, onRowPointerDown, onRowDragStart, onRowDragEnd };
  /** The row the first click of a double-click was on. */
  const firstClick = useRef<string | undefined>(undefined);
  const handlers = useMemo<RowHandlers>(
    () => ({
      click: (row, event) => {
        setCursorKey(row.key);
        const gesture = sftpSelectGesture(event, IS_MAC);
        const { clickAction: actionFor, onSelect: select } = latest.current;
        if (event.detail <= 1) firstClick.current = row.path;
        if (!actionFor) {
          select(row.key, gesture);
          return;
        }
        const action = actionFor(row);
        const outcome = fileClickOutcome(event.detail, gesture, action !== undefined);
        if (outcome === 'ignore') return;
        select(row.key, gesture);
        if (outcome === 'open') action?.();
      },
      doubleClick: (row) => {
        const { clickAction: actionFor, onOpen: open } = latest.current;
        if (!actionFor || doubleClickOpensFile(isFolderEntry(row.entry), firstClick.current === row.path)) {
          open(row);
        }
      },
      toggle: (row) => latest.current.onToggle(row),
      contextMenu: (row, event) => {
        event.preventDefault();
        setCursorKey(row.key);
        latest.current.onContextMenu(row, event.clientX, event.clientY);
      },
      pointerDown: (row, event) => latest.current.onRowPointerDown?.(row, event),
      dragStart: (row, event) => latest.current.onRowDragStart(row, event),
      dragEnd: () => latest.current.onRowDragEnd?.(),
    }),
    [],
  );

  const moveTo = (index: number, extend: boolean) => {
    const row = rows[index];
    if (!row) return;
    setCursorKey(row.key);
    onSelect(row.key, extend ? 'extend' : 'only');
    reveal(index);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const modified = event.ctrlKey || event.metaKey || event.altKey;
    const current = rows[cursorIndex];
    if (!modified) {
      const next = movedCursor(cursorIndex, rows.length, event.key, columns, visibleLines - 1);
      if (next !== undefined) {
        event.preventDefault();
        moveTo(next, event.shiftKey);
        return;
      }
      if (event.key === 'Enter' && current) {
        event.preventDefault();
        onOpen(current);
        return;
      }
      if (tree && current && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        event.preventDefault();
        const folder = isFolderEntry(current.entry);
        if (event.key === 'ArrowRight') {
          if (folder && !current.expanded) onToggle(current);
          else if (folder && rows[cursorIndex + 1]?.depth === current.depth + 1) moveTo(cursorIndex + 1, false);
        } else if (folder && current.expanded) {
          onToggle(current);
        } else {
          // Out to the folder it is in.
          for (let index = cursorIndex - 1; index >= 0; index--) {
            if (rows[index]!.depth < current.depth) {
              moveTo(index, false);
              break;
            }
          }
        }
        return;
      }
      // A printable key finds the next name starting with what was typed.
      if (event.key.length === 1 && event.key !== ' ') {
        const now = performance.now();
        const fresh = now - typed.current.at > TYPE_AHEAD_RESET_MS;
        const text = fresh ? event.key : typed.current.text + event.key;
        typed.current = { text, at: now };
        const names = rows.map((row) => row.entry.name);
        // A new word starts after the cursor, so the same letter again walks on.
        const found = typeAheadIndex(names, text, fresh ? cursorIndex + 1 : Math.max(0, cursorIndex));
        if (found >= 0) {
          event.preventDefault();
          moveTo(found, false);
        }
        return;
      }
    }
    onKeyDown?.(event);
  };

  const scrollerSx = useMemo(
    () => (theme: Theme) => ({
      flex: 1,
      minHeight: 0,
      overflowY: 'auto',
      overflowX: 'hidden',
      position: 'relative',
      outline: 'none',
      '&:focus-visible': { boxShadow: `inset 0 0 0 2px ${alpha(theme.palette.primary.main, 0.55)}` },
      ...listingSx(theme, metrics),
    }),
    [metrics],
  );
  const firstRow = start * columns;
  const mounted = rows.slice(firstRow, end * columns);
  const cursorMounted = cursorIndex >= firstRow && cursorIndex < firstRow + mounted.length;
  const rowId = (index: number) => `${listId}-row-${index}`;

  return (
    <Box
      sx={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
      }}
    >
      {!grid && !error ? (
        <ColumnHeader sort={sort} gutter={viewport.gutter} tree={tree} onSortChange={onSortChange} />
      ) : null}
      {busy ? (
        <CircularProgress
          size={16}
          sx={{ position: 'absolute', zIndex: 2, top: grid ? 8 : 6, right: 12, pointerEvents: 'none' }}
        />
      ) : null}
      <Box
        ref={scrollerRef}
        data-file-listing
        data-view={view}
        // Focusable, so a click on a row brings the listing's keys along.
        tabIndex={0}
        role={tree ? 'tree' : 'listbox'}
        aria-label={label}
        aria-multiselectable
        aria-activedescendant={cursorMounted ? rowId(cursorIndex) : undefined}
        onKeyDown={handleKeyDown}
        onClick={(event) => {
          // Empty space around the rows clears the selection, as in a file manager.
          if (!(event.target as HTMLElement).closest('[data-file-row]')) onClear();
        }}
        sx={scrollerSx}
      >
        {error ? (
          <Typography variant="body2" color="error" sx={{ p: 2, overflowWrap: 'anywhere' }}>
            {error}
          </Typography>
        ) : rows.length === 0 ? (
          emptyLabel ? (
            <Stack spacing={0.5} sx={{ alignItems: 'center', py: 3, px: 2, textAlign: 'center' }}>
              <FolderOffOutlinedIcon sx={{ fontSize: 26, color: 'text.disabled' }} />
              <Typography variant="caption" color="textSecondary">
                {emptyLabel}
              </Typography>
            </Stack>
          ) : null
        ) : (
          <Box
            // As tall as every line, so the scrollbar is honest about the folder.
            sx={{ height: lineCount * pitch + offset * 2, boxSizing: 'border-box', pt: `${offset}px` }}
          >
            <Box
              // Not in sx: every scroll position would leave a CSS rule behind.
              style={{ transform: `translateY(${start * pitch}px)` }}
              sx={
                grid
                  ? {
                      display: 'grid',
                      gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                      px: `${GRID_PADDING - 2}px`,
                    }
                  : undefined
              }
            >
              {mounted.map((row, position) => {
                const index = firstRow + position;
                const common = {
                  id: rowId(index),
                  row,
                  selected: selected.has(row.key),
                  cursor: index === cursorIndex,
                  dropTarget: dropKey === row.key,
                  draggable: rowsDraggable(row),
                  handlers,
                };
                return grid ? (
                  <GridCell key={row.key} connId={connId} {...common} />
                ) : (
                  <ListRow key={row.key} tree={tree} {...common} />
                );
              })}
            </Box>
          </Box>
        )}
        {children}
      </Box>
    </Box>
  );
}
