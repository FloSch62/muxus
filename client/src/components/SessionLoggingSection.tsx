import { useEffect, useMemo, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { DEFAULT_SESSION_LOG_FILE_PATTERN, sessionLogFileName, sessionLogFilePatternError } from '@muxus/shared';
import {
  useSaveSessionHistorySettings,
  useSaveSessionLogFileSettings,
  useSaveSessionLoggingPolicy,
} from '../api/session-history.js';
import { useSessionHistoryStorage, useSessionLogFiles, useSessionLoggingPolicy } from '../api/queries.js';
import {
  FALLBACK_SESSION_LOGGING_POLICY,
  hostSessionLoggingDraft,
  sameSessionLoggingDraft,
  sessionLoggingPolicyInput,
} from '../session-logging-policy.js';
import { useSettingsDraft } from '../settings-draft.js';
import { usePrefsStore } from '../state/prefs.js';
import { showToast } from '../state/toast.js';
import { statusTextColor } from '../theme.js';
import { SessionLoggingPolicyFields } from './SessionLoggingPolicyFields.js';
import { SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';

/** The foot of a form that commits explicitly: its unsaved state and its Save button. */
function SaveBar({
  dirty,
  disabled,
  label,
  onSave,
}: {
  dirty: boolean;
  disabled: boolean;
  label: string;
  onSave: () => void;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        px: 2,
        py: 1.25,
        borderTop: 1,
        borderColor: 'divider',
      }}
    >
      <Typography variant="caption" sx={{ flex: 1, fontWeight: 550, color: statusTextColor('warning') }}>
        {dirty ? 'Unsaved changes' : null}
      </Typography>
      <Button variant="contained" disabled={disabled} onClick={onSave}>
        {label}
      </Button>
    </Box>
  );
}

function usePolicyDraft(profileKey: '*' | 'local') {
  const local = profileKey === 'local';
  const { data: policy, isLoading } = useSessionLoggingPolicy(profileKey);
  const stored = useMemo(
    () => (policy ? hostSessionLoggingDraft(policy, local && !policy.overridden) : undefined),
    [policy, local],
  );
  const { draft, dirty, edit, saved } = useSettingsDraft(
    stored,
    { ...FALLBACK_SESSION_LOGGING_POLICY, inherit: local, loaded: false },
    sameSessionLoggingDraft,
  );
  const save = useSaveSessionLoggingPolicy(() => {
    saved();
    showToast('success', local ? 'Local terminal logging settings saved.' : 'Default session logging settings saved.');
  });

  return {
    draft,
    dirty,
    edit,
    local,
    disabled: isLoading || !draft.loaded || !dirty || save.isPending,
    onSave: () => save.mutate({
      profileKey,
      policy: local && draft.inherit ? null : sessionLoggingPolicyInput(draft),
    }),
  };
}

function PolicyEditor({ draft, dirty, edit, local, disabled, onSave }: ReturnType<typeof usePolicyDraft>) {
  return (
    <>
      <Box sx={{ p: 2 }}>
        <SessionLoggingPolicyFields value={draft} onChange={edit} allowInherit={local} />
      </Box>
      <SaveBar
        dirty={dirty}
        label={local ? 'Save local terminal policy' : 'Save default policy'}
        disabled={disabled}
        onSave={onSave}
      />
    </>
  );
}

export function SessionLoggingSection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const restoreScrollback = usePrefsStore((s) => s.restoreScrollback);
  const setPrefs = usePrefsStore((s) => s.set);
  const defaults = usePolicyDraft('*');
  const local = usePolicyDraft('local');
  const [historyEdited, setHistoryEdited] = useState(false);
  const [logFilesEdited, setLogFilesEdited] = useState(false);
  const dirty = defaults.dirty || local.dirty || historyEdited || logFilesEdited;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  return (
    <SettingsPage
      title="History & logging"
      description="Recent output brought back after a restart, and recorded sessions to search and replay later or write to plain-text log files. Recording is off by default. Unlike the rest of Settings, recording and log file changes apply once saved, and only to sessions opened afterwards."
    >
      <SettingsGroup title="Terminal history">
        <SettingRow
          label="Restore terminal history"
          labelFor="settings-restore-scrollback"
          description="Recent output is saved locally every few seconds and shown again above the new session after a restore or reconnect."
          control={
            <Switch
              id="settings-restore-scrollback"
              size="small"
              checked={restoreScrollback}
              onChange={(e) => setPrefs({ restoreScrollback: e.target.checked })}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup
        title="Default policy"
        description="Inherited by every host without a logging setting of its own."
        flush
      >
        <PolicyEditor {...defaults} />
      </SettingsGroup>
      <SettingsGroup
        title="Local terminals"
        description="Local shells have no host entry, so their optional override lives here. It applies to newly opened local terminals."
        flush
      >
        <PolicyEditor {...local} />
      </SettingsGroup>
      <LogFileSettings onDirtyChange={setLogFilesEdited} />
      <HistoryStorageSettings onDirtyChange={setHistoryEdited} />
    </SettingsPage>
  );
}

