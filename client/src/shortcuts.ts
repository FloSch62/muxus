import type { QueryClient } from '@tanstack/react-query';
import { buildBindingIndex, commandsForEvent, type KeybindingOverrides } from './keymap/bindings.js';
import { chordFromEvent, isModifierCode } from './keymap/chords.js';
import { commandButtonCommands } from './keymap/command-buttons.js';
import { runKeyCommand, type KeyCommand } from './keymap/commands.js';
import { IS_MAC } from './platform.js';
import { requestClosePane } from './session-actions.js';
import { usePrefsStore, type CommandButton } from './state/prefs.js';
import { useTabsStore } from './state/tabs.js';
import { runWebPageKey } from './web-page-views.js';

let capturing = false;

/** Tell the desktop app which chords a web page must not swallow, now and whenever they change. */
function reserveWebPageChords(): (() => void) | undefined {
  const bridge = window.muxusDesktop;
  if (!bridge?.setWebPageShortcuts) return undefined;
  let sent: KeybindingOverrides | undefined;
  const send = () => {
    const { keybindings } = usePrefsStore.getState();
    if (keybindings === sent) return;
    sent = keybindings;
    bridge.setWebPageShortcuts?.(webPageReservedChords(keybindings));
  };
  send();
  return usePrefsStore.subscribe(send);
}

/**
 * Suspend dispatch while the shortcut editor records a chord, so the keys
 * being captured cannot also fire the command they are about to replace.
 */
export function setChordCaptureActive(active: boolean): void {
  capturing = active;
}

const keyUpWaits = new Map<string, () => void>();

/**
 * The keyup of a key the recorder or a session-typing command took still
 * reaches the focused control: a focused chip deletes itself on a Backspace or
 * Delete keyup, and xterm reports the release to a Kitty-protocol program.
 * Keep that keyup away from the page. It may never come (macOS sends
 * none for a key released while Cmd is held), so a later press of the key
 * ends the wait rather than leaving its own keyup swallowed.
 */
export function swallowKeyUp(code: string): void {
  // One wait per key: presses whose keyup never came must not pile up listeners.
  keyUpWaits.get(code)?.();
  const done = () => {
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('keydown', onKeyDown, true);
    if (keyUpWaits.get(code) === done) keyUpWaits.delete(code);
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code !== code) return;
    event.stopImmediatePropagation();
    done();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.code === code && !event.repeat) done();
  };
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('keydown', onKeyDown, true);
  keyUpWaits.set(code, done);
}

/**
 * Text entry always wins: bindings never fire inside inputs or any editable
 * element. The terminal is the exception — its helper textarea is where
 * terminal chords are supposed to work — and Monaco only passes the commands
 * marked `inEditor`. A search field marked `data-app-shortcuts` keeps only the
 * chords that edit its text: a new tab puts the keyboard there by itself, and
 * no shortcut would work until it is clicked away.
 */
function typingTarget(target: EventTarget | null): 'text' | 'search' | 'editor' | undefined {
  if (!(target instanceof Element)) return undefined;
  if (target.closest('.xterm')) return undefined;
  if (target.closest('.monaco-editor')) return 'editor';
  if (target.closest('[data-app-shortcuts]')) return 'search';
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
    ? 'text'
    : undefined;
}

/** Keys that move the caret or change the text in every text field. */
const TEXT_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'Backspace',
  'Delete',
]);

/**
 * Chords that edit the text of a search field: caret keys, select all, copy,
 * cut, paste, undo and redo. On macOS, Option alone moves by word and types
 * characters.
 */
function searchFieldKeepsChord(event: KeyboardEvent): boolean {
  const { code, ctrl, alt, shift, meta } = chordFromEvent(event);
  if (IS_MAC && alt && !ctrl && !meta) return true;
  if (TEXT_KEYS.has(code)) return !alt;
  return (ctrl || meta) && !alt && (shift ? /^Key[VZ]$/ : /^Key[ACVXYZ]$/).test(code);
}

/**
 * Chords a web page keeps even when an app command is bound to them, because
 * every page uses them to edit text: a caret key without Alt (Ctrl+Shift+→
 * selects a word), a letter with Ctrl or Command alone (copy, find, bold, the
 * page's own shortcuts), and redo on Ctrl/Cmd+Shift+Z. Digits and the rest
 * stay the app's, as a browser keeps them from its pages.
 */
function pageKeepsChord(signature: string): boolean {
  const separator = signature.indexOf(':');
  const modifiers = signature.slice(0, separator);
  const code = signature.slice(separator + 1);
  const alt = modifiers.includes('A');
  const shift = modifiers.includes('S');
  const primary = modifiers.includes('C') || modifiers.includes('M');
  if (TEXT_KEYS.has(code)) return !alt;
  if (!primary || alt) return false;
  return shift ? code === 'KeyZ' : /^Key[A-Z]$/.test(code);
}

