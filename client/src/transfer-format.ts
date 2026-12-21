import type {
  FolderAuthSettings,
  HostBlockOptions,
  LoginSequence,
  ManagedHostRef,
  OpenSshMetadataPatch,
  PasswordManagerSource,
  SavedHostProfile,
  SavedManagementRequest,
  SavedScript,
  SessionHistorySettings,
  SessionLogFileSettings,
  SessionLoggingPolicyInput,
  SharedSessionSourceInput,
  TunnelRecord,
  WorkspaceRecord,
} from '@muxus/shared';
import { MAX_SHARED_SESSIONS_REFRESH_MINUTES } from '@muxus/shared';
import type { BackupPreferences } from './transfer-preferences.js';

export const BACKUP_FORMAT = 'muxus-backup';
export const TRANSFER_VERSION = 2;
const LEGACY_TRANSFER_VERSION = 1;
export const MAX_TRANSFER_FILE_BYTES = 20 * 1024 * 1024;

export interface PortableHostMetadata extends OpenSshMetadataPatch {
  sortOrder?: number;
}

export interface PortableSshHost {
  alias: string;
  aliases: string[];
  description?: string;
  options: HostBlockOptions;
  metadata?: PortableHostMetadata;
}

export interface PortableSavedHost {
  id: string;
  name: string;
  profile: SavedHostProfile['profile'];
  metadata: PortableHostMetadata;
}

export interface PortableConnections {
  sshHosts: PortableSshHost[];
  savedHosts: PortableSavedHost[];
  hostOrder: ManagedHostRef[];
  /** Saved local shell profiles from a third-party import review; not stored in backups. */
  localShellProfiles?: BackupPreferences['localShellProfiles'];
}

export interface BackupLoggingPolicy {
  profileKey: string;
  policy: SessionLoggingPolicyInput;
}

/** A folder's shared SSH defaults. The vault password never leaves the vault. */
export interface PortableFolderSettings {
  path: string;
  auth: FolderAuthSettings;
  /** Steps only: a vault step names its secret, whose value stays in the vault. */
  loginSequence?: LoginSequence;
}

/**
 * A shared sessions link. Its hosts are in the backup like any other, and
 * restoring the link with them lets it go on keeping those hosts up to date.
 */
export type PortableSharedSessionSource = Required<SharedSessionSourceInput>;

export type PortableHistorySettings = Omit<
  SessionHistorySettings,
  'storageLocation'
>;

/** The log folder is a path on this machine, so like the history location it stays behind. */
export type PortableLogFileSettings = Omit<SessionLogFileSettings, 'directory'>;

/**
 * A saved layout of tabs and panes. The scrollback of its terminals and when
 * it was last opened stay behind.
 */
export type PortableWorkspace = Pick<
  WorkspaceRecord,
  'id' | 'name' | 'layout' | 'multiExecGroups' | 'isLocked' | 'isStartup'
>;

export type PortableScript = Pick<SavedScript, 'id' | 'name' | 'body'>;

export type PortableManagementRequest = Pick<
  SavedManagementRequest,
  'id' | 'protocol' | 'profileId' | 'name' | 'request'
>;

/**
 * A connected password manager: where its database or program is, never a
 * password. Hosts and folders refer to it by its ID, so it keeps that ID.
 */
export type PortablePasswordManager = Pick<PasswordManagerSource, 'id' | 'kind' | 'name' | 'config'>;

export interface MuxusBackupData extends PortableConnections {
  preferences: BackupPreferences;
  tunnels: TunnelRecord[];
  loggingPolicies: BackupLoggingPolicy[];
  historySettings: PortableHistorySettings;
  /** Absent in backups from before log files existed. */
  logFileSettings?: PortableLogFileSettings;
  /** Absent in backups from before folder credentials existed. */
  folderSettings?: PortableFolderSettings[];
  /** Absent in backups from before shared sessions existed. */
  sharedSessionSources?: PortableSharedSessionSource[];
  /** This and the three below are absent in backups from before they were kept. */
  passwordManagers?: PortablePasswordManager[];
  workspaces?: PortableWorkspace[];
  scripts?: PortableScript[];
  managementRequests?: PortableManagementRequest[];
}

export interface MuxusBackupV1 {
  format: typeof BACKUP_FORMAT;
  version: typeof LEGACY_TRANSFER_VERSION;
  createdAt: string;
  appVersion?: string;
  data: MuxusBackupData;
}

export interface MuxusBackupV2 {
  format: typeof BACKUP_FORMAT;
  version: typeof TRANSFER_VERSION;
  createdAt: string;
  appVersion?: string;
  data: MuxusBackupData;
}

