import { ALL_APP_THEMES } from './appearance.js';
import type { SettingsSection } from './state/ui.js';

/**
 * One searchable setting: a row in a Settings section, or a group whose
 * content is a list or a form rather than rows. The labels match what the
 * section shows, so choosing a result can scroll to it and outline it;
 * tests/unit/client/settings-search.test.ts checks that every row and group
 * title in the settings sources is listed here.
 */
export interface SettingsSearchEntry {
  section: SettingsSection;
  /** The row's label, or the group's title (without its "· count" suffix). */
  label: string;
  /** The group it belongs to, shown beside the result, and outlined where the page leaves the entry itself out. */
  group?: string;
  /** The result is the group itself. */
  kind?: 'group';
  /** The row's own label where the result needs more context than it gives, e.g. "Items". */
  row?: string;
  /** Other words people look for it by. */
  keywords?: readonly string[];
  /** Settings that only exist in the desktop app, on Windows, or on a Mac keyboard. */
  only?: 'desktop' | 'windows' | 'mac';
}

export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchEntry[] = [
  // Appearance
  { section: 'appearance', group: 'Window', label: 'Theme', keywords: ['dark mode', 'light mode', 'system', 'appearance', ...ALL_APP_THEMES.map((theme) => theme.name)] },
  { section: 'appearance', group: 'Window', label: 'Interface scale', keywords: ['zoom', 'ui size', 'scaling', 'bigger', 'smaller'] },
  { section: 'appearance', group: 'Layout', label: 'Sidebar', keywords: ['left', 'right', 'position', 'dock', 'rail', 'hosts', 'file browser'] },
  { section: 'appearance', group: 'Layout', label: 'Command bar', keywords: ['command buttons', 'top', 'bottom', 'position'] },
  { section: 'appearance', group: 'Status bar', label: 'Show status bar', keywords: ['cpu', 'memory', 'disk', 'uptime', 'statistics'] },
  { section: 'appearance', group: 'Status bar', label: 'Status bar items', row: 'Items', keywords: ['cpu', 'memory', 'disk', 'load', 'network', 'uptime', 'users'] },

  // Tabs & panes
  { section: 'tabs', group: 'Tabs', label: 'Use one tab strip for all panes', keywords: ['group tabs', 'host', 'target', 'session', 'groups', 'layout', 'rex', 'tmux'] },
  { section: 'tabs', group: 'Tabs', label: 'Confirm before closing a live terminal', keywords: ['close tab', 'live session', 'warning', 'prompt', 'shell', 'ssh'] },
  { section: 'tabs', group: 'Tabs', label: 'Confirm before closing a desktop or device connection', keywords: ['close tab', 'warning', 'prompt', 'disconnect', 'rdp', 'vnc', 'gnmi', 'netconf', 'serial', 'telnet', 'desktop'] },
  { section: 'tabs', group: 'Tabs', label: 'Close the tab when its shell exits', keywords: ['exit', 'logout', 'ctrl+d', 'close tab', 'session ended'] },
  { section: 'tabs', group: 'Tabs', label: 'Show program status on tabs', keywords: ['osc 7501', 'agent', 'working', 'waiting', 'done', 'busy'] },
  { section: 'tabs', group: 'Tabs', label: 'Show tab numbers', keywords: ['numbered tabs', 'alt'] },
  { section: 'tabs', group: 'Split panes', label: 'New splits continue the current session', keywords: ['split', 'pane', 'same host'] },
  { section: 'tabs', group: 'Split panes', label: 'Dim inactive panes', keywords: ['fade', 'focus', 'unfocused'] },
  { section: 'tabs', group: 'Split panes', label: 'Dimming strength', keywords: ['fade', 'opacity'] },
  { section: 'tabs', group: 'Split panes', label: 'Outline the focused pane', keywords: ['border', 'highlight', 'active pane'] },

  // Sidebar & files
  { section: 'sidebar', group: 'Hosts', label: 'Open hosts with', keywords: ['single click', 'double-click', 'sidebar', 'sessions'] },
  { section: 'sidebar', group: 'Hosts', label: 'Find containers, clusters and VMs', keywords: ['docker', 'podman', 'kubernetes', 'containerlab', 'proxmox', 'libvirt', 'virsh', 'discover', 'badges'] },
  { section: 'sidebar', group: 'Hosts', label: 'Refresh containers, clusters and VMs', keywords: ['docker', 'kubernetes', 'containerlab', 'interval', 'poll', 'update'] },
  { section: 'sidebar', group: 'File browser', label: 'Open files and folders with', keywords: ['single click', 'double-click', 'sftp', 'files', 'editor', 'preview'] },
  { section: 'sidebar', group: 'Nokia SR configs', label: 'Check SR OS and SR Linux configs', keywords: ['nokia', 'sros', 'sr linux', 'srlinux', 'md-cli', 'yang', 'srpls', 'language server', 'lsp', 'completion', 'config', 'validate'] },
  { section: 'sidebar', group: 'Nokia SR configs', label: 'Downloaded for checking', keywords: ['nokia', 'yang models', 'srpls', 'download', 'disk space', 'remove'] },
  { section: 'sidebar', group: 'Source control', label: 'Show source control', keywords: ['git', 'repository', 'changes', 'diff', 'branch', 'scm', 'vcs'] },
  { section: 'sidebar', group: 'Source control', label: 'Read repositories on SSH hosts', keywords: ['git', 'remote', 'ssh', 'repository'] },
  { section: 'sidebar', group: 'Source control', label: 'Refresh source control', keywords: ['git', 'interval', 'poll', 'update', 'status'] },
  { section: 'sidebar', group: 'Source control', label: 'Hosts without source control', keywords: ['git', 'turn off', 'disable', 'host'] },

  // Keyboard
  { section: 'keyboard', group: 'Terminal input', label: 'Option key', keywords: ['meta', 'alt', 'option as meta', 'escape', 'readline', 'word', 'special characters', 'keyboard layout'], only: 'mac' },
  { section: 'keyboard', group: 'Remote desktop', label: 'Command shortcuts in RDP sessions', keywords: ['cmd', 'ctrl', 'control', 'copy', 'cut', 'paste', 'select all', 'undo', 'find', 'windows key', 'key mapping'], only: 'mac' },

  // Display
  { section: 'terminal', group: 'Terminal colors', label: 'Light terminal theme', keywords: ['color scheme', 'palette', 'colours'] },
  { section: 'terminal', group: 'Terminal colors', label: 'Dark terminal theme', keywords: ['color scheme', 'palette', 'colours'] },
  { section: 'terminal', group: 'Terminal colors', label: 'Text color', keywords: ['foreground', 'font color', 'colour'] },
  { section: 'terminal', group: 'Terminal colors', label: 'Background color', keywords: ['colour'] },
  { section: 'terminal', kind: 'group', label: 'Custom color schemes', keywords: ['import', 'iterm2', 'itermcolors', 'windows terminal', 'palette', 'colours'] },
  { section: 'terminal', group: 'Terminal font', label: 'Font family', keywords: ['typeface', 'monospace', 'jetbrains mono'] },
  { section: 'terminal', group: 'Terminal font', label: 'Font size', keywords: ['text size', 'zoom', 'bigger', 'smaller'] },
  { section: 'terminal', group: 'Terminal font', label: 'Line height', keywords: ['spacing', 'line spacing'] },
  { section: 'terminal', group: 'Cursor', label: 'Cursor style', keywords: ['block', 'underline', 'bar', 'caret'] },
  { section: 'terminal', group: 'Cursor', label: 'Blinking cursor', keywords: ['blink', 'caret'] },
  { section: 'terminal', group: 'Buffer & rendering', label: 'Scrollback lines', keywords: ['history', 'buffer', 'lines kept'] },
  { section: 'terminal', group: 'Buffer & rendering', label: 'GPU renderer (WebGL)', keywords: ['performance', 'hardware acceleration', 'rendering'] },

  // Input & clipboard
  { section: 'input', group: 'Clipboard & mouse', label: 'Right-click', keywords: ['paste', 'context menu', 'mouse'] },
  { section: 'input', group: 'Clipboard & mouse', label: 'Middle-click', keywords: ['paste', 'selection', 'mouse wheel', 'mouse'] },
  { section: 'input', group: 'Clipboard & mouse', label: 'Open terminal links', keywords: ['url', 'hyperlink', 'click', 'file paths'] },
  { section: 'input', group: 'Clipboard & mouse', label: 'Copy on select', keywords: ['selection', 'clipboard', 'putty'] },
  { section: 'input', group: 'Clipboard & mouse', label: 'Allow terminal clipboard writes (OSC 52)', keywords: ['tmux', 'zellij', 'clipboard'] },
  { section: 'input', group: 'Clipboard & mouse', label: 'Confirm multiline pastes', keywords: ['paste warning', 'paste preview'] },
  { section: 'input', group: 'Clipboard & mouse', label: 'Confirm pastes with look-alike characters', keywords: ['smart quotes', 'no-break space', 'unicode', 'paste warning'] },
  { section: 'input', group: 'Paste pacing', label: 'Delay after each line', keywords: ['paste delay', 'slow paste', 'console', 'network device'] },
  { section: 'input', group: 'Paste pacing', label: 'Delay after each character', keywords: ['paste delay', 'slow paste', 'typing speed'] },

  // Highlighting
  { section: 'highlighting', kind: 'group', label: 'Global rules', keywords: ['keyword', 'regex', 'color', 'highlight'] },
  { section: 'highlighting', kind: 'group', label: 'Reusable profiles', keywords: ['nokia', 'sr os', 'sr linux', 'keyword', 'highlight'] },

  // Local shells
  { section: 'local-shells', group: 'Default', label: 'Default profile', keywords: ['local terminal', 'shell'] },
  { section: 'local-shells', group: 'Default', label: 'Automatic shell', keywords: ['bash', 'zsh', 'powershell', 'cmd', 'shell'] },
  { section: 'local-shells', kind: 'group', label: 'Saved profiles', keywords: ['shell profile', 'powershell', 'command prompt', 'wsl', 'startup commands', 'arguments'] },
  { section: 'local-shells', kind: 'group', label: 'WSL distributions', keywords: ['ubuntu', 'debian', 'linux'], only: 'windows' },
  { section: 'local-shells', group: 'WSL distributions', label: 'List installed distributions', keywords: ['wsl', 'ubuntu'], only: 'windows' },

  // SSH
  { section: 'ssh', group: 'New hosts', label: 'Save new SSH hosts in', keywords: ['openssh', 'ssh config', 'storage'] },
  { section: 'ssh', group: 'Connecting', label: 'Show a summary when an SSH session connects', keywords: ['cipher', 'encryption', 'connection info'] },
  { section: 'ssh', group: 'Connecting', label: 'SSH keepalive interval', keywords: ['serveraliveinterval', 'timeout', 'idle', 'firewall', 'nat'] },
  { section: 'ssh', group: 'Staying connected', label: 'Automatically reconnect remote sessions', keywords: ['auto reconnect', 'redial', 'workspace restore'] },
  { section: 'ssh', group: 'X11 forwarding', label: 'Enable X11 forwarding', keywords: ['x server', 'xquartz', 'vcxsrv', 'display'] },
  { section: 'ssh', group: 'X11 forwarding', label: 'Forward X11 by default', keywords: ['forwardx11', 'display'] },
  // Only the X server bundled with the Windows app shares the clipboard.
  { section: 'ssh', group: 'X11 forwarding', label: 'Share the clipboard with X11 apps', keywords: ['clipboard', 'copy', 'paste'], only: 'windows' },
  { section: 'ssh', group: 'Links', label: 'SSH links', keywords: ['ssh://', 'url handler', 'default app', 'protocol'], only: 'desktop' },
  { section: 'ssh', group: 'Links', label: 'Telnet links', keywords: ['telnet://', 'url handler', 'default app', 'protocol'], only: 'desktop' },

  // Rex & tmux
  { section: 'rex', group: 'Sessions', label: 'Monitor Rex and tmux on all listed hosts', keywords: ['rex', 'tmux', 'background', 'connect', 'sidebar', 'stay connected', 'multiplexer'] },
  { section: 'rex', group: 'Sessions', label: 'New terminals', keywords: ['rex', 'tmux', 'default', 'normal', 'ask', 'plus', 'new session', 'new terminal', 'local terminal', 'persistent', 'multiplexer'] },
  { section: 'rex', group: 'Sessions', label: 'Close button on tabs and panes', keywords: ['rex', 'tmux', 'detach', 'end terminal', 'close tab', 'close pane', 'ask every time', '×'] },
  { section: 'rex', group: 'Sessions', label: 'Confirm before ending a Rex or tmux session or terminal', keywords: ['rex', 'tmux', 'confirm', 'ask', 'end session', 'close terminal', 'don’t ask again', 'warning'] },
  { section: 'rex', group: 'Opening links', label: 'Links programs ask to open', keywords: ['rex', 'rex open', 'browser', 'url', 'link', 'sign in', 'login', 'oauth', 'forward', 'port', 'ask'] },

  // Passwords
  { section: 'passwords', group: 'Vault', label: 'Password vault', keywords: ['master password', 'encryption', 'credentials', 'keychain'] },
  { section: 'passwords', group: 'Vault', label: 'Remember passwords by default', keywords: ['save password'] },
  { section: 'passwords', group: 'Vault', label: 'Ask for the master password', keywords: ['unlock', 'startup'] },
  { section: 'passwords', group: 'Vault', label: 'Master password', keywords: ['change password'] },
  { section: 'passwords', group: 'Vault', label: 'Delete the vault', keywords: ['reset', 'forgot password', 'remove'] },
  { section: 'passwords', kind: 'group', label: 'Password managers', keywords: ['keepass', 'keepassxc', 'kdbx', '1password', 'bitwarden', 'vaultwarden', 'proton pass', 'lastpass', 'dashlane', 'pass', 'gopass', 'external'] },
  { section: 'passwords', kind: 'group', group: 'Vault', label: 'Secrets', keywords: ['enable password', 'sudo', 'pin', 'send secret'] },
  { section: 'passwords', kind: 'group', group: 'Vault', label: 'Saved SSH passwords', keywords: ['credentials', 'remembered passwords'] },

  // History & logging
  { section: 'logging', group: 'Terminal history', label: 'Restore terminal history', keywords: ['scrollback', 'restore', 'output'] },
  { section: 'logging', kind: 'group', label: 'Default policy', keywords: ['record', 'log sessions', 'session history', 'input', 'rotate', 'retain'] },
  { section: 'logging', kind: 'group', label: 'Local terminals', keywords: ['local logging', 'record'] },
  { section: 'logging', kind: 'group', label: 'Log files', keywords: ['log folder', 'file name', 'text log', 'directory'] },
  { section: 'logging', group: 'Log files', label: 'Show timestamps (UTC)', keywords: ['time', 'log file'] },
  { section: 'logging', kind: 'group', label: 'Storage & retention', keywords: ['history location', 'quota', 'disk space', 'maximum age', 'cleanup'] },
  { section: 'logging', group: 'Storage & retention', label: 'Current usage', keywords: ['disk space', 'history size'] },

  // Backup & import
  { section: 'data', group: 'Backup & restore', label: 'Back up your setup', keywords: ['export', 'backup', 'settings file'] },
  { section: 'data', group: 'Backup & restore', label: 'Restore a backup', keywords: ['import', 'backup'] },
  { section: 'data', group: 'Export', label: 'OpenSSH config', keywords: ['ssh_config', 'export hosts'] },
  { section: 'data', group: 'Import from other clients', label: 'MobaXterm', keywords: ['import hosts', 'import sessions', 'migrate'] },
  { section: 'data', group: 'Import from other clients', label: 'SecureCRT', keywords: ['import hosts', 'import sessions', 'migrate', 'button bar'] },
  { section: 'data', kind: 'group', label: 'Shared hosts', keywords: ['link', 'url', 'subscribe', 'shared sessions', 'lab', 'team', 'mobaxterm', 'mxtsessions', 'auto update', 'sync'] },

  // About
  { section: 'about', group: 'Updates', label: 'Notify me when a new version is available', keywords: ['update', 'upgrade', 'release'] },
  { section: 'about', group: 'Updates', label: 'Update check', keywords: ['update', 'upgrade', 'version'] },
  { section: 'about', kind: 'group', label: 'This installation', keywords: ['version', 'diagnostics', 'platform'] },
  { section: 'about', group: 'Troubleshooting', label: 'Capture verbose diagnostic logs', keywords: ['debug mode', 'logging', 'troubleshoot'] },
  { section: 'about', group: 'Troubleshooting', label: 'Application log', keywords: ['view logs', 'export logs', 'main.log', 'bug report'] },
  { section: 'about', group: 'Made by', label: 'FloSch', keywords: ['author', 'github', 'source code'] },
  { section: 'about', group: 'Made by', label: 'Support Muxus', keywords: ['donate', 'sponsor', 'coffee'] },
];

