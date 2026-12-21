import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import LaptopOutlinedIcon from '@mui/icons-material/LaptopOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import RefreshIcon from '@mui/icons-material/Refresh';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { GitRepository, SourceControlAction, SourceControlStatusResponse } from '@muxus/shared';
import { copyToClipboard } from '../clipboard.js';
import { useSetHostSourceControl } from './source-control-hosts.js';
import { sourceControlQuery, useSourceControlScope } from './source-control-status.js';
import { diffTabPath, repositoryFilePath, type DiffRequest, type SourceControlScope } from '../source-control.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore } from '../state/tabs.js';
import { showToast } from '../state/toast.js';
import { useRunSourceControlAction } from './source-control-actions.js';
import { SourceControlIcon } from './source-control-icon.js';
import { PanelHeader } from './sidebar/PanelHeader.js';
import { type MenuState, Notice } from './SourceControlRows.js';
import { RepositorySection } from './SourceControlRepository.js';

/**
 * Sections that start folded, by the last part of their key. Commits and
 * stashes are a look back, not the work at hand.
 */
const FOLDED_BY_DEFAULT = new Set(['commits', 'stashes', 'entry']);
/** Folds the person changed, kept while the window is open so the view is as it was left. */
const toggled = new Set<string>();

function useFolds(): [(key: string) => boolean, (key: string) => void] {
  const [, setVersion] = useState(0);
  const isOpen = useCallback((key: string) => {
    const folded = FOLDED_BY_DEFAULT.has(key.slice(key.lastIndexOf('|') + 1));
    return toggled.has(key) ? folded : !folded;
  }, []);
  const toggle = useCallback((key: string) => {
    if (toggled.has(key)) toggled.delete(key);
    else toggled.add(key);
    setVersion((version) => version + 1);
  }, []);
  return [isOpen, toggle];
}

/**
 * Source control, as VS Code shows it, for the folders open in this window's
 * sessions: each repository with its branch, its changes by area, its
 * stashes and its latest commits. A file opens as a comparison of its two
 * versions. Changes are staged, discarded and committed here, and the branch
 * pushed and pulled, as in an editor.
 */
