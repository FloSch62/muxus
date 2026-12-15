import { alpha, decomposeColor, type Theme } from '@mui/material/styles';
import type { TabLabel } from '../state/tab-groups.js';

/**
 * A tab's color reaches its styles through this custom property, set in the
 * style attribute. The color comes from a host or a flag and may have been
 * imported, so it only ever stands where a color can stand.
 */
export const TAB_COLOR_VAR = '--tab-color';

/** Below this width the group header and its tabs scroll together so neither covers the other. */
export const STICKY_GROUP_WIDTH = 488;

/** The layout colour is separate from the user's tab flags and host colours. It draws a split's outline, never a surface. */
const LAYOUT_COLORS = {
  light: ['#365cce', '#047d70', '#9c4ab6', '#a3540c', '#b24067', '#137591', '#67751a', '#7051cd'],
  dark: ['#9bb7ff', '#58d5be', '#dd98ef', '#f4ab60', '#ff96b6', '#72cce9', '#b9ce65', '#b5a0ff'],
};

export function layoutAccent(theme: Theme, index: number) {
  const colors = LAYOUT_COLORS[theme.palette.mode];
  return colors[index % colors.length]!;
}

/**
 * A continuous, rounded tray joins adjacent members, and a member apart from
 * the others keeps the tray's outline. The outline is all a split adds: the
 * surface inside stays the tab's own, so a host's color reads the same in a
 * split as out of one.
 */
export function tileSurfaceSx(theme: Theme, label: TabLabel, active: boolean, flat: boolean) {
  const { tile, joinedLeft, joinedRight } = label;
  // A tab at rest stays distinct from the strip, in a tray or on its own.
  const surface = flat && !active
    ? { backgroundColor: `color-mix(in srgb, ${theme.palette.text.primary} 5%, var(--tab-bg))` }
    : {};
  if (!tile) return surface;
  const accent = layoutAccent(theme, tile.index);
  const left = flat && joinedLeft;
  const right = flat && joinedRight;
  const edge = `1px solid ${alpha(accent, tile.visible ? 0.42 : 0.25)}`;
  return {
    '--layout-accent': accent,
    ...(flat && { mr: right ? 0 : '6px' }),
    borderRadius: `${left ? 0 : 7}px ${right ? 0 : 7}px ${right ? 0 : 7}px ${left ? 0 : 7}px`,
    borderBlock: edge,
    borderLeft: left ? 0 : edge,
    borderRight: right ? 0 : edge,
    boxShadow: right ? `inset -1px 0 ${alpha(accent, 0.2)}` : 'none',
    ...surface,
  };
}

/** Link each heading and tab on hover, including the pane frame. */
export function tabLinksSx(labels: ReadonlyMap<string, TabLabel>) {
  const tabs: string[] = [];
  const panes: string[] = [];
  const layouts = new Set<string>();
  for (const { number, tile } of labels.values()) {
    if (!tile) continue;
    const members = `[data-muxus-layout="${tile.index}"]`;
    layouts.add(`&:has(${members}:is(:hover, :focus-visible)) [data-muxus-tab]${members}`);
    if (!tile.visible) continue;
    const peer = `[data-muxus-linked="${number}"]`;
    const hover = `&:has(${peer}:is(:hover, :focus-visible))`;
    tabs.push(`${hover} [data-muxus-tab]${peer}`);
    panes.push(`${hover} [data-pane-sheet]:has(${peer})`);
  }
  return {
    ...(layouts.size && { [[...layouts].join(', ')]: { borderColor: 'var(--layout-accent)' } }),
    ...(tabs.length && {
      [tabs.join(', ')]: { outline: '1px solid', outlineColor: 'primary.main', outlineOffset: '-1px' },
      [panes.join(', ')]: { borderColor: 'primary.main' },
    }),
  };
}

export function insertionLineSx(theme: Theme, edge: 'before' | 'after') {
  return {
    '&::before': {
      content: '""',
      position: 'absolute',
      [edge === 'before' ? 'left' : 'right']: 0,
      top: 3,
      bottom: 3,
      width: 2,
      borderRadius: '1px',
      bgcolor: theme.palette.primary.main,
      boxShadow: `0 0 8px ${alpha(theme.palette.primary.main, 0.4)}`,
      zIndex: 2,
      pointerEvents: 'none',
    },
  };
}

/**
 * How a color tints a tab, per theme. `ink` is the lightness band (OKLCH) a
 * color is moved into before it draws the icon and the active tab's line:
 * left as stored, a yellow vanishes on white and a deep purple on the dark
 * canvas. The others are the color's share of the tab's surface: at rest and
 * hovered over the strip, and on the active tab over the sheet.
 */
const TINT = {
  dark: { ink: '0.72, l, 0.86', rest: 15, hover: 22, active: 30 },
  light: { ink: '0.5, l, 0.64', rest: 17, hover: 24, active: 34 },
} as const;

