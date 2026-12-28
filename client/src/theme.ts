import type { ElementType } from 'react';
import { alpha, createTheme, type Theme } from '@mui/material/styles';
import type { AppTheme } from './appearance.js';
import { DEFAULT_SIDEBAR_WIDTH } from './sidebar-width.js';

declare module '@mui/material/styles' {
  /** The window is a canvas with sheets on it. `sidebar` is the canvas: the top
   *  bar, the rail, the tab strips, the status bar and the gutters between the
   *  sheets all share it, with no lines between them. `sidebarSheet` is what
   *  sits on it — the sidebar's panel and every pane — and equals
   *  background.default, so a view never has to know which of the two it is
   *  drawn on. `sidebarEdge` is the hairline around a sheet and around what
   *  grows out of one (a rail item, a tab): the divider as a solid color, so
   *  outlines that meet or cross never double up. `sidebarInk` is the label
   *  color for sidebar rows: in light mode it sits below text.primary because
   *  a panel of near-black rows reads as a slab of ink. */
  interface Palette {
    appThemeId: AppTheme['id'];
    sidebar: string;
    sidebarInk: string;
    sidebarSheet: string;
    sidebarEdge: string;
  }
  interface PaletteOptions {
    appThemeId?: AppTheme['id'];
    sidebar?: string;
    sidebarInk?: string;
    sidebarSheet?: string;
    sidebarEdge?: string;
  }
}

/**
 * Shared layout dimensions. Several of these are cross-file contracts:
 * anything that changes one side must keep the other in sync, so both sides
 * read the same token instead of repeating the number.
 */
export const layout = {
  /** TopBar toolbar height; the Electron titlebar overlay uses the same value. */
  topBarHeight: 52,
  /** Minimal draggable titlebar retained while focus mode hides application chrome. */
  focusTopBarHeight: 32,
  /** Session sidebar width. */
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  /** Tab strip height under the top bar. */
  tabStripHeight: 38,
  /** Themed scrollbar thickness. */
  scrollbarSize: 10,
} as const;

/**
 * A sheet's geometry, shared by the sidebar's panel and the panes: the gap
 * between a sheet and whatever is beside it, its corner radius, and the radius
 * of the concave corners where a rail item or a tab runs into its sheet.
 */
export const sheet = {
  gap: 6,
  radius: 10,
  fillet: 10,
} as const;

/**
 * In the sidebar's panel, "the canvas color" is the sheet's own: everything a
 * view paints in it — a sticky header, the ring around a status dot — then
 * matches the sheet it sits on. A pane keeps the canvas color for its strips:
 * the tab strip, and the toolbars under it.
 */
export function sheetTheme(outer: Theme): Theme {
  return { ...outer, palette: { ...outer.palette, sidebar: outer.palette.sidebarSheet } };
}

const modalBackdropAlpha = 0.5;

/** The rows of a menu, and the windows too low for their full height. */
const menuText = { fontSize: 13, fontWeight: 450, letterSpacing: -0.1 };
const shortWindow = '@media (max-height: 640px)';

/** Light uses brighter accents on controls and darker shades for small text. */
const lightTextColors = {
  primary: '#315be4',
  secondary: '#0b736b',
  success: '#157f3d',
  warning: '#8f6209',
  error: '#b91c1c',
  info: '#1d4ed8',
};

export const statusTextColor =
  (color: keyof typeof lightTextColors) =>
  (theme: Theme): string =>
    theme.palette.appThemeId === 'light' ? theme.palette[color].dark : theme.palette[color].main;

/**
 * The desktop window controls share the TopBar's background and ink, under
 * the same modal backdrops: one opacity (0..1) for each that is showing.
 */
export function titleBarColors(
  c: AppTheme,
  backdropOpacities: Iterable<number> = [],
): { color: string; symbolColor: string } {
  let light = 1;
  for (const opacity of backdropOpacities) light *= 1 - modalBackdropAlpha * opacity;
  return { color: dimmed(c.sidebar, light), symbolColor: dimmed(c.text, light) };
}

/** An opaque hex color under black backdrops that let this share of light through. */
function dimmed(hex: string, light: number): string {
  if (light >= 1) return hex;
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
  return `#${channels.map((channel) => Math.round(channel * light).toString(16).padStart(2, '0')).join('')}`;
}

