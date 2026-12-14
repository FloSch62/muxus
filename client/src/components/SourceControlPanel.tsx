import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DifferenceOutlinedIcon from '@mui/icons-material/DifferenceOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import LaptopOutlinedIcon from '@mui/icons-material/LaptopOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import RefreshIcon from '@mui/icons-material/Refresh';
import RemoveIcon from '@mui/icons-material/Remove';
import UndoIcon from '@mui/icons-material/Undo';
import UnarchiveOutlinedIcon from '@mui/icons-material/UnarchiveOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  repositoryName,
  type GitCommitSummary,
  type GitFileChange,
  type GitRepository,
  type GitStash,
  type SourceControlAction,
  type SourceControlStatusResponse,
} from '@muxus/shared';
import { useAppInfo, useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { fetchSourceControlCommit, fetchSourceControlStatus } from '../api/source-control.js';
import { copyToClipboard } from '../clipboard.js';
import { sourceControlHostFor, useSetHostSourceControl } from './source-control-hosts.js';
import {
  canDiff,
  canDiscard,
  canStage,
  canUnstage,
  changePaths,
  discardAction,
  discardQuestion,
  gitOutputSummary,
  operationActions,
  diffTabPath,
  changeColor,
  changeDescription,
  changedFileCount,
  changeGroups,
  changeLetter,
  commitAge,
  commitDiff,
  operationLabel,
  preferredRemote,
  scopeEnabled,
  repositoryFilePath,
  followedSessionId,
  sessionScope,
  splitChangePath,
  workingDiff,
  type DiffRequest,
  type SourceControlScope,
} from '../source-control.js';
import { confirmAction, promptForText } from '../state/dialogs.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore } from '../state/tabs.js';
import { showToast } from '../state/toast.js';
import { FileTypeIcon } from './FileTypeIcon.js';
import { CommitBox, SyncButton, type CommitOptions } from './SourceControlCommitBox.js';
import {
  repositoryKey,
  useRunSourceControlAction,
  useSourceControlActivity,
  type PanelMenuItem,
} from './source-control-actions.js';
import { SourceControlIcon } from './source-control-icon.js';
import { PanelHeader } from './sidebar/PanelHeader.js';
import { treeLabelSx, treeRowSx } from './sidebar/tree-row-style.js';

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

interface MenuState {
  anchor: { top: number; left: number };
  items: PanelMenuItem[];
}

/** A small button a row shows while the pointer is over it. */
interface RowAction {
  label: string;
  icon: ReactNode;
  run: () => void;
}

const NO_ROW_ACTIONS: readonly RowAction[] = [];
const NO_MENU_ITEMS: readonly PanelMenuItem[] = [];
const NO_NOTICE_ACTIONS: readonly { label: string; run: () => void }[] = [];

/** The window's focus starts a reading at once, and the interval only runs while it has it. */
function useWindowFocus(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('focus', on);
      window.removeEventListener('blur', off);
    };
  }, []);
  return focused;
}

/**
 * Source control, as VS Code shows it, for the folders open in this window's
 * sessions: each repository with its branch, its changes by area, its
 * stashes and its latest commits. A file opens as a comparison of its two
 * versions. Changes are staged, discarded and committed here, and the branch
 * pushed and pulled, as in an editor.
 *
 * Git only runs while the view is on screen: once when it comes up or a
 * folder changes, again when the window gets focus, and on the chosen
 * interval while it has it.
 */
