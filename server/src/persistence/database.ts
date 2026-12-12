import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  DatabaseSync,
  type SQLOutputValue,
  type StatementSync,
} from 'node:sqlite';
import { nanoid } from 'nanoid';
import type {
  AntiIdle,
  ExternalPasswordRef,
  FolderAuthSettings,
  ForwardType,
  HostKeywordHighlightConfig,
  LoginSequence,
  ManagedHostRef,
  ManagementProtocol,
  OpenSshMetadataPatch,
  PasswordManagerConfig,
  PasswordManagerKind,
  PasswordVaultUnlockPolicy,
  PastePromptWait,
  SavedHostProfile,
  SavedHostProfileInput,
  SavedManagementRequest,
  SavedScript,
  SavedScriptInput,
  SavedManagementRequestInput,
  SessionHistorySettings,
  SessionHistorySettingsInput,
  SessionLogFileSettings,
  SessionLoggingPolicy,
  SessionLoggingPolicyInput,
  SharedSessionHost,
  SharedSessionSource,
  SharedSessionSourceInput,
  TerminalBackspaceKey,
  TerminalEnterKey,
  TunnelInput,
  TunnelRecord,
  WorkspaceMultiExecGroup,
} from '@muxus/shared';
import {
  sessionLogFilePatternError,
  sharedSessionSourceDue,
  TERMINAL_BACKSPACE_KEYS,
  TERMINAL_ENTER_KEYS,
} from '@muxus/shared';
import {
  folderPathKey,
  folderPathSegments,
  isDescendantFolderPath,
  normalizeFolderPath,
  renameFolderPathUnder,
} from '../util/folder-paths.js';

