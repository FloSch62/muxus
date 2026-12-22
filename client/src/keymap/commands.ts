import { copyToClipboard } from '../clipboard.js';
import { chooseInTabView, choosePane } from '../pane-actions.js';
import { CAN_STAY_ON_TOP, IS_MAC } from '../platform.js';
import { requestCloseRemoteEditor } from '../editor/remote-editor-registry.js';
import {
  arrangeOpenTabs,
  duplicateTab,
  openEmptyTab,
  requestCloseActivePane,
  requestCloseTabs,
  requestForceReconnectAll,
  splitActivePane,
  splitTabView,
  toggleMultiExec,
} from '../session-actions.js';
import { broadcastTerminalInput } from '../state/multi-exec.js';
import { usePrefsStore } from '../state/prefs.js';
import { canAddTabView } from '../state/tab-views.js';
import { PANE_RESIZE_STEP, isRemoteSessionTab, useTabsStore } from '../state/tabs.js';
import { showToast } from '../state/toast.js';
import { useUiStore } from '../state/ui.js';
import { saveTerminalOutput } from '../terminal/save-output.js';
import { sendBreak } from '../terminal/send-break.js';
import { requestSendTextFile } from '../terminal/send-text-file.js';
import { sendSpecialKey, SPECIAL_KEYS, type SpecialKey } from '../terminal/special-keys.js';
import { terminalHandle } from '../terminal/terminal-registry.js';
import type { PaneDirection } from '../state/workspace-layout.js';

export type CommandCategory = 'panes' | 'tabs' | 'terminal' | 'app' | 'buttons';

export interface KeyCommand {
  id: string;
  title: string;
  category: CommandCategory;
  /** Chords applied when the user has not rebound the command. */
  defaultChords: string[];
  /** Extra words the command palette should match on. */
  keywords?: string[];
  /** Commands too numerous or too situational to list in the palette. */
  palette?: boolean;
  /** Also answers while the file editor has focus, where other bindings stay quiet. */
  inEditor?: boolean;
  /** Types into the active session, so its chords only answer while a terminal has focus. */
  typesIntoSession?: boolean;
  /** One literal control character, shared with the terminal's special key menu. */
  specialKey?: SpecialKey;
  /**
   * Runs the command. Returning `false` means "not applicable right now" and
   * leaves the key to whatever would have received it — on Windows and Linux
   * the terminal keeps Alt+← for word motion until a pane actually sits to
   * the left.
   */
  run: () => boolean;
}

export const COMMAND_CATEGORY_LABELS: Record<CommandCategory, string> = {
  panes: 'Panes',
  tabs: 'Tabs',
  terminal: 'Terminal',
  app: 'Application',
  buttons: 'Command buttons',
};

/** Chords only offered where Command is the modifier — Ctrl belongs to the shell. */
const macOnly = (chord: string): string[] => (IS_MAC ? [chord] : []);

/**
 * Chords on Alt alone over a character key. On macOS that is Option, which
 * types with it: # is Option+3 on a British keyboard, { } | are Option+8, 9
 * and 7 on a German one. A default there would take the character away.
 */
const exceptMac = (chord: string): string[] => (IS_MAC ? [] : [chord]);

const tabs = () => useTabsStore.getState();
const activeTerminal = () => terminalHandle(useTabsStore.getState().activeId);

/** Bytes sent as a key typed in the active terminal, mirrored like one under multi-execution. */
function typeKeystroke(data: string): boolean {
  const id = tabs().activeId;
  if (!id || !terminalHandle(id)?.sendKeyboardInput(data)) return false;
  broadcastTerminalInput(id, data);
  return true;
}

const DIRECTION_LABELS: Record<PaneDirection, string> = {
  left: 'left',
  right: 'right',
  up: 'up',
  down: 'down',
};

const DIRECTION_ARROWS: Record<PaneDirection, string> = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
};

function splitCommand(direction: PaneDirection, extraChords: string[] = []): KeyCommand {
  return {
    id: `pane.split.${direction}`,
    title: `Split pane ${DIRECTION_LABELS[direction]}`,
    category: 'panes',
    defaultChords: [`Mod+Shift+${DIRECTION_ARROWS[direction]}`, ...extraChords],
    keywords: ['split', 'divide', 'new pane', direction],
    run: () => splitActivePane(direction),
  };
}