export type TransferDocument = MuxusBackupV1 | MuxusBackupV2;
export type TransferConflictStrategy = 'keep' | 'replace';

export interface RestoreSelection {
  preferences: boolean;
  connections: boolean;
  tunnels: boolean;
  logging: boolean;
  workspaces: boolean;
  /** Saved scripts and saved NETCONF and gNMI requests. */
  library: boolean;
}

export interface RestoreResult {
  added: number;
  updated: number;
  skipped: number;
}

export interface DataSummary {
  connections: number;
  tunnels: number;
}

export function portableSharedSessionSource(source: PortableSharedSessionSource): PortableSharedSessionSource {
  const { id, name, url, folder, refreshMinutes } = source;
  return { id, name, url, folder, refreshMinutes };
}

/**
 * Validate the stable envelope and bounded collection shapes before any
 * restore request is made. The existing server endpoints remain the final,
 * strict validators for individual hosts and tunnels.
 */
export function parseTransferDocument(text: string): TransferDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!isRecord(parsed)) throw new Error('This is not a Muxus transfer file.');
  if (
    parsed.version !== LEGACY_TRANSFER_VERSION &&
    parsed.version !== TRANSFER_VERSION
  ) {
    throw new Error(
      typeof parsed.version === 'number'
        ? `Muxus transfer version ${parsed.version} is not supported.`
        : 'This file is missing a supported transfer version.',
    );
  }
  if (parsed.format !== BACKUP_FORMAT) {
    throw new Error('This is not a Muxus backup file.');
  }
  if (
    typeof parsed.createdAt !== 'string' ||
    Number.isNaN(Date.parse(parsed.createdAt)) ||
    !isRecord(parsed.data)
  ) {
    throw new Error('The Muxus transfer file is incomplete.');
  }
  validateConnections(parsed.data, parsed.version);
  validateBackupData(parsed.data);
  return parsed as unknown as TransferDocument;
}

export function finiteRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validateConnections(
  data: Record<string, unknown>,
  version: TransferDocument['version'],
): void {
  if (
    !boundedArray(data.sshHosts, 10_000) ||
    !boundedArray(data.savedHosts, 10_000) ||
    !boundedArray(data.hostOrder, 20_000) ||
    !data.sshHosts.every(
      (host) =>
        isRecord(host) &&
        nonEmptyString(host.alias) &&
        boundedArray(host.aliases, 100) &&
        host.aliases.length > 0 &&
        host.aliases.every(nonEmptyString) &&
        isRecord(host.options) &&
        (host.description === undefined ||
          typeof host.description === 'string') &&
        (host.metadata === undefined || isRecord(host.metadata)),
    ) ||
    !data.savedHosts.every(
      (host) =>
        isRecord(host) &&
        nonEmptyString(host.id) &&
        nonEmptyString(host.name) &&
        isRecord(host.profile) &&
        (host.profile.kind === 'telnet' ||
          host.profile.kind === 'serial' ||
          (version >= 2 &&
            (host.profile.kind === 'ssh' ||
              host.profile.kind === 'rdp' ||
              host.profile.kind === 'vnc' ||
              host.profile.kind === 'gnmi' ||
              host.profile.kind === 'netconf' ||
              host.profile.kind === 'web'))) &&
        isRecord(host.metadata),
    ) ||
    !data.hostOrder.every(
      (ref) =>
        isRecord(ref) &&
        ((ref.kind === 'ssh' && nonEmptyString(ref.alias)) ||
          (ref.kind === 'profile' && nonEmptyString(ref.id))),
    )
  ) {
    throw new Error('The connection data in this file is incomplete or too large.');
  }
  // Delete each reference as we consume it. A missing key is either unknown
  // or duplicated. It is valid to order just a subset of the hosts.
  const available = new Set<string>();
  for (const host of data.sshHosts) available.add(`ssh:${String((host as Record<string, unknown>).alias)}`);
  for (const host of data.savedHosts) available.add(`profile:${String((host as Record<string, unknown>).id)}`);
  if (available.size !== data.sshHosts.length + data.savedHosts.length) {
    throw new Error('The connection data contains duplicate or unknown items.');
  }
  for (const ref of data.hostOrder) {
    const value = ref as Record<string, unknown>;
    const key = value.kind === 'ssh' ? `ssh:${String(value.alias)}` : `profile:${String(value.id)}`;
    if (!available.delete(key)) throw new Error('The connection data contains duplicate or unknown items.');
  }
}

/** Older backups omit sections added after their release. */
function optionalEntries(
  value: unknown,
  max: number,
  accepts: (entry: Record<string, unknown>) => boolean,
): boolean {
  return value === undefined ||
    (boundedArray(value, max) && value.every((entry) => isRecord(entry) && accepts(entry)));
}

