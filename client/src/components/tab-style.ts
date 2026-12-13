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

/** The theme's hover tint laid over an opaque surface, as one opaque color. */
function hoverOn(theme: Theme, surface: string): string {
  const [red, green, blue, opacity = 1] = decomposeColor(theme.palette.action.hover).values;
  return `color-mix(in srgb, rgb(${red} ${green} ${blue}) ${Math.round(opacity * 1000) / 10}%, ${surface})`;
}

/**
 * The surface of a tab. A tab with a color wears it as a wash, deeper on the
 * active tab; a tab without one is the strip at rest and the sheet when
 * active. Two custom properties go with it for what is drawn on the tab:
 * `--tab-bg` is the surface as one opaque color, for the ring around a status
 * dot, and `--tab-ink` is the color as the icon and the active tab's line
 * show it.
 */
export function tabSurfaceSx(
  theme: Theme,
  { active, colored, grouped }: { active: boolean; colored: boolean; grouped: boolean },
) {
  const strip = theme.palette.sidebar;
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
  // The group header already carries the host color. Keep its tabs closer to the sheet.
  const { ink, ...standalone } = TINT[theme.palette.mode];
  const tint = grouped ? { rest: 5, hover: 11, active: 6 } : standalone;
  // A light surface takes the color as stored: the darker ink would grey it.
  const wash = theme.palette.mode === 'dark' ? 'var(--tab-ink)' : `var(${TAB_COLOR_VAR})`;
  const washed = (share: number, surface: string) => `color-mix(in oklab, ${wash} ${share}%, ${surface})`;
  return {
    '--tab-ink': `var(${TAB_COLOR_VAR})`,
    '@supports (color: oklch(from red l c h))': {
      '--tab-ink': `oklch(from var(${TAB_COLOR_VAR}) clamp(${ink}) c h)`,
    },
    '--tab-bg': active ? washed(tint.active, sheet) : washed(tint.rest, strip),
    backgroundColor: 'var(--tab-bg)',
    ...(active ? {} : { '&:hover': { '--tab-bg': washed(tint.hover, strip) } }),
  };
}
