import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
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
import Paper from '@mui/material/Paper';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ArrowBackOutlinedIcon from '@mui/icons-material/ArrowBackOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import FlashOnOutlinedIcon from '@mui/icons-material/FlashOnOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import { decodeImportedText } from '@muxus/shared';
import { useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import {
  importedCommandBarGroup,
  mergeImportedCommandBars,
} from '../command-button-import.js';
import {
  restoreImportedConnections,
  type PortableConnections,
  type TransferConflictStrategy,
} from '../data-transfer.js';
import type {
  ImportedCommandBar,
  ImportedSession,
  ImportedSessionParseResult,
  ImportedSshStorage,
  SkippedImportedSession,
} from '../session-import.js';
import { usePrefsStore } from '../state/prefs.js';
import { errorDetails, showToast } from '../state/toast.js';
import { hostKindIcon } from './host-kind-icon.js';

export interface SessionImportSource {
  source: string;
  content: string;
}

interface PendingImport<T extends ImportedSession> {
  source: string;
  parsed: ImportedSessionParseResult<T>;
}

interface AutoImportSource {
  icon: React.ReactNode;
  title: string;
  description: string;
  load: () => Promise<SessionImportSource | undefined>;
}

const SKIPPED_SESSIONS_PER_PAGE = 50;

export function SessionImportDialog<T extends ImportedSession>({
  onClose,
  vendorName,
  icon,
  idleSubtitle,
  sourceIntro,
  fileDescription,
  fileAccept,
  maxBytes,
  reviewNotice,
  privacyNotice,
  parse,
  connections,
  autoSource,
}: {
  onClose: () => void;
  vendorName: string;
  icon: React.ReactNode;
  idleSubtitle: string;
  sourceIntro: string;
  fileDescription: string;
  fileAccept: string;
  maxBytes: number;
  reviewNotice: string;
  privacyNotice: string;
  parse: (content: string) => ImportedSessionParseResult<T>;
  connections: (
    sessions: readonly T[],
    sshStorage: ImportedSshStorage,
  ) => PortableConnections;
  autoSource?: AutoImportSource;
}) {
  const queryClient = useQueryClient();
  const { data: sshConfig } = useSshConfig();
  const { data: savedProfiles } = useSavedHostProfiles();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingImport<T> | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selectedBars, setSelectedBars] = useState<ReadonlySet<string>>(new Set());
  const commandButtonGroups = usePrefsStore((state) => state.commandButtonGroups);
  const commandButtons = usePrefsStore((state) => state.commandButtons);
  const setPrefs = usePrefsStore((state) => state.set);
  const [conflicts, setConflicts] = useState<TransferConflictStrategy>('keep');
  const [sshStorage, setSshStorage] = useState<ImportedSshStorage>('muxus');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<'detect' | 'file' | 'import' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const existingAliases = useMemo(
    () => new Set(sshConfig?.hosts.flatMap((host) => host.aliases) ?? []),
    [sshConfig?.hosts],
  );
  const existingProfileIds = useMemo(
    () => new Set(savedProfiles?.profiles.map((profile) => profile.id) ?? []),
    [savedProfiles?.profiles],
  );
  const localShellProfiles = usePrefsStore((state) => state.localShellProfiles);
  const existingLocalProfileIds = useMemo(
    () => new Set(localShellProfiles.map((profile) => profile.id)),
    [localShellProfiles],
  );
  const isConflict = useCallback(
    (session: T) => {
      if (session.kind === 'local') return existingLocalProfileIds.has(session.profileId);
      const converted = connections([session], sshStorage);
      if (converted.localShellProfiles?.[0]) {
        return existingLocalProfileIds.has(converted.localShellProfiles[0].id);
      }
      const profile = converted.savedHosts[0];
      if (profile) return existingProfileIds.has(profile.id);
      const sshHost = converted.sshHosts[0];
      return sshHost ? existingAliases.has(sshHost.alias) : false;
    },
    [connections, existingAliases, existingLocalProfileIds, existingProfileIds, sshStorage],
  );
  const conflictingSessions = useMemo(
    () => pending?.parsed.sessions.filter(isConflict) ?? [],
    [isConflict, pending?.parsed.sessions],
  );
  const commandBars = useMemo(() => pending?.parsed.commandBars ?? [], [pending]);
  /** Bars an earlier import already brought in, whether as a group or into Default. */
  const importedBarIds = useMemo(
    () =>
      new Set(
        commandBars
          .filter((bar) => importedCommandBarGroup(bar, { commandButtonGroups, commandButtons }))
          .map((bar) => bar.id),
      ),
    [commandBars, commandButtonGroups, commandButtons],
  );
  const conflictingBars = commandBars.filter((bar) => importedBarIds.has(bar.id));
  const filteredSessions = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!pending || !needle) return pending?.parsed.sessions ?? [];
    return pending.parsed.sessions.filter((session) =>
      searchableSessionValues(session).some((value) => value?.toLowerCase().includes(needle)),
    );
  }, [pending, search]);
  // Jump hosts of RDP/VNC sessions are SSH hosts too, so they follow this choice.
  const hasSshHosts =
    pending?.parsed.sessions.some(
      (session) =>
        session.kind === 'ssh' ||
        (session.kind !== 'serial' && session.kind !== 'local' && session.jumpHost),
    ) ?? false;

  const review = (content: string, source: string) => {
    const parsed = parse(content);
    setPending({ source, parsed });
    setSelected(new Set(parsed.sessions.map((session) => session.id)));
    setSelectedBars(new Set(parsed.commandBars?.map((bar) => bar.id) ?? []));
    setSearch('');
    setError(null);
  };

  const detectLocal = async () => {
    if (!autoSource) return;
    setBusy('detect');
    setError(null);
    try {
      const source = await autoSource.load();
      if (source) review(source.content, source.source);
    } catch (detectError) {
      setError(messageFrom(detectError, `Could not read local ${vendorName} sessions.`));
    } finally {
      setBusy(null);
    }
  };

  const readFile = async (file: File) => {
    if (file.size > maxBytes) {
      setError(`That ${vendorName} file is larger than ${formatMegabytes(maxBytes)} MB.`);
      return;
    }
    setBusy('file');
    setError(null);
    try {
      review(decodeImportedText(await file.arrayBuffer()), file.name);
    } catch (fileError) {
      setError(messageFrom(fileError, `Could not read that ${vendorName} file.`));
    } finally {
      setBusy(null);
    }
  };

  const toggleSession = (session: T) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(session.id)) next.delete(session.id);
      else next.add(session.id);
      return next;
    });
  };

  const toggleBar = (bar: ImportedCommandBar) => {
    setSelectedBars((current) => {
      const next = new Set(current);
      if (next.has(bar.id)) next.delete(bar.id);
      else next.add(bar.id);
      return next;
    });
  };

  const importSessions = async () => {
    if (!pending) return;
    const included = pending.parsed.sessions.filter((session) => selected.has(session.id));
    const bars = commandBars.filter((bar) => selectedBars.has(bar.id));
    if (included.length === 0 && bars.length === 0) return;
    setBusy('import');
    setError(null);
    try {
      const summary: string[] = [];
      // Work out the button groups first but save them only after the hosts
      // were stored, so a failed host import leaves nothing half-imported.
      const current = usePrefsStore.getState();
      const merged =
        bars.length > 0
          ? mergeImportedCommandBars(current, bars, conflicts, vendorName)
          : undefined;
      if (included.length > 0) {
        // Point each host at wherever its bar ends up: its own group, the
        // Default group, or nowhere when the bar is not imported.
        const state = merged ?? current;
        const barGroups = new Map(
          commandBars.map((bar) => [bar.id, importedCommandBarGroup(bar, state)]),
        );
        const linked = included.map((session) => {
          if (!session.commandButtonGroup) return session;
          const { commandButtonGroup: barId, ...rest } = session;
          const groupId = barGroups.get(barId);
          return (groupId ? { ...rest, commandButtonGroup: groupId } : rest) as T;
        });
        const result = await restoreImportedConnections(
          connections(linked, sshStorage),
          conflicts,
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['ssh-config'] }),
          queryClient.invalidateQueries({ queryKey: ['saved-host-profiles'] }),
          queryClient.invalidateQueries({ queryKey: ['data-transfer-summary'] }),
        ]);
        summary.push(
          ...[
            result.added ? `${result.added} added` : '',
            result.updated ? `${result.updated} replaced` : '',
            result.skipped ? `${result.skipped} kept` : '',
          ].filter(Boolean),
        );
      }
      if (merged) {
        setPrefs({
          commandButtonGroups: merged.commandButtonGroups,
          commandButtons: merged.commandButtons,
        });
        const groups = merged.added + merged.replaced;
        if (groups) summary.push(`${groups} button ${groups === 1 ? 'group' : 'groups'}`);
        if (merged.droppedButtons > 0) {
          showToast(
            'warning',
            `${merged.droppedButtons} imported ${merged.droppedButtons === 1 ? 'command' : 'commands'} did not fit within the command button limits.`,
          );
        }
      }
      const text = summary.join(' · ');
      showToast('success', `${vendorName} import complete${text ? ` — ${text}` : ''}.`);
      onClose();
    } catch (importError) {
      const message = messageFrom(
        importError,
        `The ${vendorName} sessions could not be imported.`,
      );
      setError(message);
      showToast('error', message, errorDetails(importError));
    } finally {
      setBusy(null);
    }
  };

  const selectedCount = selected.size;
  const selectedBarCount = commandBars.filter((bar) => selectedBars.has(bar.id)).length;
  const close = busy ? undefined : onClose;

  return (
    <Dialog open onClose={close} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pb: 1 }}>
        <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
          {pending ? (
            <Button
              size="small"
              startIcon={<ArrowBackOutlinedIcon />}
              onClick={() => {
                setPending(null);
                setError(null);
              }}
              disabled={busy !== null}
            >
              Back
            </Button>
          ) : (
            icon
          )}
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Import from {vendorName}
            </Typography>
            <Typography variant="caption" color="textSecondary">
              {pending
                ? `${pending.parsed.sessions.length} supported sessions from ${pending.source}`
                : idleSubtitle}
            </Typography>
          </Box>
        </Stack>
      </DialogTitle>

      <DialogContent dividers>
        {pending ? (
          <Stack spacing={2}>
            <Alert severity="info">{reviewNotice}</Alert>
            {pending.parsed.ignoredCount > 0 ? (
              <Alert severity="warning">
                <Typography variant="body2">
                  {pending.parsed.ignoredCount} unsupported or incomplete{' '}
                  {pending.parsed.ignoredCount === 1 ? 'session was' : 'sessions were'} skipped.
                </Typography>
                <SkippedSessionList sessions={pending.parsed.skippedSessions} />
              </Alert>
            ) : null}

            {hasSshHosts ? (
              <FormControl>
                <FormLabel>Store imported SSH hosts in</FormLabel>
                <RadioGroup
                  row
                  value={sshStorage}
                  onChange={(event) =>
                    setSshStorage(event.target.value as ImportedSshStorage)
                  }
                >
                  <FormControlLabel
                    value="muxus"
                    control={<Radio />}
                    label="Muxus app data only"
                  />
                  <FormControlLabel
                    value="openssh"
                    control={<Radio />}
                    label="OpenSSH config"
                  />
                </RadioGroup>
                <Typography variant="caption" color="textSecondary">
                  {sshStorage === 'muxus'
                    ? 'SSH connection settings stay in the Muxus database; ssh_config is not changed.'
                    : 'Creates standard Host blocks that also work with ssh in any terminal.'}
                </Typography>
              </FormControl>
            ) : null}

            {pending.parsed.sessions.length > 0 ? (
              <>
              <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                <TextField
                  size="small"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Filter sessions"
                  sx={{ flex: 1 }}
                  slotProps={{
                    input: {
                      startAdornment: (
                        <SearchOutlinedIcon sx={{ mr: 1, fontSize: 19, color: 'text.secondary' }} />
                      ),
                    },
                  }}
                />
                <Button
                  size="small"
                  onClick={() =>
                    setSelected(
                      selected.size === pending.parsed.sessions.length
                        ? new Set()
                        : new Set(pending.parsed.sessions.map((session) => session.id)),
                    )
                  }
                >
                  {selected.size === pending.parsed.sessions.length
                    ? 'Clear selection'
                    : 'Select all'}
                </Button>
              </Stack>

              <Paper variant="outlined" sx={{ maxHeight: 330, overflowY: 'auto' }}>
                <List disablePadding>
                  {filteredSessions.map((session, index) => {
                    const conflict = isConflict(session);
                    return (
                      <Box key={session.id}>
                        {index > 0 ? <Divider /> : null}
                        <ListItem
                          secondaryAction={
                            conflict ? <Chip size="small" color="warning" label="Already exists" /> : null
                          }
                          sx={{
                            pr: conflict ? 16 : 2,
                            contentVisibility: 'auto',
                            containIntrinsicSize: '56px',
                          }}
                        >
                          <ListItemIcon sx={{ minWidth: 38 }}>
                            <Checkbox
                              edge="start"
                              checked={selected.has(session.id)}
                              onChange={() => toggleSession(session)}
                              slotProps={{ input: { 'aria-label': `Import ${session.name}` } }}
                            />
                          </ListItemIcon>
                          <ListItemText
                            primary={
                              <Stack
                                component="span"
                                direction="row"
                                spacing={1}
                                sx={{ alignItems: 'center' }}
                              >
                                <Typography component="span" variant="body2" sx={{ fontWeight: 650 }}>
                                  {session.name}
                                </Typography>
                                {session.kind !== 'ssh' ? (
                                  <SessionKindChip kind={session.kind} />
                                ) : null}
                                {session.folder ? (
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    icon={<FolderOutlinedIcon />}
                                    label={session.folder}
                                  />
                                ) : null}
                              </Stack>
                            }
                            secondary={sessionDetails(session)}
                          />
                        </ListItem>
                      </Box>
                    );
                  })}
                </List>
                {filteredSessions.length === 0 ? (
                  <Typography variant="body2" color="textSecondary" sx={{ p: 3, textAlign: 'center' }}>
                    No sessions match that filter.
                  </Typography>
                ) : null}
              </Paper>
              </>
            ) : null}

            {commandBars.length > 0 ? (
              <CommandBarList
                bars={commandBars}
                selected={selectedBars}
                existing={importedBarIds}
                onToggle={toggleBar}
              />
            ) : null}

            {conflictingSessions.length > 0 || conflictingBars.length > 0 ? (
              <FormControl>
                <FormLabel>
                  When Muxus already has a matching host or button group from {vendorName}
                </FormLabel>
                <RadioGroup
                  row
                  value={conflicts}
                  onChange={(event) => setConflicts(event.target.value as TransferConflictStrategy)}
                >
                  <FormControlLabel
                    value="keep"
                    control={<Radio />}
                    label={`Keep existing (${conflictingSessions.length + conflictingBars.length})`}
                  />
                  <FormControlLabel value="replace" control={<Radio />} label="Replace existing" />
                </RadioGroup>
              </FormControl>
            ) : null}
          </Stack>
        ) : (
          <Stack spacing={2}>
            <Typography variant="body2" color="textSecondary">
              {sourceIntro}
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: autoSource ? 'repeat(2, minmax(0, 1fr))' : '1fr',
                gap: 1.5,
              }}
            >
              {autoSource ? (
                <SourceCard
                  icon={autoSource.icon}
                  title={autoSource.title}
                  description={autoSource.description}
                  action={
                    <Button
                      variant="contained"
                      disabled={busy !== null}
                      startIcon={
                        busy === 'detect' ? (
                          <CircularProgress size={15} color="inherit" />
                        ) : (
                          <SearchOutlinedIcon />
                        )
                      }
                      onClick={() => void detectLocal()}
                    >
                      {busy === 'detect' ? 'Looking…' : 'Find sessions'}
                    </Button>
                  }
                />
              ) : null}
              <SourceCard
                icon={<UploadFileOutlinedIcon color="secondary" />}
                title={`${vendorName} file`}
                description={fileDescription}
                action={
                  <Button
                    variant="outlined"
                    disabled={busy !== null}
                    startIcon={
                      busy === 'file' ? (
                        <CircularProgress size={15} color="inherit" />
                      ) : (
                        <UploadFileOutlinedIcon />
                      )
                    }
                    onClick={() => fileInput.current?.click()}
                  >
                    Choose file
                  </Button>
                }
              />
            </Box>
            <input
              ref={fileInput}
              hidden
              type="file"
              accept={fileAccept}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void readFile(file);
                event.target.value = '';
              }}
            />
            <Alert severity="info">{privacyNotice}</Alert>
          </Stack>
        )}

        {error ? (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        ) : null}
      </DialogContent>

      <DialogActions>
        <Button onClick={close} disabled={busy !== null}>
          Cancel
        </Button>
        {pending ? (
          <Button
            variant="contained"
            startIcon={
              busy === 'import' ? <CircularProgress size={15} color="inherit" /> : <DnsOutlinedIcon />
            }
            disabled={busy !== null || selectedCount + selectedBarCount === 0}
            onClick={() => void importSessions()}
          >
            {busy === 'import' ? 'Importing…' : importLabel(selectedCount, selectedBarCount)}
          </Button>
        ) : null}
      </DialogActions>
    </Dialog>
  );
}

