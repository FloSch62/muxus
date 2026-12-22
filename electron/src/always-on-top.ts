import { app, BrowserWindow, ipcMain, Menu, type MenuItemConstructorOptions } from 'electron';
import { senderWindow } from './managed-windows.js';

const MENU_ITEM_ID = 'always-on-top';

/**
 * Whether a window can be kept above those of other programs. Wayland has no
 * request for it, and Electron reports success there all the same. Electron
 * writes the display backend it chose into the switch, a forced one included.
 */
export function canStayOnTop(
  platform: NodeJS.Platform = process.platform,
  displayBackend: string = app.commandLine.getSwitchValue('ozone-platform'),
): boolean {
  return platform !== 'linux' || displayBackend !== 'wayland';
}

export interface AlwaysOnTopWindows {
  /** The windows that hold tabs; each is put on top by itself. */
  appWindows(): BrowserWindow[];
  /** The app window used last, which the menu item is about. */
  current(): BrowserWindow | undefined;
}

/**
 * Keeps an app window above other programs until it closes. The windows
 * without a switch of their own, settings and what web pages open, are on top
 * while any app window is, or they would open behind it.
 */
export class AlwaysOnTop {
  constructor(private readonly windows: AlwaysOnTopWindows) {}

  register(): void {
    ipcMain.on('muxus:always-on-top', (event) => {
      event.returnValue = canStayOnTop() ? senderWindow(event)?.isAlwaysOnTop() : undefined;
    });
    ipcMain.on('muxus:set-always-on-top', (event, on: unknown) => {
      if (typeof on === 'boolean') this.set(senderWindow(event), on);
    });
    // A new app window is not listed as one until its creation is through.
    app.on('browser-window-created', () => setImmediate(() => this.settle()));
  }

  /** Follow an app window, however it comes to be on top. */
  watch(win: BrowserWindow): void {
    win.on('always-on-top-changed', (_event, on) => {
      if (!win.webContents.isDestroyed()) win.webContents.send('muxus:always-on-top-changed', on);
      this.settle();
    });
  }

  set(win: BrowserWindow | undefined, on: boolean): void {
    if (win && canStayOnTop() && this.windows.appWindows().includes(win)) win.setAlwaysOnTop(on);
    this.settle();
  }

  /** A new app window starts on top when the one used last is, or it would open behind it. */
  get forNewWindow(): boolean {
    return this.windows.current()?.isAlwaysOnTop() === true;
  }

  /** Bring the other windows and the menu in line with the app windows. */
  settle(): void {
    if (!canStayOnTop()) return;
    const appWindows = this.windows.appWindows();
    const on = appWindows.some((win) => win.isAlwaysOnTop());
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || appWindows.includes(win) || win.isAlwaysOnTop() === on) continue;
      win.setAlwaysOnTop(on);
    }
    const item = Menu.getApplicationMenu()?.getMenuItemById(MENU_ITEM_ID);
    if (!item) return;
    const current = this.windows.current();
    item.enabled = current !== undefined;
    item.checked = current?.isAlwaysOnTop() === true;
  }

  menuItem(): MenuItemConstructorOptions {
    return {
      id: MENU_ITEM_ID,
      label: 'Always on Top',
      type: 'checkbox',
      click: () => {
        const win = this.windows.current();
        this.set(win, win?.isAlwaysOnTop() === false);
      },
    };
  }
}
