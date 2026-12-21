import type { MouseEvent } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import RemoveIcon from '@mui/icons-material/Remove';
import UndoIcon from '@mui/icons-material/Undo';
import UnarchiveOutlinedIcon from '@mui/icons-material/UnarchiveOutlined';
import { useQuery } from '@tanstack/react-query';
import {
  repositoryName,
  type GitCommitSummary,
  type GitFileChange,
  type GitRepository,
  type GitStash,
  type SourceControlAction,
} from '@muxus/shared';
import { fetchSourceControlCommit } from '../api/source-control.js';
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
  changedFileCount,
  changeGroups,
  commitAge,
  commitDiff,
  lineTotals,
  operationLabel,
  preferredRemote,
  workingDiff,
  type DiffRequest,
  type SourceControlScope,
} from '../source-control.js';
import { confirmAction, promptForText } from '../state/dialogs.js';
import { CommitBox, SyncButton, type CommitOptions } from './SourceControlCommitBox.js';
import { repositoryKey, useSourceControlActivity, type PanelMenuItem } from './source-control-actions.js';
import { SourceControlIcon } from './source-control-icon.js';
import { treeRowSx } from './sidebar/tree-row-style.js';
import { type MenuState, type RowAction, Notice, FoldRow, ChangeRow } from './SourceControlRows.js';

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

export function RepositorySection({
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
  onDiff: (request: DiffRequest, keep?: boolean) => void;
  onOpenFile: (path: string) => void;
  onCopy: (text: string, what: string) => void;
  onAction: (action: SourceControlAction) => Promise<boolean>;
}) {
  const key = `${scope.key}|${repo.root}`;
  const open = isOpen(key);
  const historyProps = { scope, repo, depth: depth + 1, isOpen, toggleFold, onMenu, onDiff, onCopy };
  const activityKey = repositoryKey(scope, repo.root);
  const running = useSourceControlActivity((state) => state.running[activityKey]);
  const failure = useSourceControlActivity((state) => state.failures[activityKey]);
  const dismiss = useSourceControlActivity((state) => state.dismiss);
  const setMessage = useSourceControlActivity((state) => state.setMessage);
  const busy = (running?.length ?? 0) > 0;
  const progress = running?.filter(Boolean).at(-1);
  const groups = changeGroups(repo);
  const remote = preferredRemote(repo)?.name;
  const untracked = repo.changes.some((change) => change.area === 'untracked');
  const ownMessage = repo.operation === 'merge' || repo.operation === 'cherry-pick' || repo.operation === 'revert';

  const act = (action: SourceControlAction) => void onAction(action);
  const pathsFor = (changes: readonly GitFileChange[]) =>
    repo.truncated && changes.length > 1 ? 'all' : changePaths(changes);
  const stage = (changes: readonly GitFileChange[]) => act({ kind: 'stage', paths: pathsFor(changes) });
  const unstage = (changes: readonly GitFileChange[]) => act({ kind: 'unstage', paths: pathsFor(changes) });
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
        totals={lineTotals(repo)}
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
                      const diffable = canDiff(change);
                      return (
                        <ChangeRow
                          key={`${change.area}:${change.path}`}
                          change={change}
                          depth={depth + 2}
                          onOpen={diffable ? () => onDiff(workingDiff(change)) : undefined}
                          onKeep={diffable ? () => onDiff(workingDiff(change), true) : undefined}
                          onOpenFile={
                            change.kind !== 'deleted' && diffable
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
              {...historyProps}
              entryMenu={stashMenu}
            />
          ) : null}
          {repo.commits.length > 0 ? (
            <HistorySection
              title="Commits"
              foldKey={`${key}|commits`}
              entries={repo.commits.map((commit) => commitEntry(commit))}
              {...historyProps}
              entryMenu={commitMenu}
            />
          ) : null}
        </>
      ) : null}
    </>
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
  onDiff: (request: DiffRequest, keep?: boolean) => void;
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
  onDiff: (request: DiffRequest, keep?: boolean) => void;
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
            const diffable = canDiff(file);
            return (
              <ChangeRow
                key={`${file.kind}:${file.path}`}
                change={file}
                depth={depth + 1}
                root={repo.root}
                windows={scope.local && /^[A-Za-z]:/.test(repo.root)}
                onOpen={diffable ? () => onDiff(commitDiff(file, entry.hash, details.data?.parent)) : undefined}
                onKeep={diffable ? () => onDiff(commitDiff(file, entry.hash, details.data?.parent), true) : undefined}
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
