import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, ipcMain, type WebContents } from 'electron';
import { readClientState, withInstalledFolderStyles } from './client-state.js';
import { managedWindows, isManagedWindowSender } from './managed-windows.js';

const clientStateFile = (directory = app.getPath('userData')) => path.join(directory, 'client-state.json');

let clientStateCache: Record<string, string> | undefined;

function loadClientState(): Record<string, string> {
  return clientStateCache ??= readClientState(clientStateFile());
}

function saveClientState(state: Record<string, string>): void {
  const file = clientStateFile();
  const tmp = `${file}.tmp`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  clientStateCache = state;
}

// Steady-state writes are fire-and-forget so the renderer never blocks on
// persistence; bursts (fast clicking flips several stores at once) coalesce
// into one disk write.
const STATE_FLUSH_MS = 150;
const STATE_RETRY_MS = 5_000;
let stateFlushTimer: NodeJS.Timeout | undefined;
let pendingClientState: Record<string, string> | undefined;

function scheduleClientStateFlush(state: Record<string, string>, delay = STATE_FLUSH_MS): void {
  pendingClientState = state;
  clientStateCache = state;
  stateFlushTimer ??= setTimeout(() => {
    stateFlushTimer = undefined;
    flushClientState();
  }, delay);
}

export function flushClientState(): void {
  if (stateFlushTimer !== undefined) {
    clearTimeout(stateFlushTimer);
    stateFlushTimer = undefined;
  }
  const state = pendingClientState;
  if (!state) return;
  try {
    saveClientState(state);
    pendingClientState = undefined;
  } catch {
    // Disk write failed (full disk, permissions …): keep the state pending
    // and retry with backoff, and tell the renderer so it can mirror the
    // snapshot into browser storage as a fallback.
    for (const win of managedWindows) {
      win.webContents.send('muxus:state:write-failed');
    }
    scheduleClientStateFlush(state, STATE_RETRY_MS);
  }
}

/**
 * Every window keeps a snapshot of the client state. Tell the others what one
 * of them saved, so a preference changed in one window (the settings window,
 * most often) applies in all of them and none writes a stale copy back.
 */
function broadcastClientStateChange(sender: WebContents, name: string, value: string | null): void {
  for (const win of managedWindows) {
    if (win.isDestroyed() || win.webContents.id === sender.id) continue;
    win.webContents.send('muxus:state:changed', name, value);
  }
}

export function importInstalledFolderStyles(directory: string): void {
  clientStateCache = withInstalledFolderStyles(loadClientState(), readClientState(clientStateFile(directory)));
}

export function registerClientStateHandlers(): void {
  // One sync call, at preload time only: the boot snapshot the bridge serves
  // getItem from. A sync handler must set returnValue on every path — a missed
  // reply parks the renderer main thread forever.
  ipcMain.on('muxus:state:get-all', (event) => {
    try {
      event.returnValue = isManagedWindowSender(event) ? { ...loadClientState() } : {};
    } catch {
      event.returnValue = {};
    }
  });

  ipcMain.on('muxus:state:set-item', (event, name: unknown, value: unknown) => {
    if (!isManagedWindowSender(event) || typeof name !== 'string' || typeof value !== 'string') return;
    scheduleClientStateFlush({ ...loadClientState(), [name]: value });
    broadcastClientStateChange(event.sender, name, value);
  });

  ipcMain.on('muxus:state:remove-item', (event, name: unknown) => {
    if (!isManagedWindowSender(event) || typeof name !== 'string') return;
    const next = { ...loadClientState() };
    delete next[name];
    scheduleClientStateFlush(next);
    broadcastClientStateChange(event.sender, name, null);
  });
}
