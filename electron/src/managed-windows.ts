import { BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';

export const managedWindows = new Set<BrowserWindow>();

export function senderWindow(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | undefined {
  const win = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  return win && managedWindows.has(win) ? win : undefined;
}

export function isManagedWindowSender(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return senderWindow(event) !== undefined;
}

export function focusWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
