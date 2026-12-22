import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Divider from '@mui/material/Divider';
import FormControl from '@mui/material/FormControl';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormLabel from '@mui/material/FormLabel';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import AltRouteOutlinedIcon from '@mui/icons-material/AltRouteOutlined';
import CloudDoneOutlinedIcon from '@mui/icons-material/CloudDoneOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import LaptopWindowsOutlinedIcon from '@mui/icons-material/LaptopWindowsOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import WorkspacesOutlinedIcon from '@mui/icons-material/WorkspacesOutlined';
import type { SvgIconComponent } from '@mui/icons-material';
import { useAppInfo } from '../api/queries.js';
import {
  MAX_TRANSFER_FILE_BYTES,
  createBackupDocument,
  createOpenSshExport,
  datedTransferFilename,
  fetchDataSummary,
  parseTransferDocument,
  restoreTransferDocument,
  saveTransferDocument,
  type RestoreSelection,
  type TransferConflictStrategy,
  type TransferDocument,
} from '../data-transfer.js';
import { saveTextFile } from '../save-file.js';
import { muxusStateStorage } from '../state/persist-storage.js';
import { errorDetails, showToast } from '../state/toast.js';
import { SettingRow, SettingsGroup, SettingsPage } from './SettingsLayout.js';
import { SharedSessionsGroup } from './SharedSessionsGroup.js';

const LAST_BACKUP_KEY = 'muxus-last-backup-at';

type BusyAction = 'backup' | 'openssh' | null;

interface PendingFile {
  document: TransferDocument;
  filename: string;
}

