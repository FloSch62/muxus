import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { nanoid } from 'nanoid';
import type {
  FolderAuthSettings,
  ForwardType,
  LoginSequence,
  ManagedHostRef,
  ManagementProtocol,
  OpenSshMetadataPatch,
  PasswordManagerConfig,
  SavedHostProfileInput,
  SavedManagementRequest,
  SavedScript,
  SavedScriptInput,
  SavedManagementRequestInput,
  SessionHistorySettingsInput,
  SessionLogFileSettings,
  SessionLoggingPolicyInput,
  SharedSessionHost,
  SharedSessionSourceInput,
  TunnelInput,
  TunnelRecord,
} from '@muxus/shared';
import type {
  NativeConnectionInput,
  WorkspaceInput,
  CredentialRefInput,
  PasswordManagerSourceInput,
  CredentialRefRecord,
  PasswordVaultConfigInput,
  EncryptedCredentialInput,
  EncryptedCredentialSecretInput,
} from './records.js';
import { type SqlRow, optionalString, requireNonEmpty, isoTimestamp } from './sql.js';
import { migrate } from './migrations.js';
import { assertSecretFree } from './profile-values.js';
import { type HostKey, HostProfiles } from './host-profiles.js';
import { Credentials } from './credentials.js';
import { Workspaces } from './workspaces.js';
import { SharedSessions } from './shared-sessions.js';
import { LoggingSettings } from './logging-settings.js';
import { FolderSettings } from './folder-settings.js';

export {
  type OpenSshMetadata,
  type PasswordManagerSourceRow,
  type FolderSettingsRow,
  type NativeConnectionInput,
  type CredentialRefInput,
  type CredentialRefRecord,
  type PasswordVaultConfigInput,
  type PasswordVaultConfigRecord,
  type EncryptedCredentialInput,
  type EncryptedCredentialSecretInput,
  type EncryptedCredentialRecord,
  type WorkspaceRecord,
  type WorkspaceSummary,
  WorkspaceLockedError,
  type TerminalSnapshotRecord,
  type SessionLogCreateInput,
} from './records.js';
export { assertSecretFree, cleanPasswordRef } from './profile-values.js';

const REQUEST_COLUMNS =
  'id, protocol, profile_id, name, request_json, created_at, updated_at';

const TUNNEL_COLUMNS =
  'id, name, target, ssh_options_json, type, bind_port, target_host, target_port, auto_start, auto_reconnect, created_at, updated_at';

/** Public persistence API. All stores share this connection and its transactions. */
export class MuxusDatabase {
  private readonly db: DatabaseSync;
  private readonly hosts: HostProfiles;
  private readonly credentials: Credentials;
  private readonly workspaces: Workspaces;
  private readonly shared: SharedSessions;
  private readonly logging: LoggingSettings;
  private readonly folders: FolderSettings;

