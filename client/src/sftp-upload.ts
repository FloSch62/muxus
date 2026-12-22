import { ApiError, apiFetch } from './api/http.js';
import { uploadRawWithProgress } from './api/transfers.js';
import { joinRemotePath } from './sftp-panel-state.js';
import { confirmAction } from './state/dialogs.js';
import type { TransferProgressState } from './transfer-progress.js';
import { eachInTurn, goesBesideOthers, pathsLikeEarlierOnes, TransferMeter } from './transfer-queue.js';

// Files and folders dropped or picked for upload, and the upload itself. The
// file browser and a drop onto an SSH terminal both go through here, so both
// create folders, report progress and ask before replacing a file alike.

export interface DroppedFile {
  file: File;
  /** Path below the upload directory, with `/` separators. */
  relativePath: string;
}

export interface DropPayload {
  files: DroppedFile[];
  /** Folders to create, even when empty. */
  directories: string[];
}

export type UploadProgress = TransferProgressState & {
  direction: 'upload';
  fileIndex: number;
  fileCount: number;
};

export interface UploadResult {
  uploaded: number;
  directories: number;
}

export interface UploadDeps {
  mkdir: (connId: string, path: string, signal: AbortSignal) => Promise<unknown>;
  upload: typeof uploadRawWithProgress;
  confirm: typeof confirmAction;
}

interface WebkitFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file(success: (file: File) => void, error?: (error: DOMException) => void): void;
  createReader(): {
    readEntries(success: (entries: WebkitFileEntry[]) => void, error?: (error: DOMException) => void): void;
  };
}

export { joinRemotePath };

export function cleanRelativePath(value: string): string {
  return value
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

async function readDirectory(reader: ReturnType<WebkitFileEntry['createReader']>): Promise<WebkitFileEntry[]> {
  const result: WebkitFileEntry[] = [];
  while (true) {
    const batch = await new Promise<WebkitFileEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return result;
    result.push(...batch);
  }
}

/**
 * Read the files and folders of a drop. Call it from the drop handler itself:
 * the items are only readable until the event returns, and the entries are
 * taken before the first await.
 */
export async function collectDrop(items: DataTransferItem[]): Promise<DropPayload> {
  const payload: DropPayload = { files: [], directories: [] };
  const entries: WebkitFileEntry[] = [];
  for (const item of items) {
    const getter = (item as unknown as { webkitGetAsEntry?: () => WebkitFileEntry | null }).webkitGetAsEntry;
    const entry = getter?.call(item);
    if (entry) entries.push(entry);
  }

  const visit = async (entry: WebkitFileEntry, parent: string): Promise<void> => {
    const relativePath = cleanRelativePath(parent ? `${parent}/${entry.name}` : entry.name);
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
      payload.files.push({ file, relativePath });
      return;
    }
    if (!entry.isDirectory) return;
    payload.directories.push(relativePath);
    const children = await readDirectory(entry.createReader());
    await Promise.all(children.map((child) => visit(child, relativePath)));
  };

  if (entries.length > 0) {
    await Promise.all(entries.map((entry) => visit(entry, '')));
    return payload;
  }
  for (const item of items) {
    const file = item.getAsFile();
    if (file) payload.files.push({ file, relativePath: file.name });
  }
  return payload;
}

export function isEmptyPayload(payload: DropPayload): boolean {
  return payload.files.length === 0 && payload.directories.length === 0;
}

/** Smaller files are sent whole again: continuing them would save less than the checks cost. */
const MIN_RESUMABLE_UPLOAD_BYTES = 1024 * 1024;
const FINGERPRINT_WINDOW_BYTES = 64 * 1024;
const FINGERPRINT_SPACING_BYTES = 1024 * 1024;
/** Bounds what is read to 16 MiB; larger files get their windows further apart. */
const MAX_FINGERPRINT_WINDOWS = 256;

/**
 * SHA-256 of 64 KiB windows spread evenly over `file`, from its first to its last
 * bytes, at most 1 MiB apart. With its size and time, it tells the server which
 * interrupted upload is this file's, without reading the whole file first.
 */
export async function uploadFingerprint(file: Blob): Promise<string> {
  const span = Math.max(0, file.size - FINGERPRINT_WINDOW_BYTES);
  const gaps = Math.min(MAX_FINGERPRINT_WINDOWS - 1, Math.ceil(span / FINGERPRINT_SPACING_BYTES));
  const windows = Array.from({ length: gaps + 1 }, (_, index) => {
    const start = gaps === 0 ? 0 : Math.round((index * span) / gaps);
    return file.slice(start, start + FINGERPRINT_WINDOW_BYTES);
  });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await new Blob(windows).arrayBuffer()));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const defaultUploadDeps: UploadDeps = {
  mkdir: (connId, path, signal) =>
    apiFetch(`/api/sftp/${connId}/mkdir`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, recursive: true }),
      signal,
    }),
  upload: uploadRawWithProgress,
  confirm: confirmAction,
};

function isConflict(error: unknown, code: string): boolean {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.body?.code === code
  );
}

