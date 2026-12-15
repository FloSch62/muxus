import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import Divider from '@mui/material/Divider';
import InputAdornment from '@mui/material/InputAdornment';
import LinearProgress from '@mui/material/LinearProgress';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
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
import SearchIcon from '@mui/icons-material/Search';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import StopOutlinedIcon from '@mui/icons-material/StopOutlined';
import SwapHorizOutlinedIcon from '@mui/icons-material/SwapHorizOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import ViewInArOutlinedIcon from '@mui/icons-material/ViewInArOutlined';
import WorkspacesOutlinedIcon from '@mui/icons-material/WorkspacesOutlined';
import {
  sessionLogName,
  SNIPPET_MATCH_END,
  SNIPPET_MATCH_START,
  type ForwardInfo,
  type PasswordVaultStatus,
  type SavedHostProfile,
  type SessionLogSummary,
  type SessionProfile,
  type SshHostEntry,
  type TunnelRecord,
  type WorkspaceSummary,
} from '@muxus/shared';
import { useQueryClient } from '@tanstack/react-query';
import { usePasswordVaultStatus } from '../api/password-vault-queries.js';
import { useForwards, useSavedHostProfiles, useSessionHistory, useSshConfig, useTunnels } from '../api/queries.js';
import { startTunnel, stopForward } from '../api/tunnels.js';
import { SYSTEM_OPENSSH_UNAVAILABLE, tunnelUsesSystemOpenSsh } from '../system-openssh.js';
import { useActiveCommandButtonGroup } from '../command-button-groups.js';
import {
  commandButtonGroupOf,
  commandButtonInk,
  commandButtonLabel,
} from '../command-buttons.js';
import { confirmDiscardRemoteEditors } from '../editor/remote-editor-registry.js';
import { fileBrowserConnection, toggleFileBrowser } from '../file-browser.js';
import { folderSegments } from '../host-tree.js';
import {
  managedHostAddress,
  managedHostDisplayName,
  type ManagedHost,
} from '../managed-hosts.js';
import type { KeybindingOverrides } from '../keymap/bindings.js';
import {
  COMMAND_CATEGORY_LABELS,
  KEY_COMMANDS,
  type KeyCommand,
} from '../keymap/commands.js';
import { chordLabels } from '../keymap/hints.js';
import { useWslShellProfiles } from '../local-shell-launchers.js';
import { managedHostIcon } from './host-icon.js';
import { LocalShellIcon } from './LocalShellIcon.js';
import { HOTKEY_MOD_LABEL } from '../platform.js';
import {
  selectQuickLauncherItems,
  type QuickLauncherItem,
} from '../quick-launcher.js';
import {
  connectManagedHost,
  connectTarget,
  isQuickConnectTarget,
  openLocalShellProfile,
  openLocalTerminal,
} from '../session-actions.js';
import type {
  CommandButton,
  CommandButtonGroup,
  LocalShellProfileConfig,
} from '../state/prefs.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore, type TabStatus } from '../state/tabs.js';
import { diffTabFile, parseDiffTabPath } from '../source-control.js';
import { tabTitle } from '../tab-titles.js';
import { showErrorToast, showToast } from '../state/toast.js';
import { useUiStore } from '../state/ui.js';
import { useEnvironmentsStore } from '../state/environments.js';
import { useRexHostsStore } from '../state/rex-hosts.js';
import {
  environmentLaunchItems,
  rememberedRexLaunchItems,
  type EnvironmentLaunchItem,
} from '../environment-launcher.js';
import { ENVIRONMENT_KINDS, EnvironmentLogo } from './environments/environment-icons.js';
import { useWorkspacesStore } from '../state/workspaces.js';
import { isLineSession, sessionAttached, supportsBreak } from '../terminal/send-break.js';
import { canSendSpecialKey, isLibvirtConsole, specialKeyDescription } from '../terminal/special-keys.js';
import { formatTimestamp } from '../time-format.js';
import { findVaultSecret, runCommandButton, vaultSecretMissing } from '../vault-secrets.js';
import { focusOpenWorkspace, openWorkspace } from '../workspace-persistence.js';
import {
  AuthPromptDialog,
  type AuthPromptRequest,
  type AuthPromptResult,
} from './AuthPromptDialog.js';
import { chordSx } from './chord-style.js';
import { HostKeyDialog, type HostKeyRequest } from './HostKeyDialog.js';

type ResultBase = Omit<QuickLauncherItem, 'kind'> & {
  disabledReason?: string;
};

type LauncherResult = ResultBase &
  (
    | { kind: 'tab'; tabId: string; reconnect: boolean }
    | { kind: 'editor'; tabId: string; path: string }
    | { kind: 'host'; host: ManagedHost; protocol: SavedHostProfile['kind'] }
    | { kind: 'quick-connect'; target: string }
    | { kind: 'workspace'; workspace: WorkspaceSummary }
    | { kind: 'command'; command: CommandButton }
    | { kind: 'tunnel'; tunnel: TunnelRecord; running?: ForwardInfo }
    | { kind: 'history'; session: SessionLogSummary; historyQuery: string }
    | { kind: 'local-shell'; profile: LocalShellProfileConfig }
    | { kind: 'environment'; environment: EnvironmentLaunchItem }
    | { kind: 'action'; action: LauncherAction }
    | { kind: 'keymap'; command: KeyCommand; chord?: string }
  );

type LauncherAction =
  | 'new-local'
  | 'new-host'
  | 'shared-sessions'
  | 'settings'
  | 'workspaces'
  | 'history'
  | 'commands'
  | 'scripts'
  | 'tunnels'
  | 'environments'
  | 'sftp'
  | 'find-terminal';

