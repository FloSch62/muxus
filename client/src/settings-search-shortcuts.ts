import { COMMAND_CATEGORY_LABELS, KEY_COMMANDS } from './keymap/commands.js';
import { SETTINGS_SEARCH_INDEX, type SettingsSearchEntry } from './settings-search.js';

/** The groups of Settings → Keyboard that list fixed gestures rather than commands. */
export const SHORTCUT_GESTURES_TITLE = 'Mouse and other gestures';
export const SHORTCUT_EDITOR_TITLE = 'File editor';

const SHORTCUT_WORDS = ['shortcut', 'keybinding', 'hotkey', 'chord', 'key'];

/**
 * Every command of the keymap as a row of Settings → Keyboard, so search finds
 * "split right" or "zoom pane" and opens its chord. Kept apart from the
 * written index: the rows come from the keymap, not from the settings sources.
 */
export const SHORTCUT_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  ...KEY_COMMANDS.map(
    (command): SettingsSearchEntry => ({
      section: 'keyboard',
      group: COMMAND_CATEGORY_LABELS[command.category],
      label: command.title,
      keywords: [...SHORTCUT_WORDS, ...(command.keywords ?? [])],
    }),
  ),
  { section: 'keyboard', kind: 'group', label: SHORTCUT_GESTURES_TITLE, keywords: ['mouse', 'click', 'scroll', 'drag'] },
  { section: 'keyboard', kind: 'group', label: SHORTCUT_EDITOR_TITLE, keywords: ['monaco', 'save', 'find', 'replace', 'go to line', 'format'] },
];

/** What Settings search looks through: the written index, then the keymap. */
export const ALL_SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  ...SETTINGS_SEARCH_INDEX,
  ...SHORTCUT_SEARCH_ENTRIES,
];
