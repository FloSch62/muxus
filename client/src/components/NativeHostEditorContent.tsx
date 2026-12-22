import { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import HighlightOutlinedIcon from '@mui/icons-material/HighlightOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import LoginOutlinedIcon from '@mui/icons-material/LoginOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import UsbOutlinedIcon from '@mui/icons-material/UsbOutlined';
import PaletteOutlinedIcon from '@mui/icons-material/PaletteOutlined';
import type { SerialPortInfo, SerialProfile } from '@muxus/shared';
import { MAX_BREAK_DURATION_MS } from '@muxus/shared';
import { useSaveSessionLoggingPolicy } from '../api/session-history.js';
import { useSerialPorts, useSessionLoggingPolicy } from '../api/queries.js';
import {
  hostSessionLoggingDraft,
  sessionLoggingPolicyInput,
} from '../session-logging-policy.js';
import { customTerminalInputModes } from '../terminal/input-modes.js';
import { useProfileEditor, type ProfileEditorProps } from './host-editor/useProfileEditor.js';
import { ProfileMetadataFields } from './host-editor/ProfileMetadataFields.js';
import { EditorShell, type EditorSectionDef } from './host-editor/EditorShell.js';
import { HighlightingSection } from './host-editor/HighlightingSection.js';
import { LoggingSection } from './host-editor/LoggingSection.js';
import { LoginSequenceSection } from './host-editor/LoginSequenceSection.js';
import { TerminalAppearanceSection } from './host-editor/TerminalAppearanceSection.js';
import {
  nativeDraftMetadataPatch,
  nativeDraftProblem,
  nativeDraftToInput,
  type NativeHostDraft,
} from './host-editor/native-draft.js';

const COMMON_BAUD_RATES = [
  300, 1_200, 2_400, 4_800, 9_600, 19_200, 38_400, 57_600, 115_200,
  230_400, 460_800, 921_600,
];

type NativeSection = 'general' | 'appearance' | 'line' | 'login' | 'logging' | 'highlighting';

/**
 * Telnet/serial editor rendered into the shared host-editor shell, so the
 * dialog keeps the exact anatomy of the SSH editor: same header, section
 * rail, footprint, and action row.
 */
export function NativeHostEditorContent({
  state,
  kind,
  draft,
  setDraft,
  fillDraft,
  onCancel,
}: ProfileEditorProps<NativeHostDraft> & {
  kind: 'telnet' | 'serial';
  /** Completes the draft with what arrives after the editor opened. */
  fillDraft: (fill: (draft: NativeHostDraft) => NativeHostDraft) => void;
}) {
  const [section, setSection] = useState<NativeSection>('general');
  // The line-settings section only exists for serial; snap back if the
  // connection type flips underneath it.
  const activeSection = kind === 'telnet' && section === 'line' ? 'general' : section;
  const loggingPolicyKey =
    state.mode === 'edit-profile' ? `profile:${state.entry.id}` : '*';
  const { data: loggingPolicy } = useSessionLoggingPolicy(loggingPolicyKey);

  const logging = useSaveSessionLoggingPolicy();
  const loading = draft.sessionLogging.loaded ? null : 'Loading session logging settings…';
  const { shell, set } = useProfileEditor({
    state,
    kind,
    draft,
    setDraft,
    onCancel,
    problem: loading ? null : nativeDraftProblem(draft, kind),
    toInput: (id) => nativeDraftToInput(draft, kind, id),
    metadata: nativeDraftMetadataPatch,
    savingPolicy: logging.isPending,
    savePolicy: (id) => logging.mutateAsync({
      profileKey: `profile:${id}`,
      policy: draft.sessionLogging.inherit ? null : sessionLoggingPolicyInput(draft.sessionLogging),
    }),
  });

  useEffect(() => {
    if (!loggingPolicy || draft.sessionLogging.loaded) return;
    fillDraft((current) => {
      if (current.sessionLogging.loaded) return current;
      return {
        ...current,
        sessionLogging: hostSessionLoggingDraft(
          loggingPolicy,
          state.mode !== 'edit-profile' || !loggingPolicy.overridden,
        ),
      };
    });
  }, [draft.sessionLogging.loaded, fillDraft, loggingPolicy, state.mode]);

  const sections: EditorSectionDef<NativeSection>[] = [
    {
      value: 'general',
      label: 'General',
      icon: kind === 'telnet' ? <LanguageOutlinedIcon fontSize="small" /> : <UsbOutlinedIcon fontSize="small" />,
    },
    {
      value: 'appearance',
      label: 'Terminal appearance',
      icon: <PaletteOutlinedIcon fontSize="small" />,
      count: [
        draft.terminalScheme,
        draft.terminalFontColor,
        draft.terminalBackgroundColor,
        draft.commandButtonGroup,
        draft.pasteLineDelayMs !== undefined || draft.pasteCharDelayMs !== undefined,
        draft.pastePromptWait.enabled,
        draft.antiIdle.enabled,
        customTerminalInputModes(draft.inputModes),
      ].filter(Boolean).length || undefined,
    },
    ...(kind === 'serial'
      ? [{ value: 'line' as const, label: 'Line settings', icon: <TuneOutlinedIcon fontSize="small" /> }]
      : []),
    {
      value: 'login',
      label: 'Login sequence',
      icon: <LoginOutlinedIcon fontSize="small" />,
      count: draft.loginSequence.mode === 'custom' ? draft.loginSequence.steps.length : undefined,
    },
    {
      value: 'logging',
      label: 'Session logging',
      icon: <HistoryOutlinedIcon fontSize="small" />,
    },
    {
      value: 'highlighting',
      label: 'Highlighting',
      icon: <HighlightOutlinedIcon fontSize="small" />,
      count:
        draft.keywordHighlights.rules.length +
        (draft.keywordHighlights.profileId ? 1 : 0),
    },
  ];

  return (
    <EditorShell
      {...shell}
      sections={sections}
      section={activeSection}
      onSection={setSection}
      loading={loading}
    >
      {activeSection === 'general' && (
        <GeneralSection key={kind} kind={kind} draft={draft} set={set} isNew={state.mode === 'new'} />
      )}
      {activeSection === 'line' && <LineSettingsSection draft={draft} set={set} />}
      {activeSection === 'login' && (
        <LoginSequenceSection
          value={draft.loginSequence}
          onChange={(loginSequence) => set({ loginSequence })}
          group={draft.group}
        />
      )}
      {activeSection === 'appearance' && (
        <TerminalAppearanceSection value={draft} onChange={set} />
      )}
      {activeSection === 'logging' && (
        <LoggingSection
          value={draft.sessionLogging}
          onChange={(sessionLogging) =>
            set({
              sessionLogging: { ...draft.sessionLogging, ...sessionLogging },
            })
          }
        />
      )}
      {activeSection === 'highlighting' && (
        <HighlightingSection
          config={draft.keywordHighlights}
          onChange={(keywordHighlights) => set({ keywordHighlights })}
          description="Host rules apply whenever a session connects to this host."
        />
      )}
    </EditorShell>
  );
}

function GeneralSection({
  kind,
  draft,
  set,
  isNew,
}: {
  kind: 'telnet' | 'serial';
  draft: NativeHostDraft;
  set: (patch: Partial<NativeHostDraft>) => void;
  isNew: boolean;
}) {
  return (
    <Stack spacing={2}>
      <TextField
        fullWidth
        required
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- A new host is filled in from the top.
        autoFocus={isNew}
        label="Name"
        placeholder={kind === 'telnet' ? 'Core router' : 'Console cable'}
        helperText="How this host appears in the host list"
        value={draft.name}
        onChange={(event) => set({ name: event.target.value })}
      />
      {kind === 'telnet' ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField
            fullWidth
            label="Host"
            placeholder="router.example.com"
            value={draft.host}
            onChange={(event) => set({ host: event.target.value })}
          />
          <TextField
            label="Port"
            value={draft.port}
            onChange={(event) => set({ port: event.target.value.replace(/[^\d]/g, '') })}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
            sx={{ width: { sm: 130 } }}
          />
        </Stack>
      ) : (
        <SerialPortField draft={draft} set={set} />
      )}
      <ProfileMetadataFields kind={kind} draft={draft} set={set} example="Lab/Bench 3" />
      {kind === 'telnet' && (
        <Alert severity="warning">
          Telnet is unencrypted. Credentials and terminal traffic are sent in plaintext.
        </Alert>
      )}
    </Stack>
  );
}