function surfaceColors(c: AppTheme) {
  const dark = c.mode === 'dark';
  // The original Light and Dark themes use neutral overlays for selected rows.
  if (c.id === c.mode) {
    const ink = dark ? '#fff' : '#000';
    return {
      active: dark ? '#fff' : alpha(ink, 0.54),
      disabled: alpha(c.muted, dark ? 0.62 : 0.68),
      divider: alpha(ink, dark ? 0.1 : 0.09),
      hover: alpha(ink, dark ? 0.06 : 0.045),
      selected: alpha(ink, dark ? 0.1 : 0.07),
      selectedHover: alpha(ink, dark ? 0.14 : 0.1),
      scrollThumb: alpha(ink, 0.18),
      scrollThumbHover: alpha(ink, dark ? 0.32 : 0.34),
      tooltipBg: dark ? '#3d3d46' : '#2e2e34',
    };
  }
  return {
    active: c.muted,
    disabled: alpha(c.muted, dark ? 0.72 : 0.75),
    divider: alpha(c.text, dark ? 0.12 : 0.13),
    hover: alpha(c.text, dark ? 0.065 : 0.05),
    selected: alpha(c.primary, dark ? 0.15 : 0.1),
    selectedHover: alpha(c.primary, dark ? 0.21 : 0.15),
    scrollThumb: alpha(c.muted, 0.36),
    scrollThumbHover: alpha(c.muted, 0.56),
    tooltipBg: dark ? c.sidebarEdge : c.text,
  };
}

