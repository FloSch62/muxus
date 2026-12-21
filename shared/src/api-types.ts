import type { PastePromptWait } from './paste-pacing.js';

/** Shape of every REST error body ({ message, code? }). */
export interface ApiErrorBody {
  message: string;
  code?: string;
}

/** Request header: the name an upload gives itself, to ask for its {@link EarlyAnswer}. */
export const REQUEST_ID_HEADER = 'x-muxus-request-id';

/**
 * Answer of GET /api/early-answers/:id: what the server answered the request
 * of that name before its body had arrived. The connection is closed with such
 * an answer, and on Windows the browser does not get to read it.
 */
export interface EarlyAnswer {
  status: number;
  body?: ApiErrorBody;
}

export interface AppInfo {
  name: string;
  version: string;
  /** Node's process.platform ('linux', 'win32', 'darwin', …). */
  platform: string;
  /** Home directory of the server user (initial cwd suggestions). */
  homeDir: string;
  /** Default login shell the server would spawn for local terminals. */
  defaultShell: string;
  /**
   * Algorithm names the SSH engine can negotiate, per ssh_config keyword
   * ("Ciphers", "KexAlgorithms", "HostKeyAlgorithms", "MACs") — the editor
   * warns about entries the dialer would have to skip.
   */
  sshAlgorithms: Record<string, string[]>;
}

/** Application-wide X11 forwarding switches; unset values follow the platform default. */
export interface X11Settings {
  /** Master switch: off never requests X11 and shows no X11 hints. Default off on macOS. */
  enabled: boolean;
  /** Whether hosts without a ForwardX11 setting forward X11. Default on with the bundled server. */
  forwardByDefault: boolean;
  /** Bridge the bundled Windows X server to the system clipboard (read and write). */
  clipboard: boolean;
}

/** Body of PUT /api/x11/settings; omitted switches revert to their platform default. */
export type X11SettingsUpdate = Partial<Pick<X11Settings, 'enabled' | 'forwardByDefault'>> &
  Pick<X11Settings, 'clipboard'>;

/**
 * Where forwarded X11 windows open, plus the effective settings: `bundled`
 * is the X server the Windows app ships (one display per SSH connection),
 * `display` the user's own $DISPLAY (XQuartz on macOS), `none` when there is
 * nothing to forward to.
 */
export interface X11Status extends X11Settings {
  source: 'bundled' | 'display' | 'none';
  /** The $DISPLAY in use for `display`. */
  display?: string;
  /** Platform defaults for the switches a user may leave unset. */
  defaults: Pick<X11Settings, 'enabled' | 'forwardByDefault'>;
}

export type AppLogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/** One diagnostic log record from the in-memory app log buffer. */
export interface AppLogEntry {
  /** Unix epoch milliseconds. */
  ts: number;
  level: AppLogLevel;
  /** 'server' — the embedded backend; 'app' — the desktop shell's main process. */
  source: 'server' | 'app';
  msg: string;
  /** Structured fields attached to the record (host, err, …). */
  context?: Record<string, unknown>;
}

export interface AppLogsResponse {
  entries: AppLogEntry[];
  /** True while the server logs at debug level or below. */
  debugEnabled: boolean;
  /** Ring-buffer size; older entries beyond it are dropped. */
  capacity: number;
}

export interface AppLogSettingsInput {
  debugEnabled: boolean;
}

