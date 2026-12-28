import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { APP_THEMES, savedThemeId, themeForMode, type ThemePreferences } from '../appearance.js';
import { DEFAULT_SIDEBAR_WIDTH } from '../sidebar-width.js';
import {
  isFileBrowserView,
  isFileOpenGesture,
  type FileBrowserView,
  type FileOpenGesture,
} from '../sftp-view.js';
import {
  DEFAULT_HOSTS_TABLE_SORT,
  isHostsTableSort,
  type HostsTableSort,
} from '../hosts-table-sort.js';
import {
  DEFAULT_ENVIRONMENTS_PANEL_WIDTH,
  MIN_ENVIRONMENTS_PANEL_WIDTH,
} from '../environments-panel-width.js';
import { muxusStateStorage, onStateItemChange } from './persist-storage.js';
import { isStatusBarItemList, STATUS_BAR_ITEMS, type StatusBarItem } from '../host-stats.js';
import {
  DEFAULT_HOST_MONITOR_INTERVAL_MS,
  DEFAULT_MONITOR_COLUMNS,
  DEFAULT_MONITOR_SORT,
  isMonitorColumnList,
  isMonitorInterval,
  isMonitorSort,
  type MonitorColumn,
  type MonitorSort,
} from '../host-monitor.js';
import {
  BUILTIN_HIGHLIGHT_PROFILES,
  withBuiltinHighlightProfiles,
  withBuiltinRuleNames,
} from '../builtin-highlight-profiles.js';
import {
  DEFAULT_COMMAND_GROUP,
  DEFAULT_COMMAND_GROUP_ID,
  normalizeCommandButtonGroups,
  normalizeCommandButtons,
  type CommandButtonColor,
} from '../command-buttons.js';
import { isKeywordHighlightProfileArray } from '../highlight-profiles.js';
import {
  isCustomTerminalSchemeArray,
  terminalSchemesFromCustom,
  type CustomTerminalScheme,
} from '../terminal/custom-schemes.js';
import type { TerminalScheme } from '../terminal/palette.js';
import {
  MAX_PASTE_CHAR_DELAY_MS,
  MAX_PASTE_LINE_DELAY_MS,
  validPasteDelay,
  type KeywordHighlightProfile,
  type KeywordHighlightRule,
} from '@muxus/shared';
import {
  DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS,
  MAX_SSH_KEEPALIVE_INTERVAL_SECONDS,
} from '@muxus/shared';

/** How often connected hosts are read again; 0 reads them only when they connect. */
export const ENVIRONMENT_REFRESH_SECONDS = [0, 15, 30, 60, 120, 300] as const;
/** How often the source control view and its badge refresh. Zero turns off polling. */
export const SOURCE_CONTROL_REFRESH_SECONDS = [0, 5, 10, 30, 60] as const;

/** A host source control leaves alone, with the name it had when that was chosen. */
export interface SourceControlHostChoice {
  key: string;
  label: string;
}

export function isSourceControlHostList(value: unknown): value is SourceControlHostChoice[] {
  return (
    Array.isArray(value) &&
    value.length <= 500 &&
    value.every(
      (entry) =>
        !!entry &&
        typeof entry === 'object' &&
        typeof (entry as SourceControlHostChoice).key === 'string' &&
        typeof (entry as SourceControlHostChoice).label === 'string',
    )
  );
}

export type ThemeMode = 'light' | 'dark' | 'os';
export type EffectiveThemeMode = Exclude<ThemeMode, 'os'>;
export type RightClickAction = 'copy-paste' | 'paste' | 'menu';
export type MiddleClickAction = 'paste' | 'none';
export type TerminalFileLinkActivation = 'direct' | 'alt' | 'ctrl' | 'meta';
export type TabNumberVisibility = 'shortcut' | 'always';
/**
 * Which Option keys of a Mac send Meta (the shell's Alt) in the terminal.
 * The others keep typing the characters of the keyboard layout.
 */
export type MacOptionAsMeta = 'off' | 'left' | 'right' | 'both';
/** Window edge the hosts sidebar docks against. */
export type SidebarPosition = 'left' | 'right';
/** Where the saved-command bar sits relative to the pane canvas. */
export type CommandBarPosition = 'top' | 'bottom';
/** Click that opens a sidebar entry; with double-click, a single click selects. */
export type SidebarOpenGesture = 'click' | 'double-click';
/** How the sidebar lays the hosts out: the folder tree, one flat list, or one folder at a time. */
export type SidebarHostView = 'tree' | 'list' | 'scope';
/** What the flat host list is grouped by. */
export type SidebarHostGrouping = 'recent' | 'name' | 'kind';
export type WorkloadGrouping = 'host' | 'tool';
/** How the hosts tab shows the hosts. */
export type HostsTabView = 'cards' | 'table';
/** Where the host editor saves a new SSH host unless told otherwise. */
export type NewSshHostStorage = 'openssh' | 'muxus';
/**
 * What a new terminal is: an ordinary one, which ends with its tab, or a
 * session that runs on, kept by the host's Rex server or by its tmux where
 * the host has the one named. `ask` opens an ordinary one too, and has the +
 * of a row ask which it should be where the host has either.
 */
export type NewTerminalKind = 'normal' | 'rex' | 'tmux' | 'ask';
/** The × on a tab or pane attached to a Rex or tmux terminal. */
export type KeptTabCloseAction = 'ask' | 'detach' | 'end';
/** What happens to a link a program in a Rex terminal asks to have opened here. */
export type RexOpenLinks = 'ask' | 'open' | 'never';

export const DEFAULT_INACTIVE_PANE_DIM_STRENGTH = 0.15;
export const MIN_INACTIVE_PANE_DIM_STRENGTH = 0.1;
export const MAX_INACTIVE_PANE_DIM_STRENGTH = 0.6;
export { DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS };

