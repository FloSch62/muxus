/*
 * Some marks move for hours: the ring of a program at work, the pulse of one
 * that waits for an answer. A smooth endless animation makes the window draw
 * again at the full frame rate all that time, so these move in small steps
 * instead, 50 ms long, and all of them at the same moments: ten marks cost
 * the window no more frames than one.
 */
const STEP_MS = 50;

/** The CSS timing of an animation, or of the part between two keyframes, that takes `ms`. */
export const inSteps = (ms: number) => `steps(${Math.round(ms / STEP_MS)})`;

/** Ref of an element with such an animation: starts it on the clock that all of them share. */
export function inStep(element: Element | null): void {
  for (const animation of element?.getAnimations?.() ?? []) animation.startTime = 0;
}
