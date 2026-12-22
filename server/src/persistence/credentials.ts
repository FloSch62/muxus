import type { DatabaseSync } from 'node:sqlite';
import { nanoid } from 'nanoid';
import type { PasswordManagerConfig, PasswordManagerKind } from '@muxus/shared';
import type {
  PasswordManagerSourceRow,
  CredentialRefInput,
  PasswordManagerSourceInput,
  CredentialRefRecord,
  PasswordVaultConfigInput,
  PasswordVaultConfigRecord,
  EncryptedCredentialSecretInput,
  EncryptedCredentialRecord,
} from './records.js';
import { type SqlRow, nullableString, requireNonEmpty, transaction, isoTimestamp } from './sql.js';
import { assertSecretFree } from './profile-values.js';

const CREDENTIAL_SELECT = `
  SELECT refs.id, refs.provider, refs.service, refs.account, refs.label,
         refs.username, refs.created_at, secrets.updated_at, secrets.format_version,
         secrets.nonce, secrets.ciphertext, secrets.auth_tag
  FROM credential_refs AS refs
  JOIN credential_secrets AS secrets ON secrets.credential_ref_id = refs.id
`;

export class Credentials {
  constructor(private readonly db: DatabaseSync, private readonly filename: string) {}

  listSources(): PasswordManagerSourceRow[] {
    return this.db
      .prepare('SELECT * FROM password_manager_sources ORDER BY name COLLATE NOCASE, created_at')
      .all()
      .map(passwordManagerSourceFromRow);
  }

  source(id: string): PasswordManagerSourceRow | undefined {
    const row = this.db.prepare('SELECT * FROM password_manager_sources WHERE id = ?').get(id);
    return row ? passwordManagerSourceFromRow(row) : undefined;
  }

