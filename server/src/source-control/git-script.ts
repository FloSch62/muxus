import { isUtf8 } from 'node:buffer';
import {
  MAX_SOURCE_CONTROL_FILE_BYTES,
  shellQuote,
  type GitChangeKind,
  type GitCommitSummary,
  type GitFileChange,
  type GitFileVersion,
  type GitFolderProblem,
  type GitHead,
  type GitOperation,
  type GitRemote,
  type GitRepository,
  type GitStash,
  type SourceControlAction,
  type SourceControlActionResponse,
  type SourceControlCommitResponse,
  type SourceControlFileResponse,
  type SourceControlStatusResponse,
} from '@muxus/shared';

/**
 * Source control reads git with POSIX sh scripts: fed to `sh -s` over an exec
 * channel of the live SSH connection, or to the computer's own sh for local
 * sessions. One script answers for every folder on a host, so a refresh costs
 * one round trip however many sessions are open there.
 *
 * The readings take no lock: `GIT_OPTIONAL_LOCKS=0` keeps `git status` from
 * taking the index lock to refresh it, so a commit typed in a terminal at the
 * same moment never finds the repository locked. External diff and textconv
 * drivers are not run. The scripts print what git says under
 * `@@muxus-git:<name>` markers; everything is interpreted here, where it can
 * be tested.
 *
 * An action (stage, commit, push) runs in the same script as the reading
 * after it, so a click costs one round trip.
 */

/** Changed files listed per repository; a tree with more is cut off and says so. */
export const MAX_LISTED_CHANGES = 3000;
/**
 * Line counts take two more passes over the tree, as long as `git status`
 * itself. Past this many changed files they are left out: the list is what
 * matters then, and a large tree is where the passes cost the most.
 */
export const MAX_COUNTED_CHANGES = 300;
/**
 * A folder that holds repositories rather than being in one, such as
 * `~/projects`, lists those one level down, up to this many.
 */
export const MAX_CHILD_REPOSITORIES = 30;
const MAX_COMMITS = 25;
const MAX_STASHES = 20;

const MARKER = '@@muxus-git:';

const PRELUDE = `LC_ALL=C
GIT_OPTIONAL_LOCKS=0
GIT_TERMINAL_PROMPT=0
GIT_PAGER=cat
PAGER=cat
export LC_ALL GIT_OPTIONAL_LOCKS GIT_TERMINAL_PROMPT GIT_PAGER PAGER
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_NAMESPACE
mxg() { printf '\\n${MARKER}%s\\n' "$1"; }
g() { git -c core.quotePath=false -c color.ui=false "$@"; }
`;

// The rail uses the same repository discovery and path parsing as the panel,
// but needs just one git command per checkout after finding its root.
const CHANGES_ONLY = `mxg status; g status --porcelain=v2 2>/dev/null | head -n ${MAX_LISTED_CHANGES}`;

const REPOSITORY_DETAILS = `gd=$(g rev-parse --git-dir 2>/dev/null)
  mxg state
  if [ -n "$gd" ]; then
    for f in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_LOG; do
      if [ -e "$gd/$f" ]; then printf '%s\\n' "$f"; fi
    done
  fi
  st=$(g status --porcelain=v2 --branch 2>/dev/null | head -n ${MAX_LISTED_CHANGES + 4})
  mxg status; printf '%s\\n' "$st"
  n=$(printf '%s\\n' "$st" | grep -c '^[12u] ')
  if [ "$n" -le ${MAX_COUNTED_CHANGES} ]; then
    mxg numstat-staged; g diff --cached --numstat --no-renames --no-ext-diff --no-textconv 2>/dev/null
    mxg numstat; g diff --numstat --no-renames --no-ext-diff --no-textconv 2>/dev/null
  fi
  mxg stashes; g stash list -n ${MAX_STASHES} --format='%gd%x09%H%x09%ct%x09%gs' 2>/dev/null
  mxg log; g log -n ${MAX_COMMITS} --format='%H%x09%h%x09%ct%x09%an%x09%D%x09%s' 2>/dev/null
  mxg remotes; g remote -v 2>/dev/null`;