const MIGRATIONS = [
  {
    version: 1,
    name: 'foundation',
    sql: `
      CREATE TABLE credential_refs (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        service TEXT NOT NULL,
        account TEXT NOT NULL,
        label TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(provider, service, account)
      ) STRICT;

      CREATE TABLE connection_groups (
        id TEXT PRIMARY KEY,
        parent_id TEXT REFERENCES connection_groups(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE connection_profiles (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet')),
        name TEXT NOT NULL,
        ssh_alias TEXT UNIQUE,
        native_config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(native_config_json)),
        credential_ref_id TEXT REFERENCES credential_refs(id) ON DELETE SET NULL,
        group_id TEXT REFERENCES connection_groups(id) ON DELETE SET NULL,
        favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0, 1)),
        color TEXT,
        icon TEXT,
        last_connected_at TEXT,
        connect_count INTEGER NOT NULL DEFAULT 0 CHECK(connect_count >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK(
          (kind = 'openssh' AND ssh_alias IS NOT NULL AND native_config_json = '{}')
          OR (kind <> 'openssh' AND ssh_alias IS NULL)
        )
      ) STRICT;

      CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        color TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE connection_tags (
        connection_id TEXT NOT NULL REFERENCES connection_profiles(id) ON DELETE CASCADE,
        tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
        PRIMARY KEY(connection_id, tag_id)
      ) STRICT, WITHOUT ROWID;

      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        layout_json TEXT NOT NULL CHECK(json_valid(layout_json)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_opened_at TEXT
      ) STRICT;

      CREATE INDEX connection_profiles_recent
        ON connection_profiles(last_connected_at DESC)
        WHERE last_connected_at IS NOT NULL;
      CREATE INDEX connection_profiles_group
        ON connection_profiles(group_id, name COLLATE NOCASE);
    `,
  },
  {
    version: 2,
    name: 'tunnels',
    sql: `
      CREATE TABLE tunnels (
        id TEXT PRIMARY KEY,
        name TEXT,
        target TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('local', 'remote', 'dynamic')),
        bind_port INTEGER NOT NULL CHECK(bind_port BETWEEN 1 AND 65535),
        target_host TEXT,
        target_port INTEGER CHECK(target_port BETWEEN 1 AND 65535),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK(
          (type = 'dynamic' AND target_host IS NULL AND target_port IS NULL)
          OR (type <> 'dynamic' AND target_host IS NOT NULL AND target_port IS NOT NULL)
        )
      ) STRICT;
    `,
  },
  {
    version: 3,
    name: 'host-sort-order',
    sql: `
      ALTER TABLE connection_profiles ADD COLUMN sort_order INTEGER;
    `,
  },
  {
    version: 4,
    name: 'tunnel-ssh-options',
    sql: `
      ALTER TABLE tunnels
        ADD COLUMN ssh_options_json TEXT CHECK(ssh_options_json IS NULL OR json_valid(ssh_options_json));
    `,
  },
  {
    version: 5,
    name: 'host-keyword-highlights',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN keyword_highlights_json TEXT
        CHECK(keyword_highlights_json IS NULL OR json_valid(keyword_highlights_json));
    `,
  },
  {
    version: 6,
    name: 'persistent-session-history',
    sql: `
      CREATE TABLE session_logging_policies (
        profile_key TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
        capture_input INTEGER NOT NULL CHECK(capture_input IN (0, 1)),
        max_part_bytes INTEGER NOT NULL CHECK(max_part_bytes BETWEEN 65536 AND 1073741824),
        max_parts INTEGER NOT NULL CHECK(max_parts BETWEEN 1 AND 1000),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE session_logs (
        id TEXT PRIMARY KEY,
        profile_key TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet')),
        host TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        status TEXT NOT NULL CHECK(status IN ('active', 'completed', 'disconnected', 'failed')),
        paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0, 1)),
        capture_input INTEGER NOT NULL CHECK(capture_input IN (0, 1)),
        event_count INTEGER NOT NULL DEFAULT 0 CHECK(event_count >= 0),
        raw_bytes INTEGER NOT NULL DEFAULT 0 CHECK(raw_bytes >= 0),
        normalized_bytes INTEGER NOT NULL DEFAULT 0 CHECK(normalized_bytes >= 0),
        current_part INTEGER NOT NULL DEFAULT 1 CHECK(current_part >= 1),
        current_part_bytes INTEGER NOT NULL DEFAULT 0 CHECK(current_part_bytes >= 0)
      ) STRICT;

      CREATE TABLE session_log_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES session_logs(id) ON DELETE CASCADE,
        part_number INTEGER NOT NULL CHECK(part_number >= 1),
        sequence INTEGER NOT NULL CHECK(sequence >= 1),
        recorded_at TEXT NOT NULL,
        elapsed_ms INTEGER NOT NULL CHECK(elapsed_ms >= 0),
        direction TEXT NOT NULL CHECK(direction IN ('input', 'output', 'system')),
        raw_data BLOB NOT NULL,
        normalized_text TEXT NOT NULL,
        UNIQUE(session_id, sequence)
      ) STRICT;

      CREATE INDEX session_logs_started ON session_logs(started_at DESC);
      CREATE INDEX session_logs_profile_started ON session_logs(profile_key, started_at DESC);
      CREATE INDEX session_log_events_session_sequence
        ON session_log_events(session_id, sequence);
      CREATE INDEX session_log_events_session_part
        ON session_log_events(session_id, part_number);

      CREATE VIRTUAL TABLE session_log_events_fts USING fts5(
        normalized_text,
        content = 'session_log_events',
        content_rowid = 'id',
        tokenize = 'unicode61'
      );

      CREATE TRIGGER session_log_events_fts_insert AFTER INSERT ON session_log_events BEGIN
        INSERT INTO session_log_events_fts(rowid, normalized_text)
        VALUES (new.id, new.normalized_text);
      END;
      CREATE TRIGGER session_log_events_fts_delete AFTER DELETE ON session_log_events BEGIN
        INSERT INTO session_log_events_fts(session_log_events_fts, rowid, normalized_text)
        VALUES ('delete', old.id, old.normalized_text);
      END;
      CREATE TRIGGER session_log_events_fts_update AFTER UPDATE ON session_log_events BEGIN
        INSERT INTO session_log_events_fts(session_log_events_fts, rowid, normalized_text)
        VALUES ('delete', old.id, old.normalized_text);
        INSERT INTO session_log_events_fts(rowid, normalized_text)
        VALUES (new.id, new.normalized_text);
      END;
    `,
  },
  {
    version: 7,
    name: 'bounded-session-history-settings',
    sql: `
      CREATE TABLE session_history_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        storage_location TEXT,
        max_total_bytes INTEGER NOT NULL CHECK(max_total_bytes >= 67108864),
        min_free_bytes INTEGER NOT NULL CHECK(min_free_bytes >= 0),
        min_free_percent REAL NOT NULL CHECK(min_free_percent BETWEEN 0 AND 100),
        max_age_days INTEGER CHECK(max_age_days IS NULL OR max_age_days >= 1),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      INSERT INTO session_history_settings(
        singleton, storage_location, max_total_bytes, min_free_bytes,
        min_free_percent, max_age_days
      ) VALUES (1, NULL, 5368709120, 2147483648, 5, NULL);
    `,
  },
  {
    version: 8,
    name: 'named-workspace-session-sets',
    sql: `
      ALTER TABLE workspaces
        ADD COLUMN multi_exec_groups_json TEXT NOT NULL DEFAULT '[]'
        CHECK(json_valid(multi_exec_groups_json));
      ALTER TABLE workspaces
        ADD COLUMN is_startup INTEGER NOT NULL DEFAULT 0
        CHECK(is_startup IN (0, 1));
      CREATE UNIQUE INDEX workspaces_single_startup
        ON workspaces(is_startup)
        WHERE is_startup = 1;
    `,
  },
  {
    version: 9,
    name: 'drop-favorites',
    sql: `
      ALTER TABLE connection_profiles DROP COLUMN favorite;
    `,
  },
  {
    version: 10,
    name: 'terminal-scrollback-snapshots',
    sql: `
      CREATE TABLE terminal_snapshots (
        tab_id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `,
  },
  {
    version: 11,
    name: 'version-terminal-scrollback-snapshots',
    sql: `
      ALTER TABLE terminal_snapshots
        ADD COLUMN format_version INTEGER NOT NULL DEFAULT 1
        CHECK(format_version >= 1);
    `,
  },
  {
    version: 12,
    name: 'password-vault',
    sql: `
      CREATE TABLE password_vault (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        format_version INTEGER NOT NULL CHECK(format_version IN (2, 3)),
        vault_id TEXT NOT NULL UNIQUE CHECK(length(vault_id) BETWEEN 16 AND 64),
        unlock_policy TEXT NOT NULL
          CHECK(unlock_policy IN ('never', 'startup', 'credential')),
        kdf_algorithm TEXT NOT NULL CHECK(kdf_algorithm = 'scrypt'),
        kdf_salt BLOB NOT NULL CHECK(length(kdf_salt) = 16),
        kdf_cost INTEGER NOT NULL CHECK(kdf_cost BETWEEN 1024 AND 1048576),
        kdf_block_size INTEGER NOT NULL CHECK(kdf_block_size BETWEEN 1 AND 32),
        kdf_parallelism INTEGER NOT NULL CHECK(kdf_parallelism BETWEEN 1 AND 16),
        master_key_nonce BLOB NOT NULL CHECK(length(master_key_nonce) = 12),
        master_key_ciphertext BLOB NOT NULL CHECK(length(master_key_ciphertext) = 32),
        master_key_tag BLOB NOT NULL CHECK(length(master_key_tag) = 16),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE credential_secrets (
        credential_ref_id TEXT PRIMARY KEY
          REFERENCES credential_refs(id) ON DELETE CASCADE,
        format_version INTEGER NOT NULL CHECK(format_version = 1),
        nonce BLOB NOT NULL CHECK(length(nonce) = 12),
        ciphertext BLOB NOT NULL,
        auth_tag BLOB NOT NULL CHECK(length(auth_tag) = 16),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
    `,
  },
  {
    // Version 13 existed briefly on the feature branch. Keep the number
    // reserved so fresh databases and databases created by that draft can
    // converge on the same migration history.
    version: 13,
    name: 'automatic-password-vault',
    sql: 'SELECT 1;',
  },
  {
    version: 14,
    name: 'password-vault-os-keystore',
    run: migrateDraftPasswordVault,
  },
  {
    version: 15,
    name: 'password-vault-key-check',
    run: addPasswordVaultKeyCheck,
  },
  {
    version: 16,
    name: 'password-vault-key-cleanup',
    sql: `
      CREATE TABLE password_vault_key_cleanup (
        vault_id TEXT PRIMARY KEY CHECK(length(vault_id) BETWEEN 16 AND 64),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
    `,
  },
  {
    version: 17,
    name: 'folder-settings',
    sql: `
      CREATE TABLE folder_settings (
        id TEXT PRIMARY KEY,
        path_key TEXT NOT NULL UNIQUE,
        path TEXT NOT NULL,
        auth_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(auth_json)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
    `,
  },
  {
    version: 18,
    name: 'lock-workspaces',
    sql: `
      ALTER TABLE workspaces
        ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0
        CHECK(is_locked IN (0, 1));
    `,
  },
  {
    version: 19,
    name: 'host-disable-sftp',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN disable_sftp INTEGER NOT NULL DEFAULT 0
        CHECK(disable_sftp IN (0, 1));
    `,
  },
  {
    version: 20,
    name: 'host-console-compatibility',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN console_compatibility INTEGER NOT NULL DEFAULT 0
        CHECK(console_compatibility IN (0, 1));
    `,
  },
  {
    version: 21,
    name: 'host-terminal-appearance',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN terminal_scheme TEXT;
      ALTER TABLE connection_profiles
        ADD COLUMN terminal_font_color TEXT;
      ALTER TABLE connection_profiles
        ADD COLUMN terminal_background_color TEXT;
    `,
  },
  {
    version: 22,
    name: 'remote-desktop-hosts',
    run: addRemoteDesktopHosts,
  },
  {
    version: 23,
    name: 'session-log-files',
    sql: `
      ALTER TABLE session_logging_policies
        ADD COLUMN log_to_file INTEGER NOT NULL DEFAULT 0
        CHECK(log_to_file IN (0, 1));

      CREATE TABLE session_log_file_settings (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        directory TEXT,
        filename_pattern TEXT NOT NULL CHECK(length(filename_pattern) BETWEEN 1 AND 200),
        timestamps INTEGER NOT NULL CHECK(timestamps IN (0, 1)),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      INSERT INTO session_log_file_settings(singleton, directory, filename_pattern, timestamps)
      VALUES (1, NULL, '{host}_{date}_{time}.log', 0);
    `,
  },
  {
    version: 24,
    name: 'host-command-button-group',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN command_button_group TEXT;
    `,
  },
  {
    version: 25,
    name: 'tunnel-autostart-reconnect',
    sql: `
      ALTER TABLE tunnels
        ADD COLUMN auto_start INTEGER NOT NULL DEFAULT 0 CHECK(auto_start IN (0, 1));
      ALTER TABLE tunnels
        ADD COLUMN auto_reconnect INTEGER NOT NULL DEFAULT 0 CHECK(auto_reconnect IN (0, 1));
    `,
  },
  {
    // Named vault secrets carry an optional user name as plain metadata.
    version: 26,
    name: 'credential-usernames',
    sql: `
      ALTER TABLE credential_refs
        ADD COLUMN username TEXT;
    `,
  },
  {
    // NULL inherits the folder's sequence; an empty step list means none.
    version: 27,
    name: 'login-sequences',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN login_sequence_json TEXT
        CHECK(login_sequence_json IS NULL OR json_valid(login_sequence_json));
      ALTER TABLE folder_settings
        ADD COLUMN login_sequence_json TEXT
        CHECK(login_sequence_json IS NULL OR json_valid(login_sequence_json));
    `,
  },
  {
    version: 28,
    name: 'host-paste-pacing',
    // NULL follows the Terminal settings; the upper bounds are the API's.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN paste_line_delay_ms INTEGER
        CHECK(paste_line_delay_ms IS NULL OR paste_line_delay_ms >= 0);
      ALTER TABLE connection_profiles
        ADD COLUMN paste_char_delay_ms INTEGER
        CHECK(paste_char_delay_ms IS NULL OR paste_char_delay_ms >= 0);
    `,
  },
  {
    version: 29,
    name: 'management-hosts',
    run: addManagementHosts,
  },
  {
    version: 30,
    name: 'host-paste-prompt-wait',
    // NULL is off; the bounds and patterns are the API's.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN paste_prompt_wait_json TEXT
        CHECK(paste_prompt_wait_json IS NULL OR json_valid(paste_prompt_wait_json));
    `,
  },
  {
    version: 31,
    name: 'host-anti-idle',
    // NULL is off; the bounds are the API's.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN anti_idle_json TEXT
        CHECK(anti_idle_json IS NULL OR json_valid(anti_idle_json));
    `,
  },
  {
    version: 32,
    name: 'host-terminal-input-modes',
    // NULL keys and 0 flags keep what xterm.js does; the key names are the API's.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN backspace_key TEXT;
      ALTER TABLE connection_profiles
        ADD COLUMN enter_key TEXT;
      ALTER TABLE connection_profiles
        ADD COLUMN implicit_cr INTEGER NOT NULL DEFAULT 0
        CHECK(implicit_cr IN (0, 1));
      ALTER TABLE connection_profiles
        ADD COLUMN local_echo INTEGER NOT NULL DEFAULT 0
        CHECK(local_echo IN (0, 1));
    `,
  },
  {
    version: 33,
    name: 'host-environment-discovery',
    // NULL follows the global setting; 0 and 1 override it for this host.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN discover_environments INTEGER
        CHECK(discover_environments IS NULL OR discover_environments IN (0, 1));
    `,
  },
  {
    version: 34,
    name: 'host-jump-fallbacks',
    // Fallback ProxyJump chains for an OpenSSH alias, as a JSON array of arrays.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN proxy_jump_fallbacks_json TEXT
        CHECK(proxy_jump_fallbacks_json IS NULL OR json_valid(proxy_jump_fallbacks_json));
    `,
  },
  {
    version: 35,
    name: 'scripts',
    // Scripts kept in Muxus to run on many hosts.
    sql: `
      CREATE TABLE scripts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
        body TEXT NOT NULL CHECK(length(body) <= 1048576),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
    `,
  },
  {
    version: 36,
    name: 'web-hosts',
    run: addWebHosts,
  },
  {
    version: 37,
    name: 'host-system-openssh',
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN system_openssh INTEGER NOT NULL DEFAULT 0
        CHECK(system_openssh IN (0, 1));
    `,
  },
  {
    version: 38,
    name: 'password-managers',
    // Connected password managers, and the entry a host logs in with. Only
    // references are stored; passwords stay in the manager.
    sql: `
      CREATE TABLE password_manager_sources (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(length(kind) BETWEEN 1 AND 40),
        name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
        config_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config_json)),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      ALTER TABLE connection_profiles
        ADD COLUMN password_ref_json TEXT
        CHECK(password_ref_json IS NULL OR json_valid(password_ref_json));
    `,
  },
  {
    version: 39,
    name: 'shared-sessions',
    // Session lists read from a link, and the saved hosts each one keeps up
    // to date. No foreign key: a rebuild of connection_profiles would cascade
    // into it. Removing a link deletes or releases its hosts explicitly.
    sql: `
      CREATE TABLE shared_session_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
        url TEXT NOT NULL CHECK(length(url) BETWEEN 1 AND 4096),
        folder TEXT NOT NULL CHECK(length(folder) BETWEEN 1 AND 300),
        refresh_minutes INTEGER NOT NULL DEFAULT 60 CHECK(refresh_minutes >= 0),
        last_checked_at TEXT,
        last_synced_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      ALTER TABLE connection_profiles ADD COLUMN shared_source_id TEXT;
      -- What the list said about the host when it was last applied. A check
      -- only touches a host whose entry changed, and then only the settings
      -- that changed, so what the user set on the host stays.
      ALTER TABLE connection_profiles
        ADD COLUMN shared_entry_json TEXT
        CHECK(shared_entry_json IS NULL OR json_valid(shared_entry_json));
    `,
  },
  {
    version: 40,
    name: 'host-source-control',
    // NULL follows the global setting; 0 and 1 override it for this host.
    sql: `
      ALTER TABLE connection_profiles
        ADD COLUMN source_control INTEGER
        CHECK(source_control IS NULL OR source_control IN (0, 1));
    `,
  },
] as const;

/** Kinds stored as Muxus-owned saved hosts (everything but OpenSSH metadata rows). */
const SAVED_HOST_KINDS = ['ssh', 'serial', 'telnet', 'rdp', 'vnc', 'gnmi', 'netconf', 'web'] as const;
const SAVED_HOST_KINDS_SQL = `(${SAVED_HOST_KINDS.map((kind) => `'${kind}'`).join(', ')})`;

/**
 * RDP and VNC hosts need their kinds admitted by the connection_profiles
 * CHECK constraint, which SQLite can only change by rebuilding the table.
 * The rebuild reuses the table's own stored definition so every column added
 * by earlier migrations carries over unchanged.
 */
function addRemoteDesktopHosts(db: DatabaseSync): void {
  rebuildConnectionProfileKinds(
    db,
    `kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet')`,
    `kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet', 'rdp', 'vnc')`,
    'RDP and VNC hosts',
  );
  db.exec(`
    -- Pinned RDP certificates, and VNC RSA-AES keys, per host, port and route.
    CREATE TABLE remote_desktop_certificates (
      host TEXT NOT NULL,
      port INTEGER NOT NULL CHECK(port BETWEEN 1 AND 65535),
      gateway TEXT NOT NULL DEFAULT '',
      fingerprint TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(host, port, gateway)
    ) STRICT;
  `);
}

/**
 * gNMI and NETCONF hosts join the saved host kinds, and their saved requests
 * get a table. gNMI certificates are pinned in remote_desktop_certificates,
 * keyed like RDP's by host, port and route.
 */
function addManagementHosts(db: DatabaseSync): void {
  rebuildConnectionProfileKinds(
    db,
    `kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet', 'rdp', 'vnc')`,
    `kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet', 'rdp', 'vnc', 'gnmi', 'netconf')`,
    'gNMI and NETCONF hosts',
  );
  db.exec(`
    -- No foreign key: a later rebuild of connection_profiles would cascade
    -- into it. Deleting a saved host deletes its requests explicitly.
    CREATE TABLE management_requests (
      id TEXT PRIMARY KEY,
      protocol TEXT NOT NULL CHECK(protocol IN ('gnmi', 'netconf')),
      -- NULL: offered for every host of the protocol.
      profile_id TEXT,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 200),
      request_json TEXT NOT NULL CHECK(json_valid(request_json)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    CREATE INDEX management_requests_scope ON management_requests(protocol, profile_id);
  `);
}

/** Web pages join the saved host kinds. */
function addWebHosts(db: DatabaseSync): void {
  const table = db
    .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'connection_profiles'`)
    .get();
  // A database that already admits them (restored from a newer copy) needs no rebuild.
  if (String(table?.sql ?? '').includes(`'netconf', 'web')`)) return;
  rebuildConnectionProfileKinds(
    db,
    `kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet', 'rdp', 'vnc', 'gnmi', 'netconf')`,
    `kind IN ('openssh', 'ssh', 'local', 'serial', 'telnet', 'rdp', 'vnc', 'gnmi', 'netconf', 'web')`,
    'web hosts',
  );
}