function focusCommand(direction: PaneDirection): KeyCommand {
  return {
    id: `pane.focus.${direction}`,
    title: `Focus pane ${DIRECTION_LABELS[direction]}`,
    category: 'panes',
    // Option+←/→ jumps by word on macOS, in every pane, so panes take
    // Command+Option+arrow there, as in iTerm2.
    defaultChords: [
      IS_MAC ? `Mod+Alt+${DIRECTION_ARROWS[direction]}` : `Alt+${DIRECTION_ARROWS[direction]}`,
    ],
    keywords: ['focus', 'move', 'navigate', direction],
    run: () => tabs().focusPaneDirection(direction),
  };
}

function moveTabCommand(direction: PaneDirection): KeyCommand {
  return {
    id: `tab.to-pane.${direction}`,
    title: `Move tab to pane ${DIRECTION_LABELS[direction]}`,
    category: 'tabs',
    defaultChords: [`Alt+Shift+${DIRECTION_ARROWS[direction]}`],
    keywords: ['move', 'send', 'detach', 'split off', direction],
    run: () => tabs().moveTabToDirection(direction),
  };
}

function selectTabCommand(position: number, id = String(position)): KeyCommand {
  return {
    id: `tab.select.${id}`,
    title: `Go to tab ${position}`,
    category: 'tabs',
    // Ctrl+2…Ctrl+8 are control characters (Ctrl+3 is Escape); leave them
    // to the terminal and take the Alt row that every terminal app uses.
    // macOS has Command free for the row, and Option types characters there.
    defaultChords: [...exceptMac(`Alt+Digit${position}`), ...macOnly(`Mod+Digit${position}`)],
    keywords: ['switch', 'jump', 'numbered tab', `tab ${position}`],
    palette: false,
    run: () => tabs().activateTabIndex(position - 1),
  };
}

const ALWAYS_ON_TOP_COMMAND: KeyCommand = {
  id: 'app.always-on-top',
  title: 'Toggle always on top',
  category: 'app',
  defaultChords: [],
  keywords: ['window', 'pin', 'float', 'topmost', 'above', 'in front', 'foreground'],
  run: () => {
    const desktop = window.muxusDesktop;
    if (!desktop?.isAlwaysOnTop || !desktop.setAlwaysOnTop) return false;
    const on = !desktop.isAlwaysOnTop();
    desktop.setAlwaysOnTop(on);
    // Nothing in the window itself shows the change.
    showToast('info', on ? 'This window now stays on top.' : 'This window no longer stays on top.');
    return true;
  },
};