/**
 * Upload a drop into `directory` on the connection: folders first, shallowest
 * first, then the files, small ones a few at a time. A file that already exists
 * is replaced only once the user confirms; a declined one is skipped. Progress
 * ends in a `complete` state.
 */
export async function uploadToRemote(
  connId: string,
  directory: string,
  payload: DropPayload,
  options: {
    signal: AbortSignal;
    onProgress: (progress: UploadProgress) => void;
    deps?: UploadDeps;
    /** Where the files arrive, for the question before one is replaced. */
    where?: string;
  },
): Promise<UploadResult> {
  const { signal, onProgress } = options;
  const deps = options.deps ?? defaultUploadDeps;
  const fileCount = payload.files.length;
  const parentDirectories = payload.files
    .map(({ relativePath }) => cleanRelativePath(relativePath).split('/').slice(0, -1).join('/'))
    .filter(Boolean);
  const directories = [...new Set([...payload.directories, ...parentDirectories])]
    .filter(Boolean)
    .sort((a, b) => a.split('/').length - b.split('/').length);
  const totalBytes = payload.files.reduce((sum, item) => sum + item.file.size, 0);
  let uploaded = 0;
  let last: UploadProgress = {
    direction: 'upload',
    name: directories[0] ?? payload.files[0]?.relativePath ?? 'Preparing upload',
    loaded: 0,
    total: totalBytes || undefined,
    bytesPerSecond: 0,
    phase: 'preparing',
    fileIndex: 0,
    fileCount,
  };
  const report = (patch: Partial<UploadProgress>) => {
    last = { ...last, ...patch };
    onProgress(last);
  };
  report({});

  await eachInTurn(
    directories,
    async (relative) => {
      report({ name: relative, loaded: 0, bytesPerSecond: 0, phase: 'preparing' });
      await deps.mkdir(connId, joinRemotePath(directory, relative), signal);
    },
    { signal },
  );

  const meter = new TransferMeter(totalBytes, report);
  const relativePath = (item: DroppedFile) => cleanRelativePath(item.relativePath || item.file.name);
  const alike = pathsLikeEarlierOnes(payload.files.map(relativePath));
  const send = async (item: DroppedFile, index: number, overwrite: boolean) => {
    const relative = relativePath(item);
    const destination = joinRemotePath(directory, relative);
    // What identifies the file lets the server continue an upload of it that a lost connection cut short.
    const source = item.file.size >= MIN_RESUMABLE_UPLOAD_BYTES
      ? `&size=${item.file.size}&lastModified=${item.file.lastModified}&fingerprint=${await uploadFingerprint(item.file)}`
      : '';
    // A cancel while the file was read for its fingerprint must stop the request too.
    signal.throwIfAborted();
    const progress = meter.start(relative, index + 1, item.file.size);
    const request = (resumable: boolean) =>
      deps.upload(
        `/api/sftp/${connId}/upload?path=${encodeURIComponent(destination)}${resumable ? source : ''}${overwrite ? '&overwrite=true' : ''}`,
        item.file,
        {
          signal,
          onProgress: progress.progress,
          onUploadComplete: () => progress.finalizing(item.file.size),
        },
      );
    try {
      // What the server kept of an interrupted upload may not be this file's; then it goes whole, as a new upload.
      await request(true).catch((error: unknown) => {
        if (!isConflict(error, 'SFTP_UPLOAD_MISMATCH')) throw error;
        signal.throwIfAborted();
        return request(false);
      });
    } catch (error) {
      progress.end();
      throw error;
    }
    progress.end(item.file.size);
    uploaded++;
  };
  await eachInTurn(payload.files, (item, index) => send(item, index, false), {
    signal,
    beside: (item) => goesBesideOthers(item.file.size) && !alike.has(relativePath(item)),
    answer: async (item, index, uploadError) => {
      if (!isConflict(uploadError, 'SFTP_DESTINATION_EXISTS')) return false;
      const replace = await deps.confirm({
        title: 'Replace the existing file?',
        description: `${relativePath(item)} already exists on ${options.where ?? 'the remote host'}.`,
        confirmLabel: 'Replace',
        destructive: true,
      });
      if (replace) {
        // A cancel while the question was open must stop the next request too.
        signal.throwIfAborted();
        await send(item, index, true);
      } else {
        meter.completed += item.file.size;
      }
      return true;
    },
  });

  report({
    name: payload.files.at(-1)?.relativePath ?? directories.at(-1) ?? 'Upload',
    loaded: totalBytes,
    total: totalBytes || undefined,
    bytesPerSecond: 0,
    phase: 'complete',
    fileIndex: fileCount,
  });
  return { uploaded, directories: directories.length };
}

/** The toast after an upload, e.g. "Uploaded 3 files" or "Uploaded 1 file to /srv/app". */
export function uploadSummary({ uploaded, directories }: UploadResult, directory?: string): string {
  if (uploaded > 0) {
    return `Uploaded ${uploaded === 1 ? '1 file' : `${uploaded} files`}${directory ? ` to ${directory}` : ''}`;
  }
  if (directories > 0) {
    return `Created ${directories === 1 ? '1 folder' : `${directories} folders`}${directory ? ` in ${directory}` : ''}`;
  }
  return 'Nothing was uploaded';
}