export function buildTheme(
  c: AppTheme,
  options: { backdropTransition?: ElementType; instantOverlays?: boolean } = {},
): Theme {
  // Desktop menus and dialogs open in place. Keep motion for progress indicators.
  const overlayDefaults = options.instantOverlays ? { transitionDuration: 0 } : {};
  const dark = c.mode === 'dark';
  const { active, disabled, divider, hover, selected, selectedHover, scrollThumb, scrollThumbHover, tooltipBg } =
    surfaceColors(c);
  const tone = (key: keyof typeof lightTextColors) =>
    c.id === 'light' ? { main: c[key], dark: lightTextColors[key] } : { main: c[key] };

  return createTheme({
    palette: {
      mode: c.mode,
      appThemeId: c.id,
      primary: { ...tone('primary'), contrastText: dark ? c.sidebar : c.paper },
      secondary: tone('secondary'),
      success: tone('success'),
      warning: tone('warning'),
      error: tone('error'),
      info: tone('info'),
      divider,
      sidebar: c.sidebar,
      sidebarInk: c.sidebarInk,
      sidebarSheet: c.sheet,
      sidebarEdge: c.sidebarEdge,
      background: { default: c.sheet, paper: c.paper },
      // `disabled` is used as the dimmest text tier; keying it off the
      // secondary hue keeps the two muted greys in the same family instead
      // of MUI's unrelated default.
      text: { primary: c.text, secondary: c.muted, disabled },
      // One hover and one selection tint for rows, rail items, tabs and
      // segmented controls, whichever surface they sit on.
      action: { active, hover, selected },
    },
    shape: { borderRadius: 8 },
    typography: {
      // Bundled variable font (see main.tsx) — variable weights make the
      // 550 emphasis tier real instead of snapping to 600.
      fontFamily: '"Inter Variable", "Inter", -apple-system, "Segoe UI", "Roboto", "Helvetica", "Arial", sans-serif',
      fontSize: 13,
      h5: { fontWeight: 600, letterSpacing: -0.2 },
      h6: { fontWeight: 600, letterSpacing: -0.2 },
      subtitle1: { fontWeight: 600 },
      subtitle2: { fontWeight: 600 },
      button: { fontWeight: 550 },
    },
    components: {
      // Every dialog and drawer fades its backdrop through this one slot.
      ...(options.backdropTransition
        ? { MuiBackdrop: { defaultProps: { slots: { transition: options.backdropTransition } } } }
        : {}),
      MuiCssBaseline: {
        defaultProps: { enableColorScheme: true },
        styleOverrides: {
          '*': {
            scrollbarWidth: 'thin',
            scrollbarColor: `${scrollThumb} transparent`,
          },
          '*::-webkit-scrollbar': { width: layout.scrollbarSize, height: layout.scrollbarSize },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
          '*::-webkit-scrollbar-thumb': {
            backgroundColor: scrollThumb,
            borderRadius: 8,
            border: '2px solid transparent',
            backgroundClip: 'content-box',
            '&:hover': { backgroundColor: scrollThumbHover },
          },
          '*::-webkit-scrollbar-corner': { background: 'transparent' },
          '::selection': { backgroundColor: alpha(c.primary, 0.3) },
        },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0 },
        styleOverrides: { root: { backgroundColor: c.sidebar } },
      },
      MuiPaper: {
        defaultProps: { elevation: 0 },
        styleOverrides: { root: { backgroundImage: 'none' } },
      },
      MuiButton: {
        defaultProps: { size: 'small' },
        styleOverrides: { root: { textTransform: 'none', borderRadius: 7 } },
      },
      MuiToggleButton: {
        styleOverrides: { root: { textTransform: 'none', fontWeight: 550 } },
      },
      MuiTextField: { defaultProps: { size: 'small' } },
      // Typed text is literal. Both bundled fonts would otherwise draw "<=" as
      // "≤" and "=>" as "⇒" in a regex, path or command; the input inherits this.
      MuiInputBase: { styleOverrides: { root: { fontVariantLigatures: 'none' } } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 8,
            '& .MuiOutlinedInput-notchedOutline': { borderColor: divider },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: alpha(c.primary, 0.5) },
          },
        },
      },
      MuiChip: {
        defaultProps: { size: 'small' },
        styleOverrides: { root: { fontWeight: 500 } },
      },
      MuiTooltip: {
        // The pointer passes through a tooltip. One that could be moved onto
        // would stay open over the control below and take its clicks. A few hold
        // text found nowhere else, such as an error: those say
        // disableInteractive={false}, so that it can be selected.
        defaultProps: { arrow: true, disableInteractive: true },
        styleOverrides: {
          tooltip: { backgroundColor: tooltipBg, fontSize: 12, padding: '6px 10px', borderRadius: 6 },
          arrow: { color: tooltipBg },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: { borderRadius: 10, borderColor: divider },
        },
      },
      MuiPopover: { defaultProps: overlayDefaults },
      MuiMenu: {
        defaultProps: overlayDefaults,
        styleOverrides: {
          paper: {
            borderRadius: 10,
            border: `1px solid ${divider}`,
            boxShadow: dark ? '0 8px 28px rgba(0, 0, 0, 0.5)' : '0 8px 28px rgba(0, 0, 0, 0.12)',
          },
        },
      },
      // One size for every menu and its submenus. The list of a select field has
      // the role of a list box and keeps the size of its field.
      MuiList: {
        styleOverrides: {
          root: ({ ownerState }) =>
            ownerState.role === 'menu' && {
              padding: 5,
              '&& .MuiDivider-root': { margin: '5px 8px' },
              '& .MuiListSubheader-root': { paddingLeft: 10, paddingRight: 10 },
              [shortWindow]: { '&& .MuiDivider-root': { margin: '3px 8px' } },
            },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: ({ ownerState }) =>
            ownerState.role !== 'option' && {
              // Material's own height sits in the same media query and would win over a plain one.
              '@media (min-width:600px)': { minHeight: 32 },
              padding: '4px 10px',
              borderRadius: 6,
              ...menuText,
              '& .MuiListItemIcon-root': { minWidth: 28, '& svg': { fontSize: 17 } },
              '& .MuiListItemText-primary': menuText,
              '&.Mui-focusVisible, &[aria-expanded="true"]': { backgroundColor: selected },
              [shortWindow]: { minHeight: 28, paddingTop: 2, paddingBottom: 2 },
            },
        },
      },
      MuiAutocomplete: {
        styleOverrides: {
          paper: {
            borderRadius: 10,
            border: `1px solid ${divider}`,
            boxShadow: dark ? '0 8px 28px rgba(0, 0, 0, 0.5)' : '0 8px 28px rgba(0, 0, 0, 0.12)',
          },
        },
      },
      MuiDialog: {
        defaultProps: overlayDefaults,
        styleOverrides: {
          paper: {
            borderRadius: 12,
            border: `1px solid ${divider}`,
          },
        },
      },
      MuiDialogContent: {
        styleOverrides: {
          root: {
            // The content is a scroll box, so it clips whatever pokes out of
            // it — including the floating label of a field at the very top,
            // which sits ~9px above its input. MUI drops the top padding when
            // the content follows a title; take it back as padding and hand it
            // straight back as margin, so the labels survive and nothing moves.
            '.MuiDialogTitle-root + &:not(.MuiDialogContent-dividers)': {
              paddingTop: 12,
              marginTop: -12,
            },
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 550,
            minHeight: 40,
            color: c.muted,
            '&.Mui-selected': { color: c.text },
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: { minHeight: 40 },
          indicator: { height: 2, borderRadius: '2px 2px 0 0', backgroundColor: c.text },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            margin: '1px 6px',
            '&:hover': { backgroundColor: hover },
            '&.Mui-selected': {
              backgroundColor: selected,
              '&:hover': { backgroundColor: selectedHover },
              '& .MuiListItemText-primary': { fontWeight: 600, color: c.text },
              '& .MuiListItemIcon-root': { color: c.text },
            },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: { borderBottomColor: divider },
          head: {
            fontWeight: 550,
            fontSize: 12,
            color: c.muted,
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 3, backgroundColor: alpha(c.muted, 0.15) },
        },
      },
      MuiAlert: {
        styleOverrides: { root: { borderRadius: 8 } },
      },
    },
  });
}