function SerialPortField({
  draft,
  set,
}: {
  draft: NativeHostDraft;
  set: (patch: Partial<NativeHostDraft>) => void;
}) {
  const serialPorts = useSerialPorts();

  return (
    <>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: 'flex-start' }}>
        <Autocomplete<SerialPortInfo, false, false, true>
          freeSolo
          autoHighlight
          options={serialPorts.data?.ports ?? []}
          inputValue={draft.path}
          getOptionLabel={(option) =>
            typeof option === 'string' ? option : option.path
          }
          onInputChange={(_event, value) => set({ path: value })}
          onChange={(_event, value) =>
            set({ path: typeof value === 'string' ? value : (value?.path ?? '') })
          }
          renderOption={(props, option) => {
            const { key, ...optionProps } = props;
            return (
              <Box component="li" key={key} {...optionProps}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2">{option.path}</Typography>
                  {(option.manufacturer || option.serialNumber) && (
                    <Typography variant="caption" color="textSecondary" noWrap>
                      {[option.manufacturer, option.serialNumber]
                        .filter(Boolean)
                        .join(' · ')}
                    </Typography>
                  )}
                </Box>
              </Box>
            );
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Serial port"
              placeholder={platformPathExample()}
              helperText="Select a detected device or enter its OS-native path."
            />
          )}
          sx={{ flex: 1 }}
        />
        <Tooltip title="Refresh serial ports">
          <span>
            <IconButton
              aria-label="Refresh serial ports"
              disabled={serialPorts.isFetching}
              onClick={() => void serialPorts.refetch()}
              sx={{ mt: 0.75 }}
            >
              <RefreshIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>
      {serialPorts.isError && (
        <Alert severity="warning">
          Serial ports could not be enumerated. Enter a device path manually.
        </Alert>
      )}
      <Autocomplete<string, false, false, true>
        freeSolo
        fullWidth
        options={COMMON_BAUD_RATES.map(String)}
        inputValue={draft.baudRate}
        onInputChange={(_event, value) => set({ baudRate: value })}
        onChange={(_event, value) => set({ baudRate: value ?? '' })}
        renderInput={(params) => <TextField {...params} label="Baud rate" />}
      />
    </>
  );
}

