import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import InputAdornment from '@mui/material/InputAdornment';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Popover from '@mui/material/Popover';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import FolderCopyOutlinedIcon from '@mui/icons-material/FolderCopyOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { fileSideHost, fileSideHostGroups, fileSideSessions } from '../../file-side-sources.js';
import { managedHostKey } from '../../managed-hosts.js';
import {
  fileSideSessionKey,
  LOCAL_FILE_SIDE,
  type FileSideHost,
  type FileSideSession,
} from '../../state/file-side.js';
import { useTabsStore } from '../../state/tabs.js';
import { HostPickerRow, PickerSection } from '../HostPickerPopover.js';

/**
 * Chooses what the file browser's second side shows: this computer's files,
 * the session's own a second time, another open session's, or a saved host's.
 */
export function FileSidePicker({
  anchorEl,
  ...choices
}: {
  anchorEl: HTMLElement | null;
  onClose: () => void;
  /** The session the browser shows; absent for a local one, whose files are this computer's. */
  session?: FileSideSession;
  /** What the second side shows now, by its key. */
  current?: string;
  onPickLocal: () => void;
  onPickSession: (session: FileSideSession) => void;
  onPickHost: (host: FileSideHost) => void;
}) {
  return (
    <Popover
      open={!!anchorEl}
      anchorEl={anchorEl}
      onClose={choices.onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      transformOrigin={{ vertical: 'top', horizontal: 'left' }}
      slotProps={{
        paper: {
          'aria-label': 'Show beside',
          sx: { width: 320, maxWidth: 'calc(100vw - 24px)', mt: 0.75, overflow: 'hidden' },
        },
      }}
    >
      <Choices {...choices} />
    </Popover>
  );
}

function Choices({
  onClose,
  session,
  current,
  onPickLocal,
  onPickSession,
  onPickHost,
}: Omit<Parameters<typeof FileSidePicker>[0], 'anchorEl'>) {
  const { data: config } = useSshConfig();
  const { data: saved } = useSavedHostProfiles();
  const tabs = useTabsStore((state) => state.tabs);
  const [filter, setFilter] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => searchInput.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const needle = filter.trim().toLowerCase();
  const matches = (label: string) => label.toLowerCase().includes(needle);
  const sessions = useMemo(() => fileSideSessions(tabs, session), [tabs, session]);
  const groups = useMemo(
    () => fileSideHostGroups(config, saved?.profiles ?? [], filter),
    [config, saved?.profiles, filter],
  );

  const choose = (pick: () => void) => () => {
    pick();
    onClose();
  };
  const own = sessions.find((candidate) => candidate.connId === session?.connId);
  const showLocal = matches(LOCAL_FILE_SIDE.label);
  const showOwn = own !== undefined && matches(`${own.label} same server`);
  const others = sessions.filter((candidate) => candidate !== own && matches(candidate.label));
  const hosts = groups.flatMap((group) => group.hosts);
  const firstHost = hosts[0] && fileSideHost(hosts[0]);

  // Enter takes the first row on show.
  const first = showLocal
    ? onPickLocal
    : showOwn
      ? () => onPickSession(own)
      : others[0]
        ? () => onPickSession(others[0]!)
        : firstHost
          ? () => onPickHost(firstHost)
          : undefined;

  return (
    <>
      <Box sx={{ p: 1.25, pb: 1 }}>
        <Typography variant="subtitle2" sx={{ px: 0.25, mb: 1 }}>
          Show beside
        </Typography>
        <TextField
          inputRef={searchInput}
          fullWidth
          placeholder="Search sessions and hosts"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !first) return;
            // The terminal that gets the keyboard back must not get this key.
            event.preventDefault();
            choose(first)();
          }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
        />
      </Box>
      <Divider />
      <Box sx={{ maxHeight: 380, overflowY: 'auto', py: 0.5 }}>
        {showLocal ? (
          <SourceRow
            icon={<ComputerOutlinedIcon />}
            label={LOCAL_FILE_SIDE.label}
            selected={current === LOCAL_FILE_SIDE.key}
            onClick={choose(onPickLocal)}
          />
        ) : null}
        {showOwn ? (
          <SourceRow
            icon={<FolderCopyOutlinedIcon />}
            label={own.label}
            hint="Same server, another folder"
            selected={current === fileSideSessionKey(own)}
            onClick={choose(() => onPickSession(own))}
          />
        ) : null}
        {others.length > 0 ? (
          <PickerSection label="Open sessions">
            {others.map((other) => (
              <SourceRow
                key={other.connId}
                icon={<DnsOutlinedIcon />}
                label={other.label}
                selected={current === fileSideSessionKey(other)}
                onClick={choose(() => onPickSession(other))}
              />
            ))}
          </PickerSection>
        ) : null}
        {groups.map((group) => (
          <PickerSection key={group.key} label={group.label.split('/').join(' / ')}>
            {group.hosts.map((host) => (
              <HostPickerRow
                key={managedHostKey(host)}
                host={host}
                onPick={choose(() => {
                  const target = fileSideHost(host);
                  if (target) onPickHost(target);
                })}
              />
            ))}
          </PickerSection>
        ))}
        {first ? null : (
          <Typography variant="body2" color="textSecondary" sx={{ px: 2, py: 3, textAlign: 'center' }}>
            No sessions or hosts match your search.
          </Typography>
        )}
      </Box>
    </>
  );
}

function SourceRow({
  icon,
  label,
  hint,
  selected,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <ListItemButton dense selected={selected} onClick={onClick}>
      <ListItemIcon sx={{ minWidth: 34, '& .MuiSvgIcon-root': { fontSize: 19 } }}>{icon}</ListItemIcon>
      <ListItemText
        primary={label}
        secondary={hint}
        slotProps={{
          primary: { noWrap: true, variant: 'body2', sx: { fontWeight: 550 } },
          secondary: { noWrap: true, sx: { fontSize: 11 } },
        }}
      />
      {selected ? <CheckRoundedIcon sx={{ fontSize: 16, ml: 1, color: 'primary.main' }} /> : null}
    </ListItemButton>
  );
}
