import type { RightClickAction } from '../state/prefs.js';

/**
 * Keep xterm's platform convention (word selection on macOS) only when it is
 * useful to Muxus's context menu. xterm handles the native event before the
 * React bubble handler, so every other path must suppress selection changes.
 */
export function xtermRightClickSelectsWord(
  platformDefault: boolean,
  action: RightClickAction,
  hasSelection: boolean,
  programOwnsClick = false,
): boolean {
  return platformDefault && action === 'menu' && !hasSelection && !programOwnsClick;
}

export interface RightClickContext {
  /** xterm's `modes.mouseTrackingMode`. */
  mouseTrackingMode: string;
  shiftKey: boolean;
  altKey: boolean;
  isMac: boolean;
  macOptionClickForcesSelection: boolean;
}

/**
 * A program that turned on mouse reporting (a full-screen TUI, tmux with mouse on,
 * vim with mouse=a) gets the right click from xterm itself. Acting on it here
 * as well would paste twice or open two menus, so the click is the program's
 * unless the modifier that makes xterm keep the click to itself is held:
 * Shift, or on macOS Option when Option-click forces selection.
 */
export function rightClickOwnedByProgram(click: RightClickContext): boolean {
  if (click.mouseTrackingMode === 'none') return false;
  const forced = click.isMac
    ? click.altKey && click.macOptionClickForcesSelection
    : click.shiftKey;
  return !forced;
}

export type TerminalRightClickIntent =
  | { kind: 'copy'; selection: string }
  | { kind: 'paste' }
  | { kind: 'menu'; selection: string };

/** Resolve one right click from the selection that existed when it occurred. */
export function terminalRightClickIntent(
  action: RightClickAction,
  selection: string,
): TerminalRightClickIntent {
  if (action === 'menu') return { kind: 'menu', selection };
  if (action === 'copy-paste' && selection) return { kind: 'copy', selection };
  return { kind: 'paste' };
}

/**
 * A program that reads the mouse and pastes on a right click reads the
 * clipboard as text, so it finds nothing in a copied picture. When the click
 * would paste and the clipboard holds a picture and no text, it is kept from
 * the program and Muxus pastes the picture's path instead, the way Shift with
 * the right click does.
 */
export function rightClickTakenFromProgram(click: {
  programOwnsClick: boolean;
  intent: TerminalRightClickIntent;
  clipboardHoldsOnlyImage: boolean;
}): boolean {
  return click.programOwnsClick && click.intent.kind === 'paste' && click.clipboardHoldsOnlyImage;
}