function statusFunctions(changesOnly = false): string {
  return `mxg begin
if ! command -v git >/dev/null 2>&1; then mxg no-git; mxg end; exit 0; fi
mxg version; git --version
seen='
'
mxg_repo() {
  mxg folder-root; printf '%s\\n' "$1"
  case "$seen" in *"
$1
"*) return ;; esac
  seen="$seen$1
"
  cd "$1" 2>/dev/null || return
  mxg repo; printf '%s\\n' "$1"
  ${changesOnly ? CHANGES_ONLY : REPOSITORY_DETAILS}
}
mxg_folder() {
  mxg folder; printf '%s\\n' "$1"
  if ! cd "$1" 2>/dev/null; then mxg folder-error; printf 'The folder cannot be opened.\\n'; return; fi
  top=$(g rev-parse --show-toplevel 2>/dev/null)
  err=''
  if [ -n "$top" ]; then
    mxg_repo "$top"
  else
    err=$(g rev-parse --show-toplevel 2>&1 >/dev/null | head -n 4)
  fi
  found=0
  for d in "$1"/*/; do
    [ -e "$d.git" ] || continue
    if [ "$found" -ge ${MAX_CHILD_REPOSITORIES} ]; then mxg children-truncated; break; fi
    found=$((found + 1))
    child=$(cd "$d" 2>/dev/null && g rev-parse --show-toplevel 2>/dev/null)
    if [ -n "$child" ]; then mxg_repo "$child"; fi
  done
  if [ -z "$top" ] && [ "$found" -eq 0 ] && [ -n "$err" ]; then
    mxg folder-error; printf '%s\\n' "$err"
  fi
}
`;
}

/**
 * Reads the repositories that `folders` are in, and those directly inside
 * them: a folder of checkouts lists each. A repository is listed once,
 * however many folders lead to it.
 */
export function gitStatusScript(folders: readonly string[], changesOnly = false): string {
  const calls = folders.map((folder) => `mxg_folder ${shellQuote(folder)}\n`).join('');
  return `${PRELUDE}${statusFunctions(changesOnly)}${calls}mxg end\n`;
}

/** The lines of what an action printed that are kept: the end, where git says why it failed. */
const ACTION_OUTPUT_LINES = 200;

/**
 * Nothing an action runs may wait for a person: no editor opens for a merge
 * or a rebase, and no credential is asked for on a terminal that is not
 * there. A host that wants a password a helper does not have fails instead.
 */
const ACTION_ENV = `GIT_EDITOR=:
GIT_SEQUENCE_EDITOR=:
GIT_MERGE_AUTOEDIT=no
export GIT_EDITOR GIT_SEQUENCE_EDITOR GIT_MERGE_AUTOEDIT
gl() { g --literal-pathspecs "$@"; }
`;

function quoted(paths: readonly string[]): string {
  return paths.map(shellQuote).join(' ');
}

const HAS_HEAD = `g rev-parse -q --verify HEAD >/dev/null 2>&1`;

/** Push the branch; one without an upstream is published to `remote` and tracks it. */
function pushCommand(remote: string | undefined): string {
  if (!remote) return 'g push';
  return `if g rev-parse -q --verify '@{u}' >/dev/null 2>&1; then g push; else g push -u ${shellQuote(remote)} HEAD; fi`;
}

function fail(message: string): string {
  return `{ printf '%s\\n' ${shellQuote(message)}; false; }`;
}

/**
 * The commands of an action, run in the repository's root. A list of no paths
 * does nothing: given none, git would take every file.
 */
