/** Pieces of terminal output closer together than this belong to one burst. */
const BURST_GAP_MS = 1;
/** What a key press or a redraw brings is on its way before this many pieces. */
const PROMPT_PIECES = 3;
/** No screen is drawn in this many: what still goes on is a flood. */
const SCREEN_PIECES = 200;

/**
 * Call `then` when what follows a piece of a burst has had time to arrive.
 * Windows makes 15 milliseconds of a timer of one unless something else wakes
 * the process, and a screen drawn in many pieces would be late: there only what
 * arrives in the same turn of the event loop is waited for. The pieces of a
 * `flood` do wake it, and only its end can be late. Returns how to call it off.
 */
export function afterGathering(
  then: () => void,
  flood = false,
  platform = process.platform,
): () => void {
  if (platform === 'win32' && !flood) {
    const turn = setImmediate(then);
    return () => clearImmediate(turn);
  }
  const timer = setTimeout(then, BURST_GAP_MS);
  return () => clearTimeout(timer);
}

/**
 * Tells a flood from interactive output. A flood arrives a few kilobytes at a
 * time and handling every piece by itself costs more than its bytes, so it is
 * worth a wait for more. The first pieces after a pause never wait.
 */
export class OutputBurst {
  private last = Number.NEGATIVE_INFINITY;
  private pieces = 0;

  /** Counts a piece and tells whether it is worth waiting for what follows it. */
  add(): boolean {
    const now = performance.now();
    this.pieces = now - this.last < BURST_GAP_MS ? this.pieces + 1 : 1;
    this.last = now;
    return this.pieces > PROMPT_PIECES;
  }

  /** The burst has gone on for longer than any screen takes. */
  get flood(): boolean {
    return this.pieces > SCREEN_PIECES;
  }

  /** What was gathered has been handed on: a piece close behind it continues the burst. */
  waited(): void {
    this.last = performance.now();
  }
}