export const KEY_COMMANDS: readonly KeyCommand[] = [
  // Panes
  splitCommand('right', exceptMac('Alt+Shift+Equal')),
  splitCommand('down', exceptMac('Alt+Shift+Minus')),
  splitCommand('left'),
  splitCommand('up'),
  focusCommand('left'),
  focusCommand('right'),
  focusCommand('up'),
  focusCommand('down'),
  {
    id: 'pane.focus.next',
    title: 'Focus next pane',
    category: 'panes',
    defaultChords: ['Mod+Shift+O'],
    keywords: ['cycle', 'rotate', 'other pane'],
    run: () => tabs().cyclePane(false),
  },
  {
    id: 'pane.focus.previous',
    title: 'Focus previous pane',
    category: 'panes',
    defaultChords: [],
    keywords: ['cycle', 'rotate'],
    run: () => tabs().cyclePane(true),
  },
  {
    id: 'pane.zoom',
    title: 'Maximize pane / restore panes',
    category: 'panes',
    defaultChords: ['Mod+Shift+Z'],
    keywords: ['zoom', 'layout', 'fullscreen', 'expand', 'tmux'],
    run: () => tabs().toggleZoom(),
  },
  {
    id: 'pane.grow',
    title: 'Grow pane',
    category: 'panes',
    defaultChords: ['Mod+Shift+Period'],
    keywords: ['resize', 'wider', 'taller'],
    run: () => tabs().resizeActivePane(PANE_RESIZE_STEP),
  },
  {
    id: 'pane.shrink',
    title: 'Shrink pane',
    category: 'panes',
    defaultChords: ['Mod+Shift+Comma'],
    keywords: ['resize', 'narrower', 'shorter'],
    run: () => tabs().resizeActivePane(-PANE_RESIZE_STEP),
  },
  {
    id: 'pane.equalize',
    title: 'Even out panes',
    category: 'panes',
    defaultChords: [],
    keywords: ['balance', 'reset', 'equal', 'layout'],
    run: () => tabs().equalizePanes(),
  },
  {
    id: 'pane.tile.vertical',
    title: 'Tile tabs vertically',
    category: 'panes',
    defaultChords: [],
    keywords: ['arrange', 'layout', 'side by side', 'columns', 'left to right', 'grid'],
    run: () => arrangeOpenTabs('columns'),
  },
  {
    id: 'pane.tile.horizontal',
    title: 'Tile tabs horizontally',
    category: 'panes',
    defaultChords: [],
    keywords: ['arrange', 'layout', 'stack', 'rows', 'top to bottom', 'grid'],
    run: () => arrangeOpenTabs('rows'),
  },
  {
    id: 'pane.tabs',
    title: 'Gather tabs into one pane',
    category: 'panes',
    defaultChords: [],
    keywords: ['arrange', 'layout', 'gather', 'merge', 'join', 'untile', 'single pane', 'one pane'],
    run: () => arrangeOpenTabs('tabs'),
  },
  {
    id: 'pane.close',
    title: 'Close pane',
    category: 'panes',
    defaultChords: ['Mod+Shift+X'],
    keywords: ['remove', 'kill'],
    run: () => requestCloseActivePane(),
  },

  // Tabs
  {
    id: 'tab.new',
    title: 'New tab',
    category: 'tabs',
    defaultChords: ['Mod+Shift+T'],
    keywords: ['open', 'session'],
    run: () => {
      if (tabs().groups) choosePane({});
      else openEmptyTab();
      return true;
    },
  },
  {
    id: 'tab-view.new',
    title: 'New tab view',
    category: 'tabs',
    defaultChords: [],
    keywords: ['split tabs', 'row of tabs', 'side by side', 'column', 'second strip'],
    run: () => !!chooseInTabView(),
  },
  {
    id: 'tab-view.split',
    title: 'Split tab view',
    category: 'tabs',
    defaultChords: [],
    keywords: ['split tabs', 'row of tabs', 'side by side', 'column', 'same host'],
    run: () => {
      const state = tabs();
      if (!canAddTabView(state)) return false;
      splitTabView(state.tabs.find((tab) => tab.id === state.activeId));
      return true;
    },
  },
  {
    id: 'tab.duplicate',
    title: 'Duplicate tab',
    category: 'tabs',
    defaultChords: ['Mod+Shift+D'],
    keywords: ['clone', 'second session'],
    run: () => duplicateTab(useTabsStore.getState().activeId ?? ''),
  },
  {
    id: 'tab.close',
    title: 'Close tab',
    category: 'tabs',
    // Ctrl+W deletes a word in every shell, so only Command takes it.
    defaultChords: ['Mod+Shift+W', ...macOnly('Mod+W')],
    keywords: ['end session'],
    run: () => {
      const { activeId } = tabs();
      if (!activeId) return false;
      if (requestCloseRemoteEditor(activeId)) return true;
      void requestCloseTabs([activeId]);
      return true;
    },
  },
  {
    id: 'tab.next',
    title: 'Next tab',
    category: 'tabs',
    defaultChords: ['Ctrl+PageDown', 'Mod+Shift+BracketRight'],
    keywords: ['cycle', 'switch'],
    run: () => {
      tabs().cycle(false);
      return true;
    },
  },
  {
    id: 'tab.previous',
    title: 'Previous tab',
    category: 'tabs',
    defaultChords: ['Ctrl+PageUp', 'Mod+Shift+BracketLeft'],
    keywords: ['cycle', 'switch'],
    run: () => {
      tabs().cycle(true);
      return true;
    },
  },
  {
    id: 'tab.move.previous',
    title: 'Move tab left in the strip',
    category: 'tabs',
    defaultChords: ['Ctrl+Shift+PageUp'],
    keywords: ['reorder', 'rearrange'],
    run: () => tabs().moveTabWithinPane(-1),
  },
  {
    id: 'tab.move.next',
    title: 'Move tab right in the strip',
    category: 'tabs',
    defaultChords: ['Ctrl+Shift+PageDown'],
    keywords: ['reorder', 'rearrange'],
    run: () => tabs().moveTabWithinPane(1),
  },
  moveTabCommand('left'),
  moveTabCommand('right'),
  moveTabCommand('up'),
  moveTabCommand('down'),
  selectTabCommand(1),
  selectTabCommand(2),
  selectTabCommand(3),
  selectTabCommand(4),
  selectTabCommand(5),
  selectTabCommand(6),
  selectTabCommand(7),
  selectTabCommand(8),
  // Keep the legacy command id so existing custom bindings survive, while
  // making 9 select the tab visibly labelled 9 instead of an unrelated last tab.
  selectTabCommand(9, 'last'),

  // Terminal
  {
    id: 'terminal.copy',
    title: 'Copy selection',
    category: 'terminal',
    defaultChords: ['Mod+Shift+C'],
    palette: false,
    run: () => {
      const handle = activeTerminal();
      if (!handle?.hasSelection()) return false;
      void copyToClipboard(handle.getSelection()).then((ok) => {
        if (ok) handle.clearSelection();
      });
      return true;
    },
  },
  {
    id: 'terminal.paste',
    title: 'Paste into terminal',
    category: 'terminal',
    defaultChords: ['Mod+Shift+V'],
    palette: false,
    run: () => {
      const handle = activeTerminal();
      if (!handle) return false;
      handle.pasteClipboard();
      return true;
    },
  },
  {
    id: 'terminal.line-start',
    title: 'Jump to line start',
    category: 'terminal',
    // Ctrl+A, as Command+Left sends in VS Code and Ghostty; elsewhere Home already does this.
    defaultChords: macOnly('Mod+ArrowLeft'),
    keywords: ['beginning of line', 'home', 'cursor'],
    typesIntoSession: true,
    run: () => typeKeystroke('\x01'),
  },
  {
    id: 'terminal.line-end',
    title: 'Jump to line end',
    category: 'terminal',
    defaultChords: macOnly('Mod+ArrowRight'),
    keywords: ['end of line', 'cursor'],
    typesIntoSession: true,
    run: () => typeKeystroke('\x05'),
  },
  {
    id: 'terminal.command-menu',
    title: 'Show saved command menu',
    category: 'terminal',
    // Ctrl+Space deliberately takes NUL from the shell: it matches the
    // MobaXterm macro picker and remains Control (not Command) on macOS.
    defaultChords: ['Ctrl+Space'],
    keywords: ['command buttons', 'commands', 'macros', 'MobaXterm'],
    run: () => {
      useUiStore.getState().setCommandButtonMenuOpen(true);
      return true;
    },
  },
  {
    id: 'terminal.send-secret',
    title: 'Send secret…',
    category: 'terminal',
    defaultChords: ['Mod+Shift+P'],
    keywords: ['password', 'vault', 'enable', 'sudo', 'pin', 'type secret', 'credential'],
    run: () => {
      if (!activeTerminal()) return false;
      useUiStore.getState().setSendSecretMenuOpen(true);
      return true;
    },
  },
  {
    id: 'terminal.toggle-editor',
    title: 'Switch between terminal and open files',
    category: 'terminal',
    // VS Code's terminal toggle. It only claims the key while the session has
    // files open, so the shell keeps it otherwise.
    defaultChords: ['Ctrl+Backquote'],
    keywords: ['editor', 'monaco', 'files', 'show terminal'],
    inEditor: true,
    run: () => {
      const state = tabs();
      const tab = state.tabs.find((candidate) => candidate.id === state.activeId);
      if (!tab?.activeEditorPath) return false;
      if (tab.terminalShown) state.activateEditor(tab.id, tab.activeEditorPath);
      else state.showTerminal(tab.id);
      return true;
    },
  },
  {
    id: 'terminal.find',
    title: 'Find in terminal',
    category: 'terminal',
    defaultChords: ['Mod+Shift+F'],
    keywords: ['search', 'scrollback'],
    run: () => {
      const state = tabs();
      if (!state.activeId) return false;
      state.requestSearch();
      return true;
    },
  },
  {
    id: 'terminal.select-all',
    title: 'Select all terminal output',
    category: 'terminal',
    defaultChords: ['Mod+Shift+A'],
    palette: false,
    run: () => {
      const handle = activeTerminal();
      if (!handle) return false;
      handle.selectAll();
      return true;
    },
  },
  {
    id: 'terminal.clear',
    title: 'Clear scrollback',
    category: 'terminal',
    defaultChords: ['Mod+Shift+K'],
    keywords: ['erase', 'reset'],
    run: () => {
      const handle = activeTerminal();
      if (!handle) return false;
      handle.clear();
      return true;
    },
  },
  {
    id: 'terminal.save-output',
    title: 'Save terminal output as text…',
    category: 'terminal',
    defaultChords: [],
    keywords: ['export', 'file', 'scrollback', 'buffer', 'download', 'txt', 'log'],
    run: () => saveTerminalOutput(tabs().activeId, 'text'),
  },
  {
    id: 'terminal.save-output-html',
    title: 'Save terminal output as HTML…',
    category: 'terminal',
    defaultChords: [],
    keywords: ['export', 'file', 'scrollback', 'buffer', 'download', 'colors', 'colours'],
    run: () => saveTerminalOutput(tabs().activeId, 'html'),
  },
  {
    id: 'terminal.multi-exec',
    title: 'Toggle multi-execution',
    category: 'terminal',
    defaultChords: ['Mod+Shift+M'],
    keywords: ['multi-exec', 'mirror', 'broadcast', 'sync input', 'all sessions'],
    run: () => toggleMultiExec(),
  },
  {
    id: 'terminal.force-reconnect-all',
    title: 'Force reconnect all remote sessions',
    category: 'terminal',
    defaultChords: [],
    keywords: ['ssh', 'telnet', 'serial', 'restart', 'replace', 'stuck', 'hung'],
    run: () => {
      if (!tabs().tabs.some(isRemoteSessionTab)) return false;
      void requestForceReconnectAll();
      return true;
    },
  },
  {
    id: 'terminal.send-break',
    title: 'Send BREAK',
    category: 'terminal',
    defaultChords: [],
    keywords: ['send special key', 'break', 'serial', 'telnet', 'console', 'rommon', 'sysrq', 'openboot'],
    run: () => {
      const state = tabs();
      return sendBreak(state.tabs.find((tab) => tab.id === state.activeId));
    },
  },
  ...SPECIAL_KEYS.map((key): KeyCommand => ({
    id: key.id,
    title: `Send ${key.label}`,
    category: 'terminal',
    defaultChords: [],
    keywords: ['send special key', key.description, ...key.keywords],
    typesIntoSession: true,
    specialKey: key,
    run: () => {
      const state = tabs();
      return sendSpecialKey(state.tabs.find((tab) => tab.id === state.activeId), key);
    },
  })),
  {
    id: 'terminal.send-text-file',
    title: 'Send text file…',
    category: 'terminal',
    defaultChords: [],
    keywords: ['file', 'config', 'configuration', 'upload', 'type', 'serial', 'telnet', 'ssh', 'console'],
    run: () => requestSendTextFile(tabs().activeId),
  },
  {
    id: 'terminal.cancel-login-sequence',
    title: 'Cancel login sequence',
    category: 'terminal',
    defaultChords: [],
    keywords: ['login', 'sequence', 'expect', 'stop', 'abort'],
    run: () => {
      const id = tabs().activeId;
      if (!tabs().tabs.find((tab) => tab.id === id)?.loginSequence) return false;
      return terminalHandle(id)?.cancelLoginSequence() ?? false;
    },
  },
  {
    id: 'terminal.zoom-in',
    title: 'Increase terminal font size',
    category: 'terminal',
    defaultChords: ['Mod+Shift+Equal', 'Mod+Equal'],
    keywords: ['zoom', 'bigger'],
    run: () => {
      const handle = activeTerminal();
      if (!handle) return false;
      handle.zoomIn();
      return true;
    },
  },
  {
    id: 'terminal.zoom-out',
    title: 'Decrease terminal font size',
    category: 'terminal',
    defaultChords: ['Mod+Shift+Minus', 'Mod+Minus'],
    keywords: ['zoom', 'smaller'],
    run: () => {
      const handle = activeTerminal();
      if (!handle) return false;
      handle.zoomOut();
      return true;
    },
  },
  {
    id: 'terminal.zoom-reset',
    title: 'Reset terminal font size',
    category: 'terminal',
    defaultChords: ['Mod+Shift+Digit0', 'Mod+Digit0'],
    keywords: ['zoom', 'default'],
    run: () => {
      const handle = activeTerminal();
      if (!handle) return false;
      handle.zoomReset();
      return true;
    },
  },

  // Application
  {
    id: 'app.quick-launcher',
    title: 'Open quick launcher',
    category: 'app',
    defaultChords: ['Mod+K'],
    palette: false,
    run: () => {
      useUiStore.getState().setQuickLauncherOpen(true);
      return true;
    },
  },
  {
    id: 'app.sidebar',
    title: 'Toggle sidebar',
    category: 'app',
    // Ctrl+B is tmux's prefix and moves back a character in every shell.
    defaultChords: [IS_MAC ? 'Mod+B' : 'Ctrl+Alt+B'],
    keywords: ['hosts', 'sessions', 'sidebar', 'hide', 'show'],
    run: () => {
      const prefs = usePrefsStore.getState();
      prefs.set({ sidebarCollapsed: !prefs.sidebarCollapsed });
      return true;
    },
  },
  {
    id: 'app.status-bar',
    title: 'Toggle status bar',
    category: 'app',
    defaultChords: [],
    keywords: ['status', 'statistics', 'cpu', 'memory', 'disk', 'uptime', 'hide', 'show'],
    run: () => {
      const prefs = usePrefsStore.getState();
      prefs.set({ showStatusBar: !prefs.showStatusBar });
      return true;
    },
  },
  {
    id: 'app.hosts-tab',
    title: 'Open hosts tab',
    category: 'app',
    defaultChords: [],
    keywords: ['hosts', 'sessions', 'inventory', 'cards', 'table', 'all hosts', 'arrange', 'folders'],
    run: () => {
      useTabsStore.getState().openHosts();
      return true;
    },
  },
  {
    id: 'app.host-monitor',
    title: 'Open host monitor',
    category: 'app',
    defaultChords: [],
    keywords: ['monitor', 'statistics', 'cpu', 'memory', 'disk', 'network', 'latency', 'load', 'gpu', 'hosts', 'fleet'],
    run: () => {
      useTabsStore.getState().openMonitor();
      return true;
    },
  },
  {
    id: 'app.focus-mode',
    title: 'Toggle focus mode',
    category: 'app',
    defaultChords: ['Mod+Shift+B'],
    keywords: ['distraction free', 'zen', 'fullscreen', 'hide chrome'],
    run: () => {
      const ui = useUiStore.getState();
      ui.setFocusMode(!ui.focusMode);
      return true;
    },
  },
  ...(CAN_STAY_ON_TOP ? [ALWAYS_ON_TOP_COMMAND] : []),
  {
    id: 'app.scripts',
    title: 'Run a script on hosts…',
    category: 'app',
    defaultChords: [],
    keywords: ['scripts', 'batch', 'bulk', 'run', 'many hosts', 'parallel', 'ansible'],
    run: () => {
      useUiStore.getState().setScriptsDialog({});
      return true;
    },
  },
  {
    id: 'app.settings',
    title: 'Open settings',
    category: 'app',
    defaultChords: ['Mod+Comma'],
    palette: false,
    run: () => {
      useUiStore.getState().setSettingsOpen(true);
      return true;
    },
  },
  {
    id: 'app.shortcuts',
    title: 'Show keyboard shortcuts',
    category: 'app',
    defaultChords: ['Mod+Shift+Slash'],
    keywords: ['keys', 'bindings', 'help', 'cheat sheet'],
    run: () => {
      useUiStore.getState().setShortcutsOpen(true);
      return true;
    },
  },
];

const BY_ID = new Map(KEY_COMMANDS.map((command) => [command.id, command]));

export function keyCommand(id: string): KeyCommand | undefined {
  return BY_ID.get(id);
}

/** Run a command by id, e.g. from a desktop menu accelerator. */
export function runKeyCommand(id: string): boolean {
  return keyCommand(id)?.run() ?? false;
}