/**
 * SSH keepalive fallback as wire fields for a connect or dial message, read
 * at send time so the current preference applies. Empty when the preference
 * says the OpenSSH configuration alone decides.
 */
export function sshKeepalivePrefField(): { keepaliveIntervalSeconds?: number } {
  const interval = usePrefsStore.getState().sshKeepaliveIntervalSeconds;
  // Explicit undefined (dropped by JSON serialization) so a stale field on a
  // persisted profile can never outvote a disabled preference.
  return { keepaliveIntervalSeconds: interval > 0 ? interval : undefined };
}

/** Keep hand-edited or older persisted values from making a pane illegible. */
export function clampInactivePaneDimStrength(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_INACTIVE_PANE_DIM_STRENGTH;
  return Math.min(
    MAX_INACTIVE_PANE_DIM_STRENGTH,
    Math.max(MIN_INACTIVE_PANE_DIM_STRENGTH, value),
  );
}

/** Presentation-only opacity for one pane; terminal buffers remain untouched. */
export function paneFocusOpacity(
  emphasized: boolean,
  dimInactivePanes: boolean,
  dimStrength: number,
): number {
  return emphasized || !dimInactivePanes ? 1 : 1 - clampInactivePaneDimStrength(dimStrength);
}

/** Presentation of one sidebar folder. Folders are paths, not records, so
 *  their looks cannot hang off a host and live here instead. */
export interface FolderStyle {
  color?: string;
  icon?: string;
}

export interface CommandButton {
  id: string;
  label: string;
  command: string;
  /** Append an Enter keystroke after sending the saved command. */
  sendEnter: boolean;
  /** Group the button is filed under; absent means the default group. */
  groupId?: string;
  /** Accent from the command button palette; absent keeps the plain look. */
  color?: CommandButtonColor;
  /**
   * Named vault secret the button types instead of `command`. Only the id is
   * stored; the backend types the value, and `sendEnter` adds Enter after it.
   */
  secretId?: string;
  /** Chord that runs the button in the focused session; absent leaves it unbound. */
  shortcut?: string;
}

/** A named set of command buttons the bar shows one at a time. */
export interface CommandButtonGroup {
  id: string;
  name: string;
}

/**
 * Where a WSL distribution is filed among the hosts: the folder it was moved
 * into and its place among its neighbours. A distribution is installed, not
 * saved, so this is all that is kept of it.
 */
export interface WslHostPlacement {
  /** The folder path, as a saved host's group; absent for none. */
  group?: string;
  sortOrder?: number;
}

export function sanitizeWslHostPlacement(value: unknown): Record<string, WslHostPlacement> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const placement: Record<string, WslHostPlacement> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!key.startsWith('wsl:') || !entry || typeof entry !== 'object') continue;
    const { group, sortOrder } = entry as Record<string, unknown>;
    const kept: WslHostPlacement = {
      ...(typeof group === 'string' && group.trim() && group.length <= 300 ? { group } : {}),
      ...(typeof sortOrder === 'number' && Number.isFinite(sortOrder) ? { sortOrder } : {}),
    };
    if (Object.keys(kept).length > 0) placement[key] = kept;
  }
  return placement;
}

/** A reusable local terminal launch configuration. Arguments stay structured
 * so paths and values containing spaces are never reparsed as a command line. */
export interface LocalShellProfileConfig {
  id: string;
  name: string;
  shell: string;
  args: string[];
  cwd: string;
  startupCommand: string;
}

/** Bundled icon-only fallback covering Nerd Font and Powerline glyphs. */
export const TERMINAL_SYMBOL_FONT = '"Pure Nerd Font"';

/**
 * Bundled Box Drawing and Block Elements cut to the JetBrains Mono cell. The
 * bundled JetBrains Mono subsets leave that range out, and the symbol font's
 * glyphs for it are an em wide, which breaks block art and frame lines.
 */
export const TERMINAL_BOX_FONT = '"Muxus Box Drawing"';

/** Fallback stack appended after the user's chosen family. */
export const MONO_FONT_FALLBACK = `"JetBrains Mono", ${TERMINAL_BOX_FONT}, ${TERMINAL_SYMBOL_FONT}, "Noto Sans Mono", "DejaVu Sans Mono", "Liberation Mono", monospace`;