const EMPTY_SSH_HOSTS: SshHostEntry[] = [];
const EMPTY_SAVED_HOSTS: SavedHostProfile[] = [];
const EMPTY_TUNNELS: TunnelRecord[] = [];
const EMPTY_FORWARDS: ForwardInfo[] = [];
const EMPTY_HISTORY: SessionLogSummary[] = [];
const RESULT_LIMIT = 40;

export function QuickLauncherDialog() {
  const queryClient = useQueryClient();
  const setOpen = useUiStore((state) => state.setQuickLauncherOpen);
  const tabs = useTabsStore((state) => state.tabs);
  const activeId = useTabsStore((state) => state.activeId);
  const commands = usePrefsStore((state) => state.commandButtons);
  const { groups: commandGroups, shownId: shownCommandGroup } = useActiveCommandButtonGroup();
  const { data: vault } = usePasswordVaultStatus(
    commands.some((command) => command.secretId !== undefined),
  );
  const localShellProfiles = usePrefsStore((state) => state.localShellProfiles);
  const wslShellProfiles = useWslShellProfiles();
  const keybindings = usePrefsStore((state) => state.keybindings);
  const workspaces = useWorkspacesStore((state) => state.workspaces);
  const activeWorkspaceId = useWorkspacesStore((state) => state.activeId);
  const workspaceBusy = useWorkspacesStore((state) => state.busy);
  const openWorkspaceWindowCounts = useWorkspacesStore((state) => state.openWindowCounts);
  const { data: sshData, isLoading: sshLoading } = useSshConfig();
  const { data: savedData, isLoading: savedLoading } = useSavedHostProfiles();
  const { data: tunnelData, isLoading: tunnelsLoading } = useTunnels();
  const { data: forwardData } = useForwards();
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const debouncedHistoryQuery = useDebouncedValue(deferredQuery.trim(), 250);
  const historyEnabled = debouncedHistoryQuery.length >= 2;
  const historyResult = useSessionHistory(
    debouncedHistoryQuery,
    undefined,
    historyEnabled,
  );
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [pendingWorkspace, setPendingWorkspace] = useState<WorkspaceSummary>();
  const [busyResultId, setBusyResultId] = useState<string>();
  const [dialAuth, setDialAuth] = useState<{
    request: AuthPromptRequest;
    resolve: (result: AuthPromptResult | null) => void;
  } | null>(null);
  const [dialHostKey, setDialHostKey] = useState<{
    request: HostKeyRequest;
    resolve: (accept: boolean) => void;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRefs = useRef(new Map<string, HTMLDivElement>());

  const sshHosts = sshData?.hosts ?? EMPTY_SSH_HOSTS;
  const savedHosts = savedData?.profiles ?? EMPTY_SAVED_HOSTS;
  const tunnels = tunnelData?.tunnels ?? EMPTY_TUNNELS;
  const forwards = forwardData?.forwards ?? EMPTY_FORWARDS;
  const history = historyResult.data?.sessions ?? EMPTY_HISTORY;
  const activeTab = tabs.find((tab) => tab.id === activeId);
  const activeConnected = activeTab?.profile && activeTab.status === 'connected';
  // A local session's files are this computer's, there whether or not its shell still runs.
  const activeFiles =
    activeTab?.profile?.kind === 'local' ||
    (activeConnected &&
      activeTab.profile.kind === 'ssh' &&
      !!activeTab.connId &&
      activeTab.sftpAvailable !== false);
  const activeLine = isLineSession(activeTab)
    ? sessionAttached(activeTab)
      ? 'ready'
      : 'waiting'
    : 'none';
  const activeBreak = supportsBreak(activeTab);
  const activeSpecialKeys = canSendSpecialKey(activeTab)
    ? isLibvirtConsole(activeTab) ? 'libvirt' : 'terminal'
    : undefined;
  const activeSystemOpenSsh = activeTab?.systemOpenSsh === true;
  const liveCount = tabs.filter(
    (tab) =>
      tab.profile &&
      (tab.status === 'connected' || tab.status === 'connecting'),
  ).length;

  // The catalog is the expensive half and does not depend on the query, so it
  // is built once per data change instead of on every keystroke. Only the
  // history and quick-connect entries follow what is typed.
  const catalogResults = useMemo(
    () =>
      buildCatalogResults({
        tabs,
        activeId,
        sshHosts,
        savedHosts,
        workspaces,
        activeWorkspaceId,
        openWorkspaceWindowCounts,
        commands,
        commandGroups,
        shownCommandGroup,
        vault,
        localShellProfiles,
        wslShellProfiles,
        tunnels,
        forwards,
        activeConnected: !!activeConnected,
      }),
    [
      activeConnected,
      activeId,
      activeWorkspaceId,
      commands,
      commandGroups,
      shownCommandGroup,
      vault,
      localShellProfiles,
      openWorkspaceWindowCounts,
      forwards,
      savedHosts,
      sshHosts,
      tabs,
      tunnels,
      workspaces,
      wslShellProfiles,
    ],
  );
  const environmentEntries = useEnvironmentsStore((state) => state.entries);
  const rexRecords = useRexHostsStore((state) => state.hosts);
  const environmentResults = useMemo(
    (): LauncherResult[] =>
      [
        ...environmentLaunchItems(Object.values(environmentEntries)),
        ...rememberedRexLaunchItems(Object.values(rexRecords), Object.values(environmentEntries)),
      ].map((environment) => ({
        id: environment.id,
        kind: 'environment',
        environment,
        label: environment.label,
        detail: environment.detail,
        keywords: environment.keywords,
        priority: 140,
        showWhenEmpty: false,
      })),
    [environmentEntries, rexRecords],
  );
  const environmentNames = useMemo(
    () => new Set(environmentResults.map((result) => result.label.toLocaleLowerCase())),
    [environmentResults],
  );
  const queryResults = useMemo(
    () =>
      buildQueryResults({
        sshHosts,
        savedHosts,
        environmentNames,
        history,
        historyQuery: debouncedHistoryQuery,
        directTarget: deferredQuery,
      }),
    [debouncedHistoryQuery, deferredQuery, environmentNames, history, savedHosts, sshHosts],
  );
  const actionResults = useMemo(
    () =>
      buildActionResults({
        activeConnected: !!activeConnected,
        activeFiles: !!activeFiles,
        activeLine,
        activeBreak,
        activeSpecialKeys,
        activeSystemOpenSsh,
        keybindings,
      }),
    [activeBreak, activeConnected, activeFiles, activeLine, activeSpecialKeys, activeSystemOpenSsh, keybindings],
  );
  const allResults = useMemo(
    () => [...catalogResults, ...queryResults, ...environmentResults, ...actionResults],
    [actionResults, catalogResults, environmentResults, queryResults],
  );
  const results = useMemo(
    () =>
      selectQuickLauncherItems(
        allResults,
        deferredQuery,
        RESULT_LIMIT,
      ),
    [allResults, deferredQuery],
  );
  const selected = results[selectedIndex];
  const queryStale = query !== deferredQuery;
  const loading =
    sshLoading ||
    savedLoading ||
    tunnelsLoading ||
    (historyEnabled && historyResult.isFetching);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    setSelectedIndex(0);
  }, [deferredQuery]);

  useEffect(() => {
    if (selectedIndex < results.length) return;
    setSelectedIndex(Math.max(0, results.length - 1));
  }, [results.length, selectedIndex]);

  useEffect(() => {
    if (!selected) return;
    resultRefs.current.get(selected.id)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const close = () => {
    dialAuth?.resolve(null);
    dialHostKey?.resolve(false);
    setDialAuth(null);
    setDialHostKey(null);
    setOpen(false);
  };

  const refreshForwarding = () => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ['forwards'] }),
      queryClient.invalidateQueries({ queryKey: ['connections'] }),
      queryClient.invalidateQueries({ queryKey: ['tunnels'] }),
    ]);
  };

  const performWorkspaceOpen = async (workspace: WorkspaceSummary) => {
    if (!(await confirmDiscardRemoteEditors(tabs.map((tab) => tab.id)))) return;
    setBusyResultId(`workspace:${workspace.id}`);
    try {
      const opened = await openWorkspace(workspace.id);
      showToast('success', `Opened workspace “${opened.name}”.`);
      close();
    } catch (error) {
      showErrorToast(error);
    } finally {
      setBusyResultId(undefined);
      setPendingWorkspace(undefined);
    }
  };

  const toggleTunnel = async (
    tunnel: TunnelRecord,
    running: ForwardInfo | undefined,
  ) => {
    setBusyResultId(`tunnel:${tunnel.id}`);
    try {
      // A tunnel that gave up reconnecting starts again, with its prompts.
      if (running && running.status !== 'error') {
        await stopForward(running.id);
        showToast('success', `Stopped tunnel “${tunnel.name ?? tunnel.target}”.`);
      } else {
        await startTunnel(tunnel, {
          onStatus: () => undefined,
          onAuthPrompt: (request) =>
            new Promise((resolve) => setDialAuth({ request, resolve })),
          onHostKey: (request) =>
            new Promise((resolve) => setDialHostKey({ request, resolve })),
        });
        showToast('success', `Started tunnel “${tunnel.name ?? tunnel.target}”.`);
      }
      refreshForwarding();
      close();
    } catch (error) {
      showErrorToast(error);
      refreshForwarding();
    } finally {
      setBusyResultId(undefined);
    }
  };

  const runAction = (action: LauncherAction) => {
    const ui = useUiStore.getState();
    const tabState = useTabsStore.getState();
    close();
    switch (action) {
      case 'new-local':
        openLocalTerminal();
        break;
      case 'new-host':
        ui.setHostEditor({ mode: 'new' });
        break;
      case 'shared-sessions':
        ui.setSharedSessionsDialog({ mode: 'link' });
        break;
      case 'settings':
        ui.setSettingsOpen(true);
        break;
      case 'workspaces':
        ui.setWorkspacesOpen(true);
        break;
      case 'history':
        ui.setHistoryOpen(true);
        break;
      case 'commands':
        ui.setCommandButtonsOpen(true);
        break;
      case 'scripts':
        ui.setScriptsDialog({});
        break;
      case 'tunnels':
        ui.setForwardingOpen(true);
        break;
      case 'environments':
        ui.setEnvironmentsPanel({});
        break;
      case 'sftp': {
        const tab = tabState.tabs.find((candidate) => candidate.id === tabState.activeId);
        if (fileBrowserConnection(tab)) toggleFileBrowser();
        break;
      }
      case 'find-terminal':
        tabState.requestSearch();
        break;
    }
  };

  const execute = (result: LauncherResult | undefined) => {
    if (
      !result ||
      result.disabledReason ||
      busyResultId ||
      workspaceBusy ||
      queryStale
    ) {
      return;
    }
    switch (result.kind) {
      case 'tab':
        close();
        useTabsStore.getState().activate(result.tabId);
        if (result.reconnect) useTabsStore.getState().reconnect([result.tabId]);
        break;
      case 'editor':
        close();
        useTabsStore.getState().activate(result.tabId);
        useTabsStore.getState().activateEditor(result.tabId, result.path);
        break;
      case 'host':
        close();
        connectManagedHost(result.host);
        break;
      case 'quick-connect':
        close();
        connectTarget(result.target);
        break;
      case 'workspace':
        if (result.workspace.id === activeWorkspaceId) {
          close();
        } else if (focusOpenWorkspace(result.workspace.id)) {
          showToast('info', `Switched to the window showing “${result.workspace.name}”.`);
          close();
        } else if (liveCount > 0) {
          setPendingWorkspace(result.workspace);
        } else {
          void performWorkspaceOpen(result.workspace);
        }
        break;
      case 'command': {
        const secretId = result.command.secretId;
        const sent = runCommandButton(activeId, result.command, {
          secretName: secretId ? findVaultSecret(vault, secretId)?.name : undefined,
          queryClient,
        });
        if (sent) close();
        else showToast('warning', 'The active terminal is not connected.');
        break;
      }
      case 'tunnel':
        void toggleTunnel(result.tunnel, result.running);
        break;
      case 'history':
        close();
        useUiStore
          .getState()
          .openHistory(result.historyQuery, result.session.id);
        break;
      case 'local-shell':
        close();
        openLocalShellProfile(result.profile);
        break;
      case 'environment':
        close();
        result.environment.open();
        break;
      case 'action':
        runAction(result.action);
        break;
      case 'keymap':
        close();
        result.command.run();
        break;
    }
  };

  const resultDisabled = (result: LauncherResult) =>
    !!result.disabledReason || !!busyResultId || workspaceBusy || queryStale;

  const focusResult = (index: number) => {
    const result = results[index];
    if (!result || resultDisabled(result)) return;
    setSelectedIndex(index);
    resultRefs.current.get(result.id)?.focus({ preventScroll: true });
  };

  const focusResultFromSearch = () => {
    if (selected && !resultDisabled(selected)) {
      focusResult(selectedIndex);
      return;
    }
    const firstEnabled = results.findIndex((result) => !resultDisabled(result));
    if (firstEnabled >= 0) focusResult(firstEnabled);
  };

  const focusAdjacentResult = (index: number, direction: -1 | 1) => {
    for (
      let candidate = index + direction;
      candidate >= 0 && candidate < results.length;
      candidate += direction
    ) {
      const result = results[candidate];
      if (result && !resultDisabled(result)) {
        focusResult(candidate);
        return;
      }
    }
    if (direction === -1) {
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  return (
    <>
      <Dialog
        open
        onClose={() => {
          if (!busyResultId && !workspaceBusy) close();
        }}
        fullWidth
        maxWidth="sm"
        aria-labelledby="quick-launcher-label"
        slotProps={{
          transition: {
            onEntered: () => {
              const activeElement = document.activeElement;
              const resultOwnsFocus = [...resultRefs.current.values()].some(
                (element) => element === activeElement,
              );
              if (activeElement !== inputRef.current && !resultOwnsFocus) {
                inputRef.current?.focus({ preventScroll: true });
              }
            },
          },
          paper: {
            sx: {
              position: 'absolute',
              top: { xs: 16, sm: '10vh' },
              m: 0,
              maxHeight: { xs: 'calc(100% - 32px)', sm: 'min(720px, 80vh)' },
              overflow: 'hidden',
            },
          },
        }}
      >
        <TextField
          inputRef={inputRef}
          fullWidth
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              focusResultFromSearch();
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (pendingWorkspace) void performWorkspaceOpen(pendingWorkspace);
              else execute(selected);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              if (pendingWorkspace) setPendingWorkspace(undefined);
              else if (!busyResultId && !workspaceBusy) close();
            }
          }}
          placeholder="Search hosts, tabs, workspaces, commands, tunnels, history…"
          variant="standard"
          slotProps={{
            htmlInput: {
              id: 'quick-launcher-label',
              'aria-label': 'Quick launcher search',
              'aria-activedescendant': selected
                ? `quick-launcher-result-${selected.id}`
                : undefined,
            },
            input: {
              disableUnderline: true,
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon color="primary" />
                </InputAdornment>
              ),
              endAdornment: loading ? (
                <InputAdornment position="end">
                  <CircularProgress size={18} />
                </InputAdornment>
              ) : (
                <InputAdornment position="end">
                  <Chip
                    size="small"
                    variant="outlined"
                    label={`${HOTKEY_MOD_LABEL}K`}
                    sx={chordSx(10)}
                  />
                </InputAdornment>
              ),
              sx: { px: 2, py: 1.4, fontSize: 17 },
            },
          }}
        />
        {loading ? <LinearProgress sx={{ height: 2 }} /> : <Divider />}

        {pendingWorkspace ? (
          <Alert
            severity="warning"
            sx={{ mx: 1.5, mt: 1.25 }}
            action={
              <Stack direction="row" spacing={0.5}>
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => setPendingWorkspace(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  color="warning"
                  variant="contained"
                  size="small"
                  disabled={!!busyResultId || workspaceBusy}
                  onClick={() => void performWorkspaceOpen(pendingWorkspace)}
                >
                  Open
                </Button>
              </Stack>
            }
          >
            Open “{pendingWorkspace.name}”? This ends {liveCount} live or
            connecting session{liveCount === 1 ? '' : 's'}.
          </Alert>
        ) : null}

        <DialogContent sx={{ p: 0, minHeight: 180, overflow: 'hidden' }}>
          <List
            id="quick-launcher-results"
            aria-label="Quick launcher results"
            dense
            disablePadding
            sx={{
              maxHeight: pendingWorkspace
                ? 'calc(min(720px, 80vh) - 190px)'
                : 'calc(min(720px, 80vh) - 110px)',
              overflowY: 'auto',
              py: 0.75,
              opacity: queryStale ? 0.72 : 1,
              transition: 'opacity 100ms ease',
            }}
          >
            {results.map((result, index) => {
              const disabled = resultDisabled(result);
              return (
                <ListItemButton
                  key={result.id}
                  id={`quick-launcher-result-${result.id}`}
                  ref={(element) => {
                    if (element) resultRefs.current.set(result.id, element);
                    else resultRefs.current.delete(result.id);
                  }}
                  aria-current={index === selectedIndex}
                  selected={index === selectedIndex}
                  disabled={disabled}
                  tabIndex={!disabled && index === selectedIndex ? 0 : -1}
                  onFocus={() => setSelectedIndex(index)}
                  onMouseMove={() => setSelectedIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      focusAdjacentResult(index, 1);
                    } else if (event.key === 'ArrowUp') {
                      event.preventDefault();
                      focusAdjacentResult(index, -1);
                    } else if (event.key === 'Home') {
                      event.preventDefault();
                      const firstEnabled = results.findIndex(
                        (candidate) => !resultDisabled(candidate),
                      );
                      if (firstEnabled >= 0) focusResult(firstEnabled);
                    } else if (event.key === 'End') {
                      event.preventDefault();
                      const lastEnabled = results.findLastIndex(
                        (candidate) => !resultDisabled(candidate),
                      );
                      if (lastEnabled >= 0) focusResult(lastEnabled);
                    } else if (event.key === 'Enter') {
                      event.preventDefault();
                      execute(result);
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      if (pendingWorkspace) setPendingWorkspace(undefined);
                      else if (!busyResultId && !workspaceBusy) close();
                    }
                  }}
                  onClick={() => execute(result)}
                  sx={{ mx: 0.75, borderRadius: 1, py: 0.7 }}
                >
                  <ListItemIcon sx={{ minWidth: 38 }}>
                    <ResultIcon result={result} />
                  </ListItemIcon>
                  <ListItemText
                    primary={result.label}
                    secondary={result.disabledReason ?? result.detail}
                    slotProps={{
                      primary: { noWrap: true, sx: { fontWeight: 600 } },
                      secondary: { noWrap: true },
                    }}
                  />
                  <ResultKindLabel result={result} busy={busyResultId === result.id} />
                </ListItemButton>
              );
            })}
            {results.length === 0 && !loading ? (
              <Stack sx={{ py: 5, px: 3, alignItems: 'center', textAlign: 'center' }}>
                <SearchIcon sx={{ color: 'text.disabled', fontSize: 34, mb: 1 }} />
                <Typography variant="body2" color="textSecondary">
                  No launcher results match “{deferredQuery.trim()}”.
                </Typography>
              </Stack>
            ) : null}
          </List>
        </DialogContent>
        <Divider />
        <Stack
          direction="row"
          spacing={2}
          sx={{ px: 2, py: 0.8, alignItems: 'center', color: 'text.secondary' }}
        >
          <KeyHint keys="↑↓" label="navigate" />
          <KeyHint keys="↵" label="open" />
          <KeyHint keys="esc" label="close" />
          <Typography variant="caption" sx={{ ml: 'auto' }}>
            {results.length}
            {results.length === RESULT_LIMIT ? '+' : ''} result
            {results.length === 1 ? '' : 's'}
          </Typography>
        </Stack>
      </Dialog>

      <AuthPromptDialog
        request={dialAuth?.request ?? null}
        onSubmit={(result) => {
          const pending = dialAuth;
          setDialAuth(null);
          pending?.resolve(result);
        }}
      />
      <HostKeyDialog
        request={dialHostKey?.request ?? null}
        onAnswer={(accept) => {
          const pending = dialHostKey;
          setDialHostKey(null);
          pending?.resolve(accept);
        }}
      />
    </>
  );
}

