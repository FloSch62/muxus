import { create } from 'zustand';
import { LOCAL_FILES_CONNECTION } from '@muxus/shared';
import { holdConnection } from '../sftp-lease.js';
import { CONNECTION_LOST, TRANSFER_CANCELLED, type TransferProgressState } from '../transfer-progress.js';

/**
 * A file transfer under way. It belongs to the window and not to the file
 * browser it was started in, so it goes on while another tab's files are on
 * show, and whatever shows its slot next finds it again.
 */
export interface FileTransfer extends TransferProgressState {
  /** Distinguishes transfers so a finished one clears only itself. */
  id: number;
  /** Where it shows: {@link paneSlot} or {@link terminalSlot}. */
  slot: string;
  /** The far end's name, to say where the files go. */
  host?: string;
  cancel: () => void;
}

interface FileTransfersState {
  /** At most one transfer per slot, by slot. */
  transfers: Record<string, FileTransfer>;
  /** How many file browsers on screen show each slot. */
  shown: Record<string, number>;
  show: (transfer: FileTransfer) => void;
  clear: (slot: string, id: number) => void;
  /** A file browser that shows the slot came on screen; returns its removal. */
  attach: (slot: string) => () => void;
}

export const useFileTransfersStore = create<FileTransfersState>()((set) => ({
  transfers: {},
  shown: {},
  show: (transfer) => set((state) => ({ transfers: { ...state.transfers, [transfer.slot]: transfer } })),
  clear: (slot, id) =>
    set((state) => {
      if (state.transfers[slot]?.id !== id) return state;
      const transfers = { ...state.transfers };
      delete transfers[slot];
      return { transfers };
    }),
  attach: (slot) => {
    set((state) => ({ shown: { ...state.shown, [slot]: (state.shown[slot] ?? 0) + 1 } }));
    let attached = true;
    return () => {
      if (!attached) return;
      attached = false;
      set((state) => {
        const shown = { ...state.shown };
        const count = (shown[slot] ?? 1) - 1;
        if (count > 0) shown[slot] = count;
        else delete shown[slot];
        return { shown };
      });
    };
  },
}));

/**
 * The slot of what a pane of the file browser transfers: the pane that shows
 * a session's files, or the second side beside it. Panes come and go with the
 * tab in front, and the next one on the same files takes the slot over.
 */
export function paneSlot(connId: string, side: 'session' | 'beside'): string {
  return `${side}:${connId}`;
}

/** The slot of files dropped onto a terminal, which every file browser of its connection shows. */
export function terminalSlot(connId: string): string {
  return `terminal:${connId}`;
}

/** A transfer as the code carrying it out holds it. */
export interface FileTransferRun {
  /** Aborted with {@link TRANSFER_CANCELLED} by Cancel, with {@link CONNECTION_LOST} when a connection goes. */
  signal: AbortSignal;
  /** Show how far it is. Once it is stopping, that stays on screen until it has stopped. */
  show: (progress: TransferProgressState) => void;
  /** It is over. Finished, it stays on screen for a moment as complete. */
  end: (finished: boolean) => void;
}

let nextTransferId = 1;

/**
 * Start a transfer in `slot`. Until it ends it holds on to the connections it
 * uses, so closing their tabs does not cut it short, and it stops when one of
 * them is lost.
 */
export function startFileTransfer(
  slot: string,
  first: TransferProgressState & { host?: string },
  connIds: readonly string[],
  { hold = holdConnection, settleMs = 1_200 }: { hold?: typeof holdConnection; settleMs?: number } = {},
): FileTransferRun {
  const id = nextTransferId++;
  const controller = new AbortController();
  const store = () => useFileTransfersStore.getState();
  const { host } = first;
  const put = (progress: TransferProgressState) =>
    store().show({
      ...progress,
      id,
      slot,
      ...(host === undefined ? {} : { host }),
      cancel: () => {
        const shown = store().transfers[slot];
        if (shown?.id !== id || controller.signal.aborted) return;
        store().show({ ...shown, phase: 'cancelling', bytesPerSecond: 0 });
        controller.abort(TRANSFER_CANCELLED);
      },
    });
  put(first);
  // This computer's files need no connection.
  const remote = [...new Set(connIds)].filter((connId) => connId !== LOCAL_FILES_CONNECTION);
  const releases = remote.map((connId) => hold(connId, () => controller.abort(CONNECTION_LOST)));
  return {
    signal: controller.signal,
    show: (progress) => {
      // A slot shows one transfer: what took it over is not written over.
      if (!controller.signal.aborted && store().transfers[slot]?.id === id) put(progress);
    },
    end: (finished) => {
      for (const release of releases) release();
      if (finished) setTimeout(() => store().clear(slot, id), settleMs);
      else store().clear(slot, id);
    },
  };
}
