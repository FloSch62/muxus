import { decomposeColor, type Theme } from '@mui/material/styles';

/**
 * A tab's color reaches its styles through this custom property, set in the
 * style attribute. The color comes from a host or a flag and may have been
 * imported, so it only ever stands where a color can stand.
 */
export const TAB_COLOR_VAR = '--tab-color';

/** Below this width the group header and its tabs scroll together so neither covers the other. */
export const STICKY_GROUP_WIDTH = 488;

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
