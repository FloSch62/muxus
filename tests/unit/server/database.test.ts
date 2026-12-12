import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MuxusDatabase,
  WorkspaceLockedError,
  assertSecretFree,
} from '../../../server/src/persistence/database.js';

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

describe('terminal scrollback snapshots', () => {
  const layoutWith = (tabId: string) => ({
    version: 1,
    root: {
      id: 'pane-1',
      type: 'pane',
      tabs: [
        {
          id: tabId,
          kind: 'terminal',
          title: 'Router',
          profile: { kind: 'ssh', target: 'router' },
          offerReconnect: true,
        },
      ],
    },
  });

  it('stores and replaces one snapshot per tab', () => {
    database = new MuxusDatabase(':memory:');
    database.saveTerminalSnapshot('tab-1', 'first');
    expect(database.terminalSnapshot('tab-1')).toMatchObject({ formatVersion: 1 });

    database.saveTerminalSnapshot('tab-1', 'second', 2);
    expect(database.terminalSnapshot('tab-1')).toMatchObject({
      tabId: 'tab-1',
      data: 'second',
      formatVersion: 2,
    });
    expect(database.terminalSnapshot('tab-2')).toBeUndefined();
  });

  it('prunes snapshots no stored workspace references', () => {
    database = new MuxusDatabase(':memory:');
    database.saveWorkspace({ name: 'Ops', layout: layoutWith('kept-tab') });
    database.saveTerminalSnapshot('kept-tab', 'kept');
    database.saveTerminalSnapshot('orphan-tab', 'orphan');

    expect(database.pruneTerminalSnapshots(0)).toBe(1);
    expect(database.terminalSnapshot('kept-tab')).toBeDefined();
    expect(database.terminalSnapshot('orphan-tab')).toBeUndefined();
  });

  it('spares fresh snapshots that may precede their first layout autosave', () => {
    database = new MuxusDatabase(':memory:');
    database.saveTerminalSnapshot('brand-new-tab', 'early output');

    expect(database.pruneTerminalSnapshots()).toBe(0);
    expect(database.terminalSnapshot('brand-new-tab')).toBeDefined();
  });
});

describe('persistent session history', () => {
  it('inherits safe defaults and supports per-host logging policy overrides', () => {
    database = new MuxusDatabase(':memory:');

    expect(database.sessionLoggingPolicy('ssh:production')).toMatchObject({
      enabled: false,
      captureInput: false,
      maxPartBytes: 5 * 1024 * 1024,
      maxParts: 10,
      overridden: false,
    });

    database.saveSessionLoggingPolicy('*', {
      enabled: true,
      captureInput: false,
      maxPartBytes: 1024 * 1024,
      maxParts: 4,
    });
    database.saveSessionLoggingPolicy('ssh:production', {
      enabled: false,
      captureInput: true,
      maxPartBytes: 2 * 1024 * 1024,
      maxParts: 2,
    });

    expect(database.sessionLoggingPolicy('ssh:production')).toMatchObject({
      enabled: false,
      captureInput: true,
      maxPartBytes: 2 * 1024 * 1024,
      maxParts: 2,
      overridden: true,
    });
    expect(database.sessionLoggingPolicy('ssh:staging')).toMatchObject({
      maxPartBytes: 1024 * 1024,
      maxParts: 4,
      overridden: false,
    });
    expect(database.deleteSessionLoggingPolicy('ssh:production')).toBe(true);
    expect(database.sessionLoggingPolicy('ssh:production')).toMatchObject({
      maxParts: 4,
      overridden: false,
    });
  });

  it('inherits writing log files and validates the log file settings', () => {
    database = new MuxusDatabase(':memory:');
    database.saveSessionLoggingPolicy('*', {
      enabled: false,
      captureInput: false,
      maxPartBytes: 1024 * 1024,
      maxParts: 4,
      logToFile: true,
    });
    expect(database.sessionLoggingPolicy('serial:/dev/ttyUSB0')).toMatchObject({
      enabled: false,
      logToFile: true,
      overridden: false,
    });

    expect(
      database.saveSessionLogFileSettings({
        directory: ' /srv/logs ',
        filenamePattern: ' {kind}/{host}_{date}.log ',
        timestamps: true,
      }),
    ).toEqual({
      directory: '/srv/logs',
      filenamePattern: '{kind}/{host}_{date}.log',
      timestamps: true,
    });
    expect(() =>
      database!.saveSessionLogFileSettings({
        directory: 'relative/logs',
        filenamePattern: '{host}.log',
        timestamps: false,
      }),
    ).toThrow(/absolute/);
    expect(() =>
      database!.saveSessionLogFileSettings({
        filenamePattern: '../{host}.log',
        timestamps: false,
      }),
    ).toThrow(/needs a name/);
  });

});

