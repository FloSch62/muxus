import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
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
import SearchIcon from '@mui/icons-material/Search';
import type {
  ForwardInfo,
  SavedHostProfile,
  SessionLogSummary,
  SshHostEntry,
  TunnelRecord,
  WorkspaceSummary,
} from '@muxus/shared';
import { useQueryClient } from '@tanstack/react-query';
import { DialError } from '../api/dial.js';
import { usePasswordVaultStatus } from '../api/password-vault-queries.js';
import { useForwards, useSavedHostProfiles, useSessionHistory, useSshConfig, useTunnels } from '../api/queries.js';
import { startTunnel, stopForward } from '../api/tunnels.js';
import { useActiveCommandButtonGroup } from '../command-button-groups.js';
import { confirmDiscardRemoteEditors } from '../editor/remote-editor-registry.js';
import { fileBrowserConnection, toggleFileBrowser } from '../file-browser.js';
import { useWslShellProfiles } from '../local-shell-launchers.js';
import { HOTKEY_MOD_LABEL } from '../platform.js';
import { selectQuickLauncherItems } from '../quick-launcher.js';
import { connectManagedHost, connectTarget, openLocalShellProfile, openLocalTerminal } from '../session-actions.js';
import { usePrefsStore } from '../state/prefs.js';
import { recentTabIds, useTabsStore } from '../state/tabs.js';
import { showErrorToast, showToast } from '../state/toast.js';
import { useUiStore } from '../state/ui.js';
import { useEnvironmentsStore } from '../state/environments.js';
import { useRexHostsStore } from '../state/rex-hosts.js';
import { environmentLaunchItems, rememberedRexLaunchItems } from '../environment-launcher.js';
import { useWorkspacesStore } from '../state/workspaces.js';
import { isLineSession, sessionAttached, supportsBreak } from '../terminal/send-break.js';
import { canSendSpecialKey, isLibvirtConsole } from '../terminal/special-keys.js';
import { findVaultSecret, runCommandButton } from '../vault-secrets.js';
import { focusOpenWorkspace, openWorkspace } from '../workspace-persistence.js';
import { useDialPrompts } from './WindowDialPrompts.js';
import { chordSx } from './chord-style.js';
import {
  type LauncherResult,
  type LauncherAction,
  buildCatalogResults,
  buildQueryResults,
  buildActionResults,
} from './quick-launcher-results.js';
import { ResultIcon, ResultKindLabel, KeyHint } from './QuickLauncherLabels.js';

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
  const sourceControl = usePrefsStore((state) => state.sourceControlEnabled);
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
  const dialPrompts = useDialPrompts();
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
  const activeEditor = !!activeTab?.activeEditorPath;
  const activeSpecialKeys = canSendSpecialKey(activeTab)
    ? isLibvirtConsole(activeTab) ? 'libvirt' : 'terminal'
    : undefined;
  const activeSystemOpenSsh = activeTab?.systemOpenSsh === true;
  const liveCount = useMemo(() => tabs.filter(
    (tab) =>
      tab.profile &&
      (tab.status === 'connected' || tab.status === 'connecting'),
  ).length, [tabs]);

  // The catalog is the expensive half and does not depend on the query, so it
  // is built once per data change instead of on every keystroke. Only the
  // history and quick-connect entries follow what is typed.
  const catalogResults = useMemo(
    () =>
      buildCatalogResults({
        tabs,
        activeId,
        recentTabIds: recentTabIds(),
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
        activeFiles: !!activeFiles,
        activeLine,
        activeBreak,
        activeSpecialKeys,
        activeSystemOpenSsh,
        activeEditor,
        sourceControl,
        keybindings,
      }),
    [activeBreak, activeEditor, activeFiles, activeLine, activeSpecialKeys, activeSystemOpenSsh, keybindings, sourceControl],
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
  const searching = !!deferredQuery.trim();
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

  const close = () => setOpen(false);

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
        await startTunnel(tunnel, dialPrompts());
        showToast('success', `Started tunnel “${tunnel.name ?? tunnel.target}”.`);
      }
      refreshForwarding();
      close();
    } catch (error) {
      if (!(error instanceof DialError && error.cancelled)) showErrorToast(error);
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
      case 'tunnels':
        ui.setForwardingOpen(true);
        break;
      case 'environments':
        ui.setEnvironmentsPanel({});
        break;
      case 'source-control':
        ui.setSidebarView('source-control');
        break;
      case 'sftp': {
        const tab = tabState.tabs.find((candidate) => candidate.id === tabState.activeId);
        if (fileBrowserConnection(tab)) toggleFileBrowser();
        break;
      }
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
        if (result.status === 'closed') useTabsStore.getState().reconnect([result.tabId]);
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
          placeholder="Search tabs, hosts, workspaces, commands…"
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
                  <ResultLine result={result} searching={searching} busy={busyResultId === result.id} />
                </ListItemButton>
              );
            })}
            {results.length === 0 && !loading ? (
              <Stack sx={{ py: 5, px: 3, alignItems: 'center', textAlign: 'center' }}>
                <SearchIcon sx={{ color: 'text.disabled', fontSize: 34, mb: 1 }} />
                <Typography variant="body2" color="textSecondary">
                  {searching
                    ? `No launcher results match “${deferredQuery.trim()}”.`
                    : 'Type to find hosts, commands and settings.'}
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
    </>
  );
}

/**
 * What a result says. Every key greys the results out and brings them back,
 * which touches their rows only.
 */
const ResultLine = memo(function ResultLine({
  result,
  searching,
  busy,
}: {
  result: LauncherResult;
  searching: boolean;
  busy: boolean;
}) {
  return (
    <>
      <ListItemIcon sx={{ minWidth: 38 }}>
        <ResultIcon result={result} />
      </ListItemIcon>
      <ListItemText
        primary={result.label}
        secondary={
          result.disabledReason ??
          (searching ? undefined : result.detailWhenEmpty) ??
          result.shownDetail ??
          result.detail
        }
        slotProps={{
          primary: { noWrap: true, sx: { fontWeight: 600 } },
          secondary: { noWrap: true },
        }}
      />
      <ResultKindLabel result={result} busy={busy} />
    </>
  );
});

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, value]);
  return debounced;
}
