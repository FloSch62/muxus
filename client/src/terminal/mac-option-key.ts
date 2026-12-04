import type { MacOptionAsMeta } from '../state/prefs.js';

/** The Option keys held right now. */
export interface HeldOptionKeys {
  left: boolean;
  right: boolean;
}

type OptionKeyEvent = Pick<KeyboardEvent, 'type' | 'code' | 'altKey'>;

const NONE_HELD: HeldOptionKeys = { left: false, right: false };

/**
 * Follow the Option keys through one key event. The event of a typed key only
 * says that Option is down, not which one, so the side comes from the Option
 * keys' own presses and releases.
 */
export function trackOptionKeys(held: HeldOptionKeys, event: OptionKeyEvent): HeldOptionKeys {
  // With no Option down, a release the window never saw is over as well.
  const next = event.altKey ? { ...held } : { ...NONE_HELD };
  if (event.code === 'AltLeft') next.left = event.type === 'keydown';
  if (event.code === 'AltRight') next.right = event.type === 'keydown';
  return next;
}

/**
 * Whether Option sends Meta for the key being typed, instead of the character
 * the keyboard layout has there. With one side as Meta, the other side wins
 * while both are held, and so does an Option key whose press was never seen.
 */
export function optionIsMeta(mode: MacOptionAsMeta, held: HeldOptionKeys): boolean {
  switch (mode) {
    case 'both':
      return true;
    case 'left':
      return held.left && !held.right;
    case 'right':
      return held.right && !held.left;
    default:
      return false;
  }
}

let held = NONE_HELD;
let watching = false;

/**
 * Start following the Option keys of this window. Called before the first key
 * can be typed, because a press that came earlier cannot be asked for later.
 */
export function watchOptionKeys(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  const follow = (event: KeyboardEvent) => {
    held = trackOptionKeys(held, event);
  };
  window.addEventListener('keydown', follow, true);
  window.addEventListener('keyup', follow, true);
  window.addEventListener('blur', () => {
    held = NONE_HELD;
  });
}

/** `optionIsMeta` for the Option keys held in this window. */
export function heldOptionIsMeta(mode: MacOptionAsMeta): boolean {
  return optionIsMeta(mode, held);
}