/** Everything the launcher can offer that does not depend on the query. */
function buildCatalogResults({
  tabs,
  activeId,
  sshHosts,
  savedHosts,
  workspaces,
  activeWorkspaceId,
  openWorkspaceWindowCounts,
  commands,
  commandGroups,
  shownCommandGroup,
  vault,
  localShellProfiles,
  wslShellProfiles,
  tunnels,
  forwards,
  activeConnected,
}: {
  tabs: ReturnType<typeof useTabsStore.getState>['tabs'];
  activeId: string | null;
  sshHosts: readonly SshHostEntry[];
  savedHosts: readonly SavedHostProfile[];
  workspaces: readonly WorkspaceSummary[];
  activeWorkspaceId?: string;
  openWorkspaceWindowCounts: Readonly<Record<string, number>>;
  commands: readonly CommandButton[];
  commandGroups: readonly CommandButtonGroup[];
  /** The group the command bar shows; its commands lead the empty launcher. */
  shownCommandGroup: string;
  /** Names of the secrets saved commands type; never their values. */
  vault: PasswordVaultStatus | undefined;
  localShellProfiles: readonly LocalShellProfileConfig[];
  wslShellProfiles: readonly LocalShellProfileConfig[];
  tunnels: readonly TunnelRecord[];
  forwards: readonly ForwardInfo[];
  activeConnected: boolean;
}): LauncherResult[] {
  const results: LauncherResult[] = [];

  for (const tab of tabs) {
    if (!tab.profile) continue;
    const reconnect = tab.status === 'closed';
    results.push({
      id: `tab:${tab.id}`,
      kind: 'tab',
      tabId: tab.id,
      reconnect,
      label: tabTitle(tab),
      detail: `${tabStatusLabel(tab.status)} · ${profileSummary(tab.profile)}`,
      keywords: [tab.profile.kind, ...tab.editorPaths],
      priority:
        (tab.id === activeId ? 500 : 0) +
        (tab.status === 'connected' ? 350 : tab.status === 'connecting' ? 250 : 120),
      showWhenEmpty: tab.id === activeId || tab.status !== 'closed',
    });
    for (const path of tab.editorPaths) {
      const diff = parseDiffTabPath(path);
      const shown = diff ? `${diff.root}/${diffTabFile(diff)}` : path;
      results.push({
        id: `editor:${tab.id}:${path}`,
        kind: 'editor',
        tabId: tab.id,
        path,
        label: diff ? diff.request.title : basename(path),
        detail: `${tabTitle(tab)} · ${shown}`,
        keywords: [
          'editor',
          diff ? 'changes' : tab.profile.kind === 'local' ? 'local file' : 'remote file',
          shown,
        ],
        priority: tab.id === activeId ? 420 : 300,
        showWhenEmpty: path === tab.activeEditorPath,
      });
    }
  }

  for (const entry of sshHosts) {
    const host: ManagedHost = { kind: 'ssh', entry };
    const metadata = entry.metadata;
    results.push({
      id: `host:ssh:${entry.alias}`,
      kind: 'host',
      host,
      protocol: 'ssh',
      label: managedHostDisplayName(host),
      detail: `${folderDetail(metadata?.group)}${managedHostAddress(host)}`,
      keywords: [
        'ssh',
        ...entry.aliases,
        // Each folder level is its own keyword, so typing "EU" finds the hosts
        // in Production/EU without having to type the whole path.
        ...folderSegments(metadata?.group),
        entry.description ?? '',
        entry.file,
        entry.resolved.hostname,
        entry.resolved.user ?? '',
      ],
      priority:
        Math.min(metadata?.connectCount ?? 0, 80) +
        (metadata?.lastConnectedAt ? 60 : 0),
      showWhenEmpty: (metadata?.connectCount ?? 0) > 0,
    });
  }

  for (const entry of savedHosts) {
    const host: ManagedHost = { kind: 'profile', entry };
    results.push({
      id: `host:profile:${entry.id}`,
      kind: 'host',
      host,
      protocol: entry.kind,
      label: managedHostDisplayName(host),
      detail: `${folderDetail(entry.metadata.group)}${managedHostAddress(host)}`,
      keywords: [
        entry.kind,
        entry.name,
        ...folderSegments(entry.metadata.group),
        managedHostAddress(host),
      ],
      priority:
        Math.min(entry.metadata.connectCount, 80) +
        (entry.metadata.lastConnectedAt ? 60 : 0),
      showWhenEmpty: entry.metadata.connectCount > 0,
    });
  }

  for (const [index, workspace] of workspaces.entries()) {
    const otherWindowCount = openWorkspaceWindowCounts[workspace.id] ?? 0;
    results.push({
      id: `workspace:${workspace.id}`,
      kind: 'workspace',
      workspace,
      label: workspace.name,
      detail:
        workspace.id === activeWorkspaceId
          ? 'Current workspace'
          : otherWindowCount > 0
            ? otherWindowCount === 1
              ? 'Open in another window'
              : `Open in ${otherWindowCount} other windows`
          : `Workspace · ${formatTimestamp(workspace.lastOpenedAt ?? workspace.updatedAt)}`,
      keywords: ['workspace', workspace.isStartup ? 'startup' : ''],
      priority: workspace.id === activeWorkspaceId ? 360 : 150,
      showWhenEmpty: workspace.id === activeWorkspaceId || index < 5,
    });
  }

  let shownCommands = 0;
  for (const command of commands) {
    const groupId = commandButtonGroupOf(command, commandGroups);
    const shown = groupId === shownCommandGroup;
    // Group names only mean something once there is more than one group.
    const group =
      commandGroups.length > 1
        ? commandGroups.find((candidate) => candidate.id === groupId)?.name
        : undefined;
    if (command.secretId !== undefined) {
      const secret = command.secretId ? findVaultSecret(vault, command.secretId) : undefined;
      const missing = !command.secretId || vaultSecretMissing(vault, command.secretId) === true;
      results.push({
        id: `command:${command.id}`,
        kind: 'command',
        command,
        label: commandButtonLabel(command),
        detail: `${group ? `${group} · ` : ''}${
          missing ? 'Secret missing' : `Types secret ${secret ? `“${secret.name}”` : ''}`.trim()
        }`,
        keywords: [
          'command',
          'saved command',
          'secret',
          'password',
          ...(secret ? [secret.name] : []),
          ...(group ? [group] : []),
        ],
        priority: shown ? 130 : 120,
        showWhenEmpty: activeConnected && shown && !missing && shownCommands++ < 5,
        disabledReason: !activeConnected
          ? 'Connect a terminal to use this command'
          : missing
            ? 'Its secret is no longer in the password vault'
            : undefined,
      });
      continue;
    }
    results.push({
      id: `command:${command.id}`,
      kind: 'command',
      command,
      label: commandButtonLabel(command),
      detail: `${group ? `${group} · ` : ''}${command.sendEnter ? 'Run' : 'Insert'} · ${oneLine(command.command)}`,
      keywords: ['command', 'saved command', command.command, ...(group ? [group] : [])],
      priority: shown ? 130 : 120,
      showWhenEmpty: activeConnected && shown && shownCommands++ < 5,
      disabledReason: activeConnected ? undefined : 'Connect a terminal to use this command',
    });
  }

  const shellProfiles = [
    ...localShellProfiles.map((profile) => ({ profile, wsl: false })),
    ...wslShellProfiles.map((profile) => ({ profile, wsl: true })),
  ];
  for (const [index, { profile, wsl }] of shellProfiles.entries()) {
    const commandLine = [profile.shell || 'automatic shell', ...profile.args]
      .filter(Boolean)
      .join(' ');
    results.push({
      id: `local-shell:${profile.id}`,
      kind: 'local-shell',
      profile,
      label: profile.name.trim() || 'Unnamed shell',
      detail: `${wsl ? 'WSL distribution' : 'Local shell'} · ${commandLine}`,
      keywords: [
        'local',
        'terminal',
        'shell',
        ...(wsl ? ['wsl', 'linux'] : []),
        profile.shell,
        ...profile.args,
        profile.cwd,
        profile.startupCommand,
      ],
      priority: 190,
      showWhenEmpty: index < 5,
    });
  }

  const runningByTunnel = new Map(
    forwards
      .filter((forward) => forward.tunnelId)
      .map((forward) => [forward.tunnelId!, forward]),
  );
  for (const tunnel of tunnels) {
    const running = runningByTunnel.get(tunnel.id);
    results.push({
      id: `tunnel:${tunnel.id}`,
      kind: 'tunnel',
      tunnel,
      running,
      label: tunnel.name ?? tunnel.target,
      detail: `${tunnelState(running)} · ${describeTunnel(tunnel)}`,
      keywords: ['tunnel', 'forward', tunnel.target, tunnel.type],
      priority: running ? 280 : 100,
      showWhenEmpty: !!running,
      // A running tunnel can always be stopped.
      disabledReason:
        !running && tunnelUsesSystemOpenSsh(tunnel, sshHosts) ? SYSTEM_OPENSSH_UNAVAILABLE : undefined,
    });
  }

  return results;
}