export const SourceControlPanel = memo(function SourceControlPanel({ shown, tabId }: { shown: boolean; tabId?: string }) {
  const { scope, enabled, readable, windows, remote, offHosts, focused, refreshSeconds } = useSourceControlScope(tabId);
  const setPrefs = usePrefsStore((state) => state.set);
  const [isOpen, toggleFold] = useFolds();
  const [menu, setMenu] = useState<MenuState>();

  // A `cd` keeps the last list on screen until the new one is read; another
  // session never shows the one before's.
  const shownFor = useRef<string>(undefined);
  useEffect(() => {
    shownFor.current = scope?.tabId;
  }, [scope?.tabId]);
  const interval = refreshSeconds > 0 && focused && shown ? refreshSeconds * 1000 : false;
  const result = useQuery({
    ...sourceControlQuery(scope),
    enabled: shown && readable,
    refetchInterval: interval,
    refetchIntervalInBackground: false,
    placeholderData: (previous: SourceControlStatusResponse | undefined) =>
      shownFor.current === scope?.tabId ? previous : undefined,
  });
  const { refetch } = result;
  // Coming back to the window is when a commit made elsewhere shows up.
  useEffect(() => {
    if (focused && shown && readable) void refetch();
    // Only the moment focus returns; the query's own changes need no reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);

  const fetching = readable && result.isFetching;
  const openMenu = (event: MouseEvent, items: MenuState['items']) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ anchor: { top: event.clientY, left: event.clientX }, items });
  };
  const copy = (text: string, what: string) => {
    void copyToClipboard(text).then((ok) => {
      if (ok) showToast('success', `Copied the ${what}.`);
    });
  };
  const runAction = useRunSourceControlAction();
  const setHostSourceControl = useSetHostSourceControl();
  // A sidebar host keeps the choice itself, where its editor shows it too; an
  // address typed has no record, so Settings keeps a list of those.
  const turnOffHost = (scope: SourceControlScope) => {
    const host = scope.host;
    if (!host) return;
    if (host.record) {
      setHostSourceControl(host.record, false);
      return;
    }
    setPrefs({
      sourceControlOffHosts: [
        ...offHosts.filter((other) => other.key !== host.key),
        { key: host.key, label: host.label },
      ],
    });
  };
  const turnOnHost = (scope: SourceControlScope) => {
    const host = scope.host;
    if (!host) return;
    if (host.record) {
      // Back to following Settings where that reads git on hosts; on for this one where it does not.
      setHostSourceControl(host.record, remote ? null : true);
      return;
    }
    setPrefs({
      sourceControlOffHosts: offHosts.filter((other) => other.key !== host.key),
      ...(remote ? {} : { sourceControlRemote: true }),
    });
  };

  // A comparison opens beside the session's files, as VS Code opens a change:
  // in a tab the next one takes over, until a double-click keeps it.
  const openDiff = (scope: SourceControlScope, root: string, request: DiffRequest, keep = false) => {
    const store = useTabsStore.getState();
    store.openEditor(scope.tabId, diffTabPath({ target: scope.target, root, request }), !keep);
    store.activate(scope.tabId);
  };
  const openFile = (scope: SourceControlScope, root: string, path: string) => {
    const store = useTabsStore.getState();
    store.openEditor(scope.tabId, repositoryFilePath(root, path, scope.local && windows));
    store.activate(scope.tabId);
  };

  let body: ReactNode;
  if (!scope) {
    body = (
      <EmptyState>
        Open a local or SSH session in a git repository, or browse to one in the file browser, to see its
        changes here.
      </EmptyState>
    );
  } else {
    const loading = result.isPending && result.fetchStatus !== 'idle';
    body = (
      <List dense disablePadding role="tree" aria-label="Source control" sx={{ py: 0.5 }}>
        <SessionHeader
          scope={scope}
          onMenu={(event) =>
            openMenu(event, [
              ...scope.folders.map((folder) => ({
                label: folder === scope.cwd ? 'Copy terminal folder' : 'Copy file browser folder',
                icon: <ContentCopyOutlinedIcon fontSize="small" />,
                run: () => copy(folder, 'folder path'),
              })),
              ...(!scope.local && enabled
                ? [
                    {
                      label: 'Turn off for this host',
                      icon: <VisibilityOffOutlinedIcon fontSize="small" />,
                      run: () => turnOffHost(scope),
                    },
                  ]
                : []),
            ])
          }
        />
        {!enabled ? (
          <Notice
            icon={<VisibilityOffOutlinedIcon fontSize="inherit" />}
            text={
              remote || scope.host?.override === false
                ? `Source control is off for ${scope.host?.label ?? scope.label}.`
                : 'Source control is off for SSH hosts.'
            }
            actions={[{ label: 'Turn on', run: () => turnOnHost(scope) }]}
          />
        ) : scope.folders.length === 0 ? (
          <Notice
            icon={<ErrorOutlineIcon fontSize="inherit" />}
            text="This session's folder is not known yet. It shows once the shell reports it, or once you browse to a folder in the file browser."
          />
        ) : (
          <>
            <ScopeSection
              scope={scope}
              result={result}
              isOpen={isOpen}
              toggleFold={toggleFold}
              onMenu={openMenu}
              onDiff={(root, request, keep) => openDiff(scope, root, request, keep)}
              onOpenFile={(root, path) => openFile(scope, root, path)}
              onCopy={copy}
              onAction={(repo, action) => runAction(scope, repo, action)}
            />
            {!loading && !result.isError && result.data?.status === 'ok' && result.data.repositories.length === 0 ? (
              <EmptyState>
                {scope.folders.length > 1
                  ? 'Neither folder is in a git repository.'
                  : 'This folder is not in a git repository.'}
              </EmptyState>
            ) : null}
          </>
        )}
      </List>
    );
  }

  return (
    <Stack sx={{ flex: 1, minHeight: 0 }}>
      <PanelHeader icon={<SourceControlIcon />} title="Source control">
        <Tooltip title="Refresh">
          <span>
            <IconButton aria-label="Refresh" disabled={!readable} onClick={() => void refetch()}>
              {fetching ? <CircularProgress size={16} /> : <RefreshIcon />}
            </IconButton>
          </span>
        </Tooltip>
      </PanelHeader>
      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>{body}</Box>
      <Menu
        open={!!menu}
        onClose={() => setMenu(undefined)}
        anchorReference="anchorPosition"
        anchorPosition={menu?.anchor}
      >
        {menu?.items.flatMap((item, index) => [
          ...(item.divider && index > 0 ? [<Divider key={`${item.label}-divider`} />] : []),
          <MenuItem
            key={item.label}
            dense
            disabled={item.disabled}
            onClick={() => {
              setMenu(undefined);
              item.run();
            }}
            sx={item.danger ? { color: 'error.main', '& .MuiListItemIcon-root': { color: 'inherit' } } : undefined}
          >
            {item.icon ? (
              <ListItemIcon>{item.icon}</ListItemIcon>
            ) : menu.items.some((other) => other.icon) ? (
              // Text lines up with the entries that have an icon.
              <ListItemIcon />
            ) : null}
            <ListItemText>{item.label}</ListItemText>
          </MenuItem>,
        ])}
      </Menu>
    </Stack>
  );
});

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Stack spacing={1.5} sx={{ alignItems: 'center', p: 3, pt: 4, textAlign: 'center' }}>
      <SourceControlIcon sx={{ fontSize: 32, color: 'text.disabled' }} />
      <Typography variant="body2" color="textSecondary">
        {children}
      </Typography>
    </Stack>
  );
}

