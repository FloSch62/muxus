import type { ReactNode } from 'react';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

/** What a pane says while it has nothing to show, with what can be done about it beneath. */
export function PaneNotice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Stack useFlexGap sx={{ height: '100%', alignItems: 'center', justifyContent: 'center', gap: 1.5, p: 3 }}>
      <Typography variant="body2" color="textSecondary" sx={{ textAlign: 'center', overflowWrap: 'anywhere' }}>
        {children}
      </Typography>
      {action}
    </Stack>
  );
}
