import {
  MAX_PASTE_CHAR_DELAY_MS,
  MAX_PASTE_LINE_DELAY_MS,
  MAX_SSH_KEEPALIVE_INTERVAL_SECONDS,
  validPasteDelay,
} from '@muxus/shared';
import { savedThemeId } from './appearance.js';
import { DEFAULT_COMMAND_GROUP, normalizeCommandButtonGroups, normalizeCommandButtons } from './command-buttons.js';
import { MIN_ENVIRONMENTS_PANEL_WIDTH } from './environments-panel-width.js';
import { isKeywordHighlightProfileArray } from './highlight-profiles.js';
import { isMonitorColumnList, isMonitorInterval, isMonitorSort } from './host-monitor.js';
import { isStatusBarItemList } from './host-stats.js';
import { isHostsTableSort } from './hosts-table-sort.js';
import { isFileBrowserView, isFileOpenGesture } from './sftp-view.js';
import { isCustomTerminalSchemeArray } from './terminal/custom-schemes.js';
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from './sidebar-width.js';
import {
  ENVIRONMENT_REFRESH_SECONDS,
  SOURCE_CONTROL_REFRESH_SECONDS,
  isSourceControlHostList,
  MAX_INACTIVE_PANE_DIM_STRENGTH,
  MIN_INACTIVE_PANE_DIM_STRENGTH,
  isCommandBarPosition,
  isLocalShellProfileArray,
  isMacOptionAsMeta,
  isNewSshHostStorage,
  isHostsTabView,
  isSidebarHostGrouping,
  isSidebarHostView,
  isWorkloadGrouping,
  isKeptTabCloseAction,
  isNewTerminalKind,
  isRexOpenLinks,
  isSidebarOpenGesture,
  isSidebarPosition,
  isTabNumberVisibility,
  isTerminalFileLinkActivation,
  isThemeMode,
  sanitizeWslHostPlacement,
  usePrefsStore,
  type FolderStyle,
  type PrefsState,
} from './state/prefs.js';
import { isFolderIconId } from './components/sidebar/folder-icons.js';
import { finiteRange, boundedArray, isRecord, nonEmptyString } from './transfer-format.js';

type PreferenceRules = {
  [K in keyof Omit<PrefsState, 'set'>]: 'local' | 'custom' | ((value: unknown) => value is PrefsState[K]);
};

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

// Null follows the platform, which is as much a choice as on or off.
function isPlatformSwitch(value: unknown): value is boolean | null {
  return value === null || isBoolean(value);
}

function oneOf<const T extends readonly (string | number)[]>(choices: T) {
  return (value: unknown): value is T[number] => (choices as readonly unknown[]).includes(value);
}

function numericRange(min: number, max: number, integer = false) {
  return (value: unknown): value is number =>
    finiteRange(value, min, max) && (!integer || Number.isInteger(value));
}

function validColor(value: unknown): value is string {
  return value === '' || validHexColor(value);
}

/**
 * File order and restore rules for every preference. Local values stay on
 * this computer. Custom values need normalization or other settings from
 * this backup. The remainder can be copied directly after validation.
 */