function searchableSessionValues(session: ImportedSession): Array<string | undefined> {
  if (session.kind === 'local') {
    return [session.name, session.shell, session.cwd, session.folder, ...session.args];
  }
  if (session.kind === 'serial') {
    return [session.name, session.path, String(session.baudRate), session.folder];
  }
  return [
    session.name,
    session.kind === 'ssh' ? session.alias : session.kind.toUpperCase(),
    session.host,
    session.username,
    session.folder,
    session.jumpHost?.name,
  ];
}

const SESSION_KIND_LABELS = {
  serial: 'Serial',
  rdp: 'RDP',
  vnc: 'VNC',
  telnet: 'Telnet',
  local: 'Local shell',
} as const;

function importLabel(sessions: number, bars: number): string {
  const parts = [
    sessions || !bars ? `${sessions} ${sessions === 1 ? 'session' : 'sessions'}` : '',
    bars ? `${bars} button ${bars === 1 ? 'bar' : 'bars'}` : '',
  ].filter(Boolean);
  return `Import ${parts.join(' and ')}`;
}

function commandBarDetails(bar: ImportedCommandBar): string {
  const notes = bar.buttons.filter((button) => button.warnings.length > 0).length;
  return [
    `${bar.buttons.length} ${bar.buttons.length === 1 ? 'command' : 'commands'}`,
    bar.skipped.length ? `${bar.skipped.length} skipped` : '',
    notes ? `${notes} with notes` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Bars with their skipped buttons and conversion notes, one checkbox per bar. */
function CommandBarList({
  bars,
  selected,
  existing,
  onToggle,
}: {
  bars: readonly ImportedCommandBar[];
  selected: ReadonlySet<string>;
  existing: ReadonlySet<string>;
  onToggle: (bar: ImportedCommandBar) => void;
}) {
  return (
    <Box>
      <FormLabel component="div" sx={{ mb: 0.75 }}>
        Button bars → command button groups
      </FormLabel>
      <Paper variant="outlined" sx={{ maxHeight: 260, overflowY: 'auto' }}>
        <List disablePadding aria-label="Button bars">
          {bars.map((bar, index) => {
            const notes = [
              ...bar.skipped.map((skipped) => `${skipped.label || 'Button'}: ${skipped.reason}`),
              ...bar.buttons.flatMap((button) =>
                button.warnings.map((warning) => `${button.label || 'Button'}: ${warning}`),
              ),
            ];
            const conflict = existing.has(bar.id);
            return (
              <Box key={bar.id}>
                {index > 0 ? <Divider /> : null}
                <ListItem
                  secondaryAction={
                    conflict ? <Chip size="small" color="warning" label="Already exists" /> : null
                  }
                  sx={{ pr: conflict ? 16 : 2, alignItems: 'flex-start' }}
                >
                  <ListItemIcon sx={{ minWidth: 38 }}>
                    <Checkbox
                      edge="start"
                      checked={selected.has(bar.id)}
                      onChange={() => onToggle(bar)}
                      slotProps={{ input: { 'aria-label': `Import button bar ${bar.name}` } }}
                    />
                  </ListItemIcon>
                  <ListItemText
                    primary={
                      <Stack component="span" direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <FlashOnOutlinedIcon fontSize="small" color="action" />
                        <Typography component="span" variant="body2" sx={{ fontWeight: 650 }}>
                          {bar.name}
                        </Typography>
                      </Stack>
                    }
                    secondary={
                      <>
                        {commandBarDetails(bar)}
                        {notes.length > 0 ? (
                          <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2 }}>
                            {notes.slice(0, 20).map((note, noteIndex) => (
                              <li key={noteIndex}>{note}</li>
                            ))}
                            {notes.length > 20 ? <li>…and {notes.length - 20} more</li> : null}
                          </Box>
                        ) : null}
                      </>
                    }
                    slotProps={{ secondary: { component: 'div' } }}
                  />
                </ListItem>
              </Box>
            );
          })}
        </List>
      </Paper>
    </Box>
  );
}

