import { useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha, type SxProps, type Theme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import ReplayOutlinedIcon from '@mui/icons-material/ReplayOutlined';
import SearchIcon from '@mui/icons-material/Search';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import {
  chordsAreDefault,
  commandChords,
  commandsSharingChords,
  conflictingCommandIds,
  isCommandCustomized,
} from '../keymap/bindings.js';
import { chordSignature, chordToString, formatChordString, parseChord } from '../keymap/chords.js';
import {
  commandButtonCommandId,
  commandButtonCommands,
  commandButtonShortcutConflict,
} from '../keymap/command-buttons.js';
import {
  COMMAND_CATEGORY_LABELS,
  KEY_COMMANDS,
  type CommandCategory,
  type KeyCommand,
} from '../keymap/commands.js';
import { SHORTCUT_GESTURES_TITLE, SHORTCUT_EDITOR_TITLE } from '../settings-search-shortcuts.js';
import { IS_MAC } from '../platform.js';
import { usePrefsStore, type PrefsState, type TerminalFileLinkActivation } from '../state/prefs.js';
import { terminalFileLinkActivationForPlatform } from '../terminal/file-link-activation.js';
import { chordSx } from './chord-style.js';
import { SettingRow, SettingsGroup } from './SettingsLayout.js';
import { useChordCapture } from './useChordCapture.js';

const CATEGORY_ORDER: CommandCategory[] = ['panes', 'tabs', 'terminal', 'app', 'buttons'];

const PATH_CLICK: Record<TerminalFileLinkActivation, string> = {
  alt: `${IS_MAC ? '⌥ ' : 'Alt+'}Click`,
  ctrl: 'Ctrl+Click',
  meta: '⌘ Click',
  direct: 'Click',
};

/** Interactions worth documenting that no keymap entry can express, as the present settings make them work. */
export function shortcutGestures({
  terminalFileLinkActivation,
  groupTabs,
}: Pick<PrefsState, 'terminalFileLinkActivation' | 'groupTabs'>): Array<[string, string]> {
  const pathClick = PATH_CLICK[terminalFileLinkActivationForPlatform(terminalFileLinkActivation, IS_MAC)];
  return [
    ['Zoom the terminal with the mouse', `${IS_MAC ? '⌃ ' : 'Ctrl+'}Scroll wheel`],
    ['Open a terminal path in the editor', `${pathClick} the underlined path`],
    ['Resize a split / reset it to half', 'Drag the divider · double-click'],
    groupTabs
      ? ['Pane actions (split, show alone, hide)', 'Right-click a tab']
      : ['Pane actions (split, maximize, close)', 'Right-click the tab strip'],
    ['Rename a tab / close a tab', 'Double-click it · middle-click it'],
    ['New session to a host with one open', 'Middle-click it'],
    ['Find the older / newer match', `Enter / ${formatChordString('Shift+Enter')}`],
  ];
}

/**
 * Monaco's own bindings, written as chords so they print in the platform's
 * notation — and picked per platform where Monaco itself diverges: replace is
 * ⌥⌘F rather than Ctrl+H on macOS, and Go to line is ⌃G rather than ⌘G.
 */
const EDITOR_SHORTCUTS: Array<[string, string]> = [
  ['Save file / all files', `${formatChordString('Mod+S')} · ${formatChordString('Mod+K')}, S`],
  [
    'Find / replace',
    `${formatChordString('Mod+F')} · ${formatChordString(IS_MAC ? 'Alt+Mod+F' : 'Mod+H')}`,
  ],
  ['Command palette', `F1 · ${formatChordString('Mod+Shift+P')}`],
  ['Go to line', formatChordString(IS_MAC ? 'Ctrl+G' : 'Mod+G')],
  ['Format document', formatChordString('Shift+Alt+F')],
];

interface Recording {
  commandId: string;
  /** Replaces this chord when set, otherwise the chord is added. */
  index?: number;
}

/** What one command's row needs: its chords, its state and what its buttons do. */
interface CommandRowModel {
  command: KeyCommand;
  chords: string[];
  /** Titles of the other commands with one of its chords. */
  sharedWith: string[];
  customized: boolean;
  /** Takes one chord, changed by clicking it: a command button's shortcut. */
  single: boolean;
  recording?: Recording;
  onRecord: (index?: number) => void;
  onRemove: (index: number) => void;
  onReset: () => void;
}

/**
 * The keymap editor both the shortcut sheet and Settings → Keyboard show:
 * the commands matching a query, grouped by category, with recording,
 * removing and resetting chords. Recording takes the keyboard until a chord
 * or Esc is pressed; Esc never reaches the dialog or window around it.
 */
export function useShortcutEditor(query: string) {
  const keybindings = usePrefsStore((state) => state.keybindings);
  const buttons = usePrefsStore((state) => state.commandButtons);
  const terminalFileLinkActivation = usePrefsStore((state) => state.terminalFileLinkActivation);
  const groupTabs = usePrefsStore((state) => state.groupTabs);
  const setPrefs = usePrefsStore((state) => state.set);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [captureError, setCaptureError] = useState<string>();

  // Buttons with a shortcut follow the app's commands, in a section of their own.
  const buttonCommands = useMemo(() => commandButtonCommands(buttons), [buttons]);
  const conflicts = useMemo(
    () => conflictingCommandIds(keybindings, buttonCommands),
    [keybindings, buttonCommands],
  );
  const customized = useMemo(
    () => KEY_COMMANDS.some((command) => isCommandCustomized(command, keybindings)),
    [keybindings],
  );

  // Filter and group in one pass: the sections read their own bucket instead
  // of scanning the whole match list once per category.
  const { matchesByCategory, matchCount } = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const byCategory = new Map<CommandCategory, KeyCommand[]>();
    let count = 0;
    for (const command of [...KEY_COMMANDS, ...buttonCommands]) {
      if (needle) {
        const haystack = [
          command.title,
          COMMAND_CATEGORY_LABELS[command.category],
          ...(command.keywords ?? []),
          ...commandChords(command, keybindings).map(formatChordString),
        ]
          .join(' ')
          .toLocaleLowerCase();
        if (!haystack.includes(needle)) continue;
      }
      const bucket = byCategory.get(command.category);
      if (bucket) bucket.push(command);
      else byCategory.set(command.category, [command]);
      count++;
    }
    return { matchesByCategory: byCategory, matchCount: count };
  }, [buttonCommands, keybindings, query]);

  // What cannot be changed is found by the same words.
  const needle = query.trim().toLocaleLowerCase();
  const matching = (title: string, rows: Array<[string, string]>) =>
    rows.filter((row) => [title, ...row].join(' ').toLocaleLowerCase().includes(needle));
  const gestures = matching(
    SHORTCUT_GESTURES_TITLE,
    shortcutGestures({ terminalFileLinkActivation, groupTabs }),
  );
  const editorShortcuts = matching(SHORTCUT_EDITOR_TITLE, EDITOR_SHORTCUTS);

  const applyChords = (command: KeyCommand, chords: string[]) => {
    const next = { ...keybindings };
    if (chordsAreDefault(command, chords)) delete next[command.id];
    else next[command.id] = chords;
    setPrefs({ keybindings: next });
  };

  // A button row edits the button's own shortcut; unbound is its default.
  const setButtonShortcut = (commandId: string, shortcut: string | undefined) => {
    setPrefs({
      commandButtons: buttons.map((button) =>
        commandButtonCommandId(button.id) === commandId ? { ...button, shortcut } : button,
      ),
    });
  };

  useChordCapture(!!recording, {
    onCancel: () => setRecording(null),
    onRefused: setCaptureError,
    onChord: (chord) => {
      if (!recording) return;
      const text = chordToString(chord);
      const button = buttons.find(
        (candidate) => commandButtonCommandId(candidate.id) === recording.commandId,
      );
      if (button) {
        // A chord the shell owns, or one already in use, is refused.
        const conflict = commandButtonShortcutConflict(text, button.id, {
          keybindings,
          commandButtons: buttons,
        });
        if (conflict) {
          setCaptureError(conflict);
          return;
        }
        setButtonShortcut(recording.commandId, text);
        setRecording(null);
        setCaptureError(undefined);
        return;
      }
      const command = KEY_COMMANDS.find((candidate) => candidate.id === recording.commandId);
      if (!command) {
        setRecording(null);
        return;
      }
      const current = commandChords(command, keybindings);
      const signature = chordSignature(chord);
      const kept = current.filter((existing, index) => {
        if (recording.index === index) return false;
        const parsed = parseChord(existing);
        return !parsed || chordSignature(parsed) !== signature;
      });
      const chords =
        recording.index === undefined
          ? [...kept, text]
          : [...kept.slice(0, recording.index), text, ...kept.slice(recording.index)];
      applyChords(command, chords);
      setRecording(null);
      setCaptureError(undefined);
    },
  });

  const row = (command: KeyCommand): CommandRowModel => {
    const isButton = command.category === 'buttons';
    return {
      command,
      chords: commandChords(command, keybindings),
      sharedWith: conflicts.has(command.id)
        ? commandsSharingChords(command, keybindings, buttonCommands).map((other) => other.title)
        : [],
      customized: isButton || isCommandCustomized(command, keybindings),
      single: isButton,
      recording: recording?.commandId === command.id ? recording : undefined,
      onRecord: (index) => {
        setCaptureError(undefined);
        setRecording({ commandId: command.id, index });
      },
      onRemove: (index) =>
        isButton
          ? setButtonShortcut(command.id, undefined)
          : applyChords(
              command,
              commandChords(command, keybindings).filter((_, position) => position !== index),
            ),
      onReset: () => {
        if (isButton) {
          setButtonShortcut(command.id, undefined);
          return;
        }
        const next = { ...keybindings };
        delete next[command.id];
        setPrefs({ keybindings: next });
      },
    };
  };

  const notice = recording ? (
    <Alert severity="info" icon={<KeyboardOutlinedIcon fontSize="small" />}>
      {captureError ?? 'Press the key combination you want. Esc cancels.'}
    </Alert>
  ) : conflicts.size > 0 ? (
    <Alert severity="warning">Some commands share a shortcut. Your own choice goes before a default.</Alert>
  ) : null;

  return {
    /** A chord is being recorded: the notice says so until it is pressed or Esc. */
    recording: !!recording,
    /** The categories with matching commands, in display order. */
    sections: CATEGORY_ORDER.flatMap((category) => {
      const commands = matchesByCategory.get(category);
      return commands?.length ? [{ category, title: COMMAND_CATEGORY_LABELS[category], commands }] : [];
    }),
    matchCount: matchCount + gestures.length + editorShortcuts.length,
    gestures,
    editorShortcuts,
    notice,
    row,
    customized,
    restoreDefaults: () => setPrefs({ keybindings: {} }),
    stopRecording: () => {
      setRecording(null);
      setCaptureError(undefined);
    },
  };
}

