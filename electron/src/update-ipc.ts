import path from 'node:path';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import electronUpdater from 'electron-updater';
import { checkUpdateManifest } from '@muxus/server';
import type { DesktopUpdateState, UpdateCheckResult } from '@muxus/shared';
import {
  checkStoreUpdate,
  isStoreDistribution,
  storePageUrl,
  type DistributionMetadata,
} from './store-updates.js';
import { DesktopUpdater, updateDisabledReason } from './updater.js';
import { StoreUpdater } from './store-updater.js';
import { createStoreBridge } from './store-bridge.js';
import { managedWindows, isManagedWindowSender } from './managed-windows.js';

async function checkForUpdate(distributionMetadata: DistributionMetadata, force = false): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const storeResult = await checkStoreUpdate(distributionMetadata, process.windowsStore === true, currentVersion, force, (url) => shell.openExternal(url));
  return storeResult ?? checkUpdateManifest(currentVersion, force);
}

export function registerUpdateHandlers(
  distributionMetadata: DistributionMetadata,
  { primary, persist, mayLeave, quit }: {
    primary: () => BrowserWindow | undefined;
    persist: () => void;
    /** Whether every window may close, which the person is asked where a file has unsaved edits. */
    mayLeave: () => Promise<boolean>;
    /** Quit without asking that again. */
    quit: () => void;
  },
) {
  let desktopUpdater: DesktopUpdater | StoreUpdater | undefined;
  let updateCheck: Promise<UpdateCheckResult> | undefined;
  let quittingForUpdate = false;

  ipcMain.handle('muxus:check-for-update', async (event, options?: { force?: unknown }): Promise<UpdateCheckResult> => {
    if (!isManagedWindowSender(event)) {
      return { available: false, currentVersion: app.getVersion(), reason: 'invalid-sender' };
    }
    if (options?.force === true) updateCheck = checkForUpdate(distributionMetadata, true);
    updateCheck ??= checkForUpdate(distributionMetadata);
    return updateCheck;
  });

  // In-app updates (electron-updater, or Microsoft Store for Store packages).
  ipcMain.handle('muxus:update:state', (event) =>
    isManagedWindowSender(event) ? desktopUpdater?.getState() : undefined,
  );
  ipcMain.handle('muxus:update:check', (event) =>
    isManagedWindowSender(event) ? desktopUpdater?.check() : undefined,
  );
  ipcMain.handle('muxus:update:open-store', async (event) => {
    if (isManagedWindowSender(event) && desktopUpdater instanceof StoreUpdater) {
      await shell.openExternal(storePageUrl(distributionMetadata));
    }
  });
  ipcMain.handle('muxus:update:download', (event) =>
    isManagedWindowSender(event) && desktopUpdater instanceof DesktopUpdater ? desktopUpdater.download() : undefined,
  );
  // Undefined when the person kept an edited file instead: nothing went wrong then.
  ipcMain.handle('muxus:update:install', async (event): Promise<boolean | undefined> => {
    if (!isManagedWindowSender(event)) return false;
    if (!(await mayLeave())) return undefined;
    return desktopUpdater?.requestInstall() === true;
  });
  // Background checks follow the renderer's "Notify me" preference.
  ipcMain.on('muxus:update:automatic-checks', (event, enabled: unknown) => {
    if (isManagedWindowSender(event) && typeof enabled === 'boolean') desktopUpdater?.setAutomaticChecks(enabled);
  });

  function createDesktopUpdater(): DesktopUpdater | StoreUpdater {
    const store = isStoreDistribution(distributionMetadata, process.windowsStore === true);
    const reason = updateDisabledReason({
      packaged: app.isPackaged,
      platform: process.platform,
      store,
      appImage: !!process.env.APPIMAGE,
    });
    const broadcast = (state: DesktopUpdateState) => {
      for (const win of managedWindows) {
        if (!win.isDestroyed()) win.webContents.send('muxus:update:changed', state);
      }
    };
    if (reason === 'store' && process.platform === 'win32') {
      return new StoreUpdater({
        version: app.getVersion(),
        broadcast,
        bridge: createStoreBridge(path.join(process.resourcesPath, 'store-updater', 'muxus-store-updater.exe'), () => {
          const focused = BrowserWindow.getFocusedWindow();
          const owner = focused && managedWindows.has(focused) ? focused : primary();
          if (!owner || owner.isDestroyed()) throw new Error('A Muxus window is required to contact Microsoft Store.');
          return owner.getNativeWindowHandle();
        }),
        beforeInstall: () => {
          // Windows can terminate the package during installation. Persist the
          // current state before handing control to its update/consent UI.
          persist();
        },
      });
    }
    return new DesktopUpdater({
      version: app.getVersion(),
      reason,
      broadcast,
      updater: reason ? undefined : electronUpdater.autoUpdater,
      prepareInstall: () => {
        quittingForUpdate = true;
        quit();
      },
      recoverInstall: () => {
        app.relaunch();
        app.exit(0);
      },
    });
  }

  return {
    start() { desktopUpdater = createDesktopUpdater(); },
    stop() { desktopUpdater?.stop(); },
    finishInstall() {
      if (!quittingForUpdate) return false;
      quittingForUpdate = false;
      return desktopUpdater instanceof DesktopUpdater && desktopUpdater.finishInstall();
    },
  };
}