export function actionCommands(action: SourceControlAction): string {
  switch (action.kind) {
    case 'stage':
      if (action.paths === 'all') return 'g add -A .';
      return action.paths.length > 0 ? `gl add -A -- ${quoted(action.paths)}` : 'true';
    case 'unstage': {
      if (action.paths !== 'all' && action.paths.length === 0) return 'true';
      const all = action.paths === 'all';
      const paths = all ? '' : ` -- ${quoted(action.paths as string[])}`;
      // Before the first commit there is nothing to reset to: the index is emptied instead.
      return `if ${HAS_HEAD}; then ${all ? 'g reset -q' : `gl reset -q${paths}`}; else ${
        all ? 'g rm -r -q --cached .' : `gl rm -r -q --cached${paths}`
      }; fi`;
    }
    case 'discard': {
      const steps: string[] = [];
      if (action.tracked === 'all') steps.push('g checkout -q -- .');
      else if (action.tracked.length > 0) steps.push(`gl checkout -q -- ${quoted(action.tracked)}`);
      if (action.untracked === 'all') steps.push('g clean -f -d -q');
      else if (action.untracked.length > 0) steps.push(`gl clean -f -d -q -- ${quoted(action.untracked)}`);
      return steps.length > 0 ? steps.join(' && ') : 'true';
    }
    case 'commit': {
      const flags = action.amend ? ' --amend' : '';
      const commit =
        action.message.trim() === ''
          ? `g commit -q${flags} --no-edit`
          : `printf '%s' ${shellQuote(action.message)} | g commit -q${flags} -F -`;
      return [action.all ? 'g add -A .' : '', commit, action.push ? `{ ${pushCommand(action.remote)}; }` : '']
        .filter(Boolean)
        .join(' && ');
    }
    case 'undo-commit':
      return `if g rev-parse -q --verify 'HEAD^1' >/dev/null 2>&1; then g reset -q --soft 'HEAD^1'; else ${fail(
        'This is the first commit: there is no commit before it to go back to.',
      )}; fi`;
    case 'fetch':
      return 'g fetch';
    case 'pull':
      return 'g pull';
    case 'push':
      return pushCommand(action.remote);
    case 'sync':
      return 'g pull && g push';
    case 'stash': {
      const untracked = action.untracked ? ' -u' : '';
      const message = action.message?.trim();
      if (!message) return `g stash${untracked}`;
      // `stash push -m` came with git 2.13; `stash save` is what older hosts have.
      // Patterns open with `(`, or an old bash ends the `$(...)` around them at their `)`.
      const save = `g stash save${untracked} ${shellQuote(message.startsWith('-') ? ` ${message}` : message)}`;
      return `case "$(git --version)" in ('git version 1.'*|'git version 2.'[0-9].*|'git version 2.1'[0-2].*) ${save} ;; (*) g stash push${untracked} -m ${shellQuote(message)} ;; esac`;
    }
    case 'stash-apply':
    case 'stash-pop':
    case 'stash-drop': {
      const verb = action.kind.slice('stash-'.length);
      const ref = shellQuote(action.stash.ref);
      // The list moves when a stash is added or dropped elsewhere; the one meant must still be there.
      return `if [ "$(g rev-parse -q --verify ${ref} 2>/dev/null)" = ${shellQuote(action.stash.hash)} ]; then g stash ${verb} -q ${ref}; else ${fail(
        'The stashes have changed since they were listed. Look again and retry.',
      )}; fi`;
    }
    case 'continue':
      switch (action.operation) {
        case 'merge':
          return 'g commit -q --no-edit';
        case 'bisect':
          return fail('A bisect is finished with Reset.');
        default:
          return `g ${action.operation} --continue`;
      }
    case 'abort':
      return action.operation === 'bisect' ? 'g bisect reset' : `g ${action.operation} --abort`;
  }
}

/**
 * Runs an action in the repository at `root`, then reads `folders` as
 * {@link gitStatusScript} does. What the action prints is kept apart, each
 * line behind a `|`, so nothing it says is taken for a marker.
 */