  constructor(readonly filename: string) {
    if (filename !== ':memory:') {
      mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(filename);
    if (filename !== ':memory:') {
      try {
        chmodSync(filename, 0o600);
      } catch {
        /* permissions may be controlled by the platform/filesystem */
      }
    }
    this.db.exec(
      'PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;',
    );
    if (filename !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    migrate(this.db);
    this.hosts = new HostProfiles(this.db);
    this.credentials = new Credentials(this.db, filename);
    this.workspaces = new Workspaces(this.db);
    this.shared = new SharedSessions(this.db, this.hosts);
    this.logging = new LoggingSettings(this.db);
    this.folders = new FolderSettings(this.db);
  }

  close(): void {
    this.db.close();
  }

  appliedMigrations(): Array<{ version: number; name: string }> {
    return this.db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => ({ version: Number(row.version), name: String(row.name) }));
  }

  // Host profiles and OpenSSH aliases
  openSshMetadata(aliases?: readonly string[]) { return this.hosts.aliasMetadata(aliases); }
  groupForAlias(alias: string) { return this.hosts.groupForAlias(alias); }
  groupForSavedHost(id: string) { return this.hosts.groupForProfile(id); }
  sharedSourceForSavedHost(id: string) { return this.hosts.sharedSourceForProfile(id); }
  sftpDisabledForAlias(alias: string) { return this.hosts.aliasFlag(alias, 'disableSftp'); }

  consoleCompatibilityForAlias(alias: string) {
    return this.hosts.aliasFlag(alias, 'consoleCompatibility');
  }

  systemOpenSshForAlias(alias: string) { return this.hosts.aliasFlag(alias, 'systemOpenSsh'); }
  systemOpenSshForSavedHost(id: string) { return this.hosts.profileFlag(id, 'systemOpenSsh'); }
  passwordRefForAlias(alias: string) { return this.hosts.passwordRefForAlias(alias); }
  passwordRefForSavedHost(id: string) { return this.hosts.passwordRefForProfile(id); }
  jumpFallbacksForAlias(alias: string) { return this.hosts.jumpFallbacksForAlias(alias); }
  sftpDisabledForSavedHost(id: string) { return this.hosts.profileFlag(id, 'disableSftp'); }

  consoleCompatibilityForSavedHost(id: string) {
    return this.hosts.profileFlag(id, 'consoleCompatibility');
  }

  updateOpenSshMetadata(alias: string, patch: OpenSshMetadataPatch) {
    return this.hosts.updateAliasMetadata(alias, patch);
  }

  reorderManagedHosts(refs: readonly ManagedHostRef[]) { return this.hosts.reorder(refs); }
  recordOpenSshConnection(alias: string) { return this.hosts.recordAliasConnection(alias); }

  renameOpenSshAlias(previousAlias: string, nextAlias: string) {
    return this.hosts.renameAlias(previousAlias, nextAlias);
  }

  createNativeConnection(input: NativeConnectionInput) {
    return this.hosts.createNativeConnection(input);
  }

  listSavedHostProfiles() { return this.hosts.listProfiles(); }
  saveSavedHostProfile(input: SavedHostProfileInput) { return this.hosts.saveProfile(input); }
  savedHostProfile(id: string) { return this.hosts.profile(id); }
  savedHostName(id: string) {
    const saved = this.hosts.profile(id);
    return saved?.metadata.displayName ?? saved?.name;
  }
  openSshHostName(alias: string) { return this.openSshMetadata([alias]).get(alias)?.displayName; }

  updateSavedHostMetadata(id: string, patch: OpenSshMetadataPatch) {
    return this.hosts.updateProfileMetadata(id, patch);
  }

  recordSavedHostConnection(id: string) { return this.hosts.recordProfileConnection(id); }
  deleteSavedHostProfile(id: string) { return this.hosts.deleteProfile(id); }
  hostLoginSequence(host: HostKey) { return this.hosts.loginSequence(host); }
  hostAntiIdle(host: HostKey) { return this.hosts.antiIdle(host); }
  hostInputKeys(host: HostKey) { return this.hosts.inputKeys(host); }

  // Password manager sources and encrypted credentials
  listPasswordManagerSources() { return this.credentials.listSources(); }
  passwordManagerSource(id: string) { return this.credentials.source(id); }

  createPasswordManagerSource(input: PasswordManagerSourceInput) {
    return this.credentials.createSource(input);
  }

  updatePasswordManagerSource(id: string, input: { name: string; config: PasswordManagerConfig }) {
    return this.credentials.updateSource(id, input);
  }

  deletePasswordManagerSource(id: string) { return this.credentials.deleteSource(id); }
  upsertCredentialRef(input: CredentialRefInput) { return this.credentials.upsertRef(input); }
  passwordVaultConfig() { return this.credentials.vaultConfig(); }

  createPasswordVaultConfig(input: PasswordVaultConfigInput) {
    return this.credentials.createVaultConfig(input);
  }

  updatePasswordVaultConfig(input: PasswordVaultConfigInput) {
    return this.credentials.updateVaultConfig(input);
  }

  pendingPasswordVaultKeyCleanup() { return this.credentials.pendingKeyCleanup(); }
  queuePasswordVaultKeyCleanup(vaultId: string) { return this.credentials.queueKeyCleanup(vaultId); }
  finishPasswordVaultKeyCleanup(vaultId: string) { return this.credentials.finishKeyCleanup(vaultId); }

  encryptedCredential(provider: string, service: string, account: string) {
    return this.credentials.get(provider, service, account);
  }

  encryptedCredentialById(id: string, provider: string) {
    return this.credentials.getById(id, provider);
  }

  listEncryptedCredentials(provider: string, service: string) {
    return this.credentials.list(provider, service);
  }

  upsertEncryptedCredential(input: EncryptedCredentialInput) {
    return this.credentials.upsert(input, () => input);
  }

  upsertEncryptedCredentialAtomically(
    input: CredentialRefInput,
    seal: (ref: CredentialRefRecord) => EncryptedCredentialSecretInput,
  ) {
    return this.credentials.upsert(input, seal);
  }

  updateCredentialRefLabel(provider: string, service: string, account: string, label: string) {
    return this.credentials.updateLabel(provider, service, account, label);
  }

  updateCredentialRefDetails(id: string, provider: string, details: { label: string; username?: string }) {
    return this.credentials.updateDetails(id, provider, details);
  }

  deleteEncryptedCredential(id: string, provider: string) {
    return this.credentials.delete(id, provider);
  }

  deletePasswordVaultData(provider: string) { return this.credentials.deleteVaultData(provider); }

  // Workspaces and terminal snapshots
  saveWorkspace(input: WorkspaceInput, overwriteLocked = false) {
    return this.workspaces.save(input, overwriteLocked);
  }

  saveWorkspaceWithDefaultName(input: Pick<WorkspaceInput, 'layout' | 'multiExecGroups'>) {
    return this.workspaces.saveWithDefaultName(input);
  }

  workspace(id: string) { return this.workspaces.get(id); }
  latestWorkspace() { return this.workspaces.latest(); }
  startupWorkspace() { return this.workspaces.startup(); }
  listWorkspaceSummaries() { return this.workspaces.listSummaries(); }
  listWorkspaces() { return this.workspaces.list(); }
  renameWorkspace(id: string, name: string) { return this.workspaces.rename(id, name); }
  setWorkspaceLocked(id: string, isLocked: boolean) { return this.workspaces.setLocked(id, isLocked); }
  openWorkspace(id: string) { return this.workspaces.open(id); }
  setStartupWorkspace(id: string | null) { return this.workspaces.setStartup(id); }
  deleteWorkspace(id: string) { return this.workspaces.delete(id); }

  saveTerminalSnapshot(tabId: string, data: string, formatVersion = 1) {
    return this.workspaces.saveSnapshot(tabId, data, formatVersion);
  }

  terminalSnapshot(tabId: string) { return this.workspaces.snapshot(tabId); }
  pruneTerminalSnapshots(graceSeconds = 3600) { return this.workspaces.pruneSnapshots(graceSeconds); }

  // Shared sessions
  listSharedSessionSources() { return this.shared.listSources(); }
  sharedSessionSource(id: string) { return this.shared.source(id); }
  saveSharedSessionSource(input: SharedSessionSourceInput) { return this.shared.saveSource(input); }
  moveSharedSessionFolders(from: string, to: string) { return this.shared.moveFolders(from, to); }

  deleteSharedSessionSource(id: string, keepHosts = false) {
    return this.shared.deleteSource(id, keepHosts);
  }

  beginSharedSessionCheck(id: string, force: boolean, now = new Date()) {
    return this.shared.beginCheck(id, force, now);
  }

  failSharedSessionCheck(id: string, error: string) { return this.shared.failCheck(id, error); }

  applySharedSessions(sourceId: string, hosts: readonly SharedSessionHost[], now = new Date()) {
    return this.shared.apply(sourceId, hosts, now);
  }

  // Logging and session history
  sessionLoggingPolicy(profileKey: string) { return this.logging.policy(profileKey); }

  saveSessionLoggingPolicy(profileKey: string, input: SessionLoggingPolicyInput) {
    return this.logging.savePolicy(profileKey, input);
  }

  deleteSessionLoggingPolicy(profileKey: string) { return this.logging.deletePolicy(profileKey); }
  sessionHistorySettings() { return this.logging.historySettings(); }

  saveSessionHistorySettings(input: SessionHistorySettingsInput) {
    return this.logging.saveHistorySettings(input);
  }

  sessionLogFileSettings() { return this.logging.fileSettings(); }

  saveSessionLogFileSettings(input: SessionLogFileSettings) {
    return this.logging.saveFileSettings(input);
  }

  finalizeSessionHistorySeparation(compact: boolean) {
    return this.logging.finalizeHistorySeparation(compact);
  }

  hasLegacySessionHistory() { return this.logging.hasLegacyHistory(); }

  // Folder defaults
  listFolderSettings() { return this.folders.list(); }
  folderSettingsForPath(path: string) { return this.folders.forPath(path); }

  upsertFolderSettings(path: string, auth: FolderAuthSettings) {
    return this.folders.upsert(path, auth);
  }

  setFolderLoginSequence(id: string, sequence: LoginSequence | null) {
    return this.folders.setLoginSequence(id, sequence);
  }

  removeFolderSettingsRow(id: string) { return this.folders.removeRow(id); }
  moveFolderSettings(from: string, to: string) { return this.folders.move(from, to); }
  deleteFolderSettings(path: string) { return this.folders.delete(path); }

  /** Saved requests offered on a host: its own and the protocol-wide ones. */
  listManagementRequests(protocol: ManagementProtocol, profileId?: string): SavedManagementRequest[] {
    const rows = this.db
      .prepare(`
        SELECT ${REQUEST_COLUMNS} FROM management_requests
        WHERE protocol = ? AND (profile_id IS NULL OR profile_id = ?)
        ORDER BY name COLLATE NOCASE, created_at
      `)
      .all(protocol, profileId ?? null);
    return rows.map(managementRequestFromRow);
  }

  /** Every saved request of every host and protocol, as a backup needs them. */
  listAllManagementRequests(): SavedManagementRequest[] {
    const rows = this.db
      .prepare(`
        SELECT ${REQUEST_COLUMNS} FROM management_requests
        ORDER BY protocol, name COLLATE NOCASE, created_at
      `)
      .all();
    return rows.map(managementRequestFromRow);
  }

  saveManagementRequest(input: SavedManagementRequestInput): SavedManagementRequest {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.request, 'request');
    const id = input.id ?? nanoid();
    const json = JSON.stringify(input.request);
    const row = this.db
      .prepare(`
        INSERT INTO management_requests(id, protocol, profile_id, name, request_json)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          protocol = excluded.protocol,
          profile_id = excluded.profile_id,
          name = excluded.name,
          request_json = excluded.request_json,
          updated_at = CURRENT_TIMESTAMP
        RETURNING ${REQUEST_COLUMNS}
      `)
      .get(id, input.protocol, input.profileId ?? null, input.name.trim(), json);
    return managementRequestFromRow(row!);
  }

