import { memoryDatabase } from './memory-database.js';
import { describe, expect, it } from 'vitest';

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
    const database = memoryDatabase();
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
    const database = memoryDatabase();
    database.saveWorkspace({ name: 'Ops', layout: layoutWith('kept-tab') });
    database.saveTerminalSnapshot('kept-tab', 'kept');
    database.saveTerminalSnapshot('orphan-tab', 'orphan');

    expect(database.pruneTerminalSnapshots(0)).toBe(1);
    expect(database.terminalSnapshot('kept-tab')).toBeDefined();
    expect(database.terminalSnapshot('orphan-tab')).toBeUndefined();
  });

  it('spares fresh snapshots that may precede their first layout autosave', () => {
    const database = memoryDatabase();
    database.saveTerminalSnapshot('brand-new-tab', 'early output');

    expect(database.pruneTerminalSnapshots()).toBe(0);
    expect(database.terminalSnapshot('brand-new-tab')).toBeDefined();
  });
});

describe('persistent session history', () => {
  it('inherits safe defaults and supports per-host logging policy overrides', () => {
    const database = memoryDatabase();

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
    const database = memoryDatabase();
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
    const database = memoryDatabase();

    const created = database.saveTunnel({ name: 'DB', target: 'web', type: 'local', bindPort: 5432, targetHost: 'localhost', targetPort: 5432 });
    expect(created).toMatchObject({ name: 'DB', target: 'web', type: 'local', bindPort: 5432, targetHost: 'localhost', targetPort: 5432 });

    const updated = database.saveTunnel({ id: created.id, target: 'web', type: 'dynamic', bindPort: 1080 });
    expect(updated).toMatchObject({ id: created.id, name: undefined, type: 'dynamic', bindPort: 1080, targetHost: undefined, targetPort: undefined });
    expect(database.listTunnels()).toHaveLength(1);

    expect(database.deleteTunnel(created.id)).toBe(true);
    expect(database.listTunnels()).toHaveLength(0);
  });

  it('keeps autostart and auto-reconnect off unless they are switched on', () => {
    const database = memoryDatabase();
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
    const db = memoryDatabase();
    expect(() => db.saveTunnel({ target: 'web', type: 'local', bindPort: 8080 })).toThrow(/targetHost/);
  });

  it('persists a tunnel-owned SSH profile without credentials', () => {
    const database = memoryDatabase();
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
