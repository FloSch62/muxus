import {
  localNativePath,
  type GitChangeArea,
  type GitChangeKind,
  type GitFileChange,
  type GitFileVersion,
  type GitRepository,
  type SourceControlTarget,
} from '@muxus/shared';
import type { SessionProfile } from '@muxus/shared';
import type { TerminalTab } from './state/tabs.js';
import { tabTitle } from './tab-titles.js';

/**
 * The source control view follows the session in front: the git repositories
 * of where its terminal is and where its file browser was left, as VS Code
 * shows its workspace's.
 */
export interface SourceControlScope {
  /** The host's cache key: `local`, or `ssh:<connId>`; sessions to one host share what was read. */
  key: string;
  target: SourceControlTarget;
  /** The session's name. */
  label: string;
  local: boolean;
  /** The session followed. */
  tabId: string;
  /** Where its terminal is, as the shell last said. */
  cwd?: string;
  /** Where its file browser is, when that is another folder. */
  browsed?: string;
  /** Both, each once: what git is asked about. */
  folders: string[];
  /** The SSH host, across connections; absent for this computer. */
  host?: SourceControlHost;
}

/** Where a host's own source control setting is kept. */
export type SourceControlHostRecord = { kind: 'ssh'; alias: string } | { kind: 'profile'; id: string };

/** An SSH host as source control knows it across connections. */
export interface SourceControlHost {
  /** The sidebar host's key, or `target:<target>` for an address typed. */
  key: string;
  label: string;
  /** The host's own choice; absent follows Settings. */
  override?: boolean;
  /** The sidebar host that keeps the choice; absent for an address typed, which Settings lists instead. */
  record?: SourceControlHostRecord;
}

/** The host a session is connected to, as the sidebar knows it. */
export type SourceControlHostOf = (profile: SessionProfile) => SourceControlHost | undefined;

/** Whether git runs for a scope: this computer always, a host by its own choice, else by Settings. */
export function scopeEnabled(
  scope: Pick<SourceControlScope, 'local' | 'host'>,
  remote: boolean,
  offKeys: ReadonlySet<string>,
): boolean {
  if (scope.local) return true;
  const host = scope.host;
  if (host?.override !== undefined) return host.override;
  if (host?.record) return remote;
  return remote && !offKeys.has(host?.key ?? '');
}

type ScopeTab = Pick<
  TerminalTab,
  | 'id'
  | 'profile'
  | 'connId'
  | 'status'
  | 'terminalCwd'
  | 'sftpPlace'
  | 'title'
  | 'autoTitle'
  | 'programTitle'
>;

/** A local shell, or an SSH session while it is connected: what the view can follow. */
export function isSourceControlSession(tab: Pick<ScopeTab, 'profile' | 'connId' | 'status'>): boolean {
  return (
    tab.profile?.kind === 'local' ||
    (tab.profile?.kind === 'ssh' && !!tab.connId && tab.status === 'connected')
  );
}

/**
 * The session the view follows: the active tab when it is one, else the one
 * followed before while it lasts, so a settings page or a remote desktop in
 * front leaves the view where it was.
 */
export function followedSessionId(
  tabs: readonly Pick<ScopeTab, 'id' | 'profile' | 'connId' | 'status'>[],
  activeId: string | null | undefined,
  previousId: string | undefined,
): string | undefined {
  const session = (id: string | null | undefined) => {
    const tab = id ? tabs.find((candidate) => candidate.id === id) : undefined;
    return tab && isSourceControlSession(tab) ? tab.id : undefined;
  };
  return session(activeId) ?? session(previousId);
}

/** The host and folders of one session; undefined for a tab the view cannot follow. */
export function sessionScope(
  tab: ScopeTab,
  windows: boolean,
  hostOf: SourceControlHostOf = () => undefined,
): SourceControlScope | undefined {
  if (!isSourceControlSession(tab) || !tab.profile) return undefined;
  const local = tab.profile.kind === 'local';
  const cwd = tab.terminalCwd || undefined;
  const place = tab.sftpPlace?.path;
  const browsedPath = place && local ? localNativePath(place, windows) : place;
  const browsed = browsedPath && browsedPath !== cwd ? browsedPath : undefined;
  const folders = [cwd, browsed].filter((folder): folder is string => !!folder);
  const label = tabTitle(tab);
  if (local) {
    return {
      key: 'local',
      target: { kind: 'local' },
      label,
      local: true,
      tabId: tab.id,
      cwd,
      browsed,
      folders,
    };
  }
  const connId = tab.connId!;
  const target = tab.profile.kind === 'ssh' ? tab.profile.target : '';
  return {
    key: `ssh:${connId}`,
    target: { kind: 'ssh', connId },
    label,
    local: false,
    tabId: tab.id,
    cwd,
    browsed,
    folders,
    host: hostOf(tab.profile) ?? { key: `target:${target}`, label },
  };
}

