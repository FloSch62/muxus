import { tmuxCommand } from './control.js';

/**
 * A pane's screen as escape sequences for a window that has not seen it.
 * tmux holds the screen; a control client only hears what a pane prints from
 * the moment it attaches. So the screen is read once, as text with its colors
 * (`capture-pane`), and written out here with what tmux tells of the
 * terminal's state: where the cursor is, and which modes a program set.
 */

const FLAGS = [
  'pane_width',
  'pane_height',
  'cursor_x',
  'cursor_y',
  'alternate_on',
  'alternate_saved_x',
  'alternate_saved_y',
  'history_size',
  'cursor_flag',
  'insert_flag',
  'keypad_cursor_flag',
  'keypad_flag',
  'wrap_flag',
  'origin_flag',
  'mouse_standard_flag',
  'mouse_button_flag',
  'mouse_all_flag',
  'mouse_sgr_flag',
  'mouse_utf8_flag',
  'bracket_paste_flag',
  'scroll_region_upper',
  'scroll_region_lower',
] as const;

type Flag = (typeof FLAGS)[number];

/** What tmux says of a pane's terminal. A tmux that does not know a name leaves its place empty. */
const STATE_FORMAT = FLAGS.map((flag) => `#{${flag}}`).join(',');

export type PaneState = Record<Flag, number>;

export function paneStateCommand(pane: string): string {
  return tmuxCommand('display-message', '-p', '-t', pane, STATE_FORMAT);
}

export function parsePaneState(lines: readonly string[]): PaneState | undefined {
  const values = (lines[0] ?? '').split(',');
  if (values.length !== FLAGS.length) return undefined;
  const state = Object.fromEntries(
    FLAGS.map((flag, index) => {
      const value = Number(values[index]);
      return [flag, Number.isFinite(value) ? value : 0];
    }),
  ) as PaneState;
  if (values[FLAGS.indexOf('wrap_flag')] === '') state.wrap_flag = 1;
  if (values[FLAGS.indexOf('cursor_flag')] === '') state.cursor_flag = 1;
  return state.pane_width > 0 && state.pane_height > 0 ? state : undefined;
}

/**
 * The commands that read a pane's screen, to run as one line so that nothing
 * is printed in between. `alternate`: a full-screen program has the screen.
 * Wrapped lines are joined, so the window wraps them itself and knows them
 * for one line.
 */
export function captureCommands(pane: string, state: Pick<PaneState, 'alternate_on' | 'history_size'>): string[] {
  const capture = (...flags: string[]) => tmuxCommand('capture-pane', '-p', '-e', ...flags, '-t', pane);
  // What arrived of an escape sequence that is not complete yet: the window needs its start.
  const pending = tmuxCommand('capture-pane', '-p', '-P', '-C', '-t', pane);
  if (!state.alternate_on) return [capture('-J', '-S', '-'), pending];
  return [
    // The scrollback of the shell's screen. With none, tmux would answer with a line of the screen.
    state.history_size > 0 ? capture('-J', '-S', '-', '-E', '-1') : tmuxCommand('display-message', '-p', ''),
    // The shell's screen, which the program covers.
    capture('-J', '-a', '-q'),
    // The program's screen, cell for cell: its background reaches the right edge.
    capture('-N'),
    pending,
  ];
}

const ESC = '\x1b';
const CSI = `${ESC}[`;
/** A full reset, then the line-drawing set where programs under tmux expect it: in G1. */
const RESET = `${ESC}c${ESC}(B${ESC})0`;
/** No colors, and letters from the ordinary set again. */
const PLAIN = `${CSI}0m\x0f`;

const BACKSLASH = 0x5c;

/** `capture-pane -C` writes what is not printable as `\ooo`. */
function unescapeCaptured(lines: readonly string[]): Buffer {
  const text = Buffer.from(lines.join('\n'), 'utf8');
  const out = Buffer.allocUnsafe(text.length);
  let length = 0;
  for (let index = 0; index < text.length; ) {
    const digits = text.subarray(index + 1, index + 4).toString('latin1');
    if (text[index] === BACKSLASH && /^[0-7]{3}$/.test(digits)) {
      out[length++] = Number.parseInt(digits, 8) & 0xff;
      index += 4;
    } else if (text[index] === BACKSLASH && text[index + 1] === BACKSLASH) {
      out[length++] = BACKSLASH;
      index += 2;
    } else {
      out[length++] = text[index++]!;
    }
  }
  return out.subarray(0, length);
}

function modes(state: PaneState): string {
  const { pane_height: rows } = state;
  const top = state.scroll_region_upper;
  const bottom = state.scroll_region_lower > 0 ? state.scroll_region_lower : rows - 1;
  let out = '';
  if (top > 0 || bottom < rows - 1) out += `${CSI}${top + 1};${bottom + 1}r`;
  if (!state.wrap_flag) out += `${CSI}?7l`;
  if (state.insert_flag) out += `${CSI}4h`;
  if (state.keypad_cursor_flag) out += `${CSI}?1h`;
  if (state.keypad_flag) out += `${ESC}=`;
  if (state.mouse_standard_flag) out += `${CSI}?1000h`;
  if (state.mouse_button_flag) out += `${CSI}?1002h`;
  if (state.mouse_all_flag) out += `${CSI}?1003h`;
  if (state.mouse_utf8_flag) out += `${CSI}?1005h`;
  if (state.mouse_sgr_flag) out += `${CSI}?1006h`;
  if (state.bracket_paste_flag) out += `${CSI}?2004h`;
  const column = Math.min(state.pane_width, state.cursor_x + 1);
  if (state.origin_flag) {
    // With origin mode the cursor is counted from the top of the scrolling region.
    out += `${CSI}?6h${CSI}${Math.max(1, state.cursor_y - top + 1)};${column}H`;
  } else {
    out += `${CSI}${Math.min(rows, state.cursor_y + 1)};${column}H`;
  }
  if (!state.cursor_flag) out += `${CSI}?25l`;
  return out;
}

/**
 * Everything a window needs to show a pane as it is: a reset, the scrollback
 * and the screen, the modes and the cursor. `captured` are the answers to
 * {@link captureCommands}, in their order. `held` is given what tmux holds
 * of a sequence that is not complete yet, and returns what of it to show.
 */
export function drawPane(
  state: PaneState,
  captured: readonly (readonly string[])[],
  held: (pending: Buffer) => Buffer = (pending) => pending,
): Buffer {
  const lines = (block: readonly string[] | undefined) => (block ?? []).join('\r\n');
  let screen: string;
  let pending: readonly string[] | undefined;
  if (!state.alternate_on) {
    screen = `${lines(captured[0])}${PLAIN}`;
    pending = captured[1];
  } else {
    const history = state.history_size > 0 ? `${lines(captured[0])}\r\n` : '';
    const saved = `${CSI}${state.alternate_saved_y + 1};${state.alternate_saved_x + 1}H`;
    // The shell's screen first, then the program's over it, as it happened.
    screen = `${history}${lines(captured[1])}${PLAIN}${saved}${CSI}?1049h${CSI}H${lines(captured[2])}${PLAIN}`;
    pending = captured[3];
  }
  const tail = held(pending && pending.some((line) => line !== '') ? unescapeCaptured(pending) : Buffer.alloc(0));
  return Buffer.concat([Buffer.from(`${RESET}${screen}${modes(state)}`, 'utf8'), tail]);
}