function LineSettingsSection({
  draft,
  set,
}: {
  draft: NativeHostDraft;
  set: (patch: Partial<NativeHostDraft>) => void;
}) {
  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          Line settings
        </Typography>
        <Typography variant="body2" color="textSecondary">
          The defaults (8-N-1, no flow control) match most consoles.
        </Typography>
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField
          select
          fullWidth
          label="Data bits"
          value={draft.dataBits}
          onChange={(event) =>
            set({ dataBits: Number(event.target.value) as SerialProfile['dataBits'] })
          }
        >
          {[5, 6, 7, 8].map((bits) => (
            <MenuItem key={bits} value={bits}>{bits}</MenuItem>
          ))}
        </TextField>
        <TextField
          select
          fullWidth
          label="Stop bits"
          value={draft.stopBits}
          onChange={(event) =>
            set({ stopBits: Number(event.target.value) as SerialProfile['stopBits'] })
          }
        >
          {[1, 1.5, 2].map((bits) => (
            <MenuItem key={bits} value={bits}>{bits}</MenuItem>
          ))}
        </TextField>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField
          select
          fullWidth
          label="Parity"
          value={draft.parity}
          onChange={(event) =>
            set({ parity: event.target.value as SerialProfile['parity'] })
          }
        >
          {(['none', 'even', 'odd', 'mark', 'space'] as const).map((value) => (
            <MenuItem key={value} value={value}>{capitalize(value)}</MenuItem>
          ))}
        </TextField>
        <TextField
          select
          fullWidth
          label="Flow control"
          value={draft.flowControl}
          onChange={(event) =>
            set({ flowControl: event.target.value as SerialProfile['flowControl'] })
          }
        >
          <MenuItem value="none">None</MenuItem>
          <MenuItem value="hardware">Hardware (RTS/CTS)</MenuItem>
          <MenuItem value="software">Software (XON/XOFF)</MenuItem>
        </TextField>
      </Stack>
      <TextField
        label="Break duration"
        type="number"
        value={draft.breakDurationMs}
        onChange={(event) => set({ breakDurationMs: event.target.value })}
        helperText="How long Send BREAK holds the line."
        slotProps={{
          htmlInput: { min: 1, max: MAX_BREAK_DURATION_MS },
          input: { endAdornment: <Typography color="textSecondary">ms</Typography> },
        }}
        sx={{ maxWidth: { sm: 260 } }}
      />
    </Stack>
  );
}

function capitalize(value: string): string {
  return `${value[0]?.toUpperCase() ?? ''}${value.slice(1)}`;
}

function platformPathExample(): string {
  if (navigator.userAgent.includes('Windows')) return 'COM3';
  if (navigator.userAgent.includes('Mac')) return '/dev/tty.usbserial-…';
  return '/dev/ttyUSB0';
}