  deleteManagementRequest(id: string): boolean {
    return this.db.prepare('DELETE FROM management_requests WHERE id = ?').run(id).changes > 0;
  }

  /**
   * The RDP certificate or VNC server key trusted for a host, keyed by the SSH
   * gateway it is reached through. `subject` describes what was pinned.
   */
  trustedDesktopIdentity(
    host: string,
    port: number,
    gateway = '',
  ): { fingerprint: string; subject: string } | undefined {
    const row = this.db
      .prepare(`
        SELECT fingerprint, subject FROM remote_desktop_certificates
        WHERE host = ? AND port = ? AND gateway = ?
      `)
      .get(host.toLowerCase(), port, gateway);
    return row ? { fingerprint: String(row.fingerprint), subject: String(row.subject) } : undefined;
  }

  trustDesktopIdentity(input: {
    host: string;
    port: number;
    gateway?: string;
    fingerprint: string;
    subject: string;
  }): void {
    requireNonEmpty(input.host, 'host');
    requireNonEmpty(input.fingerprint, 'fingerprint');
    this.db
      .prepare(`
        INSERT INTO remote_desktop_certificates(host, port, gateway, fingerprint, subject)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(host, port, gateway) DO UPDATE SET
          fingerprint = excluded.fingerprint,
          subject = excluded.subject,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(input.host.toLowerCase(), input.port, input.gateway ?? '', input.fingerprint, input.subject);
  }

  listScripts(): SavedScript[] {
    return this.db
      .prepare('SELECT * FROM scripts ORDER BY name COLLATE NOCASE, created_at')
      .all()
      .map(scriptFromRow);
  }

  saveScript(input: SavedScriptInput): SavedScript {
    requireNonEmpty(input.name, 'name');
    const id = input.id ?? nanoid();
    const row = this.db
      .prepare(`
        INSERT INTO scripts(id, name, body) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, body = excluded.body, updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `)
      .get(id, input.name.trim(), input.body);
    return scriptFromRow(row!);
  }

  deleteScript(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM scripts WHERE id = ?').run(id).changes) > 0;
  }

  listTunnels(): TunnelRecord[] {
    return this.db
      .prepare(`
        SELECT ${TUNNEL_COLUMNS} FROM tunnels
        ORDER BY COALESCE(NULLIF(name, ''), target) COLLATE NOCASE, created_at
      `)
      .all()
      .map(tunnelFromRow);
  }

  saveTunnel(input: TunnelInput): TunnelRecord {
    requireNonEmpty(input.target, 'target');
    assertSecretFree(input.sshOptions, 'tunnel.sshOptions');
    const dynamic = input.type === 'dynamic';
    if (!dynamic && (!input.targetHost?.trim() || !input.targetPort)) {
      throw new Error('targetHost and targetPort are required for local/remote tunnels');
    }
    const id = input.id ?? nanoid();
    const row = this.db
      .prepare(`
        INSERT INTO tunnels(id, name, target, ssh_options_json, type, bind_port, target_host, target_port, auto_start, auto_reconnect)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          target = excluded.target,
          ssh_options_json = excluded.ssh_options_json,
          type = excluded.type,
          bind_port = excluded.bind_port,
          target_host = excluded.target_host,
          target_port = excluded.target_port,
          auto_start = excluded.auto_start,
          auto_reconnect = excluded.auto_reconnect,
          updated_at = CURRENT_TIMESTAMP
        RETURNING ${TUNNEL_COLUMNS}
      `)
      .get(
        id,
        input.name?.trim() || null,
        input.target.trim(),
        input.sshOptions === undefined ? null : JSON.stringify(input.sshOptions),
        input.type,
        input.bindPort,
        dynamic ? null : input.targetHost!.trim(),
        dynamic ? null : input.targetPort!,
        input.autoStart ? 1 : 0,
        input.autoReconnect ? 1 : 0,
      );
    return tunnelFromRow(row!);
  }

  tunnel(id: string): TunnelRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT ${TUNNEL_COLUMNS} FROM tunnels WHERE id = ?
      `)
      .get(id);
    return row ? tunnelFromRow(row) : undefined;
  }

