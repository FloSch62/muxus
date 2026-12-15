import { usePrefsStore } from '../state/prefs.js';
import { CONSOLE_ESCAPE } from '../terminal/special-keys.js';
import { commandChords, commandsForChord, type KeybindingOverrides } from './bindings.js';
import { formatChordString } from './chords.js';
import { keyCommand } from './commands.js';

/** Every chord bound to a command, rendered for the current platform. */
export function chordLabels(
  commandId: string,
  overrides: KeybindingOverrides,
): string[] {
  const command = keyCommand(commandId);
  return command ? commandChords(command, overrides).map(formatChordString) : [];
}

/** The chord to show next to a button or menu item, if the command has one. */
export function useChordLabel(commandId: string): string | undefined {
  const overrides = usePrefsStore((state) => state.keybindings);
  return chordLabels(commandId, overrides)[0];
}

/** Show a recorded shortcut first, then the ways to type ^] still available to xterm. */
export function consoleEscapeLabels(overrides: KeybindingOverrides): string[] {
  const native = ['Ctrl+BracketRight', 'Ctrl+Digit5'].filter(
    (chord) => commandsForChord(chord, overrides).length === 0,
  );
  return [...chordLabels(CONSOLE_ESCAPE.id, overrides), ...native.map(formatChordString)].slice(0, 2);
}
