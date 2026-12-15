import type { Event, Input, WebContents } from 'electron';

const isMac = process.platform === 'darwin';

/**
 * Chords the OS or Chromium would claim before the page sees them, handed to
 * the app window's renderer instead: it closes the tab or cycles the tabs.
 * `window` is the app window's own contents; the key may have been pressed
 * there or in a web page shown inside it. Returns true when the key was taken.
 *
 * Cmd+W is the macOS "close window" accelerator: the renderer closes the
 * focused tab first, and only closes the whole window when no tab is open.
 * Ctrl+W is left alone everywhere else, where the shell uses it to delete a
 * word and Ctrl+Shift+W closes the tab.
 */
export function forwardWindowChord(window: WebContents, event: Event, input: Input): boolean {
  if (input.type !== 'keyDown' || window.isDestroyed()) return false;
  const key = input.key.toLowerCase();
  if (isMac && key === 'w' && !input.alt && !input.shift && input.meta && !input.control) {
    event.preventDefault();
    window.send('muxus:close-tab');
    return true;
  }
  if (input.control && !input.meta && !input.alt && key === 'tab') {
    event.preventDefault();
    window.send('muxus:cycle-tab', input.shift);
    return true;
  }
  if (
    isMac &&
    input.meta &&
    input.shift &&
    !input.control &&
    !input.alt &&
    (input.code === 'BracketLeft' || input.code === 'BracketRight')
  ) {
    event.preventDefault();
    window.send('muxus:cycle-tab', input.code === 'BracketLeft');
    return true;
  }
  return false;
}
