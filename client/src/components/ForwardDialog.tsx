import { useId, type ReactNode, type Ref } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';

/** Shared frame for session forwards and persistent tunnels. */
export function ForwardDialog({
  title,
  description,
  onClose,
  contentRef,
  children,
  actions,
}: {
  title: string;
  description: string;
  onClose: () => void;
  contentRef: Ref<HTMLDivElement>;
  children: ReactNode;
  actions: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <Dialog
      open
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onClose={onClose}
      maxWidth={false}
      slotProps={{
        paper: { sx: { width: 720, m: 1.5, maxWidth: 'calc(100% - 24px)', maxHeight: 'calc(100% - 24px)' } },
      }}
    >
      <DialogTitle
        component="div"
        id={`${titleId}-header`}
        sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: { xs: 2, sm: 2.5 }, px: { xs: 2, sm: 3 } }}
      >
        <Box sx={{ flex: 1 }}>
          <Typography id={titleId} sx={{ overflowWrap: 'anywhere' }} component="h2" variant="h6">
            {title}
          </Typography>
          <Typography id={descriptionId} variant="body2" color="textSecondary" sx={{ display: 'block' }}>
            {description}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} size="small" sx={{ color: 'text.secondary' }}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent ref={contentRef} sx={{ px: { xs: 2, sm: 3 } }}>
        {children}
      </DialogContent>
      <DialogActions sx={{ px: { xs: 1.5, sm: 3 }, py: 2, borderTop: 1, borderColor: 'divider' }}>
        <Button color="inherit" onClick={onClose} sx={{ mr: 'auto', color: 'text.secondary' }}>
          Cancel
        </Button>
        {actions}
      </DialogActions>
    </Dialog>
  );
}