export type ShortcutEditor = ReturnType<typeof useShortcutEditor>;

/** The chords of one command, then add and reset; the extras show on hover. */
function ChordControls({ model }: { model: CommandRowModel }) {
  const { command, chords, sharedWith, customized, single, recording } = model;
  return (
    <>
      {sharedWith.length > 0 && (
        <Tooltip title={`Also used by ${sharedWith.join(', ')}`}>
          <WarningAmberOutlinedIcon color="warning" sx={{ fontSize: 16 }} />
        </Tooltip>
      )}
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        {chords.map((chord, index) => (
          <Chip
            key={`${chord}-${index}`}
            size="small"
            variant="outlined"
            label={recording && recording.index === index ? 'Press keys…' : formatChordString(chord)}
            onClick={() => model.onRecord(index)}
            onDelete={() => model.onRemove(index)}
            sx={{
              ...chordSx(),
              ...(recording && recording.index === index
                ? { borderColor: 'primary.main', color: 'primary.main' }
                : {}),
            }}
          />
        ))}
        {chords.length === 0 && !recording && (
          <Typography variant="caption" color="textDisabled">
            None
          </Typography>
        )}
        {recording && recording.index === undefined && (
          <Chip
            size="small"
            variant="outlined"
            label="Press keys…"
            sx={{ ...chordSx(), borderColor: 'primary.main', color: 'primary.main' }}
          />
        )}
      </Stack>
      <Stack
        direction="row"
        className="muxus-chord-actions"
        sx={{ visibility: recording ? 'visible' : 'hidden' }}
      >
        <Tooltip title={single ? 'A command button takes one shortcut' : 'Add a shortcut'}>
          <span>
            <IconButton
              size="small"
              disabled={single}
              aria-label={`Add a shortcut for ${command.title}`}
              onClick={() => model.onRecord()}
            >
              <AddIcon sx={{ fontSize: 16 }} />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={customized ? 'Restore the default' : 'Default shortcut'}>
          <span>
            <IconButton
              size="small"
              disabled={!customized}
              aria-label={`Reset ${command.title} to its default shortcut`}
              onClick={model.onReset}
            >
              <ReplayOutlinedIcon sx={{ fontSize: 15 }} />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>
    </>
  );
}

