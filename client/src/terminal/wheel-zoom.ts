/**
 * Ctrl + wheel zoom, counted in notches of the wheel rather than in events.
 *
 * A plain wheel sends one event per notch, but a smooth-scrolling mouse sends
 * several small ones for the same notch, a touchpad a stream of them for one
 * swipe, and a pinch about thirty. A font step per event made all of those
 * jump several sizes at once, by an amount that depended on the device and
 * on how fast it was moved.
 */

/** The fields of a wheel event that are read here. */
export interface WheelTurn {
  deltaY: number;
  deltaMode: number;
  /**
   * The turn in 120ths of a notch, positive away from the user. Chromium and
   * WebKit give it; unlike `deltaY` it does not change with the scrolling
   * speed set in the system.
   */
  wheelDeltaY?: number;
  timeStamp: number;
}

/** What `wheelDeltaY` counts for one notch. */
const NOTCH = 120;
/** How far a notch scrolls, for a browser that gives no `wheelDeltaY`. */
const PIXELS_PER_NOTCH = 100;
const LINES_PER_NOTCH = 3;
/**
 * A pinch arrives as wheel events that each claim a whole notch while their
 * `deltaY` is a small fraction: 100 × ln(scale), so about 69 for a pinch to
 * double the size. No notch of a real wheel scrolls this little.
 */
const PINCH_MAX_DELTA = 15;
/** A pinch to double the size is about seven font steps. */
const PINCH_PIXELS_PER_STEP = 10;
/** Events further apart than this belong to separate turns of the wheel. */
const PAUSE_MS = 150;

const DELTA_PIXEL = 0;
const DELTA_LINE = 1;

/** The turn of one event in 120ths of a notch, positive to zoom in. */
function turnOf(event: WheelTurn): number {
  const { deltaY, deltaMode, wheelDeltaY } = event;
  if (deltaMode !== DELTA_PIXEL) {
    return -deltaY * (deltaMode === DELTA_LINE ? NOTCH / LINES_PER_NOTCH : NOTCH);
  }
  if (wheelDeltaY === undefined || wheelDeltaY === 0 || !Number.isFinite(wheelDeltaY)) {
    return -deltaY * (NOTCH / PIXELS_PER_NOTCH);
  }
  if (Math.abs(wheelDeltaY) === NOTCH && Math.abs(deltaY) < PINCH_MAX_DELTA) {
    return -deltaY * (NOTCH / PINCH_PIXELS_PER_STEP);
  }
  return wheelDeltaY;
}

/**
 * Counts the wheel events of one terminal. Each call takes an event and
 * returns the font step it completes: 1 to zoom in, -1 to zoom out, 0 for an
 * event that is only part of a notch.
 */
export function wheelZoomCounter(): (event: WheelTurn) => -1 | 0 | 1 {
  /** The part of a notch turned so far, in 120ths. */
  let turned = 0;
  let lastEvent = Number.NEGATIVE_INFINITY;
  return (event) => {
    const turn = turnOf(event);
    if (turn === 0 || !Number.isFinite(turn)) return 0;
    const fresh = event.timeStamp - lastEvent > PAUSE_MS;
    lastEvent = event.timeStamp;
    // Part of a notch counts neither toward one in the other direction nor toward a later one.
    if (fresh || Math.sign(turned) !== Math.sign(turn)) turned = 0;
    turned += turn;
    if (Math.abs(turned) >= NOTCH) {
      // One step at most per event, and nothing kept from a large one: a
      // flick or a spinning wheel must not go on zooming after it has stopped.
      turned = Math.abs(turn) >= NOTCH ? 0 : turned - Math.sign(turned) * NOTCH;
      return turn > 0 ? 1 : -1;
    }
    // The first movement after a pause is a step at once. A wheel turned
    // slowly on a Mac reports a tenth of a notch per click, and smoothed
    // wheels do not always add up to a whole one.
    if (fresh) {
      turned = 0;
      return turn > 0 ? 1 : -1;
    }
    return 0;
  };
}
