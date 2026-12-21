export * from './connections.js';
export * from './credentials.js';
export * from './hosts.js';
export * from './session-history.js';
export * from './workspaces.js';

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