/** CSS font-family stack for the terminal given the fontFamily pref. */
export function terminalFontStack(family: string): string {
  const trimmed = family.trim();
  if (!trimmed) return MONO_FONT_FALLBACK;
  const quoted = /[ ]/.test(trimmed) && !/^["']/.test(trimmed) ? `"${trimmed}"` : trimmed;
  return quoted === '"JetBrains Mono"' || quoted === 'monospace' ? MONO_FONT_FALLBACK : `${quoted}, ${MONO_FONT_FALLBACK}`;
}

export interface PrefsState extends ThemePreferences {
  themeMode: ThemeMode;
  /** Base font size for the terminal. */
  monoFontSize: number;
  /** Terminal font family; bundled text and symbol fonts remain as fallbacks. */
  fontFamily: string;
  /** Terminal line height multiplier (1.0 = font metrics). */
  lineHeight: number;
  /** An empty scheme follows the matching app theme in that mode. */
  lightTerminalScheme: string;
  darkTerminalScheme: string;
  /** Color schemes the user created or imported, offered next to the built-in ones. */
  customTerminalSchemes: CustomTerminalScheme[];
  /** Terminal text color; empty follows the color scheme's foreground. */
  fontColor: string;
  /** Terminal background color; empty follows the color scheme's background. */
  backgroundColor: string;
  /** Scrollback lines kept per terminal. */
  scrollback: number;
  cursorBlink: boolean;
  cursorStyle: 'block' | 'underline' | 'bar';
  /** Render terminals on the GPU via WebGL (the default); off keeps the DOM renderer. */
  webglRenderer: boolean;
  /** Local terminal shell; 'auto' lets the server pick the login shell. */
  localShell: string;
  /** Named alternatives offered wherever a local terminal can be launched. */
  localShellProfiles: LocalShellProfileConfig[];
  /** Empty selects the legacy automatic/custom localShell preference. */
  defaultLocalShellProfileId: string;
  /** Offer installed WSL distributions next to the saved profiles (Windows). */
  showWslDistributions: boolean;
  /** Where each listed WSL distribution is filed among the hosts, by its host key. */
  wslHostPlacement: Record<string, WslHostPlacement>;
  /** Copy the selection to the clipboard as soon as it is made. */
  copyOnSelect: boolean;
  /** Let terminal applications replace the system clipboard via OSC 52. */
  allowOsc52ClipboardWrite: boolean;
  /** Right-click: copy selection / paste (terminal convention), always paste, or context menu. */
  rightClickAction: RightClickAction;
  /** Middle-click: paste, or leave the click alone. */
  middleClickAction: MiddleClickAction;
  /** Mouse gesture that opens a detected terminal file path or web URL. */
  terminalFileLinkActivation: TerminalFileLinkActivation;
  /** Preview multiline pastes before they can run several shell commands. */
  pasteWarnMultiline: boolean;
  /** Preview any paste with invisible or look-alike characters, even a single line. */
  pasteWarnLookalikes: boolean;
  /** Wait after each pasted line, in milliseconds; hosts may set their own. */
  pasteLineDelayMs: number;
  /** Wait after each pasted character, in milliseconds; hosts may set their own. */
  pasteCharDelayMs: number;
  /** Ask before ending an ordinary local or SSH terminal. */
  confirmCloseConnected: boolean;
  /** Ask before closing a remote desktop, management session or console. */
  confirmDisconnectOnClose: boolean;
  /** Close a tab whose shell exits with status 0 instead of offering to reconnect. */
  closeTabOnCleanExit: boolean;
  /** Show what programs report with OSC 7501 (working, waiting, done) on their tab. */
  showProgramStatus: boolean;
  /** Find the containers, clusters, labs and VMs of this computer and of connected SSH hosts. */
  discoverEnvironments: boolean;
  /** Read connected hosts' containers, clusters and VMs again this often; 0 only on connect. */
  environmentRefreshSeconds: number;
  /** The source control view: git status of the folders open in sessions. Off, git is never run. */
  sourceControlEnabled: boolean;
  /** Source control also reads the folders of SSH sessions, not only local ones. */
  sourceControlRemote: boolean;
  /** Refresh the view or its badge while the window has focus. Zero turns off polling. */
  sourceControlRefreshSeconds: number;
  /** SSH hosts source control never runs git on. */
  sourceControlOffHosts: SourceControlHostChoice[];
  /**
   * Connect in the background to the hosts whose Rex and tmux sessions the
   * sidebar lists, where the login asks nothing, so the list shows them as
   * they are.
   */
  rexStayConnected: boolean;
  /** Ask before ending a Rex or tmux session, or closing one of its windows or terminals, on the server. */
  confirmRexEnd: boolean;
  keptTabCloseAction: KeptTabCloseAction;
  /**
   * What opening a terminal starts, on this computer and on a host: `rex`
   * makes it a session of its own on the Rex server wherever Rex was found,
   * `tmux` one in tmux wherever that was, and an ordinary terminal
   * everywhere else. Only `ask` has the + of a row offer the kinds there
   * are; with the others it opens the kind chosen here.
   */
  newTerminals: NewTerminalKind;
  /**
   * What happens when a program in a Rex terminal asks for a link to be
   * opened on this computer (`rex open`, `$BROWSER`): a question first, the
   * browser right away, or nothing, which the program is told.
   */
  rexOpenLinks: RexOpenLinks;
  /** Dial remote sessions on workspace restore and retry dropped connections. */
  autoReconnectRemote: boolean;
  /** SSH keepalive fallback in seconds; zero relies entirely on ssh_config. */
  sshKeepaliveIntervalSeconds: number;
  /** Print the route, encryption and active features when an SSH session connects. */
  sshSessionSummary: boolean;
  /** Pre-select "Remember this password" on password prompts. */
  rememberPasswordsByDefault: boolean;
  /** Storage the host editor starts with for a new SSH host. */
  newSshHostStorage: NewSshHostStorage;
  /** X11 forwarding master switch; null follows the platform default (off on macOS). */
  x11Enabled: boolean | null;
  /** Forward X11 for hosts without ForwardX11; null follows the platform default. */
  x11ForwardByDefault: boolean | null;
  /** Bridge the bundled Windows X server to the system clipboard (read and write). */
  x11ClipboardSharing: boolean;
  /** Show a notification at startup when a newer release is available. */
  notifyOnNewVersion: boolean;
  /** Persist recent terminal output and replay it on restore and reconnect. */
  restoreScrollback: boolean;
  /** Scale of the whole interface, 1 = 100%. */
  interfaceZoom: number;
  /** Splitting a pane opens a second session on the same host. */
  splitInheritsSession: boolean;
  /** One shared strip with per-target layouts and optional group headers. */
  groupTabs: boolean;
  /** When window-wide shortcut numbers are shown on terminal tabs. */
  tabNumberVisibility: TabNumberVisibility;
  /** Option keys that send Meta in the terminal; only read on macOS. */
  macOptionAsMeta: MacOptionAsMeta;
  /** Command with C, X, V, A, Z or F reaches an RDP desktop as Ctrl with that key; only read on macOS. */
  rdpMacCommandShortcuts: boolean;
  /** Draw a theme-accented border around focused and multi-exec panes in a split layout. */
  activePaneBorder: boolean;
  /** Reduce the presentation opacity of panes that do not receive keyboard input. */
  dimInactivePanes: boolean;
  /** Fraction removed from inactive-pane opacity while dimming is enabled. */
  inactivePaneDimStrength: number;
  /**
   * Chords per command id, replacing that command's defaults. An empty array
   * unbinds the command; commands absent from the map keep their defaults.
   */
  keybindings: Record<string, string[]>;
  /** One-click commands shown in the action bar, in order within each group. */
  commandButtons: CommandButton[];
  /** Command button groups in menu order; the default group is always first. */
  commandButtonGroups: CommandButtonGroup[];
  /** Group the bar shows for sessions whose host does not choose one. */
  selectedCommandButtonGroup: string;
  /** Show saved commands as buttons beside the terminals in addition to the keyboard menu. */
  showCommandBar: boolean;
  /** Dock the command bar above or below the pane canvas. */
  commandBarPosition: CommandBarPosition;
  /** Show the active session's host statistics along the bottom of the window. */
  showStatusBar: boolean;
  /** What the status bar shows, in bar order. */
  statusBarItems: StatusBarItem[];
  /** The host monitor's columns after the host's name, in table order. */
  monitorColumns: MonitorColumn[];
  /** The column the host monitor is ordered by. */
  monitorSort: MonitorSort;
  /** How often the host monitor reads each host, in milliseconds. */
  monitorIntervalMs: number;
  /**
   * Hosts, by their sidebar key, the monitor connects to by itself while it
   * is open. Every other host is only read while a session is connected.
   */
  monitorKeptHosts: string[];
  /** Rules applied to every terminal; hosts may add to or replace these. */
  keywordHighlights: KeywordHighlightRule[];
  /** Named rule sets referenced by saved-host highlighting metadata. */
  keywordHighlightProfiles: KeywordHighlightProfile[];
  /** Whether the whole hosts sidebar is hidden — not to be confused with
   *  sidebarCollapsedFolders, which collapses individual folders inside it. */
  sidebarCollapsed: boolean;
  /** Which side of the window the hosts sidebar docks on. */
  sidebarPosition: SidebarPosition;
  /** Whether a sidebar entry opens on a single click or on a double-click. */
  sidebarOpenGesture: SidebarOpenGesture;
  /** Whether the sidebar rail shows its labels beside the icons. */
  sidebarRailPinned: boolean;
  /** How the sidebar lays the hosts out. */
  sidebarHostView: SidebarHostView;
  /** What the sidebar's flat host list is grouped by. */
  sidebarHostGrouping: SidebarHostGrouping;
  /** Cards or a table in the hosts tab. */
  hostsTabView: HostsTabView;
  /** Column the hosts tab's table is sorted by; arranged by folder until one is picked. */
  hostsTabSort: HostsTableSort;
  /** Width of the sessions and hosts sidebar. */
  sidebarWidth: number;
  /** Folder keys the user collapsed. Absent means expanded, so a new folder
   *  shows its contents the first time it appears. */
  sidebarCollapsedFolders: string[];
  /** Colour and icon per folder key. */
  sidebarFolderStyles: Record<string, FolderStyle>;
  /** Manual sibling order per parent folder key: parent → ordered child keys.
   *  Folders missing from a list fall back to alphabetical, after the ranked
   *  ones — the same rule hosts already follow with sortOrder. */
  sidebarFolderOrder: Record<string, string[]>;
  /** Folders the user created that hold no host yet; canonical paths, since an
   *  empty folder has no host to carry its label. */
  sidebarEmptyFolders: string[];
  /** List names starting with a dot in every file browser. */
  showHiddenFiles: boolean;
  /** How every file browser lays a folder out. */
  fileBrowserView: FileBrowserView;
  /** Whether a file or folder opens on a single click or on a double-click. */
  fileBrowserOpenGesture: FileOpenGesture;
  /** Show a second side beside a session's files, to copy between the two: this computer's, until another is picked. */
  fileBrowserLocalSide: boolean;
  /** Width of the containers and VMs panel. */
  environmentsPanelWidth: number;
  /** Browse the tools on a host, or the hosts running a tool. */
  workloadGrouping: WorkloadGrouping;
  /** Check Nokia SR OS and SR Linux config files with the srpls language server. */
  srLanguageServer: boolean;
  /** Verbose diagnostic logging plus access to the log viewer and export. */
  debugMode: boolean;
  set: (patch: Partial<Omit<PrefsState, 'set'>>) => void;
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'os' || value === 'dark';
}

export function isTabNumberVisibility(value: unknown): value is TabNumberVisibility {
  return value === 'shortcut' || value === 'always';
}

export function isMacOptionAsMeta(value: unknown): value is MacOptionAsMeta {
  return value === 'off' || value === 'left' || value === 'right' || value === 'both';
}

export function isSidebarPosition(value: unknown): value is SidebarPosition {
  return value === 'left' || value === 'right';
}

export function isCommandBarPosition(value: unknown): value is CommandBarPosition {
  return value === 'top' || value === 'bottom';
}

export function isSidebarOpenGesture(value: unknown): value is SidebarOpenGesture {
  return value === 'click' || value === 'double-click';
}

export function isNewTerminalKind(value: unknown): value is NewTerminalKind {
  return value === 'normal' || value === 'rex' || value === 'tmux' || value === 'ask';
}

export function isKeptTabCloseAction(value: unknown): value is KeptTabCloseAction {
  return value === 'ask' || value === 'detach' || value === 'end';
}

export function isRexOpenLinks(value: unknown): value is RexOpenLinks {
  return value === 'ask' || value === 'open' || value === 'never';
}

export function isSidebarHostView(value: unknown): value is SidebarHostView {
  return value === 'tree' || value === 'list' || value === 'scope';
}

export function isSidebarHostGrouping(value: unknown): value is SidebarHostGrouping {
  return value === 'recent' || value === 'name' || value === 'kind';
}

export function isWorkloadGrouping(value: unknown): value is WorkloadGrouping {
  return value === 'host' || value === 'tool';
}

export function isHostsTabView(value: unknown): value is HostsTabView {
  return value === 'cards' || value === 'table';
}

export function isNewSshHostStorage(value: unknown): value is NewSshHostStorage {
  return value === 'openssh' || value === 'muxus';
}

export function isTerminalFileLinkActivation(
  value: unknown,
): value is TerminalFileLinkActivation {
  return value === 'direct' || value === 'alt' || value === 'ctrl' || value === 'meta';
}

export function terminalSchemeIdForMode(
  prefs: Pick<PrefsState, 'lightTerminalScheme' | 'darkTerminalScheme'> & Partial<ThemePreferences>,
  mode: EffectiveThemeMode,
): string {
  const pinned = mode === 'light' ? prefs.lightTerminalScheme : prefs.darkTerminalScheme;
  return pinned || themeForMode(prefs, mode).terminalScheme;
}

/** The user's custom schemes, ready for the terminal and the scheme pickers. */
export function useCustomTerminalSchemes(): readonly TerminalScheme[] {
  return terminalSchemesFromCustom(usePrefsStore((prefs) => prefs.customTerminalSchemes));
}

/**
 * Remove a custom scheme. A terminal theme that was set to it returns to its
 * default; hosts assigned to it fall back to the application setting on
 * their own.
 */
export function withoutCustomTerminalScheme(
  prefs: Pick<
    PrefsState,
    'customTerminalSchemes' | 'lightTerminalScheme' | 'darkTerminalScheme'
  >,
  id: string,
): Partial<PrefsState> {
  const defaults = usePrefsStore.getInitialState();
  return {
    customTerminalSchemes: prefs.customTerminalSchemes.filter((scheme) => scheme.id !== id),
    ...(prefs.lightTerminalScheme === id
      ? { lightTerminalScheme: defaults.lightTerminalScheme }
      : {}),
    ...(prefs.darkTerminalScheme === id
      ? { darkTerminalScheme: defaults.darkTerminalScheme }
      : {}),
  };
}

/** Upgrade persisted preferences without mutating the storage snapshot. */
export function migratePrefsState(persisted: unknown, version: number): unknown {
  if (persisted === null || typeof persisted !== 'object') return persisted;
  const state = { ...persisted } as Partial<PrefsState> & {
    terminalScheme?: unknown;
    termName?: unknown;
  };
  // A missing or invalid value falls through to the store's System default.
  if (!isThemeMode(state.themeMode)) delete state.themeMode;
  state.lightTheme = savedThemeId('light', state.lightTheme);
  state.darkTheme = savedThemeId('dark', state.darkTheme);
  if (!state.lightTheme) delete state.lightTheme;
  if (!state.darkTheme) delete state.darkTheme;
  // v20 saved Cloud alongside both Graphite and the original Dark by default.
  // Move that pair once so a later explicit choice of Cloud still sticks.
  if (version === 20 && state.lightTheme === 'cloud' && state.darkTheme === 'dark') {
    state.lightTheme = 'light';
  }
  if (!isTabNumberVisibility(state.tabNumberVisibility)) delete state.tabNumberVisibility;
  if (!isMacOptionAsMeta(state.macOptionAsMeta)) delete state.macOptionAsMeta;
  if (typeof state.rdpMacCommandShortcuts !== 'boolean') delete state.rdpMacCommandShortcuts;
  if (!isSidebarPosition(state.sidebarPosition)) delete state.sidebarPosition;
  if (!isCommandBarPosition(state.commandBarPosition)) delete state.commandBarPosition;
  // The file browser once had a place beside its terminal and a width for it.
  delete (state as { fileBrowserPosition?: unknown }).fileBrowserPosition;
  delete (state as { sftpPanelWidth?: unknown }).sftpPanelWidth;
  // Hiding the sidebar used to hide the hosts and nothing else. It now holds
  // settings, files, tunnels and the rest of what the top bar had, so a window
  // that hid it before meets it shown once and can hide it again.
  if (version < 18) delete state.sidebarCollapsed;
  if (!isSidebarOpenGesture(state.sidebarOpenGesture)) delete state.sidebarOpenGesture;
  if (typeof state.sidebarRailPinned !== 'boolean') delete state.sidebarRailPinned;
  if (!isSidebarHostView(state.sidebarHostView)) delete state.sidebarHostView;
  if (!isSidebarHostGrouping(state.sidebarHostGrouping)) delete state.sidebarHostGrouping;
  if (!isWorkloadGrouping(state.workloadGrouping)) delete state.workloadGrouping;
  if (!isHostsTabView(state.hostsTabView)) delete state.hostsTabView;
  if (!isHostsTableSort(state.hostsTabSort)) delete state.hostsTabSort;
  if (!isTerminalFileLinkActivation(state.terminalFileLinkActivation)) {
    delete state.terminalFileLinkActivation;
  }
  if (
    typeof state.sshKeepaliveIntervalSeconds !== 'number' ||
    !Number.isInteger(state.sshKeepaliveIntervalSeconds) ||
    state.sshKeepaliveIntervalSeconds < 0 ||
    state.sshKeepaliveIntervalSeconds > MAX_SSH_KEEPALIVE_INTERVAL_SECONDS
  ) {
    delete state.sshKeepaliveIntervalSeconds;
  }
  if (typeof state.sshSessionSummary !== 'boolean') delete state.sshSessionSummary;
  if (typeof state.confirmCloseConnected !== 'boolean') delete state.confirmCloseConnected;
  if (version < 19 && state.confirmDisconnectOnClose === undefined) {
    state.confirmDisconnectOnClose = state.confirmCloseConnected;
  }
  if (typeof state.confirmDisconnectOnClose !== 'boolean') delete state.confirmDisconnectOnClose;
  if (typeof state.closeTabOnCleanExit !== 'boolean') delete state.closeTabOnCleanExit;
  if (typeof state.showProgramStatus !== 'boolean') delete state.showProgramStatus;
  if (typeof state.discoverEnvironments !== 'boolean') delete state.discoverEnvironments;
  if (typeof state.sourceControlEnabled !== 'boolean') delete state.sourceControlEnabled;
  if (typeof state.sourceControlRemote !== 'boolean') delete state.sourceControlRemote;
  if (
    typeof state.sourceControlRefreshSeconds !== 'number' ||
    !(SOURCE_CONTROL_REFRESH_SECONDS as readonly number[]).includes(state.sourceControlRefreshSeconds)
  ) {
    delete state.sourceControlRefreshSeconds;
  }
  if (!isSourceControlHostList(state.sourceControlOffHosts)) delete state.sourceControlOffHosts;
  // Earlier versions wrote true by default, even when nobody chose background SSH.
  if (version < 22 || typeof state.rexStayConnected !== 'boolean') delete state.rexStayConnected;
  if (typeof state.confirmRexEnd !== 'boolean') delete state.confirmRexEnd;
  if (!isKeptTabCloseAction(state.keptTabCloseAction)) delete state.keptTabCloseAction;
  if (!isNewTerminalKind(state.newTerminals)) delete state.newTerminals;
  if (!isRexOpenLinks(state.rexOpenLinks)) delete state.rexOpenLinks;
  if (
    typeof state.environmentsPanelWidth !== 'number' ||
    !Number.isFinite(state.environmentsPanelWidth) ||
    state.environmentsPanelWidth < MIN_ENVIRONMENTS_PANEL_WIDTH
  ) {
    delete state.environmentsPanelWidth;
  }
  if (
    typeof state.environmentRefreshSeconds !== 'number' ||
    !(ENVIRONMENT_REFRESH_SECONDS as readonly number[]).includes(state.environmentRefreshSeconds)
  ) {
    delete state.environmentRefreshSeconds;
  }
  if (!validPasteDelay(state.pasteLineDelayMs, MAX_PASTE_LINE_DELAY_MS)) {
    delete state.pasteLineDelayMs;
  }
  if (!validPasteDelay(state.pasteCharDelayMs, MAX_PASTE_CHAR_DELAY_MS)) {
    delete state.pasteCharDelayMs;
  }
  if (typeof state.showStatusBar !== 'boolean') delete state.showStatusBar;
  if (!isStatusBarItemList(state.statusBarItems)) delete state.statusBarItems;
  if (!isMonitorColumnList(state.monitorColumns)) delete state.monitorColumns;
  // Every saved setting took a copy of the default columns along, Uptime among
  // them until v23. That copy was never a choice, so it follows the default.
  if (version < 23 && sameJson(state.monitorColumns, PREVIOUS_DEFAULT_MONITOR_COLUMNS)) {
    delete state.monitorColumns;
  }
  if (!isMonitorSort(state.monitorSort)) delete state.monitorSort;
  if (!isMonitorInterval(state.monitorIntervalMs)) delete state.monitorIntervalMs;
  if (
    !Array.isArray(state.monitorKeptHosts) ||
    state.monitorKeptHosts.some((key) => typeof key !== 'string')
  ) {
    delete state.monitorKeptHosts;
  }
  if (typeof state.rememberPasswordsByDefault !== 'boolean') {
    delete state.rememberPasswordsByDefault;
  }
  if (!isNewSshHostStorage(state.newSshHostStorage)) delete state.newSshHostStorage;
  if (typeof state.activePaneBorder !== 'boolean') delete state.activePaneBorder;
  if (typeof state.dimInactivePanes !== 'boolean') delete state.dimInactivePanes;
  if (typeof state.webglRenderer !== 'boolean') delete state.webglRenderer;
  if (typeof state.showWslDistributions !== 'boolean') delete state.showWslDistributions;
  const wslHostPlacement = sanitizeWslHostPlacement(state.wslHostPlacement);
  if (wslHostPlacement) state.wslHostPlacement = wslHostPlacement;
  else delete state.wslHostPlacement;
  if (typeof state.showHiddenFiles !== 'boolean') delete state.showHiddenFiles;
  if (!isFileBrowserView(state.fileBrowserView)) delete state.fileBrowserView;
  if (!isFileOpenGesture(state.fileBrowserOpenGesture)) delete state.fileBrowserOpenGesture;
  if (typeof state.fileBrowserLocalSide !== 'boolean') delete state.fileBrowserLocalSide;
  if (typeof state.srLanguageServer !== 'boolean') delete state.srLanguageServer;
  if (
    typeof state.inactivePaneDimStrength !== 'number' ||
    !Number.isFinite(state.inactivePaneDimStrength) ||
    state.inactivePaneDimStrength < MIN_INACTIVE_PANE_DIM_STRENGTH ||
    state.inactivePaneDimStrength > MAX_INACTIVE_PANE_DIM_STRENGTH
  ) {
    delete state.inactivePaneDimStrength;
  }
  // v0 shipped the Muxus scheme as the default; stored copies of that
  // default follow the new one.
  let legacyTerminalScheme = state.terminalScheme;
  if (version === 0 && legacyTerminalScheme === 'muxus') {
    legacyTerminalScheme = 'vscode-dark';
  }
  // v9 split the single scheme preference by effective appearance. Copying
  // the old value to both modes preserves the terminal users saw before the
  // upgrade; they can then choose a different scheme for either mode.
  if (version < 9 && typeof legacyTerminalScheme === 'string') {
    if (typeof state.lightTerminalScheme !== 'string') {
      state.lightTerminalScheme = legacyTerminalScheme;
    }
    if (typeof state.darkTerminalScheme !== 'string') {
      state.darkTerminalScheme = legacyTerminalScheme;
    }
  }
  delete state.terminalScheme;
  // v20 pairs app themes with terminal schemes. The old default pair still
  // looks the same, and follows the app if the user picks a different theme.
  if (version < 20 && state.lightTerminalScheme === 'vscode-light' && state.darkTerminalScheme === 'vscode-dark') {
    state.lightTerminalScheme = '';
    state.darkTerminalScheme = '';
  }
  if (!isCustomTerminalSchemeArray(state.customTerminalSchemes)) {
    delete state.customTerminalSchemes;
  }
  // TERM is fixed by the server now; remove the retired client override.
  delete state.termName;
  // Folder presentation arrived in v5. A restored or hand-edited snapshot can
  // carry the wrong shape here, and every reader assumes the right one.
  if (!isStringArray(state.sidebarCollapsedFolders)) delete state.sidebarCollapsedFolders;
  if (!isStringArray(state.sidebarEmptyFolders)) delete state.sidebarEmptyFolders;
  if (!isFolderStyleMap(state.sidebarFolderStyles)) delete state.sidebarFolderStyles;
  if (!isFolderOrderMap(state.sidebarFolderOrder)) delete state.sidebarFolderOrder;
  const localShellProfiles = isLocalShellProfileArray(state.localShellProfiles)
    ? state.localShellProfiles
    : undefined;
  if (!localShellProfiles) delete state.localShellProfiles;
  if (typeof state.defaultLocalShellProfileId !== 'string') {
    delete state.defaultLocalShellProfileId;
  } else if (
    state.defaultLocalShellProfileId &&
    !localShellProfiles?.some((profile) => profile.id === state.defaultLocalShellProfileId)
  ) {
    state.defaultLocalShellProfileId = '';
  }
  if (!isKeywordHighlightProfileArray(state.keywordHighlightProfiles)) {
    delete state.keywordHighlightProfiles;
  }
  // Groups and colors arrived in v17. Earlier buttons carry neither and stay
  // in the default group; a malformed entry is dropped rather than all of them.
  const commandButtonGroups = normalizeCommandButtonGroups(state.commandButtonGroups);
  if (commandButtonGroups) state.commandButtonGroups = commandButtonGroups;
  else delete state.commandButtonGroups;
  const commandButtons = normalizeCommandButtons(
    state.commandButtons,
    commandButtonGroups ?? [DEFAULT_COMMAND_GROUP],
  );
  if (commandButtons) state.commandButtons = commandButtons;
  else delete state.commandButtons;
  if (
    typeof state.selectedCommandButtonGroup !== 'string' ||
    !(commandButtonGroups ?? [DEFAULT_COMMAND_GROUP]).some(
      (group) => group.id === state.selectedCommandButtonGroup,
    )
  ) {
    delete state.selectedCommandButtonGroup;
  }
  // Built-in platform profiles arrived in v15. Existing installations get them
  // once; one deleted afterwards stays deleted. A snapshot without the key
  // picks them up from the store defaults instead.
  if (version < 15 && state.keywordHighlightProfiles) {
    state.keywordHighlightProfiles = withBuiltinHighlightProfiles(
      state.keywordHighlightProfiles,
    );
  }
  // v16 named the built-in rules; copies seeded by v15 get the names as well.
  if (version < 16 && state.keywordHighlightProfiles) {
    state.keywordHighlightProfiles = withBuiltinRuleNames(state.keywordHighlightProfiles);
  }
  // The sidebar grew in v6 to fit its search box. A stored copy of the old
  // default was never a choice, so it follows; a dragged width is left alone.
  if (version < 6 && state.sidebarWidth === PREVIOUS_DEFAULT_SIDEBAR_WIDTH) {
    state.sidebarWidth = DEFAULT_SIDEBAR_WIDTH;
  }
  return state;
}

/** What `DEFAULT_MONITOR_COLUMNS` was before v23, for the migration above. */
const PREVIOUS_DEFAULT_MONITOR_COLUMNS = ['latency', 'cpu', 'load', 'memory', 'disk', 'diskIo', 'network', 'uptime'];

/** What `DEFAULT_SIDEBAR_WIDTH` was before v6, for the migration above. */
const PREVIOUS_DEFAULT_SIDEBAR_WIDTH = 248;

function isFolderOrderMap(value: unknown): value is Record<string, string[]> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(isStringArray);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isFolderStyleMap(value: unknown): value is Record<string, FolderStyle> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(
    (style) =>
      style !== null &&
      typeof style === 'object' &&
      !Array.isArray(style) &&
      Object.entries(style).every(
        ([key, entry]) =>
          (key === 'color' || key === 'icon') &&
          (entry === undefined || typeof entry === 'string'),
      ),
  );
}