describe('saved tunnels', () => {
  it('round-trips create, update and delete', () => {
    database = new MuxusDatabase(':memory:');

    const created = database.saveTunnel({ name: 'DB', target: 'web', type: 'local', bindPort: 5432, targetHost: 'localhost', targetPort: 5432 });
    expect(created).toMatchObject({ name: 'DB', target: 'web', type: 'local', bindPort: 5432, targetHost: 'localhost', targetPort: 5432 });

    const updated = database.saveTunnel({ id: created.id, target: 'web', type: 'dynamic', bindPort: 1080 });
    expect(updated).toMatchObject({ id: created.id, name: undefined, type: 'dynamic', bindPort: 1080, targetHost: undefined, targetPort: undefined });
    expect(database.listTunnels()).toHaveLength(1);

    expect(database.deleteTunnel(created.id)).toBe(true);
    expect(database.listTunnels()).toHaveLength(0);
  });

  it('keeps autostart and auto-reconnect off unless they are switched on', () => {
    database = new MuxusDatabase(':memory:');
    const rule = { target: 'web', type: 'dynamic', bindPort: 1080 } as const;

    const created = database.saveTunnel(rule);
    expect(created).toMatchObject({ autoStart: false, autoReconnect: false });

    const started = database.saveTunnel({ ...rule, id: created.id, autoStart: true });
    expect(started).toMatchObject({ autoStart: true, autoReconnect: false });
    const enabled = database.saveTunnel({ ...rule, id: created.id, autoStart: true, autoReconnect: true });
    expect(enabled).toMatchObject({ autoStart: true, autoReconnect: true });
    expect(database.tunnel(created.id)).toEqual(enabled);
    expect(database.listTunnels()).toEqual([enabled]);

    // An update without the flags (an older backup, "Save as tunnel") switches them off.
    expect(database.saveTunnel({ ...rule, id: created.id })).toMatchObject({ autoStart: false, autoReconnect: false });
    expect(database.tunnel('missing')).toBeUndefined();
  });

  it('rejects local/remote rules without a tunnel target', () => {
    const db = new MuxusDatabase(':memory:');
    database = db;
    expect(() => db.saveTunnel({ target: 'web', type: 'local', bindPort: 8080 })).toThrow(/targetHost/);
  });

  it('persists a tunnel-owned SSH profile without credentials', () => {
    database = new MuxusDatabase(':memory:');
    const created = database.saveTunnel({
      name: 'Private database',
      target: 'db.internal',
      sshOptions: {
        user: 'deploy',
        port: 2222,
        identityFiles: ['~/.ssh/work_ed25519'],
        identitiesOnly: true,
        proxyJump: ['bastion', 'ops@relay.example.com:2200'],
      },
      type: 'local',
      bindPort: 5432,
      targetHost: 'localhost',
      targetPort: 5432,
    });

    expect(created.sshOptions).toEqual({
      user: 'deploy',
      port: 2222,
      identityFiles: ['~/.ssh/work_ed25519'],
      identitiesOnly: true,
      proxyJump: ['bastion', 'ops@relay.example.com:2200'],
    });

    const switchedToHost = database.saveTunnel({
      id: created.id,
      target: 'database-config-alias',
      type: 'dynamic',
      bindPort: 1080,
    });
    expect(switchedToHost.sshOptions).toBeUndefined();
  });
});