export const SourceControlPanel = memo(function SourceControlPanel({ shown, tabId }: { shown: boolean; tabId?: string }) {
  const remote = usePrefsStore((state) => state.sourceControlRemote);
  const refreshSeconds = usePrefsStore((state) => state.sourceControlRefreshSeconds);
  const offHosts = usePrefsStore((state) => state.sourceControlOffHosts);
  const setPrefs = usePrefsStore((state) => state.set);
  const tabs = useTabsStore((state) => state.tabs);
  const activeId = useTabsStore((state) => state.activeId);
  const windows = useAppInfo().data?.platform === 'win32';
  const { data: config } = useSshConfig();
  const { data: saved } = useSavedHostProfiles();
  const focused = useWindowFocus();
  const [isOpen, toggleFold] = useFolds();
  const [menu, setMenu] = useState<MenuState>();

  // The session in front, or the last one while something else is.
  const [previousId, setPreviousId] = useState<string>();
  const followedId = tabId ?? followedSessionId(tabs, activeId, previousId);
  useEffect(() => {
    if (followedId && followedId !== previousId) setPreviousId(followedId);
  }, [followedId, previousId]);
  const followed = followedId ? tabs.find((tab) => tab.id === followedId) : undefined;
  const scope = useMemo(
    () =>
      followed
        ? sessionScope(followed, windows, (profile) =>
            sourceControlHostFor(profile, config?.hosts ?? [], saved?.profiles ?? []),
          )
        : undefined,
    [followed, windows, config, saved],
  );
  const offKeys = useMemo(() => new Set(offHosts.map((host) => host.key)), [offHosts]);
  const enabled = !!scope && scopeEnabled(scope, remote, offKeys);
  const readable = enabled && scope.folders.length > 0;

  // A `cd` keeps the last list on screen until the new one is read; another
  // session never shows the one before's.
  const shownFor = useRef<string>(undefined);
  useEffect(() => {
    shownFor.current = scope?.tabId;
  }, [scope?.tabId]);
  const interval = refreshSeconds > 0 && focused && shown ? refreshSeconds * 1000 : false;
  const result = useQuery({
    queryKey: ['source-control', scope?.key, scope?.folders],
    queryFn: () => fetchSourceControlStatus(scope!.target, scope!.folders),
    enabled: shown && readable,
    refetchInterval: interval,
    refetchIntervalInBackground: false,
    placeholderData: (previous: SourceControlStatusResponse | undefined) =>
      shownFor.current === scope?.tabId ? previous : undefined,
    retry: false,
    staleTime: 2_000,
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
    const repositories = result.data?.status === 'ok' ? result.data.repositories : [];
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
              onDiff={(root, items, at, keep) => openDiff(scope, root, items[at]!, keep)}
              onOpenFile={(root, path) => openFile(scope, root, path)}
              onCopy={copy}
              onAction={(repo, action) => runAction(scope, repo, action)}
            />
            {!loading && !result.isError && result.data?.status === 'ok' && repositories.length === 0 ? (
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

/** A quiet line about a host, a folder or a repository, with what can be done about it. */
function Notice({
  icon,
  text,
  detail,
  tone,
  depth = 0,
  actions = NO_NOTICE_ACTIONS,
}: {
  icon: ReactNode;
  text: string;
  detail?: string;
  tone?: 'warning' | 'error';
  depth?: number;
  actions?: readonly { label: string; run: () => void }[];
}) {
  return (
    <Box
      component="li"
      sx={[
        treeRowSx(depth, undefined),
        {
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          height: 'auto',
          minHeight: 26,
          listStyle: 'none',
          color: tone ? `${tone}.main` : 'text.secondary',
          fontSize: 16,
        },
      ]}
    >
      {icon}
      <Tooltip
        title={detail ? <Box sx={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: 11 }}>{detail}</Box> : ''}
        placement="right"
      >
        <Typography
          variant="caption"
          sx={{
            flex: 1,
            minWidth: 0,
            color: 'inherit',
            overflowWrap: 'anywhere',
          }}
        >
          {text}
        </Typography>
      </Tooltip>
      {actions.map((action) => (
        <Button
          key={action.label}
          size="small"
          sx={{ py: 0, px: 0.75, minWidth: 0, fontSize: 12, flexShrink: 0 }}
          onClick={action.run}
        >
          {action.label}
        </Button>
      ))}
    </Box>
  );
}

/** The buttons a row shows while the pointer is over it, or while one of them has focus. */
function RowActions({ actions }: { actions: readonly RowAction[] }) {
  return (
    <>
      {actions.map((action) => (
        <Tooltip key={action.label} title={action.label} disableInteractive>
          <IconButton
            className="row-action"
            size="small"
            aria-label={action.label}
            sx={{ p: '2px', opacity: 0, '& .MuiSvgIcon-root': { fontSize: 16 } }}
            onClick={(event) => {
              event.stopPropagation();
              action.run();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {action.icon}
          </IconButton>
        </Tooltip>
      ))}
    </>
  );
}

/** A row that folds what is under it. */
function FoldRow({
  depth,
  open,
  onToggle,
  icon,
  label,
  secondary,
  count,
  tooltip,
  onMenu,
  bold,
  actions = NO_ROW_ACTIONS,
}: {
  depth: number;
  open: boolean;
  onToggle: () => void;
  icon?: ReactNode;
  label: ReactNode;
  secondary?: ReactNode;
  count?: number;
  tooltip?: ReactNode;
  onMenu?: (event: MouseEvent) => void;
  bold?: boolean;
  actions?: readonly RowAction[];
}) {
  const row = (
    <ListItemButton
      component="li"
      role="treeitem"
      aria-expanded={open}
      dense
      onClick={onToggle}
      onContextMenu={onMenu}
      sx={[
        treeRowSx(depth, undefined),
        {
          gap: 0.5,
          '&:hover .row-action, & .row-action:focus-visible': { opacity: 1 },
        },
      ]}
    >
      <ChevronRightIcon
        sx={{
          fontSize: 16,
          color: 'text.secondary',
          flexShrink: 0,
          transform: open ? 'rotate(90deg)' : 'none',
          transition: 'transform 120ms ease',
        }}
      />
      {icon ? (
        <Box
          sx={{
            display: 'flex',
            color: 'text.secondary',
            fontSize: 16,
            flexShrink: 0,
          }}
        >
          {icon}
        </Box>
      ) : null}
      <Typography
        component="span"
        sx={{
          ...treeLabelSx,
          ...(bold ? { fontWeight: 550 } : { color: 'text.secondary', fontSize: 12 }),
          minWidth: 0,
        }}
      >
        {label}
      </Typography>
      {secondary ? (
        <Typography
          component="span"
          variant="caption"
          color="textSecondary"
          noWrap
          sx={{ minWidth: 0, flexShrink: 1 }}
        >
          {secondary}
        </Typography>
      ) : null}
      <Box sx={{ flex: 1 }} />
      <RowActions actions={actions} />
      {onMenu ? (
        <IconButton
          className="row-action"
          size="small"
          aria-label="More actions"
          sx={{ p: '2px', opacity: 0, '& .MuiSvgIcon-root': { fontSize: 16 } }}
          onClick={(event) => onMenu(event)}
        >
          <MoreVertIcon />
        </IconButton>
      ) : null}
      {count !== undefined ? <CountBadge count={count} /> : null}
    </ListItemButton>
  );
  return tooltip ? (
    <Tooltip title={tooltip} placement="right" enterDelay={600} disableInteractive>
      {row}
    </Tooltip>
  ) : (
    row
  );
}

function CountBadge({ count }: { count: number }) {
  return (
    <Box
      component="span"
      sx={{
        flexShrink: 0,
        minWidth: 18,
        height: 18,
        px: 0.75,
        boxSizing: 'border-box',
        borderRadius: 9,
        bgcolor: 'action.selected',
        color: 'text.secondary',
        fontSize: 11,
        lineHeight: '18px',
        textAlign: 'center',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {count}
    </Box>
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
  onDiff: (root: string, items: DiffRequest[], index: number, keep?: boolean) => void;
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
          onDiff={(items, index, keep) => onDiff(repo.root, items, index, keep)}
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

function branchSummary(repo: GitRepository): string {
  const { head } = repo;
  const name = head.branch ?? (head.oid ? `${head.oid.slice(0, 7)} (detached)` : 'no commits yet');
  const sync = [head.ahead ? `↑${head.ahead}` : '', head.behind ? `↓${head.behind}` : '']
    .filter(Boolean)
    .join(' ');
  return [name, sync].filter(Boolean).join(' ');
}

function repositoryTooltip(repo: GitRepository): string {
  return [
    repo.root,
    repo.head.upstream ? `Tracking ${repo.head.upstream}` : 'No upstream branch',
    ...[preferredRemote(repo)].filter((remote) => !!remote).map((remote) => `${remote.name}: ${remote.url}`),
  ].join('\n');
}

function RepositorySection({
  scope,
  repo,
  depth,
  isOpen,
  toggleFold,
  onMenu,
  onDiff,
  onOpenFile,
  onCopy,
  onAction,
}: {
  scope: SourceControlScope;
  repo: GitRepository;
  depth: number;
  isOpen: (key: string) => boolean;
  toggleFold: (key: string) => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onDiff: (items: DiffRequest[], index: number, keep?: boolean) => void;
  onOpenFile: (path: string) => void;
  onCopy: (text: string, what: string) => void;
  onAction: (action: SourceControlAction) => Promise<boolean>;
}) {
  const key = `${scope.key}|${repo.root}`;
  const open = isOpen(key);
  const activityKey = repositoryKey(scope, repo.root);
  const running = useSourceControlActivity((state) => state.running[activityKey]);
  const failure = useSourceControlActivity((state) => state.failures[activityKey]);
  const dismiss = useSourceControlActivity((state) => state.dismiss);
  const setMessage = useSourceControlActivity((state) => state.setMessage);
  const busy = (running?.length ?? 0) > 0;
  const progress = running?.filter(Boolean).at(-1);
  const groups = changeGroups(repo);
  const remote = preferredRemote(repo)?.name;
  // One list across the groups, in the order shown, for stepping through in the dialog.
  const diffable = groups.flatMap((group) => group.changes).filter(canDiff);
  const diffs = diffable.map(workingDiff);
  const untracked = repo.changes.some((change) => change.area === 'untracked');
  const ownMessage = repo.operation === 'merge' || repo.operation === 'cherry-pick' || repo.operation === 'revert';

  const act = (action: SourceControlAction) => void onAction(action);
  const stage = (changes: readonly GitFileChange[]) =>
    act({ kind: 'stage', paths: repo.truncated && changes.length > 1 ? 'all' : changePaths(changes) });
  const unstage = (changes: readonly GitFileChange[]) =>
    act({ kind: 'unstage', paths: repo.truncated && changes.length > 1 ? 'all' : changePaths(changes) });
  // What was seen is what goes: a file that turned up since is left alone,
  // unless the list was cut off and there is no other way to name them all.
  const discard = async (changes: readonly GitFileChange[]) => {
    const targets = changes.filter(canDiscard);
    if (targets.length === 0) return;
    const question = discardQuestion(targets);
    const restoring = targets.length === 1 && targets[0]!.kind === 'deleted';
    const everything = repo.truncated && targets.length > 1;
    const confirmed = await confirmAction({
      ...question,
      ...(everything
        ? { description: `${question.description} Files changed beyond those listed are discarded too.` }
        : {}),
      destructive: !restoring,
    });
    if (!confirmed) return;
    const listed = discardAction(targets);
    act(
      everything
        ? {
            kind: 'discard',
            tracked: listed.tracked.length > 0 ? 'all' : [],
            untracked: listed.untracked.length > 0 ? 'all' : [],
          }
        : listed,
    );
  };
  const commit = async (options: CommitOptions) => {
    const message = useSourceControlActivity.getState().messages[activityKey] ?? '';
    const done = await onAction({
      kind: 'commit',
      message,
      ...(options.all ? { all: true } : {}),
      ...(options.amend ? { amend: true } : {}),
      ...(options.push ? { push: true, ...(remote && !repo.head.upstream ? { remote } : {}) } : {}),
    });
    // A message typed on while it ran is the next commit's.
    if (done && (useSourceControlActivity.getState().messages[activityKey] ?? '') === message) {
      setMessage(activityKey, '');
    }
  };
  const stash = async (withUntracked: boolean) => {
    const message = await promptForText({
      title: withUntracked ? 'Stash all changes' : 'Stash changes',
      description: withUntracked
        ? 'Changes and the files git does not track are put away and the working tree is left clean.'
        : 'Changes to tracked files are put away; files git does not track stay.',
      label: 'Message (optional)',
      allowEmpty: true,
      confirmLabel: 'Stash',
    });
    if (message === null) return;
    act({ kind: 'stash', ...(withUntracked ? { untracked: true } : {}), ...(message.trim() ? { message } : {}) });
  };
  const abort = async (operation: NonNullable<GitRepository['operation']>) => {
    if (operation !== 'bisect') {
      const confirmed = await confirmAction({
        title: `Abort the ${operation}?`,
        description: `The repository goes back to where it was before the ${operation} started. Conflicts you resolved are lost.`,
        confirmLabel: `Abort ${operation}`,
        destructive: true,
      });
      if (!confirmed) return;
    }
    act({ kind: 'abort', operation });
  };

  const repoMenu = (event: MouseEvent) =>
    onMenu(event, [
      ...(repo.head.upstream
        ? [
            {
              label: 'Pull',
              icon: <CloudDownloadOutlinedIcon fontSize="small" />,
              run: () => act({ kind: 'pull' }),
              disabled: busy,
            },
          ]
        : []),
      ...(repo.head.branch && (repo.head.upstream || remote)
        ? [
            {
              label: repo.head.upstream ? 'Push' : `Publish branch to ${remote}`,
              icon: <CloudUploadOutlinedIcon fontSize="small" />,
              run: () => act({ kind: 'push', ...(repo.head.upstream ? {} : { remote }) }),
              disabled: busy,
            },
          ]
        : []),
      ...(repo.remotes.length > 0
        ? [{ label: 'Fetch', run: () => act({ kind: 'fetch' }), disabled: busy }]
        : []),
      ...(repo.changes.length > 0
        ? [
            {
              label: 'Stash changes…',
              icon: <ArchiveOutlinedIcon fontSize="small" />,
              divider: true,
              run: () => void stash(false),
            },
            ...(untracked ? [{ label: 'Stash all, untracked files too…', run: () => void stash(true) }] : []),
          ]
        : []),
      ...(repo.stashes[0]
        ? [
            {
              label: 'Pop latest stash',
              icon: <UnarchiveOutlinedIcon fontSize="small" />,
              divider: repo.changes.length === 0,
              run: () => act({ kind: 'stash-pop', stash: { ref: repo.stashes[0]!.ref, hash: repo.stashes[0]!.hash } }),
            },
          ]
        : []),
      {
        label: 'Copy repository path',
        icon: <ContentCopyOutlinedIcon fontSize="small" />,
        divider: true,
        run: () => onCopy(repo.root, 'path'),
      },
      ...(repo.head.branch
        ? [
            {
              label: 'Copy branch name',
              run: () => onCopy(repo.head.branch!, 'branch name'),
            },
          ]
        : []),
      ...[preferredRemote(repo)]
        .filter((remote) => !!remote)
        .map((remote) => ({
          label: `Copy ${remote.name} URL`,
          run: () => onCopy(remote.url, `${remote.name} URL`),
        })),
    ]);

  const groupActions = (group: ReturnType<typeof changeGroups>[number]): RowAction[] => {
    switch (group.id) {
      case 'conflict':
        return [{ label: 'Mark all resolved (stage)', icon: <AddIcon />, run: () => stage(group.changes) }];
      case 'staged':
        return [{ label: 'Unstage all', icon: <RemoveIcon />, run: () => unstage(group.changes) }];
      case 'changes':
        return [
          ...(group.changes.some(canDiscard)
            ? [{ label: 'Discard all', icon: <UndoIcon />, run: () => void discard(group.changes) }]
            : []),
          { label: 'Stage all', icon: <AddIcon />, run: () => stage(group.changes) },
        ];
    }
  };
  const changeActions = (change: GitFileChange): RowAction[] => [
    ...(canDiscard(change)
      ? [
          {
            label: change.area === 'untracked' ? 'Delete' : 'Discard changes',
            icon: <UndoIcon />,
            run: () => void discard([change]),
          },
        ]
      : []),
    ...(canStage(change)
      ? [
          {
            label: change.area === 'conflict' ? 'Mark resolved (stage)' : 'Stage',
            icon: <AddIcon />,
            run: () => stage([change]),
          },
        ]
      : []),
    ...(canUnstage(change) ? [{ label: 'Unstage', icon: <RemoveIcon />, run: () => unstage([change]) }] : []),
  ];
  const changeMenu = (change: GitFileChange): PanelMenuItem[] => [
    ...(canStage(change)
      ? [
          {
            label: change.area === 'conflict' ? 'Mark resolved (stage)' : 'Stage changes',
            icon: <AddIcon fontSize="small" />,
            run: () => stage([change]),
          },
        ]
      : []),
    ...(canUnstage(change)
      ? [{ label: 'Unstage changes', icon: <RemoveIcon fontSize="small" />, run: () => unstage([change]) }]
      : []),
    ...(canDiscard(change)
      ? [
          {
            label: change.area === 'untracked' ? 'Delete file…' : 'Discard changes…',
            icon: <UndoIcon fontSize="small" />,
            danger: true,
            run: () => void discard([change]),
          },
        ]
      : []),
  ];
  const stashMenu = (entry: HistoryEntry): PanelMenuItem[] => {
    const stash = repo.stashes.find((candidate) => candidate.hash === entry.hash);
    if (!stash) return [];
    const ref = { ref: stash.ref, hash: stash.hash };
    return [
      { label: 'Apply stash', icon: <UnarchiveOutlinedIcon fontSize="small" />, run: () => act({ kind: 'stash-apply', stash: ref }) },
      { label: 'Pop stash', run: () => act({ kind: 'stash-pop', stash: ref }) },
      {
        label: 'Drop stash…',
        danger: true,
        run: () =>
          void confirmAction({
            title: `Drop ${stash.ref}?`,
            description: `“${stash.message}” is deleted with the changes it holds. This cannot be undone.`,
            confirmLabel: 'Drop stash',
            destructive: true,
          }).then((confirmed) => {
            if (confirmed) act({ kind: 'stash-drop', stash: ref });
          }),
      },
    ];
  };
  const commitMenu = (entry: HistoryEntry): PanelMenuItem[] =>
    entry.hash === repo.head.oid && repo.commits.length > 1
      ? [
          {
            label: 'Undo commit',
            icon: <UndoIcon fontSize="small" />,
            run: () => act({ kind: 'undo-commit' }),
            disabled: busy,
          },
        ]
      : [];
  const operation = repo.operation ? operationActions(repo.operation) : undefined;

  return (
    <>
      <FoldRow
        depth={depth}
        open={open}
        onToggle={() => toggleFold(key)}
        icon={<SourceControlIcon fontSize="inherit" />}
        label={repositoryName(repo.root)}
        secondary={branchSummary(repo)}
        bold
        tooltip={<Box sx={{ whiteSpace: 'pre-line' }}>{repositoryTooltip(repo)}</Box>}
        onMenu={repoMenu}
        count={changedFileCount(repo) || undefined}
      />
      {open ? (
        <>
          {repo.operation && operation ? (
            <Notice
              depth={depth + 1}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="warning"
              text={
                repo.changes.some((change) => change.area === 'conflict')
                  ? `${operationLabel(repo.operation)}: resolve the conflicts and stage them.`
                  : `${operationLabel(repo.operation)}.`
              }
              actions={[
                ...(operation.continue
                  ? [{ label: operation.continue, run: () => act({ kind: 'continue', operation: repo.operation! }) }]
                  : []),
                { label: operation.abort, run: () => void abort(repo.operation!) },
              ]}
            />
          ) : null}
          {repo.changes.length > 0 || ownMessage ? (
            <CommitBox
              repo={repo}
              depth={depth + 1}
              messageKey={activityKey}
              busy={busy}
              remote={remote}
              onCommit={(options) => void commit(options)}
              onAction={act}
              onMenu={onMenu}
            />
          ) : (
            <SyncButton repo={repo} depth={depth + 1} busy={busy} remote={remote} onAction={act} />
          )}
          {progress ? <Notice depth={depth + 1} icon={<CircularProgress size={12} />} text={progress} /> : null}
          {failure ? (
            <Notice
              depth={depth + 1}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="error"
              text={`${failure.title}: ${gitOutputSummary(failure.output) || 'git gave no reason.'}`}
              detail={failure.output}
              actions={[
                ...(failure.output ? [{ label: 'Copy', run: () => onCopy(failure.output, 'output') }] : []),
                { label: 'Dismiss', run: () => dismiss(activityKey) },
              ]}
            />
          ) : null}
          {groups.length === 0 ? (
            <Notice depth={depth + 1} icon={<Box component="span" sx={{ width: 16 }} />} text="No changes" />
          ) : null}
          {groups.map((group) => {
            const groupKey = `${key}|${group.id}`;
            const groupOpen = isOpen(groupKey);
            return (
              <Box component="ul" key={group.id} sx={{ m: 0, p: 0 }}>
                <FoldRow
                  depth={depth + 1}
                  open={groupOpen}
                  onToggle={() => toggleFold(groupKey)}
                  label={group.label}
                  count={group.changes.length}
                  actions={groupActions(group)}
                />
                {groupOpen
                  ? group.changes.map((change) => {
                      const at = diffable.indexOf(change);
                      return (
                        <ChangeRow
                          key={`${change.area}:${change.path}`}
                          change={change}
                          depth={depth + 2}
                          onOpen={at >= 0 ? () => onDiff(diffs, at) : undefined}
                          onKeep={at >= 0 ? () => onDiff(diffs, at, true) : undefined}
                          onOpenFile={
                            change.kind !== 'deleted' && canDiff(change)
                              ? () => onOpenFile(change.path)
                              : undefined
                          }
                          onMenu={onMenu}
                          onCopy={onCopy}
                          root={repo.root}
                          windows={scope.local && /^[A-Za-z]:/.test(repo.root)}
                          actions={changeActions(change)}
                          menuItems={changeMenu(change)}
                        />
                      );
                    })
                  : null}
              </Box>
            );
          })}
          {repo.truncated ? (
            <Notice
              depth={depth + 2}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="warning"
              text="More files changed than are listed."
            />
          ) : null}
          {repo.stashes.length > 0 ? (
            <HistorySection
              title="Stashes"
              foldKey={`${key}|stashes`}
              entries={repo.stashes.map((stash) => stashEntry(stash))}
              scope={scope}
              repo={repo}
              depth={depth + 1}
              isOpen={isOpen}
              toggleFold={toggleFold}
              onMenu={onMenu}
              onDiff={onDiff}
              onCopy={onCopy}
              entryMenu={stashMenu}
            />
          ) : null}
          {repo.commits.length > 0 ? (
            <HistorySection
              title="Commits"
              foldKey={`${key}|commits`}
              entries={repo.commits.map((commit) => commitEntry(commit))}
              scope={scope}
              repo={repo}
              depth={depth + 1}
              isOpen={isOpen}
              toggleFold={toggleFold}
              onMenu={onMenu}
              onDiff={onDiff}
              onCopy={onCopy}
              entryMenu={commitMenu}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

const ChangeRow = memo(function ChangeRow({
  change,
  depth,
  root,
  windows,
  onOpen,
  onKeep,
  onOpenFile,
  onMenu,
  onCopy,
  actions = NO_ROW_ACTIONS,
  menuItems = NO_MENU_ITEMS,
}: {
  change: GitFileChange;
  depth: number;
  root: string;
  windows: boolean;
  onOpen?: () => void;
  /** Keep the comparison a click opened: its tab is otherwise the next one's. */
  onKeep?: () => void;
  onOpenFile?: () => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onCopy: (text: string, what: string) => void;
  /** Stage, unstage, discard: beside the name on hover. */
  actions?: readonly RowAction[];
  /** The same in the context menu, after opening. */
  menuItems?: readonly PanelMenuItem[];
}) {
  const { name, dir } = splitChangePath(change.path);
  const color = changeColor(change.kind);
  const deleted = change.kind === 'deleted';
  const menu = (event: MouseEvent) =>
    onMenu(event, [
      ...(onOpen
        ? [
            {
              label: 'Open changes',
              icon: <DifferenceOutlinedIcon fontSize="small" />,
              run: onOpen,
            },
          ]
        : []),
      ...(onOpenFile
        ? [
            {
              label: 'Open file',
              icon: <InsertDriveFileOutlinedIcon fontSize="small" />,
              run: onOpenFile,
            },
          ]
        : []),
      ...menuItems.map((item, index) => (index === 0 ? { ...item, divider: true } : item)),
      {
        label: 'Copy path',
        icon: <ContentCopyOutlinedIcon fontSize="small" />,
        divider: true,
        run: () => onCopy(repositoryFilePath(root, change.path, windows), 'path'),
      },
      {
        label: 'Copy relative path',
        run: () => onCopy(change.path, 'relative path'),
      },
    ]);
  return (
    <Tooltip
      title={<Box sx={{ whiteSpace: 'pre-line' }}>{`${change.path}\n${changeDescription(change)}`}</Box>}
      placement="right"
      enterDelay={700}
      disableInteractive
    >
      <ListItemButton
        component="li"
        role="treeitem"
        dense
        onClick={onOpen ?? onOpenFile}
        onDoubleClick={onKeep}
        onContextMenu={menu}
        sx={[
          treeRowSx(depth, undefined),
          {
            gap: 0.75,
            '&:hover .row-action, & .row-action:focus-visible': { opacity: 1 },
          },
        ]}
      >
        <Box sx={{ display: 'flex', flexShrink: 0, '& svg': { fontSize: 16 } }}>
          <FileTypeIcon name={name.replace(/\/$/, '')} type={change.path.endsWith('/') ? 'dir' : 'file'} />
        </Box>
        <Typography
          component="span"
          sx={{
            ...treeLabelSx,
            flexShrink: 1,
            minWidth: 24,
            textDecoration: deleted ? 'line-through' : undefined,
          }}
        >
          {name}
        </Typography>
        <Typography
          component="span"
          variant="caption"
          color="textSecondary"
          noWrap
          sx={{ flex: 1, minWidth: 0, fontSize: 11.5 }}
        >
          {change.origPath ? `${change.origPath} → ` : ''}
          {dir}
        </Typography>
        {onOpenFile ? (
          <Tooltip title="Open file">
            <IconButton
              className="row-action"
              size="small"
              aria-label="Open file"
              sx={{
                p: '2px',
                opacity: 0,
                '& .MuiSvgIcon-root': { fontSize: 15 },
              }}
              onClick={(event) => {
                event.stopPropagation();
                onOpenFile();
              }}
            >
              <InsertDriveFileOutlinedIcon />
            </IconButton>
          </Tooltip>
        ) : null}
        <RowActions actions={actions} />
        <LineCounts change={change} />
        <Typography
          component="span"
          aria-label={changeDescription(change)}
          sx={{
            flexShrink: 0,
            width: 12,
            textAlign: 'center',
            fontSize: 12,
            fontWeight: 600,
            fontFamily: '"JetBrains Mono", monospace',
            color: `${color}.main`,
          }}
        >
          {changeLetter(change)}
        </Typography>
      </ListItemButton>
    </Tooltip>
  );
});

function LineCounts({ change }: { change: GitFileChange }) {
  if (change.binary) {
    return (
      <Typography
        component="span"
        variant="caption"
        color="textSecondary"
        sx={{ flexShrink: 0, fontSize: 11 }}
      >
        binary
      </Typography>
    );
  }
  if (change.additions === undefined && change.deletions === undefined) return null;
  return (
    <Box
      component="span"
      sx={{
        flexShrink: 0,
        display: 'flex',
        gap: 0.5,
        fontSize: 11,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {change.additions ? (
        <Box component="span" sx={{ color: 'success.main' }}>
          +{change.additions}
        </Box>
      ) : null}
      {change.deletions ? (
        <Box component="span" sx={{ color: 'error.main' }}>
          −{change.deletions}
        </Box>
      ) : null}
    </Box>
  );
}

/** A commit or a stash: both are commits, and both open to the files they changed. */
interface HistoryEntry {
  hash: string;
  title: string;
  meta: string;
  refs: string[];
  copyLabel: string;
}

function commitEntry(commit: GitCommitSummary): HistoryEntry {
  return {
    hash: commit.hash,
    title: commit.subject,
    meta: `${commit.shortHash} · ${commit.author} · ${commitAge(commit.time)}`,
    refs: commit.refs.map((ref) => ref.replace(/^HEAD -> /, '')).filter((ref) => ref !== 'HEAD'),
    copyLabel: 'Copy commit hash',
  };
}

function stashEntry(stash: GitStash): HistoryEntry {
  return {
    hash: stash.hash,
    title: stash.message,
    meta: `${stash.ref} · ${commitAge(stash.time)}`,
    refs: [],
    copyLabel: 'Copy stash hash',
  };
}

function HistorySection({
  title,
  foldKey,
  entries,
  scope,
  repo,
  depth,
  isOpen,
  toggleFold,
  onMenu,
  onDiff,
  onCopy,
  entryMenu,
}: {
  title: string;
  foldKey: string;
  entries: HistoryEntry[];
  scope: SourceControlScope;
  repo: GitRepository;
  depth: number;
  isOpen: (key: string) => boolean;
  toggleFold: (key: string) => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onDiff: (items: DiffRequest[], index: number, keep?: boolean) => void;
  onCopy: (text: string, what: string) => void;
  /** What can be done with an entry, above copying it. */
  entryMenu: (entry: HistoryEntry) => PanelMenuItem[];
}) {
  const open = isOpen(foldKey);
  return (
    <Box component="ul" sx={{ m: 0, p: 0 }}>
      <FoldRow
        depth={depth}
        open={open}
        onToggle={() => toggleFold(foldKey)}
        label={title}
        count={entries.length}
      />
      {open
        ? entries.map((entry) => (
            <HistoryRow
              key={entry.hash}
              entry={entry}
              scope={scope}
              repo={repo}
              depth={depth + 1}
              open={isOpen(`${foldKey}|${entry.hash}|entry`)}
              onToggle={() => toggleFold(`${foldKey}|${entry.hash}|entry`)}
              onMenu={onMenu}
              onDiff={onDiff}
              onCopy={onCopy}
              menuItems={entryMenu(entry)}
            />
          ))
        : null}
    </Box>
  );
}

function HistoryRow({
  entry,
  scope,
  repo,
  depth,
  open,
  onToggle,
  onMenu,
  onDiff,
  onCopy,
  menuItems,
}: {
  entry: HistoryEntry;
  scope: SourceControlScope;
  repo: GitRepository;
  depth: number;
  open: boolean;
  onToggle: () => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onDiff: (items: DiffRequest[], index: number, keep?: boolean) => void;
  onCopy: (text: string, what: string) => void;
  menuItems: PanelMenuItem[];
}) {
  // What a commit changed never changes, so it is read once, when first opened.
  const details = useQuery({
    queryKey: ['source-control-commit', scope.key, repo.root, entry.hash],
    queryFn: () => fetchSourceControlCommit(scope.target, repo.root, entry.hash),
    enabled: open,
    staleTime: Infinity,
    retry: false,
  });
  const files = details.data?.files ?? [];
  const diffable = files.filter(canDiff);
  const diffs = diffable.map((file) => commitDiff(file, entry.hash, details.data?.parent));
  const body = details.data?.message.split('\n').slice(1).join('\n').trim();
  return (
    <>
      <FoldRow
        depth={depth}
        open={open}
        onToggle={onToggle}
        label={
          <Box component="span" sx={{ color: 'sidebarInk' }}>
            {entry.title}
          </Box>
        }
        secondary={entry.refs.length > 0 ? entry.refs.join(', ') : undefined}
        tooltip={<Box sx={{ whiteSpace: 'pre-line' }}>{`${entry.title}\n${entry.meta}`}</Box>}
        onMenu={(event) =>
          onMenu(event, [
            ...menuItems,
            {
              label: entry.copyLabel,
              icon: <ContentCopyOutlinedIcon fontSize="small" />,
              divider: true,
              run: () => onCopy(entry.hash, 'hash'),
            },
            {
              label: 'Copy message',
              run: () => onCopy(details.data?.message ?? entry.title, 'message'),
            },
          ])
        }
      />
      {open ? (
        <>
          <Box component="li" sx={[treeRowSx(depth + 1, undefined), { height: 'auto', listStyle: 'none' }]}>
            <Typography variant="caption" color="textSecondary" sx={{ display: 'block', pl: 2.5 }}>
              {entry.meta}
            </Typography>
            {body ? (
              <Typography
                variant="caption"
                color="textSecondary"
                sx={{
                  display: 'block',
                  pl: 2.5,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  maxHeight: 120,
                  overflow: 'auto',
                }}
              >
                {body}
              </Typography>
            ) : null}
          </Box>
          {details.isPending ? (
            <Notice depth={depth + 1} icon={<CircularProgress size={12} />} text="Reading the commit…" />
          ) : null}
          {details.isError ? (
            <Notice
              depth={depth + 1}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="error"
              text={details.error instanceof Error ? details.error.message : String(details.error)}
            />
          ) : null}
          {files.map((file) => {
            const at = diffable.indexOf(file);
            return (
              <ChangeRow
                key={`${file.kind}:${file.path}`}
                change={file}
                depth={depth + 1}
                root={repo.root}
                windows={scope.local && /^[A-Za-z]:/.test(repo.root)}
                onOpen={at >= 0 ? () => onDiff(diffs, at) : undefined}
                onKeep={at >= 0 ? () => onDiff(diffs, at, true) : undefined}
                onMenu={onMenu}
                onCopy={onCopy}
              />
            );
          })}
          {details.data?.truncated ? (
            <Notice
              depth={depth + 1}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="warning"
              text="More files changed than are listed."
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}
