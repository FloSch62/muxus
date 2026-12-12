import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import FolderOffOutlinedIcon from '@mui/icons-material/FolderOffOutlined';
import type { FileSide } from '../../state/file-side.js';
import { FilePaneTitle } from './FilePaneTitle.js';

/** Stands in for the second side's files while their host is not connected. */
export function FileSideStatus({
  side,
  inSidebar,
  onChangeSource,
  onReconnect,
}: {
  side: FileSide;
  inSidebar: boolean;
  onChangeSource: (anchor: HTMLElement) => void;
  onReconnect: () => void;
}) {
  const connecting = side.status === 'connecting';
  return (
    <Box
      data-file-side-status={side.status}
      sx={{
        flex: '1 1 0',
        minWidth: 0,
        minHeight: 0,
        overflow: 'auto',
        bgcolor: inSidebar ? 'sidebar' : 'background.paper',
      }}
    >
      <FilePaneTitle label={side.label} local={false} onChangeSource={onChangeSource} />
      <Stack spacing={1.5} aria-live="polite" sx={{ alignItems: 'center', p: 3, pt: 5, textAlign: 'center' }}>
        {connecting ? (
          <CircularProgress size={28} />
        ) : (
          <FolderOffOutlinedIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
        )}
        <Typography variant="body2" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>
          {connecting ? `Connecting to ${side.label}…` : (side.message ?? 'Not connected.')}
        </Typography>
        {!connecting && side.profile ? (
          <Button size="small" variant="outlined" onClick={onReconnect}>
            Reconnect
          </Button>
        ) : null}
      </Stack>
    </Box>
  );
}
