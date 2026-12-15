import type { WebPageKey } from '@muxus/shared';
import { IS_MAC } from './platform.js';

/**
 * The pages on screen, by the embedded view that shows them. What happens
 * inside a page stays there: a key or a mouse press reaches the window only
 * as a message naming that view. The window runs its own command for a key,
 * or hands it back to the page here; a press focuses the page's pane.
 */
export interface WebPageControls {
  back(): void;
  forward(): void;
  reload(): void;
  /** A mouse button went down inside the page. */
  pressed(): void;
}

const views = new Map<number, WebPageControls>();
let listening = false;

/** Returns the function that takes the view out again. */
export function registerWebPageView(viewId: number, controls: WebPageControls): () => void {
  views.set(viewId, controls);
  if (!listening) {
    listening = true;
    window.muxusDesktop?.onWebPagePress?.((id) => views.get(id)?.pressed());
  }
  return () => {
    if (views.get(viewId) === controls) views.delete(viewId);
  };
}

/**
 * What a browser does with a key the app had no use for: back and forward on
 * Alt+arrow (not on macOS) or the bracket keys, reload on F5 or Ctrl/Cmd+R.
 * True when the key was one of those.
 */
export function runWebPageKey(key: WebPageKey, mac = IS_MAC): boolean {
  const controls = views.get(key.viewId);
  if (!controls) return false;
  const mod = mac ? key.metaKey : key.ctrlKey;
  // Option+arrow moves by word in a text field on macOS, so it is no history key there.
  const arrows = !mac && key.altKey && !key.shiftKey;
  if ((arrows && key.key === 'ArrowLeft') || (mod && key.key === '[')) controls.back();
  else if ((arrows && key.key === 'ArrowRight') || (mod && key.key === ']')) controls.forward();
  else if (key.key === 'F5' || (mod && key.key.toLowerCase() === 'r')) controls.reload();
  else return false;
  return true;
}
