import type { DatabaseSync } from 'node:sqlite';
import { nanoid } from 'nanoid';
import { transaction } from './sql.js';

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

export function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
  `);
  const applied = new Set(
    db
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
    transaction(db, () => {
      if ('sql' in migration) db.exec(migration.sql);
      else migration.run(db);
      db
        .prepare('INSERT INTO schema_migrations(version, name) VALUES (?, ?)')
        .run(migration.version, migration.name);
      db.exec(`PRAGMA user_version = ${migration.version}`);
    });
  }
}