export function DataTransferSection({
  onImportMobaXterm,
  onImportSecureCrt,
}: {
  onImportMobaXterm: () => void;
  onImportSecureCrt: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: appInfo } = useAppInfo();
  const { data: summary, isLoading: summaryLoading } = useQuery({
    queryKey: ['data-transfer-summary'],
    queryFn: fetchDataSummary,
    staleTime: 10_000,
  });
  const restoreInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [dragActive, setDragActive] = useState(false);
  const [pending, setPending] = useState<PendingFile | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve(muxusStateStorage.getItem(LAST_BACKUP_KEY)).then(
      (value) => {
        if (
          active &&
          value &&
          !Number.isNaN(Date.parse(value))
        ) {
          setLastBackup(value);
        }
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const createBackup = async () => {
    setBusy('backup');
    try {
      const document = await createBackupDocument(appInfo?.version);
      saveTransferDocument(document, datedTransferFilename());
      muxusStateStorage.setItem(LAST_BACKUP_KEY, document.createdAt);
      setLastBackup(document.createdAt);
      showToast('success', 'Backup saved.');
    } catch (error) {
      showToast(
        'error',
        error instanceof Error ? error.message : 'Could not create the backup.',
        errorDetails(error),
      );
    } finally {
      setBusy(null);
    }
  };

  const exportOpenSsh = async () => {
    setBusy('openssh');
    try {
      const text = await createOpenSshExport();
      const date = new Date().toISOString().slice(0, 10);
      saveTextFile(
        `muxus-openssh-connections-${date}.conf`,
        text,
        'text/plain',
      );
      showToast('success', 'OpenSSH config export saved.');
    } catch (error) {
      showToast(
        'error',
        error instanceof Error
          ? error.message
          : 'Could not export the connections.',
        errorDetails(error),
      );
    } finally {
      setBusy(null);
    }
  };

  const readFile = async (file: File) => {
    if (file.size > MAX_TRANSFER_FILE_BYTES) {
      showToast('error', 'That file is too large for a Muxus settings transfer.');
      return;
    }
    try {
      const document = parseTransferDocument(await file.text());
      setPending({ document, filename: file.name });
    } catch (error) {
      showToast(
        'error',
        error instanceof Error ? error.message : 'Could not read that file.',
        errorDetails(error),
      );
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files[0];
    if (file) void readFile(file);
  };

  const invalidateRestoredData = () => {
    void queryClient.invalidateQueries({ queryKey: ['ssh-config'] });
    void queryClient.invalidateQueries({ queryKey: ['saved-host-profiles'] });
    void queryClient.invalidateQueries({ queryKey: ['tunnels'] });
    void queryClient.invalidateQueries({
      queryKey: ['session-logging-policy'],
    });
    void queryClient.invalidateQueries({
      queryKey: ['session-history-storage'],
    });
    void queryClient.invalidateQueries({ queryKey: ['session-log-files'] });
    void queryClient.invalidateQueries({ queryKey: ['password-managers'] });
    void queryClient.invalidateQueries({ queryKey: ['scripts'] });
    void queryClient.invalidateQueries({ queryKey: ['management-requests'] });
    void queryClient.invalidateQueries({
      queryKey: ['data-transfer-summary'],
    });
  };

  const statLine = summaryLoading
    ? 'Reading your Muxus data…'
    : summary
      ? [
          plural(summary.connections, 'connection'),
          plural(summary.tunnels, 'tunnel'),
        ].join('  ·  ')
      : 'Settings, connections, workspaces, tunnels and logging policies';

  return (
    <SettingsPage
      title="Backup & import"
      description="Keep one portable copy of your Muxus setup and restore everything or only the parts you need, or bring hosts over from another client."
    >
      <SettingsGroup title="Backup & restore">
        <SettingRow
          label="Back up your setup"
          description={
            <>
              {statLine}. One portable file, ready for another Muxus install.
              <br />
              {lastBackup ? `Last backup: ${friendlyDate(lastBackup)}.` : 'No backup yet.'}
            </>
          }
          control={
            <Button
              variant="contained"
              startIcon={
                busy === 'backup' ? (
                  <CircularProgress size={14} color="inherit" />
                ) : (
                  <DownloadOutlinedIcon />
                )
              }
              disabled={busy !== null}
              onClick={() => void createBackup()}
            >
              {busy === 'backup' ? 'Creating…' : 'Create backup'}
            </Button>
          }
        />
        <Box
          className="settings-row"
          onDragEnter={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              setDragActive(false);
            }
          }}
          onDrop={handleDrop}
          sx={(theme) => ({
            outline: dragActive ? `2px dashed ${theme.palette.primary.main}` : 'none',
            outlineOffset: -4,
            bgcolor: dragActive ? alpha(theme.palette.primary.main, 0.07) : undefined,
          })}
        >
          <SettingRow
            label="Restore a backup"
            description="Review what is inside, then restore everything or only the categories you need. You can also drop a backup file here."
            control={
              <Button
                variant="outlined"
                startIcon={<UploadFileOutlinedIcon />}
                disabled={busy !== null}
                onClick={() => restoreInput.current?.click()}
              >
                Choose backup
              </Button>
            }
          />
          <input
            ref={restoreInput}
            hidden
            type="file"
            accept=".muxus,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void readFile(file);
              event.target.value = '';
            }}
          />
        </Box>
      </SettingsGroup>

      <SettingsGroup title="Export">
        <SettingRow
          label="OpenSSH config"
          description="SSH hosts as a standard ssh_config for other SSH clients. Muxus-specific settings stay in the backup."
          control={
            <Button
              variant="outlined"
              startIcon={
                busy === 'openssh' ? (
                  <CircularProgress size={14} color="inherit" />
                ) : (
                  <DnsOutlinedIcon />
                )
              }
              disabled={busy !== null}
              onClick={() => void exportOpenSsh()}
            >
              {busy === 'openssh' ? 'Exporting…' : 'Export OpenSSH'}
            </Button>
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Import from other clients">
        <SettingRow
          label="MobaXterm"
          description="Bring sessions over as hosts, from a local Windows installation or a MobaXterm session file."
          control={
            <Button
              variant="outlined"
              startIcon={<LaptopWindowsOutlinedIcon />}
              onClick={onImportMobaXterm}
            >
              Import hosts
            </Button>
          }
        />
        <SettingRow
          label="SecureCRT"
          description="Bring SSH, Telnet and serial sessions over as hosts, and button bars as commands, from a SecureCRT XML settings export."
          control={
            <Button
              variant="outlined"
              startIcon={<TerminalOutlinedIcon />}
              onClick={onImportSecureCrt}
            >
              Import hosts
            </Button>
          }
        />
      </SettingsGroup>

      <SharedSessionsGroup />

      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', mt: -1.5 }}>
        <LockOutlinedIcon sx={{ fontSize: 15, mt: '2px', color: 'text.secondary' }} />
        <Typography variant="caption" color="textSecondary">
          Backups never include private key files, passwords or recorded session history. Key
          file paths are kept so profiles still know where to look, and the links of your shared
          hosts are included.
        </Typography>
      </Stack>

      {pending ? (
        <RestoreReviewDialog
          key={`${pending.filename}:${pending.document.createdAt}`}
          pending={pending}
          onClose={() => setPending(null)}
          onRestored={invalidateRestoredData}
        />
      ) : null}
    </SettingsPage>
  );
}

