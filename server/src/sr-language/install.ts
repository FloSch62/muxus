import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SrDownloadProgress } from '@muxus/shared';
import { SRPLS_VERSION, srplsAsset, type SrplsAsset } from './release.js';

/** A folder of one srpls release, named after it. */
const RELEASE_FOLDER = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/** Where the program of a release, the pinned one by default, is kept: one folder per release. */
export function srplsBinaryPath(
  directory: string,
  asset: SrplsAsset | undefined = srplsAsset(),
  version: string = SRPLS_VERSION,
): string {
  const name = asset?.name.endsWith('.exe') ? 'srpls.exe' : 'srpls';
  return path.join(directory, version, name);
}

function compareReleases(left: string, right: string): number {
  const numbers = (version: string) => version.split(/[-+]/)[0]!.split('.').map(Number);
  const [a, b] = [numbers(left), numbers(right)];
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return (a[index] ?? 0) - (b[index] ?? 0);
  }
  return left.localeCompare(right);
}

async function releaseFolders(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && RELEASE_FOLDER.test(entry.name)).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** The srpls releases in `directory` that hold a program, newest first. */
export async function installedSrplsVersions(directory: string, asset: SrplsAsset | undefined = srplsAsset()): Promise<string[]> {
  const folders = await releaseFolders(directory);
  const installed = await Promise.all(folders.map((version) => srplsInstalled(srplsBinaryPath(directory, asset, version))));
  return folders.filter((_, index) => installed[index]).sort((left, right) => compareReleases(right, left));
}

/**
 * Remove every srpls release in `directory` but `keep`: an update of Muxus
 * leaves the release before it behind. A folder that cannot be removed yet,
 * such as a program Windows still runs, stays for the next time. Resolves
 * to the releases removed.
 */
export async function removeOtherSrplsVersions(directory: string, keep: string = SRPLS_VERSION): Promise<string[]> {
  const removed: string[] = [];
  for (const version of await releaseFolders(directory)) {
    if (version === keep) continue;
    try {
      await rm(path.join(directory, version), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      removed.push(version);
    } catch {
      // Tried again after the next update or start.
    }
  }
  return removed;
}

export async function srplsInstalled(binary: string): Promise<boolean> {
  try {
    return (await stat(binary)).isFile();
  } catch {
    return false;
  }
}

/**
 * Download the pinned srpls release for this computer and keep it only when
 * its SHA-256 is the one Muxus was built with.
 */
export async function installSrpls(
  binary: string,
  options: {
    asset?: SrplsAsset;
    fetch?: typeof fetch;
    onProgress?: (progress: SrDownloadProgress) => void;
  } = {},
): Promise<void> {
  const asset = options.asset ?? srplsAsset();
  if (!asset) throw new Error('srpls has no build for this computer.');
  const response = await (options.fetch ?? fetch)(asset.url, {
    headers: { 'user-agent': 'Muxus' },
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!response.ok || !response.body) throw new Error(`GitHub answered ${response.status} for ${asset.name}.`);
  const total = Number(response.headers.get('content-length')) || undefined;
  const chunks: Uint8Array[] = [];
  let received = 0;
  let lastReport = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (Date.now() - lastReport > 200) {
      lastReport = Date.now();
      options.onProgress?.({ what: 'server', received, ...(total ? { total } : {}) });
    }
  }
  const bytes = Buffer.concat(chunks);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== asset.sha256) {
    throw new Error(`The downloaded ${asset.name} is not the release Muxus expects (SHA-256 ${digest}).`);
  }
  await mkdir(path.dirname(binary), { recursive: true });
  const staging = `${binary}.${randomBytes(6).toString('hex')}.part`;
  try {
    await writeFile(staging, bytes, { mode: 0o755 });
    await chmod(staging, 0o755);
    await rename(staging, binary);
  } finally {
    await rm(staging, { force: true });
  }
  options.onProgress?.({ what: 'server', received, ...(total ? { total } : {}) });
}
