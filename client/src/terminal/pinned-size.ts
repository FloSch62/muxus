/** A terminal's size in character cells. */
export interface TerminalCells {
  cols: number;
  rows: number;
}

/**
 * Whether a terminal that is drawn at the size its server gives it, where
 * that is not the size of its pane, says so. One that is larger does: part
 * of it is beyond the pane's edge. One that is a few cells short does not.
 * Panes that share a tmux window are fitted to each other, and each pane
 * here has a strip of tabs of its own, so a pane beside two that are
 * stacked always has a few lines more room than they have together.
 */
export function pinnedSizeNoted(pinned: TerminalCells, fits: TerminalCells | undefined): boolean {
  if (!fits) return true;
  if (pinned.cols > fits.cols || pinned.rows > fits.rows) return true;
  const short = (room: number, has: number) => room - has > Math.max(4, Math.round(room * 0.15));
  return short(fits.cols, pinned.cols) || short(fits.rows, pinned.rows);
}
