/**
 * Source control: the git repositories that the folders open in a window's
 * sessions belong to, read on the computer or the host each folder is on,
 * and what the view does to them: stage, discard, commit, push, stash.
 */

/** Where a folder is: this computer, or the far end of a live SSH connection. */
export type SourceControlTarget = { kind: 'local' } | { kind: 'ssh'; connId: string };

/** How a file differs, in one of the areas below. */
export type GitChangeKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'type-changed'
  | 'untracked'
  | 'conflict';

/**
 * Where the change sits: staged for the next commit, in the working tree
 * only, not tracked at all, or a merge conflict still to be resolved. A file
 * changed both in the index and after that is listed in both areas.
 */
export type GitChangeArea = 'staged' | 'unstaged' | 'untracked' | 'conflict';

export interface GitFileChange {
  /** Relative to the repository root, with `/`. A folder of untracked files ends in `/`. */
  path: string;
  /** The path it had before a rename or copy. */
  origPath?: string;
  area: GitChangeArea;
  kind: GitChangeKind;
  /** For a conflict: who changed it how, e.g. `both modified`. */
  conflict?: string;
  /** Lines added and removed; absent for binary files and where git did not count. */
  additions?: number;
  deletions?: number;
  binary?: boolean;
  /** The entry is a submodule. */
  submodule?: boolean;
}

export interface GitHead {
  /** The checked out branch; absent while detached. */
  branch?: string;
  /** The commit checked out; absent before the first commit. */
  oid?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
}

/** Something under way in the repository that a commit or `--continue` finishes. */
export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect';

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  /** Committer time, in seconds since the epoch. */
  time: number;
  author: string;
  /** Branches and tags pointing at it, as `git log --decorate` names them. */
  refs: string[];
  subject: string;
}

export interface GitStash {
  /** `stash@{0}`. */
  ref: string;
  hash: string;
  time: number;
  message: string;
}

export interface GitRemote {
  name: string;
  /** The fetch URL, without any user name or password written into it. */
  url: string;
}

export interface GitRepository {
  /** The top of the working tree, as git prints it on that system. */
  root: string;
  /** The open folders inside it. */
  folders: string[];
  head: GitHead;
  operation?: GitOperation;
  changes: GitFileChange[];
  /** More files changed than are listed. */
  truncated?: boolean;
  stashes: GitStash[];
  commits: GitCommitSummary[];
  remotes: GitRemote[];
}

/** A folder that is in no repository git can read, with git's reason when it is not just that. */
export interface GitFolderProblem {
  folder: string;
  message: string;
}

export type SourceControlStatusResponse =
  | {
      status: 'ok';
      gitVersion?: string;
      repositories: GitRepository[];
      /** Folders git refused, e.g. a repository owned by another user. */
      problems: GitFolderProblem[];
    }
  /** The computer or host has no `git` to run. */
  | { status: 'no-git' }
  /** The host runs no shell commands for Muxus: a network device, a forced command. */
  | { status: 'unsupported'; message: string };

export interface SourceControlStatusRequest {
  target: SourceControlTarget;
  folders: string[];
  /** The sidebar badge only needs the changed paths, without diffs or history. */
  changesOnly?: boolean;
}

/**
 * One version of a file: in a commit or the index (`rev` is `HEAD`, a commit,
 * a commit's first parent as `<hash>^1`, or `""` for the index), or as it is
 * in the working tree.
 */
export type GitFileVersion = { kind: 'rev'; rev: string } | { kind: 'worktree' };

export interface SourceControlFileRequest {
  target: SourceControlTarget;
  root: string;
  path: string;
  version: GitFileVersion;
  /** The client has a viewer for this path and can take binary content as application/octet-stream. */
  preview?: boolean;
}

/** JSON response for text, unavailable versions and binary files without a viewer. */
export type SourceControlFileResponse =
  | { status: 'ok'; text: string }
  /** The file is not in that version: added since, or deleted. */
  | { status: 'missing' }
  | { status: 'binary' }
  | { status: 'too-large'; bytes: number };

export interface SourceControlCommitRequest {
  target: SourceControlTarget;
  root: string;
  hash: string;
}

export interface SourceControlCommitResponse {
  hash: string;
  /** The whole message. */
  message: string;
  author: string;
  time: number;
  /** The commit's first parent, which the files are compared with; absent for a root commit. */
  parent?: string;
  files: GitFileChange[];
  truncated?: boolean;
}

/** A stash as an action names it: its place in the list, and the commit that must still be there. */
export interface GitStashRef {
  ref: string;
  hash: string;
}

/**
 * Something the view does to a repository. Paths are relative to its root,
 * as the status lists them; `'all'` is every change git sees, listed or not.
 */
export type SourceControlAction =
  /** Into the index: changes, new files, deletions, and conflicts marked resolved. */
  | { kind: 'stage'; paths: string[] | 'all' }
  | { kind: 'unstage'; paths: string[] | 'all' }
  /**
   * Back to what is staged, else the last commit, for `tracked`; `untracked`
   * files and folders are deleted. Either may be empty.
   */
  | { kind: 'discard'; tracked: string[] | 'all'; untracked: string[] | 'all' }
  | {
      kind: 'commit';
      /** Empty keeps the message there is: the commit amended, or a merge's. */
      message: string;
      /** Stage every change first, untracked files included. */
      all?: boolean;
      amend?: boolean;
      /** Push once it is made. */
      push?: boolean;
      /** Where a branch without an upstream is published by that push. */
      remote?: string;
    }
  /** The last commit taken back, its changes left staged. */
  | { kind: 'undo-commit' }
  | { kind: 'fetch' }
  | { kind: 'pull' }
  /** A branch without an upstream is published to `remote` and tracks it from then on. */
  | { kind: 'push'; remote?: string }
  /** Pull, then push. */
  | { kind: 'sync' }
  | { kind: 'stash'; untracked?: boolean; message?: string }
  | { kind: 'stash-apply' | 'stash-pop' | 'stash-drop'; stash: GitStashRef }
  /** Finish what is under way: a commit for a merge, `--continue` for the rest. */
  | { kind: 'continue'; operation: GitOperation }
  | { kind: 'abort'; operation: GitOperation };

export type SourceControlActionKind = SourceControlAction['kind'];

export interface SourceControlActionRequest {
  target: SourceControlTarget;
  root: string;
  action: SourceControlAction;
  /** The folders the view shows, read again once the action is done. */
  folders: string[];
}

export interface SourceControlActionResponse {
  ok: boolean;
  /** What git said, its last lines; for a failure, why. */
  output: string;
  /** The folders as they are now; absent when the action did not finish. */
  status?: SourceControlStatusResponse;
}

/** The longest commit message taken. */
export const MAX_COMMIT_MESSAGE_LENGTH = 64 * 1024;

/** A remote's name as git allows it, and nothing a shell or git could take for an option. */
export function isGitRemoteName(name: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(name) && !name.includes('..');
}

/** `stash@{n}`, the only stash names an action takes. */
export function isGitStashRef(ref: string): boolean {
  return /^stash@\{\d{1,6}\}$/.test(ref);
}

/** Files above this size are not compared, as the editor refuses larger ones. */
export const MAX_SOURCE_CONTROL_FILE_BYTES = 8 * 1024 * 1024;

/** A revision a file version may name; anything else is refused before it reaches a shell. */
export function isGitFileRev(rev: string): boolean {
  return rev === '' || rev === 'HEAD' || /^[0-9a-f]{7,64}(?:\^1)?$/.test(rev);
}

/** The last part of a repository root, whichever separator the system uses. */
export function repositoryName(root: string): string {
  const parts = root.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? root;
}