/**
 * How much of its color a group lays under its label: at rest, and deeper for
 * the group in front. The tabs beside the label stay clear of it, so a host's
 * color is said once however many panes the group has.
 */
const GROUP_TINT = {
  dark: { rest: 10, current: 20 },
  light: { rest: 8, current: 14 },
} as const;

/** The color as an icon shows it, for a tab and for the group it belongs to. */
export function tabInkSx(theme: Theme) {
  const { ink } = TINT[theme.palette.mode];
  return {
    '--tab-ink': `var(${TAB_COLOR_VAR})`,
    '@supports (color: oklch(from red l c h))': {
      '--tab-ink': `oklch(from var(${TAB_COLOR_VAR}) clamp(${ink}) c h)`,
    },
  };
}

/** A translucent tint laid over an opaque surface, as one opaque color. */
function tintOn(tint: string, surface: string): string {
  const [red, green, blue, opacity = 1] = decomposeColor(tint).values;
  return `color-mix(in srgb, rgb(${red} ${green} ${blue}) ${Math.round(opacity * 1000) / 10}%, ${surface})`;
}

/** A light surface takes a color as stored: the darker ink would grey it. */
function washOn(theme: Theme, share: number, surface: string): string {
  const wash = theme.palette.mode === 'dark' ? 'var(--tab-ink)' : `var(${TAB_COLOR_VAR})`;
  return `color-mix(in oklab, ${wash} ${share}%, ${surface})`;
}

/**
 * The surface of a group in the strip, published as `--group-bg` for the tabs
 * inside it. It is opaque, because the group's label stays in place over the
 * tabs that scroll beneath it. It takes the theme's hover and selection tints,
 * so the accent color never comes to mean "current".
 *
 * A group with a color wears it as a wash under its label, published as
 * `--group-label-bg` and deeper for the group in front. While the group's tabs
 * are out, the label is one cell beside them; folded away, it is all there is
 * of the group and the wash is the whole of it.
 */
export function groupSurfaceSx(
  theme: Theme,
  { current, colored, expanded }: { current: boolean; colored: boolean; expanded: boolean },
) {
  const { hover, selected } = theme.palette.action;
  const surface = tintOn(current ? selected : hover, theme.palette.sidebar);
  if (!colored) return { '--group-bg': surface, backgroundColor: 'var(--group-bg)' };
  const tint = GROUP_TINT[theme.palette.mode];
  const wash = washOn(theme, current ? tint.current : tint.rest, surface);
  return {
    ...tabInkSx(theme),
    '--group-bg': expanded ? surface : wash,
    '--group-label-bg': wash,
    backgroundColor: 'var(--group-bg)',
  };
}

/**
 * The shared strip uses compact, raised tabs in both views. Without group
 * headers each tab carries its own tint, just as in an independent strip.
 * The status dot uses the opaque `--tab-bg` for its ring.
 */
export function tabSurfaceSx(
  theme: Theme,
  { active, colored, mode }: { active: boolean; colored: boolean; mode: 'grouped' | 'flat' | 'independent' },
) {
  const dark = theme.palette.mode === 'dark';
  const strip = theme.palette.sidebar;
  const sheet = theme.palette.background.default;
  const compact = mode !== 'independent' && {
    borderRadius: '7px',
    boxShadow: active ? `0 1px 3px rgba(0,0,0,${dark ? 0.28 : 0.1})` : undefined,
  };
  if (colored && mode !== 'grouped') {
    const tint = TINT[theme.palette.mode];
    return {
      ...compact,
      ...tabInkSx(theme),
      '--tab-bg': active ? washOn(theme, tint.active, sheet) : washOn(theme, tint.rest, strip),
      backgroundColor: 'var(--tab-bg)',
      ...(!active && { '&:hover': { '--tab-bg': washOn(theme, tint.hover, strip) } }),
    };
  }
  if (compact) {
    const surface = `var(--group-bg, ${strip})`;
    // Paper alone is too close to a dark group's surface to read as raised.
    const raised = dark
      ? `color-mix(in srgb, ${theme.palette.text.primary} 13%, ${theme.palette.background.paper})`
      : theme.palette.background.paper;
    return {
      ...compact,
      ...(colored && tabInkSx(theme)),
      '--tab-bg': active ? raised : surface,
      backgroundColor: 'var(--tab-bg)',
      ...(!active && { '&:hover': { '--tab-bg': tintOn(theme.palette.action.hover, surface) } }),
    };
  }
  if (active) return { '--tab-bg': sheet, backgroundColor: 'var(--tab-bg)' };
  // Let the strip's highlight show through when dragging a host over it.
  return {
    '--tab-bg': strip,
    backgroundColor: 'transparent',
    '&:hover': { '--tab-bg': tintOn(theme.palette.action.hover, strip), backgroundColor: 'var(--tab-bg)' },
  };
}