export interface ChangeGroup {
  id: 'conflict' | 'staged' | 'changes';
  label: string;
  changes: GitFileChange[];
}

function byPath(a: GitFileChange, b: GitFileChange): number {
  return a.path.localeCompare(b.path);
}

/** As VS Code groups them: conflicts, then what is staged, then everything else. */
export function changeGroups(repo: Pick<GitRepository, 'changes'>): ChangeGroup[] {
  const of = (...areas: GitChangeArea[]) =>
    repo.changes.filter((change) => areas.includes(change.area)).sort(byPath);
  return (
    [
      { id: 'conflict', label: 'Merge conflicts', changes: of('conflict') },
      { id: 'staged', label: 'Staged changes', changes: of('staged') },
      { id: 'changes', label: 'Changes', changes: of('unstaged', 'untracked') },
    ] as const
  ).filter((group) => group.changes.length > 0);
}

const LETTERS: Record<GitChangeKind, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  'type-changed': 'T',
  untracked: 'U',
  conflict: '!',
};

const KIND_NAMES: Record<GitChangeKind, string> = {
  modified: 'Modified',
  added: 'Added',
  deleted: 'Deleted',
  renamed: 'Renamed',
  copied: 'Copied',
  'type-changed': 'Type changed',
  untracked: 'Untracked',
  conflict: 'Conflict',
};

/** The one-letter mark VS Code shows beside a changed file. */
export function changeLetter(change: Pick<GitFileChange, 'kind'>): string {
  return LETTERS[change.kind];
}

export function changeDescription(
  change: Pick<GitFileChange, 'kind' | 'conflict' | 'area' | 'origPath'>,
): string {
  const what =
    change.kind === 'conflict' && change.conflict ? `Conflict: ${change.conflict}` : KIND_NAMES[change.kind];
  const where = change.area === 'staged' ? ' (staged)' : '';
  const from = change.origPath ? ` from ${change.origPath}` : '';
  return `${what}${where}${from}`;
}

/** The theme color a change's mark is drawn in. */
export function changeColor(kind: GitChangeKind): 'warning' | 'success' | 'error' | 'info' {
  switch (kind) {
    case 'added':
    case 'untracked':
      return 'success';
    case 'deleted':
    case 'conflict':
      return 'error';
    case 'renamed':
    case 'copied':
      return 'info';
    default:
      return 'warning';
  }
}

/** A path's file name and the folder it is in. A folder of untracked files keeps its slash. */
export function splitChangePath(path: string): { name: string; dir: string } {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  const slash = trimmed.lastIndexOf('/');
  const name = trimmed.slice(slash + 1) + (path.endsWith('/') ? '/' : '');
  return { name, dir: slash < 0 ? '' : trimmed.slice(0, slash) };
}

/** A file of the repository as the system it is on writes paths. */
export function repositoryFilePath(root: string, path: string, windowsLocal: boolean): string {
  const joined = `${root.replace(/[\\/]+$/, '')}/${path.replace(/\/$/, '')}`;
  return windowsLocal ? joined.replace(/\//g, '\\') : joined;
}

/** One side of a comparison: which version, and what it is called. */
export interface DiffSide {
  path: string;
  version: GitFileVersion;
  label: string;
}

export interface DiffRequest {
  /** Nothing on that side: a file added, or deleted. */
  original?: DiffSide;
  modified?: DiffSide;
  title: string;
}

const HEAD: GitFileVersion = { kind: 'rev', rev: 'HEAD' };
const INDEX: GitFileVersion = { kind: 'rev', rev: '' };
const WORKTREE: GitFileVersion = { kind: 'worktree' };

/** Whether a change has two texts to compare: not a folder of untracked files, not a submodule. */
export function canDiff(change: Pick<GitFileChange, 'path' | 'submodule'>): boolean {
  return !change.path.endsWith('/') && !change.submodule;
}

/**
 * The two versions a change in the working state compares, as VS Code does:
 * a staged change is the commit against the index, an unstaged one the index
 * against the working tree, a conflict the commit against the working tree.
 */
export function workingDiff(change: GitFileChange): DiffRequest {
  const { name } = splitChangePath(change.path);
  const from = change.origPath ?? change.path;
  switch (change.area) {
    case 'staged':
      return {
        title: `${name} (staged)`,
        ...(change.kind === 'added'
          ? {}
          : {
              original: { path: from, version: HEAD, label: `${from} · HEAD` },
            }),
        ...(change.kind === 'deleted'
          ? {}
          : {
              modified: {
                path: change.path,
                version: INDEX,
                label: `${change.path} · Index`,
              },
            }),
      };
    case 'unstaged':
      return {
        title: `${name} (working tree)`,
        ...(change.kind === 'added'
          ? {}
          : {
              original: {
                path: change.path,
                version: INDEX,
                label: `${change.path} · Index`,
              },
            }),
        ...(change.kind === 'deleted'
          ? {}
          : {
              modified: {
                path: change.path,
                version: WORKTREE,
                label: `${change.path} · Working tree`,
              },
            }),
      };
    case 'untracked':
      return {
        title: `${name} (untracked)`,
        modified: {
          path: change.path,
          version: WORKTREE,
          label: `${change.path} · Working tree`,
        },
      };
    case 'conflict':
      return {
        title: `${name} (conflict)`,
        original: {
          path: change.path,
          version: HEAD,
          label: `${change.path} · HEAD`,
        },
        modified: {
          path: change.path,
          version: WORKTREE,
          label: `${change.path} · Working tree`,
        },
      };
  }
}

/** A file a commit changed, against the commit's first parent. */
export function commitDiff(change: GitFileChange, hash: string, parent: string | undefined): DiffRequest {
  const { name } = splitChangePath(change.path);
  const from = change.origPath ?? change.path;
  const short = hash.slice(0, 7);
  return {
    title: `${name} (${short})`,
    ...(parent && change.kind !== 'added'
      ? {
          original: {
            path: from,
            version: { kind: 'rev', rev: parent },
            label: `${from} · ${parent.slice(0, 7)}`,
          },
        }
      : {}),
    ...(change.kind === 'deleted'
      ? {}
      : {
          modified: {
            path: change.path,
            version: { kind: 'rev', rev: hash },
            label: `${change.path} · ${short}`,
          },
        }),
  };
}

const RELATIVE = new Intl.RelativeTimeFormat(undefined, {
  numeric: 'auto',
  style: 'short',
});
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

/** How long ago a commit was made, as short as it can be said. */
export function commitAge(seconds: number, now = Date.now()): string {
  const elapsed = Math.max(0, now / 1000 - seconds);
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return RELATIVE.format(-Math.floor(elapsed / size), unit);
  }
  return 'now';
}

