import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { app, dialog, type IpcMainInvokeEvent, ipcMain, shell } from 'electron';
import type { MobaXtermSessionSource } from '@muxus/shared';
import { readLocalMobaXtermSessions } from './mobaxterm.js';
import { senderWindow, isManagedWindowSender } from './managed-windows.js';

function pickFile(event: IpcMainInvokeEvent, options: Electron.OpenDialogOptions) {
  const win = senderWindow(event);
  if (!win) return undefined;
  return dialog.showOpenDialog(win, {
    properties: ['openFile', 'showHiddenFiles'],
    defaultPath: app.getPath('home'),
    ...options,
  }).then((result) => result.canceled ? undefined : result.filePaths[0]);
}

const passwordFiles = {
  database: {
    title: 'Choose KeePass database',
    buttonLabel: 'Use database',
    filters: [
      { name: 'KeePass databases', extensions: ['kdbx'] },
      { name: 'All files', extensions: ['*'] },
    ],
  },
  'key-file': { title: 'Choose KeePass key file', buttonLabel: 'Use key file' },
  store: {
    title: 'Choose password store folder',
    buttonLabel: 'Use folder',
    properties: ['openDirectory', 'showHiddenFiles'],
  },
} satisfies Record<string, Electron.OpenDialogOptions>;

const CERTIFICATE_FILE_TITLES: Record<string, string> = {
  ca: 'Choose CA certificate',
  cert: 'Choose client certificate',
  key: 'Choose client key',
};

export function registerDesktopDialogs(): void {
  ipcMain.handle('muxus:select-private-key', (event) => pickFile(event, {
    title: 'Choose SSH private key',
    defaultPath: path.join(app.getPath('home'), '.ssh'),
    buttonLabel: 'Use key',
  }));

  ipcMain.handle('muxus:select-password-manager-file', (event, target: unknown) => {
    if (typeof target !== 'string' || !Object.hasOwn(passwordFiles, target)) return undefined;
    return pickFile(event, passwordFiles[target as keyof typeof passwordFiles]);
  });

  ipcMain.handle('muxus:select-certificate-file', (event, kind: unknown) => {
    if (typeof kind !== 'string' || !Object.hasOwn(CERTIFICATE_FILE_TITLES, kind)) return undefined;
    return pickFile(event, {
      title: CERTIFICATE_FILE_TITLES[kind],
      buttonLabel: 'Use file',
      filters: [
        { name: 'PEM files', extensions: ['pem', 'crt', 'cer', 'key'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
  });

  ipcMain.handle('muxus:select-shared-sessions-file', (event) => pickFile(event, {
    title: 'Choose session list',
    buttonLabel: 'Use list',
    filters: [
      { name: 'Session lists', extensions: ['json', 'mxtsessions', 'muxus'] },
      { name: 'All files', extensions: ['*'] },
    ],
  }));

  ipcMain.handle(
    'muxus:select-log-file',
    async (event, defaultPath: unknown): Promise<string | undefined> => {
      const win = senderWindow(event);
      if (!win) return undefined;
      const suggested =
        typeof defaultPath === 'string' && path.isAbsolute(defaultPath) ? defaultPath : undefined;
      if (suggested) {
        // The dialog opens in its folder only if it exists; Muxus would create it anyway.
        try {
          mkdirSync(path.dirname(suggested), { recursive: true });
        } catch {
          // The dialog falls back to its own starting folder.
        }
      }
      const result = await dialog.showSaveDialog(win, {
        title: 'Log session to file',
        defaultPath: suggested,
        buttonLabel: 'Start logging',
        filters: [
          { name: 'Log files', extensions: ['log', 'txt'] },
          { name: 'All files', extensions: ['*'] },
        ],
        // An existing file is appended to, never replaced.
        properties: ['createDirectory'],
      });
      return result.canceled ? undefined : result.filePath;
    },
  );

  ipcMain.on('muxus:show-item-in-folder', (event, file: unknown) => {
    if (!isManagedWindowSender(event)) return;
    if (typeof file === 'string' && path.isAbsolute(file)) shell.showItemInFolder(file);
  });

  ipcMain.handle(
    'muxus:read-mobaxterm-sessions',
    async (event): Promise<MobaXtermSessionSource | undefined> => {
      if (!isManagedWindowSender(event)) return undefined;
      return readLocalMobaXtermSessions();
    },
  );
}
