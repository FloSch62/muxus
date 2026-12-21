import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { localNativePath, type LocalOpenTarget } from '@muxus/shared';
import { apiFetch } from '../../api/http.js';
import { useAppInfo } from '../../api/queries.js';
import { downloadMtimeMs, type DownloadOptions } from '../../api/transfers.js';
import { openDownloadedFile, openLocalFile } from '../../local-open.js';
import { copyBetween, copyRefusal, copySummary, isLocalSide, type CopySide } from '../../sftp-copy.js';
import {
  downloadFromRemote,
  downloadResume,
  downloadSingleFile,
  downloadSummary,
  forgetInterruptedDownload,
  pickDownloadFolder,
} from '../../sftp-download.js';
import { sftpEntryCount } from '../../sftp-selection.js';
import {
  cleanRelativePath,
  isEmptyPayload,
  joinRemotePath as joinPath,
  uploadSummary,
  uploadToRemote,
  type DropPayload,
} from '../../sftp-upload.js';
import { rowParentPath, type FileRow } from '../../sftp-view.js';
import { confirmAction, promptForText } from '../../state/dialogs.js';
import { startFileTransfer, terminalSlot, useFileTransfersStore, type FileTransferRun } from '../../state/file-transfers.js';
import { useLocalCopiesStore } from '../../state/local-copies.js';
import { showErrorToast, showToast } from '../../state/toast.js';
import { reportStoppedTransfer, type TransferProgressState } from '../../transfer-progress.js';
import { useOpenWith } from '../OpenWithDialog.js';
import { type FileTarget, deletionRoots } from './file-targets.js';