/** A short word for what the repository is in the middle of. */
export function operationLabel(operation: NonNullable<GitRepository['operation']>): string {
  switch (operation) {
    case 'merge':
      return 'Merging';
    case 'rebase':
      return 'Rebasing';
    case 'cherry-pick':
      return 'Cherry-picking';
    case 'revert':
      return 'Reverting';
    case 'bisect':
      return 'Bisecting';
  }
}

/** The repository's changed files, all areas counted once per path. */
export function changedFileCount(repo: Pick<GitRepository, 'changes'>): number {
  return new Set(repo.changes.map((change) => change.path)).size;
}

/**
 * The remote a repository is mostly used with: the one its branch tracks,
 * else `origin`, else the first. Remotes added for one pull request, as
 * editors do for a contributor's fork, sort first by name and would
 * otherwise be taken for the repository's own.
 */
export function preferredRemote(
  repo: Pick<GitRepository, 'head' | 'remotes'>,
): GitRepository['remotes'][number] | undefined {
  const upstream = repo.head.upstream;
  if (upstream) {
    // A remote's name may itself hold a slash, so the longest that fits wins.
    const tracked = repo.remotes
      .filter((remote) => upstream.startsWith(`${remote.name}/`))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (tracked) return tracked;
  }
  return repo.remotes.find((remote) => remote.name === 'origin') ?? repo.remotes[0];
}

/** A comparison open as an editor tab beside a session's files. */
export interface DiffTab {
  target: SourceControlTarget;
  root: string;
  request: DiffRequest;
}

const DIFF_TAB_PREFIX = 'git-diff:';

/**
 * The editor path a comparison is opened under. Files are opened by absolute
 * path, so the prefix never names one; the same comparison opened again is
 * the same tab.
 */
export function diffTabPath(tab: DiffTab): string {
  return DIFF_TAB_PREFIX + JSON.stringify([tab.target, tab.root, tab.request]);
}

export function isDiffTabPath(path: string): boolean {
  return path.startsWith(DIFF_TAB_PREFIX);
}

/** The comparison an editor path names, or undefined for a file. */
export function parseDiffTabPath(path: string): DiffTab | undefined {
  if (!isDiffTabPath(path)) return undefined;
  try {
    const parsed: unknown = JSON.parse(path.slice(DIFF_TAB_PREFIX.length));
    if (!Array.isArray(parsed) || parsed.length !== 3) return undefined;
    const [target, root, request] = parsed as [SourceControlTarget, string, DiffRequest];
    if (typeof root !== 'string' || typeof request?.title !== 'string') return undefined;
    return { target, root, request };
  } catch {
    return undefined;
  }
}

/** The file a comparison shows, for its icon: the changed side, else the one before. */
export function diffTabFile(tab: DiffTab): string {
  return tab.request.modified?.path ?? tab.request.original?.path ?? '';
}
