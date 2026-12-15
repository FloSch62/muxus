import { IS_MAC } from '../platform.js';
import type { Chord } from '@muxus/shared';

export { chordFromEvent, chordSignature, eventSignature, type Chord, type ChordEvent } from '@muxus/shared';

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
]);

const KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Escape: 'Esc',
  Space: 'Space',
  Equal: '=',
  Minus: '-',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Delete: 'Del',
  Insert: 'Ins',
};

/** Modifier keys never form a chord on their own. */
export function isModifierCode(code: string): boolean {
  return MODIFIER_CODES.has(code);
}

/** Accept "T"/"1" shorthand alongside literal `KeyboardEvent.code` values. */
function canonicalCode(token: string): string {
  if (/^[a-z]$/i.test(token)) return `Key${token.toUpperCase()}`;
  if (/^[0-9]$/.test(token)) return `Digit${token}`;
  return token;
}

export function parseChord(text: string): Chord | undefined {
  const parts = text.split('+').map((part) => part.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key) return undefined;
  const chord: Chord = { code: canonicalCode(key), ctrl: false, alt: false, shift: false, meta: false };
  if (isModifierCode(chord.code)) return undefined;
  for (const part of parts) {
    switch (part.toLowerCase()) {
      case 'mod':
        if (IS_MAC) chord.meta = true;
        else chord.ctrl = true;
        break;
      case 'ctrl':
      case 'control':
        chord.ctrl = true;
        break;
      case 'alt':
      case 'option':
        chord.alt = true;
        break;
      case 'shift':
        chord.shift = true;
        break;
      case 'meta':
      case 'cmd':
      case 'command':
      case 'super':
        chord.meta = true;
        break;
      default:
        return undefined;
    }
  }
  return chord;
}

const NUMPAD_LABELS: Record<string, string> = {
  NumpadAdd: '+',
  NumpadSubtract: '-',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadDecimal: '.',
  NumpadEnter: 'Enter',
};

/** Serialize a captured chord with explicit modifiers (never "Mod"). */
export function chordToString(chord: Chord): string {
  const parts: string[] = [];
  if (chord.ctrl) parts.push('Ctrl');
  if (chord.alt) parts.push('Alt');
  if (chord.shift) parts.push('Shift');
  if (chord.meta) parts.push('Meta');
  parts.push(chord.code);
  return parts.join('+');
}

/**
 * A chord needs a non-Shift modifier (or a function key) so bindings can
 * never swallow ordinary typing in the terminal.
 */
export function isBindableChord(chord: Chord): boolean {
  if (isModifierCode(chord.code)) return false;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(chord.code)) return true;
  return chord.ctrl || chord.alt || chord.meta;
}

const CONTROL_CHARACTER_CODES = new Set(['Space', 'Slash', 'BracketLeft', 'Backslash', 'BracketRight']);
/** ^@, ^^ and ^_ are typed with Shift. */
const SHIFTED_CONTROL_CHARACTER_CODES = new Set(['Digit2', 'Digit6', 'Minus']);

/**
 * Chords the shell owns. xterm.js types a control character for Ctrl without
 * Alt or Cmd on a letter, Space, Backspace, 3–8, / [ \ or ], and for
 * Ctrl+Shift on 2, 6, - or Backspace. Plain Ctrl+2 sends nothing there, but
 * the keymap leaves Ctrl+2…8 to the terminal as a row. Ctrl+Shift with a
 * letter stays free, as the defaults use it.
 */
export function sendsControlCharacter(chord: Chord): boolean {
  if (!chord.ctrl || chord.alt || chord.meta) return false;
  // ^H, with or without Shift.
  if (chord.code === 'Backspace') return true;
  if (chord.shift) return SHIFTED_CONTROL_CHARACTER_CODES.has(chord.code);
  return (
    /^Key[A-Z]$/.test(chord.code) ||
    /^Digit[2-8]$/.test(chord.code) ||
    CONTROL_CHARACTER_CODES.has(chord.code)
  );
}

function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${NUMPAD_LABELS[code] ?? code.slice(6)}`;
  return KEY_LABELS[code] ?? code;
}

/** Platform-native rendering: "⌃⇧→" on macOS, "Ctrl+Shift+→" elsewhere. */
export function formatChord(chord: Chord): string {
  if (IS_MAC) {
    return `${chord.ctrl ? '⌃' : ''}${chord.alt ? '⌥' : ''}${chord.shift ? '⇧' : ''}${chord.meta ? '⌘' : ''}${keyLabel(chord.code)}`;
  }
  const parts: string[] = [];
  if (chord.ctrl) parts.push('Ctrl');
  if (chord.alt) parts.push('Alt');
  if (chord.shift) parts.push('Shift');
  if (chord.meta) parts.push('Meta');
  parts.push(keyLabel(chord.code));
  return parts.join('+');
}

// Chord text comes from a fixed catalog plus the user's overrides, and every
// menu, tooltip, and palette row re-renders it. Parse each one once.
const chordStringLabels = new Map<string, string>();

/** Render a stored chord string; unparseable input is echoed unchanged. */
export function formatChordString(text: string): string {
  const cached = chordStringLabels.get(text);
  if (cached !== undefined) return cached;
  const chord = parseChord(text);
  const label = chord ? formatChord(chord) : text;
  chordStringLabels.set(text, label);
  return label;
}