interface LogFileDraft {
  directory: string;
  filenamePattern: string;
  timestamps: boolean;
}

function sameLogFileDraft(a: LogFileDraft, b: LogFileDraft): boolean {
  return (
    a.directory.trim() === b.directory.trim() &&
    a.filenamePattern.trim() === b.filenamePattern.trim() &&
    a.timestamps === b.timestamps
  );
}

function LogFileSettings({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { data: status, isLoading } = useSessionLogFiles();
  const settings = status?.settings;
  const stored = useMemo(
    () =>
      settings
        ? {
            directory: settings.directory ?? '',
            filenamePattern: settings.filenamePattern,
            timestamps: settings.timestamps,
          }
        : undefined,
    [settings],
  );
  const {
    draft,
    dirty: edited,
    edit: set,
    saved,
  } = useSettingsDraft<LogFileDraft>(
    stored,
    { directory: '', filenamePattern: DEFAULT_SESSION_LOG_FILE_PATTERN, timestamps: false },
    sameLogFileDraft,
  );
  useEffect(() => onDirtyChange(edited), [edited, onDirtyChange]);
  const save = useSaveSessionLogFileSettings(() => {
    saved();
    showToast('success', 'Log file settings saved.');
  });
  const patternError = sessionLogFilePatternError(draft.filenamePattern);
  const example = patternError
    ? undefined
    : sessionLogFileName(draft.filenamePattern, {
        host: 'router1',
        title: 'Core router',
        kind: 'ssh',
        startedAt: new Date(),
      }).join('/');

  return (
    <SettingsGroup
      title="Log files"
      description="Plain-text logs written while a session runs, started from the terminal menu or for every session by the policies above. They are ordinary files: retention and quotas never remove them."
      flush
    >
      <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <TextField
          label="Log folder"
          value={draft.directory}
          onChange={(event) => set({ directory: event.target.value })}
          helperText="Leave blank for the default folder."
          placeholder={status?.activeDirectory}
          slotProps={{
            htmlInput: { style: { fontFamily: 'monospace' } },
            inputLabel: { shrink: true },
          }}
          fullWidth
        />
        <TextField
          label="File name"
          value={draft.filenamePattern}
          onChange={(event) => set({ filenamePattern: event.target.value })}
          error={!!patternError}
          helperText={
            patternError ??
            `{host}, {title}, {kind}, {date} and {time} are filled in; / starts a subfolder. Example: ${example}`
          }
          slotProps={{ htmlInput: { style: { fontFamily: 'monospace' } } }}
          fullWidth
        />
      </Box>
      <SettingRow
        label="Show timestamps (UTC)"
        labelFor="settings-log-file-timestamps"
        description="Prefix each line with the time it last changed, as in the clean log."
        control={
          <Switch
            id="settings-log-file-timestamps"
            size="small"
            checked={draft.timestamps}
            onChange={(event) => set({ timestamps: event.target.checked })}
          />
        }
      />
      <SaveBar
        dirty={edited}
        label="Save log file settings"
        disabled={isLoading || !status || !edited || !!patternError || save.isPending}
        onSave={() =>
          save.mutate({
            directory: draft.directory.trim() || undefined,
            filenamePattern: draft.filenamePattern.trim(),
            timestamps: draft.timestamps,
          })
        }
      />
    </SettingsGroup>
  );
}

interface HistoryStorageDraft {
  storageLocation: string;
  maxTotalGiB: string;
  minFreeGiB: string;
  minFreePercent: string;
  maxAgeDays: string;
}

const EMPTY_HISTORY_STORAGE_DRAFT: HistoryStorageDraft = {
  storageLocation: '',
  maxTotalGiB: '5',
  minFreeGiB: '2',
  minFreePercent: '5',
  maxAgeDays: '',
};

function sameHistoryStorageDraft(a: HistoryStorageDraft, b: HistoryStorageDraft): boolean {
  return (Object.keys(a) as (keyof HistoryStorageDraft)[]).every(
    (key) => a[key].trim() === b[key].trim(),
  );
}

function HistoryStorageSettings({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { data: status, isLoading } = useSessionHistoryStorage();
  // The status refetches for its usage figures; only the settings feed the form.
  const settings = status?.settings;
  const stored = useMemo(
    () =>
      settings
        ? {
            storageLocation: settings.storageLocation ?? '',
            maxTotalGiB: bytesToGiB(settings.maxTotalBytes),
            minFreeGiB: bytesToGiB(settings.minFreeBytes),
            minFreePercent: String(settings.minFreePercent),
            maxAgeDays: settings.maxAgeDays ? String(settings.maxAgeDays) : '',
          }
        : undefined,
    [settings],
  );
  const {
    draft,
    dirty: edited,
    edit: set,
    saved,
  } = useSettingsDraft(stored, EMPTY_HISTORY_STORAGE_DRAFT, sameHistoryStorageDraft);
  useEffect(() => onDirtyChange(edited), [edited, onDirtyChange]);
  const save = useSaveSessionHistorySettings((next) => {
    saved();
    showToast(
      'success',
      next.restartRequired
        ? 'History limits saved. Restart Muxus to use the new location.'
        : 'History storage limits saved.',
    );
  });

  const maxTotalBytes = gibToBytes(draft.maxTotalGiB);
  const minFreeBytes = gibToBytes(draft.minFreeGiB);
  const minFreePercent = Number(draft.minFreePercent);
  const maxAgeDays = draft.maxAgeDays ? Number(draft.maxAgeDays) : undefined;
  const valid =
    maxTotalBytes >= 64 * 1024 * 1024 &&
    minFreeBytes >= 0 &&
    minFreePercent >= 0 &&
    minFreePercent <= 100 &&
    (maxAgeDays === undefined ||
      (Number.isInteger(maxAgeDays) && maxAgeDays >= 1));

  return (
    <SettingsGroup
      title="Storage & retention"
      description="The quota counts compressed recordings, the search database and its WAL. Cleanup removes the oldest unpinned finished sessions down to about 85% of the limit."
      flush
    >
      <SettingRow
        label="Current usage"
        description={
          status ? (
            <>
              {formatStorageBytes(status.usageBytes)} used · {formatStorageBytes(status.freeBytes)} free
              <br />
              <Box component="span" sx={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
                {status.activeStorageLocation}
              </Box>
            </>
          ) : (
            <Skeleton width={220} />
          )
        }
      >
        {status?.warning ? (
          <Alert severity="warning" variant="outlined" sx={{ mt: 1.25 }}>
            {status.warning}
          </Alert>
        ) : null}
      </SettingRow>
      <Box sx={{ p: 2, pt: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <TextField
          label="History location"
          value={draft.storageLocation}
          onChange={(event) => set({ storageLocation: event.target.value })}
          helperText="Leave blank for the platform default. Takes effect after a restart; existing history stays at its old location."
          placeholder={status?.activeStorageLocation}
          slotProps={{ htmlInput: { style: { fontFamily: 'monospace' } } }}
          fullWidth
        />
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: 'repeat(4, minmax(0, 1fr))' },
            gap: 1.5,
          }}
        >
          <TextField
            label="Maximum history (GiB)"
            type="number"
            value={draft.maxTotalGiB}
            onChange={(event) => set({ maxTotalGiB: event.target.value })}
            slotProps={{ htmlInput: { min: 0.0625, step: 0.25 } }}
          />
          <TextField
            label="Minimum free (GiB)"
            type="number"
            value={draft.minFreeGiB}
            onChange={(event) => set({ minFreeGiB: event.target.value })}
            slotProps={{ htmlInput: { min: 0, step: 0.25 } }}
          />
          <TextField
            label="Minimum free (%)"
            type="number"
            value={draft.minFreePercent}
            onChange={(event) => set({ minFreePercent: event.target.value })}
            slotProps={{ htmlInput: { min: 0, max: 100, step: 1 } }}
          />
          <TextField
            label="Maximum age (days)"
            type="number"
            value={draft.maxAgeDays}
            onChange={(event) => set({ maxAgeDays: event.target.value })}
            placeholder="No limit"
            slotProps={{ htmlInput: { min: 1, step: 1 }, inputLabel: { shrink: true } }}
          />
        </Box>
        <Typography variant="caption" color="textSecondary" sx={{ mt: -1 }}>
          A blank maximum age keeps sessions indefinitely, subject to the size and free-space
          limits.
        </Typography>
      </Box>
      <SaveBar
        dirty={edited}
        label="Save storage limits"
        disabled={isLoading || !valid || !edited || save.isPending}
        onSave={() =>
          save.mutate({
            storageLocation: draft.storageLocation.trim() || undefined,
            maxTotalBytes,
            minFreeBytes,
            minFreePercent,
            maxAgeDays,
          })
        }
      />
    </SettingsGroup>
  );
}

const GIB = 1024 ** 3;

function gibToBytes(value: string): number {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0
    ? Math.round(number * GIB)
    : -1;
}

function bytesToGiB(value: number): string {
  return String(Number((value / GIB).toFixed(3)));
}

function formatStorageBytes(value: number): string {
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < GIB) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${(value / GIB).toFixed(2)} GiB`;
}
