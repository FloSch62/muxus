import type { SxProps, Theme } from '@mui/material/styles';
import { MAX_INDENT_DEPTH } from '../../host-tree.js';

/** One entry of an `sx` array: the object or callback form, never an array. */
type SxEntry = Exclude<SxProps<Theme>, readonly unknown[]>;

/** One line of text, tight enough that nesting still leaves rows on screen. */
export const TREE_ROW_HEIGHT = 26;
/** Vertical margin on each row; adjacent margins collapse into one gap. */
export const TREE_ROW_GAP = 1;
/**
 * Distance from one row's top to the next. Every tree row has exactly this
 * geometry: the host tree only mounts the rows near the viewport and sizes the
 * spacers for the rest from it.
 */
export const TREE_ROW_PITCH = TREE_ROW_HEIGHT + TREE_ROW_GAP;
export const TREE_INDENT_STEP = 18;
export const TREE_BASE_INSET = 8;
/** Padding after what ends a row. */
export const TREE_ROW_END = 4;
/**
 * Width of a folder's expand chevron plus the gap after it. Host rows have no
 * chevron and leave this much space instead, so a host's icon lines up with
 * the folder icons at its level and sits clearly inside its parent.
 */
export const TREE_CHEVRON_SLOT = 20;

/**
 * Label typography every row shares — hosts, folders and the fixed rows above
 * the tree all read from here so they cannot drift apart. The 450 weight and
 * slight negative tracking need the bundled variable Inter; a fallback font
 * just rounds them off.
 */
export const treeLabelSx = {
  fontSize: 13,
  fontWeight: 450,
  letterSpacing: -0.1,
  color: 'sidebarInk',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/** Where a row's content starts, clamped so deep trees keep a usable name column. */
export function indentPx(depth: number): number {
  return TREE_BASE_INSET + Math.min(depth, MAX_INDENT_DEPTH) * TREE_INDENT_STEP;
}

/**
 * Indent guides drawn as stacked gradients rather than nested elements: one
 * hairline per ancestor, plus a thicker line in the folder's colour for the
 * nearest coloured one. No extra DOM, and the lines stay pixel-aligned as the
 * sidebar resizes.
 *
 * `railLevel` is the guide that carries the colour, counted from the outside:
 * the innermost unless said otherwise. A row beneath a host names the level
 * of the host's folder, so the folder's line runs on past what the host lists.
 */
export function indentGuides(
  theme: Theme,
  depth: number,
  railColor: string | undefined,
  railLevel?: number,
):
  | {
      backgroundImage: string;
      backgroundRepeat: string;
      backgroundPosition: string;
      backgroundSize: string;
    }
  | undefined {
  const levels = Math.min(depth, MAX_INDENT_DEPTH);
  if (levels === 0) return undefined;
  const layers: string[] = [];
  const positions: string[] = [];
  const sizes: string[] = [];
  // The innermost guide marks this row's own parent, so it carries the colour.
  const coloured = Math.min(railLevel ?? levels - 1, levels - 1);
  for (let level = 0; level < levels; level++) {
    const rail = level === coloured && !!railColor;
    const color = rail ? railColor : theme.palette.divider;
    const width = rail ? 2 : 1;
    layers.push(`linear-gradient(${color}, ${color})`);
    positions.push(`${TREE_BASE_INSET + level * TREE_INDENT_STEP + 6}px 0`);
    // Position and size must stay separate properties: packing them into the
    // `x y / w h` shorthand makes the browser drop backgroundSize, and the
    // gradient then fills the entire row.
    sizes.push(`${width}px 100%`);
  }
  return {
    backgroundImage: layers.join(', '),
    backgroundRepeat: 'no-repeat',
    backgroundPosition: positions.join(', '),
    backgroundSize: sizes.join(', '),
  };
}

/**
 * Shared geometry for every row in the tree, whatever it holds. Returns the
 * callback form specifically so callers can put it first in an `sx` array.
 */
export function treeRowSx(depth: number, railColor: string | undefined, railLevel?: number): SxEntry {
  return (theme) => ({
    height: TREE_ROW_HEIGHT,
    my: `${TREE_ROW_GAP}px`,
    py: 0.25,
    pr: `${TREE_ROW_END}px`,
    pl: `${indentPx(depth)}px`,
    position: 'relative',
    userSelect: 'none',
    contentVisibility: 'auto',
    containIntrinsicSize: `0 ${TREE_ROW_HEIGHT}px`,
    // The dot that leads from a note to the mark behind it: a hovered row has its buttons in between.
    '&:hover .row-note-joint': { visibility: 'hidden' },
    ...indentGuides(theme, depth, railColor, railLevel),
  });
}