const PREFERENCE_RULES = {
  themeMode: isThemeMode,
  lightTheme: 'custom',
  darkTheme: 'custom',
  monoFontSize: numericRange(8, 24),
  fontFamily: (v): v is string => typeof v === 'string' && v.length <= 200,
  lineHeight: numericRange(1, 1.6),
  lightTerminalScheme: 'custom',
  darkTerminalScheme: 'custom',
  customTerminalSchemes: isCustomTerminalSchemeArray,
  fontColor: validColor,
  backgroundColor: validColor,
  activePaneBorder: isBoolean,
  dimInactivePanes: isBoolean,
  inactivePaneDimStrength: numericRange(MIN_INACTIVE_PANE_DIM_STRENGTH, MAX_INACTIVE_PANE_DIM_STRENGTH),
  scrollback: numericRange(0, 1_000_000, true),
  cursorBlink: isBoolean,
  cursorStyle: oneOf(['block', 'underline', 'bar']),
  webglRenderer: isBoolean,
  localShell: (v): v is string => typeof v === 'string' && v.length <= 4096,
  localShellProfiles: isLocalShellProfileArray,
  defaultLocalShellProfileId: 'custom',
  showWslDistributions: isBoolean,
  wslHostPlacement: 'custom',
  copyOnSelect: isBoolean,
  allowOsc52ClipboardWrite: isBoolean,
  rightClickAction: oneOf(['copy-paste', 'paste', 'menu']),
  middleClickAction: oneOf(['paste', 'none']),
  terminalFileLinkActivation: isTerminalFileLinkActivation,
  pasteWarnMultiline: isBoolean,
  pasteWarnLookalikes: isBoolean,
  pasteLineDelayMs: (v): v is number => validPasteDelay(v, MAX_PASTE_LINE_DELAY_MS),
  pasteCharDelayMs: (v): v is number => validPasteDelay(v, MAX_PASTE_CHAR_DELAY_MS),
  confirmCloseConnected: isBoolean,
  confirmDisconnectOnClose: isBoolean,
  closeTabOnCleanExit: isBoolean,
  showProgramStatus: isBoolean,
  discoverEnvironments: isBoolean,
  environmentRefreshSeconds: oneOf(ENVIRONMENT_REFRESH_SECONDS),
  sourceControlEnabled: isBoolean,
  sourceControlRemote: isBoolean,
  sourceControlRefreshSeconds: oneOf(SOURCE_CONTROL_REFRESH_SECONDS),
  sourceControlOffHosts: 'custom',
  rexStayConnected: isBoolean,
  confirmRexEnd: isBoolean,
  keptTabCloseAction: isKeptTabCloseAction,
  newTerminals: isNewTerminalKind,
  rexOpenLinks: isRexOpenLinks,
  autoReconnectRemote: isBoolean,
  sshKeepaliveIntervalSeconds: numericRange(0, MAX_SSH_KEEPALIVE_INTERVAL_SECONDS, true),
  sshSessionSummary: isBoolean,
  rememberPasswordsByDefault: isBoolean,
  newSshHostStorage: isNewSshHostStorage,
  x11Enabled: isPlatformSwitch,
  x11ForwardByDefault: isPlatformSwitch,
  x11ClipboardSharing: isBoolean,
  notifyOnNewVersion: isBoolean,
  restoreScrollback: isBoolean,
  splitInheritsSession: isBoolean,
  groupTabs: isBoolean,
  tabNumberVisibility: isTabNumberVisibility,
  macOptionAsMeta: isMacOptionAsMeta,
  rdpMacCommandShortcuts: isBoolean,
  keybindings: validKeybindings,
  commandButtons: 'custom',
  commandButtonGroups: 'custom',
  selectedCommandButtonGroup: 'custom',
  showCommandBar: isBoolean,
  commandBarPosition: isCommandBarPosition,
  showStatusBar: isBoolean,
  statusBarItems: isStatusBarItemList,
  monitorColumns: isMonitorColumnList,
  monitorSort: isMonitorSort,
  monitorIntervalMs: isMonitorInterval,
  monitorKeptHosts: (v): v is string[] =>
    boundedArray(v, 10_000) && v.every((key) => typeof key === 'string' && key.length <= 400),
  keywordHighlights: (v): v is PrefsState['keywordHighlights'] =>
    boundedArray(v, 100) && v.every(validKeywordHighlight),
  keywordHighlightProfiles: isKeywordHighlightProfileArray,
  sidebarCollapsed: isBoolean,
  sidebarPosition: isSidebarPosition,
  sidebarOpenGesture: isSidebarOpenGesture,
  sidebarRailPinned: isBoolean,
  sidebarHostView: isSidebarHostView,
  sidebarHostGrouping: isSidebarHostGrouping,
  hostsTabView: isHostsTabView,
  hostsTabSort: 'custom',
  sidebarWidth: numericRange(MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH),
  sidebarCollapsedFolders: boundedPathList,
  sidebarFolderStyles: validFolderStyles,
  sidebarFolderOrder: validFolderOrder,
  sidebarEmptyFolders: boundedPathList,
  showHiddenFiles: isBoolean,
  fileBrowserView: isFileBrowserView,
  fileBrowserOpenGesture: isFileOpenGesture,
  fileBrowserLocalSide: isBoolean,
  environmentsPanelWidth: numericRange(MIN_ENVIRONMENTS_PANEL_WIDTH, 10_000),
  workloadGrouping: isWorkloadGrouping,
  srLanguageServer: isBoolean,
  // Follows the screen in front of this computer.
  interfaceZoom: 'local',
  // A diagnostic switch for one computer, not a way of working.
  debugMode: 'local',
} as const satisfies PreferenceRules;

type PreferenceKey = keyof typeof PREFERENCE_RULES;
type BackedUpPreferenceKey = {
  [Key in PreferenceKey]: (typeof PREFERENCE_RULES)[Key] extends 'local' ? never : Key;
}[PreferenceKey];

/** The settings a backup carries, in the order the file lists them. */
export const PREFERENCE_KEYS = (Object.keys(PREFERENCE_RULES) as PreferenceKey[]).filter(
  (key): key is BackedUpPreferenceKey => PREFERENCE_RULES[key] !== 'local',
);

export type BackupPreferences = Pick<PrefsState, BackedUpPreferenceKey>;

export function backupPreferences(): BackupPreferences {
  const prefs = usePrefsStore.getState();
  return Object.fromEntries(
    PREFERENCE_KEYS.map((key) => [key, prefs[key]]),
  ) as BackupPreferences;
}

/** Keep the key and its value type paired while restoring individual settings. */
function copyValidated<K extends BackedUpPreferenceKey>(
  output: Partial<BackupPreferences>,
  input: BackupPreferences,
  key: K,
): void {
  const valid = PREFERENCE_RULES[key];
  if (valid !== 'custom' && valid(input[key])) output[key] = input[key];
}

