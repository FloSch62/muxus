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

export interface SessionLoggingPolicyInput
  extends Pick<SessionLoggingPolicy, 'enabled' | 'captureInput' | 'maxPartBytes' | 'maxParts'> {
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

export type SessionHistorySettingsInput = SessionHistorySettings;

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
