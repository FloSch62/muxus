import type { Terminal } from '@xterm/xterm';
import type { SerializeAddon } from '@xterm/addon-serialize';
import { usePrefsStore } from '../../state/prefs.js';
import {
  putTerminalSnapshot,
  serializeScrollback,
  snapshotBodyBytes,
  TERMINAL_SNAPSHOT_INTERVAL_MS,
  TERMINAL_SNAPSHOT_QUIET_MS,
  watchSnapshotChanges,
} from '../../terminal/scrollback-snapshots.js';
import { registerUnloadKeepalive } from '../../unload-keepalive.js';

/** Persist only changed scrollback, including the last edits before a reconnect or page unload. */
export function attachSnapshotWriter(tabId: string, term: Terminal, serialize: SerializeAddon) {
  let snapshotDirty = false;
  let snapshotRevision = 0;
  let snapshotSaving = false;
  let unloadQueuedRevision: number | undefined;
  // Persist recent output in the background so a later restore can replay it.
  // Keep the buffer dirty until the request succeeds: an unload that races
  // an ordinary fetch must still queue a keepalive copy.
  const persistSnapshot = () => {
    if (
      !snapshotDirty ||
      snapshotSaving ||
      !usePrefsStore.getState().restoreScrollback
    ) {
      return;
    }
    const data = serializeScrollback(serialize);
    if (data === undefined) return;
    const savedRevision = snapshotRevision;
    snapshotSaving = true;
    void putTerminalSnapshot(tabId, data).then((saved) => {
      snapshotSaving = false;
      if (saved && snapshotRevision === savedRevision) snapshotDirty = false;
    });
  };
  const snapshotTimer = setInterval(() => persistSnapshot(), TERMINAL_SNAPSHOT_INTERVAL_MS);
  // The interval alone would lose a command run seconds before the window
  // closes, so snapshot once output goes quiet as well.
  let quietSnapshotTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleQuietSnapshot = () => {
    if (quietSnapshotTimer !== undefined) clearTimeout(quietSnapshotTimer);
    quietSnapshotTimer = setTimeout(() => {
      quietSnapshotTimer = undefined;
      persistSnapshot();
    }, TERMINAL_SNAPSHOT_QUIET_MS);
  };
  const snapshotChanges = watchSnapshotChanges(term, () => {
    snapshotDirty = true;
    snapshotRevision += 1;
    scheduleQuietSnapshot();
  });
  const unregisterUnloadFlush = registerUnloadKeepalive(
    (maxBodyBytes) => {
      if (!snapshotDirty || !usePrefsStore.getState().restoreScrollback) return 0;
      if (unloadQueuedRevision === snapshotRevision) return 0;
      const data = serializeScrollback(serialize, { maxBodyBytes });
      if (data === undefined) return 0;
      const savedRevision = snapshotRevision;
      unloadQueuedRevision = savedRevision;
      void putTerminalSnapshot(tabId, data, { keepalive: true }).then((saved) => {
        if (saved && snapshotRevision === savedRevision) snapshotDirty = false;
        if (unloadQueuedRevision === savedRevision) unloadQueuedRevision = undefined;
      });
      return snapshotBodyBytes(data);
    },
    {
      priority: 0,
      isPending: () =>
        snapshotDirty &&
        usePrefsStore.getState().restoreScrollback &&
        unloadQueuedRevision !== snapshotRevision,
    },
  );

  return {
    output: () => snapshotChanges.output(),
    dispose() {
      clearInterval(snapshotTimer);
      if (quietSnapshotTimer !== undefined) clearTimeout(quietSnapshotTimer);
      snapshotChanges.dispose();
      unregisterUnloadFlush();
      // The buffer outlives this socket generation: a reconnect replays it in
      // place, and the stored copy keeps the tail output a restart would lose.
      if (usePrefsStore.getState().restoreScrollback) {
        const data = serializeScrollback(serialize);
        if (snapshotDirty && data !== undefined) {
          void putTerminalSnapshot(tabId, data);
        }
        return data ?? null;
      }
      return null;
    },
  };
}
