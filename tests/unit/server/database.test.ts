import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { MuxusDatabase } from '../../../server/src/persistence/database.js';

let database: MuxusDatabase | undefined;
let temporaryDirectory: string | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
  if (temporaryDirectory) {
    rmSync(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = undefined;
  }
});

describe('MuxusDatabase migrations', () => {
  it('applies the versioned schema', () => {
    database = new MuxusDatabase(':memory:');
    expect(database.appliedMigrations()).toEqual([
      { version: 1, name: 'foundation' },
      { version: 2, name: 'tunnels' },
      { version: 3, name: 'host-sort-order' },
      { version: 4, name: 'tunnel-ssh-options' },
      { version: 5, name: 'host-keyword-highlights' },
      { version: 6, name: 'persistent-session-history' },
      { version: 7, name: 'bounded-session-history-settings' },
      { version: 8, name: 'named-workspace-session-sets' },
      { version: 9, name: 'drop-favorites' },
      { version: 10, name: 'terminal-scrollback-snapshots' },
      { version: 11, name: 'version-terminal-scrollback-snapshots' },
      { version: 12, name: 'password-vault' },
      { version: 13, name: 'automatic-password-vault' },
      { version: 14, name: 'password-vault-os-keystore' },
      { version: 15, name: 'password-vault-key-check' },
      { version: 16, name: 'password-vault-key-cleanup' },
      { version: 17, name: 'folder-settings' },
      { version: 18, name: 'lock-workspaces' },
      { version: 19, name: 'host-disable-sftp' },
      { version: 20, name: 'host-console-compatibility' },
      { version: 21, name: 'host-terminal-appearance' },
      { version: 22, name: 'remote-desktop-hosts' },
      { version: 23, name: 'session-log-files' },
      { version: 24, name: 'host-command-button-group' },
      { version: 25, name: 'tunnel-autostart-reconnect' },
      { version: 26, name: 'credential-usernames' },
      { version: 27, name: 'login-sequences' },
      { version: 28, name: 'host-paste-pacing' },
      { version: 29, name: 'management-hosts' },
      { version: 30, name: 'host-paste-prompt-wait' },
      { version: 31, name: 'host-anti-idle' },
      { version: 32, name: 'host-terminal-input-modes' },
      { version: 33, name: 'host-environment-discovery' },
      { version: 34, name: 'host-jump-fallbacks' },
      { version: 35, name: 'scripts' },
      { version: 36, name: 'web-hosts' },
      { version: 37, name: 'host-system-openssh' },
      { version: 38, name: 'password-managers' },
      { version: 39, name: 'shared-sessions' },
      { version: 40, name: 'host-source-control' },
    ]);
  });

  it('saves web pages with their SSH gateways', () => {
    database = new MuxusDatabase(':memory:');
    const web = database.saveSavedHostProfile({
      name: 'Grafana',
      profile: {
        kind: 'web',
        url: 'https://grafana.internal:3000',
        sshGateway: { target: 'bastion-a' },
      },
    });
    expect(database.savedHostProfile(web.id)).toMatchObject({
      kind: 'web',
      name: 'Grafana',
      profile: {
        kind: 'web',
        url: 'https://grafana.internal:3000',
        sshGateway: { target: 'bastion-a' },
      },
    });
    expect(database.listSavedHostProfiles().map((profile) => profile.kind)).toEqual(['web']);
  });

  it('keeps saved scripts', () => {
    database = new MuxusDatabase(':memory:');
    const script = database.saveScript({ name: 'Disk space', body: 'df -h\n' });
    expect(database.listScripts()).toEqual([script]);
    const renamed = database.saveScript({ id: script.id, name: 'Free space', body: 'df -h /\n' });
    expect(renamed).toMatchObject({ id: script.id, name: 'Free space', body: 'df -h /\n' });
    expect(database.deleteScript(script.id)).toBe(true);
    expect(database.listScripts()).toEqual([]);
  });

  it('keeps fallback jump routes for an OpenSSH alias', () => {
    database = new MuxusDatabase(':memory:');
    expect(database.jumpFallbacksForAlias('app')).toEqual([]);
    database.updateOpenSshMetadata('app', { proxyJumpFallbacks: [['bastion-b'], ['edge', 'bastion-c']] });
    expect(database.jumpFallbacksForAlias('app')).toEqual([['bastion-b'], ['edge', 'bastion-c']]);
    expect(database.openSshMetadata(['app']).get('app')?.proxyJumpFallbacks).toEqual([
      ['bastion-b'],
      ['edge', 'bastion-c'],
    ]);
    // Other metadata changes leave them alone; null or an empty list removes them.
    database.updateOpenSshMetadata('app', { color: '#336699' });
    expect(database.jumpFallbacksForAlias('app')).toHaveLength(2);
    database.updateOpenSshMetadata('app', { proxyJumpFallbacks: [] });
    expect(database.jumpFallbacksForAlias('app')).toEqual([]);
  });

  it('keeps version 22 logging policies when adding log files', () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v22-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    database.close();
    database = undefined;

    const legacy = new DatabaseSync(filename);
    try {
      legacy.exec(`
        DELETE FROM schema_migrations WHERE version = 23;
        DROP TABLE session_log_file_settings;
        ALTER TABLE session_logging_policies DROP COLUMN log_to_file;
        INSERT INTO session_logging_policies(
          profile_key, enabled, capture_input, max_part_bytes, max_parts
        ) VALUES ('ssh:production', 1, 1, 1048576, 3);
        PRAGMA user_version = 22;
      `);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    expect(database.sessionLoggingPolicy('ssh:production')).toMatchObject({
      enabled: true,
      captureInput: true,
      maxParts: 3,
      logToFile: false,
      overridden: true,
    });
    expect(database.sessionLogFileSettings()).toEqual({
      filenamePattern: '{host}_{date}_{time}.log',
      timestamps: false,
    });
  });

  it('rebuilds version 21 connection profiles to admit RDP and VNC hosts', () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v21-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    const telnet = database.saveSavedHostProfile({
      name: 'Core switch',
      profile: { kind: 'telnet', host: 'switch.lab', port: 23 },
    });
    database.updateSavedHostMetadata(telnet.id, { group: 'Lab', color: '#ff0000' });
    database.recordSavedHostConnection(telnet.id);
    database.updateOpenSshMetadata('bastion', { displayName: 'Bastion', disableSftp: true });
    database.close();
    database = undefined;

    // Restore the version 21 shape: the old kind CHECK and no certificate store.
    const legacy = new DatabaseSync(filename);
    try {
      const current = legacy
        .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'connection_profiles'`)
        .get() as { sql: string };
      const indexes = legacy
        .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'connection_profiles' AND sql IS NOT NULL`)
        .all() as Array<{ sql: string }>;
      legacy.exec('PRAGMA foreign_keys = OFF');
      legacy.exec(`
        ${current.sql
          .replace(`'telnet', 'rdp', 'vnc', 'gnmi', 'netconf', 'web')`, `'telnet')`)
          .replace(/^CREATE TABLE "?connection_profiles"?/, 'CREATE TABLE connection_profiles_v21')};
        INSERT INTO connection_profiles_v21 SELECT * FROM connection_profiles;
        DROP TABLE connection_profiles;
        ALTER TABLE connection_profiles_v21 RENAME TO connection_profiles;
        DROP TABLE remote_desktop_certificates;
        DELETE FROM schema_migrations WHERE version = 22;
        PRAGMA user_version = 21;
      `);
      for (const index of indexes) legacy.exec(index.sql);
      legacy.exec(`
        INSERT INTO tags(id, name) VALUES ('tag-1', 'core');
        INSERT INTO connection_tags(connection_id, tag_id) VALUES ('${telnet.id}', 'tag-1');
      `);
      expect(() =>
        legacy.exec(`
          INSERT INTO connection_profiles(id, kind, name, native_config_json)
          VALUES ('too-early', 'rdp', 'x', '{}')
        `),
      ).toThrow(/CHECK/);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    expect(database.appliedMigrations().at(-1)).toEqual({
      version: 40,
      name: 'host-source-control',
    });
    expect(database.savedHostProfile(telnet.id)).toMatchObject({
      name: 'Core switch',
      profile: { kind: 'telnet', host: 'switch.lab', port: 23 },
      metadata: { group: 'Lab', color: '#ff0000', connectCount: 1 },
    });
    expect(database.openSshMetadata(['bastion']).get('bastion')).toMatchObject({
      displayName: 'Bastion',
      disableSftp: true,
    });
    const rdp = database.saveSavedHostProfile({
      name: 'Build server',
      profile: {
        kind: 'rdp',
        host: 'win-build',
        port: 3389,
        username: 'ci',
        sshGateway: { target: 'bastion' },
      },
    });
    const vnc = database.saveSavedHostProfile({
      name: 'Lab console',
      profile: { kind: 'vnc', host: 'lab-vm', port: 5901, viewOnly: true },
    });
    expect(database.listSavedHostProfiles().map((profile) => profile.kind).sort()).toEqual([
      'rdp',
      'telnet',
      'vnc',
    ]);
    expect(database.savedHostProfile(rdp.id)?.profile).toMatchObject({
      kind: 'rdp',
      sshGateway: { target: 'bastion' },
      profileId: rdp.id,
    });
    expect(database.deleteSavedHostProfile(vnc.id)).toBe(true);
    database.close();
    database = undefined;

    const check = new DatabaseSync(filename);
    try {
      expect(check.prepare('SELECT connection_id, tag_id FROM connection_tags').all()).toEqual([
        { connection_id: telnet.id, tag_id: 'tag-1' },
      ]);
      expect(check.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      const indexNames = (check
        .prepare(`SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'connection_profiles'`)
        .all() as Array<{ name: string }>).map((row) => row.name);
      expect(indexNames).toEqual(
        expect.arrayContaining(['connection_profiles_recent', 'connection_profiles_group']),
      );
    } finally {
      check.close();
    }
  });

  it('rebuilds version 28 connection profiles to admit gNMI and NETCONF hosts', () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v28-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    const rdp = database.saveSavedHostProfile({
      name: 'Build server',
      profile: { kind: 'rdp', host: 'win-build', port: 3389 },
    });
    database.updateSavedHostMetadata(rdp.id, { group: 'Lab' });
    database.close();
    database = undefined;

    // Restore the version 28 shape: no management kinds, no saved requests.
    const legacy = new DatabaseSync(filename);
    try {
      const current = legacy
        .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'connection_profiles'`)
        .get() as { sql: string };
      const indexes = legacy
        .prepare(`SELECT sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'connection_profiles' AND sql IS NOT NULL`)
        .all() as Array<{ sql: string }>;
      legacy.exec('PRAGMA foreign_keys = OFF');
      legacy.exec(`
        ${current.sql
          .replace(`'vnc', 'gnmi', 'netconf', 'web')`, `'vnc')`)
          .replace(/^CREATE TABLE "?connection_profiles"?/, 'CREATE TABLE connection_profiles_v28')};
        INSERT INTO connection_profiles_v28 SELECT * FROM connection_profiles;
        DROP TABLE connection_profiles;
        ALTER TABLE connection_profiles_v28 RENAME TO connection_profiles;
        DROP TABLE management_requests;
        DELETE FROM schema_migrations WHERE version = 29;
        PRAGMA user_version = 28;
      `);
      for (const index of indexes) legacy.exec(index.sql);
      legacy.exec(`
        INSERT INTO tags(id, name) VALUES ('tag-1', 'windows');
        INSERT INTO connection_tags(connection_id, tag_id) VALUES ('${rdp.id}', 'tag-1');
      `);
      expect(() =>
        legacy.exec(`
          INSERT INTO connection_profiles(id, kind, name, native_config_json)
          VALUES ('too-early', 'gnmi', 'x', '{}')
        `),
      ).toThrow(/CHECK/);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    expect(database.appliedMigrations().at(-1)).toEqual({
      version: 40,
      name: 'host-source-control',
    });
    expect(database.savedHostProfile(rdp.id)).toMatchObject({ name: 'Build server', metadata: { group: 'Lab' } });
    const gnmi = database.saveSavedHostProfile({
      name: 'leaf1',
      profile: { kind: 'gnmi', host: 'leaf1', port: 57400, username: 'admin', tls: 'skip-verify', caFile: '/lab/ca.pem' },
    });
    const netconf = database.saveSavedHostProfile({
      name: 'leaf1',
      profile: { kind: 'netconf', host: 'leaf1', port: 830, sshGateway: { target: 'bastion' } },
    });
    expect(database.savedHostProfile(gnmi.id)?.profile).toMatchObject({ kind: 'gnmi', tls: 'skip-verify', caFile: '/lab/ca.pem' });
    expect(database.savedHostProfile(netconf.id)?.profile).toMatchObject({ kind: 'netconf', sshGateway: { target: 'bastion' } });

    const own = database.saveManagementRequest({
      protocol: 'gnmi',
      profileId: gnmi.id,
      name: 'Counters',
      request: { operation: 'subscribe', paths: ['/interface[name=*]/statistics'] },
    });
    database.saveManagementRequest({ protocol: 'gnmi', name: 'System', request: { operation: 'get', paths: ['/system'] } });
    database.saveManagementRequest({ protocol: 'netconf', name: 'Running', request: { operation: 'get-config' } });
    expect(database.listManagementRequests('gnmi', gnmi.id).map((request) => request.name)).toEqual(['Counters', 'System']);
    expect(database.listManagementRequests('gnmi').map((request) => request.name)).toEqual(['System']);
    // A backup reads them all at once, whatever host or protocol they belong to.
    expect(database.listAllManagementRequests().map((request) => request.name)).toEqual([
      'Counters',
      'System',
      'Running',
    ]);
    expect(database.saveManagementRequest({ ...own, name: 'Interface counters' }).name).toBe('Interface counters');
    expect(() =>
      database!.saveManagementRequest({ protocol: 'gnmi', name: 'Leaky', request: { password: 'secret' } }),
    ).toThrow();
    // A deleted host takes its own requests along, not the shared ones.
    expect(database.deleteSavedHostProfile(gnmi.id)).toBe(true);
    expect(database.listManagementRequests('gnmi', gnmi.id).map((request) => request.name)).toEqual(['System']);
    database.close();
    database = undefined;

    const check = new DatabaseSync(filename);
    try {
      expect(check.prepare('SELECT connection_id, tag_id FROM connection_tags').all()).toEqual([
        { connection_id: rdp.id, tag_id: 'tag-1' },
      ]);
      expect(check.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      check.close();
    }
  });

  it('preserves version 19 disable-SFTP records when adding console compatibility', () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v19-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    database.updateOpenSshMetadata('legacy', { disableSftp: true });
    database.close();
    database = undefined;

    const legacy = new DatabaseSync(filename);
    try {
      legacy.exec(`
        DELETE FROM schema_migrations WHERE version = 20;
        ALTER TABLE connection_profiles DROP COLUMN console_compatibility;
        PRAGMA user_version = 19;
      `);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    expect(database.openSshMetadata(['legacy']).get('legacy')).toMatchObject({
      disableSftp: true,
    });
    expect(database.openSshMetadata(['legacy']).get('legacy')).not.toHaveProperty(
      'consoleCompatibility',
    );
    expect(database.sftpDisabledForAlias('legacy')).toBe(true);
    expect(database.consoleCompatibilityForAlias('legacy')).toBe(false);
  });

  it('keeps version 29 hosts, with prompt waiting off, when adding its column', () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v29-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    database.updateOpenSshMetadata('legacy', { group: 'Core', pasteLineDelayMs: 250 });
    const telnet = database.saveSavedHostProfile({
      name: 'Core switch',
      profile: { kind: 'telnet', host: 'switch.lab', port: 23 },
    });
    database.close();
    database = undefined;

    const legacy = new DatabaseSync(filename);
    try {
      legacy.exec(`
        DELETE FROM schema_migrations WHERE version = 30;
        ALTER TABLE connection_profiles DROP COLUMN paste_prompt_wait_json;
        PRAGMA user_version = 29;
      `);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    const metadata = database.openSshMetadata(['legacy']).get('legacy');
    expect(metadata).toMatchObject({ group: 'Core', pasteLineDelayMs: 250 });
    expect(metadata?.pastePromptWait).toBeUndefined();
    expect(database.savedHostProfile(telnet.id)?.metadata.pastePromptWait).toBeUndefined();
  });

  it('keeps version 30 hosts, with anti-idle off, when adding the anti-idle column', () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v30-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    database.updateOpenSshMetadata('legacy', { group: 'Core', pasteLineDelayMs: 250 });
    const telnet = database.saveSavedHostProfile({
      name: 'Core switch',
      profile: { kind: 'telnet', host: 'switch.lab', port: 23 },
    });
    database.close();
    database = undefined;

    const legacy = new DatabaseSync(filename);
    try {
      legacy.exec(`
        DELETE FROM schema_migrations WHERE version = 31;
        ALTER TABLE connection_profiles DROP COLUMN anti_idle_json;
        PRAGMA user_version = 30;
      `);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    const metadata = database.openSshMetadata(['legacy']).get('legacy');
    expect(metadata).toMatchObject({ group: 'Core', pasteLineDelayMs: 250 });
    expect(metadata?.antiIdle).toBeUndefined();
    expect(database.savedHostProfile(telnet.id)?.metadata.antiIdle).toBeUndefined();
    expect(database.hostAntiIdle({ profileId: telnet.id })).toBeUndefined();
  });

  it("keeps version 29 hosts, with xterm.js's keys and no echo, when adding input modes", () => {
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'muxus-v29-migration-'));
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    database.updateOpenSshMetadata('legacy', { group: 'Core', pasteLineDelayMs: 250 });
    const telnet = database.saveSavedHostProfile({
      name: 'Core switch',
      profile: { kind: 'telnet', host: 'switch.lab', port: 23 },
    });
    database.close();
    database = undefined;

    const legacy = new DatabaseSync(filename);
    try {
      legacy.exec(`
        DELETE FROM schema_migrations WHERE version >= 30;
        DROP TABLE scripts;
        DROP TABLE password_manager_sources;
        DROP TABLE shared_session_sources;
        ALTER TABLE connection_profiles DROP COLUMN source_control;
        ALTER TABLE connection_profiles DROP COLUMN shared_source_id;
        ALTER TABLE connection_profiles DROP COLUMN shared_entry_json;
        ALTER TABLE connection_profiles DROP COLUMN password_ref_json;
        ALTER TABLE connection_profiles DROP COLUMN proxy_jump_fallbacks_json;
        ALTER TABLE connection_profiles DROP COLUMN discover_environments;
        ALTER TABLE connection_profiles DROP COLUMN system_openssh;
        ALTER TABLE connection_profiles DROP COLUMN paste_prompt_wait_json;
        ALTER TABLE connection_profiles DROP COLUMN anti_idle_json;
        ALTER TABLE connection_profiles DROP COLUMN backspace_key;
        ALTER TABLE connection_profiles DROP COLUMN enter_key;
        ALTER TABLE connection_profiles DROP COLUMN implicit_cr;
        ALTER TABLE connection_profiles DROP COLUMN local_echo;
        PRAGMA user_version = 29;
      `);
    } finally {
      legacy.close();
    }

    database = new MuxusDatabase(filename);
    expect(database.appliedMigrations().slice(-11)).toEqual([
      { version: 30, name: 'host-paste-prompt-wait' },
      { version: 31, name: 'host-anti-idle' },
      { version: 32, name: 'host-terminal-input-modes' },
      { version: 33, name: 'host-environment-discovery' },
      { version: 34, name: 'host-jump-fallbacks' },
      { version: 35, name: 'scripts' },
      { version: 36, name: 'web-hosts' },
      { version: 37, name: 'host-system-openssh' },
      { version: 38, name: 'password-managers' },
      { version: 39, name: 'shared-sessions' },
      { version: 40, name: 'host-source-control' },
    ]);
    const metadata = database.openSshMetadata(['legacy']).get('legacy');
    expect(metadata).toMatchObject({ group: 'Core', pasteLineDelayMs: 250 });
    for (const host of [metadata, database.savedHostProfile(telnet.id)?.metadata]) {
      expect(host?.pastePromptWait).toBeUndefined();
      expect(host?.antiIdle).toBeUndefined();
      expect(host).not.toHaveProperty('backspaceKey');
      expect(host).not.toHaveProperty('enterKey');
      expect(host).not.toHaveProperty('implicitCr');
      expect(host).not.toHaveProperty('localEcho');
    }
    expect(database.hostInputKeys({ alias: 'legacy' })).toEqual({});
    expect(database.hostInputKeys({ profileId: telnet.id })).toEqual({});
    expect(database.hostAntiIdle({ profileId: telnet.id })).toBeUndefined();
    database.close();
    database = undefined;

    const upgraded = new DatabaseSync(filename);
    try {
      expect(
        upgraded
          .prepare(
            `SELECT paste_prompt_wait_json, anti_idle_json, backspace_key, enter_key, implicit_cr,
               local_echo
             FROM connection_profiles WHERE id = ?`,
          )
          .get(telnet.id),
      ).toEqual({
        paste_prompt_wait_json: null,
        anti_idle_json: null,
        backspace_key: null,
        enter_key: null,
        implicit_cr: 0,
        local_echo: 0,
      });
    } finally {
      upgraded.close();
    }
  });

  it("keeps a host's own environment discovery choice, and clears it back to Settings", () => {
    database = new MuxusDatabase(':memory:');
    database.updateOpenSshMetadata('lab', { group: 'Lab' });
    expect(database.openSshMetadata(['lab']).get('lab')).not.toHaveProperty('discoverEnvironments');
    database.updateOpenSshMetadata('lab', { discoverEnvironments: false });
    expect(database.openSshMetadata(['lab']).get('lab')).toMatchObject({ discoverEnvironments: false });
    database.updateOpenSshMetadata('lab', { color: '#00ff00' });
    expect(database.openSshMetadata(['lab']).get('lab')).toMatchObject({ discoverEnvironments: false });
    database.updateOpenSshMetadata('lab', { discoverEnvironments: null });
    expect(database.openSshMetadata(['lab']).get('lab')).not.toHaveProperty('discoverEnvironments');

    const saved = database.saveSavedHostProfile({
      name: 'Hypervisor',
      profile: { kind: 'ssh', target: 'hv.lab', useConfig: false, user: 'root' },
    });
    database.updateSavedHostMetadata(saved.id, { discoverEnvironments: true });
    expect(database.savedHostProfile(saved.id)?.metadata).toMatchObject({ discoverEnvironments: true });
  });

  it('upgrades the draft version 13 vault without deleting credentials', () => {
    temporaryDirectory = mkdtempSync(
      path.join(os.tmpdir(), 'muxus-v13-migration-'),
    );
    const filename = path.join(temporaryDirectory, 'muxus.sqlite3');
    database = new MuxusDatabase(filename);
    database.upsertEncryptedCredential({
      provider: 'muxus-master-vault',
      service: 'muxus/ssh-password/v1',
      account: 'legacy-account',
      label: 'legacy credential',
      formatVersion: 1,
      nonce: Buffer.alloc(12, 1),
      ciphertext: Buffer.from('legacy-ciphertext'),
      authTag: Buffer.alloc(16, 2),
    });
    database.close();
    database = undefined;

    const draft = new DatabaseSync(filename);
    try {
      draft.exec(`
        DELETE FROM schema_migrations WHERE version IN (13, 14, 15, 16);
        UPDATE schema_migrations
        SET name = 'master-password-vault'
        WHERE version = 12;
        DROP TABLE password_vault_key_cleanup;
        DROP TABLE password_vault;
        CREATE TABLE password_vault (
          singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
          format_version INTEGER NOT NULL CHECK(format_version = 2),
          kdf_algorithm TEXT NOT NULL CHECK(kdf_algorithm = 'scrypt'),
          kdf_salt BLOB NOT NULL CHECK(length(kdf_salt) = 16),
          kdf_cost INTEGER NOT NULL CHECK(kdf_cost BETWEEN 1024 AND 1048576),
          kdf_block_size INTEGER NOT NULL CHECK(kdf_block_size BETWEEN 1 AND 32),
          kdf_parallelism INTEGER NOT NULL CHECK(kdf_parallelism BETWEEN 1 AND 16),
          master_key_nonce BLOB NOT NULL CHECK(length(master_key_nonce) = 12),
          master_key_ciphertext BLOB NOT NULL CHECK(length(master_key_ciphertext) = 32),
          master_key_tag BLOB NOT NULL CHECK(length(master_key_tag) = 16),
          device_key_nonce BLOB NOT NULL CHECK(length(device_key_nonce) = 12),
          device_key_ciphertext BLOB NOT NULL CHECK(length(device_key_ciphertext) = 32),
          device_key_tag BLOB NOT NULL CHECK(length(device_key_tag) = 16),
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) STRICT;
        INSERT INTO schema_migrations(version, name)
        VALUES (13, 'automatic-password-vault');
        PRAGMA user_version = 13;
      `);
      draft
        .prepare(`
          INSERT INTO password_vault(
            singleton, format_version, kdf_algorithm, kdf_salt,
            kdf_cost, kdf_block_size, kdf_parallelism,
            master_key_nonce, master_key_ciphertext, master_key_tag,
            device_key_nonce, device_key_ciphertext, device_key_tag
          ) VALUES (1, 2, 'scrypt', ?, 1024, 8, 1, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          Buffer.alloc(16, 3),
          Buffer.alloc(12, 4),
          Buffer.alloc(32, 5),
          Buffer.alloc(16, 6),
          Buffer.alloc(12, 7),
          Buffer.alloc(32, 8),
          Buffer.alloc(16, 9),
        );
    } finally {
      draft.close();
    }

    database = new MuxusDatabase(filename);
    expect(database.appliedMigrations().at(-1)).toEqual({
      version: 40,
      name: 'host-source-control',
    });
    expect(database.passwordVaultConfig()).toMatchObject({
      formatVersion: 2,
      unlockPolicy: 'startup',
    });
    expect(database.passwordVaultConfig()!.vaultId).toHaveLength(21);
    expect(database.passwordVaultConfig()!.keyCheck).toBeUndefined();
    expect(
      database.listEncryptedCredentials(
        'muxus-master-vault',
        'muxus/ssh-password/v1',
      ),
    ).toHaveLength(1);
  });
});