  createSource(input: PasswordManagerSourceInput): PasswordManagerSourceRow {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.config, 'passwordManager.config');
    const id = input.id ?? nanoid();
    this.db
      .prepare('INSERT INTO password_manager_sources(id, kind, name, config_json) VALUES (?, ?, ?, ?)')
      .run(id, input.kind, input.name.trim(), JSON.stringify(input.config));
    return this.source(id)!;
  }

  updateSource(
    id: string,
    input: { name: string; config: PasswordManagerConfig },
  ): PasswordManagerSourceRow | undefined {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.config, 'passwordManager.config');
    this.db
      .prepare(`
        UPDATE password_manager_sources
        SET name = ?, config_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(input.name.trim(), JSON.stringify(input.config), id);
    return this.source(id);
  }

  /** Hosts and folders keep their reference; it reports the missing manager when used. */
  deleteSource(id: string): boolean {
    return this.db.prepare('DELETE FROM password_manager_sources WHERE id = ?').run(id).changes > 0;
  }

  upsertRef(input: CredentialRefInput): CredentialRefRecord {
    requireNonEmpty(input.provider, 'provider');
    requireNonEmpty(input.service, 'service');
    requireNonEmpty(input.account, 'account');
    const existing = this.db
      .prepare(`
        SELECT id FROM credential_refs
        WHERE provider = ? AND service = ? AND account = ?
      `)
      .get(input.provider, input.service, input.account);
    const id = existing ? String(existing.id) : nanoid();
    this.db
      .prepare(`
        INSERT INTO credential_refs(id, provider, service, account, label, username)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider, service, account) DO UPDATE SET
          label = excluded.label,
          username = excluded.username,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(
        id,
        input.provider,
        input.service,
        input.account,
        input.label?.trim() || null,
        input.username?.trim() || null,
      );
    return {
      id,
      ...input,
      label: input.label?.trim() || undefined,
      username: input.username?.trim() || undefined,
    };
  }

  vaultConfig(): PasswordVaultConfigRecord | undefined {
    const row = this.db.prepare('SELECT * FROM password_vault WHERE singleton = 1').get();
    if (!row) return undefined;
    return passwordVaultConfigFromRow(row);
  }

  createVaultConfig(input: PasswordVaultConfigInput): void {
    this.db
      .prepare(`
        INSERT INTO password_vault(
          singleton, format_version, vault_id, unlock_policy,
          kdf_algorithm, kdf_salt, kdf_cost,
          kdf_block_size, kdf_parallelism, master_key_nonce,
          master_key_ciphertext, master_key_tag, key_check
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.formatVersion,
        input.vaultId,
        input.unlockPolicy,
        input.kdfAlgorithm,
        input.kdfSalt,
        input.kdfCost,
        input.kdfBlockSize,
        input.kdfParallelism,
        input.masterKeyNonce,
        input.masterKeyCiphertext,
        input.masterKeyTag,
        input.keyCheck ?? null,
      );
  }

  updateVaultConfig(input: PasswordVaultConfigInput): void {
    const changed = this.db
      .prepare(`
        UPDATE password_vault
        SET format_version = ?, vault_id = ?, unlock_policy = ?,
            kdf_algorithm = ?, kdf_salt = ?,
            kdf_cost = ?, kdf_block_size = ?, kdf_parallelism = ?,
            master_key_nonce = ?, master_key_ciphertext = ?,
            master_key_tag = ?, key_check = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE singleton = 1
      `)
      .run(
        input.formatVersion,
        input.vaultId,
        input.unlockPolicy,
        input.kdfAlgorithm,
        input.kdfSalt,
        input.kdfCost,
        input.kdfBlockSize,
        input.kdfParallelism,
        input.masterKeyNonce,
        input.masterKeyCiphertext,
        input.masterKeyTag,
        input.keyCheck ?? null,
      );
    if (Number(changed.changes) !== 1) throw new Error('password vault is not configured');
    this.flushSensitivePages();
  }

  pendingKeyCleanup(): string[] {
    return this.db
      .prepare(
        'SELECT vault_id FROM password_vault_key_cleanup ORDER BY created_at',
      )
      .all()
      .map((row) => String(row.vault_id));
  }

  queueKeyCleanup(vaultId: string): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO password_vault_key_cleanup(vault_id) VALUES (?)',
      )
      .run(vaultId);
  }

  finishKeyCleanup(vaultId: string): void {
    this.db
      .prepare('DELETE FROM password_vault_key_cleanup WHERE vault_id = ?')
      .run(vaultId);
  }

  get(
    provider: string,
    service: string,
    account: string,
  ): EncryptedCredentialRecord | undefined {
    const row = this.db
      .prepare(`
        ${CREDENTIAL_SELECT}
        WHERE refs.provider = ? AND refs.service = ? AND refs.account = ?
      `)
      .get(provider, service, account);
    return row ? encryptedCredentialFromRow(row) : undefined;
  }

  getById(
    id: string,
    provider: string,
  ): EncryptedCredentialRecord | undefined {
    const row = this.db
      .prepare(`
        ${CREDENTIAL_SELECT}
        WHERE refs.id = ? AND refs.provider = ?
      `)
      .get(id, provider);
    return row ? encryptedCredentialFromRow(row) : undefined;
  }

  list(provider: string, service: string): EncryptedCredentialRecord[] {
    return this.db
      .prepare(`
        ${CREDENTIAL_SELECT}
        WHERE refs.provider = ? AND refs.service = ?
        ORDER BY refs.label COLLATE NOCASE, refs.account
      `)
      .all(provider, service)
      .map(encryptedCredentialFromRow);
  }

  /**
   * Reserve the credential reference and create its authenticated ciphertext
   * in one transaction. If sealing throws, no reference-only row survives.
   */
  upsert(
    input: CredentialRefInput,
    seal: (ref: CredentialRefRecord) => EncryptedCredentialSecretInput,
  ): EncryptedCredentialRecord {
    transaction(this.db, () => {
      const ref = this.upsertRef(input);
      const encrypted = seal(ref);
      this.db
        .prepare(`
          INSERT INTO credential_secrets(
            credential_ref_id, format_version, nonce, ciphertext, auth_tag
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(credential_ref_id) DO UPDATE SET
            format_version = excluded.format_version,
            nonce = excluded.nonce,
            ciphertext = excluded.ciphertext,
            auth_tag = excluded.auth_tag,
            updated_at = CURRENT_TIMESTAMP
        `)
        .run(
          ref.id,
          encrypted.formatVersion,
          encrypted.nonce,
          encrypted.ciphertext,
          encrypted.authTag,
        );
    });
    this.flushSensitivePages();
    return this.get(input.provider, input.service, input.account)!;
  }

  /** Refresh a credential's display label (a folder password after a rename). */
  updateLabel(
    provider: string,
    service: string,
    account: string,
    label: string,
  ): boolean {
    return (
      Number(
        this.db
          .prepare(`
            UPDATE credential_refs
            SET label = ?, updated_at = CURRENT_TIMESTAMP
            WHERE provider = ? AND service = ? AND account = ?
          `)
          .run(label, provider, service, account).changes,
      ) === 1
    );
  }

  /** Rename a credential and change its user name; the ciphertext stays as it is. */
  updateDetails(
    id: string,
    provider: string,
    details: { label: string; username?: string },
  ): boolean {
    return (
      Number(
        this.db
          .prepare(`
            UPDATE credential_refs
            SET label = ?, username = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND provider = ?
          `)
          .run(details.label.trim(), details.username?.trim() || null, id, provider).changes,
      ) === 1
    );
  }

  delete(id: string, provider: string): boolean {
    const deleted =
      Number(
        this.db
          .prepare('DELETE FROM credential_refs WHERE id = ? AND provider = ?')
          .run(id, provider).changes,
      ) === 1;
    if (deleted) this.flushSensitivePages();
    return deleted;
  }

  deleteVaultData(provider: string): void {
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM credential_refs WHERE provider = ?').run(provider);
      this.db.prepare('DELETE FROM password_vault WHERE singleton = 1').run();
    });
    this.flushSensitivePages(true);
  }

  private flushSensitivePages(compact = false): void {
    if (this.filename === ':memory:') return;
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    if (compact) {
      this.db.exec('VACUUM');
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    }
  }
}

function blob(row: SqlRow, key: string): Buffer {
  const value = row[key];
  if (!(value instanceof Uint8Array)) throw new Error(`invalid database blob: ${key}`);
  return Buffer.from(value);
}

function passwordVaultConfigFromRow(row: SqlRow): PasswordVaultConfigRecord {
  return {
    formatVersion: Number(row.format_version) as 2 | 3,
    vaultId: String(row.vault_id),
    unlockPolicy: String(
      row.unlock_policy,
    ) as PasswordVaultConfigRecord['unlockPolicy'],
    kdfAlgorithm: String(row.kdf_algorithm) as 'scrypt',
    kdfSalt: blob(row, 'kdf_salt'),
    kdfCost: Number(row.kdf_cost),
    kdfBlockSize: Number(row.kdf_block_size),
    kdfParallelism: Number(row.kdf_parallelism),
    masterKeyNonce: blob(row, 'master_key_nonce'),
    masterKeyCiphertext: blob(row, 'master_key_ciphertext'),
    masterKeyTag: blob(row, 'master_key_tag'),
    keyCheck:
      row.key_check instanceof Uint8Array
        ? Buffer.from(row.key_check)
        : undefined,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}

function encryptedCredentialFromRow(row: SqlRow): EncryptedCredentialRecord {
  return {
    id: String(row.id),
    provider: String(row.provider),
    service: String(row.service),
    account: String(row.account),
    label: nullableString(row.label) ?? undefined,
    username: nullableString(row.username) ?? undefined,
    formatVersion: Number(row.format_version) as 1,
    nonce: blob(row, 'nonce'),
    ciphertext: blob(row, 'ciphertext'),
    authTag: blob(row, 'auth_tag'),
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}

function passwordManagerSourceFromRow(row: SqlRow): PasswordManagerSourceRow {
  return {
    id: String(row.id),
    kind: String(row.kind) as PasswordManagerKind,
    name: String(row.name),
    config: JSON.parse(String(row.config_json)) as PasswordManagerConfig,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}