export function gitActionScript(root: string, action: SourceControlAction, folders: readonly string[]): string {
  const top = shellQuote(root);
  const calls = folders.map((folder) => `mxg_folder ${shellQuote(folder)}\n`).join('');
  return `${PRELUDE}${ACTION_ENV}${statusFunctions()}(
cd ${top} 2>/dev/null && [ "$(g rev-parse --show-toplevel 2>/dev/null)" = ${top} ] || { mxg action-gone; exit 0; }
out=$( { ${actionCommands(action)}
} </dev/null 2>&1 )
code=$?
mxg action-exit; printf '%s\\n' "$code"
mxg action-output; printf '%s\\n' "$out" | tail -n ${ACTION_OUTPUT_LINES} | sed 's/^/|/'
)
${calls}mxg end
`;
}

/** What {@link gitActionScript} printed: how the action went, and the folders after it. */
export function parseGitAction(output: string, timeoutMessage: string): SourceControlActionResponse {
  const parts = sections(output);
  const status = parseGitStatus(output);
  if (status.status === 'no-git') return { ok: false, output: 'git is not installed there.', status };
  // Nothing ran, so the view keeps what it last read.
  if (status.status !== 'ok') return { ok: false, output: status.message };
  if (parts.some((part) => part.name === 'action-gone')) {
    return { ok: false, output: 'The repository is no longer there.', status };
  }
  const exit = parts.filter((part) => part.name === 'action-exit').at(-1);
  const said = parts
    .filter((part) => part.name === 'action-output')
    .at(-1)
    ?.lines.filter((line) => line.startsWith('|'))
    .map((line) => line.slice(1))
    .join('\n')
    .replace(/^\s+|\s+$/g, '');
  if (!exit) return { ok: false, output: said || timeoutMessage };
  const code = Number(nonEmpty(exit.lines)[0]);
  const finished = parts.some((part) => part.name === 'end');
  return {
    ok: code === 0,
    output: said ?? '',
    ...(finished ? { status } : {}),
  };
}

/** Revision syntax for one file: `HEAD:path`, `:path` for the index. */
function objectName(rev: string, path: string): string {
  return shellQuote(`${rev}:${path}`);
}

/**
 * Prints one version of a file after its size, or says it is missing. The
 * content comes last and unmarked, so it is passed on byte for byte.
 */
export function gitFileScript(root: string, path: string, version: GitFileVersion): string {
  const limit = MAX_SOURCE_CONTROL_FILE_BYTES;
  const read =
    version.kind === 'rev'
      ? `if size=$(g cat-file -s ${objectName(version.rev, path)} 2>/dev/null); then
  mxg size; printf '%s\\n' "$size"
  if [ "$size" -le ${limit} ]; then mxg content; g cat-file blob ${objectName(version.rev, path)}; fi
else mxg missing; fi
`
      : `if [ -f ${shellQuote(path)} ]; then
  size=$(wc -c < ${shellQuote(path)} | tr -d ' ')
  mxg size; printf '%s\\n' "$size"
  if [ "$size" -le ${limit} ]; then mxg content; cat ${shellQuote(path)}; fi
else mxg missing; fi
`;
  return `${PRELUDE}mxg begin
cd ${shellQuote(root)} 2>/dev/null || { mxg gone; exit 0; }
${read}`;
}

/** The files a commit changed, against its first parent, with its whole message. */
export function gitCommitScript(root: string, hash: string): string {
  const commit = shellQuote(hash);
  const parent = shellQuote(`${hash}^1`);
  return `${PRELUDE}mxg begin
cd ${shellQuote(root)} 2>/dev/null || { mxg gone; exit 0; }
mxg meta; g log -1 --format='%H%x09%ct%x09%an%x09%P' ${commit} 2>/dev/null
if p=$(g rev-parse -q --verify ${parent} 2>/dev/null); then
  mxg parent; printf '%s\\n' "$p"
  mxg files; g diff --name-status -M --no-ext-diff ${parent} ${commit} 2>/dev/null | head -n ${MAX_LISTED_CHANGES}
  mxg numstat; g diff --numstat --no-renames --no-ext-diff --no-textconv ${parent} ${commit} 2>/dev/null | head -n ${MAX_LISTED_CHANGES}
else
  mxg files; g diff-tree --root -r -M --name-status --no-commit-id ${commit} 2>/dev/null | head -n ${MAX_LISTED_CHANGES}
  mxg numstat; g diff-tree --root -r --numstat --no-renames --no-commit-id ${commit} 2>/dev/null | head -n ${MAX_LISTED_CHANGES}
fi
mxg message; g log -1 --format=%B ${commit} 2>/dev/null
mxg end
`;
}

