import type { MouseEvent } from 'react';

/**
 * For a bar of buttons: a mouse press on one of them leaves the keyboard where
 * it is. What is typed next still goes to the terminal, and a menu or dialog
 * the press opens gives the focus back to it. A button that can be dragged
 * needs the press of the main mouse button.
 *
 * The middle one is not held back. On Linux a middle click pastes the selected
 * text into whatever has the keyboard, wherever the click is.
 */
export function keepFocusOnPress(event: MouseEvent<HTMLElement>): void {
  if (event.button === 1) return;
  const button = (event.target as Element).closest('button');
  if (button && (event.button === 2 || !button.draggable)) event.preventDefault();
}

/**
 * For both the press and the release of something a middle click acts on. The
 * press starts no autoscroll, and on Linux the release pastes no selected text
 * into the terminal that has the keyboard.
 */
export function claimMiddleClick(event: MouseEvent<HTMLElement>): void {
  if (event.button === 1) event.preventDefault();
}