/** Public metadata for one SSH password encrypted in the local password vault. */
export interface PasswordVaultCredential {
  id: string;
  label: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Controls when a master password is required to use a saved credential.
 *
 * - never: keep the vault key in the operating-system credential store;
 * - startup: unlock once for the lifetime of the server process;
 * - credential: unlock separately for every saved-credential operation.
 */
export type PasswordVaultUnlockPolicy =
  | 'never'
  | 'startup'
  | 'credential';

/** New vaults use the operating-system credential store unless explicitly overridden. */
export const DEFAULT_PASSWORD_VAULT_UNLOCK_POLICY =
  'never' as const satisfies PasswordVaultUnlockPolicy;

/** Runtime state of the local password vault. */
export interface PasswordVaultStatus {
  configured: boolean;
  unlockPolicy?: PasswordVaultUnlockPolicy;
  /** True when using a saved credential currently requires the master password. */
  locked: boolean;
  /** Whether the native OS credential-store integration loaded successfully. */
  osKeyStoreAvailable: boolean;
  credentialCount: number;
  credentials: PasswordVaultCredential[];
  /** Named secrets not tied to a login, sorted by name. */
  secrets: PasswordVaultSecret[];
}

/**
 * Public metadata for a named secret in the password vault, such as an
 * `enable` password. Saved commands refer to it by `id`; the value never
 * leaves the backend except through the master-password reveal.
 */
export interface PasswordVaultSecret {
  id: string;
  name: string;
  /** Optional account the secret belongs to; plain metadata, never sent. */
  username?: string;
  createdAt: string;
  updatedAt: string;
}

/** Body of POST /api/password-vault/secrets and PUT /api/password-vault/secrets/:id. */
export interface VaultSecretInput {
  name: string;
  username?: string;
  /** Required when creating; left out on an edit that keeps the saved value. */
  value?: string;
  masterPassword: string;
}

export interface VaultSecretSaveResult {
  secret: PasswordVaultSecret;
  status: PasswordVaultStatus;
}

/**
 * Body of POST /api/password-vault/secrets/:id/send. The backend types the
 * secret into each live terminal session itself, so the value never reaches
 * the renderer, session history or log files.
 */
export interface SendVaultSecretRequest {
  /** Server terminal ids: the focused session first, then its mirrored panes. */
  terminalIds: string[];
  /** Press Enter after the secret. */
  enter: boolean;
  /** Needed only while the vault's prompt policy keeps it locked. */
  masterPassword?: string;
}

export interface SendVaultSecretResult {
  /** Sessions the secret was typed into. */
  sent: number;
}

/** Password managers Muxus can read passwords from. */
export const PASSWORD_MANAGER_KINDS = [
  'keepass',
  'onepassword',
  'bitwarden',
  'protonpass',
  'lastpass',
  'dashlane',
  'pass',
] as const;
export type PasswordManagerKind = (typeof PASSWORD_MANAGER_KINDS)[number];

/** What a password manager is called, and the program Muxus runs to read from it. */
export const PASSWORD_MANAGER_LABELS: Record<PasswordManagerKind, string> = {
  keepass: 'KeePass / KeePassXC',
  onepassword: '1Password',
  bitwarden: 'Bitwarden',
  protonpass: 'Proton Pass',
  lastpass: 'LastPass',
  dashlane: 'Dashlane',
  pass: 'pass / gopass',
};

/**
 * How one password manager is reached. KeePass and pass read files; the others
 * run the manager's own command-line program, which holds the sign-in.
 */
export interface PasswordManagerConfig {
  /** KeePass: the .kdbx database. pass: the store directory; empty uses the default. */
  path?: string;
  /** KeePass: an optional key file used together with the database password. */
  keyFile?: string;
  /** Command-line program to run when it is not on PATH. pass: the gpg program. */
  program?: string;
  /** 1Password: sign-in address or account ID when several accounts are added. */
  account?: string;
}

/** Where a password manager stands right now. */
export type PasswordManagerState =
  /** Entries can be read. */
  | 'ready'
  /** Muxus can unlock it with the password the manager itself asks for. */
  | 'locked'
  /** Its command-line program is not signed in; that happens outside Muxus. */
  | 'signed-out'
  /** The database, store or program is missing. */
  | 'unavailable';

/** One connected password manager and its current state. */
export interface PasswordManagerSource {
  id: string;
  kind: PasswordManagerKind;
  name: string;
  config: PasswordManagerConfig;
  state: PasswordManagerState;
  /** Why it is not ready, in words for the person. */
  message?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PasswordManagersResponse {
  sources: PasswordManagerSource[];
  /** Kinds whose command-line program was found on this computer. */
  installed: PasswordManagerKind[];
}

/** Body of POST /api/password-managers and PUT /api/password-managers/:id. */
export interface PasswordManagerInput {
  /**
   * POST only, and only when restoring a backup: the ID the manager had, so
   * the hosts and folders that point at it still do. Omit for a new one.
   */
  id?: string;
  kind: PasswordManagerKind;
  name?: string;
  config: PasswordManagerConfig;
}

/** One entry offered in the picker. The password itself never leaves the backend. */
export interface PasswordManagerEntry {
  /** Stable within its password manager: a KeePass UUID, an item ID, a pass path. */
  id: string;
  title: string;
  username?: string;
  url?: string;
  /** Group, vault or folder the entry sits in. */
  group?: string;
}

export interface PasswordManagerEntriesResponse {
  entries: PasswordManagerEntry[];
  /** Parts of the manager that could not be read, such as one vault of several. */
  warnings?: string[];
}

/**
 * Points a host or folder at one password-manager entry. Only the reference
 * is stored; the password is read from the manager each time it is needed.
 */
export interface ExternalPasswordRef {
  sourceId: string;
  entryId: string;
  /** The entry's title and user name when it was picked, for display. */
  title: string;
  username?: string;
}

/** Raw bookmark data discovered from a local Windows MobaXterm installation. */
export interface MobaXtermSessionSource {
  /** Human-readable origin shown before the user confirms the import. */
  source: string;
  /** Reconstructed MobaXterm INI bookmark sections. Never contains passwords. */
  content: string;
}

/** A local program the desktop app can open a downloaded remote file with. */
export interface LocalOpenApplication {
  /** Opaque to the renderer; the main process resolves it again before launching. */
  id: string;
  name: string;
  /** data: URL of the program's icon, when one was found. */
  icon?: string;
  /** The program declares support for the file's type. */
  recommended?: boolean;
  /** The desktop's configured default program for the file's type. */
  isDefault?: boolean;
}

/** How the desktop app opens a downloaded remote file. */
export type LocalOpenTarget =
  | { kind: 'default' }
  /** Windows' own "How do you want to open this file?" dialog. */
  | { kind: 'system-chooser' }
  | { kind: 'application'; id: string };

export type LocalOpenResult = { ok: true } | { ok: false; message: string };

/** A program picked with the native file picker, or why the pick cannot be used. */
export type LocalProgramChoice = { application: LocalOpenApplication } | { message: string };

/** A local copy whose contents a program changed after it was opened. */
export interface LocalCopyChange {
  id: string;
  /** Where the copy lives, for messages that point the user at it. */
  file: string;
}

/**
 * ssh_config keywords the dialer applies even though they have no editor
 * field of their own (they are edited under Advanced). Everything else in
 * Advanced is preserved for OpenSSH but never used by Muxus itself.
 * Lowercased for comparison, per ssh_config's case-insensitive keywords.
 */
export const DIAL_TIME_KEYWORDS: ReadonlySet<string> = new Set([
  'ciphers',
  'kexalgorithms',
  'hostkeyalgorithms',
  'macs',
  'compression',
  'connecttimeout',
  'serveraliveinterval',
  'serveralivecountmax',
  'identityagent',
  'passwordauthentication',
  'kbdinteractiveauthentication',
  'challengeresponseauthentication',
  'preferredauthentications',
  'userknownhostsfile',
  'globalknownhostsfile',
  'setenv',
  'sendenv',
  'remotecommand',
  'requesttty',
  'stricthostkeychecking',
  'forwardx11',
  'securitykeyprovider',
]);

/**
 * An algorithm list as ssh_config writes it: names or `*`/`?` patterns
 * separated by commas, after an optional `+` (add to the defaults), `^` (put
 * first) or `-` (remove from the defaults).
 */
export const ALGORITHM_LIST_PATTERN = /^[+^-]?[\w.@*?-]+(?:,[\w.@*?-]+)*$/;

/**
 * The algorithm lists a host saved in Muxus app data keeps in its profile, by
 * ssh_config keyword, in the order the editor shows them.
 */
export const SAVED_HOST_ALGORITHMS = [
  { keyword: 'KexAlgorithms', field: 'kexAlgorithms' },
  { keyword: 'HostKeyAlgorithms', field: 'hostKeyAlgorithms' },
  { keyword: 'Ciphers', field: 'ciphers' },
  { keyword: 'MACs', field: 'macs' },
] as const;

/** The algorithm lists a saved host sets, as the ssh_config options they stand for. */
export function savedHostAlgorithmOptions(
  profile: Partial<Record<(typeof SAVED_HOST_ALGORITHMS)[number]['field'], string>>,
): Array<{ keyword: string; value: string }> {
  return SAVED_HOST_ALGORITHMS.flatMap(({ keyword, field }) => {
    const value = profile[field];
    return value ? [{ keyword, value }] : [];
  });
}

export type UpdateCheckResult =
  | {
      available: true;
      currentVersion: string;
      latestVersion: string;
      releaseName?: string;
      releaseUrl: string;
      publishedAt?: string;
    }
  | {
      available: false;
      currentVersion: string;
      latestVersion?: string;
      reason?: string;
    };

/**
 * In-app update state owned by the desktop main process. `disabled` builds
 * (development, Linux packages) keep using {@link UpdateCheckResult}.
 */
export interface DesktopUpdateState {
  status: 'disabled' | 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'updated' | 'error';
  currentVersion: string;
  source?: 'store';
  version?: string;
  percent?: number;
  reason?: 'development' | 'store' | 'package-manager';
  error?: string;
}

/** Effective retention and privacy policy for one host (or "*" for defaults). */
export interface SessionLoggingPolicy {
  profileKey: string;
  enabled: boolean;
  /**
   * Record bytes sent by the user. Disabled by default because commands can
   * contain passwords, tokens, and other values that should not be retained.
   */
  captureInput: boolean;
  /** Rotate before a retained raw-log part grows beyond this many bytes. */
  maxPartBytes: number;
  /** Number of newest rotated parts retained for each session. */
  maxParts: number;
  /** Start a plain-text log file when a session opens, independent of history. */
  logToFile: boolean;
  /** True when an exact per-host override exists instead of inherited defaults. */
  overridden: boolean;
}

export interface SessionLoggingPolicyInput {
  enabled: boolean;
  captureInput: boolean;
  maxPartBytes: number;
  maxParts: number;
  /** Absent in policies saved before log files existed; treated as off. */
  logToFile?: boolean;
}

export type SessionLogStatus = 'active' | 'completed' | 'disconnected' | 'failed';
export type SessionLogDirection = 'input' | 'output' | 'system';

/** Durable session metadata returned by history list/search. */
export interface SessionLogSummary {
  id: string;
  profileKey: string;
  title: string;
  /** User-chosen name shown instead of the recorded title. */
  label?: string;
  kind: import('./ws-protocol.js').SessionProfile['kind'];
  host: string;
  startedAt: string;
  endedAt?: string;
  status: SessionLogStatus;
  paused: boolean;
  captureInput: boolean;
  eventCount: number;
  rawBytes: number;
  normalizedBytes: number;
  partCount: number;
  /** Pinned sessions are excluded from age and quota eviction. */
  pinned: boolean;
  /**
   * Search-context excerpt centered on the first full-text match, present only
   * for matching queries. Matched ranges are wrapped in
   * {@link SNIPPET_MATCH_START}/{@link SNIPPET_MATCH_END} sentinels.
   */
  snippet?: string;
  /** Number of matching transcript chunks, present only for full-text matches. */
  matchCount?: number;
}

/** The name a retained session is listed and exported under. */
export function sessionLogName(session: Pick<SessionLogSummary, 'title' | 'label'>): string {
  return session.label ?? session.title;
}

/** Control characters delimiting highlighted ranges inside a search snippet. */
export const SNIPPET_MATCH_START = '\u0001';
export const SNIPPET_MATCH_END = '\u0002';

/** UTF-16 offset of a normalized line and the time its visible content last changed. */
export interface SessionLineTimestamp {
  offset: number;
  recordedAt: string;
}

/** One timestamped, normalized replay event. Raw bytes remain server-side. */
export interface SessionLogEvent {
  sequence: number;
  recordedAt: string;
  elapsedMs: number;
  direction: SessionLogDirection;
  text: string;
  /** Absent on older recordings, whose event timestamps are approximate. */
  lineTimestamps?: SessionLineTimestamp[];
}

export interface SessionLogDetail extends SessionLogSummary {
  events: SessionLogEvent[];
  /** True when the API returned only the newest preview events. */
  eventsTruncated: boolean;
}

export interface SessionHistoryResponse {
  sessions: SessionLogSummary[];
  /** Opaque key for the next page. Exact result counts are intentionally omitted. */
  nextCursor?: string;
}

/** Global history limits. The per-host policy still owns segment size/count. */
export interface SessionHistorySettings {
  /** Configured root, or undefined when Muxus uses its platform default. */
  storageLocation?: string;
  /** Hard quota measured from actual files, including SQLite WAL/SHM files. */
  maxTotalBytes: number;
  minFreeBytes: number;
  minFreePercent: number;
  /** Completed, unpinned sessions older than this are removed; undefined disables it. */
  maxAgeDays?: number;
}

export interface SessionHistorySettingsInput {
  storageLocation?: string;
  maxTotalBytes: number;
  minFreeBytes: number;
  minFreePercent: number;
  maxAgeDays?: number;
}

export interface SessionHistoryStorageStatus {
  settings: SessionHistorySettings;
  activeStorageLocation: string;
  usageBytes: number;
  freeBytes: number;
  quotaSuspended: boolean;
  warning?: string;
  /** A changed storage path is picked up on the next Muxus launch. */
  restartRequired: boolean;
}

/** Where and how plain-text session log files are written. */
export interface SessionLogFileSettings {
  /** Configured folder, or undefined when Muxus uses its platform default. */
  directory?: string;
  /** File name below the folder; see {@link SESSION_LOG_FILE_PLACEHOLDERS}. */
  filenamePattern: string;
  /** Prefix every line with the UTC time it last changed, like the clean log. */
  timestamps: boolean;
}

export interface SessionLogFileStatus {
  settings: SessionLogFileSettings;
  /** The folder new log files go to, with the default resolved. */
  activeDirectory: string;
}

export const DEFAULT_SESSION_LOG_FILE_PATTERN = '{host}_{date}_{time}.log';

/** Placeholders a log file name pattern can use. */
export const SESSION_LOG_FILE_PLACEHOLDERS = ['host', 'title', 'kind', 'date', 'time'] as const;

export interface SessionLogFileNameValues {
  host: string;
  title: string;
  kind: string;
  /** Local wall-clock time the log starts at. */
  startedAt: Date;
}

// Characters some file system refuses in a name, control characters included.
// oxlint-disable-next-line no-control-regex
const LOG_FILE_NAME_UNSAFE = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
const LOG_FILE_VALUE_MAX = 80;

/**
 * Why a file name pattern cannot be used, or null when it can. `/` separates
 * subfolders; everything else must be portable to Windows, macOS and Linux.
 */
export function sessionLogFilePatternError(pattern: string): string | null {
  const trimmed = pattern.trim();
  if (!trimmed) return 'Enter a file name pattern.';
  if (trimmed.length > 200) return 'The pattern is longer than 200 characters.';
  if (/^([/\\]|[a-zA-Z]:)/.test(trimmed)) {
    return 'The pattern is relative to the log folder; it cannot be an absolute path.';
  }
  for (const [, name] of trimmed.matchAll(/\{([^{}]*)\}/g)) {
    if (!(SESSION_LOG_FILE_PLACEHOLDERS as readonly string[]).includes(name!)) {
      return `Unknown placeholder {${name}}.`;
    }
  }
  const literal = trimmed.replace(/\{[^{}]*\}/g, '');
  if (/[{}]/.test(literal)) return 'A placeholder is missing its { or }.';
  // oxlint-disable-next-line no-control-regex
  if (/[<>:"\\|?*\u0000-\u001f\u007f]/.test(literal)) {
    return 'The pattern contains a character that is not allowed in file names.';
  }
  if (trimmed.split('/').some((segment) => segment.trim() === '' || /^\.+$/.test(segment.trim()))) {
    return 'Every folder and file name in the pattern needs a name.';
  }
  return null;
}

/**
 * The relative path a pattern names, as folder segments and a file name.
 * Values are made safe for any file system, so a host or title can never
 * add folders or leave the log folder.
 */
export function sessionLogFileName(
  pattern: string,
  values: SessionLogFileNameValues,
): string[] {
  const at = values.startedAt;
  const pad = (value: number) => String(value).padStart(2, '0');
  const replacements: Record<string, string> = {
    host: values.host,
    title: values.title,
    kind: values.kind,
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}-${pad(at.getMinutes())}-${pad(at.getSeconds())}`,
  };
  return pattern
    .trim()
    .split('/')
    .map((segment) => {
      const named = segment.replace(/\{([^{}]*)\}/g, (match, name: string) =>
        name in replacements
          ? replacements[name]!.replace(LOG_FILE_NAME_UNSAFE, '_').slice(0, LOG_FILE_VALUE_MAX)
          : match,
      );
      // Windows drops trailing dots and spaces, and dot-only names are not names.
      const safe = named.replace(LOG_FILE_NAME_UNSAFE, '_').trim().replace(/[. ]+$/, '');
      return safe && !/^\.+$/.test(safe) ? safe : '_';
    });
}

/** One serial device reported by the host OS through node-serialport. */
export interface SerialPortInfo {
  /** OS-native path (COM3, /dev/ttyUSB0, /dev/tty.usbserial-…, etc.). */
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  pnpId?: string;
  locationId?: string;
  productId?: string;
  vendorId?: string;
}

export interface SerialPortsResponse {
  ports: SerialPortInfo[];
}

/** One Windows Subsystem for Linux distribution registered for the server user. */
export interface WslDistribution {
  /** Name `wsl.exe -d` accepts (Ubuntu, Debian, …). */
  name: string;
  /** The distribution plain `wsl.exe` starts. */
  isDefault: boolean;
  /** Whether it is running now; absent when WSL did not say. */
  running?: boolean;
  /** Muxus keeps it running, with or without a terminal open in it. */
  kept?: boolean;
  /**
   * How many Rex and tmux sessions Muxus last found in it. While there are
   * any it is kept running for them, also after Muxus is closed.
   */
  sessions?: number;
  /** The distribution's own icon as a `data:` URL, when it ships one — the
   * icon its Start menu shortcut and Windows Terminal profile show. */
  icon?: string;
}

/** Installed WSL distributions, default first; empty off Windows or without WSL. */
export interface WslDistributionsResponse {
  distributions: WslDistribution[];
}

/** Start a distribution and keep it running, or stop it with everything in it. */
export interface WslDistributionRequest {
  name: string;
}

export type SavedHostSessionProfile =
  | import('./ws-protocol.js').SshProfile
  | import('./ws-protocol.js').TelnetProfile
  | import('./ws-protocol.js').SerialProfile
  | import('./ws-protocol.js').RdpProfile
  | import('./ws-protocol.js').VncProfile
  | import('./ws-protocol.js').GnmiProfile
  | import('./ws-protocol.js').NetconfProfile
  | import('./ws-protocol.js').WebProfile;

/** SSH/Telnet/serial/RDP/VNC/gNMI/NETCONF/web host stored natively by Muxus rather than in ssh_config. */
export interface SavedHostProfile {
  id: string;
  kind: SavedHostSessionProfile['kind'];
  name: string;
  profile: SavedHostSessionProfile;
  metadata: OpenSshProfileMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface SavedHostProfileInput {
  /** Omit for a generated ID; supply for idempotent import/restore upserts. */
  id?: string;
  name: string;
  profile: SavedHostSessionProfile;
}

export interface SavedHostProfilesResponse {
  profiles: SavedHostProfile[];
}

/** Largest shared session list Muxus reads from a link. */
export const MAX_SHARED_SESSIONS_BYTES = 10 * 1024 * 1024;
/** Most hosts one shared session list can keep in Muxus. */
export const MAX_SHARED_SESSION_HOSTS = 10_000;
/** Longest pause between two checks of a shared session list: a week. */
export const MAX_SHARED_SESSIONS_REFRESH_MINUTES = 7 * 24 * 60;

/**
 * A session list published at a link (a MobaXterm shared sessions file or a
 * Muxus backup) whose hosts Muxus keeps up to date inside one folder.
 */
export interface SharedSessionSource {
  id: string;
  name: string;
  /**
   * Where the list is read from: an http:// or https:// address, or the path
   * of a file on this computer or a share. Often personal, so never logged.
   */
  url: string;
  /** Sidebar folder its hosts live in; the list's own folders nest inside. */
  folder: string;
  /** Minutes between checks; 0 checks only when asked to. */
  refreshMinutes: number;
  /** Hosts currently kept from this list. */
  hostCount: number;
  /** Last time the link was read, successfully or not. */
  lastCheckedAt?: string;
  /** Last time the hosts matched the list. */
  lastSyncedAt?: string;
  /** Why the last check failed; absent after a successful one. */
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

/** A link that failed is tried again this soon, whatever its interval. */
const SHARED_SESSIONS_RETRY_MINUTES = 15;

/** Whether a link is due for its next automatic check. */
export function sharedSessionSourceDue(
  source: Pick<SharedSessionSource, 'refreshMinutes' | 'lastCheckedAt' | 'lastError'>,
  now: number,
): boolean {
  if (source.refreshMinutes <= 0) return false;
  const last = source.lastCheckedAt ? Date.parse(source.lastCheckedAt) : Number.NaN;
  if (Number.isNaN(last)) return true;
  const minutes = source.lastError
    ? Math.min(source.refreshMinutes, SHARED_SESSIONS_RETRY_MINUTES)
    : source.refreshMinutes;
  return now - last >= minutes * 60_000;
}

export interface SharedSessionSourceInput {
  /** Omit to add a link; supply to change one (or to restore it from a backup). */
  id?: string;
  name: string;
  url: string;
  folder: string;
  refreshMinutes: number;
}

export interface SharedSessionSourcesResponse {
  sources: SharedSessionSource[];
}

/** What reading a link gave: its text, or nothing because it is not due yet. */
export type SharedSessionFetchResponse =
  | { status: 'fetched'; content: string }
  | { status: 'not-due' };

/** One host of a shared session list, ready to be stored. */
export interface SharedSessionHost {
  /** Stable for the same entry of the same link, so a host keeps its identity across checks. */
  id: string;
  name: string;
  profile: SavedHostSessionProfile;
  /** Full sidebar folder path. */
  group?: string;
  color?: string;
  icon?: string;
}

/** The hosts a link lists now, or why its content could not be used. */
export type SharedSessionApplyRequest = { hosts: SharedSessionHost[] } | { error: string };

export interface SharedSessionApplyResult {
  source: SharedSessionSource;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
}

/** One sidebar host, addressable across both host sources. */
export type ManagedHostRef =
  | { kind: 'ssh'; alias: string }
  | { kind: 'profile'; id: string };

/** One complete visual order for a sidebar group, mixing both host sources. */
export interface HostOrderRequest {
  hosts: ManagedHostRef[];
}

/**
 * One target supplied when the desktop executable is launched from a command
 * line. Names stay unresolved until the renderer has loaded the same host and
 * workspace catalogs used by the rest of the UI. A `connect` name is an
 * already validated ad-hoc "[user@]host[:port]" SSH target instead. A `url`
 * name is an ssh:// or telnet:// link as received, which the renderer parses
 * so that it can report a malformed one. `new-window` asks a running Muxus for
 * another, empty window.
 */
export type CommandLineLaunch =
  | { kind: 'host'; name: string }
  | { kind: 'folder'; name: string }
  | { kind: 'workspace'; name: string }
  | { kind: 'connect'; name: string }
  | { kind: 'url'; name: string }
  | { kind: 'new-window' };

/**
 * One extra application window requested by the renderer. Workspace windows
 * either create a named workspace or open an existing one; session windows
 * start a fresh shell; SFTP windows stay attached to an existing SSH
 * transport and hold their own lease for as long as the window is open.
 * There is at most one settings window; asking for it again brings it to the
 * front on the requested section.
 */
export type AppWindowLaunch =
  | {
      kind: 'workspace';
      /** Omitted when the new window should create a workspace named `title`. */
      workspaceId?: string;
      title: string;
    }
  | {
      kind: 'session';
      profile: import('./ws-protocol.js').SessionProfile;
      title: string;
      /** The name Muxus gives the tab, where `title` is one the person gave it. */
      autoTitle?: string;
      color?: string;
    }
  | {
      /** One live tab claimed from another renderer through an opaque token. */
      kind: 'tab-transfer';
      transferId: string;
      title: string;
    }
  | {
      kind: 'sftp';
      connId: string;
      title: string;
      path?: string;
    }
  | {
      kind: 'settings';
      /** Settings section to show; the window keeps its current one otherwise. */
      section?: string;
      /** Entry within that section to bring into view. */
      item?: string;
    };

/** A LocalForward / RemoteForward / DynamicForward rule declared in ssh config. */
export interface ConfigForward {
  type: ForwardType;
  /** Listen port — local port for local/dynamic, remote bind port for remote. */
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
}

/**
 * Prefix of a ProxyJump hop that names a saved Muxus SSH host instead of an
 * ssh_config alias or `user@host:port`. The colon keeps it out of OpenSSH's
 * hop grammar (a port is numeric; "muxus-host" is not an IPv6 address), so
 * it only ever appears in Muxus-owned profiles, never in ssh_config.
 */
const SAVED_HOST_HOP_PREFIX = 'muxus-host:';

/** ProxyJump hop that reaches the next host through a saved Muxus SSH host. */
export function savedHostHop(profileId: string): string {
  return `${SAVED_HOST_HOP_PREFIX}${profileId}`;
}

/** Saved Muxus SSH host a ProxyJump hop names, or undefined for ssh hops. */
export function savedHostHopId(hop: string): string | undefined {
  return hop.startsWith(SAVED_HOST_HOP_PREFIX)
    ? hop.slice(SAVED_HOST_HOP_PREFIX.length) || undefined
    : undefined;
}

/**
 * Options written in one Host block — exactly what the editor round-trips.
 * Anything Muxus doesn't model stays verbatim in `extras`, so editing a block
 * never drops hand-written options.
 */
export interface HostBlockOptions {
  hostname?: string;
  user?: string;
  port?: number;
  identityFiles?: string[];
  /** OpenSSH user certificates paired to matching IdentityFile keys. */
  certificateFiles?: string[];
  identitiesOnly?: boolean;
  /** Per-host authentication agent: socket path, environment indirection, SSH_AUTH_SOCK, or none. */
  identityAgent?: string;
  forwardAgent?: boolean;
  /** ForwardX11; absent = the Muxus default (on with the bundled Windows X server). */
  forwardX11?: boolean;
  /** ProxyJump hops in order ("bastion", "user@host:2222"); absent = none. */
  proxyJump?: string[];
  /** Shell command whose stdin/stdout provide the SSH transport. */
  proxyCommand?: string;
  forwards?: ConfigForward[];
  /** Skip public keys and go straight to password/keyboard-interactive. */
  passwordOnly?: boolean;
  /** Command to run after connecting; `none` explicitly restores a login shell. */
  remoteCommand?: string;
  requestTty?: 'no' | 'yes' | 'force' | 'auto';
  strictHostKeyChecking?: 'yes' | 'no' | 'accept-new' | 'ask';
  /** Unmodeled options, order-preserved ("Compression yes", …). */
  extras?: Array<{ keyword: string; value: string }>;
}

/** Effective settings after full Host-pattern resolution (what connect uses). */
export interface ResolvedHostSettings {
  hostname: string;
  user?: string;
  port: number;
  identityFiles: string[];
  /** User certificates paired with matching private IdentityFile keys. */
  certificateFiles: string[];
  identitiesOnly: boolean;
  /** Effective authentication agent after applying all matching Host blocks. */
  identityAgent?: string;
  forwardAgent: boolean;
  /** Effective ForwardX11; undefined when no matching block sets it. */
  forwardX11?: boolean;
  proxyJump: string[];
  /** Raw ProxyCommand after Host-pattern resolution; tokens expand at dial time. */
  proxyCommand?: string;
  forwards: ConfigForward[];
  passwordOnly: boolean;
}

/** One connectable Host entry parsed from ~/.ssh/config. */
export interface SshHostEntry {
  /** Primary alias — the block's first concrete Host pattern. */
  alias: string;
  /** Every concrete alias on the block's Host line (includes `alias`). */
  aliases: string[];
  /** Comment lines sitting directly above the Host block. */
  description?: string;
  /** Absolute path of the config file the block lives in. */
  file: string;
  /** The block's own options (editing target). */
  options: HostBlockOptions;
  /** Effective values with `Host *`-style defaults applied (display + connect). */
  resolved: ResolvedHostSettings;
  /** Muxus-only metadata. Connection details still resolve live from OpenSSH. */
  metadata?: OpenSshProfileMetadata;
}

/**
 * The host whose Muxus settings a tab dialing the ssh_config alias `target`
 * uses: the first in host list order naming it. The window and the server
 * both pick it this way, from the list in the order the server sorts it.
 */
export function listedHostFor<T extends Pick<SshHostEntry, 'aliases'>>(
  hosts: readonly T[],
  target: string,
): T | undefined {
  return hosts.find((host) => host.aliases.includes(target));
}

/** One terminal keyword or pattern and the colors used to render every match. */
export interface KeywordHighlightRule {
  /** Stable client-generated id used while editing and reordering rules. */
  id: string;
  /** Optional label saying what the rule is for, e.g. "IPv4 addresses". */
  name?: string;
  /** Literal text, or a JavaScript regular expression source when `regex` is set. */
  keyword: string;
  /** xterm decorations require an opaque #RRGGBB color. */
  foreground: string;
  background?: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  /** Absent in rules saved before regex support; treated as a literal keyword. */
  regex?: boolean;
}

/** A named, reusable rule set that can be assigned to any saved host. */
export interface KeywordHighlightProfile {
  /** Stable across export/import so assigned hosts keep following the profile. */
  id: string;
  name: string;
  rules: KeywordHighlightRule[];
}

/** Host rules are additive by default, but can replace the global rule set. */
export interface HostKeywordHighlightConfig {
  inheritGlobal: boolean;
  /** Reusable profile applied before this host's own rules. */
  profileId?: string;
  rules: KeywordHighlightRule[];
}

/** One step of a login sequence. Ids are client-generated, for editing and reordering. */
export type LoginSequenceStep =
  | {
      id: string;
      kind: 'wait';
      /** Literal text, or a JavaScript regular expression source when `regex` is set. */
      pattern: string;
      regex?: boolean;
      /** The sequence stops when nothing matches within this many seconds. */
      timeoutSeconds: number;
    }
  | {
      id: string;
      kind: 'send';
      /** May be empty when the step only presses Enter. */
      text: string;
      enter: boolean;
    }
  | {
      id: string;
      kind: 'secret';
      /** A named secret in the password vault; the value itself is never stored here. */
      secretId: string;
      enter: boolean;
    };

/**
 * Steps a terminal session runs once after it connects, and again after every
 * reconnect: wait for a prompt, then answer it. A host without its own sequence
 * inherits its nearest folder's; an empty list is an explicit "none" that
 * stops a folder's sequence from applying.
 */
export interface LoginSequence {
  steps: LoginSequenceStep[];
}

export const LOGIN_SEQUENCE_MAX_STEPS = 32;
/** Longest wait pattern or sent text, in characters. */
export const LOGIN_SEQUENCE_TEXT_MAX_LENGTH = 1024;
export const LOGIN_SEQUENCE_DEFAULT_TIMEOUT_SECONDS = 10;
export const LOGIN_SEQUENCE_MAX_TIMEOUT_SECONDS = 3600;

/**
 * Text a session types after a stretch without input, so a device that
 * closes idle lines keeps it open. Enter is pressed only when `enter` is set.
 */
export interface AntiIdle {
  intervalSeconds: number;
  /** Typed as is; may be empty when only Enter is pressed. */
  text: string;
  enter: boolean;
}

export const ANTI_IDLE_MIN_INTERVAL_SECONDS = 10;
export const ANTI_IDLE_MAX_INTERVAL_SECONDS = 3600;
export const ANTI_IDLE_TEXT_MAX_LENGTH = 256;

/** What a host's Backspace key sends: DEL (0x7f), as xterm.js does, or ^H (0x08). */
export const TERMINAL_BACKSPACE_KEYS = ['del', 'ctrl-h'] as const;
export type TerminalBackspaceKey = (typeof TERMINAL_BACKSPACE_KEYS)[number];

/** What a host's Enter key sends: CR, as xterm.js does, CR LF, or LF. */
export const TERMINAL_ENTER_KEYS = ['cr', 'crlf', 'lf'] as const;
export type TerminalEnterKey = (typeof TERMINAL_ENTER_KEYS)[number];

export interface OpenSshProfileMetadata {
  /** Stable local ID survives an OpenSSH alias rename. */
  profileId: string;
  /** User-defined position inside the host's current sidebar group. */
  sortOrder?: number;
  displayName?: string;
  /** Muxus-only organizational group; does not alter the OpenSSH config file. */
  group?: string;
  color?: string;
  icon?: string;
  /** Built-in terminal color scheme selected for this host. */
  terminalScheme?: string;
  /** Host-specific terminal foreground and background overrides. */
  terminalFontColor?: string;
  terminalBackgroundColor?: string;
  /** Muxus-only terminal highlighting for this OpenSSH alias. */
  keywordHighlights?: HostKeywordHighlightConfig;
  /** Command button group the bar switches to while this host's session is active. */
  commandButtonGroup?: string;
  /** Paste pacing for this host's sessions; absent follows the Terminal settings. */
  pasteLineDelayMs?: number;
  pasteCharDelayMs?: number;
  /** Pastes wait for the prompt after each line; fields left out use the defaults. Absent is off. */
  pastePromptWait?: Partial<PastePromptWait>;
  /** Typed into this host's idle sessions; absent sends nothing. */
  antiIdle?: AntiIdle;
  /** Keys and echo for this host's sessions; absent keeps what xterm.js does. */
  backspaceKey?: TerminalBackspaceKey;
  enterKey?: TerminalEnterKey;
  /** Received LF also returns the cursor to the start of the line. */
  implicitCr?: boolean;
  /** Show typed input in the terminal for devices that do not echo it. */
  localEcho?: boolean;
  /** Do not open SFTP channels or probe for remote Unix shell integration. */
  disableSftp?: boolean;
  /** Console appliances: also suppress env requests and tolerate a rejected PTY. */
  consoleCompatibility?: boolean;
  /** Connect with the computer's `ssh` program instead of the built-in SSH client. */
  systemOpenSsh?: boolean;
  /** Look for containers, clusters and VMs when a session connects; absent follows Settings. */
  discoverEnvironments?: boolean;
  /** Show this host's repositories in source control; absent follows Settings. */
  sourceControl?: boolean;
  /** The host's own login sequence; absent inherits the folder's. */
  loginSequence?: LoginSequence;
  /** Password-manager entry this host logs in with; absent uses saved or folder passwords. */
  passwordRef?: ExternalPasswordRef;
  /** Shared session list that keeps this host up to date; absent for hosts of your own. */
  sharedSourceId?: string;
  /**
   * Jump routes tried in order when the ProxyJump in ssh_config fails, each a
   * whole chain. Kept by Muxus: ssh_config has no way to say it.
   */
  proxyJumpFallbacks?: string[][];
  lastConnectedAt?: string;
  connectCount: number;
}

export interface OpenSshMetadataPatch {
  displayName?: string | null;
  group?: string | null;
  color?: string | null;
  icon?: string | null;
  terminalScheme?: string | null;
  terminalFontColor?: string | null;
  terminalBackgroundColor?: string | null;
  keywordHighlights?: HostKeywordHighlightConfig | null;
  commandButtonGroup?: string | null;
  pasteLineDelayMs?: number | null;
  pasteCharDelayMs?: number | null;
  /** Null turns prompt waiting off. */
  pastePromptWait?: Partial<PastePromptWait> | null;
  /** Null turns anti-idle off. */
  antiIdle?: AntiIdle | null;
  /** Null goes back to what xterm.js does. */
  backspaceKey?: TerminalBackspaceKey | null;
  enterKey?: TerminalEnterKey | null;
  implicitCr?: boolean | null;
  localEcho?: boolean | null;
  disableSftp?: boolean;
  consoleCompatibility?: boolean;
  systemOpenSsh?: boolean;
  /** Null follows the global setting. */
  discoverEnvironments?: boolean | null;
  /** Null follows the global setting. */
  sourceControl?: boolean | null;
  /** Null goes back to the folder's sequence. */
  loginSequence?: LoginSequence | null;
  /** Null unlinks the password-manager entry. */
  passwordRef?: ExternalPasswordRef | null;
  /** Null or empty removes the fallback jump routes. */
  proxyJumpFallbacks?: string[][] | null;
}

/**
 * Shared SSH defaults a sidebar folder hands to the hosts inside it. Every
 * field is optional: a folder only overrides what it sets. At connect time
 * these apply *below* everything in ssh_config — a host's own options and
 * `Host *` blocks always win — with the nearest folder beating its ancestors.
 * The folder password is not here; it lives in the encrypted vault, or in a
 * password manager that `passwordRef` points into.
 */
export interface FolderAuthSettings {
  user?: string;
  port?: number;
  identityFiles?: string[];
  identitiesOnly?: boolean;
  /** Agent socket override: a path, `$VAR`/`${VAR}`, `SSH_AUTH_SOCK`, or `none`. */
  identityAgent?: string;
  forwardAgent?: boolean;
  /** Password-manager entry offered as the folder's shared password. */
  passwordRef?: ExternalPasswordRef;
}

/** One folder's stored credential defaults. */
export interface FolderSettingsRecord {
  /** Stable ID — the vault password stays attached across folder renames. */
  id: string;
  /** Normalized folder path ("Production/EU"); matched case-insensitively. */
  path: string;
  auth: FolderAuthSettings;
  /** A shared password for this folder exists in the password vault. */
  hasPassword: boolean;
  /** Login sequence for hosts inside that have none of their own; absent inherits the parent's. */
  loginSequence?: LoginSequence;
  createdAt: string;
  updatedAt: string;
}

export interface FolderSettingsResponse {
  folders: FolderSettingsRecord[];
}

export interface WorkspaceConnectionRef {
  source: 'openssh' | 'profile';
  /** OpenSSH alias when source=openssh, stable database profile ID otherwise. */
  id: string;
}

/** What a pane shows in place of a terminal. A `new` pane still asks what it should show. */
export type PaneTool = 'files' | 'ports' | 'git' | 'workloads' | 'stats' | 'new';

export type WorkspaceTabLayout =
  | {
      id: string;
      kind: 'terminal';
      tool?: PaneTool;
      title: string;
      /** The name Muxus gives the tab, while `title` is one the person gave it. */
      autoTitle?: string;
      profile: import('./ws-protocol.js').SessionProfile;
      cwdHint?: string;
      /** User-set color flag marking the tab. */
      color?: string;
      /** Pinned tabs stay at the start of their pane's tab strip. */
      pinned?: boolean;
      /** Restoring a layout may offer a fresh connection; it never resumes a process. */
      offerReconnect: boolean;
    }
  /** The host monitor or the hosts tab: a view of Muxus itself, with no session to restore. */
  | {
      id: string;
      kind: 'monitor' | 'hosts';
      title: string;
      autoTitle?: string;
      color?: string;
      pinned?: boolean;
    }
  | {
      id: string;
      kind: 'sftp';
      title: string;
      connection: WorkspaceConnectionRef;
      path?: string;
    }
  | {
      id: string;
      kind: 'editor';
      title: string;
      connection: WorkspaceConnectionRef;
      path?: string;
    };

export type WorkspaceNode =
  | {
      id: string;
      type: 'pane';
      tabs: WorkspaceTabLayout[];
      activeTabId?: string;
    }
  | {
      id: string;
      type: 'split';
      direction: 'horizontal' | 'vertical';
      /** Fraction occupied by children[0]. */
      ratio: number;
      children: [WorkspaceNode, WorkspaceNode];
    };

export interface WorkspaceLayoutV1 {
  version: 1;
  root: WorkspaceNode | null;
  /** Focus and tabs-only mode per target or kept session, identified by a member tab. */
  groupFocus?: Array<{ tabId: string; tabsOnly: boolean; visible?: boolean; order?: number }>;
  activePaneId?: string;
  /** Tabs kept tiled as they open and close; absent while they join the focused pane. */
  tiling?: 'columns' | 'rows';
  /**
   * The tab views the one tab strip was split into, left to right: the tabs
   * of each in the order of its row, its share of the width, and the tab it
   * had in focus. Absent while the window has one row of tabs.
   */
  tabViews?: { tabIds: string[]; share: number; front?: string }[];
}

/** A reusable mirrored-input target set owned by one workspace. */
export interface WorkspaceMultiExecGroup {
  id: string;
  name: string;
  /** Stable workspace terminal-tab IDs. */
  tabIds: string[];
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  layout: WorkspaceLayoutV1;
  multiExecGroups: WorkspaceMultiExecGroup[];
  /** Locked workspaces only change through an explicit save. */
  isLocked: boolean;
  /** At most one workspace is selected for startup. */
  isStartup: boolean;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string;
}

export type WorkspaceSummary = Omit<WorkspaceRecord, 'layout' | 'multiExecGroups'>;

/** Persisted scrollback for one workspace terminal tab. */
export interface TerminalSnapshotRecord {
  tabId: string;
  /** Serialized terminal buffer, replayable by writing it back to a terminal. */
  data: string;
  /** Encoding version used to distinguish legacy unmarked UI dividers. */
  formatVersion: number;
  updatedAt: string;
}

/** Upper bound for one tab's serialized scrollback, enforced on both sides. */
export const TERMINAL_SNAPSHOT_MAX_CHARS = 512_000;
export const TERMINAL_SNAPSHOT_FORMAT_VERSION = 2;

export interface SshConfigResponse {
  /** Root config path (~/.ssh/config). */
  path: string;
  /** All config files read — root first, includes in evaluation order. */
  files: string[];
  hosts: SshHostEntry[];
  /** First parse problem encountered; hosts may be partial. */
  error?: string;
}

/** Create/update a Host block in ssh config. */
export interface HostUpsertRequest {
  /** Concrete aliases for the Host line (usually exactly one). */
  aliases: string[];
  description?: string;
  /** Config file to write to; defaults to the edited block's file or the root config. */
  file?: string;
  options: HostBlockOptions;
  /** When editing: primary alias of the block being replaced. */
  previousAlias?: string;
}

/** Serialized Host block exactly as it would be written to the config. */
export interface HostPreviewResponse {
  text: string;
}

/**
 * Connection options a bulk edit can set on many SSH hosts at once. A value
 * sets the option on every host; null removes it so the host inherits again.
 * Options left out stay exactly as each host has them.
 */
export interface HostOptionsPatch {
  user?: string | null;
  port?: number | null;
  forwardAgent?: boolean | null;
  forwardX11?: boolean | null;
  strictHostKeyChecking?: HostBlockOptions['strictHostKeyChecking'] | null;
}

/** Body of PATCH /api/ssh/config/hosts: one patch for the blocks of many aliases. */
export interface HostBulkUpdateRequest {
  aliases: string[];
  options: HostOptionsPatch;
}

export interface HostBulkUpdateResponse {
  /** Host blocks rewritten; aliases that share a block count once. */
  updated: number;
}

/** Body of POST /api/ssh/config/hosts/batch: new Host blocks, written in one go. */
export interface HostBatchCreateRequest {
  hosts: HostUpsertRequest[];
}

export interface HostBatchCreateResponse {
  created: number;
}

/** Body of DELETE /api/ssh/config/hosts: the Host blocks of many aliases. */
export interface HostBulkDeleteRequest {
  aliases: string[];
}

export interface HostBulkDeleteResponse {
  /** Host blocks removed; aliases that share a block count once. */
  deleted: number;
}

/** Private key discovered in ~/.ssh. */
export interface SshKeyInfo {
  path: string;
  /** File name ("id_ed25519"). */
  name: string;
  /** Public key algorithm when known ("ssh-ed25519"). */
  type?: string;
  /** Comment from the sibling .pub file. */
  comment?: string;
  encrypted: boolean;
  /** Currently loaded in the SSH agent. */
  inAgent: boolean;
}

export interface SshAgentKey {
  type: string;
  comment?: string;
  /** SHA256:… fingerprint, OpenSSH presentation. */
  fingerprint: string;
}

export interface SshKeysResponse {
  agentAvailable: boolean;
  agentKeys: SshAgentKey[];
  keys: SshKeyInfo[];
}

export type SftpEntryType = 'file' | 'dir' | 'link' | 'other';

export interface SftpEntry {
  name: string;
  type: SftpEntryType;
  /** Bytes; absent for directories where the server did not report a size. */
  size?: number;
  /** Unix mtime in milliseconds. */
  mtimeMs?: number;
  /** Permission bits (the low 12 bits of st_mode). */
  mode?: number;
  owner?: string;
  group?: string;
  /** What a symbolic link leads to; absent for anything else, and for a link that leads nowhere. */
  target?: SftpEntryType;
  /** Short-lived, single-file capability used by Chromium's native DownloadURL drag format. */
  downloadTicket?: string;
}

export interface SftpListResponse {
  path: string;
  entries: SftpEntry[];
}

/** UTF-8 text file opened through Monaco, regardless of backing filesystem. */
export interface EditorFileResponse {
  path: string;
  content: string;
  size: number;
  mtimeMs?: number;
  mode?: number;
}

/** Optimistic, text-only save request shared by local and SFTP files. */
export interface EditorFileSaveRequest {
  content: string;
  /** Modification time returned by the read/save that produced this buffer. */
  expectedMtimeMs?: number;
  /** Explicit conflict recovery chosen by the user. */
  force?: boolean;
}

export interface EditorFileSaveResponse {
  ok: true;
  size: number;
  mtimeMs?: number;
}

export type SftpFileResponse = EditorFileResponse;
export type SftpFileSaveRequest = EditorFileSaveRequest;
export type SftpFileSaveResponse = EditorFileSaveResponse;

export interface SftpUploadResponse {
  ok: true;
  /** The uploaded file's modification time, when the server reported it. */
  mtimeMs?: number;
}

/** Body of POST /api/sftp/:connId/copy: bring one file to `path` on that connection from another. */
export interface SftpCopyRequest {
  from: { connId: string; path: string };
  path: string;
  overwrite?: boolean;
}

/**
 * One line of the answer to a copy, which is a stream of them: how far it
 * is, then how it ended.
 */
export type SftpCopyEvent =
  | { loaded: number; total?: number }
  | { done: true }
  | { error: ApiErrorBody };

export type ForwardType = 'local' | 'remote' | 'dynamic';

export interface ForwardRequest {
  connId: string;
  type: ForwardType;
  /** Listen port — local port for local/dynamic, remote bind port for remote. */
  bindPort: number;
  /** Target of the tunnel; unused for dynamic (SOCKS picks per request). */
  targetHost?: string;
  targetPort?: number;
  /** Saved tunnel this forward realizes (running-state matching in the UI). */
  tunnelId?: string;
  /**
   * Keep running when the terminal sessions on its connection close, until
   * stopped (a web page's proxy, which its window stops).
   */
  independent?: boolean;
}

export interface ForwardInfo {
  id: string;
  /** The connection carrying the forward; empty until a started tunnel first connects. */
  connId: string;
  type: ForwardType;
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
  /** config = auto-started from a *Forward line in ssh config; manual = added at runtime. */
  origin: 'config' | 'manual';
  /**
   * Session forwards belong to the terminal that created the connection and
   * stop with it. Independent forwards are explicitly saved/manual tunnels.
   */
  lifecycle: 'session' | 'independent';
  /**
   * starting = a tunnel that starts with Muxus is making its first dial;
   * reconnecting = an auto-reconnect tunnel is waiting to dial again;
   * error = the server stopped trying, because the dial needs the user or
   * the tunnel does not reconnect.
   */
  status: 'active' | 'starting' | 'reconnecting' | 'error';
  /** Why the forward is not active (the last failed attempt). */
  error?: string;
  /** Saved tunnel this forward realizes, when it was started from one. */
  tunnelId?: string;
}

/**
 * A saved tunnel definition — a forwarding rule bound to an SSH target,
 * started and stopped independently of any terminal (the MobaXterm tunnel
 * workflow). Starting one reuses a live connection to the target when there
 * is one, otherwise dials a shell-less transport.
 */
export interface TunnelRecord {
  id: string;
  /** Display name; falls back to the rule description in the UI. */
  name?: string;
  /** SSH target — a config alias when sshOptions is absent, otherwise a hostname. */
  target: string;
  /**
   * Present for a tunnel-owned connection profile. Absent means "resolve this
   * target from OpenSSH config". Passwords and passphrases are never stored.
   * An empty object is meaningful: it selects an ad-hoc connection using the
   * default SSH agent/key discovery without inheriting an alias's settings.
   */
  sshOptions?: TunnelSshOptions;
  type: ForwardType;
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
  /** Start without prompting when Muxus starts. */
  autoStart: boolean;
  /** Redial and restart the forward when its SSH connection drops. */
  autoReconnect: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Create/update a saved tunnel (id present = update). */
export interface TunnelInput {
  id?: string;
  name?: string;
  target: string;
  sshOptions?: TunnelSshOptions;
  type: ForwardType;
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
  /** Absent = off. */
  autoStart?: boolean;
  /** Absent = off. */
  autoReconnect?: boolean;
}

/** Safe-to-persist SSH settings owned by a saved tunnel. */
export interface TunnelSshOptions {
  user?: string;
  port?: number;
  identityFiles?: string[];
  identitiesOnly?: boolean;
  forwardAgent?: boolean;
  /** Ordered ProxyJump specs: config aliases or "[user@]host[:port]". */
  proxyJump?: string[];
  /** Skip public keys and prompt for password/keyboard-interactive auth. */
  passwordOnly?: boolean;
}

export interface TunnelsResponse {
  tunnels: TunnelRecord[];
}

/** Live SSH transport summary (forwarding panel, connection reuse). */
export interface ConnectionInfo {
  id: string;
  /** What was dialed — config alias or ad-hoc "[user@]host[:port]". */
  target: string;
  host: string;
  port: number;
  user: string;
  /** Config alias when the target matches a Host block in ~/.ssh/config. */
  metadataAlias?: string;
  /** The saved host this transport was dialed for. */
  profileId?: string;
  /** False when the dial ignored ~/.ssh/config. */
  useConfig?: boolean;
  /** False when this transport belongs to a host with SFTP disabled. */
  sftpAvailable: boolean;
}

export interface ConnectionsResponse {
  connections: ConnectionInfo[];
}

/**
 * One reading of a host's counters for the status bar. Every field is
 * optional: a host reports what its platform exposes. Rates (CPU busy share,
 * network throughput) come from the difference between two readings.
 */
export interface HostStatsSample {
  hostname?: string;
  /** Distribution or product name with its version, such as "Ubuntu 24.04.1 LTS". */
  os?: string;
  /** Kernel name and release, such as "Linux 6.8.0-45-generic". */
  kernel?: string;
  uptimeSeconds?: number;
  /** Cumulative CPU time over all cores in any one unit; busy = 1 - Δidle / Δtotal. */
  cpuTime?: { total: number; idle: number };
  cores?: number;
  loadAverage?: [number, number, number];
  memory?: {
    totalBytes: number;
    availableBytes: number;
    swapTotalBytes?: number;
    swapFreeBytes?: number;
  };
  /** Byte counters of the interface that carries the default route. */
  network?: { interface: string; receivedBytes: number; sentBytes: number };
  /** One user name per login session, as `who` lists them. */
  users?: string[];
  /** The filesystem holding `/` (the system drive on Windows). */
  disk?: { mount: string; totalBytes: number; usedBytes: number; availableBytes: number };
  /** Bytes read and written since boot, summed over the whole disks (Linux). */
  diskIo?: { readBytes: number; writtenBytes: number };
  /** NVIDIA cards, as nvidia-smi reports them. */
  gpus?: HostGpuSample[];
}

export interface HostGpuSample {
  index: number;
  name?: string;
  /** Share of the last sample period the card was busy, 0–1. */
  utilization?: number;
  memoryUsedBytes?: number;
  memoryTotalBytes?: number;
  temperatureCelsius?: number;
}

export type HostStatsResponse =
  | {
      status: 'ok';
      /** Server clock at the reading, for rates when the host reports no uptime. */
      sampledAt: number;
      sample: HostStatsSample;
    }
  /** The host ran no POSIX shell for the probe: a network appliance, Windows, a forced command. */
  | { status: 'unsupported'; message: string };

/** `info` states a fact without judging it; `skipped` means the check could not run. */
export type ConnectionCheckStatus = 'ok' | 'warn' | 'fail' | 'info' | 'skipped';

/** One step of a connection diagnosis, printed as one row. */
export interface ConnectionCheck {
  /** Short row label: DNS, Ping, TCP, SSH, Agent, Key files, Route. */
  label: string;
  status: ConnectionCheckStatus;
  detail: string;
}

/** Whether an address accepted a TCP connection from this computer. */
export interface ReachableResponse {
  reachable: boolean;
}

/**
 * Network checks run from this computer against the first host a session
 * dials: name resolution, ICMP echo, a TCP connect per address and, for SSH,
 * the server's greeting. Hosts behind a jump host or ProxyCommand are only
 * reachable through it, so the checks stop there.
 */
export interface ConnectionDiagnosticsResponse {
  /** The endpoint the checks ran against, as host:port. */
  checked: string;
  checks: ConnectionCheck[];
  /** Best guess at the cause, read from the lowest layer that failed. */
  conclusion: string;
}

/** Whether the operating system opens one link scheme with this Muxus. */
export interface LinkHandlerStatus {
  isDefault: boolean;
  /** The program that opens these links now, when the system names one. */
  currentHandler?: string;
}

/** Desktop only: which ssh:// and telnet:// links open in Muxus. */
export interface LinkHandlerState {
  /** Why Muxus cannot register itself here, when it cannot. */
  unavailable?: string;
  ssh: LinkHandlerStatus;
  telnet: LinkHandlerStatus;
}

export interface LinkHandlerRegistration {
  state: LinkHandlerState;
  /** Set when registering failed. */
  error?: string;
  /**
   * The system keeps this choice itself (Windows default apps, a Store
   * installation), so its settings were opened for the user to pick Muxus.
   */
  openedSystemSettings?: boolean;
}

/** Largest script Muxus stores or runs, in characters. */
export const MAX_SCRIPT_BYTES = 1024 * 1024;
/** Longest per-host time limit for a script run: a week. */
export const MAX_SCRIPT_TIMEOUT_SECONDS = 7 * 24 * 3600;

/** A script kept in Muxus to run on hosts. */
export interface SavedScript {
  id: string;
  name: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedScriptInput {
  /** Omit to create; supply to replace. */
  id?: string;
  name: string;
  body: string;
}

export interface SavedScriptsResponse {
  scripts: SavedScript[];
}

/** Run a script on one live SSH connection (POST /api/script-runs). */
export interface ScriptRunRequest {
  connId: string;
  body: string;
  /** Stop the run after this long; absent or 0 lets it run. */
  timeoutSeconds?: number;
}

export type ScriptRunState = 'running' | 'completed' | 'failed' | 'cancelled' | 'timed-out';

/** A run's progress (GET /api/script-runs/:id?since=<offset>). */
export interface ScriptRunStatus {
  id: string;
  state: ScriptRunState;
  exitCode?: number;
  /** Output (stdout and stderr, interleaved) from `since` on. */
  output: string;
  /** Pass back as `since` to get only what came after. */
  offset: number;
  /** The run printed more than Muxus keeps; the start was dropped. */
  truncated: boolean;
  error?: string;
}
