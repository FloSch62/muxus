import { chordSignature, eventSignature, parseChord, type ChordEvent } from './chords.js';
import { IS_LINUX, IS_MAC } from '../platform.js';
import { KEY_COMMANDS, keyCommand, type KeyCommand } from './commands.js';

/** Command id → chords, replacing that command's defaults. */
export type KeybindingOverrides = Record<string, string[]>;

export const NO_OVERRIDES: KeybindingOverrides = {};

/** The chords a command answers to, honoring the user's overrides. */
export function commandChords(
  command: KeyCommand,
  overrides: KeybindingOverrides = NO_OVERRIDES,
): string[] {
  return overrides[command.id] ?? command.defaultChords;
}

export function isCommandCustomized(
  command: KeyCommand,
  overrides: KeybindingOverrides = NO_OVERRIDES,
): boolean {
  const chords = overrides[command.id];
  return chords !== undefined && !chordsAreDefault(command, chords);
}

/** Whether a chord list is exactly what the command ships with. */
export function chordsAreDefault(command: KeyCommand, chords: readonly string[]): boolean {
  return (
    chords.length === command.defaultChords.length &&
    chords.every((chord, index) => sameChord(chord, command.defaultChords[index]))
  );
}

function sameChord(left: string, right: string | undefined): boolean {
  if (right === undefined) return false;
  const parsedLeft = parseChord(left);
  const parsedRight = parseChord(right);
  if (!parsedLeft || !parsedRight) return left === right;
  return chordSignature(parsedLeft) === chordSignature(parsedRight);
}

const NO_COMMANDS: readonly KeyCommand[] = [];

/**
 * Signature → commands: those whose chords the user chose, then `extra`
 * (command buttons with a shortcut), then the defaults, so a new default never
 * takes a chord away from what it was given to. Several commands can share a
 * signature after rebinding; the dispatcher tries each until one applies and
 * the shortcut settings surface them as a conflict.
 */
export function buildBindingIndex(
  overrides: KeybindingOverrides = NO_OVERRIDES,
  extra: readonly KeyCommand[] = NO_COMMANDS,
): Map<string, KeyCommand[]> {
  const index = new Map<string, KeyCommand[]>();
  const chosen = (command: KeyCommand) => overrides[command.id] !== undefined;
  const byChoice = [
    ...KEY_COMMANDS.filter(chosen),
    ...extra,
    ...KEY_COMMANDS.filter((command) => !chosen(command)),
  ];
  for (const command of byChoice) {
    for (const text of commandChords(command, overrides)) {
      const chord = parseChord(text);
      if (!chord) continue;
      const signature = chordSignature(chord);
      const existing = index.get(signature);
      if (existing) existing.push(command);
      else index.set(signature, [command]);
    }
  }
  return index;
}

/** Commands that a chord would trigger, most relevant first. */
export function commandsForChord(
  text: string,
  overrides: KeybindingOverrides = NO_OVERRIDES,
  extra: readonly KeyCommand[] = NO_COMMANDS,
): KeyCommand[] {
  const chord = parseChord(text);
  if (!chord) return [];
  return buildBindingIndex(overrides, extra).get(chordSignature(chord)) ?? [];
}

/** The other commands that answer to one of a command's chords. */
export function commandsSharingChords(
  command: KeyCommand,
  overrides: KeybindingOverrides = NO_OVERRIDES,
  extra: readonly KeyCommand[] = NO_COMMANDS,
): KeyCommand[] {
  const sharing = commandChords(command, overrides).flatMap((chord) => commandsForChord(chord, overrides, extra));
  return [...new Set(sharing)].filter((other) => other.id !== command.id);
}

/** Command ids that share at least one chord with another command. */
export function conflictingCommandIds(
  overrides: KeybindingOverrides = NO_OVERRIDES,
  extra: readonly KeyCommand[] = NO_COMMANDS,
): Set<string> {
  const conflicts = new Set<string>();
  for (const commands of buildBindingIndex(overrides, extra).values()) {
    if (commands.length < 2) continue;
    for (const command of commands) conflicts.add(command.id);
  }
  return conflicts;
}

/**
 * Windows can report AltGr as Ctrl+Alt. A symbol from a letter key, such as {
 * from AltGr+B on a Hungarian keyboard, is typing and no shortcut.
 */
function typesWithAltGr(event: ChordEvent): boolean {
  return (
    !IS_MAC &&
    !IS_LINUX &&
    event.ctrlKey &&
    event.altKey &&
    /^Key[A-Z]$/.test(event.code) &&
    /^[^\p{L}]$/u.test(event.key)
  );
}

let cachedOverrides: KeybindingOverrides | undefined;
let cachedExtra: readonly KeyCommand[] | undefined;
let cachedIndex: Map<string, KeyCommand[]> = new Map();

/** Cached lookup for the hot keydown path; rebuilt when preferences change. */
export function commandsForEvent(
  event: ChordEvent,
  overrides: KeybindingOverrides,
  extra: readonly KeyCommand[] = NO_COMMANDS,
): KeyCommand[] {
  if (typesWithAltGr(event)) return [];
  if (cachedOverrides !== overrides || cachedExtra !== extra) {
    cachedOverrides = overrides;
    cachedExtra = extra;
    cachedIndex = buildBindingIndex(overrides, extra);
  }
  return cachedIndex.get(eventSignature(event)) ?? [];
}

export { keyCommand };