/**
 * The second half of the restore barrier, next to `parseTransferDocument`:
 * structure is validated there, individual values here. Anything that fails
 * is dropped rather than rejecting the whole backup.
 */
export function sanitizePreferences(
  input: BackupPreferences & { terminalScheme?: unknown },
): Partial<PrefsState> {
  const output: Partial<PrefsState> = {};
  for (const key of PREFERENCE_KEYS) copyValidated(output, input, key);

  const lightTheme = savedThemeId('light', input.lightTheme);
  const darkTheme = savedThemeId('dark', input.darkTheme);
  if (lightTheme) output.lightTheme = lightTheme;
  if (darkTheme) output.darkTheme = darkTheme;
  for (const key of ['lightTerminalScheme', 'darkTerminalScheme'] as const) {
    if (validTerminalSchemePreference(input[key])) output[key] = input[key];
    else if (validTerminalSchemePreference(input.terminalScheme)) output[key] = input.terminalScheme;
  }
  if (
    typeof input.defaultLocalShellProfileId === 'string' &&
    input.defaultLocalShellProfileId.length <= 200 &&
    (!input.defaultLocalShellProfileId ||
      output.localShellProfiles?.some(
        (profile) => profile.id === input.defaultLocalShellProfileId,
      ))
  ) {
    output.defaultLocalShellProfileId = input.defaultLocalShellProfileId;
  }
  const wslHostPlacement = sanitizeWslHostPlacement(input.wslHostPlacement);
  if (wslHostPlacement) output.wslHostPlacement = wslHostPlacement;
  if (input.confirmDisconnectOnClose === undefined && isBoolean(input.confirmCloseConnected)) {
    output.confirmDisconnectOnClose = input.confirmCloseConnected;
  }
  if (isSourceControlHostList(input.sourceControlOffHosts)) {
    output.sourceControlOffHosts = input.sourceControlOffHosts.map(({ key, label }) => ({ key, label }));
  }
  // Buttons are checked against the groups in the same backup; one from an
  // older release has none, so its buttons all land in the default group.
  const commandButtonGroups = normalizeCommandButtonGroups(input.commandButtonGroups);
  if (commandButtonGroups) output.commandButtonGroups = commandButtonGroups;
  const commandButtons = normalizeCommandButtons(
    input.commandButtons,
    commandButtonGroups ?? [DEFAULT_COMMAND_GROUP],
  );
  if (commandButtons) output.commandButtons = commandButtons;
  if (
    typeof input.selectedCommandButtonGroup === 'string' &&
    commandButtonGroups?.some((group) => group.id === input.selectedCommandButtonGroup)
  ) {
    output.selectedCommandButtonGroup = input.selectedCommandButtonGroup;
  }
  if (isHostsTableSort(input.hostsTabSort)) {
    output.hostsTabSort = {
      ...(input.hostsTabSort.column ? { column: input.hostsTabSort.column } : {}),
      descending: input.hostsTabSort.descending,
    };
  }
  return output;
}

/** Chords per command: bounded, and strings throughout. The keymap ignores what it cannot read. */
function validKeybindings(value: unknown): value is Record<string, string[]> {
  if (!isRecord(value) || Object.keys(value).length > 1_000) return false;
  return Object.entries(value).every(
    ([command, chords]) =>
      command.length <= 200 &&
      boundedArray(chords, 20) &&
      chords.every((chord) => typeof chord === 'string' && chord.length <= 100),
  );
}

function validTerminalSchemePreference(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 100;
}

function validFolderOrder(value: unknown): value is Record<string, string[]> {
  if (!isRecord(value) || Object.keys(value).length > 500) return false;
  return Object.entries(value).every(
    ([key, keys]) => key.length <= 400 && boundedPathList(keys),
  );
}

/** Folder keys and paths: bounded in both count and length. */
function boundedPathList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 500 &&
    value.every((entry) => typeof entry === 'string' && entry.length <= 400)
  );
}

function validFolderStyles(value: unknown): value is Record<string, FolderStyle> {
  if (!isRecord(value) || Object.keys(value).length > 500) return false;
  return Object.entries(value).every(
    ([key, style]) =>
      key.length <= 400 &&
      isRecord(style) &&
      (style.color === undefined || validHexColor(style.color)) &&
      (style.icon === undefined ||
        (typeof style.icon === 'string' && isFolderIconId(style.icon))),
  );
}

function validKeywordHighlight(value: unknown): boolean {
  return (
    isRecord(value) &&
    nonEmptyString(value.id) &&
    (value.name === undefined ||
      (typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 100)) &&
    typeof value.keyword === 'string' &&
    value.keyword.length > 0 &&
    value.keyword.length <= 500 &&
    validHexColor(value.foreground) &&
    (value.background === undefined || validHexColor(value.background)) &&
    typeof value.caseSensitive === 'boolean' &&
    typeof value.wholeWord === 'boolean' &&
    (value.regex === undefined || typeof value.regex === 'boolean')
  );
}

function validHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}
