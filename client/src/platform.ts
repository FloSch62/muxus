const desktopPlatform = typeof window === 'undefined' ? undefined : window.muxusDesktop?.platform;
const browserPlatform = typeof navigator === 'undefined' ? '' : (navigator.platform ?? '');

/** True on macOS — the desktop app reports the real platform; browsers are sniffed. */
export const IS_MAC = desktopPlatform
  ? desktopPlatform === 'darwin'
  : /Mac|iP(hone|ad|od)/.test(browserPlatform);

/** True on Linux, where a middle click pastes the text that was last selected. */
export const IS_LINUX = desktopPlatform
  ? desktopPlatform === 'linux'
  : /Linux/.test(browserPlatform);

/** True in the desktop app, except where the system does not let a program keep its window on top (Wayland). */
export const CAN_STAY_ON_TOP = typeof window !== 'undefined' && !!window.muxusDesktop?.setAlwaysOnTop;

/** Prefix for rendering a mod-key shortcut inline, e.g. "⌘1" / "Ctrl+1". */
export const HOTKEY_MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+';
