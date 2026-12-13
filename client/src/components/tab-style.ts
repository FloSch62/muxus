import { decomposeColor, type Theme } from '@mui/material/styles';

/**
 * A tab's color reaches its styles through this custom property, set in the
 * style attribute. The color comes from a host or a flag and may have been
 * imported, so it only ever stands where a color can stand.
 */
export const TAB_COLOR_VAR = '--tab-color';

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

/** Keep the same host and flag colors legible on a group and on its tabs. */
export function tabInkSx(theme: Theme) {
  const { ink } = TINT[theme.palette.mode];
  return {
    '--tab-ink': `var(${TAB_COLOR_VAR})`,
    '@supports (color: oklch(from red l c h))': {
      '--tab-ink': `oklch(from var(${TAB_COLOR_VAR}) clamp(${ink}) c h)`,
    },
  };
}

/** The theme's hover tint laid over an opaque surface, as one opaque color. */
function hoverOn(theme: Theme, surface: string): string {
  const [red, green, blue, opacity = 1] = decomposeColor(theme.palette.action.hover).values;
  return `color-mix(in srgb, rgb(${red} ${green} ${blue}) ${Math.round(opacity * 1000) / 10}%, ${surface})`;
}

/**
 * Members share the group's tint, with the selected tab raised above it.
 * Independent tabs carry their own wash and underline. The status dot uses
 * the opaque `--tab-bg` for its ring on both surfaces.
 */
export function tabSurfaceSx(
  theme: Theme,
  { active, colored, grouped }: { active: boolean; colored: boolean; grouped: boolean },
) {
  const strip = grouped ? `var(--group-bg, ${theme.palette.sidebar})` : theme.palette.sidebar;
  if (grouped) {
    const dark = theme.palette.mode === 'dark';
    const selected = dark
      ? `color-mix(in srgb, ${theme.palette.text.primary} 13%, ${theme.palette.background.paper})`
      : theme.palette.background.paper;
    return {
      ...(colored && tabInkSx(theme)),
      '--tab-bg': active ? selected : strip,
      backgroundColor: 'var(--tab-bg)',
      borderRadius: '5px',
      boxShadow: active ? `0 1px 3px rgba(0,0,0,${dark ? 0.28 : 0.1})` : undefined,
      ...(!active && { '&:hover': { '--tab-bg': hoverOn(theme, strip) } }),
    };
  }
  const sheet = theme.palette.background.default;
  if (!colored) {
    if (active) return { '--tab-bg': sheet, backgroundColor: 'var(--tab-bg)' };
    // Transparent at rest, so the strip's own highlight (a host dragged over
    // it) shows through the tabs.
    return {
      '--tab-bg': strip,
      backgroundColor: 'transparent',
      '&:hover': { '--tab-bg': hoverOn(theme, strip), backgroundColor: 'var(--tab-bg)' },
    };
  }
  const tint = TINT[theme.palette.mode];
  // A light surface takes the color as stored: the darker ink would grey it.
  const wash = theme.palette.mode === 'dark' ? 'var(--tab-ink)' : `var(${TAB_COLOR_VAR})`;
  const washed = (share: number, surface: string) => `color-mix(in oklab, ${wash} ${share}%, ${surface})`;
  return {
    ...tabInkSx(theme),
    '--tab-bg': active ? washed(tint.active, sheet) : washed(tint.rest, strip),
    backgroundColor: 'var(--tab-bg)',
    ...(active ? {} : { '&:hover': { '--tab-bg': washed(tint.hover, strip) } }),
  };
}