export function isLocalShellProfileArray(value: unknown): value is LocalShellProfileConfig[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  const ids = new Set<string>();
  return value.every((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const profile = entry as Record<string, unknown>;
    if (
      typeof profile.id !== 'string' ||
      !profile.id ||
      profile.id.length > 200 ||
      ids.has(profile.id) ||
      typeof profile.name !== 'string' ||
      !profile.name.trim() ||
      profile.name.length > 200 ||
      typeof profile.shell !== 'string' ||
      profile.shell.length > 4096 ||
      typeof profile.cwd !== 'string' ||
      profile.cwd.length > 4096 ||
      typeof profile.startupCommand !== 'string' ||
      profile.startupCommand.length > 32_768 ||
      !Array.isArray(profile.args) ||
      profile.args.length > 64 ||
      !profile.args.every((arg) => typeof arg === 'string' && arg.length <= 4096)
    ) {
      return false;
    }
    ids.add(profile.id);
    return true;
  });
}

/**
 * Lay persisted preferences over the live ones. Values that did not change
 * keep their live object, so selectors holding arrays and maps (terminal
 * schemes, folder styles, key bindings) do not see a change that is not one.
 */
export function mergePersistedPrefs(persisted: unknown, current: PrefsState): PrefsState {
  if (persisted === null || typeof persisted !== 'object') return current;
  const live = current as unknown as Record<string, unknown>;
  const next: Record<string, unknown> = { ...live };
  for (const [key, value] of Object.entries(persisted)) {
    if (typeof live[key] === 'function') continue;
    if (key === 'themeMode' && !isThemeMode(value)) continue;
    if (key === 'lightTheme' || key === 'darkTheme') {
      const id = savedThemeId(key === 'lightTheme' ? 'light' : 'dark', value);
      if (id) next[key] = id;
      continue;
    }
    next[key] = sameJson(live[key], value) ? live[key] : value;
  }
  return next as unknown as PrefsState;
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

const PREFS_STORAGE_NAME = 'muxus-prefs';

export const usePrefsStore = create<PrefsState>()(
  persist(
    (set) => ({
      themeMode: 'os',
      lightTheme: APP_THEMES.light[0].id,
      darkTheme: APP_THEMES.dark[0].id,
      monoFontSize: 14,
      fontFamily: 'JetBrains Mono',
      lineHeight: 1.0,
      lightTerminalScheme: '',
      darkTerminalScheme: '',
      customTerminalSchemes: [],
      fontColor: '',
      backgroundColor: '',
      scrollback: 10_000,
      cursorBlink: true,
      cursorStyle: 'block',
      webglRenderer: true,
      localShell: 'auto',
      localShellProfiles: [],
      defaultLocalShellProfileId: '',
      showWslDistributions: true,
      wslHostPlacement: {},
      copyOnSelect: false,
      allowOsc52ClipboardWrite: true,
      rightClickAction: 'copy-paste',
      middleClickAction: 'paste',
      terminalFileLinkActivation: 'alt',
      pasteWarnMultiline: true,
      pasteWarnLookalikes: true,
      pasteLineDelayMs: 0,
      pasteCharDelayMs: 0,
      confirmCloseConnected: true,
      confirmDisconnectOnClose: true,
      closeTabOnCleanExit: false,
      showProgramStatus: true,
      discoverEnvironments: true,
      environmentRefreshSeconds: 30,
      sourceControlEnabled: true,
      sourceControlRemote: true,
      sourceControlRefreshSeconds: 10,
      sourceControlOffHosts: [],
      rexStayConnected: false,
      confirmRexEnd: true,
      keptTabCloseAction: 'ask',
      newTerminals: 'ask',
      rexOpenLinks: 'ask',
      autoReconnectRemote: true,
      sshKeepaliveIntervalSeconds: DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS,
      sshSessionSummary: false,
      rememberPasswordsByDefault: false,
      newSshHostStorage: 'openssh',
      x11Enabled: null,
      x11ForwardByDefault: null,
      x11ClipboardSharing: false,
      notifyOnNewVersion: true,
      restoreScrollback: true,
      interfaceZoom: 1,
      splitInheritsSession: true,
      groupTabs: true,
      tabNumberVisibility: 'shortcut',
      macOptionAsMeta: 'off',
      rdpMacCommandShortcuts: true,
      activePaneBorder: false,
      dimInactivePanes: false,
      inactivePaneDimStrength: DEFAULT_INACTIVE_PANE_DIM_STRENGTH,
      keybindings: {},
      commandButtons: [],
      commandButtonGroups: [DEFAULT_COMMAND_GROUP],
      selectedCommandButtonGroup: DEFAULT_COMMAND_GROUP_ID,
      showCommandBar: true,
      commandBarPosition: 'top',
      showStatusBar: true,
      statusBarItems: [...STATUS_BAR_ITEMS],
      monitorColumns: [...DEFAULT_MONITOR_COLUMNS],
      monitorSort: DEFAULT_MONITOR_SORT,
      monitorIntervalMs: DEFAULT_HOST_MONITOR_INTERVAL_MS,
      monitorKeptHosts: [],
      keywordHighlights: [],
      keywordHighlightProfiles: [...BUILTIN_HIGHLIGHT_PROFILES],
      sidebarCollapsed: false,
      sidebarPosition: 'left',
      sidebarOpenGesture: 'click',
      sidebarRailPinned: false,
      sidebarHostView: 'tree',
      sidebarHostGrouping: 'recent',
      hostsTabView: 'cards',
      hostsTabSort: DEFAULT_HOSTS_TABLE_SORT,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      sidebarCollapsedFolders: [],
      sidebarFolderStyles: {},
      sidebarFolderOrder: {},
      sidebarEmptyFolders: [],
      showHiddenFiles: true,
      fileBrowserView: 'details',
      fileBrowserOpenGesture: 'click',
      fileBrowserLocalSide: false,
      environmentsPanelWidth: DEFAULT_ENVIRONMENTS_PANEL_WIDTH,
      workloadGrouping: 'host',
      srLanguageServer: true,
      debugMode: false,
      set: (patch) => set(patch),
    }),
    {
      name: PREFS_STORAGE_NAME,
      // 23: the host monitor starts without Uptime.
      version: 23,
      migrate: migratePrefsState,
      merge: mergePersistedPrefs,
      storage: createJSONStorage(() => muxusStateStorage),
    },
  ),
);

/**
 * Preferences are app-wide, but every window holds its own copy. Take the copy
 * another window saves, so what changes in the settings window applies
 * everywhere at once and no window later writes its stale copy back over it.
 * Rehydrating sets the state without saving it again, so nothing echoes.
 */
export function followPrefsFromOtherWindows(): () => void {
  return onStateItemChange(PREFS_STORAGE_NAME, () => {
    void usePrefsStore.persist.rehydrate();
  });
}