export function useFileOperations({
  connId,
  label,
  transferSlot,
  currentPath,
  shown,
  terminalUploads,
  clearSelection,
}: {
  connId: string;
  label: string;
  transferSlot: string;
  currentPath: string;
  shown: boolean;
  terminalUploads: boolean;
  clearSelection: () => void;
}) {
  const local = isLocalSide(connId);
  /** How messages name this side. */
  const where = local ? 'this computer' : label;
  const [working, setWorking] = useState(false);
  // A transfer goes on without the pane, as when another tab's files take its place.
  const transfer = useFileTransfersStore((state) => state.transfers[transferSlot]);
  // A finished transfer only lingers on screen.
  const busy = working || (transfer !== undefined && transfer.phase !== 'complete');
  const queryClient = useQueryClient();
  const windowsFiles = useAppInfo().data?.platform === 'win32';
  // On screen the pane shows its transfers; otherwise a corner of the window does.
  useEffect(
    () => (shown ? useFileTransfersStore.getState().attach(transferSlot) : undefined),
    [shown, transferSlot],
  );
  const droppedSlot = terminalUploads && !local ? terminalSlot(connId) : undefined;
  const terminalUpload = useFileTransfersStore((state) => (droppedSlot ? state.transfers[droppedSlot] : undefined));
  useEffect(
    () => (shown && droppedSlot ? useFileTransfersStore.getState().attach(droppedSlot) : undefined),
    [shown, droppedSlot],
  );

  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ['sftp-list', connId] }),
    [connId, queryClient],
  );
  const desktop = local ? window.muxusDesktop : undefined;
  const reveal = desktop ? (file: string) => desktop.showItemInFolder(file) : undefined;

  /** A transfer holds both connections when copying from another pane. */
  const runTransfer = async (
    initial: Pick<TransferProgressState, 'direction' | 'name' | 'total' | 'fileIndex' | 'fileCount'>,
    messages: { cancelled: string; connectionLost: string },
    run: (task: FileTransferRun) => Promise<boolean>,
    others: readonly string[] = [],
  ) => {
    const task = startFileTransfer(
      transferSlot,
      { ...initial, host: where, loaded: 0, bytesPerSecond: 0, phase: 'preparing' },
      [connId, ...others],
    );
    let done = false;
    try {
      done = await run(task);
    } catch (error) {
      reportStoppedTransfer(error, task.signal, messages);
    } finally {
      task.end(done);
    }
  };

  const waitYourTurn = () => showToast('warning', 'Wait for the current file operation to finish.');

  /** Track a download to a picked file or to a local program's working copy. */
  const fetchFile = (
    { entry, path: file }: FileTarget,
    transferFile: (url: string, options: DownloadOptions) => Promise<boolean>,
  ) => {
    if (busy) {
      waitYourTurn();
      return;
    }
    const shape = { direction: 'download' as const, name: entry.name, fileIndex: 1, fileCount: 1 };
    void runTransfer(
      { ...shape, total: entry.size },
      {
        cancelled: `Cancelled download of ${entry.name}`,
        connectionLost: `Download of ${entry.name} stopped: connection lost`,
      },
      async (task) => {
        const resume = downloadResume(file, task.signal);
        let loaded = 0;
        const show = (phase: 'finalizing' | 'complete') =>
          task.show({ ...shape, loaded, total: loaded, bytesPerSecond: 0, phase });
        try {
          const saved = await transferFile(`/api/sftp/${connId}/download?path=${encodeURIComponent(file)}`, {
            signal: task.signal,
            resume,
            onProgress: (progress) => {
              loaded = progress.loaded;
              task.show({ ...shape, ...progress, phase: 'transferring' });
            },
            onFinalizing: () => show('finalizing'),
          });
          if (!saved) return false;
          forgetInterruptedDownload(file);
          show('complete');
          return true;
        } finally {
          resume.release();
        }
      },
    );
  };

  const download = (target: FileTarget) =>
    fetchFile(target, async (url, options) => {
      const saved = await downloadSingleFile(url, target.entry.name, options);
      if (saved) showToast('success', `Downloaded ${target.entry.name}`);
      return saved;
    });

  /**
   * Several files, or folders with everything in them: into one folder picked
   * up front where the page can write to one, so the desktop app does not ask
   * where to save each file, and otherwise one by one to the browser's
   * downloads.
   */
  const downloadFiles = (targets: readonly FileTarget[]) => {
    const [first] = targets;
    if (!first) return;
    if (targets.length === 1 && first.entry.type === 'file') {
      download(first);
      return;
    }
    if (busy) {
      waitYourTurn();
      return;
    }
    void (async () => {
      let folder: FileSystemDirectoryHandle | null | undefined;
      try {
        folder = await pickDownloadFolder();
      } catch (pickError) {
        showErrorToast(pickError);
        return;
      }
      if (folder === null) return;
      await runTransfer(
        { direction: 'download', name: first.entry.name },
        { cancelled: 'Download cancelled', connectionLost: 'Download stopped: connection lost' },
        async (task) => {
          const result = await downloadFromRemote(connId, targets, folder, {
            signal: task.signal,
            onProgress: task.show,
          });
          if (!result) return false;
          if (result.cancelled) {
            showToast('info', downloadSummary(result, folder?.name));
            return false;
          }
          showToast(
            result.skipped.length > 0 ? 'warning' : 'success',
            downloadSummary(result, folder?.name),
            result.skipped.join('\n') || undefined,
          );
          return true;
        },
      );
    })();
  };

  // This computer's files open where they are. A remote file is copied here
  // first, and saves in the program are offered for upload back to the file
  // (LocalCopySync).
  const openLocally = (target: FileTarget, program: LocalOpenTarget) => {
    if (local) {
      const native = localNativePath(target.path, windowsFiles);
      if (native) void openLocalFile(native, program).catch(showErrorToast);
      return;
    }
    fetchFile(target, async (url, options) => {
      let remoteMtimeMs: number | undefined;
      const onHeaders = (headers: Headers) => {
        remoteMtimeMs = downloadMtimeMs(headers);
      };
      const id = await openDownloadedFile(target.entry.name, { url, options: { ...options, onHeaders } }, program);
      useLocalCopiesStore.getState().track({
        id,
        connId,
        remotePath: target.path,
        name: target.entry.name,
        host: label,
        ...(remoteMtimeMs === undefined ? {} : { remoteMtimeMs }),
        autoUpload: false,
      });
      return true;
    });
  };

  const openWith = useOpenWith<FileTarget>(local ? 'local' : 'remote', openLocally);

  /** Files from outside the window, into `directory`. */
  const upload = (payload: DropPayload, directory: string) => {
    if (busy || isEmptyPayload(payload)) return;
    const direction = local ? 'copy' : 'upload';
    void runTransfer(
      { direction, name: payload.files[0]?.relativePath ?? payload.directories[0] ?? 'Upload' },
      {
        cancelled: local ? 'Copy cancelled' : 'Upload cancelled',
        connectionLost: 'Upload stopped: connection lost',
      },
      async (task) => {
        const result = await uploadToRemote(connId, directory, payload, {
          signal: task.signal,
          onProgress: (progress) => task.show({ ...progress, direction }),
          where,
        });
        const summary = uploadSummary(result);
        showToast('success', local ? summary.replace(/^Uploaded/, 'Copied') : summary);
        refresh();
        return true;
      },
    );
  };

  /** Entries of the other side, into `directory`. */
  const receive = (from: CopySide, targets: readonly FileTarget[], directory = currentPath) => {
    const [first] = targets;
    if (!first) return;
    if (busy) {
      waitYourTurn();
      return;
    }
    const to: CopySide = { connId, label: where };
    const refusal = copyRefusal(from, targets, to, directory);
    if (refusal) {
      showToast('warning', refusal);
      return;
    }
    void runTransfer(
      { direction: 'copy', name: first.entry.name },
      { cancelled: 'Copy cancelled', connectionLost: 'Copy stopped: connection lost' },
      async (task) => {
        const result = await copyBetween(from, targets, to, directory, {
          signal: task.signal,
          onProgress: task.show,
        }).finally(refresh);
        showToast(
          result.cancelled ? 'info' : result.skipped.length > 0 ? 'warning' : 'success',
          copySummary(result, where),
          result.skipped.join('\n') || undefined,
        );
        return !result.cancelled;
      },
      [from.connId],
    );
  };

  const run = (operation: () => Promise<unknown>) => {
    void (async () => {
      setWorking(true);
      try {
        await operation();
        refresh();
      } catch (operationError) {
        showErrorToast(operationError);
      } finally {
        setWorking(false);
      }
    })();
  };

  const post = (operation: 'mkdir' | 'rename' | 'delete', body: Record<string, string>) =>
    apiFetch(`/api/sftp/${connId}/${operation}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const validName = (value: string) =>
    cleanRelativePath(value) ? null : 'Enter a name without path separators.';

  const mkdir = () => {
    void promptForText({
      title: 'New folder',
      description: `Created in ${currentPath}`,
      label: 'Folder name',
      confirmLabel: 'Create',
      validate: validName,
    }).then((name) => {
      if (!name) return;
      run(() => post('mkdir', { path: joinPath(currentPath, cleanRelativePath(name)) }));
    });
  };

  const rename = (row: FileRow) => {
    void promptForText({
      title: `Rename ${row.entry.name}`,
      label: 'New name',
      initialValue: row.entry.name,
      confirmLabel: 'Rename',
      validate: validName,
    }).then((name) => {
      if (!name || name === row.entry.name) return;
      run(() => post('rename', { from: row.path, to: joinPath(rowParentPath(row), cleanRelativePath(name)) }));
    });
  };

  const remove = (targets: readonly FileRow[]) => {
    const [first] = targets;
    if (!first) return;
    const tops = deletionRoots(targets);
    const files = tops.map((row) => row.path);
    const folders = tops.some((row) => row.entry.type === 'dir');
    const from = local ? 'this computer, not moved to its trash' : 'the remote host';
    void confirmAction({
      title: tops.length === 1 ? `Delete ${tops[0]!.entry.name}?` : `Delete ${tops.length} items?`,
      description:
        tops.length > 1
          ? `${sftpEntryCount(tops.map((row) => row.entry))} are removed from ${from}${
              folders ? ', with everything inside the folders' : ''
            }. This cannot be undone.`
          : tops[0]!.entry.type === 'dir'
            ? `The folder and everything inside it is removed from ${from}. This cannot be undone.`
            : `The file is removed from ${from}. This cannot be undone.`,
      confirmLabel: 'Delete',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      clearSelection();
      // One at a time: the SFTP channel is shared, and a failure stops the rest.
      run(async () => {
        for (const file of files) {
          await post('delete', { path: file });
        }
      });
    });
  };

  return {
    busy, transfer, terminalUpload, refresh, openWith, openLocally, downloadFiles,
    upload, receive, waitYourTurn, mkdir, rename, remove, reveal, windowsFiles,
  };
}