function SessionKindChip({ kind }: { kind: keyof typeof SESSION_KIND_LABELS }) {
  const Icon = kind === 'local' ? ComputerOutlinedIcon : hostKindIcon(kind);
  return (
    <Chip size="small" variant="outlined" icon={<Icon />} label={SESSION_KIND_LABELS[kind]} />
  );
}

function skippedSessionName(session: SkippedImportedSession): string {
  return session.folder ? `${session.folder}/${session.name}` : session.name;
}

function SkippedSessionList({ sessions }: { sessions: readonly SkippedImportedSession[] }) {
  const [page, setPage] = useState(0);
  const pageCount = Math.ceil(sessions.length / SKIPPED_SESSIONS_PER_PAGE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const start = currentPage * SKIPPED_SESSIONS_PER_PAGE;
  const end = Math.min(start + SKIPPED_SESSIONS_PER_PAGE, sessions.length);
  const visibleSessions = sessions.slice(start, end);

  return (
    <>
      <Box
        component="ul"
        aria-label="Skipped sessions"
        sx={{ m: 0, mt: 1, p: 0, maxHeight: 180, overflowY: 'auto', listStyle: 'none' }}
      >
        {visibleSessions.map((session) => (
          <Box
            component="li"
            key={session.id}
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'minmax(180px, 0.7fr) 1fr' },
              columnGap: 2,
              py: 0.75,
              borderTop: 1,
              borderColor: 'warning.dark',
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 650 }} noWrap>
              {skippedSessionName(session)}
            </Typography>
            <Typography variant="body2">{session.reason}</Typography>
          </Box>
        ))}
      </Box>
      {pageCount > 1 ? (
        <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', mt: 0.5 }}>
          <Typography variant="caption" aria-live="polite">
            Showing {start + 1}–{end} of {sessions.length}
          </Typography>
          <Stack direction="row" spacing={0.5}>
            <Button
              color="inherit"
              size="small"
              disabled={currentPage === 0}
              onClick={() => setPage(Math.max(0, currentPage - 1))}
            >
              Previous
            </Button>
            <Button
              color="inherit"
              size="small"
              disabled={currentPage === pageCount - 1}
              onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
            >
              Next
            </Button>
          </Stack>
        </Stack>
      ) : null}
    </>
  );
}