/**
 * The chords a web page must leave to the app while it has the keyboard:
 * those of the commands for panes, tabs and the application, less the ones
 * a page needs for its text. Terminal commands and command buttons need a
 * terminal, so their keys stay the page's.
 */
export function webPageReservedChords(keybindings: KeybindingOverrides): string[] {
  const reserved: string[] = [];
  for (const [signature, commands] of buildBindingIndex(keybindings)) {
    if (pageKeepsChord(signature)) continue;
    if (commands.some((command) => command.category !== 'terminal' && command.category !== 'buttons')) {
      reserved.push(signature);
    }
  }
  return reserved;
}

/**
 * One capture-phase listener owns every app shortcut. Running before xterm's
 * own key handling means a bound chord never reaches the shell, while a
 * command that declines (no pane in that direction, no selection to copy)
 * leaves the key untouched for the terminal to encode.
 *
 * Desktop chords the OS claims first (Cmd/Ctrl+W, Ctrl+Tab) arrive over the
 * Electron bridge instead, and run the same commands.
 *
 * Command button shortcuts are tried after the app's commands, and run
 * buttons with the `queryClient` a click would use.
 */
export function installShortcuts(queryClient?: QueryClient): () => void {
  // Rebuilt only when the buttons change, so the binding index stays cached.
  let buttons: readonly CommandButton[] | undefined;
  let buttonCommands: KeyCommand[] = [];
  const shortcutCommands = (current: readonly CommandButton[]) => {
    if (current !== buttons) {
      buttons = current;
      buttonCommands = commandButtonCommands(current, queryClient);
    }
    return buttonCommands;
  };
  // One press runs a button or sends a special key once. Repeating Ctrl+D,
  // for example, could also log out of the parent shell.
  let heldCommandId: string | undefined;
  // The numbers show under the modifier that selects a numbered tab by default.
  const updateTabNumberReveal = (event: KeyboardEvent) => {
    if (!isModifierCode(event.code)) return;
    document.documentElement.classList.toggle(
      'muxus-tab-number-held',
      IS_MAC ? event.metaKey : event.altKey,
    );
  };
  const onKeyDown = (event: KeyboardEvent) => {
    updateTabNumberReveal(event);
    if (!event.repeat) heldCommandId = undefined;
    if (capturing || event.defaultPrevented || event.isComposing) return;
    if (isModifierCode(event.code)) return;
    const typing = typingTarget(event.target);
    if (typing === 'text' || (typing === 'search' && searchFieldKeepsChord(event))) return;
    const inTerminal = event.target instanceof Element && event.target.closest('.xterm') !== null;
    const { keybindings, commandButtons } = usePrefsStore.getState();
    for (const command of commandsForEvent(event, keybindings, shortcutCommands(commandButtons))) {
      if (typing === 'editor' && !command.inEditor) continue;
      const button = command.category === 'buttons';
      // A button, like any command that types into the active session, only answers
      // keys the terminal itself would have taken, never one aimed at a dialog or the sidebar.
      if ((button || command.typesIntoSession) && !inTerminal) continue;
      if (typing === 'search' && command.category === 'terminal') continue;
      const once = button || !!command.specialKey;
      const handled = once && event.repeat ? command.id === heldCommandId : command.run();
      if (!handled) continue;
      if (once) heldCommandId = command.id;
      // The page and the session saw no press, so they get no release either.
      if ((button || command.typesIntoSession) && !event.repeat) swallowKeyUp(event.code);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
  };
  const hideTabNumbers = () => document.documentElement.classList.remove('muxus-tab-number-held');
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', updateTabNumberReveal, true);
  window.addEventListener('blur', hideTabNumbers);

  const unsubscribers = [
    window.muxusDesktop?.onCloseTab(() => {
      if (runKeyCommand('tab.close')) return;
      const { root, activePaneId } = useTabsStore.getState();
      if (root.type === 'split') void requestClosePane(activePaneId);
      else window.muxusDesktop?.closeWindow();
    }),
    window.muxusDesktop?.onCycleTab((backwards) => {
      runKeyCommand(backwards ? 'tab.previous' : 'tab.next');
    }),
    // A chord pressed inside a web page arrives here instead of as a key event.
    window.muxusDesktop?.onWebPageKey?.((key) => {
      if (capturing) return;
      const { keybindings, commandButtons } = usePrefsStore.getState();
      for (const command of commandsForEvent(key, keybindings, shortcutCommands(commandButtons))) {
        if (command.category === 'terminal' || command.category === 'buttons') continue;
        if (command.run()) return;
      }
      // No command had a use for it (no pane on that side): the key is the page's again.
      runWebPageKey(key);
    }),
    reserveWebPageChords(),
  ];

  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', updateTabNumberReveal, true);
    window.removeEventListener('blur', hideTabNumbers);
    hideTabNumbers();
    for (const unsub of unsubscribers) unsub?.();
  };
}
