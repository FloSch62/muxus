import { describe, expect, it } from 'vitest';
import type { GitFileChange, SessionProfile } from '@muxus/shared';
import {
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
  parseDiffTabPath,
  sessionScope,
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
