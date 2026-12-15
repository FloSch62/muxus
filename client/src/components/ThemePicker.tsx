import Box from '@mui/material/Box';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import { ALL_APP_THEMES, themeForMode, themeLabel, themePreference, type AppTheme } from '../appearance.js';
import { useCustomTerminalSchemes, type PrefsState } from '../state/prefs.js';
import { terminalScheme, themeWithColorOverrides, type TerminalScheme } from '../terminal/palette.js';

/** System remembers one choice in each mode. In a fixed mode, picking any
 * preview switches straight to that theme, including across modes. */
export function ThemePicker({ prefs }: { prefs: PrefsState }) {
  const customSchemes = useCustomTerminalSchemes();
  const system = prefs.themeMode === 'os';
  return (
    <Box
      component="fieldset"
      aria-label="Window themes"
      sx={{ m: 0, mt: 1.75, p: 0, border: 0, minWidth: 0, containerType: 'inline-size' }}
    >
      <Box
        sx={{
          display: 'grid',
          gap: 1,
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          '@container (min-width: 464px)': { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
          '@container (min-width: 548px)': { gap: 1.5 },
          '@container (max-width: 223px)': { gridTemplateColumns: '1fr' },
        }}
      >
        {ALL_APP_THEMES.map((theme) => {
          const light = theme.mode === 'light';
          const Icon = light ? LightModeOutlinedIcon : DarkModeOutlinedIcon;
          const checked =
            (system || prefs.themeMode === theme.mode) && themeForMode(prefs, theme.mode) === theme;
          const pinned = light ? prefs.lightTerminalScheme : prefs.darkTerminalScheme;
          const scheme = terminalScheme(pinned || theme.terminalScheme, customSchemes);
          return (
            <Box
              component="label"
              key={theme.id}
              sx={{
                position: 'relative',
                cursor: 'pointer',
                minWidth: 0,
                borderRadius: 1.25,
                border: 1,
                borderColor: checked ? 'primary.main' : 'divider',
                outline: checked ? '1px solid' : undefined,
                outlineColor: 'primary.main',
                overflow: 'hidden',
                bgcolor: checked ? 'action.selected' : 'background.paper',
                '&:hover': { borderColor: 'primary.main' },
                '&:has(:focus-visible)': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 3 },
              }}
            >
              <input
                type="radio"
                name={system ? `${theme.mode}-theme` : 'window-theme'}
                value={theme.id}
                aria-label={themeLabel(theme)}
                style={{
                  position: 'absolute', inset: 0, width: '100%', height: '100%',
                  margin: 0, opacity: 0, cursor: 'pointer',
                }}
                checked={checked}
                onChange={() => prefs.set({ themeMode: system ? 'os' : theme.mode, ...themePreference(theme) })}
              />
              <ThemePreview
                theme={theme}
                terminal={themeWithColorOverrides(scheme.theme, prefs.fontColor, prefs.backgroundColor)}
              />
              <Box
                component="span"
                sx={{
                  display: 'flex', alignItems: 'center', gap: 0.75, px: 1.25, height: 34,
                  borderTop: 1, borderColor: 'divider', fontWeight: checked ? 650 : 550,
                  fontSize: 13, color: 'text.primary',
                  '@container (max-width: 547px)': { px: 0.75, gap: 0.5 },
                }}
              >
                <Icon sx={{ fontSize: 16, color: checked ? 'primary.main' : 'text.secondary' }} />
                {theme.name}
                {checked && <CheckCircleIcon color="primary" sx={{ ml: 'auto', fontSize: 16 }} />}
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/** Include the user's terminal color overrides, just like a new session. */
function ThemePreview({ theme: c, terminal: t }: { theme: AppTheme; terminal: TerminalScheme['theme'] }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 164 86" style={{ display: 'block', width: '100%' }}>
      <rect width="164" height="86" fill={c.sidebar} />
      <rect x="7" y="6" width="6" height="6" rx="1.5" fill={c.primary} />
      <path d="M18 9h19 M142 9h1 M149 9h1 M156 9h1" stroke={c.muted} strokeWidth="3" strokeLinecap="round" />
      <rect x="14" y="18" width="43" height="62" rx="4" fill={c.sheet} stroke={c.sidebarEdge} />
      <rect x="19" y="23" width="33" height="6" rx="2" fill="none" stroke={c.sidebarEdge} />
      <rect x="17" y="41" width="37" height="10" rx="2" fill={c.primary} opacity=".2" />
      <g strokeWidth="3" strokeLinecap="round">
        <path d="M7 23h1 M22 46h1 M28 46h18" stroke={c.primary} />
        <path d="M7 33h1 M7 43h1 M7 74h1 M21 36h18 M24 56h24 M24 65h15" stroke={c.muted} opacity=".55" />
      </g>
      <rect x="62" y="18" width="40" height="9" rx="3" fill={c.primary} />
      <rect x="62" y="30" width="96" height="50" rx="4" fill={t.background} stroke={c.sidebarEdge} />
      <g strokeWidth="3" strokeLinecap="round">
        <path d="M71 40h16 M71 70h16" stroke={t.green} />
        <path d="M93 40h19 M71 55h21 M98 55h34" stroke={t.foreground} opacity=".8" />
        <path d="M71 48h33" stroke={t.brightBlue} />
        <path d="M110 48h17" stroke={t.magenta} />
        <path d="M133 48h11" stroke={t.yellow} />
      </g>
      <rect x="92" y="67" width="4" height="6" fill={t.cursor} />
    </svg>
  );
}