function validateBackupData(data: Record<string, unknown>): void {
  if (
    !isRecord(data.preferences) ||
    !boundedArray(data.tunnels, 10_000) ||
    !boundedArray(data.loggingPolicies, 20_000) ||
    !isRecord(data.historySettings) ||
    !data.tunnels.every(
      (tunnel) =>
        isRecord(tunnel) &&
        nonEmptyString(tunnel.id) &&
        nonEmptyString(tunnel.target) &&
        ['local', 'remote', 'dynamic'].includes(String(tunnel.type)) &&
        Number.isInteger(tunnel.bindPort) &&
        (tunnel.autoStart === undefined || typeof tunnel.autoStart === 'boolean') &&
        (tunnel.autoReconnect === undefined || typeof tunnel.autoReconnect === 'boolean'),
    ) ||
    !data.loggingPolicies.every(
      (entry) =>
        isRecord(entry) &&
        nonEmptyString(entry.profileKey) &&
        isRecord(entry.policy) &&
        typeof entry.policy.enabled === 'boolean' &&
        typeof entry.policy.captureInput === 'boolean' &&
        Number.isInteger(entry.policy.maxPartBytes) &&
        Number.isInteger(entry.policy.maxParts) &&
        (entry.policy.logToFile === undefined || typeof entry.policy.logToFile === 'boolean'),
    ) ||
    !finiteNumber(data.historySettings.maxTotalBytes) ||
    !finiteNumber(data.historySettings.minFreeBytes) ||
    !finiteNumber(data.historySettings.minFreePercent) ||
    (data.logFileSettings !== undefined &&
      (!isRecord(data.logFileSettings) ||
        !nonEmptyString(data.logFileSettings.filenamePattern) ||
        data.logFileSettings.filenamePattern.length > 200 ||
        typeof data.logFileSettings.timestamps !== 'boolean')) ||
    !optionalEntries(data.folderSettings, 500, (entry) =>
      nonEmptyString(entry.path) && entry.path.length <= 300 && isRecord(entry.auth),
    ) ||
    !optionalEntries(data.sharedSessionSources, 200, (entry) =>
      nonEmptyString(entry.id) &&
      nonEmptyString(entry.name) &&
      nonEmptyString(entry.url) &&
      nonEmptyString(entry.folder) &&
      Number.isInteger(entry.refreshMinutes) &&
      finiteRange(entry.refreshMinutes, 0, MAX_SHARED_SESSIONS_REFRESH_MINUTES),
    ) ||
    !optionalEntries(data.passwordManagers, 100, (entry) =>
      nonEmptyString(entry.id) &&
      nonEmptyString(entry.kind) &&
      typeof entry.name === 'string' &&
      isRecord(entry.config),
    ) ||
    !optionalEntries(data.workspaces, 1_000, (entry) =>
      nonEmptyString(entry.id) &&
      nonEmptyString(entry.name) &&
      isRecord(entry.layout) &&
      Array.isArray(entry.multiExecGroups) &&
      typeof entry.isLocked === 'boolean' &&
      typeof entry.isStartup === 'boolean',
    ) ||
    !optionalEntries(data.scripts, 5_000, (entry) =>
      nonEmptyString(entry.id) && nonEmptyString(entry.name) && typeof entry.body === 'string',
    ) ||
    !optionalEntries(data.managementRequests, 20_000, (entry) =>
      nonEmptyString(entry.id) &&
      (entry.protocol === 'gnmi' || entry.protocol === 'netconf') &&
      (entry.profileId === undefined || nonEmptyString(entry.profileId)) &&
      nonEmptyString(entry.name) &&
      isRecord(entry.request),
    )
  ) {
    throw new Error('The backup data is incomplete or too large.');
  }
  function repeats(entries: unknown, key = 'id'): boolean {
    if (!Array.isArray(entries)) return false;
    const seen = new Set<string>();
    for (const entry of entries) {
      const id = String((entry as Record<string, unknown>)[key]);
      if (seen.has(id)) return true;
      seen.add(id);
    }
    return false;
  }
  if (
    repeats(data.tunnels) ||
    repeats(data.loggingPolicies, 'profileKey') ||
    repeats(data.passwordManagers) ||
    repeats(data.workspaces) ||
    repeats(data.scripts) ||
    repeats(data.managementRequests)
  ) {
    throw new Error('The backup contains duplicate saved items.');
  }
}

export function boundedArray(value: unknown, max: number): value is unknown[] {
  return Array.isArray(value) && value.length <= max;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
