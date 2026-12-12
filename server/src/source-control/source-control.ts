import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  isGitFileRev,
  MAX_SOURCE_CONTROL_FILE_BYTES,
  type GitFileVersion,
  type SourceControlCommitResponse,
  type SourceControlFileResponse,
  type SourceControlStatusResponse,
  type SourceControlTarget,
} from '@muxus/shared';
import type { SshTransport } from '../ssh/engine.js';
import type { ConnectionLease } from '../ssh/connection-manager.js';
import type { SystemOpenSshLease } from '../ssh/system-openssh.js';
import { HttpProblem } from '../util/errors.js';
import {
  gitCommitScript,
  gitFileScript,
  gitStatusScript,
  parseGitCommit,
  parseGitFile,
  parseGitStatus,
} from './git-script.js';

/** A large repository on a slow disk takes a while; a host that says nothing for this long is given up on. */
const SCRIPT_TIMEOUT_MS = 20_000;
const STATUS_MAX_BYTES = 4 * 1024 * 1024;
/** A file's content plus the script's own lines before it. */
const FILE_MAX_BYTES = MAX_SOURCE_CONTROL_FILE_BYTES + 64 * 1024;

/** Runs a script with sh and gives back its stdout, cut off at `maxBytes`. */
export type ScriptRunner = (script: string, maxBytes: number) => Promise<Buffer>;

/** The host does not run commands, so it is not asked. */
class Unsupported extends Error {}

/** Collect a stream's bytes, stopping a run that takes too long or prints too much. */
function collect(stream: NodeJS.ReadableStream, stop: () => void, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let length = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    };
    const timer = setTimeout(() => {
      stop();
      finish();
    }, SCRIPT_TIMEOUT_MS);
    timer.unref();
    stream.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      chunks.push(bytes);
      length += bytes.length;
      if (length >= maxBytes) {
        stop();
        finish();
      }
    });
    stream.once('close', finish);
    stream.once('end', finish);
    stream.once('error', finish);
  });
}

/** `sh -s` over the live transport, so the login shell (fish, tcsh) never parses the script. */
export async function runRemoteScript(
  transport: SshTransport,
  script: string,
  maxBytes: number,
): Promise<Buffer> {
  const channel = await transport.exec('sh -s');
  // Unread stderr would hold the channel window open.
  channel.stderr.resume();
  const output = collect(channel, () => channel.destroy(), maxBytes);
  channel.end(script);
  return output;
}

let windowsShellLookup: string | undefined | null = null;

/**
 * Windows has no sh of its own, but Git for Windows brings one: beside the
 * `git.exe` found on the PATH, or in its usual install folders.
 */
function windowsGitShell(): string | undefined {
  if (windowsShellLookup !== null) return windowsShellLookup;
  const candidates: string[] = [];
  for (const dir of (process.env.PATH ?? '').split(';').filter(Boolean)) {
    if (!existsSync(path.win32.join(dir, 'git.exe'))) continue;
    candidates.push(
      path.win32.join(dir, '..', 'bin', 'sh.exe'),
      path.win32.join(dir, '..', 'usr', 'bin', 'sh.exe'),
      path.win32.join(dir, '..', '..', 'bin', 'sh.exe'),
    );
  }
  for (const base of [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (base) candidates.push(path.win32.join(base, 'Git', 'bin', 'sh.exe'));
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.win32.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'sh.exe'));
  }
  windowsShellLookup = candidates.find((candidate) => existsSync(candidate));
  return windowsShellLookup;
}

/** The computer's own sh, for local sessions. Undefined on Windows without Git for Windows. */
export function localShell(): string | undefined {
  return process.platform === 'win32' ? windowsGitShell() : 'sh';
}

export const runLocalScript: ScriptRunner = (script, maxBytes) => {
  const shell = localShell();
  if (!shell) return Promise.reject(new Unsupported('git was not found on this computer.'));
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
  const child = spawn(shell, ['-s'], { stdio: ['pipe', 'pipe', 'ignore'], env, windowsHide: true });
  const output = collect(child.stdout, () => child.kill(), maxBytes);
  child.once('error', () => child.stdout.destroy());
  child.stdin.on('error', () => {});
  child.stdin.end(script);
  return output;
};