function sessionDetails(session: ImportedSession): string {
  if (session.kind === 'local') {
    const shell = session.shell.trim() || 'Default shell';
    const args = session.args.length ? session.args.join(' ') : '';
    const cwd = session.cwd.trim();
    return [
      args ? `${shell} ${args}` : shell,
      cwd ? `starts in ${cwd}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  if (session.kind !== 'serial') {
    const parts = [`${session.username ? `${session.username}@` : ''}${session.host}:${session.port}`];
    if (session.kind === 'ssh') {
      parts.push(
        session.identityFile
          ? `key ${session.identityFile.split('/').pop()}`
          : session.authMode === 'password'
            ? 'password prompt'
            : 'SSH key / agent',
      );
    }
    if (session.jumpHost) parts.push(`via ${session.jumpHost.name}`);
    if (session.kind === 'ssh' && session.remoteCommand) parts.push(`runs ${session.remoteCommand}`);
    return parts.join(' · ');
  }
  const parity = { none: 'N', even: 'E', odd: 'O', mark: 'M', space: 'S' }[
    session.parity
  ];
  const flow =
    session.flowControl === 'hardware'
      ? 'hardware flow'
      : session.flowControl === 'software'
        ? 'XON/XOFF'
        : 'no flow control';
  return `${session.path} · ${session.baudRate} baud · ${session.dataBits}${parity}${session.stopBits} · ${flow}`;
}

function SourceCard({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action: React.ReactNode;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 2, display: 'flex', flexDirection: 'column', minHeight: 180 }}>
      {icon}
      <Typography variant="subtitle1" sx={{ mt: 1.5, fontWeight: 700 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="textSecondary" sx={{ mt: 0.5, mb: 2, flex: 1 }}>
        {description}
      </Typography>
      <Box>{action}</Box>
    </Paper>
  );
}

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function formatMegabytes(bytes: number): string {
  return String(Math.round(bytes / (1024 * 1024)));
}