/**
 * The session followed and where it is: the terminal's folder, and the file
 * browser's when that is another one.
 */
function SessionHeader({
  scope,
  onMenu,
}: {
  scope: SourceControlScope;
  onMenu: (event: MouseEvent) => void;
}) {
  const lines = [
    scope.cwd
      ? {
          icon: <TerminalOutlinedIcon fontSize="inherit" />,
          path: scope.cwd,
          what: 'Terminal',
        }
      : undefined,
    scope.browsed
      ? {
          icon: <FolderOutlinedIcon fontSize="inherit" />,
          path: scope.browsed,
          what: 'File browser',
        }
      : undefined,
  ].filter((line) => !!line);
  return (
    <Box
      component="li"
      onContextMenu={onMenu}
      sx={{
        listStyle: 'none',
        px: 1.5,
        pt: 0.5,
        pb: 1,
        mb: 0.5,
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', minWidth: 0, fontSize: 16 }}>
        {scope.local ? (
          <LaptopOutlinedIcon fontSize="inherit" sx={{ color: 'text.secondary' }} />
        ) : (
          <DnsOutlinedIcon fontSize="inherit" sx={{ color: 'text.secondary' }} />
        )}
        <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0, fontWeight: 600 }}>
          {scope.label}
        </Typography>
        <IconButton size="small" aria-label="Session actions" onClick={onMenu} sx={{ p: 0.25 }}>
          <MoreVertIcon fontSize="inherit" />
        </IconButton>
      </Stack>
      {lines.map((line) => (
        <Tooltip key={line.what} title={`${line.what}: ${line.path}`} placement="right">
          <Stack
            direction="row"
            spacing={0.75}
            sx={{
              alignItems: 'flex-start',
              mt: 0.25,
              color: 'text.secondary',
              fontSize: 14,
            }}
          >
            <Box sx={{ display: 'flex', pt: '2px' }}>{line.icon}</Box>
            <Typography
              variant="caption"
              sx={{
                flex: 1,
                minWidth: 0,
                color: 'inherit',
                fontFamily: 'monospace',
                overflowWrap: 'anywhere',
              }}
            >
              {line.path}
            </Typography>
          </Stack>
        </Tooltip>
      ))}
    </Box>
  );
}

function ScopeSection({
  scope,
  result,
  isOpen,
  toggleFold,
  onMenu,
  onDiff,
  onOpenFile,
  onCopy,
  onAction,
}: {
  scope: SourceControlScope;
  result: UseQueryResult<SourceControlStatusResponse>;
  isOpen: (key: string) => boolean;
  toggleFold: (key: string) => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onDiff: (root: string, request: DiffRequest, keep?: boolean) => void;
  onOpenFile: (root: string, path: string) => void;
  onCopy: (text: string, what: string) => void;
  onAction: (repo: GitRepository, action: SourceControlAction) => Promise<boolean>;
}) {
  const data = result.data;
  const repositories = data?.status === 'ok' ? data.repositories : [];
  const depth = 0;

  return (
    <>
      {result.isError ? (
        <Notice
          depth={depth}
          icon={<ErrorOutlineIcon fontSize="inherit" />}
          tone="error"
          text={`Could not read git: ${result.error instanceof Error ? result.error.message : String(result.error)}`}
          actions={[{ label: 'Retry', run: () => void result.refetch() }]}
        />
      ) : null}
      {data?.status === 'no-git' ? (
        <Notice
          depth={depth}
          icon={<ErrorOutlineIcon fontSize="inherit" />}
          text={scope.local ? 'git is not installed on this computer.' : 'git is not installed on this host.'}
        />
      ) : null}
      {data?.status === 'unsupported' ? (
        <Notice depth={depth} icon={<ErrorOutlineIcon fontSize="inherit" />} text={data.message} />
      ) : null}
      {result.isPending && result.fetchStatus !== 'idle' ? (
        <Notice depth={depth} icon={<CircularProgress size={12} />} text="Reading git…" />
      ) : null}
      {repositories.map((repo) => (
        <RepositorySection
          key={repo.root}
          scope={scope}
          repo={repo}
          depth={depth}
          isOpen={isOpen}
          toggleFold={toggleFold}
          onMenu={onMenu}
          onDiff={(request, keep) => onDiff(repo.root, request, keep)}
          onOpenFile={(path) => onOpenFile(repo.root, path)}
          onCopy={onCopy}
          onAction={(action) => onAction(repo, action)}
        />
      ))}
      {data?.status === 'ok'
        ? data.problems.map((problem) => (
            <Notice
              key={problem.folder}
              depth={depth}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="warning"
              text={`${problem.folder}: ${problem.message.split('\n')[0]}`}
              detail={problem.message}
            />
          ))
        : null}
    </>
  );
}
