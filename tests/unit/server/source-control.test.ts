import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync, appendFileSync, realpathSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isGitFileRev,
  isGitRemoteName,
  isGitStashRef,
  MAX_SOURCE_CONTROL_FILE_BYTES,
  type GitRepository,
  type SourceControlAction,
  type SourceControlActionResponse,
} from '@muxus/shared';
import {
  actionCommands,
  gitStatusScript,
  parseGitAction,
  parseGitFile,
  parseGitStatus,
  parseNumstat,
  parsePorcelainV2,
  redactRemoteUrl,
  unquoteGitPath,
} from '../../../server/src/source-control/git-script.js';
import { SourceControl } from '../../../server/src/source-control/source-control.js';

const hasGit = (() => {
  try {
    execFileSync('git', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

describe('git output parsing', () => {
  it('reads branch headers and every kind of entry from porcelain v2', () => {
    const parsed = parsePorcelainV2([
      '# branch.oid 1234567890abcdef1234567890abcdef12345678',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 aaa bbb src/a.ts',
      '1 MM N... 100644 100644 100644 aaa bbb src/both.ts',
      '1 .D N... 100644 100644 000000 aaa aaa gone.txt',
      '1 .M SC.. 160000 160000 160000 aaa aaa vendor/lib',
      '2 R. N... 100644 100644 100644 aaa aaa R100 new name.txt\told name.txt',
      'u UU N... 100644 100644 100644 100644 a b c conflict.txt',
      '? "quote\\"d.txt"',
      '? build/',
    ]);
    expect(parsed.head).toEqual({
      oid: '1234567890abcdef1234567890abcdef12345678',
      branch: 'main',
      upstream: 'origin/main',
      ahead: 2,
      behind: 1,
    });
    expect(parsed.changes).toEqual([
      { path: 'src/a.ts', area: 'staged', kind: 'modified' },
      { path: 'src/both.ts', area: 'staged', kind: 'modified' },
      { path: 'src/both.ts', area: 'unstaged', kind: 'modified' },
      { path: 'gone.txt', area: 'unstaged', kind: 'deleted' },
      { path: 'vendor/lib', area: 'unstaged', kind: 'modified', submodule: true },
      { path: 'new name.txt', origPath: 'old name.txt', area: 'staged', kind: 'renamed' },
      { path: 'conflict.txt', area: 'conflict', kind: 'conflict', conflict: 'both modified' },
      { path: 'quote"d.txt', area: 'untracked', kind: 'untracked' },
      { path: 'build/', area: 'untracked', kind: 'untracked' },
    ]);
    expect(parsed.truncated).toBe(false);
  });

  it('knows an initial commit and a detached head', () => {
    expect(parsePorcelainV2(['# branch.oid (initial)', '# branch.head main']).head).toEqual({
      branch: 'main',
    });
    expect(parsePorcelainV2(['# branch.oid abcdef1', '# branch.head (detached)']).head).toEqual({
      oid: 'abcdef1',
    });
  });

  it('decodes quoted paths, octal UTF-8 bytes included', () => {
    expect(unquoteGitPath('plain.txt')).toBe('plain.txt');
    expect(unquoteGitPath('"tab\\there.txt"')).toBe('tab\there.txt');
    expect(unquoteGitPath('"\\303\\274mlaut.txt"')).toBe('ümlaut.txt');
    expect(unquoteGitPath('"back\\\\slash"')).toBe('back\\slash');
  });

  it('counts lines and marks binary files', () => {
    const counts = parseNumstat(['3\t1\tsrc/a.ts', '-\t-\timage.png', 'garbage']);
    expect(counts.get('src/a.ts')).toEqual({ additions: 3, deletions: 1 });
    expect(counts.get('image.png')).toEqual({ binary: true });
    expect(counts.size).toBe(2);
  });

  it('distinguishes preview bytes from text under a media file name', () => {
    const read = (content: Buffer) => {
      const header = Buffer.from(`\n@@muxus-git:begin\n\n@@muxus-git:size\n${content.length}\n\n@@muxus-git:content\n`);
      return parseGitFile(Buffer.concat([header, content]), true);
    };
    const pointer = 'version https://git-lfs.github.com/spec/v1\n';
    expect(read(Buffer.from(pointer))).toEqual({ status: 'ok', text: pointer });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    expect(read(jpeg)).toEqual(jpeg);
    const pdf = Buffer.from('%PDF-1.4\n');
    expect(read(pdf)).toEqual(pdf);
  });

  it('keeps the comparison size limit for previews', () => {
    const bytes = MAX_SOURCE_CONTROL_FILE_BYTES + 1;
    const output = Buffer.from(`\n@@muxus-git:begin\n\n@@muxus-git:size\n${bytes}\n`);
    expect(parseGitFile(output, true)).toEqual({ status: 'too-large', bytes });
  });

  it('never shows credentials written into a remote URL', () => {
    expect(redactRemoteUrl('https://user:token@github.com/a/b.git')).toBe('https://github.com/a/b.git');
    expect(redactRemoteUrl('git@github.com:a/b.git')).toBe('git@github.com:a/b.git');
  });

  it('ignores a login banner and treats a missing git as such', () => {
    expect(parseGitStatus('Welcome!\n\n@@muxus-git:begin\n\n@@muxus-git:no-git\n')).toEqual({ status: 'no-git' });
    expect(parseGitStatus('% Unknown command')).toMatchObject({ status: 'unsupported' });
  });

  it('only lets plain revisions through to the shell', () => {
    expect(isGitFileRev('')).toBe(true);
    expect(isGitFileRev('HEAD')).toBe(true);
    expect(isGitFileRev('abc1234^1')).toBe(true);
    expect(isGitFileRev('HEAD; rm -rf ~')).toBe(false);
    expect(isGitFileRev('--output=x')).toBe(false);
  });

  it('says when a folder holds more repositories than are listed', () => {
    const output = ['@@muxus-git:begin', '@@muxus-git:folder', '/srv', '@@muxus-git:children-truncated', '@@muxus-git:end'].join('\n');
    expect(parseGitStatus(output)).toMatchObject({
      status: 'ok',
      problems: [{ folder: '/srv', message: expect.stringContaining('the first 30 are listed') }],
    });
  });

  it('quotes every folder it is given', () => {
    expect(gitStatusScript(["/home/o'neil/repo"])).toContain(`mxg_folder '/home/o'\\''neil/repo'`);
  });

  it('skips diffs, history and remotes for the sidebar badge', () => {
    const script = gitStatusScript(['/repo'], true);
    expect(script).toContain('g status --porcelain=v2');
    expect(script).not.toMatch(/\bg (diff|log|stash|remote)\b/);
  });
});

describe.skipIf(!hasGit || process.platform === 'win32')('source control on a real repository', () => {
  let tmp: string;
  let repoDir: string;
  let repo: GitRepository;
  const sc = new SourceControl({ acquire: () => undefined, acquireSystem: () => undefined });
  const local = { kind: 'local' } as const;
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repoDir }).toString();

  const savedEnv = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };

  beforeAll(async () => {
    // The script runs with this process's environment: none of the machine's own git settings.
    process.env.GIT_CONFIG_GLOBAL = '/dev/null';
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'muxus-source-control-')));
    repoDir = path.join(tmp, 'repo');
    mkdirSync(path.join(repoDir, 'sub', 'deep'), { recursive: true });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('remote', 'add', 'origin', 'https://someone:secret@example.com/repo.git');
    writeFileSync(path.join(repoDir, 'a.txt'), 'a\nb\n');
    writeFileSync(path.join(repoDir, 'shot.png'), png);
    writeFileSync(path.join(repoDir, 'sp ace.txt'), 'x\n');
    writeFileSync(path.join(repoDir, 'ümlaut.txt'), 'ü\n');
    writeFileSync(path.join(repoDir, 'sub', 'deep', 'keep'), '');
    git('add', '.');
    git('commit', '-qm', 'first commit');
    // A stash, then changes in every area.
    writeFileSync(path.join(repoDir, 'stashed.txt'), 's\n');
    git('add', 'stashed.txt');
    git('stash', '-q');
    git('mv', 'a.txt', 'b.txt');
    appendFileSync(path.join(repoDir, 'sp ace.txt'), 'y\n');
    git('add', 'sp ace.txt');
    appendFileSync(path.join(repoDir, 'sp ace.txt'), 'z\n');
    unlinkSync(path.join(repoDir, 'ümlaut.txt'));
    writeFileSync(path.join(repoDir, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
    git('add', 'bin.dat');
    writeFileSync(path.join(repoDir, 'new.txt'), 'new\n');

    const status = await sc.status(local, [
      path.join(repoDir, 'sub', 'deep'),
      repoDir,
      tmp,
      path.join(tmp, 'missing'),
    ]);
    if (status.status !== 'ok') throw new Error(`unexpected status ${status.status}`);
    expect(status.repositories).toHaveLength(1);
    repo = status.repositories[0]!;
  });

  afterAll(() => {
    if (savedEnv.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedEnv.global;
    if (savedEnv.system === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = savedEnv.system;
    rmSync(tmp, { recursive: true, force: true });
  });

  it('lists one repository for every folder inside it', () => {
    expect(repo.root).toBe(repoDir);
    // The temporary folder holds the repository one level down, so it leads there too.
    expect(repo.folders).toEqual([path.join(repoDir, 'sub', 'deep'), repoDir, tmp]);
    expect(repo.head.branch).toBe('main');
    expect(repo.remotes).toEqual([{ name: 'origin', url: 'https://example.com/repo.git' }]);
  });

  it('finds the same changes for the badge without loading repository details', async () => {
    const status = await sc.status(local, [repoDir, tmp], true);
    if (status.status !== 'ok') throw new Error(`unexpected status ${status.status}`);
    expect(status.repositories).toHaveLength(1);
    expect(status.repositories[0]).toEqual({
      root: repoDir,
      folders: [repoDir, tmp],
      head: {},
      changes: repo.changes.map(({ additions: _a, deletions: _d, binary: _b, ...change }) => change),
      stashes: [],
      commits: [],
      remotes: [],
    });
  });

  it('sorts the changes into their areas with line counts', () => {
    const by = (area: string) =>
      repo.changes.filter((change) => change.area === area).sort((a, b) => a.path.localeCompare(b.path));
    expect(by('staged')).toEqual([
      { path: 'b.txt', origPath: 'a.txt', area: 'staged', kind: 'renamed' },
      { path: 'bin.dat', area: 'staged', kind: 'added', binary: true },
      { path: 'sp ace.txt', area: 'staged', kind: 'modified', additions: 1, deletions: 0 },
    ]);
    expect(by('unstaged')).toEqual([
      { path: 'sp ace.txt', area: 'unstaged', kind: 'modified', additions: 1, deletions: 0 },
      { path: 'ümlaut.txt', area: 'unstaged', kind: 'deleted', additions: 0, deletions: 1 },
    ]);
    expect(by('untracked')).toEqual([{ path: 'new.txt', area: 'untracked', kind: 'untracked' }]);
  });

  it('lists the commits and the stash', () => {
    expect(repo.commits).toHaveLength(1);
    expect(repo.commits[0]).toMatchObject({ subject: 'first commit', author: 'Test' });
    expect(repo.commits[0]!.refs).toContain('HEAD -> main');
    expect(repo.stashes).toHaveLength(1);
    expect(repo.stashes[0]).toMatchObject({ ref: 'stash@{0}' });
  });

  it('reads a file from the index, the working tree and a commit', async () => {
    expect(await sc.file(local, repo.root, 'sp ace.txt', { kind: 'rev', rev: '' })).toEqual({
      status: 'ok',
      text: 'x\ny\n',
    });
    expect(await sc.file(local, repo.root, 'sp ace.txt', { kind: 'worktree' })).toEqual({
      status: 'ok',
      text: 'x\ny\nz\n',
    });
    expect(await sc.file(local, repo.root, 'ümlaut.txt', { kind: 'rev', rev: 'HEAD' })).toEqual({
      status: 'ok',
      text: 'ü\n',
    });
    expect(await sc.file(local, repo.root, 'ümlaut.txt', { kind: 'worktree' })).toEqual({ status: 'missing' });
    expect(await sc.file(local, repo.root, 'bin.dat', { kind: 'rev', rev: '' })).toEqual({ status: 'binary' });
    await expect(sc.file(local, repo.root, 'x', { kind: 'rev', rev: 'HEAD;id' })).rejects.toThrow();
  });

  it('only sends binary content to a viewer, preserving each Git version byte for byte', async () => {
    const version = { kind: 'worktree' } as const;
    expect(await sc.file(local, repo.root, 'shot.png', version)).toEqual({ status: 'binary' });
    expect(await sc.file(local, repo.root, 'shot.png', version, true)).toEqual(png);
    expect(await sc.file(local, repo.root, 'shot.png', { kind: 'rev', rev: '' }, true)).toEqual(png);
    expect(await sc.file(local, repo.root, 'shot.png', { kind: 'rev', rev: 'HEAD' }, true)).toEqual(png);
    expect(await sc.file(local, repo.root, 'missing.png', version, true)).toEqual({ status: 'missing' });
  });

  it('lists what a commit and a stash changed', async () => {
    const commit = await sc.commit(local, repo.root, repo.commits[0]!.hash);
    expect(commit.message).toBe('first commit');
    expect(commit.parent).toBeUndefined();
    expect(commit.files.map((file) => file.path).sort()).toEqual(['a.txt', 'shot.png', 'sp ace.txt', 'sub/deep/keep', 'ümlaut.txt']);
    const stash = await sc.commit(local, repo.root, repo.stashes[0]!.hash);
    expect(stash.parent).toBe(repo.commits[0]!.hash);
    expect(stash.files).toEqual([
      { path: 'stashed.txt', area: 'staged', kind: 'added', additions: 1, deletions: 0 },
    ]);
  });

  it('lists the repositories directly inside a folder that is not one', async () => {
    const parent = path.join(tmp, 'projects');
    for (const name of ['alpha', 'beta']) {
      const dir = path.join(parent, name);
      mkdirSync(dir, { recursive: true });
      execFileSync('git', ['init', '-q', '-b', name === 'alpha' ? 'main' : 'dev'], { cwd: dir });
    }
    mkdirSync(path.join(parent, 'plain'));
    // Two levels down is not looked at.
    mkdirSync(path.join(parent, 'plain', 'deeper'));
    execFileSync('git', ['init', '-q'], { cwd: path.join(parent, 'plain', 'deeper') });
    const status = await sc.status(local, [parent]);
    if (status.status !== 'ok') throw new Error(`unexpected status ${status.status}`);
    expect(status.repositories.map((found) => [path.basename(found.root), found.head.branch, found.folders])).toEqual([
      ['alpha', 'main', [parent]],
      ['beta', 'dev', [parent]],
    ]);
    expect(status.problems).toEqual([]);
  });

  it('reports a repository git refuses', async () => {
    const output = [
      '@@muxus-git:begin',
      '@@muxus-git:folder',
      '/srv/shared',
      '@@muxus-git:folder-error',
      "fatal: detected dubious ownership in repository at '/srv/shared'",
      '@@muxus-git:end',
    ].join('\n');
    expect(parseGitStatus(output)).toEqual({
      status: 'ok',
      repositories: [],
      problems: [{ folder: '/srv/shared', message: "detected dubious ownership in repository at '/srv/shared'" }],
    });
  });
});

describe('source control actions', () => {
  it('passes paths to git literally, after --', () => {
    expect(actionCommands({ kind: 'stage', paths: ['-rf', "it's *"] })).toBe(`gl add -A -- -rf 'it'\\''s *'`);
    expect(actionCommands({ kind: 'stage', paths: 'all' })).toBe('g add -A .');
  });

  it('keeps a commit message out of the shell', () => {
    const commands = actionCommands({ kind: 'commit', message: 'fix $(id) `id` "x"\n\nbody', push: true });
    expect(commands).toContain(`printf '%s' 'fix $(id) \`id\` "x"\n\nbody' | g commit -q -F -`);
    expect(commands).toMatch(/&& \{ g push; \}$/);
  });

  it('names only remotes and stashes git would take', () => {
    expect(isGitRemoteName('origin')).toBe(true);
    expect(isGitRemoteName('fork/one')).toBe(true);
    expect(isGitRemoteName('--upload-pack=x')).toBe(false);
    expect(isGitRemoteName('a b')).toBe(false);
    expect(isGitStashRef('stash@{3}')).toBe(true);
    expect(isGitStashRef('stash@{3}; id')).toBe(false);
  });

  it('takes nothing an action printed for a marker', () => {
    const output = [
      '@@muxus-git:begin',
      '@@muxus-git:action-exit',
      '1',
      '@@muxus-git:action-output',
      '|error: something',
      '|@@muxus-git:repo',
      '|/fake',
      '@@muxus-git:end',
    ].join('\n');
    expect(parseGitAction(output, 'timed out')).toEqual({
      ok: false,
      output: 'error: something\n@@muxus-git:repo\n/fake',
      status: { status: 'ok', repositories: [], problems: [] },
    });
  });

  it('says so when the action never finished', () => {
    expect(parseGitAction('@@muxus-git:begin\n', 'timed out')).toEqual({ ok: false, output: 'timed out' });
  });
});

describe.skipIf(!hasGit || process.platform === 'win32')('source control actions on a real repository', () => {
  let tmp: string;
  let remoteDir: string;
  let repoDir: string;
  let otherDir: string;
  const sc = new SourceControl({ acquire: () => undefined, acquireSystem: () => undefined });
  const local = { kind: 'local' } as const;
  const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd }).toString();
  const git = (...args: string[]) => gitIn(repoDir, ...args);
  const act = (action: SourceControlAction, root = repoDir) => sc.action(local, root, action, [repoDir]);
  const repoOf = (result: SourceControlActionResponse): GitRepository => {
    if (result.status?.status !== 'ok') throw new Error(`no status after the action: ${result.output}`);
    return result.status.repositories[0]!;
  };
  const areas = (repo: GitRepository) =>
    repo.changes.map((change) => `${change.area} ${change.kind} ${change.path}`).sort();

  const savedEnv = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };

  beforeAll(() => {
    process.env.GIT_CONFIG_GLOBAL = '/dev/null';
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'muxus-source-control-actions-')));
    remoteDir = path.join(tmp, 'remote.git');
    repoDir = path.join(tmp, 'repo');
    otherDir = path.join(tmp, 'other');
    mkdirSync(remoteDir);
    gitIn(remoteDir, 'init', '-q', '--bare', '-b', 'main');
    mkdirSync(repoDir);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'pull.ff', 'only');
    git('remote', 'add', 'origin', remoteDir);
    writeFileSync(path.join(repoDir, 'a.txt'), 'a\n');
    writeFileSync(path.join(repoDir, 'b.txt'), 'b\n');
    git('add', '.');
    git('commit', '-qm', 'first');
  });

  afterAll(() => {
    if (savedEnv.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = savedEnv.global;
    if (savedEnv.system === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = savedEnv.system;
    rmSync(tmp, { recursive: true, force: true });
  });

  it('stages and unstages exactly the files named, and reads the status after', async () => {
    writeFileSync(path.join(repoDir, 'a.txt'), 'a\nmore\n');
    writeFileSync(path.join(repoDir, 'star*.txt'), 'glob\n');
    writeFileSync(path.join(repoDir, 'start.txt'), 'not the glob\n');
    writeFileSync(path.join(repoDir, ':colon'), 'magic\n');
    mkdirSync(path.join(repoDir, 'dir'));
    writeFileSync(path.join(repoDir, 'dir', 'inside.txt'), 'x\n');

    const staged = await act({ kind: 'stage', paths: ['a.txt', 'star*.txt', ':colon', 'dir/'] });
    expect(staged.ok).toBe(true);
    expect(areas(repoOf(staged))).toEqual([
      'staged added :colon',
      'staged added dir/inside.txt',
      'staged added star*.txt',
      'staged modified a.txt',
      'untracked untracked start.txt',
    ]);

    const unstaged = await act({ kind: 'unstage', paths: ['a.txt', ':colon'] });
    expect(unstaged.ok).toBe(true);
    expect(areas(repoOf(unstaged))).toEqual([
      'staged added dir/inside.txt',
      'staged added star*.txt',
      'unstaged modified a.txt',
      'untracked untracked :colon',
      'untracked untracked start.txt',
    ]);

    expect((await act({ kind: 'stage', paths: 'all' })).ok).toBe(true);
    const none = await act({ kind: 'unstage', paths: 'all' });
    expect(repoOf(none).changes.every((change) => change.area !== 'staged')).toBe(true);
  });

  it('unstages a rename by both its names', async () => {
    git('mv', 'b.txt', 'c.txt');
    const result = await act({ kind: 'unstage', paths: ['c.txt', 'b.txt'] });
    expect(areas(repoOf(result))).toEqual(
      expect.arrayContaining(['unstaged deleted b.txt', 'untracked untracked c.txt']),
    );
    git('checkout', '--', 'b.txt');
    unlinkSync(path.join(repoDir, 'c.txt'));
  });

  it('does nothing with an empty list of paths', async () => {
    writeFileSync(path.join(repoDir, 'b.txt'), 'b\nchanged\n');
    const staged = await act({ kind: 'stage', paths: [] });
    const unstaged = await act({ kind: 'unstage', paths: [] });
    const discarded = await act({ kind: 'discard', tracked: [], untracked: [] });
    for (const result of [staged, unstaged, discarded]) {
      expect(result.ok).toBe(true);
      expect(areas(repoOf(result))).toContain('unstaged modified b.txt');
      expect(repoOf(result).changes.some((change) => change.area === 'staged')).toBe(false);
    }
    git('checkout', '--', 'b.txt');
  });

  it('discards changes and deletes untracked files', async () => {
    const one = await act({ kind: 'discard', tracked: ['a.txt'], untracked: ['start.txt', 'dir/'] });
    expect(one.ok).toBe(true);
    expect(areas(repoOf(one))).toEqual(['untracked untracked :colon', 'untracked untracked star*.txt']);
    writeFileSync(path.join(repoDir, 'b.txt'), 'changed\n');
    const all = await act({ kind: 'discard', tracked: 'all', untracked: 'all' });
    expect(all.ok).toBe(true);
    expect(repoOf(all).changes).toEqual([]);
  });

  it('commits a message as written, amends it, and takes it back', async () => {
    writeFileSync(path.join(repoDir, 'a.txt'), 'a\nb\n');
    const message = `it's "quoted" $(id) \`id\`\n\n# not a comment\nbody`;
    const nothing = await act({ kind: 'commit', message });
    expect(nothing.ok).toBe(false);
    expect(nothing.output).toMatch(/no changes added to commit|nothing (added )?to commit/);

    const made = await act({ kind: 'commit', message, all: true });
    expect(made.ok).toBe(true);
    expect(git('log', '-1', '--format=%B').trim()).toBe(message);
    expect(repoOf(made).commits[0]!.subject).toBe(`it's "quoted" $(id) \`id\``);

    writeFileSync(path.join(repoDir, 'b.txt'), 'b\nc\n');
    expect((await act({ kind: 'commit', message: '', all: true, amend: true })).ok).toBe(true);
    expect(git('log', '-1', '--format=%B').trim()).toBe(message);
    expect(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()).toEqual(['a.txt', 'b.txt']);

    const empty = await act({ kind: 'commit', message: '  ' });
    expect(empty.ok).toBe(false);

    const undone = await act({ kind: 'undo-commit' });
    expect(undone.ok).toBe(true);
    expect(areas(repoOf(undone))).toEqual(['staged modified a.txt', 'staged modified b.txt']);
    expect(repoOf(undone).commits.map((commit) => commit.subject)).toEqual(['first']);
    const first = await act({ kind: 'undo-commit' });
    expect(first).toMatchObject({ ok: false, output: expect.stringContaining('first commit') });
  });

  it('publishes a branch, then pushes, pulls and syncs with its upstream', async () => {
    await act({ kind: 'commit', message: 'second' });
    const published = await act({ kind: 'push', remote: 'origin' });
    expect(published.ok).toBe(true);
    expect(repoOf(published).head).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0 });

    gitIn(tmp, 'clone', '-q', remoteDir, otherDir);
    gitIn(otherDir, 'config', 'user.email', 'other@example.com');
    gitIn(otherDir, 'config', 'user.name', 'Other');
    writeFileSync(path.join(otherDir, 'from-other.txt'), 'o\n');
    gitIn(otherDir, 'add', '.');
    gitIn(otherDir, 'commit', '-qm', 'from the other clone');
    gitIn(otherDir, 'push', '-q');

    const fetched = await act({ kind: 'fetch' });
    expect(repoOf(fetched).head).toMatchObject({ behind: 1 });
    const pulled = await act({ kind: 'pull' });
    expect(pulled.ok).toBe(true);
    expect(repoOf(pulled).commits[0]!.subject).toBe('from the other clone');

    writeFileSync(path.join(repoDir, 'a.txt'), 'synced\n');
    const pushed = await act({ kind: 'commit', message: 'commit and push', all: true, push: true });
    expect(pushed.ok).toBe(true);
    expect(gitIn(remoteDir, 'log', '-1', '--format=%s').trim()).toBe('commit and push');

    gitIn(otherDir, 'pull', '-q');
    writeFileSync(path.join(otherDir, 'from-other.txt'), 'o2\n');
    gitIn(otherDir, 'commit', '-qam', 'again from the other clone');
    gitIn(otherDir, 'push', '-q');
    const synced = await act({ kind: 'sync' });
    expect(synced.ok).toBe(true);
    expect(repoOf(synced).head).toMatchObject({ ahead: 0, behind: 0 });
  });

  it('stashes with a message, then applies, pops and drops by the stash meant', async () => {
    writeFileSync(path.join(repoDir, 'a.txt'), 'stash me\n');
    writeFileSync(path.join(repoDir, 'new.txt'), 'untracked\n');
    const stashed = await act({ kind: 'stash', untracked: true, message: 'work in progress' });
    expect(stashed.ok).toBe(true);
    const repo = repoOf(stashed);
    expect(repo.changes).toEqual([]);
    expect(repo.stashes[0]).toMatchObject({ ref: 'stash@{0}', message: expect.stringContaining('work in progress') });
    const stash = { ref: repo.stashes[0]!.ref, hash: repo.stashes[0]!.hash };

    const wrong = await act({ kind: 'stash-drop', stash: { ref: 'stash@{0}', hash: 'a'.repeat(40) } });
    expect(wrong).toMatchObject({ ok: false, output: expect.stringContaining('changed since') });

    const applied = await act({ kind: 'stash-apply', stash });
    expect(applied.ok).toBe(true);
    expect(areas(repoOf(applied))).toEqual(['unstaged modified a.txt', 'untracked untracked new.txt']);
    expect(repoOf(applied).stashes).toHaveLength(1);
    await act({ kind: 'discard', tracked: 'all', untracked: 'all' });

    const popped = await act({ kind: 'stash-pop', stash });
    expect(popped.ok).toBe(true);
    expect(repoOf(popped).stashes).toEqual([]);

    await act({ kind: 'stash' });
    const again = repoOf(await act({ kind: 'stage', paths: [] })).stashes[0]!;
    const dropped = await act({ kind: 'stash-drop', stash: { ref: again.ref, hash: again.hash } });
    expect(dropped.ok).toBe(true);
    expect(repoOf(dropped).stashes).toEqual([]);
    await act({ kind: 'discard', tracked: [], untracked: 'all' });
  });

  it('aborts a merge with conflicts', async () => {
    git('checkout', '-q', '-b', 'side');
    writeFileSync(path.join(repoDir, 'a.txt'), 'side\n');
    git('commit', '-qam', 'side');
    git('checkout', '-q', 'main');
    writeFileSync(path.join(repoDir, 'a.txt'), 'main\n');
    git('commit', '-qam', 'main');
    try {
      git('merge', '-q', 'side');
    } catch {
      // The conflict is the point.
    }
    const before = repoOf(await act({ kind: 'stage', paths: [] }));
    expect(before.operation).toBe('merge');
    expect(areas(before)).toEqual(['conflict conflict a.txt']);
    const aborted = await act({ kind: 'abort', operation: 'merge' });
    expect(aborted.ok).toBe(true);
    expect(repoOf(aborted).operation).toBeUndefined();
    expect(repoOf(aborted).changes).toEqual([]);
  });

  it('acts only on the top of a repository it was given', async () => {
    mkdirSync(path.join(repoDir, 'nested'), { recursive: true });
    const result = await act({ kind: 'discard', tracked: [], untracked: 'all' }, path.join(repoDir, 'nested'));
    expect(result).toMatchObject({ ok: false, output: 'The repository is no longer there.' });
  });

  it('unstages before the first commit', async () => {
    const fresh = path.join(tmp, 'fresh');
    mkdirSync(fresh);
    gitIn(fresh, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(fresh, 'one.txt'), '1\n');
    gitIn(fresh, 'add', '.');
    const result = await sc.action(local, fresh, { kind: 'unstage', paths: ['one.txt'] }, [fresh]);
    expect(result.ok).toBe(true);
    expect(areas(repoOf(result))).toEqual(['untracked untracked one.txt']);
  });
});

