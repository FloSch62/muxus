import Box from '@mui/material/Box';
import { alpha, type Theme } from '@mui/material/styles';
import type { SxProps } from '@mui/material/styles';
import { meterLevel } from '../host-stats.js';
import { statusTextColor } from '../theme.js';

/** A meter is neutral until usage gets high: then amber, then red. */
function meterColor(fraction: number) {
  const level = meterLevel(fraction);
  return (theme: Theme) =>
    level === 'critical'
      ? statusTextColor('error')(theme)
      : level === 'warning'
        ? statusTextColor('warning')(theme)
        : alpha(theme.palette.text.secondary, 0.75);
}

/** A small usage bar, as the status bar, the host monitor and a host's statistics pane draw it. */
export function UsageMeter({ fraction, sx }: { fraction: number; sx?: SxProps<Theme> }) {
  const clamped = Math.min(1, Math.max(0, fraction));
  return (
    <Box
      aria-hidden
      sx={[
        {
          width: 32,
          height: 4,
          borderRadius: 2,
          overflow: 'hidden',
          flexShrink: 0,
          bgcolor: (theme) => alpha(theme.palette.text.secondary, 0.2),
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <Box
        // Not in sx: each value would leave a CSS rule behind for as long as the window is open.
        style={{ transform: `scaleX(${clamped})` }}
        sx={{
          height: '100%',
          transformOrigin: 'left',
          bgcolor: meterColor(clamped),
          transition: 'transform 300ms ease-out',
        }}
      />
    </Box>
  );
}
