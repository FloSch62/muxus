import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync, appendFileSync, realpathSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isGitFileRev, type GitRepository } from '@muxus/shared';
import {
  gitStatusScript,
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
});

describe.skipIf(!hasGit || process.platform === 'win32')('source control on a real repository', () => {
  let tmp: string;
  let repoDir: string;
  let repo: GitRepository;
  const sc = new SourceControl({ acquire: () => undefined, acquireSystem: () => undefined });
  const local = { kind: 'local' } as const;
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

  it('lists what a commit and a stash changed', async () => {
    const commit = await sc.commit(local, repo.root, repo.commits[0]!.hash);
    expect(commit.message).toBe('first commit');
    expect(commit.parent).toBeUndefined();
    expect(commit.files.map((file) => file.path).sort()).toEqual(['a.txt', 'sp ace.txt', 'sub/deep/keep', 'ümlaut.txt']);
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
