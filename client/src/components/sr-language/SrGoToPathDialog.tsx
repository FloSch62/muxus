import { useEffect, useMemo, useRef, useState } from 'react';
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import { srLanguageConnection } from '../../editor/sr-language/connection.js';
import { revealEditorLine } from './sr-edits.js';

interface PathEntry {
  line: number;
  path: string;
}

/** A large config holds tens of thousands of paths: the list shows the first matches. */
const filter = createFilterOptions<PathEntry>({ limit: 200, stringify: (entry) => entry.path });

/**
 * Jump to a path written flat, as `/configure router "Base" interface
 * "system"`, in a file written in braces: the way large configs are read.
 */
export function SrGoToPathDialog({
  doc,
  editor,
  onClose,
}: {
  doc: string;
  editor: () => Monaco.editor.ICodeEditor | null;
  onClose: () => void;
}) {
  const [paths, setPaths] = useState<PathEntry[] | null>(null);
  const [input, setInput] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    let current = true;
    srLanguageConnection.call<PathEntry[] | null>({ method: 'documentPaths', doc }).then(
      (entries) => {
        if (!current) return;
        // One entry per path: the first line it is on.
        const seen = new Set<string>();
        setPaths(
          (entries ?? []).filter((entry) => {
            if (seen.has(entry.path)) return false;
            seen.add(entry.path);
            return true;
          }),
        );
      },
      () => current && setPaths([]),
    );
    return () => {
      current = false;
    };
  }, [doc]);

  const byPath = useMemo(() => new Map((paths ?? []).map((entry) => [entry.path, entry])), [paths]);

  const go = async (value: string | PathEntry | null) => {
    const target = editor();
    if (!target || value === null) return;
    const known = typeof value === 'string' ? byPath.get(value.trim()) : value;
    if (known) {
      onClose();
      revealEditorLine(target, known.line);
      return;
    }
    const path = (value as string).trim();
    if (!path) return;
    try {
      const result = await srLanguageConnection.call<{ line: number; exact: boolean } | null>({
        method: 'gotoPath',
        doc,
        path,
      });
      if (!result || result.line < 0) {
        setProblem('No such path in this file.');
        return;
      }
      onClose();
      revealEditorLine(target, result.line);
    } catch (failure) {
      setProblem((failure as Error).message);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Go to path</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 1.5 }}>
          Type a path as a flat line writes it. The nearest configured part is shown when the whole path is not.
        </Typography>
        <Autocomplete<PathEntry, false, false, true>
          freeSolo
          autoHighlight
          openOnFocus
          options={paths ?? []}
          loading={paths === null}
          filterOptions={filter}
          getOptionLabel={(option) => (typeof option === 'string' ? option : option.path)}
          renderOption={(props, option) => (
            <li {...props} key={`${option.line} ${option.path}`}>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: 'var(--muxus-mono-font, monospace)', fontSize: 12 }}>
                {option.path}
              </span>
              <span style={{ marginLeft: 12, opacity: 0.6, fontSize: 12 }}>{option.line + 1}</span>
            </li>
          )}
          inputValue={input}
          onInputChange={(_event, value) => {
            setInput(value);
            setProblem(null);
          }}
          onChange={(_event, value) => void go(value)}
          renderInput={(params) => (
            <TextField
              {...params}
              inputRef={inputRef}
              label="Path"
              placeholder='/configure router "Base" interface "system"'
              error={!!problem}
              helperText={problem ?? ' '}
            />
          )}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!input.trim()} onClick={() => void go(input)}>
          Go
        </Button>
      </DialogActions>
    </Dialog>
  );
}