interface Section {
  name: string;
  lines: string[];
}

/** The marked sections in order; text before the first marker (a login banner) is dropped. */
function sections(output: string): Section[] {
  const result: Section[] = [];
  let current: Section | undefined;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith(MARKER) && /^[a-z-]+$/.test(line.slice(MARKER.length).trim())) {
      current = { name: line.slice(MARKER.length).trim(), lines: [] };
      result.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return result;
}

function nonEmpty(lines: readonly string[]): string[] {
  return lines.filter((line) => line.trim() !== '');
}

const C_ESCAPES: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92,
};

/**
 * A path as git writes it: as is, or in double quotes with C escapes when it
 * holds a quote, a backslash or a control character. Octal escapes are bytes
 * of the UTF-8 name.
 */
export function unquoteGitPath(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"') || value.length < 2) return value;
  const body = value.slice(1, -1);
  const bytes: number[] = [];
  for (let index = 0; index < body.length; index++) {
    const char = body[index]!;
    if (char !== '\\') {
      bytes.push(...Buffer.from(char, 'utf8'));
      continue;
    }
    const next = body[index + 1] ?? '';
    const octal = /^[0-7]{3}/.exec(body.slice(index + 1, index + 4));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      index += 3;
    } else if (next in C_ESCAPES) {
      bytes.push(C_ESCAPES[next]!);
      index += 1;
    } else {
      bytes.push(92);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function changeKind(code: string): GitChangeKind | undefined {
  switch (code) {
    case 'M':
      return 'modified';
    case 'A':
      return 'added';
    case 'D':
      return 'deleted';
    case 'R':
      return 'renamed';
    case 'C':
      return 'copied';
    case 'T':
      return 'type-changed';
    default:
      return undefined;
  }
}

const CONFLICTS: Record<string, string> = {
  DD: 'both deleted',
  AU: 'added by us',
  UD: 'deleted by them',
  UA: 'added by them',
  DU: 'deleted by us',
  AA: 'both added',
  UU: 'both modified',
};

/** `<rest>` split off after `count` space-separated fields. */
function fields(line: string, count: number): { head: string[]; rest: string } | undefined {
  const head: string[] = [];
  let at = 0;
  for (let index = 0; index < count; index++) {
    const space = line.indexOf(' ', at);
    if (space < 0) return undefined;
    head.push(line.slice(at, space));
    at = space + 1;
  }
  return { head, rest: line.slice(at) };
}

interface StatusParse {
  head: GitHead;
  changes: GitFileChange[];
  truncated: boolean;
}

/** `git status --porcelain=v2 --branch`, without `-z`. */
export function parsePorcelainV2(lines: readonly string[]): StatusParse {
  const head: GitHead = {};
  const changes: GitFileChange[] = [];
  let entries = 0;
  for (const line of lines) {
    if (line.startsWith('# ')) {
      const [key, ...value] = line.slice(2).split(' ');
      const text = value.join(' ');
      if (key === 'branch.oid' && text !== '(initial)') head.oid = text;
      else if (key === 'branch.head' && text !== '(detached)') head.branch = text;
      else if (key === 'branch.upstream') head.upstream = text;
      else if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(text);
        if (match) {
          head.ahead = Number(match[1]);
          head.behind = Number(match[2]);
        }
      }
      continue;
    }
    const type = line[0];
    if (type === '1' || type === '2') {
      const parsed = fields(line, type === '1' ? 8 : 9);
      if (!parsed) continue;
      entries += 1;
      const [, xy = '..', sub = 'N...'] = parsed.head;
      const submodule = sub.startsWith('S') ? { submodule: true } : {};
      let path = parsed.rest;
      let origPath: string | undefined;
      if (type === '2') {
        const tab = parsed.rest.indexOf('\t');
        if (tab < 0) continue;
        path = parsed.rest.slice(0, tab);
        origPath = unquoteGitPath(parsed.rest.slice(tab + 1));
      }
      path = unquoteGitPath(path);
      const staged = changeKind(xy[0]!);
      const unstaged = changeKind(xy[1]!);
      if (staged) {
        changes.push({
          path,
          ...(origPath !== undefined && (staged === 'renamed' || staged === 'copied') ? { origPath } : {}),
          area: 'staged',
          kind: staged,
          ...submodule,
        });
      }
      if (unstaged) changes.push({ path, area: 'unstaged', kind: unstaged, ...submodule });
    } else if (type === 'u') {
      const parsed = fields(line, 10);
      if (!parsed) continue;
      entries += 1;
      const xy = parsed.head[1] ?? '';
      changes.push({
        path: unquoteGitPath(parsed.rest),
        area: 'conflict',
        kind: 'conflict',
        conflict: CONFLICTS[xy] ?? 'conflict',
      });
    } else if (type === '?') {
      entries += 1;
      changes.push({ path: unquoteGitPath(line.slice(2)), area: 'untracked', kind: 'untracked' });
    }
  }
  return { head, changes, truncated: entries >= MAX_LISTED_CHANGES };
}

interface LineCount {
  additions?: number;
  deletions?: number;
  binary?: boolean;
}

/** `git diff --numstat --no-renames`: added, removed, path; `-` counts for binary files. */
export function parseNumstat(lines: readonly string[]): Map<string, LineCount> {
  const counts = new Map<string, LineCount>();
  for (const line of lines) {
    const match = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(line);
    if (!match) continue;
    const path = unquoteGitPath(match[3]!);
    counts.set(
      path,
      match[1] === '-' ? { binary: true } : { additions: Number(match[1]), deletions: Number(match[2]) },
    );
  }
  return counts;
}

function withCounts(change: GitFileChange, counts: Map<string, LineCount>): GitFileChange {
  // Counted without renames, a renamed file's lines would read as all new.
  if (change.origPath !== undefined || change.submodule) return change;
  const count = counts.get(change.path);
  return count ? { ...change, ...count } : change;
}

function parseOperation(lines: readonly string[]): GitOperation | undefined {
  const present = new Set(nonEmpty(lines).map((line) => line.trim()));
  if (present.has('rebase-merge') || present.has('rebase-apply')) return 'rebase';
  if (present.has('MERGE_HEAD')) return 'merge';
  if (present.has('CHERRY_PICK_HEAD')) return 'cherry-pick';
  if (present.has('REVERT_HEAD')) return 'revert';
  if (present.has('BISECT_LOG')) return 'bisect';
  return undefined;
}

function parseCommits(lines: readonly string[]): GitCommitSummary[] {
  const commits: GitCommitSummary[] = [];
  for (const line of nonEmpty(lines)) {
    const [hash, shortHash, time, author, refs, ...subject] = line.split('\t');
    if (!hash || !/^[0-9a-f]{7,64}$/.test(hash)) continue;
    commits.push({
      hash,
      shortHash: shortHash ?? hash.slice(0, 7),
      time: Number(time) || 0,
      author: author ?? '',
      refs: (refs ?? '')
        .split(', ')
        .map((ref) => ref.trim())
        .filter(Boolean),
      subject: subject.join('\t'),
    });
  }
  return commits;
}

function parseStashes(lines: readonly string[]): GitStash[] {
  const stashes: GitStash[] = [];
  for (const line of nonEmpty(lines)) {
    const [ref, hash, time, ...message] = line.split('\t');
    if (!ref || !hash || !/^[0-9a-f]{7,64}$/.test(hash)) continue;
    stashes.push({ ref, hash, time: Number(time) || 0, message: message.join('\t') });
  }
  return stashes;
}

/** Credentials written into a remote URL are never shown. */
export function redactRemoteUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');
}

