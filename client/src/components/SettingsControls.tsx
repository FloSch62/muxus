import Box from '@mui/material/Box';
import Slider from '@mui/material/Slider';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import type { PrefsState } from '../state/prefs.js';

type BooleanPreference = {
  [K in keyof PrefsState]-?: PrefsState[K] extends boolean ? K : never;
}[keyof PrefsState];

export function PreferenceSwitch({
  id,
  prefs,
  name,
  disabled,
}: {
  id: string;
  prefs: PrefsState;
  name: BooleanPreference;
  disabled?: boolean;
}) {
  return (
    <Switch
      id={id}
      size="small"
      disabled={disabled}
      checked={prefs[name]}
      onChange={(event) => prefs.set({ [name]: event.target.checked })}
    />
  );
}

/** Slider plus its current value, for the right-hand side of a row. */
export function RowSlider({
  label,
  value,
  display,
  min,
  max,
  step,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <>
      <Slider
        size="small"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(_event, next) => onChange(next as number)}
        sx={{ width: 180 }}
      />
      <Typography
        variant="body2"
        color={disabled ? 'textDisabled' : undefined}
        sx={{ width: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 550 }}
      >
        {display}
      </Typography>
    </>
  );
}

/** A native color well with the swatch framed like the other controls. */
export function ColorWell({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Box
      component="input"
      type="color"
      aria-label={label}
      value={value}
      onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
      sx={{
        width: 34,
        height: 28,
        p: 0.25,
        border: 1,
        borderColor: 'divider',
        borderRadius: 0.75,
        bgcolor: 'transparent',
        cursor: 'pointer',
      }}
    />
  );
}
