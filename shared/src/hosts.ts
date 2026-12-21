import type { ExternalPasswordRef } from './credentials.js';
import type { ForwardType } from './connections.js';
import type { PastePromptWait } from './paste-pacing.js';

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

export type SavedHostSessionProfile = Exclude<import('./ws-protocol.js').SessionProfile, { kind: 'local' }>;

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
