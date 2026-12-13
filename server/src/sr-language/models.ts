import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { SrDownloadProgress, SrLanguageId } from '@muxus/shared';
import { extractTarGz } from './tar.js';

/**
 * YANG models of SR OS and SR Linux, from Nokia's public repositories: one
 * tag per release. They are kept where srpls looks for them, in ~/.srpls,
 * which the VS Code extension uses too, so models either of them downloaded
 * serve both.
 */
interface ModelSource {
  repo: string;
  /** The folder of a release is this prefix and its version. */
  prefix: string;
  versionOfTag: (tag: string) => string | undefined;
}

const SOURCES: Readonly<Record<SrLanguageId, ModelSource>> = {
  sros: {
    repo: 'nokia/7x50_YangModels',
    prefix: 'latest_sros_',
    versionOfTag: (tag) => /^sros_(\d+\.\d+\.r\d+)$/i.exec(tag)?.[1]?.toUpperCase(),
  },
  srlinux: {
    repo: 'nokia/srlinux-yang-models',
    prefix: 'srlinux_',
    versionOfTag: (tag) => /^v(\d+\.\d+(?:\.\d+)?)$/.exec(tag)?.[1],
  },
};

/** Unpacked SR OS models are about 85 MB: anything far past that is not a model archive. */
const MAX_UNPACKED_BYTES = 1024 * 1024 * 1024;
const TAGS_FRESH_MS = 12 * 60 * 60 * 1000;
/** SR OS models are about 6 MB to download: this allows for a slow line. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const USER_AGENT = 'Muxus';

export function srplsHome(home = os.homedir()): string {
  return path.join(home, '.srpls');
}

export function modelRoot(language: SrLanguageId, home?: string): string {
  return path.join(srplsHome(home), language, 'yang');
}

export function modelDirectory(language: SrLanguageId, version: string, home?: string): string {
  return path.join(modelRoot(language, home), SOURCES[language].prefix + version);
}

interface ParsedVersion {
  major: number;
  minor: number;
  /** -1 for a bare "25.10". */
  revision: number;
}

export function parseVersion(version: string): ParsedVersion | undefined {
  const match = /^(\d+)\.(\d+)(?:\.R?(\d+))?$/i.exec(version.trim());
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    revision: match[3] === undefined ? -1 : Number(match[3]),
  };
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return left.localeCompare(right);
  return a.major - b.major || a.minor - b.minor || a.revision - b.revision;
}

/**
 * The release whose models best check `requested`: itself, else the newest
 * maintenance release of its major.minor at or below it, else the oldest
 * one above it. Undefined when no release of that major.minor exists.
 */
export function nearestVersion(requested: string, candidates: readonly string[]): string | undefined {
  const wanted = parseVersion(requested);
  if (!wanted) return undefined;
  const exact = candidates.find((candidate) => candidate.toUpperCase() === requested.toUpperCase());
  if (exact) return exact;
  const sameRelease = candidates
    .map((candidate) => ({ candidate, parsed: parseVersion(candidate) }))
    .filter(
      (entry): entry is { candidate: string; parsed: ParsedVersion } =>
        entry.parsed !== undefined &&
        entry.parsed.major === wanted.major &&
        entry.parsed.minor === wanted.minor,
    )
    .sort((left, right) => left.parsed.revision - right.parsed.revision);
  if (sameRelease.length === 0) return undefined;
  if (wanted.revision === -1) return sameRelease.at(-1)!.candidate;
  const below = sameRelease.filter((entry) => entry.parsed.revision <= wanted.revision);
  return (below.at(-1) ?? sameRelease[0]!).candidate;
}

export async function installedVersions(language: SrLanguageId, home?: string): Promise<string[]> {
  const { prefix } = SOURCES[language];
  let entries: string[];
  try {
    entries = await readdir(modelRoot(language, home));
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.startsWith(prefix) && parseVersion(entry.slice(prefix.length)))
    .map((entry) => entry.slice(prefix.length))
    .sort((left, right) => compareVersions(right, left));
}

export async function directoryBytes(directory: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(full);
    else if (entry.isFile()) total += (await stat(full).catch(() => undefined))?.size ?? 0;
  }
  return total;
}

export async function removeModels(language: SrLanguageId, version: string, home?: string): Promise<boolean> {
  if (!parseVersion(version)) return false;
  const directory = modelDirectory(language, version, home);
  try {
    await stat(directory);
  } catch {
    return false;
  }
  await rm(directory, { recursive: true, force: true });
  return true;
}

interface TagCache {
  fetchedAt: number;
  /** Version → tag. */
  tags: Record<string, string>;
}

export interface ModelCatalogOptions {
  /** Where the list of releases is cached between runs. */
  cacheDirectory: string;
  home?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/** Nokia's releases with models, and their download. */
export class ModelCatalog {
  private readonly memory = new Map<SrLanguageId, TagCache>();
  private readonly fetching = new Map<SrLanguageId, Promise<TagCache | undefined>>();
  private readonly downloads = new Map<string, Promise<string>>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: ModelCatalogOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private cacheFile(language: SrLanguageId): string {
    return path.join(this.options.cacheDirectory, `model-tags-${language}.json`);
  }

