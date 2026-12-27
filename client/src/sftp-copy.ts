import { hasWindowsPathSyntax, LOCAL_FILES_CONNECTION, type SftpEntry, type SftpListResponse } from '@muxus/shared';
import { ApiError, apiFetch } from './api/http.js';
import { copyWithProgress } from './api/transfers.js';
import { isFileEntry, isFolderEntry } from './sftp-panel-state.js';
import { joinRemotePath } from './sftp-upload.js';
import { confirmAction } from './state/dialogs.js';
import { TRANSFER_CANCELLED, type TransferProgressState } from './transfer-progress.js';
import { eachInTurn, goesBesideOthers, pathsLikeEarlierOnes, readAhead, TransferMeter } from './transfer-queue.js';

// Copying from one side of the file browser to the other: from this computer
// to a host, back, between two hosts, or between two folders of one. The
// server moves the bytes from one connection to the other; this walks the
// folders, creates them on the other side and asks before a file is replaced.

/** One side of a copy. */
export interface CopySide {
  connId: string;
  /** How its files are told apart from the other side's: a host's name, or "this computer". */
  label: string;
  /** This side stores files through the Windows file system. */
  windows?: boolean;
}

/** Listing stops here: a selection this large is more likely a mistake than a wish. */
export const MAX_COPY_ENTRIES = 100_000;

export type CopyProgress = TransferProgressState & {
  fileIndex: number;
  fileCount: number;
};

export interface CopyResult {
  /** Files copied, out of `fileCount`. */
  copied: number;
  fileCount: number;
  /** Folders created or found on the other side. */
  folders: number;
  /** What was left out, by path below the destination, each with the reason. */
  skipped: string[];
  /** Cancel stopped the copy; what arrived until then stays. */
  cancelled: boolean;
}

export interface CopyDeps {
  list: (connId: string, path: string, signal: AbortSignal) => Promise<SftpListResponse>;
  mkdir: (connId: string, path: string, signal: AbortSignal) => Promise<unknown>;
  copy: typeof copyWithProgress;
  confirm: typeof confirmAction;
}

export const defaultCopyDeps: CopyDeps = {
  list: (connId, path, signal) =>
    apiFetch<SftpListResponse>(`/api/sftp/${connId}/list?path=${encodeURIComponent(path)}`, { signal }),
  mkdir: (connId, path, signal) =>
    apiFetch(`/api/sftp/${connId}/mkdir`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, recursive: true }),
      signal,
    }),
  copy: copyWithProgress,
  confirm: confirmAction,
};

/** Whether the files of a side are this computer's. */
export function isLocalSide(connId: string): boolean {
  return connId === LOCAL_FILES_CONNECTION;
}

/** What the progress bar calls a copy between these sides. */
export function copyDirection(from: string, to: string): TransferProgressState['direction'] {
  if (isLocalSide(from) && !isLocalSide(to)) return 'upload';
  if (!isLocalSide(from) && isLocalSide(to)) return 'download';
  return 'copy';
}

interface CopyItem {
  path: string;
  /** Path below the destination, with `/` separators. */
  relativePath: string;
}

interface CopyFile extends CopyItem {
  /** Unknown for what a link leads to. */
  size?: number;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

/** A single path element; any other name in a listing could reach outside the folder it is copied to. */
function isEntryName(name: string, to: CopySide): boolean {
  if (to.windows && hasWindowsPathSyntax(name)) return false;
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\0');
}

function isConflict(error: unknown, code: string): boolean {
  return error instanceof ApiError && error.body?.code === code;
}

/** `error`, its message led by what failed and where; an abort stays as is. */
function couldNot(action: string, relativePath: string, error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) return error;
  const message = `Could not ${action} ${relativePath}: ${error instanceof Error ? error.message : String(error)}`;
  return error instanceof ApiError ? new ApiError(error.status, message, error.body) : new Error(message, { cause: error });
}

/**
 * Why `targets` cannot be copied into `directory`, when both sides are the
 * same file system: they are in it already, or it is inside one of them.
 */
