import path from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type {
  SessionHistorySettings,
  SessionHistorySettingsInput,
  SessionLogFileSettings,
  SessionLoggingPolicy,
  SessionLoggingPolicyInput,
} from '@muxus/shared';
import { sessionLogFilePatternError } from '@muxus/shared';
import { optionalString, requireNonEmpty } from './sql.js';

const DEFAULT_SESSION_LOGGING_POLICY: Required<SessionLoggingPolicyInput> = {
  enabled: false,
  captureInput: false,
  maxPartBytes: 5 * 1024 * 1024,
  maxParts: 10,
  logToFile: false,
};

export class LoggingSettings {
  private readonly policyByProfile: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    this.policyByProfile = db.prepare(`
      SELECT enabled, capture_input, max_part_bytes, max_parts, log_to_file
      FROM session_logging_policies WHERE profile_key = ?
    `);
  }

  policy(profileKey: string): SessionLoggingPolicy {
    requireNonEmpty(profileKey, 'profileKey');
    const exact = this.policyByProfile.get(profileKey);
    const row = exact ?? (profileKey === '*' ? undefined : this.policyByProfile.get('*'));
    if (!row) return { profileKey, ...DEFAULT_SESSION_LOGGING_POLICY, overridden: false };
    return {
      profileKey,
      enabled: row.enabled === 1,
      captureInput: row.capture_input === 1,
      maxPartBytes: Number(row.max_part_bytes),
      maxParts: Number(row.max_parts),
      logToFile: row.log_to_file === 1,
      overridden: !!exact,
    };
  }

  savePolicy(
    profileKey: string,
    input: SessionLoggingPolicyInput,
  ): SessionLoggingPolicy {
    requireNonEmpty(profileKey, 'profileKey');
    validateSessionLoggingPolicy(input);
    this.db
      .prepare(`
        INSERT INTO session_logging_policies(
          profile_key, enabled, capture_input, max_part_bytes, max_parts, log_to_file
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(profile_key) DO UPDATE SET
          enabled = excluded.enabled,
          capture_input = excluded.capture_input,
          max_part_bytes = excluded.max_part_bytes,
          max_parts = excluded.max_parts,
          log_to_file = excluded.log_to_file,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(
        profileKey,
        input.enabled ? 1 : 0,
        input.captureInput ? 1 : 0,
        input.maxPartBytes,
        input.maxParts,
        input.logToFile ? 1 : 0,
      );
    return this.policy(profileKey);
  }

  deletePolicy(profileKey: string): boolean {
    requireNonEmpty(profileKey, 'profileKey');
    return (
      this.db
        .prepare('DELETE FROM session_logging_policies WHERE profile_key = ?')
        .run(profileKey).changes > 0
    );
  }

  historySettings(): SessionHistorySettings {
    const row = this.db
      .prepare(`
        SELECT storage_location, max_total_bytes, min_free_bytes,
               min_free_percent, max_age_days
        FROM session_history_settings WHERE singleton = 1
      `)
      .get()!;
    return {
      storageLocation: optionalString(row.storage_location),
      maxTotalBytes: Number(row.max_total_bytes),
      minFreeBytes: Number(row.min_free_bytes),
      minFreePercent: Number(row.min_free_percent),
      maxAgeDays:
        row.max_age_days === null || row.max_age_days === undefined
          ? undefined
          : Number(row.max_age_days),
    };
  }

  saveHistorySettings(
    input: SessionHistorySettingsInput,
  ): SessionHistorySettings {
    validateSessionHistorySettings(input);
    this.db
      .prepare(`
        UPDATE session_history_settings
        SET storage_location = ?,
            max_total_bytes = ?,
            min_free_bytes = ?,
            min_free_percent = ?,
            max_age_days = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE singleton = 1
      `)
      .run(
        input.storageLocation?.trim() || null,
        input.maxTotalBytes,
        input.minFreeBytes,
        input.minFreePercent,
        input.maxAgeDays ?? null,
      );
    return this.historySettings();
  }

  fileSettings(): SessionLogFileSettings {
    const row = this.db
      .prepare(`
        SELECT directory, filename_pattern, timestamps
        FROM session_log_file_settings WHERE singleton = 1
      `)
      .get()!;
    return {
      directory: optionalString(row.directory),
      filenamePattern: String(row.filename_pattern),
      timestamps: Number(row.timestamps) === 1,
    };
  }

  saveFileSettings(input: SessionLogFileSettings): SessionLogFileSettings {
    validateSessionLogFileSettings(input);
    this.db
      .prepare(`
        UPDATE session_log_file_settings
        SET directory = ?,
            filename_pattern = ?,
            timestamps = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE singleton = 1
      `)
      .run(
        input.directory?.trim() || null,
        input.filenamePattern.trim(),
        input.timestamps ? 1 : 0,
      );
    return this.fileSettings();
  }

  /**
   * After the worker has imported version-6 history, remove every payload row
   * and history-only table from the application database. A one-time VACUUM
   * reclaims old BLOB pages when an upgrade actually imported payloads.
   */
  finalizeHistorySeparation(compact: boolean): void {
    this.db.exec(`
      DROP TRIGGER IF EXISTS session_log_events_fts_insert;
      DROP TRIGGER IF EXISTS session_log_events_fts_delete;
      DROP TRIGGER IF EXISTS session_log_events_fts_update;
      DROP TABLE IF EXISTS session_log_events_fts;
      DROP TABLE IF EXISTS session_log_events;
      DROP TABLE IF EXISTS session_logs;
      PRAGMA wal_checkpoint(TRUNCATE);
    `);
    if (compact) this.db.exec('VACUUM');
  }

  hasLegacyHistory(): boolean {
    const table = this.db
      .prepare(`
        SELECT 1 FROM sqlite_master
        WHERE type = 'table' AND name = 'session_logs'
      `)
      .get();
    if (!table) return false;
    const row = this.db.prepare('SELECT 1 FROM session_logs LIMIT 1').get();
    return !!row;
  }
}

function validateSessionLoggingPolicy(input: SessionLoggingPolicyInput): void {
  if (
    !Number.isInteger(input.maxPartBytes) ||
    input.maxPartBytes < 64 * 1024 ||
    input.maxPartBytes > 1024 * 1024 * 1024
  ) {
    throw new Error('maxPartBytes must be between 64 KiB and 1 GiB');
  }
  if (!Number.isInteger(input.maxParts) || input.maxParts < 1 || input.maxParts > 1000) {
    throw new Error('maxParts must be between 1 and 1000');
  }
}

function validateSessionHistorySettings(input: SessionHistorySettingsInput): void {
  if (input.storageLocation) {
    const location = path.resolve(input.storageLocation);
    if (!path.isAbsolute(input.storageLocation)) {
      throw new Error('storageLocation must be an absolute path');
    }
    if (path.parse(location).root === location) {
      throw new Error('storageLocation cannot be the filesystem root');
    }
  }
  if (
    !Number.isSafeInteger(input.maxTotalBytes) ||
    input.maxTotalBytes < 64 * 1024 * 1024
  ) {
    throw new Error('maxTotalBytes must be at least 64 MiB');
  }
  if (!Number.isSafeInteger(input.minFreeBytes) || input.minFreeBytes < 0) {
    throw new Error('minFreeBytes must be a non-negative integer');
  }
  if (
    !Number.isFinite(input.minFreePercent) ||
    input.minFreePercent < 0 ||
    input.minFreePercent > 100
  ) {
    throw new Error('minFreePercent must be between 0 and 100');
  }
  if (
    input.maxAgeDays !== undefined &&
    (!Number.isInteger(input.maxAgeDays) || input.maxAgeDays < 1)
  ) {
    throw new Error('maxAgeDays must be a positive integer when enabled');
  }
}

function validateSessionLogFileSettings(input: SessionLogFileSettings): void {
  const directory = input.directory?.trim();
  if (directory && !path.isAbsolute(directory)) {
    throw new Error('directory must be an absolute path');
  }
  const patternError = sessionLogFilePatternError(input.filenamePattern);
  if (patternError) throw new Error(patternError);
}