/** Hover reveals a row's add and reset buttons and its chords' remove crosses. */
const HOVER_ROWS_SX = (row: string): SxProps<Theme> => ({
  [`& ${row}:hover .muxus-chord-actions`]: { visibility: 'visible' },
  // Unbinding stays available but out of the way until the row is used.
  '& .MuiChip-deleteIcon': { opacity: 0, transition: 'opacity 120ms' },
  [`& ${row}:hover .MuiChip-deleteIcon, & .MuiChip-root:focus-within .MuiChip-deleteIcon`]: {
    opacity: 1,
  },
});

/** How to change a shortcut, told above the list in the sheet and in Settings. */
export const SHORTCUTS_DESCRIPTION =
  'Every shortcut, by what it acts on. Click a shortcut to record another, + adds a second one, and the arrow restores the default.';

/** The shortcut sheet's body: compact rows under small category labels. */
export function ShortcutSheet({ editor, query }: { editor: ShortcutEditor; query: string }) {
  return (
    <Box sx={HOVER_ROWS_SX('.muxus-shortcut-row')}>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
        {SHORTCUTS_DESCRIPTION}
      </Typography>
      {editor.notice ? <Box sx={{ mb: 1.5 }}>{editor.notice}</Box> : null}
      {editor.sections.map(({ category, title, commands }) => (
        <Box key={category} sx={{ mb: 2.5 }}>
          <Typography variant="overline" color="textSecondary" sx={{ display: 'block', letterSpacing: 0.8 }}>
            {title}
          </Typography>
          {commands.map((command) => (
            <Stack
              key={command.id}
              className="muxus-shortcut-row"
              direction="row"
              spacing={1.5}
              sx={{
                alignItems: 'center',
                py: 0.6,
                px: 1,
                mx: -1,
                borderRadius: 1,
                '&:hover': { bgcolor: (theme) => alpha(theme.palette.text.primary, 0.04) },
              }}
            >
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                {command.title}
              </Typography>
              <ChordControls model={editor.row(command)} />
            </Stack>
          ))}
        </Box>
      ))}
      {editor.matchCount === 0 ? (
        <Typography variant="body2" color="textSecondary" sx={{ py: 3, textAlign: 'center' }}>
          No shortcut matches “{query.trim()}”.
        </Typography>
      ) : null}
      <SheetSection title={SHORTCUT_GESTURES_TITLE} rows={editor.gestures} />
      <SheetSection title={SHORTCUT_EDITOR_TITLE} rows={editor.editorShortcuts} />
    </Box>
  );
}