export function copyRefusal(
  from: CopySide,
  targets: ReadonlyArray<{ entry: SftpEntry; path: string }>,
  to: CopySide,
  directory: string,
): string | undefined {
  if (from.connId !== to.connId) return undefined;
  for (const { entry, path } of targets) {
    if (parentOf(path) === directory) return 'Both sides show the same folder.';
    if (isFolderEntry(entry) && (directory === path || directory.startsWith(`${path}/`))) {
      return `${entry.name} cannot be copied into itself.`;
    }
  }
  return undefined;
}

/**
 * Copy files, and folders with everything below them, from one side into
 * `directory` on the other. Folders are listed in full first, then created
 * where they are missing; a folder already there takes what it lacks. A file
 * that already exists is replaced only once the user agrees, for that file or
 * for all that follow. Symbolic links and special files inside a folder are
 * skipped. Resolves with what arrived, after Cancel too; stopped otherwise, it
 * rejects, a failure naming the item it stopped at.
 */
export async function copyBetween(
  from: CopySide,
  targets: ReadonlyArray<{ entry: SftpEntry; path: string }>,
  to: CopySide,
  directory: string,
  options: {
    signal: AbortSignal;
    onProgress: (progress: CopyProgress) => void;
    deps?: CopyDeps;
  },
): Promise<CopyResult> {
  const { signal, onProgress } = options;
  const deps = options.deps ?? defaultCopyDeps;
  const direction = copyDirection(from.connId, to.connId);
  const files: CopyFile[] = [];
  // Folders found while listing are appended, so parents come before their children.
  const folders: CopyItem[] = [];
  const directories: string[] = [];
  const result: CopyResult = { copied: 0, fileCount: 0, folders: 0, skipped: [], cancelled: false };
  let totalBytes = 0;
  const addFile = (item: CopyItem, size?: number) => {
    files.push({ ...item, size });
    totalBytes += size ?? 0;
  };
  let last: CopyProgress = {
    direction,
    name: targets[0]?.entry.name ?? 'Copy',
    loaded: 0,
    bytesPerSecond: 0,
    phase: 'preparing',
    fileIndex: 0,
    fileCount: 0,
  };
  const report = (patch: Partial<CopyProgress>) => {
    last = { ...last, ...patch };
    onProgress(last);
  };

  try {
    for (const { entry, path } of targets) {
      if (!isEntryName(entry.name, to)) result.skipped.push(`${entry.name} (invalid name)`);
      else if (isFolderEntry(entry)) folders.push({ path, relativePath: entry.name });
      else if (isFileEntry(entry)) addFile({ path, relativePath: entry.name }, entry.type === 'file' ? entry.size : undefined);
      else result.skipped.push(`${entry.name} (${entry.type === 'link' ? 'link' : 'special file'})`);
    }
    report({});
    let entries = targets.length;
    const listed = new Set<string>();
    const listings = readAhead(
      folders,
      (folder) =>
        deps.list(from.connId, folder.path, signal).catch((error: unknown) => {
          throw couldNot('list', folder.relativePath, error, signal);
        }),
      signal,
    );
    for (let index = 0; index < folders.length; index++) {
      const folder = folders[index]!;
      report({ name: folder.relativePath });
      const listing = await listings.next();
      // A link listed as the folder it leads to must not lead back into the copy.
      if (listed.has(listing.path)) {
        result.skipped.push(`${folder.relativePath} (link)`);
        continue;
      }
      listed.add(listing.path);
      directories.push(folder.relativePath);
      for (const entry of listing.entries) {
        const child = {
          path: joinRemotePath(listing.path, entry.name),
          relativePath: `${folder.relativePath}/${entry.name}`,
        };
        if (!isEntryName(entry.name, to)) result.skipped.push(`${child.relativePath} (invalid name)`);
        else if (entry.type === 'dir') folders.push(child);
        else if (entry.type === 'file') addFile(child, entry.size);
        else result.skipped.push(`${child.relativePath} (${entry.type === 'link' ? 'link' : 'special file'})`);
      }
      entries += listing.entries.length;
      if (entries > MAX_COPY_ENTRIES) {
        throw new Error(
          `More than ${MAX_COPY_ENTRIES.toLocaleString()} files and folders to copy. Copy fewer or smaller folders.`,
        );
      }
    }

    await eachInTurn(
      directories,
      async (relativePath) => {
        report({ name: relativePath, phase: 'preparing' });
        await deps.mkdir(to.connId, joinRemotePath(directory, relativePath), signal).catch((error: unknown) => {
          throw couldNot('create', relativePath, error, signal);
        });
        result.folders++;
      },
      { signal },
    );
    result.fileCount = files.length;
    report({ fileCount: files.length });

    let replaceAll = false;
    const alike = pathsLikeEarlierOnes(files.map(({ relativePath }) => relativePath));
    const meter = new TransferMeter(totalBytes, report);
    const send = async (file: CopyFile, index: number, overwrite: boolean) => {
      const progress = meter.start(file.relativePath, index + 1, file.size);
      progress.preparing();
      try {
        await deps.copy(
          to.connId,
          {
            from: { connId: from.connId, path: file.path },
            path: joinRemotePath(directory, file.relativePath),
            ...(overwrite ? { overwrite: true } : {}),
          },
          progress.progress,
          signal,
        );
      } catch (error) {
        progress.end();
        throw couldNot('copy', file.relativePath, error, signal);
      }
      progress.end(file.size);
      result.copied++;
    };
    await eachInTurn(files, (file, index) => send(file, index, replaceAll), {
      signal,
      beside: ({ relativePath, size }) => goesBesideOthers(size) && !alike.has(relativePath),
      answer: async (file, index, copyError) => {
        if (!isConflict(copyError, 'SFTP_DESTINATION_EXISTS')) return false;
        // A file already under way when the user agreed to replace them all is not asked about.
        const replace = replaceAll || (await deps.confirm({
          title: 'Replace the existing file?',
          description: `${file.relativePath} already exists on ${to.label}.`,
          confirmLabel: 'Replace',
          destructive: true,
          ...(files.length - index > 1
            ? {
                checkbox: {
                  label: 'Replace every file that already exists',
                  onChecked: () => {
                    replaceAll = true;
                  },
                },
              }
            : {}),
        }));
        if (replace) {
          // A cancel while the question was open must stop the next request too.
          signal.throwIfAborted();
          await send(file, index, true);
        } else {
          result.skipped.push(`${file.relativePath} (already exists)`);
          meter.completed += file.size ?? 0;
        }
        return true;
      },
    });

    report({
      name:
        result.copied > 0 || result.folders === 0
          ? plural(result.copied, 'file')
          : plural(result.folders, 'folder'),
      loaded: meter.completed,
      total: meter.completed,
      bytesPerSecond: 0,
      phase: 'complete',
      fileIndex: files.length,
      fileCount: files.length,
    });
    return result;
  } catch (error) {
    // Any other abort rejects, so the caller can tell a closed browser from a lost connection.
    if (signal.reason !== TRANSFER_CANCELLED) throw error;
    return { ...result, cancelled: true };
  }
}

/** The toast after a copy, e.g. "Copied 3 files to web-01". */
export function copySummary({ copied, fileCount, folders, skipped, cancelled }: CopyResult, to: string): string {
  if (cancelled) {
    return copied > 0
      ? `Copy cancelled: ${copied} of ${plural(fileCount, 'file')} arrived on ${to}`
      : 'Copy cancelled';
  }
  const done =
    copied > 0
      ? `Copied ${plural(copied, 'file')} to ${to}`
      : folders > 0
        ? `Created ${plural(folders, 'folder')} on ${to}`
        : 'Nothing was copied';
  return skipped.length > 0 ? `${done}; ${plural(skipped.length, 'item')} skipped` : done;
}
