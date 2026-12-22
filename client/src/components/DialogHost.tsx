import { useEffect, useRef, useState } from 'react';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import {
  useDialogStore,
  type DialogRequest,
  type TerminalCloseChoice,
  type UnsavedFileChoice,
} from '../state/dialogs.js';
import { useUiStore } from '../state/ui.js';
import { statusTextColor } from '../theme.js';

/** Mounted once in App to present the next pending question. */
export function DialogHost() {
  const request = useDialogStore((state) => state.queue[0]);
  const resolveHead = useDialogStore((state) => state.resolveHead);
  // Keyed by request id so each question starts from clean local state.
  return request ? (
    <RequestDialog key={request.id} request={request} onResolve={resolveHead} />
  ) : null;
}

function RequestDialog({
  request,
  onResolve,
}: {
  request: DialogRequest;
  onResolve: (value: boolean | string | null) => void;
}) {
  if (request.kind === 'terminal-close') {
    return <TerminalCloseBody request={request} onResolve={onResolve} />;
  }
  if (request.kind === 'unsaved-file') {
    return <UnsavedFileBody request={request} onResolve={onResolve} />;
  }
  return request.kind === 'confirm' ? (
    <ConfirmBody request={request} onResolve={onResolve} />
  ) : (
    <PromptBody request={request} onResolve={onResolve} />
  );
}

const closePaper = { width: 360, m: 1.5, p: 2.5, overflowWrap: 'anywhere' };
const closeActions = { p: 0, mt: 2.5, gap: 1, '& button': { minHeight: 32 } };

function TerminalCloseBody({
  request,
  onResolve,
}: {
  request: Extract<DialogRequest, { kind: 'terminal-close' }>;
  onResolve: (choice: TerminalCloseChoice) => void;
}) {
  const detachRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => detachRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Dialog
      open
      onClose={() => onResolve(null)}
      aria-describedby="terminal-close-session"
      slotProps={{ paper: { sx: closePaper } }}
    >
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <DialogTitle sx={{ p: 0, flex: 1, fontSize: 17 }}>Close “{request.title}”?</DialogTitle>
        <Tooltip title="Change default…">
          <IconButton
            size="small"
            aria-label="Change default…"
            sx={{ mr: -0.75, color: 'text.secondary' }}
            onClick={() => {
              onResolve(null);
              useUiStore.getState().openSettings({ section: 'rex' });
            }}
          >
            <SettingsOutlinedIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
      </Stack>
      <Typography id="terminal-close-session" variant="body2" color="textSecondary" sx={{ mt: 0.5 }}>
        {request.session}
      </Typography>
      <DialogActions disableSpacing sx={closeActions}>
        <Tooltip describeChild title="Stop this terminal’s programs for everyone">
          <Button
            color="error"
            sx={{ mr: 'auto', px: 1.25, color: statusTextColor('error'), bgcolor: 'action.hover' }}
            onClick={() => onResolve('end')}
          >
            End terminal
          </Button>
        </Tooltip>
        <Button color="inherit" onClick={() => onResolve(null)}>Cancel</Button>
        <Tooltip describeChild disableFocusListener title="Keep this terminal running">
          <Button ref={detachRef} disableElevation variant="contained" sx={{ px: 2 }} onClick={() => onResolve('detach')}>
            Detach
          </Button>
        </Tooltip>
      </DialogActions>
    </Dialog>
  );
}