export interface SourceControlSources {
  acquire(connId: string): ConnectionLease | undefined;
  acquireSystem(connId: string): SystemOpenSshLease | undefined;
}

function targetKey(target: SourceControlTarget): string {
  return target.kind === 'local' ? 'local' : `ssh:${target.connId}`;
}

/**
 * Reads git for the source control view. The same script asked for by two
 * windows at once runs once.
 */
export class SourceControl {
  private readonly inFlight = new Map<string, Promise<Buffer>>();

  constructor(
    private readonly sources: SourceControlSources,
    private readonly runLocal: ScriptRunner = runLocalScript,
  ) {}

  async status(target: SourceControlTarget, folders: readonly string[]): Promise<SourceControlStatusResponse> {
    const wanted = [...new Set(folders.filter((folder) => folder.trim() !== ''))];
    if (wanted.length === 0) return { status: 'ok', repositories: [], problems: [] };
    if (target.kind === 'local' && !localShell()) return { status: 'no-git' };
    try {
      const output = await this.run(target, gitStatusScript(wanted), STATUS_MAX_BYTES);
      return parseGitStatus(output.toString('utf8'));
    } catch (error) {
      if (error instanceof Unsupported) return { status: 'unsupported', message: error.message };
      throw error;
    }
  }

  async file(
    target: SourceControlTarget,
    root: string,
    filePath: string,
    version: GitFileVersion,
  ): Promise<SourceControlFileResponse> {
    if (version.kind === 'rev' && !isGitFileRev(version.rev)) throw new HttpProblem(400, 'invalid revision');
    const output = await this.run(target, gitFileScript(root, filePath, version), FILE_MAX_BYTES);
    return parseGitFile(output);
  }

  async commit(target: SourceControlTarget, root: string, hash: string): Promise<SourceControlCommitResponse> {
    if (!/^[0-9a-f]{7,64}$/.test(hash)) throw new HttpProblem(400, 'invalid commit');
    const output = await this.run(target, gitCommitScript(root, hash), STATUS_MAX_BYTES);
    return parseGitCommit(output.toString('utf8'), hash);
  }

  private run(target: SourceControlTarget, script: string, maxBytes: number): Promise<Buffer> {
    const key = `${targetKey(target)}\n${maxBytes}\n${script}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    const pending = this.runOnce(target, script, maxBytes).finally(() => {
      if (this.inFlight.get(key) === pending) this.inFlight.delete(key);
    });
    this.inFlight.set(key, pending);
    return pending;
  }

  private async runOnce(target: SourceControlTarget, script: string, maxBytes: number): Promise<Buffer> {
    if (target.kind === 'local') return this.runLocal(script, maxBytes);
    const system = this.sources.acquireSystem(target.connId);
    if (system) {
      try {
        if (!(await system.connection.runsCommands())) {
          throw new Unsupported('The host runs no shell commands for Muxus.');
        }
        return Buffer.from(await system.connection.runScript(script), 'utf8');
      } finally {
        system.release();
      }
    }
    const lease = this.sources.acquire(target.connId);
    if (!lease) throw new HttpProblem(404, 'connection not found');
    try {
      // Some network devices drop the whole connection when a second channel
      // asks to run a command, so only a host whose shell answered is asked.
      if (!lease.connection.ranCommand()) {
        throw new Unsupported('The host runs no shell commands for Muxus.');
      }
      return await runRemoteScript(lease.connection.transport, script, maxBytes);
    } finally {
      lease.release();
    }
  }
}

/** Source control over an app's live connections, each run under a lease of its own. */
export function sourceControlFor(ctx: {
  connections: { acquire(connId: string, owner: 'source-control'): ConnectionLease | undefined };
  systemOpenSsh: { acquire(connId: string): SystemOpenSshLease | undefined };
}): SourceControl {
  return new SourceControl({
    acquire: (connId) => ctx.connections.acquire(connId, 'source-control'),
    acquireSystem: (connId) => ctx.systemOpenSsh.acquire(connId),
  });
}
