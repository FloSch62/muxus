import type { MouseEvent, ReactNode } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { statusTextColor } from '../../theme.js';
import { TREE_CHEVRON_SLOT, treeLabelSx } from './tree-row-style.js';

/**
 * What the rows beneath a host and the rows that hold them share: the quiet
 * text after a name, the chevron that folds a row, and the buttons a row
 * only shows while it is hovered.
 */

/**
 * Said quietly after a name; the first thing to be cut short in a narrow
 * sidebar. It gives way so much faster than the name that the name does not
 * lose the pixel that would end it in an ellipsis while this still shows.
 */
export const rowDetailSx = {
  flex: '0 1000000 auto',
  minWidth: 0,
  fontSize: 11.5,
  letterSpacing: -0.1,
  color: 'text.secondary',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/** Narrower than this, what is left of a detail says nothing: it goes altogether. */
const DETAIL_MIN_WIDTH = 40;
const DETAIL_LINE = 18;

/**
 * The quiet text of a row, held to one line of the height the boxes below
 * clip to. Whatever is written in it shares a baseline along the row.
 */
export const rowNoteTextSx = {
  height: DETAIL_LINE,
  lineHeight: `${DETAIL_LINE}px`,
  fontSize: 11.5,
  letterSpacing: -0.1,
  color: 'text.secondary',
  whiteSpace: 'nowrap',
} as const;

/** The gap the rows keep between their parts. */
export const ROW_GAP = 6;

/**
 * What fills the row after its name, and is the first to give way. In a row
 * that leaves it no room for a word it is not cut down to a letter and an
 * ellipsis but left out: the text wraps onto a second line, which the box
 * does not show.
 */
export function RowFillingDetail({ children }: { children?: ReactNode }) {
  return (
    <Box
      component="span"
      sx={{
        flex: '1 1000 0px',
        minWidth: 0,
        // The gap before it is its own, and goes when it does.
        ml: `${-ROW_GAP}px`,
        height: DETAIL_LINE,
        display: 'flex',
        flexWrap: 'wrap',
        overflow: 'hidden',
        // Holds the first line, so the text has a second one to go to.
        '&::before': { content: '""', width: `${ROW_GAP}px`, height: DETAIL_LINE },
      }}
    >
      <Box
        component="span"
        sx={{
          ...rowNoteTextSx,
          flex: '1 1 0px',
          minWidth: DETAIL_MIN_WIDTH,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

/**
 * Notes at the end of the room a name leaves, each shown whole or not at all.
 * They are laid from the row's end, so the first is the last to go: one that
 * does not fit wraps onto a second line, which the box does not show, and
 * takes those after it along.
 */
export function RowEndNotes({ children }: { children?: ReactNode }) {
  return (
    <Box
      component="span"
      sx={{
        flex: '1 1000 0px',
        minWidth: 0,
        height: DETAIL_LINE,
        display: 'flex',
        flexDirection: 'row-reverse',
        flexWrap: 'wrap',
        overflow: 'hidden',
        // Holds the first line, so that even the first note has a second one to go to.
        '&::before': { content: '""', width: 0, height: DETAIL_LINE },
      }}
    >
      {children}
    </Box>
  );
}

/** One of a row's `RowEndNotes`. */
export function RowEndNote({ warning = false, children }: { warning?: boolean; children?: ReactNode }) {
  return (
    <Box
      component="span"
      sx={{
        ...rowNoteTextSx,
        flex: '0 0 auto',
        // Apart from the note before it; ahead of the first it is room the name is owed anyway.
        ml: 0.75,
        ...(warning && { color: statusTextColor('warning') }),
      }}
    >
      {children}
    </Box>
  );
}

/** Height of the line a row's name and what follows it are held to. */
const ROW_TEXT_LINE = 20;
/** How far a name is cut for the sake of what a program reports, before the report goes instead. */
const NAME_FLOOR = 84;

/**
 * Around a row's name and what a program reports. Too narrow for both, the
 * row first cuts its name, down to a width that still tells it from its
 * neighbours; narrower still the report goes, whole, and the name has the
 * row: it wraps onto a second line, which the box does not show. The icon
 * before the name still identifies the state.
 */
export const rowTextSx = {
  flex: '1 1 auto',
  minWidth: 0,
  height: ROW_TEXT_LINE,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: 0.75,
  overflow: 'hidden',
} as const;

/** In `rowTextSx`: the name with what is said quietly after it. */
export const rowLeadSx = {
  flex: `1 1 ${NAME_FLOOR}px`,
  minWidth: 0,
  height: ROW_TEXT_LINE,
  display: 'flex',
  alignItems: 'center',
  gap: 0.75,
} as const;

/** In `rowTextSx`: what a program reports, in a word or two. Never cut short. */
export const rowStatusSx = { ...rowNoteTextSx, flex: '0 0 auto' } as const;

/** The name of a row: the last thing to be cut short. */
export const rowNameSx = { ...treeLabelSx, flex: '0 1 auto', minWidth: 28 } as const;

/** A row's button that only shows while the row is hovered or the button has focus. */
const hoverActionSx = {
  flexShrink: 0,
  overflow: 'hidden',
  p: { xs: 0.125, md: 0 },
  width: { md: 0 },
  ml: { md: -0.75 },
  opacity: { xs: 1, md: 0 },
  transition: 'opacity 120ms ease',
} as const;

/** On the row: lets its `RowAction`s show while it is hovered. */
export const revealRowActionsSx = {
  '&:hover .row-action, & .row-action:focus-visible': { opacity: 1, width: 'auto', p: 0.125, ml: 0 },
} as const;

/** Width of the chevron itself; with the row's gap it fills the slot a folder's chevron takes. */
const CHEVRON_WIDTH = TREE_CHEVRON_SLOT - 6;

/**
 * The chevron of a row that lists something beneath it. With `onToggle` it is
 * a target of its own, for a row whose click does something else; `hidden`
 * keeps its place, so names stay in one column.
 */
export function RowChevron({
  open,
  hidden = false,
  label,
  onToggle,
}: {
  open: boolean;
  hidden?: boolean;
  /** What a click on it does, for assistive technology. */
  label?: string;
  onToggle?: () => void;
}) {
  return (
    <Box
      component="span"
      role={onToggle && !hidden ? 'button' : undefined}
      aria-label={onToggle && !hidden ? label : undefined}
      onClick={
        onToggle && !hidden
          ? (event: MouseEvent) => {
              event.stopPropagation();
              onToggle();
            }
          : undefined
      }
      onDoubleClick={onToggle && !hidden ? (event: MouseEvent) => event.stopPropagation() : undefined}
      sx={{
        width: CHEVRON_WIDTH,
        height: CHEVRON_WIDTH,
        display: 'flex',
        flexShrink: 0,
        borderRadius: 0.5,
        visibility: hidden ? 'hidden' : 'visible',
        ...(onToggle ? { '&:hover': { bgcolor: 'action.selected' } } : {}),
      }}
    >
      <ChevronRightIcon
        sx={{
          fontSize: 14,
          color: 'text.secondary',
          transition: 'transform 120ms ease',
          transform: open ? 'rotate(90deg)' : 'none',
        }}
      />
    </Box>
  );
}

export function RowAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Tooltip title={label} disableInteractive>
      <IconButton
        className="row-action"
        size="small"
        tabIndex={-1}
        aria-label={label}
        sx={hoverActionSx}
        onMouseDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onClick(event);
        }}
      >
        {children}
      </IconButton>
    </Tooltip>
  );
}

/** A line across an edge of the row: where what is being dragged would land. */
export function dropLineSx(edge: 'before' | 'after', left: number, right: number) {
  return {
    '&::after': {
      content: '""',
      position: 'absolute',
      left,
      right,
      [edge === 'before' ? 'top' : 'bottom']: -1,
      height: 2,
      borderRadius: 2,
      bgcolor: 'primary.main',
      zIndex: 2,
    },
  } as const;
}
