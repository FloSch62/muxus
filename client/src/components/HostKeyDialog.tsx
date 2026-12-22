import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

export interface HostKeyRequest {
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  state: 'new' | 'mismatch';
  previous?: string;
  /** Set when this is an intermediate ProxyJump hop, not the final target. */
  hop?: string;
  /** Set for a jump host: the host the connection is for. */
  destination?: string;
}

const mono = { fontFamily: '"JetBrains Mono", monospace', fontSize: 12, overflowWrap: 'anywhere' } as const;

/** Trust-on-first-use host key confirmation; a changed key gets the scary path. */
export function HostKeyDialog({ request, onAnswer }: { request: HostKeyRequest | null; onAnswer: (accept: boolean) => void }) {
  if (!request) return null;
  const mismatch = request.state === 'mismatch';
  return (
    <Dialog open onClose={() => onAnswer(false)} maxWidth="sm" fullWidth>
      <DialogTitle>{mismatch ? 'Host key changed!' : 'Unknown host'}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 0.5 }}>
          {(request.hop || request.destination) && (
            <Alert severity="info" sx={{ py: 0 }}>
              This is the jump host “{request.hop ?? request.host}” on the way to {request.destination ?? 'your target'}.
            </Alert>
          )}
          {mismatch ? (
            <Alert severity="error">
              The identity of {request.host}:{request.port} has CHANGED. This can mean the server was reinstalled — or that the
              connection is being intercepted. Only continue if you can explain the change.
            </Alert>
          ) : (
            <Typography variant="body2">
              First connection to {request.host}:{request.port}. Verify the fingerprint before trusting it.
            </Typography>
          )}
          <Typography variant="body2" color="textSecondary">
            {request.keyType} key fingerprint:
          </Typography>
          <Typography sx={mono}>{request.fingerprint}</Typography>
          {request.previous && (
            <>
              <Typography variant="body2" color="textSecondary">
                Previously recorded fingerprint:
              </Typography>
              <Typography sx={mono}>{request.previous}</Typography>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onAnswer(false)}>Cancel</Button>
        {/* oxlint-disable jsx-a11y/no-autofocus -- New host confirmation is intentionally keyboard-defaulted. */}
        <Button
          variant="contained"
          color={mismatch ? 'error' : 'primary'}
          autoFocus={!mismatch}
          onClick={() => onAnswer(true)}
        >
          {mismatch ? 'Accept new key' : 'Trust host'}
        </Button>
        {/* oxlint-enable jsx-a11y/no-autofocus */}
      </DialogActions>
    </Dialog>
  );
}