function RestoreReviewDialog({
  pending,
  onClose,
  onRestored,
}: {
  pending: PendingFile;
  onClose: () => void;
  onRestored: () => void;
}) {
  const [selection, setSelection] = useState<RestoreSelection>({
    preferences: true,
    connections: true,
    tunnels: true,
    logging: true,
    workspaces: true,
    library: true,
  });
  const [conflicts, setConflicts] =
    useState<TransferConflictStrategy>('keep');
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connectionCount =
    pending.document.data.sshHosts.length +
    pending.document.data.savedHosts.length;
  const proxyCommandCount =
    pending.document.data.sshHosts.filter(
      (host) => !!host.options.proxyCommand?.trim(),
    ).length +
    pending.document.data.savedHosts.filter(
      (host) =>
        host.profile.kind === 'ssh' &&
        !!host.profile.proxyCommand?.trim(),
    ).length;
  const categories = [
    {
      key: 'preferences' as const,
      icon: SettingsOutlinedIcon,
      label: 'App settings',
      detail: 'Appearance, terminal, behavior, shortcuts and global highlighting',
      count: undefined,
    },
    {
      key: 'connections' as const,
      icon: DnsOutlinedIcon,
      label: 'Connections',
      detail: 'Hosts of every kind, folder defaults and password manager links',
      count: connectionCount,
    },
    {
      key: 'tunnels' as const,
      icon: AltRouteOutlinedIcon,
      label: 'Tunnels',
      detail: 'Saved port-forwarding definitions',
      count: pending.document.data.tunnels.length,
    },
    {
      key: 'logging' as const,
      icon: HistoryOutlinedIcon,
      label: 'Logging settings',
      detail: 'Policies and retention limits; no recordings',
      count: pending.document.data.loggingPolicies.length,
    },
    {
      key: 'workspaces' as const,
      icon: WorkspacesOutlinedIcon,
      label: 'Workspaces',
      detail: 'Saved layouts; one that is open in a window is left as it is',
      count: pending.document.data.workspaces?.length ?? 0,
    },
    {
      key: 'library' as const,
      icon: TerminalOutlinedIcon,
      label: 'Scripts and saved requests',
      detail: 'Scripts for many hosts, saved NETCONF and gNMI requests',
      count:
        (pending.document.data.scripts?.length ?? 0) +
        (pending.document.data.managementRequests?.length ?? 0),
    },
  ];
  const selectedCount = Object.values(selection).filter(Boolean).length;

  const restore = async () => {
    setRestoring(true);
    setError(null);
    try {
      const result = await restoreTransferDocument(
        pending.document,
        selection,
        conflicts,
      );
      onRestored();
      const summary = [
        result.added ? `${result.added} added` : '',
        result.updated ? `${result.updated} updated` : '',
        result.skipped ? `${result.skipped} kept` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      showToast(
        'success',
        `Restore complete${summary ? ` — ${summary}` : ''}.`,
      );
      onClose();
    } catch (restoreError) {
      setError(
        restoreError instanceof Error
          ? restoreError.message
          : 'The transfer could not be completed.',
      );
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Dialog
      open
      onClose={restoring ? undefined : onClose}
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle sx={{ pb: 1 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <IconTile icon={CloudDoneOutlinedIcon} tone="success" compact />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Restore this backup?
            </Typography>
            <Typography variant="caption" color="textSecondary" noWrap>
              {pending.filename} · {friendlyDate(pending.document.createdAt)}
              {pending.document.appVersion
                ? ` · Muxus ${pending.document.appVersion}`
                : ''}
            </Typography>
          </Box>
        </Stack>
      </DialogTitle>
      <DialogContent dividers sx={{ py: 0 }}>
        <List disablePadding>
          {categories.map((category) => (
            <ListItem
              key={category.key}
              disableGutters
              secondaryAction={
                category.count === undefined ? null : (
                  <Chip
                    variant="outlined"
                    label={category.count}
                    sx={{ minWidth: 36 }}
                  />
                )
              }
              sx={{ py: 0.5, pr: 6 }}
            >
              <Checkbox
                edge="start"
                checked={selection[category.key]}
                onChange={(event) =>
                  setSelection((current) => ({
                    ...current,
                    [category.key]: event.target.checked,
                  }))
                }
                slotProps={{
                  input: { 'aria-label': `Restore ${category.label}` },
                }}
              />
              <ListItemIcon sx={{ minWidth: 36 }}>
                <category.icon fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={category.label}
                secondary={category.detail}
                slotProps={{ primary: { variant: 'body2' } }}
              />
            </ListItem>
          ))}
        </List>

        <Divider />
        <FormControl sx={{ py: 2, width: '100%' }}>
          <FormLabel
            sx={{
              color: 'text.primary',
              typography: 'subtitle2',
              fontWeight: 700,
            }}
          >
            When an item already exists
          </FormLabel>
          <RadioGroup
            value={conflicts}
            onChange={(event) =>
              setConflicts(event.target.value as TransferConflictStrategy)
            }
          >
            <FormControlLabel
              value="keep"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2">Keep the current item</Typography>
                  <Typography variant="caption" color="textSecondary">
                    Safest. Only missing items are added.
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              value="replace"
              control={<Radio size="small" />}
              label={
                <Box>
                  <Typography variant="body2">
                    Replace it with the file’s version
                  </Typography>
                  <Typography variant="caption" color="textSecondary">
                    Matches by SSH alias or Muxus item ID.
                  </Typography>
                </Box>
              }
            />
          </RadioGroup>
          {selection.preferences || selection.logging ? (
            <Typography
              variant="caption"
              color="textSecondary"
              sx={{ mt: 0.5 }}
            >
              App and logging settings are replaced when selected; the choice
              above applies to everything else.
            </Typography>
          ) : null}
        </FormControl>

        <Alert severity="info" sx={{ mb: 2 }}>
          This is a merge: items that are not in the file are never deleted.
          Active terminal sessions are not interrupted.
        </Alert>
        {selection.connections && proxyCommandCount > 0 ? (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {proxyCommandCount}{' '}
            {proxyCommandCount === 1 ? 'connection contains' : 'connections contain'} a
            ProxyCommand. Muxus does not run it during restore, but it will run as a local
            shell command when that connection is opened. Restore only backups you trust.
          </Alert>
        ) : null}
        {error ? (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error} Some items may already have been restored; it is safe to
            review the file and try again.
          </Alert>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 2.5, py: 1.5 }}>
        <Button onClick={onClose} disabled={restoring}>
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={restoring || selectedCount === 0}
          startIcon={
            restoring ? (
              <CircularProgress size={14} color="inherit" />
            ) : (
              <CloudDoneOutlinedIcon />
            )
          }
          onClick={() => void restore()}
        >
          {restoring ? 'Restoring…' : 'Restore selected'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function IconTile({
  icon: Icon,
  tone,
  compact = false,
}: {
  icon: SvgIconComponent;
  tone: 'primary' | 'secondary' | 'success';
  compact?: boolean;
}) {
  return (
    <Box
      sx={(theme) => ({
        width: compact ? 34 : 40,
        height: compact ? 34 : 40,
        borderRadius: compact ? 1 : 1.25,
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
        color: theme.palette[tone].main,
        bgcolor: alpha(theme.palette[tone].main, 0.12),
      })}
    >
      <Icon fontSize={compact ? 'small' : 'medium'} />
    </Box>
  );
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function friendlyDate(value: string): string {
  const date = new Date(value);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  return new Intl.DateTimeFormat(undefined, {
    ...(sameDay
      ? {}
      : { year: 'numeric', month: 'short', day: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
