import CircularProgress, { type CircularProgressProps } from '@mui/material/CircularProgress';
import { inStep, inSteps } from '../lasting-animation.js';

/**
 * The ring of a program that works, filled as far as it says it is. Without
 * a progress it turns, and may do so for hours. Its arc keeps one length:
 * the page would have to paint a growing one anew for every frame.
 */
export function WorkingRing({
  progress,
  sx,
  ...ring
}: Omit<CircularProgressProps, 'variant' | 'value' | 'disableShrink' | 'ref'> & { progress?: number }) {
  if (progress !== undefined) return <CircularProgress {...ring} variant="determinate" value={progress} sx={sx} />;
  return (
    <CircularProgress
      {...ring}
      ref={inStep}
      disableShrink
      sx={[{ animationTimingFunction: inSteps(1400) }, ...(Array.isArray(sx) ? sx : [sx])]}
    />
  );
}
