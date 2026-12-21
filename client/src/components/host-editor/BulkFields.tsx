import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { BulkFieldSummary, BulkHostField, BulkHostValues } from '../../host-bulk-edit.js';

/** Selected while hosts disagree: a hidden option, so any real choice is a change. */
const MIXED = '__mixed__';
export const MULTIPLE_VALUES = 'Multiple values';

/** Everything a control needs to show and change one field across the selection. */
export interface BulkFieldState<T> {
  /** The change, or the value every host shares; undefined while they disagree. */
  value: T | undefined;
  /** The hosts disagree and the user has not picked a value for all of them. */
  mixed: boolean;
  changed: boolean;
  /** Hosts the change actually alters. */
  count: number;
  summary: BulkFieldSummary<T>;
  set: (value: T) => void;
  reset: () => void;
}

export type BulkField = <F extends BulkHostField>(name: F) => BulkFieldState<BulkHostValues[F]>;

export function SectionIntro({ title, description }: { title: string; description: string }) {
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="textSecondary">
        {description}
      </Typography>
    </Box>
  );
}

/**
 * The line under a field saying what applying would do with it: nothing yet
 * while the hosts disagree, or how many hosts the change reaches.
 */
export function FieldStatus<T>({
  state,
  empty,
  inset = false,
}: {
  state: BulkFieldState<T>;
  /** Said when the change empties a text field, which removes the setting. */
  empty?: string;
  /** Line up with a text field's helper text. */
  inset?: boolean;
}) {
  const ml = inset ? 1.75 : 0;
  if (state.changed) {
    const cleared = empty && state.value === '';
    return (
      <Stack
        direction="row"
        sx={{ alignItems: 'center', flexWrap: 'wrap', columnGap: 1, mt: 0.5, ml, minHeight: 26 }}
      >
        <Typography variant="caption" color="primary">
          {cleared ? `${empty} ` : ''}
          {state.count === 0
            ? 'Every host already has this.'
            : `Changes ${state.count} host${state.count === 1 ? '' : 's'}.`}
        </Typography>
        <Button size="small" onClick={state.reset} sx={{ minWidth: 0, py: 0 }}>
          Undo
        </Button>
      </Stack>
    );
  }
  if (state.mixed) {
    return (
      <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mt: 0.5, ml }}>
        Multiple values — each host keeps its own.
      </Typography>
    );
  }
  return null;
}

/** The parts of a field a control reads and writes. */
type BulkControlState<T> = Pick<BulkFieldState<T>, 'value' | 'mixed' | 'set'>;

export function BulkSelect<T extends string>({
  label,
  state,
  options,
}: {
  label: string;
  state: BulkControlState<T>;
  options: ReadonlyArray<{ value: T; label: string }>;
}) {
  return (
    <TextField
      select
      fullWidth
      label={label}
      value={state.mixed ? MIXED : (state.value ?? '')}
      onChange={(event) => state.set(event.target.value as T)}
      slotProps={{
        inputLabel: { shrink: true },
        select: {
          displayEmpty: true,
          renderValue: (value) =>
            value === MIXED ? (
              <Box component="span" sx={{ color: 'text.secondary' }}>
                {MULTIPLE_VALUES}
              </Box>
            ) : (
              (options.find((option) => option.value === value)?.label ?? String(value))
            ),
        },
      }}
    >
      {state.mixed ? (
        <MenuItem value={MIXED} sx={{ display: 'none' }}>
          {MULTIPLE_VALUES}
        </MenuItem>
      ) : null}
      {options.map((option) => (
        <MenuItem key={option.value} value={option.value}>
          {option.label}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** A switch with a third, mixed state — which is why it is a checkbox here. */
export function BulkCheckbox({
  state,
  label,
  description,
}: {
  state: BulkControlState<boolean>;
  label: string;
  description: string;
}) {
  return (
    <FormControlLabel
      control={
        <Checkbox
          checked={!state.mixed && !!state.value}
          indeterminate={state.mixed}
          onChange={(event) => state.set(event.target.checked)}
        />
      }
      label={
        <Box sx={{ py: 0.25 }}>
          <Typography variant="body2">{label}</Typography>
          <Typography variant="caption" color="textSecondary">
            {description}
          </Typography>
        </Box>
      }
    />
  );
}

export function applicableCount(summary: BulkFieldSummary<unknown>): number {
  return summary.state === 'none' ? 0 : summary.count;
}

/**
 * A section's explanation, opened with "Applies to the 4 SSH hosts in the
 * selection." unless the section applies to every selected host.
 */
export function describe(count: number, total: number, noun: string, text: string): string {
  if (count === total) return text;
  return `Applies to the ${count} ${noun}${count === 1 ? '' : 's'} in the selection. ${text}`;
}
