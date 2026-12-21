import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { nanoid } from 'nanoid';
import type {
  AntiIdle,
  ExternalPasswordRef,
  LoginSequence,
  ManagedHostRef,
  OpenSshMetadataPatch,
  SavedHostProfile,
  SavedHostProfileInput,
} from '@muxus/shared';
import type { OpenSshMetadata, NativeConnectionInput } from './records.js';
import {
  type SqlRow,
  optionalString,
  nullableString,
  nullableNumber,
  requireNonEmpty,
  transaction,
} from './sql.js';
import {
  assertSecretFree,
  metadataFromRow,
  jumpFallbacksFromJson,
  savedHostFromRow,
  readInputKeys,
  loginSequenceFromJson,
  antiIdleFromJson,
  passwordRefFromJson,
  cleanPasswordRef,
  loginSequenceColumn,
} from './profile-values.js';

/** Kinds stored as Muxus-owned saved hosts (everything but OpenSSH metadata rows). */
const SAVED_HOST_KINDS = ['ssh', 'serial', 'telnet', 'rdp', 'vnc', 'gnmi', 'netconf', 'web'] as const;
export const SAVED_HOST_KINDS_SQL = `(${SAVED_HOST_KINDS.map((kind) => `'${kind}'`).join(', ')})`;

const SAVED_HOST_SELECT = `
  SELECT profiles.*, groups.name AS group_name
  FROM connection_profiles AS profiles
  LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
  WHERE profiles.kind IN ${SAVED_HOST_KINDS_SQL}`;

export type HostKey = { alias: string } | { profileId: string };
type SshFlag = 'disableSftp' | 'consoleCompatibility' | 'systemOpenSsh';

const SSH_FLAGS = `
  SELECT disable_sftp AS disableSftp, console_compatibility AS consoleCompatibility,
         system_openssh AS systemOpenSsh
  FROM connection_profiles`;

