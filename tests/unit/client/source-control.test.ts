import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitFileChange, GitRepository, SessionProfile, SourceControlFileRequest } from '@muxus/shared';
import { fetchSourceControlFile } from '../../../client/src/api/source-control.js';
import {
  canDiscard,
  canStage,
  canUnstage,
  changePaths,
  commitPlan,
  discardAction,
  discardQuestion,
  gitOutputSummary,
  syncPlan,
  changeGroups,
  commitAge,
  commitDiff,
  preferredRemote,
  scopeEnabled,
  repositoryFilePath,
  diffTabFile,
  diffTabPath,
  followedSessionId,
  isDiffTabPath,
  lineTotals,
  parseDiffTabPath,
  sessionScope,
  sourceControlCount,
  splitChangePath,
  workingDiff,
} from '../../../client/src/source-control.js';

type ScopeTab = Parameters<typeof sessionScope>[0];

function tab(id: string, patch: Partial<ScopeTab> & { profile: SessionProfile | null }): ScopeTab {
  return { id, title: id, status: 'connected', ...patch } as ScopeTab;
}

const local: SessionProfile = { kind: 'local' } as SessionProfile;
const web: SessionProfile = { kind: 'ssh', target: 'web-01' } as SessionProfile;

describe('source control scopes', () => {
  it('reads where the terminal is and where the file browser is, each once', () => {
    const scope = sessionScope(
      tab('a', { profile: web, connId: 'conn1', terminalCwd: '/srv/app', sftpPlace: { path: '/etc' } }),
      false,
    );
    expect(scope).toMatchObject({
      key: 'ssh:conn1',
      tabId: 'a',
      cwd: '/srv/app',
      browsed: '/etc',
      folders: ['/srv/app', '/etc'],
      host: { key: 'target:web-01', label: 'a' },
    });
    const same = sessionScope(tab('b', { profile: local, terminalCwd: '/home/me', sftpPlace: { path: '/home/me' } }), false);
    expect(same).toMatchObject({ key: 'local', cwd: '/home/me', folders: ['/home/me'] });
    expect(same!.browsed).toBeUndefined();
  });

  it('keeps a session whose folder is not known yet, and nothing that is not a session', () => {
    expect(sessionScope(tab('a', { profile: local }), false)).toMatchObject({ folders: [] });
    expect(sessionScope(tab('b', { profile: web, connId: 'conn1', status: 'connecting', terminalCwd: '/srv' }), false)).toBeUndefined();
    expect(sessionScope(tab('c', { profile: web }), false)).toBeUndefined();
    expect(sessionScope(tab('d', { profile: null, terminalCwd: '/x' }), false)).toBeUndefined();
  });

  it('follows the tab in front, and keeps the last session while something else is', () => {
    const tabs = [
      tab('one', { profile: local }),
      tab('two', { profile: local }),
      tab('rdp', { profile: { kind: 'rdp' } as SessionProfile }),
      tab('down', { profile: web, status: 'closed' }),
    ];
    expect(followedSessionId(tabs, 'one', undefined)).toBe('one');
    expect(followedSessionId(tabs, 'two', 'one')).toBe('two');
    expect(followedSessionId(tabs, 'rdp', 'two')).toBe('two');
    expect(followedSessionId(tabs, 'down', 'one')).toBe('one');
    expect(followedSessionId(tabs, 'rdp', 'closed')).toBeUndefined();
    expect(followedSessionId(tabs, null, undefined)).toBeUndefined();
  });

  it('names a host as the sidebar does, so turning it off holds across connections', () => {
    const scope = sessionScope(
      tab('a', { profile: web, connId: 'conn9', terminalCwd: '/srv' }),
      false,
      () => ({ key: 'alias:web-01', label: 'Web', record: { kind: 'ssh', alias: 'web-01' } }),
    );
    expect(scope!.host?.key).toBe('alias:web-01');
  });

  it('lets the host\'s own choice win over Settings', () => {
    const none = new Set<string>();
    const record = { kind: 'ssh', alias: 'web-01' } as const;
    expect(scopeEnabled({ local: true }, false, none)).toBe(true);
    expect(scopeEnabled({ local: false, host: { key: 'k', label: 'k', record } }, true, none)).toBe(true);
    expect(scopeEnabled({ local: false, host: { key: 'k', label: 'k', record, override: false } }, true, none)).toBe(false);
    expect(scopeEnabled({ local: false, host: { key: 'k', label: 'k', record, override: true } }, false, none)).toBe(true);
    // An address typed has no record: the list in Settings turns it off.
    expect(scopeEnabled({ local: false, host: { key: 'target:x', label: 'x' } }, true, new Set(['target:x']))).toBe(false);
    expect(scopeEnabled({ local: false, host: { key: 'target:x', label: 'x' } }, false, none)).toBe(false);
  });

  it('reads a Windows file browser folder as the system writes it', () => {
    const scope = sessionScope(tab('a', { profile: local, sftpPlace: { path: '/C:/Users/me/repo' } }), true);
    expect(scope!.folders).toEqual(['C:\\Users\\me\\repo']);
  });
});