describe('hybrid OpenSSH metadata', () => {
  it('stores Muxus metadata without copying connection details', () => {
    database = new MuxusDatabase(':memory:');

    const organized = database.updateOpenSshMetadata('production', {
      displayName: 'Production',
      group: 'Work',
      color: '#3b82f6',
      terminalScheme: 'nord',
      terminalFontColor: '#f8f8f2',
      terminalBackgroundColor: '#282a36',
      disableSftp: true,
      consoleCompatibility: true,
      keywordHighlights: {
        inheritGlobal: true,
        rules: [
          {
            id: 'host-error',
            keyword: 'ERROR',
            foreground: '#ffffff',
            background: '#b91c1c',
            caseSensitive: false,
            wholeWord: true,
          },
        ],
      },
    });
    const connected = database.recordOpenSshConnection('production');

    expect(connected).toMatchObject({
      profileId: organized.profileId,
      displayName: 'Production',
      group: 'Work',
      color: '#3b82f6',
      terminalScheme: 'nord',
      terminalFontColor: '#f8f8f2',
      terminalBackgroundColor: '#282a36',
      disableSftp: true,
      consoleCompatibility: true,
      keywordHighlights: {
        inheritGlobal: true,
        rules: [expect.objectContaining({ keyword: 'ERROR' })],
      },
      connectCount: 1,
    });
    expect(database.openSshMetadata(['production']).get('production')).toEqual(connected);
    expect(database.sftpDisabledForAlias('production')).toBe(true);
    expect(database.sftpDisabledForAlias('missing')).toBe(false);
    expect(database.consoleCompatibilityForAlias('production')).toBe(true);
    expect(database.consoleCompatibilityForAlias('missing')).toBe(false);

    database.updateOpenSshMetadata('production', { consoleCompatibility: false });
    expect(database.consoleCompatibilityForAlias('production')).toBe(false);

    expect(database.systemOpenSshForAlias('production')).toBe(false);
    database.updateOpenSshMetadata('production', { systemOpenSsh: true });
    expect(database.systemOpenSshForAlias('production')).toBe(true);
    expect(database.openSshMetadata(['production']).get('production')?.systemOpenSsh).toBe(true);
    database.updateOpenSshMetadata('production', { systemOpenSsh: false });
    expect(database.systemOpenSshForAlias('production')).toBe(false);
    expect(database.sftpDisabledForAlias('production')).toBe(true);

    database.updateOpenSshMetadata('production', { disableSftp: false });
    expect(database.sftpDisabledForAlias('production')).toBe(false);

    database.updateOpenSshMetadata('production', {
      terminalScheme: null,
      terminalFontColor: null,
      terminalBackgroundColor: null,
    });
    expect(database.openSshMetadata(['production']).get('production')).toMatchObject({
      terminalScheme: undefined,
      terminalFontColor: undefined,
      terminalBackgroundColor: undefined,
    });
  });

  it('stores and clears the command button group of OpenSSH and saved hosts', () => {
    database = new MuxusDatabase(':memory:');
    const serial = database.saveSavedHostProfile({
      name: 'Rack console',
      profile: {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 9_600,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      },
    });

    expect(
      database.updateOpenSshMetadata('core-01', { commandButtonGroup: 'command-group-juniper' }),
    ).toMatchObject({ commandButtonGroup: 'command-group-juniper' });
    expect(
      database.updateSavedHostMetadata(serial.id, { commandButtonGroup: 'command-group-huawei' })
        .metadata,
    ).toMatchObject({ commandButtonGroup: 'command-group-huawei' });

    // Other metadata edits leave the group alone; null clears it.
    database.updateOpenSshMetadata('core-01', { color: '#ef4444' });
    expect(database.openSshMetadata(['core-01']).get('core-01')).toMatchObject({
      color: '#ef4444',
      commandButtonGroup: 'command-group-juniper',
    });
    database.updateOpenSshMetadata('core-01', { commandButtonGroup: null });
    database.updateSavedHostMetadata(serial.id, { commandButtonGroup: null });
    expect(database.openSshMetadata(['core-01']).get('core-01')?.commandButtonGroup).toBeUndefined();
    expect(database.savedHostProfile(serial.id)?.metadata.commandButtonGroup).toBeUndefined();
  });

  it('stores and clears the paste delays of OpenSSH and saved hosts', () => {
    database = new MuxusDatabase(':memory:');
    const telnet = database.saveSavedHostProfile({
      name: 'Core switch',
      profile: { kind: 'telnet', host: 'switch.lab', port: 23 },
    });

    expect(
      database.updateOpenSshMetadata('core-01', { pasteLineDelayMs: 250, pasteCharDelayMs: 0 }),
    ).toMatchObject({ pasteLineDelayMs: 250, pasteCharDelayMs: 0 });
    expect(
      database.updateSavedHostMetadata(telnet.id, { pasteCharDelayMs: 5 }).metadata,
    ).toMatchObject({ pasteCharDelayMs: 5 });
    expect(database.savedHostProfile(telnet.id)?.metadata.pasteLineDelayMs).toBeUndefined();

    // Other metadata edits leave the delays alone; null follows the settings again.
    database.updateOpenSshMetadata('core-01', { color: '#ef4444' });
    expect(database.openSshMetadata(['core-01']).get('core-01')).toMatchObject({
      pasteLineDelayMs: 250,
      pasteCharDelayMs: 0,
    });
    database.updateOpenSshMetadata('core-01', { pasteLineDelayMs: null, pasteCharDelayMs: null });
    database.updateSavedHostMetadata(telnet.id, { pasteCharDelayMs: null });
    const cleared = database.openSshMetadata(['core-01']).get('core-01');
    expect(cleared?.pasteLineDelayMs).toBeUndefined();
    expect(cleared?.pasteCharDelayMs).toBeUndefined();
    expect(database.savedHostProfile(telnet.id)?.metadata.pasteCharDelayMs).toBeUndefined();
  });

  it('stores and clears prompt waiting of OpenSSH and saved hosts', () => {
    database = new MuxusDatabase(':memory:');
    const serial = database.saveSavedHostProfile({
      name: 'Rack console',
      profile: {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 9_600,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      },
    });
    const own = { promptPattern: '[>#\\]]\\s*$', timeoutMs: 20_000 };

    // Empty is on with every default.
    expect(database.updateOpenSshMetadata('core-01', { pastePromptWait: {} })).toMatchObject({
      pastePromptWait: {},
    });
    expect(
      database.updateSavedHostMetadata(serial.id, { pastePromptWait: own }).metadata.pastePromptWait,
    ).toEqual(own);

    // Other metadata edits leave it alone; null turns it off.
    database.updateSavedHostMetadata(serial.id, { color: '#ef4444' });
    expect(database.savedHostProfile(serial.id)?.metadata.pastePromptWait).toEqual(own);
    database.updateOpenSshMetadata('core-01', { pastePromptWait: null });
    database.updateSavedHostMetadata(serial.id, { pastePromptWait: null });
    expect(database.openSshMetadata(['core-01']).get('core-01')?.pastePromptWait).toBeUndefined();
    expect(database.savedHostProfile(serial.id)?.metadata.pastePromptWait).toBeUndefined();
  });

  it('stores, looks up and clears the anti-idle setting of OpenSSH and saved hosts', () => {
    database = new MuxusDatabase(':memory:');
    const serial = database.saveSavedHostProfile({
      name: 'Rack console',
      profile: {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 9_600,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      },
    });
    const space = { intervalSeconds: 240, text: ' ', enter: false };
    const enter = { intervalSeconds: 60, text: '', enter: true };

    expect(database.updateOpenSshMetadata('core-01', { antiIdle: space })).toMatchObject({
      antiIdle: space,
    });
    expect(database.updateSavedHostMetadata(serial.id, { antiIdle: enter }).metadata).toMatchObject({
      antiIdle: enter,
    });
    expect(database.hostAntiIdle({ alias: 'core-01' })).toEqual(space);
    expect(database.hostAntiIdle({ profileId: serial.id })).toEqual(enter);
    expect(database.hostAntiIdle({ alias: 'unknown' })).toBeUndefined();

    // Other metadata edits leave it alone; null turns it off.
    database.updateOpenSshMetadata('core-01', { color: '#ef4444' });
    expect(database.openSshMetadata(['core-01']).get('core-01')?.antiIdle).toEqual(space);
    database.updateOpenSshMetadata('core-01', { antiIdle: null });
    database.updateSavedHostMetadata(serial.id, { antiIdle: null });
    expect(database.openSshMetadata(['core-01']).get('core-01')?.antiIdle).toBeUndefined();
    expect(database.savedHostProfile(serial.id)?.metadata.antiIdle).toBeUndefined();
    expect(database.hostAntiIdle({ profileId: serial.id })).toBeUndefined();
  });

  it('stores, looks up and clears the input modes of OpenSSH and saved hosts', () => {
    database = new MuxusDatabase(':memory:');
    const serial = database.saveSavedHostProfile({
      name: 'Rack console',
      profile: {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 9_600,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      },
    });
    const modes = { backspaceKey: 'ctrl-h', enterKey: 'crlf', implicitCr: true, localEcho: true } as const;

    expect(database.updateOpenSshMetadata('core-01', modes)).toMatchObject(modes);
    expect(
      database.updateSavedHostMetadata(serial.id, { enterKey: 'lf', localEcho: true }).metadata,
    ).toMatchObject({ enterKey: 'lf', localEcho: true });
    expect(database.savedHostProfile(serial.id)?.metadata).not.toHaveProperty('backspaceKey');
    expect(database.hostInputKeys({ alias: 'core-01' })).toEqual({
      backspaceKey: 'ctrl-h',
      enterKey: 'crlf',
    });
    expect(database.hostInputKeys({ profileId: serial.id })).toEqual({ enterKey: 'lf' });
    expect(database.hostInputKeys({ alias: 'unknown' })).toEqual({});

    // Other metadata edits leave them alone; null goes back to xterm.js's keys and no echo.
    database.updateOpenSshMetadata('core-01', { color: '#ef4444' });
    expect(database.openSshMetadata(['core-01']).get('core-01')).toMatchObject(modes);
    database.updateOpenSshMetadata('core-01', {
      backspaceKey: null,
      enterKey: null,
      implicitCr: null,
      localEcho: null,
    });
    database.updateSavedHostMetadata(serial.id, { enterKey: null, localEcho: false });
    for (const host of [
      database.openSshMetadata(['core-01']).get('core-01'),
      database.savedHostProfile(serial.id)?.metadata,
    ]) {
      expect(host).not.toHaveProperty('backspaceKey');
      expect(host).not.toHaveProperty('enterKey');
      expect(host).not.toHaveProperty('implicitCr');
      expect(host).not.toHaveProperty('localEcho');
    }
    expect(database.hostInputKeys({ alias: 'core-01' })).toEqual({});
    expect(database.hostInputKeys({ profileId: serial.id })).toEqual({});
  });

  it('moves hosts between case-insensitive groups and can clear organization', () => {
    database = new MuxusDatabase(':memory:');

    database.updateOpenSshMetadata('one', { group: 'Production', color: '#ef4444' });
    const grouped = database.updateOpenSshMetadata('two', { group: 'production' });
    const cleared = database.updateOpenSshMetadata('one', { group: null, color: null });

    // One group, not two — but the latest spelling wins, so renaming a sidebar
    // folder to fix its capitalization actually takes effect.
    expect(grouped).toMatchObject({ group: 'production' });
    expect(cleared.group).toBeUndefined();
    expect(cleared.color).toBeUndefined();
  });

  it('applies a case-only group rename to every host already in it', () => {
    database = new MuxusDatabase(':memory:');

    database.updateOpenSshMetadata('one', { group: 'prod' });
    database.updateOpenSshMetadata('two', { group: 'prod' });
    database.updateOpenSshMetadata('one', { group: 'Prod' });

    const metadata = database.openSshMetadata(['one', 'two']);
    expect(metadata.get('one')).toMatchObject({ group: 'Prod' });
    expect(metadata.get('two')).toMatchObject({ group: 'Prod' });
  });

  it('reads the metadata of every OpenSSH host when no aliases are given', () => {
    database = new MuxusDatabase(':memory:');
    database.updateOpenSshMetadata('web', { group: 'Prod', color: '#d32f2f' });
    database.updateOpenSshMetadata('db', { group: 'Prod/EU' });
    database.saveSavedHostProfile({
      name: 'Core router',
      profile: { kind: 'telnet', host: 'router.example.test', port: 23 },
    });

    const metadata = database.openSshMetadata();
    expect([...metadata.keys()].sort()).toEqual(['db', 'web']);
    expect(metadata.get('web')).toMatchObject({ group: 'Prod', color: '#d32f2f' });
    expect(metadata.get('db')).toMatchObject({ group: 'Prod/EU' });
  });

  it('preserves the stable profile ID when an OpenSSH alias is renamed', () => {
    database = new MuxusDatabase(':memory:');
    const before = database.updateOpenSshMetadata('old-alias', { group: 'Work' });
    database.recordOpenSshConnection('old-alias');
    database.saveSessionLoggingPolicy('ssh:old-alias', {
      enabled: true,
      captureInput: false,
      maxPartBytes: 2 * 1024 * 1024,
      maxParts: 3,
    });
    database.renameOpenSshAlias('old-alias', 'new-alias');

    expect(database.openSshMetadata(['old-alias']).size).toBe(0);
    expect(database.openSshMetadata(['new-alias']).get('new-alias')).toMatchObject({
      profileId: before.profileId,
      group: 'Work',
      connectCount: 1,
    });
    expect(database.sessionLoggingPolicy('ssh:old-alias').overridden).toBe(false);
    expect(database.sessionLoggingPolicy('ssh:new-alias')).toMatchObject({
      enabled: true,
      maxPartBytes: 2 * 1024 * 1024,
      maxParts: 3,
      overridden: true,
    });
  });

  it('persists one drag order across OpenSSH hosts and saved Telnet/serial hosts', () => {
    database = new MuxusDatabase(':memory:');
    const saved = database.saveSavedHostProfile({
      name: 'Core router',
      profile: { kind: 'telnet', host: 'router.example.test', port: 23 },
    });

    database.reorderManagedHosts([
      { kind: 'ssh', alias: 'gamma' },
      { kind: 'profile', id: saved.id },
      { kind: 'ssh', alias: 'alpha' },
    ]);

    expect([...database.openSshMetadata(['alpha', 'gamma'])]).toEqual([
      ['alpha', expect.objectContaining({ sortOrder: 2 })],
      ['gamma', expect.objectContaining({ sortOrder: 0 })],
    ]);
    expect(database.savedHostProfile(saved.id)?.metadata.sortOrder).toBe(1);

    expect(() =>
      database!.reorderManagedHosts([
        { kind: 'ssh', alias: 'alpha' },
        { kind: 'ssh', alias: 'alpha' },
      ]),
    ).toThrow(/duplicate/);
    expect(() =>
      database!.reorderManagedHosts([{ kind: 'profile', id: 'missing' }]),
    ).toThrow(/not found/);
  });
});