/**
 * Admit new kinds in the connection_profiles CHECK constraint, which SQLite
 * can only change by rebuilding the table. The rebuild reuses the table's
 * own stored definition so every column added by earlier migrations carries
 * over unchanged.
 */
function rebuildConnectionProfileKinds(
  db: DatabaseSync,
  previousKinds: string,
  nextKinds: string,
  what: string,
): void {
  const table = db
    .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'connection_profiles'`)
    .get();
  const definition = String(table?.sql ?? '');
  if (!definition.includes(previousKinds)) {
    throw new Error(`connection_profiles has an unexpected definition; cannot add ${what}`);
  }
  const rebuilt = definition
    .replace(previousKinds, nextKinds)
    .replace(/^CREATE TABLE\s+"?connection_profiles"?/, 'CREATE TABLE connection_profiles_rebuilt');
  const indexes = db
    .prepare(`
      SELECT sql FROM sqlite_schema
      WHERE type = 'index' AND tbl_name = 'connection_profiles' AND sql IS NOT NULL
    `)
    .all()
    .map((row) => String(row.sql));
  // Foreign keys stay on inside the migration transaction, so dropping the
  // old table cascades into connection_tags; keep those rows aside.
  db.exec(`
    CREATE TEMP TABLE connection_tags_rebuild AS SELECT * FROM connection_tags;
    ${rebuilt};
    INSERT INTO connection_profiles_rebuilt SELECT * FROM connection_profiles;
    DROP TABLE connection_profiles;
    ALTER TABLE connection_profiles_rebuilt RENAME TO connection_profiles;
  `);
  for (const index of indexes) db.exec(index);
  db.exec(`
    INSERT INTO connection_tags SELECT * FROM connection_tags_rebuild;
    DROP TABLE connection_tags_rebuild;
  `);
}

function migrateDraftPasswordVault(db: DatabaseSync): void {
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(password_vault)')
      .all()
      .map((row) => String(row.name)),
  );
  if (!columns.has('device_key_nonce')) return;

  db.exec(`
    ALTER TABLE password_vault RENAME TO password_vault_draft_v13;

    CREATE TABLE password_vault (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      format_version INTEGER NOT NULL CHECK(format_version IN (2, 3)),
      vault_id TEXT NOT NULL UNIQUE CHECK(length(vault_id) BETWEEN 16 AND 64),
      unlock_policy TEXT NOT NULL
        CHECK(unlock_policy IN ('never', 'startup', 'credential')),
      kdf_algorithm TEXT NOT NULL CHECK(kdf_algorithm = 'scrypt'),
      kdf_salt BLOB NOT NULL CHECK(length(kdf_salt) = 16),
      kdf_cost INTEGER NOT NULL CHECK(kdf_cost BETWEEN 1024 AND 1048576),
      kdf_block_size INTEGER NOT NULL CHECK(kdf_block_size BETWEEN 1 AND 32),
      kdf_parallelism INTEGER NOT NULL CHECK(kdf_parallelism BETWEEN 1 AND 16),
      master_key_nonce BLOB NOT NULL CHECK(length(master_key_nonce) = 12),
      master_key_ciphertext BLOB NOT NULL CHECK(length(master_key_ciphertext) = 32),
      master_key_tag BLOB NOT NULL CHECK(length(master_key_tag) = 16),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
  `);
  db.prepare(`
    INSERT INTO password_vault(
      singleton, format_version, vault_id, unlock_policy,
      kdf_algorithm, kdf_salt, kdf_cost, kdf_block_size,
      kdf_parallelism, master_key_nonce, master_key_ciphertext,
      master_key_tag, created_at, updated_at
    )
    SELECT
      singleton, format_version, ?, 'startup',
      kdf_algorithm, kdf_salt, kdf_cost, kdf_block_size,
      kdf_parallelism, master_key_nonce, master_key_ciphertext,
      master_key_tag, created_at, updated_at
    FROM password_vault_draft_v13
  `).run(nanoid());
  db.exec('DROP TABLE password_vault_draft_v13');
}

function addPasswordVaultKeyCheck(db: DatabaseSync): void {
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(password_vault)')
      .all()
      .map((row) => String(row.name)),
  );
  if (columns.has('key_check')) return;
  db.exec(`
    ALTER TABLE password_vault
      ADD COLUMN key_check BLOB
      CHECK(key_check IS NULL OR length(key_check) = 32);
  `);
}

const DEFAULT_SESSION_LOGGING_POLICY: Required<SessionLoggingPolicyInput> = {
  enabled: false,
  captureInput: false,
  maxPartBytes: 5 * 1024 * 1024,
  maxParts: 10,
  logToFile: false,
};

export interface OpenSshMetadata {
  profileId: string;
  sortOrder?: number;
  displayName?: string;
  group?: string;
  color?: string;
  icon?: string;
  terminalScheme?: string;
  terminalFontColor?: string;
  terminalBackgroundColor?: string;
  keywordHighlights?: HostKeywordHighlightConfig;
  commandButtonGroup?: string;
  pasteLineDelayMs?: number;
  pasteCharDelayMs?: number;
  pastePromptWait?: Partial<PastePromptWait>;
  antiIdle?: AntiIdle;
  backspaceKey?: TerminalBackspaceKey;
  enterKey?: TerminalEnterKey;
  implicitCr?: boolean;
  localEcho?: boolean;
  disableSftp?: boolean;
  consoleCompatibility?: boolean;
  systemOpenSsh?: boolean;
  discoverEnvironments?: boolean;
  sourceControl?: boolean;
  loginSequence?: LoginSequence;
  passwordRef?: ExternalPasswordRef;
  proxyJumpFallbacks?: string[][];
  lastConnectedAt?: string;
  connectCount: number;
}

/** One connected password manager, as stored. */
export interface PasswordManagerSourceRow {
  id: string;
  kind: PasswordManagerKind;
  name: string;
  config: PasswordManagerConfig;
  createdAt: string;
  updatedAt: string;
}

/** One folder's shared SSH defaults, keyed by its case-folded path. */
export interface FolderSettingsRow {
  id: string;
  path: string;
  pathKey: string;
  auth: FolderAuthSettings;
  loginSequence?: LoginSequence;
  createdAt: string;
  updatedAt: string;
}

export interface NativeConnectionInput {
  kind: 'ssh' | 'local' | 'serial' | 'telnet' | 'rdp' | 'vnc';
  name: string;
  config: Record<string, unknown>;
  credentialRefId?: string;
}

export interface CredentialRefInput {
  /** Logical credential provider, for example "muxus-master-vault". */
  provider: string;
  /** Stable application/service namespace in that provider. */
  service: string;
  /** Account/key used to retrieve the secret from the provider. */
  account: string;
  label?: string;
  /** Plain account name shown beside a named secret. */
  username?: string;
}

export interface CredentialRefRecord extends CredentialRefInput {
  id: string;
}

export interface PasswordVaultConfigInput {
  formatVersion: 2 | 3;
  vaultId: string;
  unlockPolicy: PasswordVaultUnlockPolicy;
  kdfAlgorithm: 'scrypt';
  kdfSalt: Buffer;
  kdfCost: number;
  kdfBlockSize: number;
  kdfParallelism: number;
  masterKeyNonce: Buffer;
  masterKeyCiphertext: Buffer;
  masterKeyTag: Buffer;
  /** HMAC proof for rejecting stale or corrupted OS credential-store keys. */
  keyCheck?: Buffer;
}

export interface PasswordVaultConfigRecord extends PasswordVaultConfigInput {
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedCredentialInput extends CredentialRefInput {
  formatVersion: 1;
  nonce: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

export type EncryptedCredentialSecretInput = Omit<
  EncryptedCredentialInput,
  keyof CredentialRefInput
>;

export interface EncryptedCredentialRecord extends EncryptedCredentialInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  layout: unknown;
  multiExecGroups: WorkspaceMultiExecGroup[];
  isLocked: boolean;
  isStartup: boolean;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string;
}

export type WorkspaceSummary = Omit<WorkspaceRecord, 'layout' | 'multiExecGroups'>;

export class WorkspaceLockedError extends Error {
  constructor(id: string) {
    super(`workspace "${id}" is locked; use an explicit save to overwrite it`);
    this.name = 'WorkspaceLockedError';
  }
}

export interface TerminalSnapshotRecord {
  tabId: string;
  data: string;
  formatVersion: number;
  updatedAt: string;
}

export interface SessionLogCreateInput {
  profileKey: string;
  title: string;
  kind: 'ssh' | 'local' | 'serial' | 'telnet';
  host: string;
  startedAt: string;
  captureInput: boolean;
}

/**
 * Reject secrets at the persistence boundary. Profiles may contain key paths
 * and credential-reference IDs, but never passwords, passphrases, tokens, or
 * private-key material.
 */
export function assertSecretFree(value: unknown, location = 'config'): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSecretFree(item, `${location}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    const words = key
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .split(/[^a-z0-9]+/i)
      .filter(Boolean)
      .map((word) => word.toLowerCase());
    const sensitive =
      words.some((word) =>
        word === 'password' ||
        word === 'passphrase' ||
        word === 'secret' ||
        word === 'token' ||
        word === 'privatekey'
      ) ||
      words.some((word, index) => word === 'private' && words[index + 1] === 'key');
    const referenceOnly =
      ['path', 'file', 'filename', 'ref', 'reference', 'id'].includes(words.at(-1) ?? '');
    // This is an authentication policy flag, not password material.
    const safePolicy = key === 'passwordOnly' && typeof child === 'boolean';
    if (sensitive && !referenceOnly && !safePolicy) {
      throw new Error(
        `${location}.${key} must not be stored in profile or workspace data; use the encrypted password vault`,
      );
    }
    assertSecretFree(child, `${location}.${key}`);
  }
}

export class MuxusDatabase {
  private readonly db: DatabaseSync;
  private readonly metadataByAlias: StatementSync;
  private readonly allOpenSshMetadata: StatementSync;
  private readonly folderSettingsByKey: StatementSync;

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
    this.migrate();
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
    // Prepared once: the host list looks up every folder of every host.
    this.folderSettingsByKey = this.db.prepare('SELECT * FROM folder_settings WHERE path_key = ?');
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