describe('changes', () => {
  const change = (patch: Partial<GitFileChange>): GitFileChange => ({
    path: 'src/a.ts',
    area: 'unstaged',
    kind: 'modified',
    ...patch,
  });

  const repo = (root: string, changes: GitFileChange[]): GitRepository => ({
    root, changes, folders: [root], head: {}, stashes: [], commits: [], remotes: [],
  });

  it('counts each file once per repository but totals both diffs for a partially staged file', () => {
    const repositories = [
      repo('/one', [
        change({ area: 'staged', additions: 3, deletions: 1 }),
        change({ additions: 2, deletions: 0 }),
        change({ path: 'image.png', binary: true }),
      ]),
      repo('/two', [
        change({ kind: 'deleted', additions: 0, deletions: 4 }),
        change({ path: 'new.txt', kind: 'untracked', area: 'untracked' }),
      ]),
    ];
    expect(sourceControlCount({ status: 'ok', repositories, problems: [] })).toBe(4);
    expect(repositories.map(lineTotals)).toEqual([
      { additions: 5, deletions: 1 },
      { additions: 0, deletions: 4 },
    ]);
  });

  it('keeps the badge without reporting made-up line counts when git has none', () => {
    const repository = repo('/one', [
      change({ path: 'bin', binary: true }),
      change({ path: 'new/', area: 'untracked', kind: 'untracked' }),
      change({ path: 'merge', area: 'conflict', kind: 'conflict' }),
    ]);
    expect(sourceControlCount({ status: 'ok', repositories: [repository], problems: [] })).toBe(3);
    expect(lineTotals(repository)).toBeUndefined();
    expect(lineTotals({ changes: [change({ additions: 3 })] })).toEqual({ additions: 3, deletions: 0 });
  });

  it('has no badge or totals for a clean or unavailable repository', () => {
    const clean = repo('/clean', []);
    expect(sourceControlCount({ status: 'ok', repositories: [clean], problems: [] })).toBe(0);
    expect(sourceControlCount({ status: 'no-git' })).toBe(0);
    expect(sourceControlCount({ status: 'unsupported', message: 'No shell' })).toBe(0);
    expect(lineTotals(clean)).toBeUndefined();
  });

  it('groups conflicts, staged and other changes, sorted by path', () => {
    const groups = changeGroups({
      changes: [
        change({ path: 'z.txt', area: 'untracked', kind: 'untracked' }),
        change({ path: 'b.txt' }),
        change({ path: 'a.txt', area: 'staged' }),
        change({ path: 'c.txt', area: 'conflict', kind: 'conflict' }),
      ],
    });
    expect(groups.map((group) => [group.id, group.changes.map((c) => c.path)])).toEqual([
      ['conflict', ['c.txt']],
      ['staged', ['a.txt']],
      ['changes', ['b.txt', 'z.txt']],
    ]);
  });

  it('compares each area with the version before it', () => {
    expect(workingDiff(change({ area: 'staged' }))).toMatchObject({
      original: { version: { kind: 'rev', rev: 'HEAD' } },
      modified: { version: { kind: 'rev', rev: '' } },
    });
    expect(workingDiff(change({}))).toMatchObject({
      original: { version: { kind: 'rev', rev: '' } },
      modified: { version: { kind: 'worktree' } },
    });
    expect(workingDiff(change({ area: 'untracked', kind: 'untracked' })).original).toBeUndefined();
    expect(workingDiff(change({ kind: 'deleted' })).modified).toBeUndefined();
    expect(workingDiff(change({ area: 'staged', kind: 'renamed', path: 'b.ts', origPath: 'a.ts' }))).toMatchObject({
      original: { path: 'a.ts' },
      modified: { path: 'b.ts' },
    });
  });

  it('compares a commit with its first parent, and a root commit with nothing', () => {
    expect(commitDiff(change({}), 'abcdef1234', '1234567890')).toMatchObject({
      original: { version: { kind: 'rev', rev: '1234567890' } },
      modified: { version: { kind: 'rev', rev: 'abcdef1234' } },
    });
    expect(commitDiff(change({}), 'abcdef1234', undefined).original).toBeUndefined();
  });

  it('splits paths and joins them to the root', () => {
    expect(splitChangePath('src/deep/a.ts')).toEqual({ name: 'a.ts', dir: 'src/deep' });
    expect(splitChangePath('build/')).toEqual({ name: 'build/', dir: '' });
    expect(repositoryFilePath('/srv/app', 'src/a.ts', false)).toBe('/srv/app/src/a.ts');
    expect(repositoryFilePath('C:/repo', 'src/a.ts', true)).toBe('C:\\repo\\src\\a.ts');
  });

  it('says how long ago a commit was made', () => {
    const now = Date.UTC(2026, 0, 10);
    expect(commitAge(now / 1000 - 30, now)).toBe('now');
    expect(commitAge(now / 1000 - 2 * 3600, now)).toMatch(/2/);
  });
});

