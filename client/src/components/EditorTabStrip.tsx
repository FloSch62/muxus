import type { KeyboardEvent } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import { useChordLabel } from '../keymap/hints.js';
import { diffTabFile, parseDiffTabPath, type DiffTab } from '../source-control.js';
import { withChord } from './ChordHint.js';
import { FileTypeIcon } from './FileTypeIcon.js';
import { baseName } from './useEditorDocuments.js';

/** What a strip entry is called and shows: a file's name, or a comparison's title. */
function entryName(path: string, diff: DiffTab | undefined): string {
  return diff ? diff.request.title : baseName(path);
}

const stripTabSx = (active: boolean) => (theme: Theme) => ({
  minWidth: 120,
  maxWidth: 220,
  px: 1.25,
  gap: 0.75,
  alignItems: 'center',
  cursor: 'pointer',
  borderRight: 1,
  borderColor: 'divider',
  bgcolor: active ? 'background.default' : 'transparent',
  boxShadow: active ? `inset 0 2px ${theme.palette.primary.main}` : 'none',
});

export function EditorTabStrip({
  paths, activePath, previewPath, terminalShown, paneLabel, onShowTerminal, onActivate, onKeep, dirtyPaths, close,
}: {
  paths: string[];
  activePath?: string;
  previewPath?: string;
  terminalShown: boolean;
  paneLabel?: string;
  onShowTerminal?: () => void;
  onActivate: (path: string) => void;
  onKeep?: (path: string) => void;
  dirtyPaths: ReadonlySet<string>;
  close: (path: string) => Promise<void>;
}) {
  const toggleTerminalChord = useChordLabel('terminal.toggle-editor');
  // The strip's arrow keys also reach the terminal entry ahead of the files.
  const stripEntries: (string | null)[] = onShowTerminal ? [null, ...paths] : paths;
  const selectedEntry = terminalShown ? null : activePath;
  const activateEntry = (entry: string | null | undefined) => {
    if (entry === null) onShowTerminal?.();
    else if (entry !== undefined) onActivate(entry);
  };
  const stripKeyDown = (event: KeyboardEvent, entry: string | null) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activateEntry(entry);
      return;
    }
    const currentIndex = stripEntries.indexOf(selectedEntry ?? null);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (stripEntries.length < 2) return;
      const offset = event.key === 'ArrowLeft' ? -1 : 1;
      activateEntry(stripEntries[(currentIndex + offset + stripEntries.length) % stripEntries.length]);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      activateEntry(stripEntries[event.key === 'Home' ? 0 : stripEntries.length - 1]);
    }
  };

  return (
    <Stack
      direction="row"
      role="tablist"
      sx={{ height: 36, flexShrink: 0, bgcolor: 'sidebar', borderBottom: 1, borderColor: 'divider', overflowX: 'auto' }}
    >
      {onShowTerminal ? (
        <Stack
          direction="row"
          role="tab"
          aria-selected={terminalShown}
          tabIndex={terminalShown ? 0 : -1}
          title={withChord(paneLabel ?? 'Terminal', toggleTerminalChord)}
          onClick={onShowTerminal}
          onKeyDown={(event) => stripKeyDown(event, null)}
          sx={stripTabSx(terminalShown)}
        >
          {paneLabel ? <FolderOpenOutlinedIcon sx={{ fontSize: 18, color: 'text.secondary' }} /> :
            <TerminalIcon sx={{ fontSize: 18, color: 'text.secondary' }} />}
          <Typography variant="body2" noWrap sx={{ flex: 1, fontSize: 12.5 }}>
            {paneLabel ?? 'Terminal'}
          </Typography>
        </Stack>
      ) : null}
      {paths.map((path) => {
        const active = path === selectedEntry;
        const dirty = dirtyPaths.has(path);
        const diff = parseDiffTabPath(path);
        const name = entryName(path, diff);
        return (
          <Stack
            key={path}
            direction="row"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            title={diff ? diff.request.modified?.label ?? diff.request.original?.label : path}
            onClick={() => onActivate(path)}
            onDoubleClick={() => onKeep?.(path)}
            onAuxClick={(event) => {
              if (event.button === 1) void close(path);
            }}
            onKeyDown={(event) => stripKeyDown(event, path)}
            sx={stripTabSx(active)}
          >
            <FileTypeIcon name={baseName(diff ? diffTabFile(diff) : path)} />
            <Typography
              variant="body2"
              noWrap
              // Slanted while it is only being looked at, as editors mark such a tab.
              sx={{ flex: 1, fontSize: 12.5, fontStyle: path === previewPath ? 'italic' : 'normal' }}
            >
              {name}
            </Typography>
            <IconButton
              size="small"
              aria-label={`Close ${name}${dirty ? ', discard unsaved changes' : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                void close(path);
              }}
              sx={{
                p: 0.2,
                width: 18,
                height: 18,
                // The dot marks unsaved work at rest and steps aside for the
                // × on hover, so closing is never a control you cannot see.
                '&:hover .muxus-dirty-dot': { display: 'none' },
                '&:hover .muxus-close-glyph': { display: 'block' },
              }}
            >
              {dirty ? (
                <Box
                  className="muxus-dirty-dot"
                  aria-hidden
                  sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'text.secondary' }}
                />
              ) : null}
              <CloseIcon
                className="muxus-close-glyph"
                sx={{ fontSize: 14, display: dirty ? 'none' : 'block' }}
              />
            </IconButton>
          </Stack>
        );
      })}
    </Stack>
  );
}
