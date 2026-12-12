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
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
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
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  repositoryName,
  type GitCommitSummary,
  type GitFileChange,
  type GitRepository,
  type GitStash,
  type SourceControlStatusResponse,
} from '@muxus/shared';
import { useAppInfo, useSavedHostProfiles, useSshConfig } from '../api/queries.js';
import { fetchSourceControlCommit, fetchSourceControlStatus } from '../api/source-control.js';
import { copyToClipboard } from '../clipboard.js';
import { sourceControlHostFor, useSetHostSourceControl } from './source-control-hosts.js';
import {
  canDiff,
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
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore } from '../state/tabs.js';
import { showToast } from '../state/toast.js';
import { FileTypeIcon } from './FileTypeIcon.js';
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
  items: { label: string; icon?: ReactNode; run: () => void }[];
}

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
 * versions. Nothing here changes a repository.
 *
 * Git only runs while the view is on screen: once when it comes up or a
 * folder changes, again when the window gets focus, and on the chosen
 * interval while it has it.
 */
export const SourceControlPanel = memo(function SourceControlPanel({ shown }: { shown: boolean }) {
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
  const followedId = followedSessionId(tabs, activeId, previousId);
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
            action={{ label: 'Turn on', run: () => turnOnHost(scope) }}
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
        {menu?.items.map((item) => (
          <MenuItem
            key={item.label}
            dense
            onClick={() => {
              setMenu(undefined);
              item.run();
            }}
          >
            {item.icon ? <ListItemIcon>{item.icon}</ListItemIcon> : null}
            <ListItemText>{item.label}</ListItemText>
          </MenuItem>
        ))}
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

/** A quiet line about a host or a folder, with one thing to do about it. */
function Notice({
  icon,
  text,
  detail,
  tone,
  depth = 0,
  action,
}: {
  icon: ReactNode;
  text: string;
  detail?: string;
  tone?: 'warning' | 'error';
  depth?: number;
  action?: { label: string; run: () => void };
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
      <Tooltip title={detail ?? ''} placement="right">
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
      {action ? (
        <Button size="small" sx={{ py: 0, minWidth: 0, fontSize: 12 }} onClick={action.run}>
          {action.label}
        </Button>
      ) : null}
    </Box>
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
}: {
  scope: SourceControlScope;
  result: UseQueryResult<SourceControlStatusResponse>;
  isOpen: (key: string) => boolean;
  toggleFold: (key: string) => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onDiff: (root: string, items: DiffRequest[], index: number, keep?: boolean) => void;
  onOpenFile: (root: string, path: string) => void;
  onCopy: (text: string, what: string) => void;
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
          action={{ label: 'Retry', run: () => void result.refetch() }}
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
}) {
  const key = `${scope.key}|${repo.root}`;
  const open = isOpen(key);
  const groups = changeGroups(repo);
  // One list across the groups, in the order shown, for stepping through in the dialog.
  const diffable = groups.flatMap((group) => group.changes).filter(canDiff);
  const diffs = diffable.map(workingDiff);
  const repoMenu = (event: MouseEvent) =>
    onMenu(event, [
      {
        label: 'Copy repository path',
        icon: <ContentCopyOutlinedIcon fontSize="small" />,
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
          {repo.operation ? (
            <Notice
              depth={depth + 1}
              icon={<ErrorOutlineIcon fontSize="inherit" />}
              tone="warning"
              text={`${operationLabel(repo.operation)} — finish or abort it in a terminal.`}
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
      {
        label: 'Copy path',
        icon: <ContentCopyOutlinedIcon fontSize="small" />,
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
            {
              label: entry.copyLabel,
              icon: <ContentCopyOutlinedIcon fontSize="small" />,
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
