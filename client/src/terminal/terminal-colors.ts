import type { TerminalColors } from '@muxus/shared';

/** The parts of an xterm theme a host can be told. */
export interface ThemeColors {
  foreground?: string;
  background?: string;
  cursor?: string;
  black?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
  white?: string;
  brightBlack?: string;
  brightRed?: string;
  brightGreen?: string;
  brightYellow?: string;
  brightBlue?: string;
  brightMagenta?: string;
  brightCyan?: string;
  brightWhite?: string;
  extendedAnsi?: string[];
}

const ANSI_KEYS = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
] as const;

/** `#rgb`, `#rrggbb` or `#rrggbbaa` as `#rrggbb`; anything else is not a color a host can be told. */
export function hexColor(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const long = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(text);
  return long ? `#${long[1]}`.toLowerCase() : undefined;
}

/**
 * A theme as the colors a host is told: the default foreground, background
 * and cursor, and the palette entries the theme sets.
 */
export function themeColors(theme: ThemeColors): TerminalColors {
  const palette: Array<{ index: number; color: string }> = [];
  ANSI_KEYS.forEach((key, index) => {
    const color = hexColor(theme[key]);
    if (color) palette.push({ index, color });
  });
  (theme.extendedAnsi ?? []).slice(0, 240).forEach((value, offset) => {
    const color = hexColor(value);
    if (color) palette.push({ index: 16 + offset, color });
  });
  const colors: TerminalColors = {};
  const foreground = hexColor(theme.foreground);
  const background = hexColor(theme.background);
  const cursor = hexColor(theme.cursor);
  if (foreground) colors.foreground = foreground;
  if (background) colors.background = background;
  if (cursor) colors.cursor = cursor;
  if (palette.length > 0) colors.palette = palette;
  return colors;
}