/** Session history and ad-hoc connect: the entries the query itself produces. */
function buildQueryResults({
  sshHosts,
  savedHosts,
  environmentNames,
  history,
  historyQuery,
  directTarget,
}: {
  sshHosts: readonly SshHostEntry[];
  savedHosts: readonly SavedHostProfile[];
  /** Containers, nodes and VMs by lower-cased name: a query naming one is not an SSH target. */
  environmentNames: ReadonlySet<string>;
  history: readonly SessionLogSummary[];
  historyQuery: string;
  directTarget: string;
}): LauncherResult[] {
  const results: LauncherResult[] = [];

  for (const session of history.slice(0, 12)) {
    results.push({
      id: `history:${session.id}`,
      kind: 'history',
      session,
      historyQuery,
      label: sessionLogName(session),
      detail: `${session.label && session.title !== session.host ? `${session.title} · ` : ''}${session.host} · ${formatTimestamp(session.startedAt)}${session.snippet ? ` · ${stripMarkup(session.snippet)}` : ''}`,
      keywords: ['history', 'session log', session.kind, session.host, session.snippet ?? ''],
      priority: session.status === 'active' ? 180 : 40,
      showWhenEmpty: false,
    });
  }

  // The shape check is cheap and rejects most of what gets typed, so the host
  // scans only run for text that could actually be connected to.
  const target = directTarget.trim();
  if (isQuickConnectTarget(target)) {
    const normalized = target.toLocaleLowerCase();
    const known =
      sshHosts.some((entry) =>
        entry.aliases.some((alias) => alias.toLocaleLowerCase() === normalized),
      ) ||
      savedHosts.some(
        (entry) =>
          entry.name.toLocaleLowerCase() === normalized ||
          entry.metadata.displayName?.toLocaleLowerCase() === normalized,
      ) ||
      environmentNames.has(normalized);
    if (!known) {
      results.push({
        id: `quick-connect:${target}`,
        kind: 'quick-connect',
        target,
        label: `Connect to ${target}`,
        detail: 'Ad-hoc SSH connection',
        keywords: ['ssh', 'connect', target],
        priority: 720,
        showWhenEmpty: false,
      });
    }
  }

  return results;
}