export class HostProfiles {
  private readonly sshFlagsByAlias: StatementSync;
  private readonly metadataByAlias: StatementSync;
  private readonly allOpenSshMetadata: StatementSync;
  private readonly writeMetadata: StatementSync;
  private readonly savedById: StatementSync;
  private readonly terminalById: StatementSync;
  private readonly sshFlagsById: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    const openSshMetadataQuery = `
      SELECT
        profiles.id,
        profiles.name,
        profiles.ssh_alias,
        profiles.group_id,
        profiles.sort_order,
        profiles.color,
        profiles.icon,
        profiles.terminal_scheme,
        profiles.terminal_font_color,
        profiles.terminal_background_color,
        profiles.keyword_highlights_json,
        profiles.command_button_group,
        profiles.paste_line_delay_ms,
        profiles.paste_char_delay_ms,
        profiles.paste_prompt_wait_json,
        profiles.anti_idle_json,
        profiles.backspace_key,
        profiles.enter_key,
        profiles.implicit_cr,
        profiles.local_echo,
        profiles.disable_sftp,
        profiles.console_compatibility,
        profiles.system_openssh,
        profiles.discover_environments,
        profiles.source_control,
        profiles.login_sequence_json,
        profiles.password_ref_json,
        profiles.proxy_jump_fallbacks_json,
        profiles.last_connected_at,
        profiles.connect_count,
        groups.name AS group_name
      FROM connection_profiles AS profiles
      LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
      WHERE profiles.kind = 'openssh'`;
    this.metadataByAlias = this.db.prepare(`${openSshMetadataQuery} AND profiles.ssh_alias = ?`);
    // The host list wants every alias: one pass beats a lookup per host.
    this.allOpenSshMetadata = this.db.prepare(openSshMetadataQuery);
    this.writeMetadata = db.prepare(`
      UPDATE connection_profiles
      SET name = ?,
          group_id = ?,
          color = ?,
          icon = ?,
          terminal_scheme = ?,
          terminal_font_color = ?,
          terminal_background_color = ?,
          keyword_highlights_json = ?,
          command_button_group = ?,
          paste_line_delay_ms = ?,
          paste_char_delay_ms = ?,
          paste_prompt_wait_json = ?,
          anti_idle_json = ?,
          backspace_key = ?,
          enter_key = ?,
          implicit_cr = ?,
          local_echo = ?,
          disable_sftp = ?,
          console_compatibility = ?,
          system_openssh = ?,
          discover_environments = ?,
          source_control = ?,
          login_sequence_json = ?,
          proxy_jump_fallbacks_json = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
    this.savedById = db.prepare(`${SAVED_HOST_SELECT} AND profiles.id = ?`);
    this.terminalById = db.prepare(`
      SELECT profiles.login_sequence_json, profiles.anti_idle_json, profiles.backspace_key,
             profiles.enter_key, groups.name AS group_name
      FROM connection_profiles AS profiles
      LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
      WHERE profiles.id = ? AND profiles.kind IN ${SAVED_HOST_KINDS_SQL}
    `);
    this.sshFlagsById = db.prepare(`${SSH_FLAGS} WHERE id = ? AND kind = 'ssh'`);
    this.sshFlagsByAlias = db.prepare(`${SSH_FLAGS} WHERE ssh_alias = ? AND kind = 'openssh'`);
  }

  /** Metadata of the given aliases, or of every OpenSSH host when none are given. */
  aliasMetadata(aliases?: readonly string[]): Map<string, OpenSshMetadata> {
    const result = new Map<string, OpenSshMetadata>();
    if (!aliases) {
      for (const row of this.allOpenSshMetadata.all()) {
        result.set(String(row.ssh_alias), metadataFromRow(row));
      }
      return result;
    }

    // Small lookups use the unique alias index. Bulk requests read the table
    // once and still return rows in the order requested by the caller.
    const rows = new Map<string, SqlRow>();
    const bulk = aliases.length > 64;
    if (bulk) {
      for (const row of this.allOpenSshMetadata.all()) rows.set(String(row.ssh_alias), row);
    }
    for (const alias of aliases) {
      if (result.has(alias)) continue;
      const row = bulk ? rows.get(alias) : this.metadataByAlias.get(alias);
      if (row) result.set(alias, metadataFromRow(row));
    }
    return result;
  }

  /** The sidebar folder an OpenSSH alias lives in, for dial-time folder defaults. */
  groupForAlias(alias: string): string | undefined {
    const row = this.metadataByAlias.get(alias);
    return row ? optionalString(row.group_name) : undefined;
  }

  /** The sidebar folder a Muxus-owned host lives in. */
  groupForProfile(id: string): string | undefined {
    const row = this.db
      .prepare(`
        SELECT groups.name AS group_name
        FROM connection_profiles AS profiles
        LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
        WHERE profiles.id = ? AND profiles.kind = 'ssh'
      `)
      .get(id);
    return optionalString(row?.group_name);
  }

  /** The shared sessions link a Muxus-owned host came from, if any. */
  sharedSourceForProfile(id: string): string | undefined {
    const row = this.db.prepare('SELECT shared_source_id FROM connection_profiles WHERE id = ?').get(id);
    return optionalString(row?.shared_source_id);
  }

  aliasFlag(alias: string, key: SshFlag): boolean {
    return this.sshFlagsByAlias.get(alias)?.[key] === 1;
  }

  profileFlag(id: string, key: SshFlag): boolean {
    return this.sshFlagsById.get(id)?.[key] === 1;
  }

  /** The password-manager entry an OpenSSH alias logs in with, when one is linked. */
  passwordRefForAlias(alias: string): ExternalPasswordRef | undefined {
    return passwordRefFromJson(this.metadataByAlias.get(alias)?.password_ref_json);
  }

  /** The password-manager entry a Muxus-owned host logs in with, when one is linked. */
  passwordRefForProfile(id: string): ExternalPasswordRef | undefined {
    const row = this.db
      .prepare(
        `SELECT password_ref_json FROM connection_profiles
         WHERE id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}`,
      )
      .get(id);
    return passwordRefFromJson(row?.password_ref_json);
  }

  /** Undefined keeps the linked entry, null unlinks it. */
  private setPasswordRef(profileId: string, ref: ExternalPasswordRef | null | undefined): void {
    if (ref === undefined) return;
    this.db
      .prepare('UPDATE connection_profiles SET password_ref_json = ? WHERE id = ?')
      .run(ref === null ? null : JSON.stringify(cleanPasswordRef(ref)), profileId);
  }

  /** Jump routes to try, in order, when this OpenSSH alias's ProxyJump fails. */
  jumpFallbacksForAlias(alias: string): string[][] {
    return jumpFallbacksFromJson(this.metadataByAlias.get(alias)?.proxy_jump_fallbacks_json) ?? [];
  }

  updateAliasMetadata(
    alias: string,
    patch: OpenSshMetadataPatch,
  ): OpenSshMetadata {
    requireNonEmpty(alias, 'alias');
    const current = this.ensureOpenSshProfile(alias);
    this.updateMetadata(current, patch, alias);
    return metadataFromRow(this.metadataByAlias.get(alias)!);
  }

  private updateMetadata(current: SqlRow, patch: OpenSshMetadataPatch, alias?: string): void {
    const displayName = patch.displayName === undefined
      ? String(current.name)
      : patch.displayName?.trim() || alias || String(current.name);
    const groupId =
      patch.group === undefined ? nullableString(current.group_id) : this.groupIdForName(patch.group);
    this.writeMetadata.run(
      displayName,
      groupId,
      textColumn(patch.color, current.color),
      textColumn(patch.icon, current.icon),
      textColumn(patch.terminalScheme, current.terminal_scheme),
      textColumn(patch.terminalFontColor, current.terminal_font_color),
      textColumn(patch.terminalBackgroundColor, current.terminal_background_color),
      jsonColumn(patch.keywordHighlights, current.keyword_highlights_json),
      textColumn(patch.commandButtonGroup, current.command_button_group),
      numberColumn(patch.pasteLineDelayMs, current.paste_line_delay_ms),
      numberColumn(patch.pasteCharDelayMs, current.paste_char_delay_ms),
      jsonColumn(patch.pastePromptWait, current.paste_prompt_wait_json),
      jsonColumn(patch.antiIdle, current.anti_idle_json),
      textColumn(patch.backspaceKey, current.backspace_key),
      textColumn(patch.enterKey, current.enter_key),
      flagColumn(patch.implicitCr, current.implicit_cr),
      flagColumn(patch.localEcho, current.local_echo),
      flagColumn(patch.disableSftp, current.disable_sftp),
      flagColumn(patch.consoleCompatibility, current.console_compatibility),
      flagColumn(patch.systemOpenSsh, current.system_openssh),
      optionalFlagColumn(patch.discoverEnvironments, current.discover_environments),
      optionalFlagColumn(patch.sourceControl, current.source_control),
      loginSequenceColumn(patch.loginSequence, current.login_sequence_json),
      alias === undefined || patch.proxyJumpFallbacks === undefined
        ? nullableString(current.proxy_jump_fallbacks_json)
        : patch.proxyJumpFallbacks === null || patch.proxyJumpFallbacks.length === 0
          ? null
          : JSON.stringify(patch.proxyJumpFallbacks),
      String(current.id),
    );
    this.setPasswordRef(String(current.id), patch.passwordRef);
  }

  /**
   * Persist one complete visual group order across both host sources. Rows
   * for OpenSSH hosts are created lazily so even otherwise-unmodified hosts
   * can participate in sorting; Muxus-owned hosts must already exist.
   */
  reorder(refs: readonly ManagedHostRef[]): void {
    const keys = refs.map((ref) => (ref.kind === 'ssh' ? `ssh:${ref.alias}` : `profile:${ref.id}`));
    if (new Set(keys).size !== keys.length) throw new Error('host order contains duplicates');
    for (const ref of refs) {
      requireNonEmpty(ref.kind === 'ssh' ? ref.alias : ref.id, ref.kind === 'ssh' ? 'alias' : 'id');
    }
    transaction(this.db, () => {
      const savedExists = this.db.prepare(
        `SELECT id FROM connection_profiles WHERE id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}`,
      );
      const update = this.db.prepare(`
        UPDATE connection_profiles
        SET sort_order = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);
      refs.forEach((ref, index) => {
        if (ref.kind === 'profile' && !savedExists.get(ref.id)) throw new Error('saved host not found');
        const id = ref.kind === 'ssh' ? String(this.ensureOpenSshProfile(ref.alias).id) : ref.id;
        update.run(index, id);
      });
    });
  }

  recordAliasConnection(alias: string): OpenSshMetadata {
    requireNonEmpty(alias, 'alias');
    const current = this.ensureOpenSshProfile(alias);
    this.db
      .prepare(`
        UPDATE connection_profiles
        SET last_connected_at = CURRENT_TIMESTAMP,
            connect_count = connect_count + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(String(current.id));
    return metadataFromRow(this.metadataByAlias.get(alias)!);
  }

  /** Preserve the stable profile ID when a Host alias is renamed externally. */
  renameAlias(previousAlias: string, nextAlias: string): void {
    if (previousAlias === nextAlias) return;
    requireNonEmpty(previousAlias, 'previousAlias');
    requireNonEmpty(nextAlias, 'nextAlias');
    const previous = this.metadataByAlias.get(previousAlias);
    const next = this.metadataByAlias.get(nextAlias);
    transaction(this.db, () => {
      this.moveSessionLoggingPolicy(`ssh:${previousAlias}`, `ssh:${nextAlias}`);
      if (!previous) return;
      if (next) {
        this.db
          .prepare(`
            UPDATE connection_profiles
            SET connect_count = connect_count + ?,
                last_connected_at = CASE
                  WHEN last_connected_at IS NULL OR ? > last_connected_at THEN ?
                  ELSE last_connected_at
                END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `)
          .run(
            Number(next.connect_count),
            optionalString(next.last_connected_at) ?? '',
            nullableString(next.last_connected_at),
            String(previous.id),
          );
        this.db.prepare('DELETE FROM connection_profiles WHERE id = ?').run(String(next.id));
      }
      const oldNameWasAlias = String(previous.name) === previousAlias;
      this.db
        .prepare(`
          UPDATE connection_profiles
          SET ssh_alias = ?, name = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `)
        .run(nextAlias, oldNameWasAlias ? nextAlias : String(previous.name), String(previous.id));
    });
  }

  createNativeConnection(input: NativeConnectionInput): string {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.config);
    const id = nanoid();
    this.db
      .prepare(`
        INSERT INTO connection_profiles(
          id, kind, name, native_config_json, credential_ref_id
        ) VALUES (?, ?, ?, ?, ?)
      `)
      .run(id, input.kind, input.name.trim(), JSON.stringify(input.config), input.credentialRefId ?? null);
    return id;
  }

  listProfiles(): SavedHostProfile[] {
    return this.db
      .prepare(`
        ${SAVED_HOST_SELECT}
        ORDER BY profiles.sort_order, profiles.name COLLATE NOCASE
      `)
      .all()
      .map(savedHostFromRow);
  }

  saveProfile(input: SavedHostProfileInput): SavedHostProfile {
    requireNonEmpty(input.name, 'name');
    const kind = input.profile.kind;
    if (kind === 'ssh' && input.profile.useConfig !== false) {
      throw new Error('Muxus-owned SSH profiles must set useConfig to false');
    }
    const { kind: _kind, profileId: _profileId, ...config } = input.profile;
    assertSecretFree(config, 'profile.config');
    const id = input.id ?? nanoid();
    const current = this.db
      .prepare(`SELECT kind FROM connection_profiles WHERE id = ?`)
      .get(id) as { kind?: unknown } | undefined;
    if (current) {
      if (!(SAVED_HOST_KINDS as readonly unknown[]).includes(current.kind)) {
        throw new Error('profile ID belongs to a different connection type');
      }
      this.db
        .prepare(`
          UPDATE connection_profiles
          SET kind = ?, name = ?, native_config_json = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `)
        .run(kind, input.name.trim(), JSON.stringify(config), id);
    } else {
      this.db
        .prepare(`
          INSERT INTO connection_profiles(id, kind, name, native_config_json)
          VALUES (?, ?, ?, ?)
        `)
        .run(id, kind, input.name.trim(), JSON.stringify(config));
    }
    return this.profile(id)!;
  }

  profile(id: string): SavedHostProfile | undefined {
    const row = this.savedById.get(id);
    return row ? savedHostFromRow(row) : undefined;
  }

  updateProfileMetadata(id: string, patch: OpenSshMetadataPatch): SavedHostProfile {
    const current = this.savedById.get(id);
    if (!current) throw new Error('saved host not found');
    this.updateMetadata(current, patch);
    return this.profile(id)!;
  }

  recordProfileConnection(id: string): void {
    this.db
      .prepare(`
        UPDATE connection_profiles
        SET last_connected_at = CURRENT_TIMESTAMP,
            connect_count = connect_count + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}
      `)
      .run(id);
  }

  deleteProfile(id: string): boolean {
    const deleted =
      this.db
        .prepare(`DELETE FROM connection_profiles WHERE id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}`)
        .run(id).changes > 0;
    if (deleted) {
      this.db
        .prepare('DELETE FROM session_logging_policies WHERE profile_key = ?')
        .run(`profile:${id}`);
      this.db.prepare('DELETE FROM management_requests WHERE profile_id = ?').run(id);
    }
    return deleted;
  }

  private moveSessionLoggingPolicy(previousKey: string, nextKey: string): void {
    this.db
      .prepare(`
        INSERT INTO session_logging_policies(
          profile_key, enabled, capture_input, max_part_bytes, max_parts, log_to_file
        )
        SELECT ?, enabled, capture_input, max_part_bytes, max_parts, log_to_file
        FROM session_logging_policies
        WHERE profile_key = ?
        ON CONFLICT(profile_key) DO UPDATE SET
          enabled = excluded.enabled,
          capture_input = excluded.capture_input,
          max_part_bytes = excluded.max_part_bytes,
          max_parts = excluded.max_parts,
          log_to_file = excluded.log_to_file,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(nextKey, previousKey);
    this.db
      .prepare('DELETE FROM session_logging_policies WHERE profile_key = ?')
      .run(previousKey);
  }

  private ensureOpenSshProfile(alias: string): SqlRow {
    const existing = this.metadataByAlias.get(alias);
    if (existing) return existing;
    const id = nanoid();
    this.db
      .prepare(`
        INSERT INTO connection_profiles(id, kind, name, ssh_alias)
        VALUES (?, 'openssh', ?, ?)
      `)
      .run(id, alias, alias);
    return this.metadataByAlias.get(alias)!;
  }

  private terminalSettings(host: HostKey): SqlRow | undefined {
    return 'alias' in host ? this.metadataByAlias.get(host.alias) : this.terminalById.get(host.profileId);
  }

  /**
   * A host's own login sequence and the folder it lives in, for an OpenSSH
   * alias or a Muxus-owned host. Undefined when the database knows nothing
   * about the host, which then has neither.
   */
  loginSequence(
    host: HostKey,
  ): { loginSequence?: LoginSequence; group?: string } | undefined {
    const row = this.terminalSettings(host);
    if (!row) return undefined;
    return {
      loginSequence: loginSequenceFromJson(row.login_sequence_json),
      group: optionalString(row.group_name),
    };
  }

  /** What an OpenSSH alias or a Muxus-owned host types into its idle sessions, if anything. */
  antiIdle(host: HostKey): AntiIdle | undefined {
    const row = this.terminalSettings(host);
    return antiIdleFromJson(row?.anti_idle_json);
  }

  /** What Backspace and Enter send on an OpenSSH alias or a Muxus-owned host, where it sets them. */
  inputKeys(
    host: HostKey,
  ): Pick<OpenSshMetadata, 'backspaceKey' | 'enterKey'> {
    const row = this.terminalSettings(host);
    return row ? readInputKeys(row) : {};
  }

  /** Reuse group names case-insensitively so typing "work" and "Work" cannot
   *  silently create two visually indistinguishable sidebar groups. A spelling
   *  that differs only by case updates the row instead of being discarded, so
   *  renaming a folder to fix its capitalization actually takes effect. */
  groupIdForName(name: string | null): string | null {
    const normalized = name?.trim();
    if (!normalized) return null;
    const existing = this.db
      .prepare('SELECT id, name FROM connection_groups WHERE name = ? COLLATE NOCASE ORDER BY created_at LIMIT 1')
      .get(normalized);
    if (existing) {
      if (String(existing.name) !== normalized) {
        this.db
          .prepare('UPDATE connection_groups SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(normalized, String(existing.id));
      }
      return String(existing.id);
    }
    const id = nanoid();
    this.db
      .prepare('INSERT INTO connection_groups(id, name) VALUES (?, ?)')
      .run(id, normalized);
    return id;
  }
}

// Patches leave omitted settings alone. Explicit null clears a nullable column.
function textColumn(value: string | null | undefined, current: unknown): string | null {
  return value === undefined ? nullableString(current) : value;
}

function numberColumn(value: number | null | undefined, current: unknown): number | null {
  return value === undefined ? nullableNumber(current) : value;
}

function jsonColumn(value: unknown, current: unknown): string | null {
  if (value === undefined) return nullableString(current);
  return value === null ? null : JSON.stringify(value);
}

function flagColumn(value: boolean | null | undefined, current: unknown): number {
  return value === undefined ? Number(current) : value ? 1 : 0;
}

function optionalFlagColumn(value: boolean | null | undefined, current: unknown): number | null {
  if (value === undefined) return nullableNumber(current);
  return value === null ? null : value ? 1 : 0;
}
