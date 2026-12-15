import type { LocalOpenApplication, LocalOpenTarget } from '@muxus/shared';
import { downloadToStreamWithProgress, type DownloadOptions } from './api/transfers.js';

type DesktopBridge = NonNullable<Window['muxusDesktop']>;

export type LocalCopyBridge = Required<
  Pick<DesktopBridge, 'beginLocalCopy' | 'writeLocalCopy' | 'cancelLocalCopy' | 'openLocalCopy'>
>;

/** How "Open with…" picks the program on this platform. */
export type OpenWithChooser =
  /** Windows' own "How do you want to open this file?" dialog. */
  | 'system'
  /** The native file picker, starting in Applications (macOS). */
  | 'program-picker'
  /** Muxus' list of installed programs (Linux). */
  | 'application-list';

// Electron IPC messages have a size ceiling; large files cross in slices.
const LOCAL_COPY_CHUNK_BYTES = 8 * 1024 * 1024;

/** `chunk` in pieces small enough to send to the desktop app. */
export function* desktopSlices(chunk: Uint8Array): Generator<Uint8Array> {
  for (let offset = 0; offset < chunk.byteLength; offset += LOCAL_COPY_CHUNK_BYTES) {
    // IPC can serialize the entire backing buffer of a subarray.
    yield chunk.buffer.byteLength > LOCAL_COPY_CHUNK_BYTES
      ? chunk.slice(offset, offset + LOCAL_COPY_CHUNK_BYTES)
      : chunk;
  }
}

function localCopyBridge(desktop = window.muxusDesktop): LocalCopyBridge | undefined {
  if (
    !desktop?.beginLocalCopy ||
    !desktop.writeLocalCopy ||
    !desktop.cancelLocalCopy ||
    !desktop.openLocalCopy
  ) {
    return undefined;
  }
  return desktop as LocalCopyBridge;
}

/**
 * Whose files a program is asked to open: a remote file is copied to this
 * computer first, one of this computer's is opened where it is.
 */
export type OpenedFiles = 'remote' | 'local';

/** Remote files can be opened with local programs only in the desktop app. */
export function canOpenLocally(desktop = window.muxusDesktop): boolean {
  return localCopyBridge(desktop) !== undefined;
}

/** This computer's files open in their own programs only from the desktop app. */
export function canOpenLocalFiles(desktop = window.muxusDesktop): boolean {
  return desktop?.openLocalFile !== undefined;
}

export function openWithChooser(
  desktop = window.muxusDesktop,
  files: OpenedFiles = 'remote',
): OpenWithChooser | undefined {
  if (!desktop || !(files === 'local' ? canOpenLocalFiles(desktop) : canOpenLocally(desktop))) {
    return undefined;
  }
  if (desktop.platform === 'win32') return 'system';
  if (!desktop.chooseLocalProgram) return undefined;
  if (desktop.platform === 'darwin') return 'program-picker';
  return desktop.listLocalApplications ? 'application-list' : undefined;
}

/**
 * Pick a program with the native file picker. Resolves undefined when the
 * picker is cancelled and rejects when the picked file cannot be used.
 */
export async function chooseLocalProgram(
  desktop = window.muxusDesktop,
): Promise<LocalOpenApplication | undefined> {
  const choice = await desktop?.chooseLocalProgram?.();
  if (!choice) return undefined;
  if ('message' in choice) throw new Error(choice.message);
  return choice.application;
}

/** Stream a remote file to the desktop app, or reuse the bytes of an existing preview. */
export async function openDownloadedFile(
  name: string,
  source: Blob | { url: string; options: DownloadOptions },
  target: LocalOpenTarget,
  bridge = localCopyBridge(),
): Promise<string> {
  if (!bridge) throw new Error('Opening files with local programs needs the Muxus desktop app.');
  const id = await bridge.beginLocalCopy(name);
  if (!id) throw new Error(`Could not create a local copy of ${name}.`);
  const write = async (chunk: Uint8Array) => {
    for (const part of desktopSlices(chunk)) {
      if (!(await bridge.writeLocalCopy(id, part))) {
        throw new Error(`Could not write the local copy of ${name}.`);
      }
    }
  };
  try {
    if (source instanceof Blob) {
      for (let offset = 0; offset < source.size; offset += LOCAL_COPY_CHUNK_BYTES) {
        const slice = source.slice(offset, offset + LOCAL_COPY_CHUNK_BYTES);
        await write(new Uint8Array(await slice.arrayBuffer()));
      }
    } else {
      await downloadToStreamWithProgress(source.url, async () => new WritableStream({ write }), source.options);
    }
  } catch (error) {
    void bridge.cancelLocalCopy(id).catch(() => undefined);
    throw error;
  }
  const result = await bridge.openLocalCopy(id, target);
  if (!result.ok) throw new Error(`Could not open ${name}: ${result.message}`);
  return id;
}

/** Open a file of this computer with a program, where it is. */
export async function openLocalFile(
  file: string,
  target: LocalOpenTarget,
  desktop = window.muxusDesktop,
): Promise<void> {
  if (!desktop?.openLocalFile) {
    throw new Error('Opening files with local programs needs the Muxus desktop app.');
  }
  const result = await desktop.openLocalFile(file, target);
  if (!result.ok) throw new Error(result.message);
}
