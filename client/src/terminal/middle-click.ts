import type { MiddleClickAction } from '../state/prefs.js';

/**
 * What a middle click in a terminal comes to:
 * - `paste`: Muxus pastes the clipboard.
 * - `selection`: the click is left alone, and Linux pastes the text that was
 *   last selected.
 * - `nothing`: no paste, and Linux is kept from pasting its selection.
 */
export type TerminalMiddleClick = 'paste' | 'selection' | 'nothing';

/**
 * Resolve one middle click. A program that reads the mouse gets the click from
 * xterm, as it gets a right click, so a paste here as well would act twice.
 */
export function terminalMiddleClick(click: {
  action: MiddleClickAction;
  programOwnsClick: boolean;
  /** Linux pastes its selection on a middle click without being asked. */
  pastesSelectionItself: boolean;
}): TerminalMiddleClick {
  if (click.programOwnsClick || click.action === 'none') return 'nothing';
  return click.pastesSelectionItself ? 'selection' : 'paste';
}
