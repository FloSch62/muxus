import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import { useFileTransfersStore } from '../state/file-transfers.js';
import { useLocalCopiesStore } from '../state/local-copies.js';
import { TransferProgress } from './TransferProgress.js';

/**
 * Progress of the transfers no file browser on screen shows: one whose tab is
 * not in front or was closed, and files dropped onto a terminal. They are in
 * the corner where uploads of locally opened files show. A file browser on the
 * same files reports the transfer itself.
 */
export function BackgroundTransferProgress() {
  const transfers = useFileTransfersStore((state) => state.transfers);
  const shown = useFileTransfersStore((state) => state.shown);
  // Sits above the card of a local copy being uploaded back.
  const besideLocalCopy = useLocalCopiesStore((state) => !!state.upload);
  const unseen = Object.values(transfers).filter((transfer) => !shown[transfer.slot]);
  if (unseen.length === 0) return null;
  return (
    <Stack
      spacing={1}
      aria-live="polite"
      sx={(theme) => ({
        position: 'fixed',
        left: 16,
        bottom: besideLocalCopy ? 104 : 16,
        zIndex: theme.zIndex.snackbar,
        width: 360,
        maxWidth: 'calc(100vw - 32px)',
      })}
    >
      {unseen.map((transfer) => (
        <Paper
          key={transfer.slot}
          elevation={6}
          aria-label="Transfer progress"
          sx={{ borderRadius: 1.5, bgcolor: 'background.paper' }}
        >
          <TransferProgress
            transfer={transfer}
            host={transfer.host}
            onCancel={transfer.cancel}
            sx={{ border: 0 }}
          />
        </Paper>
      ))}
    </Stack>
  );
}
