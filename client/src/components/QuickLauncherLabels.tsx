import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import BoltOutlinedIcon from '@mui/icons-material/BoltOutlined';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import FolderSharedOutlinedIcon from '@mui/icons-material/FolderSharedOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import StopOutlinedIcon from '@mui/icons-material/StopOutlined';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import ViewInArOutlinedIcon from '@mui/icons-material/ViewInArOutlined';
import WorkspacesOutlinedIcon from '@mui/icons-material/WorkspacesOutlined';
import { commandButtonInk } from '../command-buttons.js';
import { managedHostIcon } from './host-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { ENVIRONMENT_KINDS, EnvironmentLogo } from './environments/environment-icons.js';
import { viewTabIcon } from './pane-icons.js';
import { SourceControlIcon } from './source-control-icon.js';
import { chordSx } from './chord-style.js';
import type { LauncherResult } from './quick-launcher-results.js';

export function ResultIcon({ result }: { result: LauncherResult }) {
  const props = { fontSize: 'small' as const };
  if (result.kind === 'tab') {
    if (result.view) {
      const ViewIcon = viewTabIcon(result.view);
      return <ViewIcon {...props} color="primary" />;
    }
    return result.status === 'closed' ? (
      <PlayArrowOutlinedIcon {...props} color="warning" />
    ) : (
      <TerminalOutlinedIcon
        {...props}
        color={result.status === 'connected' ? 'success' : 'primary'}
      />
    );
  }
  if (result.kind === 'editor') return <CodeOutlinedIcon {...props} color="primary" />;
  if (result.kind === 'host') {
    const HostIcon = managedHostIcon(result.host);
    return <HostIcon {...props} color="primary" />;
  }
  if (result.kind === 'quick-connect') return <DnsOutlinedIcon {...props} color="primary" />;
  if (result.kind === 'workspace') return <WorkspacesOutlinedIcon {...props} />;
  if (result.kind === 'command') {
    const color = result.command.color;
    if (result.command.secretId !== undefined) {
      return color ? (
        <KeyOutlinedIcon
          {...props}
          sx={(theme) => ({ color: commandButtonInk(color, theme.palette.mode) })}
        />
      ) : (
        <KeyOutlinedIcon {...props} color="warning" />
      );
    }
    return color ? (
      <BoltOutlinedIcon
        {...props}
        sx={(theme) => ({ color: commandButtonInk(color, theme.palette.mode) })}
      />
    ) : (
      <BoltOutlinedIcon {...props} color="warning" />
    );
  }
  if (result.kind === 'tunnel') {
    return result.running && result.running.status !== 'error' ? (
      <StopOutlinedIcon {...props} color="success" />
    ) : (
      <SwapHorizOutlinedIcon {...props} />
    );
  }
  if (result.kind === 'history') return <HistoryOutlinedIcon {...props} />;
  if (result.kind === 'local-shell') {
    return (
      <LocalShellIcon
        launch={result.profile}
        size={20}
        fallback={<TerminalOutlinedIcon {...props} color="primary" />}
      />
    );
  }
  if (result.kind === 'environment') {
    return <EnvironmentLogo kind={result.environment.kind} size={20} />;
  }
  if (result.kind === 'keymap') return <KeyboardOutlinedIcon {...props} />;
  if (result.action === 'environments') return <ViewInArOutlinedIcon {...props} />;
  if (result.action === 'source-control') return <SourceControlIcon {...props} />;
  if (result.action === 'settings') return <SettingsOutlinedIcon {...props} />;
  if (result.action === 'workspaces') return <WorkspacesOutlinedIcon {...props} />;
  if (result.action === 'history') return <HistoryOutlinedIcon {...props} />;
  if (result.action === 'commands') return <BoltOutlinedIcon {...props} />;
  if (result.action === 'tunnels') return <SwapHorizOutlinedIcon {...props} />;
  if (result.action === 'sftp') return <FolderOutlinedIcon {...props} />;
  if (result.action === 'new-host') return <DnsOutlinedIcon {...props} />;
  if (result.action === 'shared-sessions') return <FolderSharedOutlinedIcon {...props} />;
  return <TerminalOutlinedIcon {...props} />;
}

export function ResultKindLabel({
  result,
  busy,
}: {
  result: LauncherResult;
  busy: boolean;
}) {
  if (busy) return <CircularProgress size={16} sx={{ ml: 1 }} />;
  if (result.kind === 'keymap') {
    return result.chord ? (
      <Typography variant="caption" color="textSecondary" sx={{ ml: 1.5, ...chordSx() }}>
        {result.chord}
      </Typography>
    ) : null;
  }
  const label =
    result.kind === 'quick-connect'
      ? 'CONNECT'
      : result.kind === 'local-shell'
        ? 'LOCAL'
        : result.kind === 'environment'
          ? ENVIRONMENT_KINDS[result.environment.kind].label.toUpperCase()
        : result.kind === 'editor'
          ? 'FILE'
          : result.kind.toUpperCase();
  return (
    <Typography
      variant="caption"
      color="textDisabled"
      sx={{ ml: 1.5, fontSize: 9.5, letterSpacing: 0.5 }}
    >
      {label}
    </Typography>
  );
}

export function KeyHint({ keys, label }: { keys: string; label: string }) {
  return (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
      <Box component="kbd" sx={{ ...chordSx(10), color: 'text.primary' }}>
        {keys}
      </Box>
      <Typography variant="caption">{label}</Typography>
    </Stack>
  );
}