/** App actions and the searchable keymap, both independent of the query. */
function buildActionResults({
  activeConnected,
  activeFiles,
  activeLine,
  activeBreak,
  activeSpecialKeys,
  activeSystemOpenSsh,
  keybindings,
}: {
  activeConnected: boolean;
  /** The active tab has files to browse: a connected SSH session's, or a local session's. */
  activeFiles: boolean;
  /** Send text file only exists for serial, Telnet and SSH tabs. */
  activeLine: 'none' | 'waiting' | 'ready';
  /** Send BREAK only exists for serial and Telnet tabs. */
  activeBreak: boolean;
  activeSpecialKeys: 'terminal' | 'libvirt' | undefined;
  activeSystemOpenSsh: boolean;
  keybindings: KeybindingOverrides;
}): LauncherResult[] {
  const results: LauncherResult[] = [];

  results.push(
    actionResult('new-local', 'New local terminal', 'Open a fresh local shell', [
      'terminal',
      'shell',
      'local',
    ]),
    actionResult('new-host', 'Add host', 'Create an SSH, Telnet, serial, RDP, VNC, gNMI, or NETCONF host', [
      'new',
      'connection',
      'profile',
    ]),
    actionResult(
      'shared-sessions',
      'Follow shared sessions',
      'Keep a folder of hosts up to date from a link or a shared file',
      ['link', 'url', 'subscribe', 'team', 'lab', 'mobaxterm', 'mxtsessions', 'sync'],
    ),
    actionResult('settings', 'Open settings', 'Appearance, terminal, behavior, and shortcuts', [
      'preferences',
      'configure',
    ]),
    actionResult('workspaces', 'Manage workspaces', 'Save or open terminal layouts', [
      'layout',
      'sessions',
    ]),
    actionResult('history', 'Open session history', 'Search retained terminal output', [
      'logs',
      'transcript',
      'replay',
    ]),
    actionResult('commands', 'Manage saved commands', 'Create and edit command buttons', [
      'buttons',
      'snippets',
    ]),
    actionResult('scripts', 'Run a script on hosts', 'All at once, in batches or one by one, with each host\'s output', [
      'script',
      'batch',
      'bulk',
      'many hosts',
    ]),
    actionResult('tunnels', 'Open port forwarding', 'Manage saved tunnels and live forwards', [
      'ssh',
      'forward',
      'proxy',
    ]),
    actionResult('environments', 'Show containers & VMs', 'Docker, Podman, Containerlab, Kubernetes, Proxmox and libvirt on your hosts', [
      'docker',
      'podman',
      'kubernetes',
      'containerlab',
      'proxmox',
      'libvirt',
      'virtual machines',
    ]),
    {
      ...actionResult('sftp', 'Toggle file browser', 'Browse the files of the active SSH or local session', [
        'files',
        'sftp',
        'local',
        'upload',
        'download',
      ]),
      disabledReason: activeFiles
        ? undefined
        : activeSystemOpenSsh
          ? 'Not available for this system OpenSSH session'
          : 'Select a connected SSH session or a local one first',
    },
    {
      ...actionResult('find-terminal', 'Find in active terminal', 'Search the current terminal buffer', [
        'search',
        'scrollback',
      ]),
      disabledReason: activeConnected ? undefined : 'Select a connected terminal first',
    },
  );

  // Every keyboard command is searchable here, with the chord that runs it —
  // the palette doubles as the discovery path for the keymap.
  for (const command of KEY_COMMANDS) {
    if (command.palette === false) continue;
    const forLine =
      command.id === 'terminal.send-break' || command.id === 'terminal.send-text-file';
    if (forLine && activeLine === 'none') continue;
    if (command.id === 'terminal.send-break' && !activeBreak) continue;
    if (command.specialKey && !activeSpecialKeys) continue;
    const chords = chordLabels(command.id, keybindings);
    const category = COMMAND_CATEGORY_LABELS[command.category];
    results.push({
      id: `keymap:${command.id}`,
      kind: 'keymap',
      command,
      chord: chords[0],
      label: command.title,
      detail: command.specialKey
        ? `${category} · ${specialKeyDescription(command.specialKey, activeSpecialKeys === 'libvirt')}`
        : category,
      keywords: [...(command.keywords ?? []), ...chords, command.category, 'shortcut'],
      priority: 60,
      showWhenEmpty: false,
      disabledReason:
        forLine && activeLine === 'waiting' ? 'Wait for the session to connect first' : undefined,
    });
  }

  return results;
}