describe('remotes', () => {
  const origin = { name: 'origin', url: 'https://github.com/srl-labs/containerlab' };
  const fork = { name: 'Kentrow', url: 'https://github.com/kentrow/containerlab' };
  const nested = { name: 'team/fork', url: 'https://example.com/team.git' };

  it('takes the remote the branch tracks, not the first by name', () => {
    expect(preferredRemote({ head: { upstream: 'origin/main' }, remotes: [fork, origin] })).toBe(origin);
    expect(preferredRemote({ head: { upstream: 'Kentrow/fix/deploy' }, remotes: [fork, origin] })).toBe(fork);
    expect(preferredRemote({ head: { upstream: 'team/fork/main' }, remotes: [origin, nested] })).toBe(nested);
  });

  it('falls back to origin, then to the first', () => {
    expect(preferredRemote({ head: {}, remotes: [fork, origin] })).toBe(origin);
    expect(preferredRemote({ head: {}, remotes: [fork] })).toBe(fork);
    expect(preferredRemote({ head: {}, remotes: [] })).toBeUndefined();
  });
});

describe('comparisons as editor tabs', () => {
  const request = {
    title: 'app.ts (working tree)',
    original: { path: 'src/app.ts', version: { kind: 'rev', rev: '' }, label: 'src/app.ts · Index' },
    modified: { path: 'src/app.ts', version: { kind: 'worktree' }, label: 'src/app.ts' },
  } as const;
  const diff = { target: { kind: 'ssh', connId: 'conn1' }, root: '/srv/app', request } as const;

  it('names the same comparison the same way, and reads it back', () => {
    const path = diffTabPath(diff);
    expect(path).toBe(diffTabPath(structuredClone(diff)));
    expect(isDiffTabPath(path)).toBe(true);
    expect(parseDiffTabPath(path)).toEqual(diff);
    expect(diffTabFile(diff)).toBe('src/app.ts');
  });

  it('never takes a file for a comparison', () => {
    expect(isDiffTabPath('/srv/app/git-diff:x')).toBe(false);
    expect(parseDiffTabPath('/srv/app/src/app.ts')).toBeUndefined();
    expect(parseDiffTabPath('C:\\Users\\me\\app.ts')).toBeUndefined();
    expect(parseDiffTabPath('git-diff:{broken')).toBeUndefined();
  });
});

describe('reading a comparison', () => {
  const target = { kind: 'ssh', connId: 'conn1' } as const;
  const version = { kind: 'rev', rev: 'HEAD' } as const;
  afterEach(() => vi.restoreAllMocks());

  async function read(path: string, response: Response) {
    const send = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    const file = await fetchSourceControlFile(target, '/repo', path, version);
    const body = send.mock.calls[0]![1]?.body;
    if (typeof body !== 'string') throw new Error('expected a JSON request');
    return { file, request: JSON.parse(body) as SourceControlFileRequest };
  }

  it('requests a preview of the selected revision and preserves the image bytes', async () => {
    const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, 0xff);
    const path = 'docs/assets/screenshot.PNG';
    const response = new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } });
    const { file, request } = await read(path, response);
    expect(request).toEqual({ target, root: '/repo', path, version, preview: true });
    if (file.status !== 'preview') throw new Error('expected a preview');
    expect(file.format.kind).toBe('image');
    expect(file.blob.type).toBe('image/png');
    expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(bytes);
  });

  it.each([
    ['image.svg', false, { status: 'ok', text: '<svg/>' }],
    ['archive.zip', false, { status: 'binary' }],
    ['clip.webm', true, { status: 'too-large', bytes: 12_000_000 }],
    ['missing.jpg', true, { status: 'missing' }],
  ] as const)('keeps the JSON result for %s', async (path, preview, result) => {
    const { file, request } = await read(path, Response.json(result));
    expect(file).toEqual(result);
    expect(request.preview).toBe(preview);
  });
});

