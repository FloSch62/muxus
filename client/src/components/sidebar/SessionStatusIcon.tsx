import type { ComponentType } from 'react';
import Box from '@mui/material/Box';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';
import CheckIcon from '@mui/icons-material/Check';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import ErrorOutlineOutlinedIcon from '@mui/icons-material/ErrorOutlineOutlined';
import HelpOutlinedIcon from '@mui/icons-material/HelpOutlined';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import LinkOffOutlinedIcon from '@mui/icons-material/LinkOffOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ShieldOutlinedIcon from '@mui/icons-material/ShieldOutlined';
import SyncIcon from '@mui/icons-material/Sync';
import TerminalIcon from '@mui/icons-material/Terminal';
import { statusTextColor } from '../../theme.js';
import { WorkingRing } from '../WorkingRing.js';
import type { SessionStatus } from './session-row-status.js';

const icons = {
  terminal: TerminalIcon,
  connecting: SyncIcon,
  offline: CloudOffOutlinedIcon,
  unlinked: LinkOffOutlinedIcon,
  clock: AccessTimeOutlinedIcon,
  permission: ShieldOutlinedIcon,
  question: HelpOutlinedIcon,
  auth: LockOutlinedIcon,
  waiting: HourglassEmptyIcon,
  done: CheckIcon,
  failed: ErrorOutlineOutlinedIcon,
};

export function sessionStatusColor(status: SessionStatus) {
  return status.color ? statusTextColor(status.color) : 'text.secondary';
}

/**
 * The icon stays visible when the row runs out of space for the label.
 * `open` stands for a session with nothing to report: what its tab shows,
 * where that is not a terminal.
 */
export function SessionStatusIcon({
  status,
  open = TerminalIcon,
}: {
  status: SessionStatus;
  open?: ComponentType<SvgIconProps>;
}) {
  const { icon, progress } = status;
  const Icon = icon === 'working' ? undefined : icon === 'terminal' ? open : icons[icon];
  return (
    <Box
      component="span"
      aria-hidden
      title={status.hint ?? status.label}
      sx={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: 14,
        height: 14,
        color: sessionStatusColor(status),
        ...(icon === 'connecting' && {
          '@media (prefers-reduced-motion: no-preference)': { animation: 'session-spin 1.4s linear infinite' },
          '@keyframes session-spin': { to: { transform: 'rotate(360deg)' } },
        }),
      }}
    >
      {Icon ? (
        <Icon sx={{ fontSize: 14 }} />
      ) : (
        <WorkingRing
          size={12}
          thickness={6}
          color="inherit"
          progress={progress}
          enableTrackSlot={progress !== undefined}
        />
      )}
    </Box>
  );
}