/** Where search runs: settings that do not exist there are left out. */
export interface SettingsSearchContext {
  sectionLabel: (section: SettingsSection) => string;
  desktop: boolean;
  /** The keyboard is a Mac's, wherever the backend runs. */
  mac: boolean;
  /** The backend's platform, e.g. "win32"; unknown until the app info arrives. */
  platform?: string;
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** "OSC 52" and "osc52", "X11" and "x 11" find the same setting. */
function squash(text: string): string {
  return text.replace(/[^\p{L}\p{N}]+/gu, '');
}

function contains(field: string, word: string): boolean {
  if (field.includes(word)) return true;
  const squashed = squash(word);
  return squashed !== '' && squash(field).includes(squashed);
}

function startsWord(field: string, word: string): boolean {
  return field.startsWith(word) || field.includes(` ${word}`) || field.includes(`(${word}`);
}

/** Lower is better; undefined when some word of the query matches nowhere. */
function rank(entry: SettingsSearchEntry, query: string, words: string[], section: string): number | undefined {
  const label = normalize(entry.label);
  const fields = [
    label,
    normalize(entry.group ?? ''),
    normalize(entry.row ?? ''),
    normalize(section),
    ...(entry.keywords ?? []).map(normalize),
  ];
  if (!words.every((word) => fields.some((field) => contains(field, word)))) return undefined;
  if (label.startsWith(query)) return 0;
  if (words.every((word) => startsWord(label, word))) return 1;
  if (words.every((word) => contains(label, word))) return 2;
  return 3;
}

/** Settings matching every word of `query`, best match first, then in Settings order. */
export function searchSettings(
  query: string,
  context: SettingsSearchContext,
  entries: readonly SettingsSearchEntry[] = SETTINGS_SEARCH_INDEX,
): SettingsSearchEntry[] {
  const normalized = normalize(query).trim().replace(/\s+/g, ' ');
  const words = normalized.split(' ').filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .filter((entry) =>
      entry.only === 'desktop'
        ? context.desktop
        : entry.only === 'windows'
          ? context.platform === 'win32'
          : entry.only === 'mac'
            ? context.mac
            : true,
    )
    .map((entry) => ({ entry, rank: rank(entry, normalized, words, context.sectionLabel(entry.section)) }))
    .filter((match): match is { entry: SettingsSearchEntry; rank: number } => match.rank !== undefined)
    .sort((a, b) => a.rank - b.rank)
    .map((match) => match.entry);
}

/** The label a search result outlines: a group title drops its "· count" suffix. */
export function settingsTitleKey(title: string): string {
  const separator = title.indexOf(' · ');
  return separator < 0 ? title : title.slice(0, separator);
}
