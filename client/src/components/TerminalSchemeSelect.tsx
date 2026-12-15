import Box from '@mui/material/Box';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import ListSubheader from '@mui/material/ListSubheader';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { AppTheme } from '../appearance.js';
import { useCustomTerminalSchemes } from '../state/prefs.js';
import {
  TERMINAL_SCHEMES,
  terminalScheme,
  type TerminalScheme,
} from '../terminal/palette.js';

const LIGHT_SCHEMES = {
  label: 'Light schemes',
  schemes: TERMINAL_SCHEMES.filter((scheme) => scheme.light),
};
const DARK_SCHEMES = {
  label: 'Dark schemes',
  schemes: TERMINAL_SCHEMES.filter((scheme) => !scheme.light),
};

/** Every scheme on offer: the user's own first, then the built-ins, `firstMode` leading. */
export function terminalSchemeGroups(
  customSchemes: readonly TerminalScheme[],
  firstMode: 'light' | 'dark' = 'light',
): ReadonlyArray<{ label: string; schemes: readonly TerminalScheme[] }> {
  const builtin =
    firstMode === 'dark' ? [DARK_SCHEMES, LIGHT_SCHEMES] : [LIGHT_SCHEMES, DARK_SCHEMES];
  return customSchemes.length > 0
    ? [{ label: 'Custom schemes', schemes: customSchemes }, ...builtin]
    : builtin;
}

const SCHEME_SWATCH_COLORS = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const;

/**
 * Selected while hosts disagree. A real, hidden option rather than an empty
 * value, so picking "inherit" from it is still a change the Select reports.
 */
const MIXED_VALUE = '__mixed__';

/** Shared scheme picker for global preferences and per-host overrides. */
export function TerminalSchemeSelect({
  id,
  label,
  value,
  inheritLabel,
  matchTheme,
  hideLabel = false,
  mixed = false,
  firstMode,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  inheritLabel?: string;
  /** In the global pickers, an empty value uses this theme's terminal scheme. */
  matchTheme?: AppTheme;
  /** No floating label: a settings row labels the picker; `label` stays its accessible name. */
  hideLabel?: boolean;
  /** Several hosts with different schemes: shows "Multiple values" until one is picked. */
  mixed?: boolean;
  /** Which built-in group leads the menu, for a picker dedicated to one mode. */
  firstMode?: 'light' | 'dark';
  onChange: (value: string) => void;
}) {
  const labelId = `${id}-label`;
  const customSchemes = useCustomTerminalSchemes();
  const inherit = matchTheme ? (
    <SchemeLabel scheme={terminalScheme(matchTheme.terminalScheme)} label={`Match ${matchTheme.name}`} />
  ) : inheritLabel ? (
    <Typography variant="body2" color="textSecondary">{inheritLabel}</Typography>
  ) : null;
  return (
    <FormControl fullWidth>
      {hideLabel ? null : (
        <InputLabel id={labelId} shrink={inherit || mixed ? true : undefined}>{label}</InputLabel>
      )}
      <Select
        id={id}
        labelId={hideLabel ? undefined : labelId}
        value={mixed ? MIXED_VALUE : value}
        label={hideLabel ? undefined : label}
        inputProps={hideLabel ? { 'aria-label': label } : undefined}
        displayEmpty={Boolean(inherit)}
        onChange={(event) => onChange(event.target.value)}
        renderValue={(schemeId) =>
          schemeId === MIXED_VALUE ? (
            <Typography variant="body2" color="textSecondary">
              Multiple values
            </Typography>
          ) : !schemeId && inherit ? (
            inherit
          ) : (
            <SchemeLabel scheme={terminalScheme(schemeId, customSchemes)} showMode />
          )
        }
        MenuProps={{ slotProps: { paper: { sx: { maxHeight: 390 } } } }}
      >
        {mixed ? (
          <MenuItem value={MIXED_VALUE} sx={{ display: 'none' }}>
            Multiple values
          </MenuItem>
        ) : null}
        {inherit ? <MenuItem value="">{inherit}</MenuItem> : null}
        {terminalSchemeGroups(customSchemes, firstMode).flatMap((group) => [
          <ListSubheader key={group.label}>{group.label}</ListSubheader>,
          ...group.schemes.map((scheme) => (
            <MenuItem key={scheme.id} value={scheme.id}>
              <SchemeLabel scheme={scheme} />
            </MenuItem>
          )),
        ])}
      </Select>
    </FormControl>
  );
}

/** Compact terminal preview used by both the closed selector and its menu. */
export function SchemeLabel({
  scheme,
  label = scheme.name,
  showMode = false,
}: {
  scheme: TerminalScheme;
  label?: string;
  showMode?: boolean;
}) {
  const theme = scheme.theme;
  return (
    <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', width: '100%', minWidth: 0 }}>
      <Box
        aria-hidden
        sx={{
          width: 60,
          height: 28,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '3px',
          bgcolor: theme.background,
          border: 1,
          borderColor: scheme.light ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.14)',
          borderRadius: 0.75,
        }}
      >
        {SCHEME_SWATCH_COLORS.map((color) => (
          <Box
            key={color}
            sx={{ width: 5, height: 12, borderRadius: '2px', bgcolor: theme[color] }}
          />
        ))}
      </Box>
      <Typography variant="body2" noWrap sx={{ fontWeight: 500 }}>
        {label}
      </Typography>
      {showMode ? (
        <Typography variant="caption" color="textSecondary" sx={{ ml: 'auto !important', pr: 0.5 }}>
          {scheme.light ? 'Light' : 'Dark'}
        </Typography>
      ) : null}
    </Stack>
  );
}