function parseRemotes(lines: readonly string[]): GitRemote[] {
  const remotes: GitRemote[] = [];
  for (const line of nonEmpty(lines)) {
    const match = /^(\S+)\t(.+?) \(fetch\)$/.exec(line);
    if (match) remotes.push({ name: match[1]!, url: redactRemoteUrl(match[2]!) });
  }
  return remotes;
}

/** Git's own words for a folder outside any repository are not a problem worth showing. */
function folderProblem(lines: readonly string[]): string | undefined {
  const text = nonEmpty(lines)
    .map((line) => line.replace(/^(fatal|error|warning):\s*/, '').trim())
    .join('\n');
  if (!text || /not a git repository/i.test(text)) return undefined;
  return text;
}

/** What {@link gitStatusScript} printed, as the repositories and the folders git refused. */
export function parseGitStatus(output: string): SourceControlStatusResponse {
  const parts = sections(output);
  if (!parts.some((part) => part.name === 'begin')) {
    return { status: 'unsupported', message: 'The host did not run the git script.' };
  }
  if (parts.some((part) => part.name === 'no-git')) return { status: 'no-git' };
  const repositories: GitRepository[] = [];
  const problems: GitFolderProblem[] = [];
  const byRoot = new Map<string, GitRepository>();
  let gitVersion: string | undefined;
  let folder: string | undefined;
  let repo: GitRepository | undefined;
  let staged = new Map<string, LineCount>();

  for (const { name, lines } of parts) {
    const first = nonEmpty(lines)[0];
    switch (name) {
      case 'version':
        gitVersion = first?.replace(/^git version\s*/, '').trim();
        break;
      case 'folder':
        repo = undefined;
        folder = first;
        break;
      case 'children-truncated':
        if (folder !== undefined) {
          problems.push({
            folder,
            message: `More than ${MAX_CHILD_REPOSITORIES} repositories are in this folder; the first ${MAX_CHILD_REPOSITORIES} are listed.`,
          });
        }
        break;
      case 'folder-error': {
        const message = folderProblem(lines);
        if (folder !== undefined && message) problems.push({ folder, message });
        break;
      }
      case 'folder-root': {
        if (folder === undefined || first === undefined) break;
        const known = byRoot.get(first);
        if (known && !known.folders.includes(folder)) known.folders.push(folder);
        break;
      }
      case 'repo': {
        if (first === undefined) break;
        repo = {
          root: first,
          folders: folder !== undefined ? [folder] : [],
          head: {},
          changes: [],
          stashes: [],
          commits: [],
          remotes: [],
        };
        byRoot.set(first, repo);
        repositories.push(repo);
        staged = new Map();
        break;
      }
      case 'state':
        if (repo) {
          const operation = parseOperation(lines);
          if (operation) repo.operation = operation;
        }
        break;
      case 'status':
        if (repo) {
          const parsed = parsePorcelainV2(nonEmpty(lines));
          repo.head = parsed.head;
          repo.changes = parsed.changes;
          if (parsed.truncated) repo.truncated = true;
        }
        break;
      case 'numstat-staged':
        staged = parseNumstat(nonEmpty(lines));
        break;
      case 'numstat':
        if (repo) {
          const unstaged = parseNumstat(nonEmpty(lines));
          repo.changes = repo.changes.map((change) =>
            change.area === 'staged'
              ? withCounts(change, staged)
              : change.area === 'unstaged'
                ? withCounts(change, unstaged)
                : change,
          );
        }
        break;
      case 'stashes':
        if (repo) repo.stashes = parseStashes(lines);
        break;
      case 'log':
        if (repo) repo.commits = parseCommits(lines);
        break;
      case 'remotes':
        if (repo) repo.remotes = parseRemotes(lines);
        break;
      default:
        break;
    }
  }
  return { status: 'ok', ...(gitVersion ? { gitVersion } : {}), repositories, problems };
}

