import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnsavedFiles } from '../../../electron/src/unsaved-files.js';

function fakeWindow(id: number) {
  let destroyed = false;
  return {
    isDestroyed: () => destroyed,
    close: vi.fn(() => {
      destroyed = true;
    }),
    webContents: { id, send: vi.fn() },
  };
}

describe('windows with unsaved files', () => {
  const focus = vi.fn();
  let files: UnsavedFiles;
  let win: ReturnType<typeof fakeWindow>;

  beforeEach(() => {
    vi.useFakeTimers();
    focus.mockReset();
    files = new UnsavedFiles(focus);
    win = fakeWindow(1);
  });
  afterEach(() => vi.useRealTimers());

  it('lets a window go without a question when nothing would be lost', async () => {
    expect(await files.mayLeave(win)).toBe(true);
    files.report(1, true);
    files.report(1, false);
    expect(files.holds(win)).toBe(false);
    expect(await files.mayLeave(win)).toBe(true);
    expect(win.webContents.send).not.toHaveBeenCalled();
  });

  it('closes a window only after its page agreed', async () => {
    files.report(1, true);
    expect(files.holds(win)).toBe(true);
    const closing = files.closeWhenSettled(win);
    expect(focus).toHaveBeenCalledWith(win);
    expect(win.webContents.send).toHaveBeenCalledWith('muxus:unsaved-files-question');
    files.reply(1, 'asking');
    expect(win.close).not.toHaveBeenCalled();
    files.reply(1, 'leave');
    await closing;
    expect(win.close).toHaveBeenCalledOnce();
    // The close that follows is not held back again.
    expect(files.holds(win)).toBe(false);
  });

  it('asks anew after the files were kept', async () => {
    files.report(1, true);
    const closing = files.closeWhenSettled(win);
    files.reply(1, 'stay');
    await closing;
    expect(win.close).not.toHaveBeenCalled();
    expect(files.holds(win)).toBe(true);
    const again = files.mayLeave(win);
    expect(win.webContents.send).toHaveBeenCalledTimes(2);
    files.reply(1, 'leave');
    expect(await again).toBe(true);
  });

  it('asks once however often the window is told to close', async () => {
    files.report(1, true);
    const first = files.mayLeave(win);
    files.reply(1, 'asking');
    vi.advanceTimersByTime(60_000);
    const second = files.mayLeave(win);
    expect(win.webContents.send).toHaveBeenCalledOnce();
    expect(focus).toHaveBeenCalledTimes(2);
    files.reply(1, 'leave');
    expect(await Promise.all([first, second])).toEqual([true, true]);
  });

  it('lets a window go whose page hangs, on the second try', async () => {
    files.report(1, true);
    const first = files.mayLeave(win);
    vi.advanceTimersByTime(500);
    void files.mayLeave(win);
    vi.advanceTimersByTime(4000);
    expect(await files.mayLeave(win)).toBe(true);
    expect(await first).toBe(true);
  });

  it('drops the files and the question of a page that is gone', async () => {
    files.report(1, true);
    const closing = files.mayLeave(win);
    files.forget(1);
    expect(await closing).toBe(false);
    expect(files.holds(win)).toBe(false);
  });

  it('keeps every window as soon as one of them stays', async () => {
    const [second, third] = [fakeWindow(2), fakeWindow(3)];
    files.report(1, true);
    files.report(2, true);
    files.report(3, true);
    let leaving = files.mayLeaveAll([win, second, third]);
    files.reply(1, 'leave');
    await vi.waitFor(() => expect(second.webContents.send).toHaveBeenCalled());
    files.reply(2, 'stay');
    expect(await leaving).toBe(false);
    expect(third.webContents.send).not.toHaveBeenCalled();
    // Nothing closed, so the first one still has its files, too.
    expect(files.holds(win)).toBe(true);

    leaving = files.mayLeaveAll([win, second]);
    files.reply(1, 'leave');
    await vi.waitFor(() => expect(second.webContents.send).toHaveBeenCalledTimes(2));
    files.reply(2, 'leave');
    expect(await leaving).toBe(true);
  });
});