function SheetSection({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  if (rows.length === 0) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="overline" color="textSecondary" sx={{ display: 'block', letterSpacing: 0.8 }}>
        {title}
      </Typography>
      {rows.map(([label, keys]) => (
        <Stack key={label} direction="row" spacing={2} sx={{ alignItems: 'center', py: 0.55, px: 1, mx: -1 }}>
          <Typography variant="body2" sx={{ flex: 1 }}>
            {label}
          </Typography>
          <Typography variant="caption" color="textSecondary" sx={chordSx()}>
            {keys}
          </Typography>
        </Stack>
      ))}
    </Box>
  );
}

/**
 * Settings → Keyboard: every command as a setting row, in groups by category,
 * with a filter and Restore defaults above them.
 */
export function ShortcutSettings() {
  const [query, setQuery] = useState('');
  const editor = useShortcutEditor(query);

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        <TextField
          size="small"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter shortcuts"
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ fontSize: 17 }} />
                </InputAdornment>
              ),
            },
            htmlInput: { 'aria-label': 'Filter shortcuts' },
          }}
          sx={{ flex: '1 1 240px', maxWidth: 320 }}
        />
        <Box sx={{ flex: 1 }} />
        <Button
          size="small"
          color="inherit"
          disabled={!editor.customized}
          startIcon={<ReplayOutlinedIcon />}
          onClick={editor.restoreDefaults}
        >
          Restore defaults
        </Button>
      </Box>
      {editor.notice ? (
        // While recording, the notice stays in view above the row far down the list.
        <Box sx={editor.recording ? { position: 'sticky', top: 0, zIndex: 2, mb: -1 } : undefined}>
          {editor.notice}
        </Box>
      ) : null}
      <Box sx={[{ display: 'flex', flexDirection: 'column', gap: 3 }, HOVER_ROWS_SX('.settings-row')].flat()}>
        {editor.sections.map(({ category, title, commands }) => (
          <SettingsGroup key={category} title={title}>
            {commands.map((command) => (
              <SettingRow
                key={command.id}
                dense
                label={command.title}
                control={<ChordControls model={editor.row(command)} />}
              />
            ))}
          </SettingsGroup>
        ))}
        {editor.matchCount === 0 ? (
          <Typography variant="body2" color="textSecondary" sx={{ py: 2, textAlign: 'center' }}>
            No shortcut matches “{query.trim()}”.
          </Typography>
        ) : null}
        <StaticGroup title={SHORTCUT_GESTURES_TITLE} rows={editor.gestures} />
        <StaticGroup title={SHORTCUT_EDITOR_TITLE} rows={editor.editorShortcuts} />
      </Box>
    </>
  );
}

function StaticGroup({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  if (rows.length === 0) return null;
  return (
    <SettingsGroup title={title}>
      {rows.map(([label, keys]) => (
        <SettingRow
          key={label}
          dense
          label={label}
          control={
            <Typography variant="caption" color="textSecondary" sx={chordSx()}>
              {keys}
            </Typography>
          }
        />
      ))}
    </SettingsGroup>
  );
}
