import { memoryDatabase } from './memory-database.js';
import { describe, expect, it } from 'vitest';

describe('hybrid OpenSSH metadata', () => {
  it('stores Muxus metadata without copying connection details', () => {
    const database = memoryDatabase();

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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    expect(database.savedHostName(telnet.id)).toBe(telnet.metadata.displayName ?? telnet.name);
    expect(database.savedHostName('gone')).toBeUndefined();
    // An OpenSSH host has a name of its own only where it was given one.
    expect(database.openSshHostName('core-01')).toBeUndefined();
    database.updateOpenSshMetadata('core-01', { displayName: 'Core router' });
    expect(database.openSshHostName('core-01')).toBe('Core router');
    expect(database.openSshHostName('gone')).toBeUndefined();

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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    const database = memoryDatabase();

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
    const database = memoryDatabase();

    database.updateOpenSshMetadata('one', { group: 'prod' });
    database.updateOpenSshMetadata('two', { group: 'prod' });
    database.updateOpenSshMetadata('one', { group: 'Prod' });

    const metadata = database.openSshMetadata(['one', 'two']);
    expect(metadata.get('one')).toMatchObject({ group: 'Prod' });
    expect(metadata.get('two')).toMatchObject({ group: 'Prod' });
  });

  it('reads the metadata of every OpenSSH host when no aliases are given', () => {
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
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
    const database = memoryDatabase();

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
    const database = memoryDatabase();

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