describe('Muxus-owned saved hosts', () => {
  it('round-trips a self-contained SSH profile without an OpenSSH alias', () => {
    database = new MuxusDatabase(':memory:');
    const created = database.saveSavedHostProfile({
      id: 'muxus-ssh-router',
      name: 'Core router',
      profile: {
        kind: 'ssh',
        target: 'router.example.test',
        useConfig: false,
        user: 'admin',
        port: 2222,
        passwordOnly: true,
      },
    });

    expect(created).toMatchObject({
      id: 'muxus-ssh-router',
      kind: 'ssh',
      name: 'Core router',
      profile: {
        kind: 'ssh',
        profileId: 'muxus-ssh-router',
        target: 'router.example.test',
        useConfig: false,
        user: 'admin',
        port: 2222,
        passwordOnly: true,
      },
    });
    expect(database.listSavedHostProfiles()).toHaveLength(1);
    expect(() =>
      database!.saveSavedHostProfile({
        name: 'Config-dependent profile',
        profile: { kind: 'ssh', target: 'router-alias' },
      }),
    ).toThrow(/useConfig/);
  });

  it('upserts supplied import IDs without crossing connection-kind ownership', () => {
    database = new MuxusDatabase(':memory:');
    const created = database.saveSavedHostProfile({
      id: 'securecrt-serial-console',
      name: 'Imported console',
      profile: {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      },
    });
    expect(created.id).toBe('securecrt-serial-console');

    const localId = database.createNativeConnection({
      kind: 'local',
      name: 'Local shell',
      config: {},
    });
    expect(() =>
      database!.saveSavedHostProfile({
        id: localId,
        name: 'Wrong owner',
        profile: { kind: 'telnet', host: 'example.test', port: 23 },
      }),
    ).toThrow(/different connection type/);
  });

  it('round-trips connection settings, organization, recent use, updates, and deletion', () => {
    database = new MuxusDatabase(':memory:');

    const created = database.saveSavedHostProfile({
      name: 'Rack console',
      profile: {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 115_200,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'hardware',
      },
    });
    const organized = database.updateSavedHostMetadata(created.id, {
      displayName: 'Core rack console',
      group: 'Lab',
      color: '#3b82f6',
    });
    database.recordSavedHostConnection(created.id);

    expect(organized).toMatchObject({
      id: created.id,
      kind: 'serial',
      name: 'Core rack console',
      profile: {
        kind: 'serial',
        profileId: created.id,
        path: '/dev/ttyUSB0',
        baudRate: 115_200,
        flowControl: 'hardware',
      },
      metadata: {
        group: 'Lab',
        color: '#3b82f6',
      },
    });
    expect(database.savedHostProfile(created.id)?.metadata.connectCount).toBe(1);

    const updated = database.saveSavedHostProfile({
      id: created.id,
      name: 'Console server',
      profile: {
        kind: 'telnet',
        host: 'console.example.test',
        port: 2323,
      },
    });
    expect(updated).toMatchObject({
      id: created.id,
      kind: 'telnet',
      name: 'Console server',
      profile: {
        kind: 'telnet',
        profileId: created.id,
        host: 'console.example.test',
        port: 2323,
      },
      metadata: {
        group: 'Lab',
        color: '#3b82f6',
        connectCount: 1,
      },
    });
    expect(database.listSavedHostProfiles()).toEqual([updated]);
    database.saveSessionLoggingPolicy(`profile:${created.id}`, {
      enabled: true,
      captureInput: false,
      maxPartBytes: 1024 * 1024,
      maxParts: 2,
    });
    expect(database.deleteSavedHostProfile(created.id)).toBe(true);
    expect(database.listSavedHostProfiles()).toEqual([]);
    expect(database.sessionLoggingPolicy(`profile:${created.id}`).overridden).toBe(false);
  });

  it('rejects secrets in native host settings', () => {
    database = new MuxusDatabase(':memory:');

    expect(() =>
      database!.saveSavedHostProfile({
        name: 'Unsafe',
        profile: {
          kind: 'telnet',
          host: 'router.example.test',
          port: 23,
          password: 'do-not-save',
        } as never,
      }),
    ).toThrow(/password vault/);
  });
});