describe('source control actions', () => {
  const modified: GitFileChange = { path: 'src/a.ts', area: 'unstaged', kind: 'modified' };
  const staged: GitFileChange = { path: 'src/a.ts', area: 'staged', kind: 'modified' };
  const renamed: GitFileChange = { path: 'b.ts', origPath: 'a.ts', area: 'staged', kind: 'renamed' };
  const fresh: GitFileChange = { path: 'new.txt', area: 'untracked', kind: 'untracked' };
  const folder: GitFileChange = { path: 'build/', area: 'untracked', kind: 'untracked' };
  const conflict: GitFileChange = { path: 'c.ts', area: 'conflict', kind: 'conflict' };
  const submodule: GitFileChange = { path: 'vendor/lib', area: 'unstaged', kind: 'modified', submodule: true };

  it('offers each change what can be done to it', () => {
    expect([modified, staged, fresh, conflict].map(canStage)).toEqual([true, false, true, true]);
    expect([modified, staged, fresh, conflict].map(canUnstage)).toEqual([false, true, false, false]);
    expect([modified, staged, fresh, conflict, submodule].map(canDiscard)).toEqual([true, false, true, false, false]);
  });

  it('names a rename by both its paths', () => {
    expect(changePaths([renamed, staged])).toEqual(['b.ts', 'a.ts', 'src/a.ts']);
  });

  it('splits a discard into files restored and files deleted', () => {
    expect(discardAction([modified, fresh, folder])).toEqual({
      kind: 'discard',
      tracked: ['src/a.ts'],
      untracked: ['new.txt', 'build/'],
    });
  });

  it('says what a discard will do before it is done', () => {
    expect(discardQuestion([fresh])).toMatchObject({ title: 'Delete “new.txt”?', confirmLabel: 'Delete file' });
    expect(discardQuestion([folder])).toMatchObject({ title: 'Delete the folder “build/”?' });
    expect(discardQuestion([modified])).toMatchObject({ title: 'Discard the changes to “a.ts”?' });
    expect(discardQuestion([modified, fresh, folder])).toMatchObject({
      title: 'Discard 3 changes?',
      description: expect.stringContaining('2 files git does not track are deleted'),
    });
  });

  it('commits what is staged, or every change when nothing is', () => {
    expect(commitPlan({ changes: [staged, fresh] }, 'msg')).toMatchObject({ all: false, label: 'Commit', disabled: false });
    expect(commitPlan({ changes: [modified, fresh] }, 'msg')).toMatchObject({ all: true, label: 'Commit all' });
    expect(commitPlan({ changes: [staged] }, '  ')).toMatchObject({ disabled: false, needsMessage: true });
    expect(commitPlan({ changes: [staged, conflict], operation: 'merge' }, 'msg')).toMatchObject({ disabled: true });
    // A merge brings its own message.
    expect(commitPlan({ changes: [staged], operation: 'merge' }, '')).toMatchObject({
      disabled: false,
      needsMessage: false,
      all: false,
    });
  });

  it('publishes a branch without upstream, and syncs one that has one', () => {
    const remotes = [{ name: 'origin', url: 'x' }];
    expect(syncPlan({ head: { branch: 'feat' }, remotes }, 'origin')).toMatchObject({
      label: 'Publish branch',
      action: { kind: 'push', remote: 'origin' },
    });
    expect(syncPlan({ head: { branch: 'feat' }, remotes: [] }, undefined)).toBeUndefined();
    const tracked = { branch: 'main', upstream: 'origin/main' };
    expect(syncPlan({ head: { ...tracked, ahead: 2, behind: 0 }, remotes }, 'origin')).toMatchObject({
      label: 'Push ↑2',
      action: { kind: 'push' },
    });
    expect(syncPlan({ head: { ...tracked, ahead: 0, behind: 1 }, remotes }, 'origin')).toMatchObject({
      action: { kind: 'pull' },
    });
    expect(syncPlan({ head: { ...tracked, ahead: 1, behind: 1 }, remotes }, 'origin')).toMatchObject({
      label: 'Sync ↓1 ↑1',
      action: { kind: 'sync' },
    });
    expect(syncPlan({ head: { ...tracked, ahead: 0, behind: 0 }, remotes }, 'origin')).toBeUndefined();
    expect(syncPlan({ head: { oid: 'abc' }, remotes }, 'origin')).toBeUndefined();
  });

  it('finds the line of git output that says what went wrong', () => {
    expect(
      gitOutputSummary(
        'To github.com:me/repo.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs\nhint: Updates were rejected',
      ),
    ).toBe('failed to push some refs');
    expect(gitOutputSummary('hint: something\nnothing to commit, working tree clean')).toBe(
      'nothing to commit, working tree clean',
    );
    expect(gitOutputSummary('')).toBe('');
  });
});