  /** Metadata of the given aliases, or of every OpenSSH host when none are given. */
  openSshMetadata(aliases?: readonly string[]): Map<string, OpenSshMetadata> {
    const rows = new Map<string, SqlRow>();
    for (const row of this.allOpenSshMetadata.all()) rows.set(String(row.ssh_alias), row);
    const result = new Map<string, OpenSshMetadata>();
    for (const alias of aliases ?? rows.keys()) {
      const row = rows.get(alias);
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
  groupForSavedHost(id: string): string | undefined {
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
  sharedSourceForSavedHost(id: string): string | undefined {
    const row = this.db.prepare('SELECT shared_source_id FROM connection_profiles WHERE id = ?').get(id);
    return optionalString(row?.shared_source_id);
  }

  /** Whether this OpenSSH alias must avoid SFTP and Unix shell probing. */
  sftpDisabledForAlias(alias: string): boolean {
    const row = this.metadataByAlias.get(alias);
    return Number(row?.disable_sftp) === 1;
  }

  /** Whether this OpenSSH alias needs the stricter console session shape. */
  consoleCompatibilityForAlias(alias: string): boolean {
    const row = this.metadataByAlias.get(alias);
    return Number(row?.console_compatibility) === 1;
  }

  /** Whether this OpenSSH alias connects through the computer's `ssh` program. */
  systemOpenSshForAlias(alias: string): boolean {
    const row = this.metadataByAlias.get(alias);
    return Number(row?.system_openssh) === 1;
  }

  /** Whether one Muxus-owned host connects through the computer's `ssh` program. */
  systemOpenSshForSavedHost(id: string): boolean {
    const row = this.db
      .prepare(
        `SELECT system_openssh FROM connection_profiles
         WHERE id = ? AND kind = 'ssh'`,
      )
      .get(id);
    return Number(row?.system_openssh) === 1;
  }

  /** The password-manager entry an OpenSSH alias logs in with, when one is linked. */
  passwordRefForAlias(alias: string): ExternalPasswordRef | undefined {
    return passwordRefFromJson(this.metadataByAlias.get(alias)?.password_ref_json);
  }

  /** The password-manager entry a Muxus-owned host logs in with, when one is linked. */
  passwordRefForSavedHost(id: string): ExternalPasswordRef | undefined {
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

  listPasswordManagerSources(): PasswordManagerSourceRow[] {
    return this.db
      .prepare('SELECT * FROM password_manager_sources ORDER BY name COLLATE NOCASE, created_at')
      .all()
      .map(passwordManagerSourceFromRow);
  }

  passwordManagerSource(id: string): PasswordManagerSourceRow | undefined {
    const row = this.db.prepare('SELECT * FROM password_manager_sources WHERE id = ?').get(id);
    return row ? passwordManagerSourceFromRow(row) : undefined;
  }

  createPasswordManagerSource(input: {
    /** Given by a restore, so the hosts and folders that point at the manager still do. */
    id?: string;
    kind: PasswordManagerKind;
    name: string;
    config: PasswordManagerConfig;
  }): PasswordManagerSourceRow {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.config, 'passwordManager.config');
    const id = input.id ?? nanoid();
    this.db
      .prepare('INSERT INTO password_manager_sources(id, kind, name, config_json) VALUES (?, ?, ?, ?)')
      .run(id, input.kind, input.name.trim(), JSON.stringify(input.config));
    return this.passwordManagerSource(id)!;
  }

  updatePasswordManagerSource(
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
    return this.passwordManagerSource(id);
  }

  /** Hosts and folders keep their reference; it reports the missing manager when used. */
  deletePasswordManagerSource(id: string): boolean {
    return this.db.prepare('DELETE FROM password_manager_sources WHERE id = ?').run(id).changes > 0;
  }

  /** Jump routes to try, in order, when this OpenSSH alias's ProxyJump fails. */
  jumpFallbacksForAlias(alias: string): string[][] {
    return jumpFallbacksFromJson(this.metadataByAlias.get(alias)?.proxy_jump_fallbacks_json) ?? [];
  }

  /** Whether one Muxus-owned host must avoid SFTP and shell probing. */
  sftpDisabledForSavedHost(id: string): boolean {
    const row = this.db
      .prepare(
        `SELECT disable_sftp FROM connection_profiles
         WHERE id = ? AND kind = 'ssh'`,
      )
      .get(id);
    return Number(row?.disable_sftp) === 1;
  }

  /** Whether one Muxus-owned host needs the stricter console session shape. */
  consoleCompatibilityForSavedHost(id: string): boolean {
    const row = this.db
      .prepare(
        `SELECT console_compatibility FROM connection_profiles
         WHERE id = ? AND kind = 'ssh'`,
      )
      .get(id);
    return Number(row?.console_compatibility) === 1;
  }

  updateOpenSshMetadata(
    alias: string,
    patch: OpenSshMetadataPatch,
  ): OpenSshMetadata {
    requireNonEmpty(alias, 'alias');
    const current = this.ensureOpenSshProfile(alias);
    const displayName =
      patch.displayName === undefined ? String(current.name) : patch.displayName?.trim() || alias;
    const groupId =
      patch.group === undefined ? nullableString(current.group_id) : this.groupIdForName(patch.group);
    this.db
      .prepare(`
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
      `)
      .run(
        displayName,
        groupId,
        patch.color === undefined ? nullableString(current.color) : patch.color,
        patch.icon === undefined ? nullableString(current.icon) : patch.icon,
        patch.terminalScheme === undefined
          ? nullableString(current.terminal_scheme)
          : patch.terminalScheme,
        patch.terminalFontColor === undefined
          ? nullableString(current.terminal_font_color)
          : patch.terminalFontColor,
        patch.terminalBackgroundColor === undefined
          ? nullableString(current.terminal_background_color)
          : patch.terminalBackgroundColor,
        patch.keywordHighlights === undefined
          ? nullableString(current.keyword_highlights_json)
          : patch.keywordHighlights === null
            ? null
            : JSON.stringify(patch.keywordHighlights),
        patch.commandButtonGroup === undefined
          ? nullableString(current.command_button_group)
          : patch.commandButtonGroup,
        patch.pasteLineDelayMs === undefined
          ? nullableNumber(current.paste_line_delay_ms)
          : patch.pasteLineDelayMs,
        patch.pasteCharDelayMs === undefined
          ? nullableNumber(current.paste_char_delay_ms)
          : patch.pasteCharDelayMs,
        patch.pastePromptWait === undefined
          ? nullableString(current.paste_prompt_wait_json)
          : patch.pastePromptWait === null
            ? null
            : JSON.stringify(patch.pastePromptWait),
        patch.antiIdle === undefined
          ? nullableString(current.anti_idle_json)
          : patch.antiIdle === null
            ? null
            : JSON.stringify(patch.antiIdle),
        patch.backspaceKey === undefined
          ? nullableString(current.backspace_key)
          : patch.backspaceKey,
        patch.enterKey === undefined ? nullableString(current.enter_key) : patch.enterKey,
        patch.implicitCr === undefined ? Number(current.implicit_cr) : patch.implicitCr ? 1 : 0,
        patch.localEcho === undefined ? Number(current.local_echo) : patch.localEcho ? 1 : 0,
        patch.disableSftp === undefined
          ? Number(current.disable_sftp)
          : patch.disableSftp
            ? 1
            : 0,
        patch.consoleCompatibility === undefined
          ? Number(current.console_compatibility)
          : patch.consoleCompatibility
            ? 1
            : 0,
        patch.systemOpenSsh === undefined
          ? Number(current.system_openssh)
          : patch.systemOpenSsh
            ? 1
            : 0,
        patch.discoverEnvironments === undefined
          ? nullableNumber(current.discover_environments)
          : patch.discoverEnvironments === null
            ? null
            : patch.discoverEnvironments
              ? 1
              : 0,
        patch.sourceControl === undefined
          ? nullableNumber(current.source_control)
          : patch.sourceControl === null
            ? null
            : patch.sourceControl
              ? 1
              : 0,
        loginSequenceColumn(patch.loginSequence, current.login_sequence_json),
        patch.proxyJumpFallbacks === undefined
          ? nullableString(current.proxy_jump_fallbacks_json)
          : patch.proxyJumpFallbacks === null || patch.proxyJumpFallbacks.length === 0
            ? null
            : JSON.stringify(patch.proxyJumpFallbacks),
        String(current.id),
      );
    this.setPasswordRef(String(current.id), patch.passwordRef);
    return metadataFromRow(this.metadataByAlias.get(alias)!);
  }

  /**
   * Persist one complete visual group order across both host sources. Rows
   * for OpenSSH hosts are created lazily so even otherwise-unmodified hosts
   * can participate in sorting; Muxus-owned hosts must already exist.
   */
  reorderManagedHosts(refs: readonly ManagedHostRef[]): void {
    const keys = refs.map((ref) => (ref.kind === 'ssh' ? `ssh:${ref.alias}` : `profile:${ref.id}`));
    if (new Set(keys).size !== keys.length) throw new Error('host order contains duplicates');
    for (const ref of refs) {
      requireNonEmpty(ref.kind === 'ssh' ? ref.alias : ref.id, ref.kind === 'ssh' ? 'alias' : 'id');
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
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
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  recordOpenSshConnection(alias: string): OpenSshMetadata {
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
  renameOpenSshAlias(previousAlias: string, nextAlias: string): void {
    if (previousAlias === nextAlias) return;
    requireNonEmpty(previousAlias, 'previousAlias');
    requireNonEmpty(nextAlias, 'nextAlias');
    const previous = this.metadataByAlias.get(previousAlias);
    const next = this.metadataByAlias.get(nextAlias);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.moveSessionLoggingPolicy(`ssh:${previousAlias}`, `ssh:${nextAlias}`);
      if (!previous) {
        this.db.exec('COMMIT');
        return;
      }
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
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  upsertCredentialRef(input: CredentialRefInput): CredentialRefRecord {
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

  passwordVaultConfig(): PasswordVaultConfigRecord | undefined {
    const row = this.db.prepare('SELECT * FROM password_vault WHERE singleton = 1').get();
    if (!row) return undefined;
    return passwordVaultConfigFromRow(row);
  }

  createPasswordVaultConfig(input: PasswordVaultConfigInput): void {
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

  updatePasswordVaultConfig(input: PasswordVaultConfigInput): void {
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

  pendingPasswordVaultKeyCleanup(): string[] {
    return this.db
      .prepare(
        'SELECT vault_id FROM password_vault_key_cleanup ORDER BY created_at',
      )
      .all()
      .map((row) => String(row.vault_id));
  }

  queuePasswordVaultKeyCleanup(vaultId: string): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO password_vault_key_cleanup(vault_id) VALUES (?)',
      )
      .run(vaultId);
  }

  finishPasswordVaultKeyCleanup(vaultId: string): void {
    this.db
      .prepare('DELETE FROM password_vault_key_cleanup WHERE vault_id = ?')
      .run(vaultId);
  }

  encryptedCredential(
    provider: string,
    service: string,
    account: string,
  ): EncryptedCredentialRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT refs.id, refs.provider, refs.service, refs.account, refs.label,
               refs.username, refs.created_at, secrets.updated_at, secrets.format_version,
               secrets.nonce, secrets.ciphertext, secrets.auth_tag
        FROM credential_refs AS refs
        JOIN credential_secrets AS secrets ON secrets.credential_ref_id = refs.id
        WHERE refs.provider = ? AND refs.service = ? AND refs.account = ?
      `)
      .get(provider, service, account);
    return row ? encryptedCredentialFromRow(row) : undefined;
  }

  encryptedCredentialById(
    id: string,
    provider: string,
  ): EncryptedCredentialRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT refs.id, refs.provider, refs.service, refs.account, refs.label,
               refs.username, refs.created_at, secrets.updated_at, secrets.format_version,
               secrets.nonce, secrets.ciphertext, secrets.auth_tag
        FROM credential_refs AS refs
        JOIN credential_secrets AS secrets ON secrets.credential_ref_id = refs.id
        WHERE refs.id = ? AND refs.provider = ?
      `)
      .get(id, provider);
    return row ? encryptedCredentialFromRow(row) : undefined;
  }

  listEncryptedCredentials(provider: string, service: string): EncryptedCredentialRecord[] {
    return this.db
      .prepare(`
        SELECT refs.id, refs.provider, refs.service, refs.account, refs.label,
               refs.username, refs.created_at, secrets.updated_at, secrets.format_version,
               secrets.nonce, secrets.ciphertext, secrets.auth_tag
        FROM credential_refs AS refs
        JOIN credential_secrets AS secrets ON secrets.credential_ref_id = refs.id
        WHERE refs.provider = ? AND refs.service = ?
        ORDER BY refs.label COLLATE NOCASE, refs.account
      `)
      .all(provider, service)
      .map(encryptedCredentialFromRow);
  }

  upsertEncryptedCredential(input: EncryptedCredentialInput): EncryptedCredentialRecord {
    return this.upsertEncryptedCredentialAtomically(input, () => input);
  }

  /**
   * Reserve the credential reference and create its authenticated ciphertext
   * in one transaction. If sealing throws, no reference-only row survives.
   */
  upsertEncryptedCredentialAtomically(
    input: CredentialRefInput,
    seal: (ref: CredentialRefRecord) => EncryptedCredentialSecretInput,
  ): EncryptedCredentialRecord {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ref = this.upsertCredentialRef(input);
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
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.flushSensitivePages();
    return this.encryptedCredential(input.provider, input.service, input.account)!;
  }

  /** Refresh a credential's display label (a folder password after a rename). */
  updateCredentialRefLabel(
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
  updateCredentialRefDetails(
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

  deleteEncryptedCredential(id: string, provider: string): boolean {
    const deleted =
      Number(
        this.db
          .prepare('DELETE FROM credential_refs WHERE id = ? AND provider = ?')
          .run(id, provider).changes,
      ) === 1;
    if (deleted) this.flushSensitivePages();
    return deleted;
  }

  deletePasswordVaultData(provider: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM credential_refs WHERE provider = ?').run(provider);
      this.db.prepare('DELETE FROM password_vault WHERE singleton = 1').run();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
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

  listSavedHostProfiles(): SavedHostProfile[] {
    return this.db
      .prepare(`
        SELECT profiles.*, groups.name AS group_name
        FROM connection_profiles AS profiles
        LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
        WHERE profiles.kind IN ${SAVED_HOST_KINDS_SQL}
        ORDER BY profiles.sort_order, profiles.name COLLATE NOCASE
      `)
      .all()
      .map(savedHostFromRow);
  }

  saveSavedHostProfile(input: SavedHostProfileInput): SavedHostProfile {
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
    return this.savedHostProfile(id)!;
  }

  savedHostProfile(id: string): SavedHostProfile | undefined {
    const row = this.db
      .prepare(`
        SELECT profiles.*, groups.name AS group_name
        FROM connection_profiles AS profiles
        LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
        WHERE profiles.id = ? AND profiles.kind IN ${SAVED_HOST_KINDS_SQL}
      `)
      .get(id);
    return row ? savedHostFromRow(row) : undefined;
  }

  updateSavedHostMetadata(id: string, patch: OpenSshMetadataPatch): SavedHostProfile {
    const current = this.db
      .prepare(`
        SELECT profiles.*, groups.name AS group_name
        FROM connection_profiles AS profiles
        LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
        WHERE profiles.id = ? AND profiles.kind IN ${SAVED_HOST_KINDS_SQL}
      `)
      .get(id);
    if (!current) throw new Error('saved host not found');
    const name =
      patch.displayName === undefined ? String(current.name) : patch.displayName?.trim() || String(current.name);
    const groupId =
      patch.group === undefined ? nullableString(current.group_id) : this.groupIdForName(patch.group);
    this.db
      .prepare(`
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
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(
        name,
        groupId,
        patch.color === undefined ? nullableString(current.color) : patch.color,
        patch.icon === undefined ? nullableString(current.icon) : patch.icon,
        patch.terminalScheme === undefined
          ? nullableString(current.terminal_scheme)
          : patch.terminalScheme,
        patch.terminalFontColor === undefined
          ? nullableString(current.terminal_font_color)
          : patch.terminalFontColor,
        patch.terminalBackgroundColor === undefined
          ? nullableString(current.terminal_background_color)
          : patch.terminalBackgroundColor,
        patch.keywordHighlights === undefined
          ? nullableString(current.keyword_highlights_json)
          : patch.keywordHighlights === null
            ? null
            : JSON.stringify(patch.keywordHighlights),
        patch.commandButtonGroup === undefined
          ? nullableString(current.command_button_group)
          : patch.commandButtonGroup,
        patch.pasteLineDelayMs === undefined
          ? nullableNumber(current.paste_line_delay_ms)
          : patch.pasteLineDelayMs,
        patch.pasteCharDelayMs === undefined
          ? nullableNumber(current.paste_char_delay_ms)
          : patch.pasteCharDelayMs,
        patch.pastePromptWait === undefined
          ? nullableString(current.paste_prompt_wait_json)
          : patch.pastePromptWait === null
            ? null
            : JSON.stringify(patch.pastePromptWait),
        patch.antiIdle === undefined
          ? nullableString(current.anti_idle_json)
          : patch.antiIdle === null
            ? null
            : JSON.stringify(patch.antiIdle),
        patch.backspaceKey === undefined
          ? nullableString(current.backspace_key)
          : patch.backspaceKey,
        patch.enterKey === undefined ? nullableString(current.enter_key) : patch.enterKey,
        patch.implicitCr === undefined ? Number(current.implicit_cr) : patch.implicitCr ? 1 : 0,
        patch.localEcho === undefined ? Number(current.local_echo) : patch.localEcho ? 1 : 0,
        patch.disableSftp === undefined
          ? Number(current.disable_sftp)
          : patch.disableSftp
            ? 1
            : 0,
        patch.consoleCompatibility === undefined
          ? Number(current.console_compatibility)
          : patch.consoleCompatibility
            ? 1
            : 0,
        patch.systemOpenSsh === undefined
          ? Number(current.system_openssh)
          : patch.systemOpenSsh
            ? 1
            : 0,
        patch.discoverEnvironments === undefined
          ? nullableNumber(current.discover_environments)
          : patch.discoverEnvironments === null
            ? null
            : patch.discoverEnvironments
              ? 1
              : 0,
        patch.sourceControl === undefined
          ? nullableNumber(current.source_control)
          : patch.sourceControl === null
            ? null
            : patch.sourceControl
              ? 1
              : 0,
        loginSequenceColumn(patch.loginSequence, current.login_sequence_json),
        id,
      );
    this.setPasswordRef(id, patch.passwordRef);
    return this.savedHostProfile(id)!;
  }

  recordSavedHostConnection(id: string): void {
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

  /** Saved requests offered on a host: its own and the protocol-wide ones. */
  listManagementRequests(protocol: ManagementProtocol, profileId?: string): SavedManagementRequest[] {
    const rows = this.db
      .prepare(`
        SELECT id, protocol, profile_id, name, request_json, created_at, updated_at
        FROM management_requests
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
        SELECT id, protocol, profile_id, name, request_json, created_at, updated_at
        FROM management_requests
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
    this.db
      .prepare(`
        INSERT INTO management_requests(id, protocol, profile_id, name, request_json)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          protocol = excluded.protocol,
          profile_id = excluded.profile_id,
          name = excluded.name,
          request_json = excluded.request_json,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(id, input.protocol, input.profileId ?? null, input.name.trim(), json);
    const row = this.db
      .prepare(`
        SELECT id, protocol, profile_id, name, request_json, created_at, updated_at
        FROM management_requests WHERE id = ?
      `)
      .get(id);
    return managementRequestFromRow(row!);
  }

  deleteManagementRequest(id: string): boolean {
    return this.db.prepare('DELETE FROM management_requests WHERE id = ?').run(id).changes > 0;
  }

  deleteSavedHostProfile(id: string): boolean {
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

  saveWorkspace(
    input: {
      id?: string;
      name: string;
      layout: unknown;
      multiExecGroups?: WorkspaceMultiExecGroup[];
    },
    overwriteLocked = false,
  ): WorkspaceRecord {
    requireNonEmpty(input.name, 'name');
    assertSecretFree(input.layout, 'workspace.layout');
    assertSecretFree(input.multiExecGroups, 'workspace.multiExecGroups');
    if (input.id && !overwriteLocked) {
      const existing = this.db
        .prepare('SELECT is_locked FROM workspaces WHERE id = ?')
        .get(input.id);
      if (existing && Number(existing.is_locked) === 1) {
        throw new WorkspaceLockedError(input.id);
      }
    }
    const id = input.id ?? nanoid();
    const layout = JSON.stringify(input.layout);
    const groups = JSON.stringify(input.multiExecGroups ?? []);
    if (layout === undefined) throw new Error('workspace.layout must be JSON-serializable');
    this.db
      .prepare(`
        INSERT INTO workspaces(id, name, layout_json, multi_exec_groups_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          layout_json = excluded.layout_json,
          multi_exec_groups_json = excluded.multi_exec_groups_json,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(id, input.name.trim(), layout, groups);
    return this.workspace(id)!;
  }

  saveWorkspaceWithDefaultName(input: {
    layout: unknown;
    multiExecGroups?: WorkspaceMultiExecGroup[];
  }): WorkspaceRecord {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const names = new Set(
        this.db
          .prepare('SELECT name FROM workspaces')
          .all()
          .map((row) => String(row.name).trim().toLocaleLowerCase()),
      );
      let number = 1;
      while (names.has(`workspace ${number}`)) number++;
      const workspace = this.saveWorkspace({ ...input, name: `Workspace ${number}` });
      this.db.exec('COMMIT');
      return workspace;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  workspace(id: string): WorkspaceRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT id, name, layout_json, multi_exec_groups_json, is_locked, is_startup,
               created_at, updated_at, last_opened_at
        FROM workspaces WHERE id = ?
      `)
      .get(id);
    return row ? workspaceFromRow(row) : undefined;
  }

  latestWorkspace(): WorkspaceRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT id, name, layout_json, multi_exec_groups_json, is_locked, is_startup,
               created_at, updated_at, last_opened_at
        FROM workspaces
        ORDER BY COALESCE(last_opened_at, updated_at) DESC, name COLLATE NOCASE
        LIMIT 1
      `)
      .get();
    return row ? workspaceFromRow(row) : undefined;
  }

  startupWorkspace(): WorkspaceRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT id, name, layout_json, multi_exec_groups_json, is_locked, is_startup,
               created_at, updated_at, last_opened_at
        FROM workspaces
        WHERE is_startup = 1
        LIMIT 1
      `)
      .get();
    return row ? workspaceFromRow(row) : undefined;
  }

  listWorkspaceSummaries(): WorkspaceSummary[] {
    return this.db
      .prepare(`
        SELECT id, name, is_locked, is_startup, created_at, updated_at, last_opened_at
        FROM workspaces
        ORDER BY COALESCE(last_opened_at, updated_at) DESC, name COLLATE NOCASE
      `)
      .all()
      .map((row) => ({
        id: String(row.id),
        name: String(row.name),
        isLocked: Number(row.is_locked) === 1,
        isStartup: Number(row.is_startup) === 1,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        lastOpenedAt: optionalString(row.last_opened_at),
      }));
  }

  listWorkspaces(): WorkspaceRecord[] {
    return this.db
      .prepare(`
        SELECT id, name, layout_json, multi_exec_groups_json, is_locked, is_startup,
               created_at, updated_at, last_opened_at
        FROM workspaces
        ORDER BY COALESCE(last_opened_at, updated_at) DESC, name COLLATE NOCASE
      `)
      .all()
      .map(workspaceFromRow);
  }

  renameWorkspace(id: string, name: string): WorkspaceRecord | undefined {
    requireNonEmpty(name, 'name');
    const updated = this.db
      .prepare(`
        UPDATE workspaces
        SET name = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(name.trim(), id).changes > 0;
    return updated ? this.workspace(id) : undefined;
  }

  setWorkspaceLocked(id: string, isLocked: boolean): WorkspaceRecord | undefined {
    const updated = this.db
      .prepare(`
        UPDATE workspaces
        SET is_locked = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(isLocked ? 1 : 0, id).changes > 0;
    return updated ? this.workspace(id) : undefined;
  }

  openWorkspace(id: string): WorkspaceRecord | undefined {
    const opened = this.db
      .prepare(`
        UPDATE workspaces
        SET last_opened_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(id).changes > 0;
    return opened ? this.workspace(id) : undefined;
  }

  setStartupWorkspace(id: string | null): WorkspaceRecord | undefined {
    if (id !== null && !this.workspace(id)) return undefined;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE workspaces SET is_startup = 0 WHERE is_startup = 1').run();
      if (id !== null) {
        this.db.prepare('UPDATE workspaces SET is_startup = 1 WHERE id = ?').run(id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return id === null ? undefined : this.workspace(id);
  }

  deleteWorkspace(id: string): boolean {
    return this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id).changes > 0;
  }

  saveTerminalSnapshot(tabId: string, data: string, formatVersion = 1): void {
    requireNonEmpty(tabId, 'tabId');
    this.db
      .prepare(`
        INSERT INTO terminal_snapshots(tab_id, data, format_version, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(tab_id) DO UPDATE SET
          data = excluded.data,
          format_version = excluded.format_version,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(tabId, data, formatVersion);
  }

  terminalSnapshot(tabId: string): TerminalSnapshotRecord | undefined {
    const row = this.db
      .prepare(
        'SELECT tab_id, data, format_version, updated_at FROM terminal_snapshots WHERE tab_id = ?',
      )
      .get(tabId);
    if (!row) return undefined;
    return {
      tabId: String(row.tab_id),
      data: String(row.data),
      formatVersion: Number(row.format_version),
      updatedAt: String(row.updated_at),
    };
  }

  /**
   * Drop snapshots for tabs no stored workspace references. Recent rows are
   * spared: a fresh tab's snapshot can land before its first layout autosave.
   */
  pruneTerminalSnapshots(graceSeconds = 3600): number {
    const referenced = new Set<string>();
    for (const workspace of this.listWorkspaces()) {
      const layout = workspace.layout as { root?: unknown } | null | undefined;
      collectLayoutTabIds(layout?.root, referenced);
    }
    const stale = this.db
      .prepare(`SELECT tab_id FROM terminal_snapshots WHERE updated_at <= datetime('now', ?)`)
      .all(`-${graceSeconds} seconds`);
    let pruned = 0;
    for (const row of stale) {
      const tabId = String(row.tab_id);
      if (referenced.has(tabId)) continue;
      this.db.prepare('DELETE FROM terminal_snapshots WHERE tab_id = ?').run(tabId);
      pruned++;
    }
    return pruned;
  }

  listSharedSessionSources(): SharedSessionSource[] {
    return this.db
      .prepare(`${SHARED_SESSION_SOURCE_SELECT} ORDER BY sources.name COLLATE NOCASE, sources.created_at`)
      .all()
      .map(sharedSessionSourceFromRow);
  }

  sharedSessionSource(id: string): SharedSessionSource | undefined {
    const row = this.db.prepare(`${SHARED_SESSION_SOURCE_SELECT} WHERE sources.id = ?`).get(id);
    return row ? sharedSessionSourceFromRow(row) : undefined;
  }

  saveSharedSessionSource(input: SharedSessionSourceInput): SharedSessionSource {
    requireNonEmpty(input.name, 'name');
    requireNonEmpty(input.url, 'url');
    requireNonEmpty(input.folder, 'folder');
    const id = input.id ?? nanoid();
    const previous = this.sharedSessionSource(id);
    this.db
      .prepare(`
        INSERT INTO shared_session_sources(id, name, url, folder, refresh_minutes)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          url = excluded.url,
          folder = excluded.folder,
          refresh_minutes = excluded.refresh_minutes,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(id, input.name.trim(), input.url, input.folder, input.refreshMinutes);
    // Whoever adds a link by hand reads it at once. Marking it checked keeps
    // other windows from reading it a second time in the same moment. A link
    // restored with its ID has no one reading it, so it stays due.
    if (!previous && input.id === undefined) {
      this.db
        .prepare('UPDATE shared_session_sources SET last_checked_at = ? WHERE id = ?')
        .run(new Date().toISOString(), id);
    }
    // Another link is read at the next opportunity, not an interval later.
    if (previous && previous.url !== input.url) {
      this.db
        .prepare('UPDATE shared_session_sources SET last_checked_at = NULL, last_error = NULL WHERE id = ?')
        .run(id);
    }
    // Another folder takes the hosts along. One the user moved out of it stays where it is.
    if (previous && previous.folder !== input.folder) {
      const hosts = this.db
        .prepare(`
          SELECT profiles.id, groups.name AS group_name
          FROM connection_profiles AS profiles
          LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
          WHERE profiles.shared_source_id = ?
        `)
        .all(id);
      for (const host of hosts) {
        const next = renameFolderPathUnder(String(host.group_name ?? ''), previous.folder, input.folder);
        if (next === undefined) continue;
        this.db
          .prepare('UPDATE connection_profiles SET group_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(this.groupIdForName(next), String(host.id));
      }
    }
    return this.sharedSessionSource(id)!;
  }

  /**
   * A link's folder follows when it, or a folder around it, is renamed or
   * moved in the sidebar. The hosts are moved by whoever renames the folder.
   */
  moveSharedSessionFolders(from: string, to: string): void {
    for (const source of this.listSharedSessionSources()) {
      const next = renameFolderPathUnder(source.folder, from, to);
      if (next === undefined || next === source.folder) continue;
      this.db
        .prepare('UPDATE shared_session_sources SET folder = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
        .run(next, source.id);
    }
  }

  /** Remove a link, and its hosts with it unless they are kept as hosts of the user's own. */
  deleteSharedSessionSource(id: string, keepHosts = false): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (keepHosts) {
        this.db
          .prepare(`
            UPDATE connection_profiles
            SET shared_source_id = NULL, shared_entry_json = NULL
            WHERE shared_source_id = ?
          `)
          .run(id);
      } else {
        for (const hostId of this.sharedSessionEntries(id).keys()) this.deleteSavedHostProfile(hostId);
      }
      const deleted =
        this.db.prepare('DELETE FROM shared_session_sources WHERE id = ?').run(id).changes > 0;
      this.db.exec('COMMIT');
      return deleted;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Claim one read of a link. Unless forced, a link another window read
   * within its interval is left alone, so several windows do not each fetch it.
   */
  beginSharedSessionCheck(id: string, force: boolean, now = new Date()): SharedSessionSource | 'not-due' | undefined {
    const source = this.sharedSessionSource(id);
    if (!source) return undefined;
    if (!force && !sharedSessionSourceDue(source, now.getTime())) return 'not-due';
    this.db
      .prepare('UPDATE shared_session_sources SET last_checked_at = ? WHERE id = ?')
      .run(now.toISOString(), id);
    return source;
  }

  /** A link that could not be read or understood keeps the hosts it had. */
  failSharedSessionCheck(id: string, error: string): SharedSessionSource | undefined {
    this.db
      .prepare('UPDATE shared_session_sources SET last_error = ? WHERE id = ?')
      .run(error.trim().slice(0, 1000) || 'The shared sessions could not be read.', id);
    return this.sharedSessionSource(id);
  }

  /**
   * Make a link's hosts follow its list. New entries are added and hosts the
   * list no longer has are deleted. An entry that did not change is not
   * touched. One that did change brings over only the settings the list
   * changed, so a user name, key or anything else set on the host here stays
   * unless the list changes that same setting.
   */
  applySharedSessions(
    sourceId: string,
    hosts: readonly SharedSessionHost[],
    now = new Date(),
  ): { added: number; updated: number; removed: number; unchanged: number } | undefined {
    const source = this.sharedSessionSource(sourceId);
    if (!source) return undefined;
    const result = { added: 0, updated: 0, removed: 0, unchanged: 0 };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const stale = this.sharedSessionEntries(sourceId);
      const seen = new Set<string>();
      for (const host of hosts) {
        if (seen.has(host.id)) throw new Error(`The shared sessions list “${host.name}” twice.`);
        seen.add(host.id);
        const entry = sharedSessionEntry(host, source.folder);
        const entryJson = canonicalJson(entry);
        const owner = this.db
          .prepare('SELECT shared_source_id FROM connection_profiles WHERE id = ?')
          .get(host.id);
        if (owner && owner.shared_source_id !== null && owner.shared_source_id !== sourceId) {
          throw new Error(`“${host.name}” already belongs to another shared sessions link.`);
        }
        const previousJson = stale.get(host.id);
        stale.delete(host.id);
        if (previousJson === entryJson) {
          result.unchanged++;
          continue;
        }
        const current = previousJson === undefined ? undefined : this.savedHostProfile(host.id);
        const previous = current ? parseSharedSessionEntry(previousJson) : undefined;
        if (current && previous) {
          this.saveSavedHostProfile({
            id: host.id,
            name: previous.name === entry.name ? current.name : entry.name,
            profile: mergedSharedProfile(current.profile, previous.profile, entry.profile),
          });
          this.updateSavedHostMetadata(host.id, {
            ...(previous.folder === entry.folder ? {} : { group: host.group ?? null }),
            ...(previous.color === entry.color ? {} : { color: entry.color ?? null }),
            ...(previous.icon === entry.icon ? {} : { icon: entry.icon ?? null }),
          });
        } else {
          // New, or a host that was there without this link (restored from a
          // backup): nothing says what the user changed on it, so the list decides.
          this.saveSavedHostProfile({ id: host.id, name: host.name, profile: host.profile });
          this.updateSavedHostMetadata(host.id, {
            group: host.group ?? null,
            ...(host.color === undefined ? {} : { color: host.color }),
            ...(host.icon === undefined ? {} : { icon: host.icon }),
          });
        }
        this.db
          .prepare('UPDATE connection_profiles SET shared_source_id = ?, shared_entry_json = ? WHERE id = ?')
          .run(sourceId, entryJson, host.id);
        if (owner) result.updated++;
        else result.added++;
      }
      for (const hostId of stale.keys()) {
        this.deleteSavedHostProfile(hostId);
        result.removed++;
      }
      this.db
        .prepare(`
          UPDATE shared_session_sources
          SET last_synced_at = ?, last_checked_at = ?, last_error = NULL
          WHERE id = ?
        `)
        .run(now.toISOString(), now.toISOString(), sourceId);
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** The hosts a link keeps, with what its list last said about each. */
  private sharedSessionEntries(sourceId: string): Map<string, string> {
    return new Map(
      this.db
        .prepare(`
          SELECT id, shared_entry_json FROM connection_profiles
          WHERE shared_source_id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}
        `)
        .all(sourceId)
        .map((row) => [String(row.id), String(row.shared_entry_json ?? '')]),
    );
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
    this.db
      .prepare(`
        INSERT INTO scripts(id, name, body) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, body = excluded.body, updated_at = CURRENT_TIMESTAMP
      `)
      .run(id, input.name.trim(), input.body);
    return scriptFromRow(this.db.prepare('SELECT * FROM scripts WHERE id = ?').get(id)!);
  }

  deleteScript(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM scripts WHERE id = ?').run(id).changes) > 0;
  }

  listTunnels(): TunnelRecord[] {
    return this.db
      .prepare(`
        SELECT id, name, target, ssh_options_json, type, bind_port, target_host, target_port, auto_start, auto_reconnect, created_at, updated_at
        FROM tunnels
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
    this.db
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
      `)
      .run(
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
    return this.tunnel(id)!;
  }

  tunnel(id: string): TunnelRecord | undefined {
    const row = this.db
      .prepare(`
        SELECT id, name, target, ssh_options_json, type, bind_port, target_host, target_port, auto_start, auto_reconnect, created_at, updated_at
        FROM tunnels WHERE id = ?
      `)
      .get(id);
    return row ? tunnelFromRow(row) : undefined;
  }

  deleteTunnel(id: string): boolean {
    return this.db.prepare('DELETE FROM tunnels WHERE id = ?').run(id).changes > 0;
  }

  sessionLoggingPolicy(profileKey: string): SessionLoggingPolicy {
    requireNonEmpty(profileKey, 'profileKey');
    const exact = this.db
      .prepare(`
        SELECT enabled, capture_input, max_part_bytes, max_parts, log_to_file
        FROM session_logging_policies WHERE profile_key = ?
      `)
      .get(profileKey);
    const defaults =
      profileKey === '*'
        ? undefined
        : this.db
            .prepare(`
              SELECT enabled, capture_input, max_part_bytes, max_parts, log_to_file
              FROM session_logging_policies WHERE profile_key = '*'
            `)
            .get();
    const row = exact ?? defaults;
    return {
      profileKey,
      enabled: row ? Number(row.enabled) === 1 : DEFAULT_SESSION_LOGGING_POLICY.enabled,
      captureInput: row
        ? Number(row.capture_input) === 1
        : DEFAULT_SESSION_LOGGING_POLICY.captureInput,
      maxPartBytes: row
        ? Number(row.max_part_bytes)
        : DEFAULT_SESSION_LOGGING_POLICY.maxPartBytes,
      maxParts: row ? Number(row.max_parts) : DEFAULT_SESSION_LOGGING_POLICY.maxParts,
      logToFile: row
        ? Number(row.log_to_file) === 1
        : DEFAULT_SESSION_LOGGING_POLICY.logToFile,
      overridden: !!exact,
    };
  }

  saveSessionLoggingPolicy(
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
    return this.sessionLoggingPolicy(profileKey);
  }

  deleteSessionLoggingPolicy(profileKey: string): boolean {
    requireNonEmpty(profileKey, 'profileKey');
    return (
      this.db
        .prepare('DELETE FROM session_logging_policies WHERE profile_key = ?')
        .run(profileKey).changes > 0
    );
  }

  sessionHistorySettings(): SessionHistorySettings {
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

  saveSessionHistorySettings(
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
    return this.sessionHistorySettings();
  }

  sessionLogFileSettings(): SessionLogFileSettings {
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

  saveSessionLogFileSettings(input: SessionLogFileSettings): SessionLogFileSettings {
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
    return this.sessionLogFileSettings();
  }

  /**
   * After the worker has imported version-6 history, remove every payload row
   * and history-only table from the application database. A one-time VACUUM
   * reclaims old BLOB pages when an upgrade actually imported payloads.
   */
  finalizeSessionHistorySeparation(compact: boolean): void {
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

  hasLegacySessionHistory(): boolean {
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

  listFolderSettings(): FolderSettingsRow[] {
    return this.db
      .prepare('SELECT * FROM folder_settings ORDER BY path_key')
      .all()
      .map(folderSettingsFromRow);
  }

  /** Exact-path lookup; `path` may be any capitalization of the folder. */
  folderSettingsForPath(path: string): FolderSettingsRow | undefined {
    const key = folderPathKey(path);
    if (!key) return undefined;
    const row = this.folderSettingsByKey.get(key);
    return row ? folderSettingsFromRow(row) : undefined;
  }

  upsertFolderSettings(path: string, auth: FolderAuthSettings): FolderSettingsRow {
    const normalized = normalizeFolderPath(path);
    requireNonEmpty(normalized, 'path');
    assertSecretFree(auth, 'folder.auth');
    const key = folderPathKey(normalized);
    this.db
      .prepare(`
        INSERT INTO folder_settings(id, path_key, path, auth_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(path_key) DO UPDATE SET
          path = excluded.path,
          auth_json = excluded.auth_json,
          updated_at = CURRENT_TIMESTAMP
      `)
      .run(nanoid(), key, normalized, JSON.stringify(auth));
    return this.folderSettingsForPath(normalized)!;
  }

  /** Set or clear (null) a folder's login sequence; the row must exist. */
  setFolderLoginSequence(id: string, sequence: LoginSequence | null): void {
    if (sequence) assertSecretFree(sequence, 'folder.loginSequence');
    this.db
      .prepare(`
        UPDATE folder_settings
        SET login_sequence_json = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `)
      .run(sequence ? JSON.stringify(sequence) : null, id);
  }

  /**
   * A host's own login sequence and the folder it lives in, for an OpenSSH
   * alias or a Muxus-owned host. Undefined when the database knows nothing
   * about the host, which then has neither.
   */
  hostLoginSequence(
    host: { alias: string } | { profileId: string },
  ): { loginSequence?: LoginSequence; group?: string } | undefined {
    const row =
      'alias' in host
        ? this.metadataByAlias.get(host.alias)
        : this.db
            .prepare(`
              SELECT profiles.login_sequence_json, groups.name AS group_name
              FROM connection_profiles AS profiles
              LEFT JOIN connection_groups AS groups ON groups.id = profiles.group_id
              WHERE profiles.id = ? AND profiles.kind IN ${SAVED_HOST_KINDS_SQL}
            `)
            .get(host.profileId);
    if (!row) return undefined;
    return {
      loginSequence: loginSequenceFromJson(row.login_sequence_json),
      group: optionalString(row.group_name),
    };
  }

  /** What an OpenSSH alias or a Muxus-owned host types into its idle sessions, if anything. */
  hostAntiIdle(host: { alias: string } | { profileId: string }): AntiIdle | undefined {
    const row =
      'alias' in host
        ? this.metadataByAlias.get(host.alias)
        : this.db
            .prepare(
              `SELECT anti_idle_json FROM connection_profiles
               WHERE id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}`,
            )
            .get(host.profileId);
    return antiIdleFromJson(row?.anti_idle_json);
  }

  /** What Backspace and Enter send on an OpenSSH alias or a Muxus-owned host, where it sets them. */
  hostInputKeys(
    host: { alias: string } | { profileId: string },
  ): Pick<OpenSshMetadata, 'backspaceKey' | 'enterKey'> {
    const row =
      'alias' in host
        ? this.metadataByAlias.get(host.alias)
        : this.db
            .prepare(
              `SELECT backspace_key, enter_key FROM connection_profiles
               WHERE id = ? AND kind IN ${SAVED_HOST_KINDS_SQL}`,
            )
            .get(host.profileId);
    const { backspaceKey, enterKey } = terminalInputModesFromRow(row ?? {});
    return { ...(backspaceKey ? { backspaceKey } : {}), ...(enterKey ? { enterKey } : {}) };
  }

  /** Remove one settings row only — descendants keep their own settings. */
  removeFolderSettingsRow(id: string): void {
    this.db.prepare('DELETE FROM folder_settings WHERE id = ?').run(id);
  }

  /**
   * Carry settings across a folder rename or move: the folder itself and every
   * descendant follow the path rewrite. When a destination path already has a
   * row (a merge), the destination keeps its settings and the source row is
   * dropped — the dropped rows are returned so callers can clean up their
   * vault passwords.
   */
  moveFolderSettings(from: string, to: string): { moved: number; dropped: FolderSettingsRow[] } {
    const source = normalizeFolderPath(from);
    const target = normalizeFolderPath(to);
    requireNonEmpty(source, 'from');
    requireNonEmpty(target, 'to');
    if (source === target) return { moved: 0, dropped: [] };
    const dropped: FolderSettingsRow[] = [];
    let moved = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const update = this.db.prepare(`
        UPDATE folder_settings
        SET path_key = ?, path = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);
      const remove = this.db.prepare('DELETE FROM folder_settings WHERE id = ?');
      const occupied = this.db.prepare('SELECT id FROM folder_settings WHERE path_key = ?');
      for (const row of this.listFolderSettings()) {
        const next = renameFolderPathUnder(row.path, source, target);
        if (next === undefined) continue;
        const nextKey = folderPathKey(next);
        const existing = occupied.get(nextKey);
        if (existing && String(existing.id) !== row.id) {
          remove.run(row.id);
          dropped.push(row);
          continue;
        }
        update.run(nextKey, next, row.id);
        moved++;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { moved, dropped };
  }

  /**
   * Delete a folder's settings the way deleting the folder treats its hosts:
   * the folder's own row is removed and descendant rows are promoted one level
   * up (colliding promotions are dropped in favor of the existing row).
   * Returns every removed row so callers can delete the vault passwords.
   */
  deleteFolderSettings(path: string): { removed: FolderSettingsRow[] } {
    const target = normalizeFolderPath(path);
    requireNonEmpty(target, 'path');
    const removed: FolderSettingsRow[] = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const remove = this.db.prepare('DELETE FROM folder_settings WHERE id = ?');
      const own = this.folderSettingsForPath(target);
      if (own) {
        remove.run(own.id);
        removed.push(own);
      }
      const parentSegments = folderPathSegments(target).slice(0, -1);
      const depth = folderPathSegments(target).length;
      const update = this.db.prepare(`
        UPDATE folder_settings
        SET path_key = ?, path = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `);
      const occupied = this.db.prepare('SELECT id FROM folder_settings WHERE path_key = ?');
      for (const row of this.listFolderSettings()) {
        if (!isDescendantFolderPath(row.path, target)) continue;
        const tail = folderPathSegments(row.path).slice(depth);
        const next = [...parentSegments, ...tail].join('/');
        const nextKey = folderPathKey(next);
        const existing = occupied.get(nextKey);
        if (existing && String(existing.id) !== row.id) {
          remove.run(row.id);
          removed.push(row);
          continue;
        }
        update.run(nextKey, next, row.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { removed };
  }

  /** Reuse group names case-insensitively so typing "work" and "Work" cannot
   *  silently create two visually indistinguishable sidebar groups. A spelling
   *  that differs only by case updates the row instead of being discarded, so
   *  renaming a folder to fix its capitalization actually takes effect. */
  private groupIdForName(name: string | null): string | null {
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

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
    `);
    const applied = new Set(
      this.db
        .prepare('SELECT version FROM schema_migrations')
        .all()
        .map((row) => Number(row.version)),
    );
    const newest = Math.max(0, ...applied);
    const supported = MIGRATIONS.at(-1)?.version ?? 0;
    if (newest > supported) {
      throw new Error(`database schema ${newest} is newer than this Muxus build supports (${supported})`);
    }
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        if ('sql' in migration) this.db.exec(migration.sql);
        else migration.run(this.db);
        this.db
          .prepare('INSERT INTO schema_migrations(version, name) VALUES (?, ?)')
          .run(migration.version, migration.name);
        this.db.exec(`PRAGMA user_version = ${migration.version}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }
}

type SqlRow = Record<string, SQLOutputValue>;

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
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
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
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** Walk a stored layout tree defensively — its shape is `unknown` in the DB. */
function collectLayoutTabIds(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const record = node as { type?: unknown; children?: unknown; tabs?: unknown };
  if (record.type === 'split' && Array.isArray(record.children)) {
    for (const child of record.children) collectLayoutTabIds(child, into);
    return;
  }
  if (!Array.isArray(record.tabs)) return;
  for (const tab of record.tabs) {
    if (tab && typeof tab === 'object' && typeof (tab as { id?: unknown }).id === 'string') {
      into.add((tab as { id: string }).id);
    }
  }
}

function workspaceFromRow(row: SqlRow): WorkspaceRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    layout: JSON.parse(String(row.layout_json)),
    multiExecGroups: JSON.parse(String(row.multi_exec_groups_json)) as WorkspaceMultiExecGroup[],
    isLocked: Number(row.is_locked) === 1,
    isStartup: Number(row.is_startup) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastOpenedAt: optionalString(row.last_opened_at),
  };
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
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function folderSettingsFromRow(row: SqlRow): FolderSettingsRow {
  return {
    id: String(row.id),
    path: String(row.path),
    pathKey: String(row.path_key),
    auth: JSON.parse(String(row.auth_json)) as FolderAuthSettings,
    loginSequence: loginSequenceFromJson(row.login_sequence_json),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function metadataFromRow(row: SqlRow): OpenSshMetadata {
  const alias = String(row.ssh_alias);
  const name = String(row.name);
  return {
    profileId: String(row.id),
    sortOrder: row.sort_order === null || row.sort_order === undefined ? undefined : Number(row.sort_order),
    displayName: name === alias ? undefined : name,
    group: optionalString(row.group_name),
    color: optionalString(row.color),
    icon: optionalString(row.icon),
    terminalScheme: optionalString(row.terminal_scheme),
    terminalFontColor: optionalString(row.terminal_font_color),
    terminalBackgroundColor: optionalString(row.terminal_background_color),
    keywordHighlights: keywordHighlightsFromJson(row.keyword_highlights_json),
    commandButtonGroup: optionalString(row.command_button_group),
    pasteLineDelayMs: nullableNumber(row.paste_line_delay_ms) ?? undefined,
    pasteCharDelayMs: nullableNumber(row.paste_char_delay_ms) ?? undefined,
    pastePromptWait: pastePromptWaitFromJson(row.paste_prompt_wait_json),
    antiIdle: antiIdleFromJson(row.anti_idle_json),
    ...terminalInputModesFromRow(row),
    ...(Number(row.disable_sftp) === 1 ? { disableSftp: true } : {}),
    ...(Number(row.console_compatibility) === 1 ? { consoleCompatibility: true } : {}),
    ...(Number(row.system_openssh) === 1 ? { systemOpenSsh: true } : {}),
    ...discoverEnvironmentsFromRow(row),
    ...sourceControlFromRow(row),
    loginSequence: loginSequenceFromJson(row.login_sequence_json),
    passwordRef: passwordRefFromJson(row.password_ref_json),
    proxyJumpFallbacks: jumpFallbacksFromJson(row.proxy_jump_fallbacks_json),
    lastConnectedAt: optionalString(row.last_connected_at),
    connectCount: Number(row.connect_count),
  };
}

function scriptFromRow(row: SqlRow): SavedScript {
  return {
    id: String(row.id),
    name: String(row.name),
    body: String(row.body),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function jumpFallbacksFromJson(value: SQLOutputValue | undefined): string[][] | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    const routes = parsed.filter(
      (route): route is string[] =>
        Array.isArray(route) &&
        route.length > 0 &&
        route.every((hop) => typeof hop === 'string' && hop.length > 0),
    );
    return routes.length > 0 ? routes : undefined;
  } catch {
    return undefined;
  }
}

function managementRequestFromRow(row: SqlRow): SavedManagementRequest {
  const profileId = optionalString(row.profile_id);
  return {
    id: String(row.id),
    protocol: String(row.protocol) as ManagementProtocol,
    ...(profileId ? { profileId } : {}),
    name: String(row.name),
    request: JSON.parse(String(row.request_json)) as Record<string, unknown>,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function savedHostFromRow(row: SqlRow): SavedHostProfile {
  const id = String(row.id);
  const kind = String(row.kind) as SavedHostProfile['kind'];
  const config = JSON.parse(String(row.native_config_json)) as Record<string, unknown>;
  return {
    id,
    kind,
    name: String(row.name),
    profile: { kind, ...config, profileId: id } as SavedHostProfile['profile'],
    metadata: {
      profileId: id,
      sortOrder: row.sort_order === null || row.sort_order === undefined ? undefined : Number(row.sort_order),
      group: optionalString(row.group_name),
      color: optionalString(row.color),
      icon: optionalString(row.icon),
      terminalScheme: optionalString(row.terminal_scheme),
      terminalFontColor: optionalString(row.terminal_font_color),
      terminalBackgroundColor: optionalString(row.terminal_background_color),
      keywordHighlights: keywordHighlightsFromJson(row.keyword_highlights_json),
      commandButtonGroup: optionalString(row.command_button_group),
      pasteLineDelayMs: nullableNumber(row.paste_line_delay_ms) ?? undefined,
      pasteCharDelayMs: nullableNumber(row.paste_char_delay_ms) ?? undefined,
      pastePromptWait: pastePromptWaitFromJson(row.paste_prompt_wait_json),
      antiIdle: antiIdleFromJson(row.anti_idle_json),
      ...terminalInputModesFromRow(row),
      ...(Number(row.disable_sftp) === 1 ? { disableSftp: true } : {}),
      ...(Number(row.console_compatibility) === 1 ? { consoleCompatibility: true } : {}),
      ...(Number(row.system_openssh) === 1 ? { systemOpenSsh: true } : {}),
      ...discoverEnvironmentsFromRow(row),
    ...sourceControlFromRow(row),
      loginSequence: loginSequenceFromJson(row.login_sequence_json),
      passwordRef: passwordRefFromJson(row.password_ref_json),
      sharedSourceId: optionalString(row.shared_source_id),
      lastConnectedAt: optionalString(row.last_connected_at),
      connectCount: Number(row.connect_count),
    },
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const SHARED_SESSION_SOURCE_SELECT = `
  SELECT sources.*, (
    SELECT COUNT(*) FROM connection_profiles WHERE shared_source_id = sources.id
  ) AS host_count
  FROM shared_session_sources AS sources
`;

function sharedSessionSourceFromRow(row: SqlRow): SharedSessionSource {
  const lastCheckedAt = optionalString(row.last_checked_at);
  const lastSyncedAt = optionalString(row.last_synced_at);
  const lastError = optionalString(row.last_error);
  return {
    id: String(row.id),
    name: String(row.name),
    url: String(row.url),
    folder: String(row.folder),
    refreshMinutes: Number(row.refresh_minutes),
    hostCount: Number(row.host_count),
    ...(lastCheckedAt ? { lastCheckedAt } : {}),
    ...(lastSyncedAt ? { lastSyncedAt } : {}),
    ...(lastError ? { lastError } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** What a list says about one host, kept to tell what it changes next time. */
interface SharedSessionEntry {
  name: string;
  profile: Record<string, unknown>;
  /**
   * Where the host sits inside the link's own folder. That folder is left
   * out, so renaming or moving it does not make every entry look changed.
   */
  folder: string;
  color?: string;
  icon?: string;
}

function sharedSessionEntry(host: SharedSessionHost, linkFolder: string): SharedSessionEntry {
  const group = host.group ?? '';
  const inside =
    folderPathKey(group) === folderPathKey(linkFolder)
      ? ''
      : isDescendantFolderPath(group, linkFolder)
        ? folderPathSegments(group).slice(folderPathSegments(linkFolder).length).join('/')
        : `/${group}`;
  return {
    name: host.name,
    profile: { ...host.profile },
    folder: inside,
    ...(host.color === undefined ? {} : { color: host.color }),
    ...(host.icon === undefined ? {} : { icon: host.icon }),
  };
}

function parseSharedSessionEntry(json: string | undefined): SharedSessionEntry | undefined {
  try {
    const value = JSON.parse(json ?? '') as Partial<SharedSessionEntry> | null;
    return value && typeof value.name === 'string' && value.profile && typeof value.folder === 'string'
      ? (value as SharedSessionEntry)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A host's connection settings after its list entry changed: as they are
 * here, with every setting the list changed taken from the list. A list that
 * turns the host into another kind of connection replaces them all.
 */
function mergedSharedProfile(
  current: SavedHostProfile['profile'],
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): SavedHostProfile['profile'] {
  if (previous.kind !== next.kind || current.kind !== next.kind) return next as SavedHostProfile['profile'];
  const merged: Record<string, unknown> = { ...current };
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (canonicalJson(previous[key]) === canonicalJson(next[key])) continue;
    if (next[key] === undefined) delete merged[key];
    else merged[key] = next[key];
  }
  return merged as SavedHostProfile['profile'];
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** NULL follows the global setting and is left out. */
function discoverEnvironmentsFromRow(row: SqlRow): Pick<OpenSshMetadata, 'discoverEnvironments'> {
  const value = nullableNumber(row.discover_environments);
  return value === null ? {} : { discoverEnvironments: value === 1 };
}

/** NULL follows the global setting and is left out. */
function sourceControlFromRow(row: SqlRow): Pick<OpenSshMetadata, 'sourceControl'> {
  const value = nullableNumber(row.source_control);
  return value === null ? {} : { sourceControl: value === 1 };
}

/** Stored keys were validated when written; anything else keeps what xterm.js does. */
function terminalInputModesFromRow(
  row: SqlRow,
): Pick<OpenSshMetadata, 'backspaceKey' | 'enterKey' | 'implicitCr' | 'localEcho'> {
  const backspaceKey = TERMINAL_BACKSPACE_KEYS.find((key) => key === row.backspace_key);
  const enterKey = TERMINAL_ENTER_KEYS.find((key) => key === row.enter_key);
  return {
    ...(backspaceKey ? { backspaceKey } : {}),
    ...(enterKey ? { enterKey } : {}),
    ...(Number(row.implicit_cr) === 1 ? { implicitCr: true } : {}),
    ...(Number(row.local_echo) === 1 ? { localEcho: true } : {}),
  };
}

function keywordHighlightsFromJson(value: unknown): HostKeywordHighlightConfig | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<HostKeywordHighlightConfig>;
    if (
      typeof parsed.inheritGlobal !== 'boolean' ||
      !Array.isArray(parsed.rules) ||
      (parsed.profileId !== undefined &&
        (typeof parsed.profileId !== 'string' ||
          !parsed.profileId ||
          parsed.profileId.length > 200))
    ) {
      return undefined;
    }
    return parsed as HostKeywordHighlightConfig;
  } catch {
    return undefined;
  }
}

/** Stored sequences were validated when written; anything unreadable counts as none set. */
function loginSequenceFromJson(value: unknown): LoginSequence | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<LoginSequence>;
    return Array.isArray(parsed.steps) ? (parsed as LoginSequence) : undefined;
  } catch {
    return undefined;
  }
}

/** Stored settings were validated when written; a field of another type uses the default. */
function pastePromptWaitFromJson(value: unknown): Partial<PastePromptWait> | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return {
      ...(typeof parsed.promptPattern === 'string' ? { promptPattern: parsed.promptPattern } : {}),
      ...(typeof parsed.timeoutMs === 'number' ? { timeoutMs: parsed.timeoutMs } : {}),
      ...(typeof parsed.errorPattern === 'string' ? { errorPattern: parsed.errorPattern } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Stored settings were validated when written; anything unreadable counts as off. */
function antiIdleFromJson(value: unknown): AntiIdle | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const parsed = JSON.parse(value) as Partial<AntiIdle>;
    return typeof parsed.intervalSeconds === 'number' &&
      typeof parsed.text === 'string' &&
      typeof parsed.enter === 'boolean'
      ? (parsed as AntiIdle)
      : undefined;
  } catch {
    return undefined;
  }
}

function passwordManagerSourceFromRow(row: SqlRow): PasswordManagerSourceRow {
  return {
    id: String(row.id),
    kind: String(row.kind) as PasswordManagerKind,
    name: String(row.name),
    config: JSON.parse(String(row.config_json)) as PasswordManagerConfig,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function passwordRefFromJson(value: unknown): ExternalPasswordRef | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    const ref = JSON.parse(value) as Partial<ExternalPasswordRef>;
    return typeof ref.sourceId === 'string' && typeof ref.entryId === 'string'
      ? cleanPasswordRef(ref as ExternalPasswordRef)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Exactly the reference fields, so nothing else rides along into the database. */
export function cleanPasswordRef(ref: ExternalPasswordRef): ExternalPasswordRef {
  return {
    sourceId: ref.sourceId,
    entryId: ref.entryId,
    title: typeof ref.title === 'string' ? ref.title : '',
    ...(typeof ref.username === 'string' && ref.username ? { username: ref.username } : {}),
  };
}

/** A metadata patch's sequence as the column value: undefined keeps the current one. */
function loginSequenceColumn(
  patch: LoginSequence | null | undefined,
  current: SQLOutputValue | undefined,
): string | null {
  if (patch === undefined) return nullableString(current);
  if (patch === null) return null;
  assertSecretFree(patch, 'loginSequence');
  return JSON.stringify(patch);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' || typeof value === 'bigint' ? Number(value) : null;
}

function requireNonEmpty(value: string, name: string): void {
  if (!value.trim()) throw new Error(`${name} is required`);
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
