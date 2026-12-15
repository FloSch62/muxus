/**
 * Chord grammar: zero or more modifiers followed by a `KeyboardEvent.code`,
 * joined with `+` — "Mod+Shift+ArrowRight", "Alt+Digit1", "Ctrl+PageDown".
 *
 * `Mod` resolves to Command on macOS and Control everywhere else, so one
 * default table serves every platform. Matching uses `code` (the physical
 * key) rather than `key`, which keeps chords stable across keyboard layouts
 * and unaffected by Shift/AltGr producing a different character.
 *
 * The desktop app's main process matches the same chords for keys pressed
 * inside a web page, so the matching rules live here.
 */
export interface Chord {
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export interface ChordEvent {
  /** The character the key produced, e.g. "z" on the key printed Z. */
  key: string;
  /** The physical key in US-layout terms, e.g. "KeyY" for that same key on QWERTZ. */
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Stable lookup key for a chord; identical for equivalent chords. */
export function chordSignature(chord: Chord): string {
  return `${chord.ctrl ? 'C' : ''}${chord.alt ? 'A' : ''}${chord.shift ? 'S' : ''}${chord.meta ? 'M' : ''}:${chord.code}`;
}

export function eventSignature(event: ChordEvent): string {
  return chordSignature(chordFromEvent(event));
}

/**
 * Letters and digits are identified by the character the key produces, so a
 * chord is pressed on the cap it is printed on — Ctrl+Shift+Z is the key
 * labelled Z on a German keyboard, not the physical QWERTY position. Every
 * other key keeps its layout-independent code: arrows and page keys have no
 * character, and modified keys whose character is mangled (Option+1 on macOS,
 * Alt+1 on AZERTY) still resolve by position.
 */
export function chordFromEvent(event: ChordEvent): Chord {
  return {
    code: printedKeyCode(event.key) ?? event.code,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  };
}

/**
 * Punctuation that means the same key wherever it is printed — "?" is the
 * question-mark key on both US and German layouts even though they sit on
 * different caps. Characters a layout only produces with Shift over another
 * key (German ";" over the comma key) are deliberately absent, so those keep
 * resolving by position.
 */
const PRINTED_PUNCTUATION: Record<string, string> = {
  '-': 'Minus',
  _: 'Minus',
  '=': 'Equal',
  '+': 'Equal',
  '/': 'Slash',
  '?': 'Slash',
  ',': 'Comma',
  '.': 'Period',
  '[': 'BracketLeft',
  ']': 'BracketRight',
};

function printedKeyCode(key: string): string | undefined {
  if (key.length !== 1) return undefined;
  const lower = key.toLowerCase();
  if (/^[a-z]$/.test(lower)) return `Key${lower.toUpperCase()}`;
  if (/^[0-9]$/.test(lower)) return `Digit${lower}`;
  return PRINTED_PUNCTUATION[key];
}