/** The part of `output` after the line with `marker`, byte for byte. */
function after(output: Buffer, marker: string): Buffer | undefined {
  const needle = Buffer.from(`\n${MARKER}${marker}\n`);
  const at = output.indexOf(needle);
  return at < 0 ? undefined : output.subarray(at + needle.length);
}

/** Text that holds a NUL in its first 8000 bytes is binary, as git decides. */
function looksBinary(content: Buffer): boolean {
  return content.subarray(0, 8000).includes(0);
}

/** What {@link gitFileScript} printed. */
export function parseGitFile(output: Buffer, preview = false): SourceControlFileResponse | Buffer {
  const content = after(output, 'content');
  // Only what comes before the content is the script's own; the file may say anything.
  const head = content ? output.subarray(0, output.length - content.length) : output;
  const parts = sections(head.toString('latin1'));
  if (!parts.some((part) => part.name === 'begin')) {
    throw new Error('The host did not run the git script.');
  }
  if (parts.some((part) => part.name === 'gone')) throw new Error('The repository is no longer there.');
  if (parts.some((part) => part.name === 'missing')) return { status: 'missing' };
  const size = Number(nonEmpty(parts.find((part) => part.name === 'size')?.lines ?? [])[0]);
  if (size > MAX_SOURCE_CONTROL_FILE_BYTES) return { status: 'too-large', bytes: size };
  if (!content) return { status: 'missing' };
  // The working file may have grown between wc and cat.
  if (content.length > MAX_SOURCE_CONTROL_FILE_BYTES) return { status: 'too-large', bytes: content.length };
  const binary = looksBinary(content);
  // Keep text such as Git LFS pointers diffable even under an image name.
  // A PDF can be entirely ASCII, and some media have no early NUL.
  if (preview && (binary || !isUtf8(content) || content.subarray(0, 5).toString('latin1') === '%PDF-')) {
    return content;
  }
  if (binary) return { status: 'binary' };
  return { status: 'ok', text: content.toString('utf8') };
}