describe('credential and workspace safety', () => {
  it('rolls back a new credential reference when encryption fails', () => {
    database = new MuxusDatabase(':memory:');
    const input = {
      provider: 'muxus-master-vault',
      service: 'muxus/ssh-password/v1',
      account: 'failed-encryption',
      label: 'Failed encryption',
    };
    let rolledBackId = '';

    expect(() =>
      database!.upsertEncryptedCredentialAtomically(input, (ref) => {
        rolledBackId = ref.id;
        throw new Error('sealing failed');
      }),
    ).toThrow('sealing failed');

    const next = database.upsertCredentialRef(input);
    expect(next.id).not.toBe(rolledBackId);
  });

  it('stores only a credential reference alongside native profile data', () => {
    database = new MuxusDatabase(':memory:');
    const credential = database.upsertCredentialRef({
      provider: 'os-keychain',
      service: 'muxus/ssh',
      account: 'alice@example.com',
      label: 'Production SSH',
    });

    expect(() =>
      database!.createNativeConnection({
        kind: 'ssh',
        name: 'Production',
        config: { host: 'example.com', identityFile: '/home/alice/.ssh/id_ed25519' },
        credentialRefId: credential.id,
      }),
    ).not.toThrow();
  });

  it('rejects secrets anywhere in persisted profile or workspace JSON', () => {
    database = new MuxusDatabase(':memory:');
    expect(() => assertSecretFree({ nested: { password: 'hunter2' } })).toThrow(/password vault/);
    expect(() => assertSecretFree({ auth: { privateKeyPem: '-----BEGIN PRIVATE KEY-----' } })).toThrow(
      /password vault/,
    );
    expect(() => assertSecretFree({ auth: { api_token_value: 'secret' } })).toThrow(/password vault/);
    expect(() =>
      assertSecretFree({
        auth: {
          privateKeyPath: '/home/alice/.ssh/id_ed25519',
          passwordCredentialRefId: 'credential-1',
        },
      }),
    ).not.toThrow();
    expect(() => assertSecretFree({ passwordOnly: true })).not.toThrow();
    expect(() =>
      database!.createNativeConnection({
        kind: 'ssh',
        name: 'Unsafe',
        config: { auth: { passphrase: 'secret' } },
      }),
    ).toThrow(/password vault/);
    expect(() =>
      database!.saveWorkspace({
        name: 'Unsafe',
        layout: { pane: { token: 'secret' } },
      }),
    ).toThrow(/password vault/);
  });

  it('round-trips a secret-free recoverable workspace layout', () => {
    database = new MuxusDatabase(':memory:');
    const saved = database.saveWorkspace({
      name: 'Daily work',
      multiExecGroups: [
        { id: 'prod', name: 'Production', tabIds: ['tab-a', 'tab-b'] },
      ],
      layout: {
        version: 1,
        root: {
          type: 'split',
          direction: 'horizontal',
          ratio: 0.5,
          children: [
            { type: 'terminal', profileRef: 'profile-a', cwdHint: '/srv/app' },
            { type: 'sftp', profileRef: 'profile-a', path: '/var/log' },
          ],
        },
      },
    });

    expect(database.workspace(saved.id)).toEqual(saved);
    expect(saved).toMatchObject({
      isLocked: false,
      isStartup: false,
      multiExecGroups: [
        { id: 'prod', name: 'Production', tabIds: ['tab-a', 'tab-b'] },
      ],
    });
  });

  it('renames, opens, and selects exactly one startup workspace', () => {
    database = new MuxusDatabase(':memory:');
    const first = database.saveWorkspace({ name: 'First', layout: { version: 1, root: null } });
    const second = database.saveWorkspace({ name: 'Second', layout: { version: 1, root: null } });

    expect(database.renameWorkspace(first.id, 'Daily')).toMatchObject({ name: 'Daily' });
    expect(database.openWorkspace(first.id)?.lastOpenedAt).toBeDefined();
    expect(database.setStartupWorkspace(first.id)).toMatchObject({ id: first.id, isStartup: true });
    expect(database.setStartupWorkspace(second.id)).toMatchObject({ id: second.id, isStartup: true });
    expect(database.workspace(first.id)?.isStartup).toBe(false);
    expect(database.startupWorkspace()?.id).toBe(second.id);
    expect(database.listWorkspaceSummaries().filter((workspace) => workspace.isStartup)).toHaveLength(1);
    expect(database.setStartupWorkspace(null)).toBeUndefined();
    expect(database.startupWorkspace()).toBeUndefined();
  });

  it('locks and unlocks a workspace without changing its layout', () => {
    database = new MuxusDatabase(':memory:');
    const saved = database.saveWorkspace({
      name: 'Stable startup',
      layout: { version: 1, root: null },
    });

    expect(database.setWorkspaceLocked(saved.id, true)).toMatchObject({
      id: saved.id,
      isLocked: true,
      layout: saved.layout,
    });
    expect(database.listWorkspaceSummaries()).toEqual([
      expect.objectContaining({ id: saved.id, isLocked: true }),
    ]);
    expect(() =>
      database!.saveWorkspace({
        id: saved.id,
        name: saved.name,
        layout: { version: 1, root: { id: 'unexpected' } },
      }),
    ).toThrow(WorkspaceLockedError);
    expect(database.workspace(saved.id)?.layout).toEqual(saved.layout);

    const explicitlySaved = database.saveWorkspace(
      {
        id: saved.id,
        name: saved.name,
        layout: { version: 1, root: { id: 'explicit' } },
      },
      true,
    );
    expect(explicitlySaved).toMatchObject({
      id: saved.id,
      isLocked: true,
      layout: { version: 1, root: { id: 'explicit' } },
    });
    expect(database.setWorkspaceLocked(saved.id, false)).toMatchObject({
      id: saved.id,
      isLocked: false,
    });
  });
});
