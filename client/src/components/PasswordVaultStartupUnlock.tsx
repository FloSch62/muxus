import { useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useQueryClient } from '@tanstack/react-query';
import { unlockPasswordVault } from '../api/password-vault.js';

/** The prompt of the startup vault policy; it goes once the vault is unlocked. */
export function PasswordVaultStartupUnlock({ onDismiss }: { onDismiss: () => void }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const unlock = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await unlockPasswordVault(password);
      queryClient.setQueryData(['password-vault'], next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onDismiss}
      maxWidth="xs"
      fullWidth
    >
      <DialogTitle>Unlock password vault</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="textSecondary">
            Enter the master password once to use saved SSH passwords until
            Muxus exits.
          </Typography>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            label="Master password"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void unlock();
            }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onDismiss}>
          Not now
        </Button>
        <Button
          variant="contained"
          disabled={busy || password.length === 0}
          onClick={() => void unlock()}
        >
          {busy ? 'Unlocking…' : 'Unlock'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