  private async readCache(language: SrLanguageId): Promise<TagCache | undefined> {
    const cached = this.memory.get(language);
    if (cached) return cached;
    try {
      const parsed = JSON.parse(await readFile(this.cacheFile(language), 'utf8')) as TagCache;
      if (typeof parsed.fetchedAt !== 'number' || typeof parsed.tags !== 'object' || !parsed.tags) return undefined;
      this.memory.set(language, parsed);
      return parsed;
    } catch {
      return undefined;
    }
  }

  private async fetchTags(language: SrLanguageId): Promise<TagCache | undefined> {
    const source = SOURCES[language];
    const tags: Record<string, string> = {};
    for (let page = 1; page <= 20; page++) {
      const response = await this.fetchImpl(
        `https://api.github.com/repos/${source.repo}/tags?per_page=100&page=${page}`,
        { headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) },
      );
      if (!response.ok) {
        if (page === 1) return undefined;
        break;
      }
      const list = (await response.json()) as Array<{ name?: unknown }>;
      for (const entry of list) {
        if (typeof entry.name !== 'string') continue;
        const version = source.versionOfTag(entry.name);
        if (version) tags[version] = entry.name;
      }
      if (list.length < 100) break;
    }
    const cache: TagCache = { fetchedAt: this.now(), tags };
    this.memory.set(language, cache);
    await mkdir(this.options.cacheDirectory, { recursive: true });
    await writeFile(this.cacheFile(language), JSON.stringify(cache)).catch(() => undefined);
    return cache;
  }

  /**
   * Releases with models, newest first. The list is asked of GitHub at most
   * twice a day; offline, or past its rate limit, the last list stands.
   */
  async available(language: SrLanguageId): Promise<string[]> {
    const tags = await this.tags(language);
    return Object.keys(tags).sort((left, right) => compareVersions(right, left));
  }

  private async tags(language: SrLanguageId): Promise<Record<string, string>> {
    const cached = await this.readCache(language);
    if (cached && this.now() - cached.fetchedAt < TAGS_FRESH_MS) return cached.tags;
    let pending = this.fetching.get(language);
    if (!pending) {
      pending = this.fetchTags(language)
        .catch(() => undefined)
        .finally(() => this.fetching.delete(language));
      this.fetching.set(language, pending);
    }
    const fresh = await pending;
    return (fresh ?? cached)?.tags ?? {};
  }

  /**
   * Download the models `requested` is checked with: its own release, or
   * the nearest one Nokia published. Resolves to the release downloaded.
   */
  download(
    language: SrLanguageId,
    requested: string,
    onProgress: (progress: SrDownloadProgress) => void = () => undefined,
  ): Promise<string> {
    const key = `${language} ${requested.toUpperCase()}`;
    let pending = this.downloads.get(key);
    if (!pending) {
      pending = this.downloadNow(language, requested, onProgress).finally(() => this.downloads.delete(key));
      this.downloads.set(key, pending);
    }
    return pending;
  }

  private async downloadNow(
    language: SrLanguageId,
    requested: string,
    onProgress: (progress: SrDownloadProgress) => void,
  ): Promise<string> {
    const tags = await this.tags(language);
    const version = nearestVersion(requested, Object.keys(tags));
    if (!version) {
      throw new Error(
        Object.keys(tags).length === 0
          ? 'The list of releases could not be read from GitHub.'
          : `Nokia published no YANG models for ${requested}.`,
      );
    }
    const directory = modelDirectory(language, version, this.options.home);
    if (await stat(directory).then(() => true, () => false)) return version;

    const source = SOURCES[language];
    const response = await this.fetchImpl(
      `https://api.github.com/repos/${source.repo}/tarball/refs/tags/${encodeURIComponent(tags[version]!)}`,
      { headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) },
    );
    if (!response.ok || !response.body) {
      throw new Error(`GitHub answered ${response.status} for the ${version} models.`);
    }
    const total = Number(response.headers.get('content-length')) || undefined;
    let received = 0;
    let lastReport = 0;
    const counter = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        received += chunk.length;
        const now = this.now();
        if (now - lastReport > 200) {
          lastReport = now;
          onProgress({ what: 'models', version, received, ...(total ? { total } : {}) });
        }
        callback(null, chunk);
      },
    });

    // Unpacked beside the final folder and renamed in one step, so srpls
    // never loads half a release.
    const root = modelRoot(language, this.options.home);
    await mkdir(root, { recursive: true });
    const staging = path.join(root, `.muxus-${randomBytes(6).toString('hex')}`);
    const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    // pipe() does not pass a broken download on: without this the unpacking would wait forever.
    body.once('error', (error) => counter.destroy(error));
    try {
      await extractTarGz(body.pipe(counter), staging, { strip: 1, maxBytes: MAX_UNPACKED_BYTES });
      onProgress({ what: 'models', version, received, ...(total ? { total } : {}) });
      await rename(staging, directory).catch(async (error: NodeJS.ErrnoException) => {
        // Downloaded at the same time by the VS Code extension: theirs stays.
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST' && error.code !== 'EPERM') throw error;
      });
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    return version;
  }
}