function actionResult(
  action: LauncherAction,
  label: string,
  detail: string,
  keywords: readonly string[],
): LauncherResult {
  return {
    id: `action:${action}`,
    kind: 'action',
    action,
    label,
    detail,
    keywords,
    priority: 70,
    showWhenEmpty: false,
  };
}

function ResultIcon({ result }: { result: LauncherResult }) {
  const props = { fontSize: 'small' as const };
  if (result.kind === 'tab') {
    return result.reconnect ? (
      <PlayArrowOutlinedIcon {...props} color="warning" />
    ) : (
      <TerminalOutlinedIcon
        {...props}
        color={result.detail.startsWith('Connected') ? 'success' : 'primary'}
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
  if (result.action === 'settings') return <SettingsOutlinedIcon {...props} />;
  if (result.action === 'workspaces') return <WorkspacesOutlinedIcon {...props} />;
  if (result.action === 'history') return <HistoryOutlinedIcon {...props} />;
  if (result.action === 'commands') return <BoltOutlinedIcon {...props} />;
  if (result.action === 'scripts') return <TerminalOutlinedIcon {...props} />;
  if (result.action === 'tunnels') return <SwapHorizOutlinedIcon {...props} />;
  if (result.action === 'sftp') return <FolderOutlinedIcon {...props} />;
  if (result.action === 'new-host') return <DnsOutlinedIcon {...props} />;
  if (result.action === 'shared-sessions') return <FolderSharedOutlinedIcon {...props} />;
  return <TerminalOutlinedIcon {...props} />;
}

function ResultKindLabel({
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

function KeyHint({ keys, label }: { keys: string; label: string }) {
  return (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
      <Box component="kbd" sx={{ ...chordSx(10), color: 'text.primary' }}>
        {keys}
      </Box>
      <Typography variant="caption">{label}</Typography>
    </Stack>
  );
}

function profileSummary(profile: SessionProfile): string {
  if (profile.kind === 'ssh') return `SSH · ${profile.target}`;
  if (profile.kind === 'telnet') return `Telnet · ${profile.host}:${profile.port}`;
  if (profile.kind === 'serial') return `Serial · ${profile.path}`;
  if (profile.kind === 'rdp') return `RDP · ${profile.host}:${profile.port}`;
  if (profile.kind === 'vnc') return `VNC · ${profile.host}:${profile.port}`;
  if (profile.kind === 'gnmi') return `gNMI · ${profile.host}:${profile.port}`;
  if (profile.kind === 'netconf') return `NETCONF · ${profile.host}:${profile.port}`;
  if (profile.kind === 'web') return `Web · ${profile.url}`;
  return `Local${profile.cwd ? ` · ${profile.cwd}` : ''}`;
}

function tabStatusLabel(status: TabStatus): string {
  if (status === 'connected') return 'Connected';
  if (status === 'connecting') return 'Connecting';
  if (status === 'interrupted') return 'Connection interrupted';
  return 'Disconnected — reconnect';
}

function tunnelState(running: ForwardInfo | undefined): string {
  if (!running) return 'Stopped';
  if (running.status === 'starting') return 'Starting';
  if (running.status === 'reconnecting') return 'Reconnecting';
  if (running.status === 'error') return 'Needs sign-in';
  return 'Running';
}

function describeTunnel(tunnel: TunnelRecord): string {
  if (tunnel.type === 'dynamic') {
    return `SOCKS localhost:${tunnel.bindPort} via ${tunnel.target}`;
  }
  return `${tunnel.type === 'local' ? 'Local' : 'Remote'} ${tunnel.bindPort} → ${tunnel.targetHost}:${tunnel.targetPort} via ${tunnel.target}`;
}

function oneLine(value: string): string {
  return value.replace(/\s*\r?\n\s*/g, ' ↵ ').trim();
}

function basename(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

function stripMarkup(value: string): string {
  return value
    .replaceAll(SNIPPET_MATCH_START, '')
    .replaceAll(SNIPPET_MATCH_END, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, value]);
  return debounced;
}

/** `Production / EU · ` — spaced so a folder path does not read like a URL. */
function folderDetail(group: string | undefined): string {
  const segments = folderSegments(group);
  return segments.length > 0 ? `${segments.join(' / ')} · ` : '';
}