  deleteTunnel(id: string): boolean {
    return this.db.prepare('DELETE FROM tunnels WHERE id = ?').run(id).changes > 0;
  }
}

function tunnelFromRow(row: SqlRow): TunnelRecord {
  const type = String(row.type) as ForwardType;
  const sshOptions =
    typeof row.ssh_options_json === 'string'
      ? (JSON.parse(row.ssh_options_json) as TunnelRecord['sshOptions'])
      : undefined;
  return {
    id: String(row.id),
    name: optionalString(row.name),
    target: String(row.target),
    sshOptions,
    type,
    bindPort: Number(row.bind_port),
    targetHost: type === 'dynamic' ? undefined : String(row.target_host),
    targetPort: type === 'dynamic' ? undefined : Number(row.target_port),
    autoStart: Number(row.auto_start) === 1,
    autoReconnect: Number(row.auto_reconnect) === 1,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}

function scriptFromRow(row: SqlRow): SavedScript {
  return {
    id: String(row.id),
    name: String(row.name),
    body: String(row.body),
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}

function managementRequestFromRow(row: SqlRow): SavedManagementRequest {
  const profileId = optionalString(row.profile_id);
  return {
    id: String(row.id),
    protocol: String(row.protocol) as ManagementProtocol,
    ...(profileId ? { profileId } : {}),
    name: String(row.name),
    request: JSON.parse(String(row.request_json)) as Record<string, unknown>,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}