describe('source control in WSL', () => {
  const folder = '\\\\wsl.localhost\\Ubuntu\\home\\me\\lab';
  const sources = { acquire: () => undefined, acquireSystem: () => undefined };
  const refuse = () => Promise.reject(new Error('not on Windows'));

  it('runs the git of the distribution a folder is in', async () => {
    const scripts: string[] = [];
    const sc = new SourceControl(sources, refuse, async (distribution, script) => {
      scripts.push(`${distribution}\n${script}`);
      return Buffer.from(
        ['begin', 'folder\n/home/me/lab', 'repo\n/home/me', 'folder-error\nfatal: refused']
          .map((section) => `\n@@muxus-git:${section}\n`)
          .join(''),
      );
    });
    // Answered with the paths this computer knows them by.
    expect(await sc.status({ kind: 'local' }, [folder])).toMatchObject({
      status: 'ok',
      repositories: [{ root: '//wsl.localhost/Ubuntu/home/me', folders: [folder] }],
      problems: [{ folder }],
    });
    await sc.file({ kind: 'local' }, '//wsl.localhost/Ubuntu/home/me/lab', 'a.txt', { kind: 'worktree' }).catch(() => {});
    expect(scripts).toHaveLength(2);
    for (const script of scripts) {
      expect(script).toMatch(/^Ubuntu\n/);
      expect(script).toContain('/home/me/lab');
      expect(script).not.toContain('wsl.localhost');
    }
  });

  it('does not start a stopped distribution to read git', async () => {
    const sc = new SourceControl({ ...sources, wslRunning: async () => false }, refuse, refuse);
    expect(await sc.status({ kind: 'local' }, [folder])).toEqual({
      status: 'unsupported',
      message: 'The WSL distribution “Ubuntu” is stopped.',
    });
  });
});