/** `git diff --name-status -M`: a status letter (with a score for renames), then one or two paths. */
export function parseNameStatus(lines: readonly string[]): GitFileChange[] {
  const files: GitFileChange[] = [];
  for (const line of nonEmpty(lines)) {
    const [code = '', first, second] = line.split('\t');
    const kind = changeKind(code[0] ?? '');
    if (!kind || first === undefined) continue;
    if ((kind === 'renamed' || kind === 'copied') && second !== undefined) {
      files.push({ path: unquoteGitPath(second), origPath: unquoteGitPath(first), area: 'staged', kind });
    } else {
      files.push({ path: unquoteGitPath(first), area: 'staged', kind });
    }
  }
  return files;
}

/** What {@link gitCommitScript} printed. */
export function parseGitCommit(output: string, hash: string): SourceControlCommitResponse {
  const parts = sections(output);
  if (!parts.some((part) => part.name === 'begin')) throw new Error('The host did not run the git script.');
  if (parts.some((part) => part.name === 'gone')) throw new Error('The repository is no longer there.');
  const lines = (name: string) => parts.find((part) => part.name === name)?.lines ?? [];
  const [fullHash, time, author] = (nonEmpty(lines('meta'))[0] ?? '').split('\t');
  if (!fullHash) throw new Error(`The commit ${hash} is not in the repository.`);
  const parent = nonEmpty(lines('parent'))[0]?.trim();
  const counts = parseNumstat(nonEmpty(lines('numstat')));
  const files = parseNameStatus(lines('files')).map((file) => withCounts(file, counts));
  const message = lines('message')
    .join('\n')
    .replace(/^\n+|\s+$/g, '');
  return {
    hash: fullHash,
    message,
    author: author ?? '',
    time: Number(time) || 0,
    ...(parent ? { parent } : {}),
    files,
    ...(files.length >= MAX_LISTED_CHANGES ? { truncated: true } : {}),
  };
}
