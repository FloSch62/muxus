import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';

const electron = vi.hoisted(() => ({
  windows: [] as unknown[],
  displayBackend: '',
  item: { enabled: true, checked: false },
  ipc: new Map<string, (event: { sender: unknown; returnValue?: unknown }, value?: unknown) => void>(),
  created: () => {},
}));

vi.mock('../../../electron/node_modules/electron', () => ({
  app: {
    commandLine: { getSwitchValue: () => electron.displayBackend },
    on: (_name: string, listener: () => void) => (electron.created = listener),
  },
  BrowserWindow: {
    getAllWindows: () => electron.windows,
    fromWebContents: (contents: unknown) =>
      (electron.windows as Array<{ webContents: unknown }>).find((win) => win.webContents === contents) ?? null,
  },
  ipcMain: {
    on: (channel: string, listener: Parameters<typeof electron.ipc.set>[1]) => electron.ipc.set(channel, listener),
  },
  Menu: { getApplicationMenu: () => ({ getMenuItemById: () => electron.item }) },
}));

const { AlwaysOnTop, canStayOnTop } = await import('../../../electron/src/always-on-top.js');
const { managedWindows } = await import('../../../electron/src/managed-windows.js');

class FakeWindow extends EventEmitter {
  onTop = false;
  readonly webContents = { send: vi.fn(), isDestroyed: () => false };
  isDestroyed = () => false;
  isAlwaysOnTop = () => this.onTop;
  setAlwaysOnTop = (on: boolean) => {
    if (this.onTop === on) return;
    this.onTop = on;
    this.emit('always-on-top-changed', {}, on);
  };
}

let appWindows: FakeWindow[];
let current: FakeWindow | undefined;
let onTop: InstanceType<typeof AlwaysOnTop>;

function open(kind: 'app' | 'other'): FakeWindow {
  const win = new FakeWindow();
  electron.windows.push(win);
  managedWindows.add(win as unknown as BrowserWindow);
  if (kind === 'app') {
    appWindows.push(win);
    onTop.watch(win as unknown as BrowserWindow);
    current = win;
  }
  return win;
}

const ask = (win: FakeWindow, channel: string, value?: unknown): unknown => {
  const event: { sender: unknown; returnValue?: unknown } = { sender: win.webContents };
  electron.ipc.get(channel)!(event, value);
  return event.returnValue;
};

beforeEach(() => {
  electron.windows = [];
  electron.displayBackend = process.platform === 'linux' ? 'x11' : '';
  managedWindows.clear();
  appWindows = [];
  current = undefined;
  onTop = new AlwaysOnTop({
    appWindows: () => appWindows as unknown as BrowserWindow[],
    current: () => current as unknown as BrowserWindow | undefined,
  });
  onTop.register();
});

describe('where a window can stay on top', () => {
  it('is everywhere but on Wayland', () => {
    expect(canStayOnTop('win32', '')).toBe(true);
    expect(canStayOnTop('darwin', '')).toBe(true);
    expect(canStayOnTop('linux', 'x11')).toBe(true);
    expect(canStayOnTop('linux', 'wayland')).toBe(false);
  });

  it.runIf(process.platform === 'linux')('tells the page nothing and does nothing on Wayland', () => {
    electron.displayBackend = 'wayland';
    const win = open('app');
    expect(ask(win, 'muxus:always-on-top')).toBeUndefined();
    ask(win, 'muxus:set-always-on-top', true);
    expect(win.onTop).toBe(false);
  });
});

describe('a window that stays on top', () => {
  it('is only the one that asked, and its page hears of it', () => {
    const first = open('app');
    const second = open('app');
    expect(ask(first, 'muxus:always-on-top')).toBe(false);
    ask(first, 'muxus:set-always-on-top', true);
    expect([first.onTop, second.onTop]).toEqual([true, false]);
    expect(first.webContents.send).toHaveBeenCalledWith('muxus:always-on-top-changed', true);
    expect(second.webContents.send).not.toHaveBeenCalled();
    expect(ask(first, 'muxus:always-on-top')).toBe(true);
  });

  it('ignores anything but a yes or no, and windows without a switch of their own', () => {
    const app = open('app');
    const settings = open('other');
    ask(app, 'muxus:set-always-on-top', 'yes');
    ask(settings, 'muxus:set-always-on-top', true);
    expect([app.onTop, settings.onTop]).toEqual([false, false]);
  });

  it('takes the settings window along until no app window is on top', () => {
    const settings = open('other');
    const first = open('app');
    const second = open('app');
    first.setAlwaysOnTop(true);
    second.setAlwaysOnTop(true);
    expect(settings.onTop).toBe(true);
    first.setAlwaysOnTop(false);
    expect(settings.onTop).toBe(true);
    appWindows = [first];
    onTop.settle();
    expect(settings.onTop).toBe(false);
  });

  it('keeps a window opened later from opening behind it', async () => {
    const app = open('app');
    expect(onTop.forNewWindow).toBe(false);
    app.setAlwaysOnTop(true);
    expect(onTop.forNewWindow).toBe(true);
    const popup = open('other');
    electron.created();
    await new Promise((resolve) => setImmediate(resolve));
    expect(popup.onTop).toBe(true);
  });
});

describe('the menu item', () => {
  it('is about the app window used last', () => {
    const first = open('app');
    const second = open('app');
    const click = onTop.menuItem().click as unknown as () => void;
    click();
    expect([first.onTop, second.onTop]).toEqual([false, true]);
    expect(electron.item).toEqual({ enabled: true, checked: true });
    current = first;
    onTop.settle();
    expect(electron.item.checked).toBe(false);
    current = undefined;
    onTop.settle();
    expect(electron.item.enabled).toBe(false);
    click();
    expect(second.onTop).toBe(true);
  });
});