describe('source control over SSH', () => {
  it('leaves a host alone whose shell never ran a command', async () => {
    const sc = new SourceControl({
      acquire: () =>
        ({
          connection: { ranCommand: () => false },
          release: () => {},
        }) as never,
      acquireSystem: () => undefined,
    });
    expect(await sc.status({ kind: 'ssh', connId: 'abc' }, ['/home'])).toMatchObject({ status: 'unsupported' });
  });

  it('feeds the script to sh over an exec channel', async () => {
    let fed = '';
    let command = '';
    const sc = new SourceControl({
      acquire: () =>
        ({
          connection: {
            ranCommand: () => true,
            transport: {
              exec: async (cmd: string) => {
                command = cmd;
                const channel = Object.assign(new PassThrough(), { stderr: new EventEmitter() as never });
                (channel.stderr as unknown as { resume: () => void }).resume = () => {};
                const end = channel.end.bind(channel);
                channel.end = ((script: string) => {
                  fed = script;
                  channel.push('banner\n\n@@muxus-git:begin\n\n@@muxus-git:no-git\n');
                  channel.push(null);
                  return end();
                }) as never;
                return channel;
              },
            },
          },
          release: () => {},
        }) as never,
      acquireSystem: () => undefined,
    });
    expect(await sc.status({ kind: 'ssh', connId: 'abc' }, ['/srv/app'])).toEqual({ status: 'no-git' });
    expect(command).toBe('sh -s');
    expect(fed).toContain('mxg_folder /srv/app');
  });
});
