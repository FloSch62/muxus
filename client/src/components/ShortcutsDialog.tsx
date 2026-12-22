import { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import ReplayOutlinedIcon from '@mui/icons-material/ReplayOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { useUiStore } from '../state/ui.js';
import { ShortcutSheet, useShortcutEditor } from './ShortcutEditor.js';

/**
 * The shortcut sheet over the window: the same editor as Settings → Keyboard,
 * one keystroke away from wherever you are.
 */
export function ShortcutsDialog() {
  const open = useUiStore((state) => state.shortcutsOpen);
  const setOpen = useUiStore((state) => state.setShortcutsOpen);
  const [query, setQuery] = useState('');
  const editor = useShortcutEditor(query);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const close = () => {
    editor.stopRecording();
    setOpen(false);
  };

  return (
    <Dialog open={open} onClose={close} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 1 }}>
        <KeyboardOutlinedIcon color="primary" />
        Keyboard shortcuts
        <Box sx={{ flex: 1 }} />
        <TextField
          size="small"
          inputRef={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search commands"
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ fontSize: 17 }} />
                </InputAdornment>
              ),
            },
          }}
          sx={{ width: 260 }}
        />
      </DialogTitle>
      <DialogContent dividers sx={{ px: 3 }}>
        <ShortcutSheet editor={editor} query={query} />
      </DialogContent>
      <DialogActions>
        <Button
          color="inherit"
          disabled={!editor.customized}
          startIcon={<ReplayOutlinedIcon />}
          onClick={editor.restoreDefaults}
        >
          Restore defaults
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" onClick={close}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
