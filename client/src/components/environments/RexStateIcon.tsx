import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import type { RexTerminal } from '@muxus/shared';
import { rexMostUrgent } from '../../rex-sessions.js';

/**
 * What the programs of some terminals report, as one mark: a ring while one
 * works, filled as far as it says it is; amber when one waits for the user;
 * red when one failed; green otherwise. `stale` is for terminals read some
 * time ago: an outline, since nobody knows what they report now. `detached`
 * is for terminals that run without a tab of this window showing them: a
 * green outline where the mark would be plain green.
 */
export function RexStateIcon({
  terminals,
  stale = false,
  detached = false,
}: {
  terminals: readonly RexTerminal[];
  stale?: boolean;
  detached?: boolean;
}) {
  const status = stale ? undefined : rexMostUrgent(terminals);
  if (status?.state === 'working') {
    // The margin keeps the ring in the dot's place, so the names stay in one column.
    return (
      <CircularProgress
        size={10}
        thickness={6}
        aria-hidden
        {...(status.progress === undefined
          ? {}
          : { variant: 'determinate' as const, value: status.progress, enableTrackSlot: true })}
        sx={{ display: 'block', flexShrink: 0, m: '-1px' }}
      />
    );
  }
  return (
    <Box
      aria-hidden
      sx={(theme) => ({
        width: 8,
        height: 8,
        borderRadius: '50%',
        flexShrink: 0,
        ...(stale
          ? { border: `1.5px solid ${theme.palette.text.disabled}` }
          : detached && status?.state !== 'blocked' && status?.state !== 'error'
            ? { border: `1.5px solid ${theme.palette.success.main}` }
            : {
                bgcolor:
                  status?.state === 'blocked'
                    ? theme.palette.warning.main
                    : status?.state === 'error'
                      ? theme.palette.error.main
                      : theme.palette.success.main,
              }),
      })}
    />
  );
}
