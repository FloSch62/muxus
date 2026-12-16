import CircularProgress from '@mui/material/CircularProgress';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import StopIcon from '@mui/icons-material/Stop';
import type { WslDistribution } from '@muxus/shared';
import { useWslActionPending, useWslActions } from '../../local-shell-launchers.js';
import { RowAction } from './session-row-parts.js';

/**
 * Start or stop a WSL distribution from its row: a stopped one is started and
 * kept running, a running one is stopped after asking, and while either is
 * under way the row says so.
 */
export function WslRunAction({ distribution }: { distribution: Pick<WslDistribution, 'name' | 'running'> }) {
  const { start, stop } = useWslActions();
  const pending = useWslActionPending(distribution.name);
  if (pending) {
    return (
      <CircularProgress
        size={12}
        thickness={5}
        aria-label={`${distribution.running ? 'Stopping' : 'Starting'} ${distribution.name}`}
        sx={{ flexShrink: 0, mr: 0.5 }}
      />
    );
  }
  if (distribution.running === undefined) return null;
  return distribution.running ? (
    <RowAction label={`Stop ${distribution.name}`} onClick={() => stop(distribution.name)}>
      <StopIcon sx={{ fontSize: 15 }} />
    </RowAction>
  ) : (
    <RowAction
      label={`Start ${distribution.name} and keep it running`}
      onClick={() => start(distribution.name)}
    >
      <PlayArrowIcon sx={{ fontSize: 15 }} />
    </RowAction>
  );
}