function UnsavedFileBody({
  request,
  onResolve,
}: {
  request: Extract<DialogRequest, { kind: 'unsaved-file' }>;
  onResolve: (choice: UnsavedFileChoice) => void;
}) {
  const saveRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => saveRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <Dialog open onClose={() => onResolve(null)} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ overflowWrap: 'anywhere' }}>Save changes to {request.name}?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="textSecondary">
          This file has unsaved changes. Closing it without saving loses those edits.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button color="error" sx={{ mr: 'auto' }} onClick={() => onResolve('discard')}>
          Discard changes
        </Button>
        <Button onClick={() => onResolve(null)}>Cancel</Button>
        <Button ref={saveRef} variant="contained" onClick={() => onResolve('save')}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ConfirmBody({
  request,
  onResolve,
}: {
  request: Extract<DialogRequest, { kind: 'confirm' }>;
  onResolve: (value: boolean) => void;
}) {
  const [checked, setChecked] = useState(false);
  const enterRef = useRef<HTMLButtonElement>(null);

  // A confirmation is often reached from the keyboard, so the keyboard has to
  // be able to finish it: Enter commits, Escape keeps things as they are.
  useEffect(() => {
    const frame = requestAnimationFrame(() => enterRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const confirm = () => {
    if (checked) request.checkbox?.onChecked();
    onResolve(true);
  };

  const checkbox = request.checkbox && (
    <FormControlLabel
      sx={request.compact ? { mr: 'auto', color: 'text.secondary' } : { mt: 1 }}
      control={<Checkbox size="small" checked={checked} onChange={(event) => setChecked(event.target.checked)} />}
      label={<Typography variant="body2">{request.checkbox.label}</Typography>}
    />
  );
  const description = typeof request.description === 'string' ? (
    <Typography variant="body2" color="textSecondary">{request.description}</Typography>
  ) : request.description;
  const buttons = (
    <>
      <Button
        ref={request.enterCancels ? enterRef : undefined}
        color={request.compact ? 'inherit' : 'primary'}
        onClick={() => onResolve(false)}
      >
        {request.cancelLabel ?? 'Cancel'}
      </Button>
      <Button
        ref={request.enterCancels ? undefined : enterRef}
        variant="contained"
        disableElevation={request.compact}
        color={request.destructive ? 'error' : 'primary'}
        onClick={confirm}
      >
        {request.confirmLabel ?? 'Confirm'}
      </Button>
    </>
  );

  if (request.compact) {
    return (
      <Dialog open onClose={() => onResolve(false)} slotProps={{ paper: { sx: closePaper } }}>
        <DialogTitle sx={{ p: 0, mb: 0.5, fontSize: 17 }}>{request.title}</DialogTitle>
        {description}
        <DialogActions disableSpacing sx={{ ...closeActions, flexWrap: 'wrap' }}>
          {checkbox}
          <Stack direction="row" spacing={1}>{buttons}</Stack>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={() => onResolve(false)} maxWidth="xs" fullWidth>
      <DialogTitle>{request.title}</DialogTitle>
      {description || checkbox ? <DialogContent>{description}{checkbox}</DialogContent> : null}
      <DialogActions>{buttons}</DialogActions>
    </Dialog>
  );
}

function PromptBody({
  request,
  onResolve,
}: {
  request: Extract<DialogRequest, { kind: 'prompt' }>;
  onResolve: (value: string | null) => void;
}) {
  const [value, setValue] = useState(request.initialValue ?? '');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.select();
      if (request.initialSelection !== undefined) inputRef.current?.setSelectionRange(0, request.initialSelection);
    });
    return () => cancelAnimationFrame(frame);
  }, [request.initialSelection]);

  const entered = request.masked ? value : value.trim();
  const problem = entered ? (request.validate?.(entered) ?? null) : null;
  const submittable = (request.allowEmpty || !!entered) && !problem;
  const submit = () => {
    if (submittable) onResolve(entered);
  };

  return (
    <Dialog open onClose={() => onResolve(null)} maxWidth="xs" fullWidth>
      <DialogTitle>{request.title}</DialogTitle>
      <DialogContent>
        {request.description ? (
          <Typography variant="body2" color="textSecondary" sx={{ mb: 1.5 }}>
            {request.description}
          </Typography>
        ) : null}
        <TextField
          inputRef={inputRef}
          fullWidth
          label={request.label}
          placeholder={request.placeholder}
          type={request.masked ? 'password' : undefined}
          autoComplete={request.masked ? 'off' : undefined}
          value={value}
          error={!!problem}
          helperText={problem ?? ' '}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
          sx={{ mt: 0.5 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onResolve(null)}>Cancel</Button>
        <Button variant="contained" disabled={!submittable} onClick={submit}>
          {request.confirmLabel ?? 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
