import { apiFetchMock, connections, mockBackupSnapshot } from './transfer-fixtures.js';
import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT,
  PREFERENCE_KEYS,
  TRANSFER_VERSION,
  createBackupDocument,
  parseTransferDocument,
  restoreTransferDocument,
  sanitizePreferences,
  type BackupPreferences,
} from '../../../client/src/data-transfer.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

describe('Muxus transfer file parsing', () => {
  it('accepts a versioned full backup', () => {
    const document = {
      format: BACKUP_FORMAT,
      version: TRANSFER_VERSION,
      createdAt: '2026-07-24T12:00:00.000Z',
      appVersion: '0.1.0',
      data: {
        ...connections,
        preferences: {},
        tunnels: [],
        loggingPolicies: [],
        historySettings: {
          maxTotalBytes: 5 * 1024 ** 3,
          minFreeBytes: 2 * 1024 ** 3,
          minFreePercent: 5,
        },
      },
    };

    expect(parseTransferDocument(JSON.stringify(document))).toEqual(document);
  });

  it('keeps reading legacy version-1 backups', () => {
    const document = {
      format: BACKUP_FORMAT,
      version: 1,
      createdAt: '2026-07-24T12:00:00.000Z',
      data: {
        sshHosts: [],
        savedHosts: [
          {
            id: 'legacy-telnet',
            name: 'Console',
            profile: { kind: 'telnet', host: 'console.example.test', port: 23 },
            metadata: {},
          },
        ],
        hostOrder: [{ kind: 'profile', id: 'legacy-telnet' }],
        preferences: {},
        tunnels: [],
        loggingPolicies: [],
        historySettings: {
          maxTotalBytes: 5 * 1024 ** 3,
          minFreeBytes: 2 * 1024 ** 3,
          minFreePercent: 5,
        },
      },
    };

    expect(parseTransferDocument(JSON.stringify(document))).toEqual(document);
  });

  it('requires version 2 for saved SSH profiles', () => {
    expect(() =>
      parseTransferDocument(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 1,
          createdAt: '2026-07-24T12:00:00.000Z',
          data: {
            sshHosts: [],
            savedHosts: [
              {
                id: 'saved-ssh',
                name: 'Router',
                profile: {
                  kind: 'ssh',
                  target: 'router.example.test',
                  useConfig: false,
                },
                metadata: {},
              },
            ],
            hostOrder: [{ kind: 'profile', id: 'saved-ssh' }],
            preferences: {},
            tunnels: [],
            loggingPolicies: [],
            historySettings: {
              maxTotalBytes: 5 * 1024 ** 3,
              minFreeBytes: 2 * 1024 ** 3,
              minFreePercent: 5,
            },
          },
        }),
      ),
    ).toThrow('The connection data in this file is incomplete or too large.');
  });

  it('rejects invalid JSON with a useful error', () => {
    expect(() => parseTransferDocument('{not json')).toThrow(
      'This file is not valid JSON.',
    );
  });

  it('rejects future versions before inspecting their data', () => {
    expect(() =>
      parseTransferDocument(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: TRANSFER_VERSION + 1,
          createdAt: '2026-07-24T12:00:00.000Z',
          data: {},
        }),
      ),
    ).toThrow(
      `Muxus transfer version ${TRANSFER_VERSION + 1} is not supported.`,
    );
  });

  it('rejects malformed connection entries before restore can write', () => {
    expect(() =>
      parseTransferDocument(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: TRANSFER_VERSION,
          createdAt: '2026-07-24T12:00:00.000Z',
          data: {
            sshHosts: [{ alias: 'broken', aliases: [], options: {} }],
            savedHosts: [],
            hostOrder: [],
            preferences: {},
            tunnels: [],
            loggingPolicies: [],
            historySettings: {
              maxTotalBytes: 5 * 1024 ** 3,
              minFreeBytes: 2 * 1024 ** 3,
              minFreePercent: 5,
            },
          },
        }),
      ),
    ).toThrow('The connection data in this file is incomplete or too large.');
  });
});

describe('backing up session log files', () => {
  const historySettings = {
    maxTotalBytes: 5 * 1024 ** 3,
    minFreeBytes: 2 * 1024 ** 3,
    minFreePercent: 5,
  };

  it('keeps each policy\'s log file choice and the settings without the folder', async () => {
    mockBackupSnapshot([], [], [
      {
        profileKey: '*',
        enabled: false,
        captureInput: false,
        maxPartBytes: 1024 * 1024,
        maxParts: 2,
        logToFile: true,
        overridden: true,
      },
    ]);

    const document = await createBackupDocument();

    expect(document.data.loggingPolicies).toEqual([
      {
        profileKey: '*',
        policy: {
          enabled: false,
          captureInput: false,
          maxPartBytes: 1024 * 1024,
          maxParts: 2,
          logToFile: true,
        },
      },
    ]);
    expect(document.data.logFileSettings).toEqual({
      filenamePattern: '{host}/{date}.log',
      timestamps: true,
    });
    expect(parseTransferDocument(JSON.stringify(document))).toEqual(document);
  });

  it('rejects malformed log file settings', () => {
    expect(() =>
      parseTransferDocument(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: TRANSFER_VERSION,
          createdAt: '2026-10-04T12:00:00.000Z',
          data: {
            ...connections,
            preferences: {},
            tunnels: [],
            loggingPolicies: [],
            historySettings,
            logFileSettings: { filenamePattern: '', timestamps: 'yes' },
          },
        }),
      ),
    ).toThrow('The backup data is incomplete or too large.');
  });

  it('accepts saved tunnels with or without their switches and rejects malformed ones', () => {
    const backup = (tunnels: unknown[]) =>
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: TRANSFER_VERSION,
        createdAt: '2026-10-08T12:00:00.000Z',
        data: { ...connections, preferences: {}, tunnels, loggingPolicies: [], historySettings },
      });
    const tunnel = { id: 'tunnel-1', target: 'db', type: 'dynamic', bindPort: 1080 };

    const switched = { ...tunnel, id: 'tunnel-2', autoStart: true, autoReconnect: true };
    expect(parseTransferDocument(backup([tunnel, switched])).data).toMatchObject({ tunnels: [tunnel, switched] });
    for (const malformed of [{ autoStart: 'yes' }, { autoReconnect: 'yes' }]) {
      expect(() => parseTransferDocument(backup([{ ...tunnel, ...malformed }]))).toThrow(
        'The backup data is incomplete or too large.',
      );
    }
  });

  it('restores the settings into this machine\'s log folder', async () => {
    apiFetchMock
      .mockResolvedValueOnce({ settings: { storageLocation: '/srv/history' } })
      .mockResolvedValueOnce({
        settings: { directory: '/srv/logs', filenamePattern: '{host}.log', timestamps: false },
      })
      .mockResolvedValue({});

    await restoreTransferDocument(
      parseTransferDocument(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: TRANSFER_VERSION,
          createdAt: '2026-10-04T12:00:00.000Z',
          data: {
            ...connections,
            preferences: {},
            tunnels: [],
            loggingPolicies: [],
            historySettings,
            logFileSettings: { filenamePattern: '{kind}/{host}.log', timestamps: true },
          },
        }),
      ),
      { preferences: false, connections: false, tunnels: false, logging: true, workspaces: false, library: false },
      'replace',
    );

    expect(apiFetchMock).toHaveBeenCalledWith(
      '/api/session-history/log-files',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          filenamePattern: '{kind}/{host}.log',
          timestamps: true,
          directory: '/srv/logs',
        }),
      }),
    );
  });
});

describe('which settings a backup carries', () => {
  // The two that belong to one computer. A setting in neither list does not compile.
  const LOCAL = ['interfaceZoom', 'debugMode'];
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('places every setting in a backup or names it as staying on this computer', () => {
    const settings = Object.keys(usePrefsStore.getInitialState()).filter((key) => key !== 'set');
    expect([...PREFERENCE_KEYS, ...LOCAL].sort()).toEqual(settings.sort());
    expect(PREFERENCE_KEYS.filter((key) => LOCAL.includes(key))).toEqual([]);
  });

  it('brings back every setting it carries', async () => {
    usePrefsStore.setState(usePrefsStore.getInitialState());
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(Object.keys(document.data.preferences)).toEqual([...PREFERENCE_KEYS]);
    // A setting that is written but has no check on the way back would be lost here.
    expect(Object.keys(sanitizePreferences(document.data.preferences)).sort()).toEqual(
      [...PREFERENCE_KEYS].sort(),
    );
  });

  it('keeps shortcuts, connection behavior, X11 and the host monitor', async () => {
    const chosen = {
      keybindings: { 'app.quick-launcher': ['Mod+J'], 'app.sidebar': [] },
      discoverEnvironments: false,
      environmentRefreshSeconds: 60,
      autoReconnectRemote: false,
      sshKeepaliveIntervalSeconds: 45,
      restoreScrollback: false,
      splitInheritsSession: false,
      tabNumberVisibility: 'always' as const,
      macOptionAsMeta: 'left' as const,
      rdpMacCommandShortcuts: false,
      x11Enabled: true,
      x11ForwardByDefault: null,
      x11ClipboardSharing: true,
      monitorIntervalMs: 10_000,
      monitorKeptHosts: ['ssh:web-01', 'profile:edge'],
      environmentsPanelWidth: 520,
      workloadGrouping: 'tool' as const,
    };
    usePrefsStore.setState(chosen);
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences).toMatchObject(chosen);
    expect(sanitizePreferences(document.data.preferences)).toMatchObject(chosen);
  });

  it('keeps what stays on this computer out of the file', async () => {
    usePrefsStore.setState({ interfaceZoom: 1.25, debugMode: true });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences).not.toHaveProperty('interfaceZoom');
    expect(document.data.preferences).not.toHaveProperty('debugMode');
  });

  it('drops a malformed value and keeps the rest', () => {
    const restored = sanitizePreferences(
      prefs({
        keybindings: { 'app.sidebar': 'Mod+B' },
        sshKeepaliveIntervalSeconds: -5,
        environmentRefreshSeconds: 7,
        tabNumberVisibility: 'sometimes',
        macOptionAsMeta: true,
        rdpMacCommandShortcuts: 'off',
        x11Enabled: 'yes',
        monitorIntervalMs: 1,
        monitorKeptHosts: [42],
        environmentsPanelWidth: 12,
        workloadGrouping: 'runtime',
        restoreScrollback: false,
      }),
    );

    expect(restored).toEqual({ restoreScrollback: false });
  });
});

describe('backing up shared sessions links', () => {
  const link = {
    id: 'lab-link',
    name: 'Lab hosts',
    url: 'https://portal.example.net/me.mxtsessions',
    folder: 'Lab',
    refreshMinutes: 60,
  };

  it('keeps each link with its ID and leaves its status behind', async () => {
    mockBackupSnapshot([], [], [], [
      { ...link, hostCount: 12, lastSyncedAt: '2026-11-20T08:00:00.000Z', lastError: 'gone', createdAt: 'x', updatedAt: 'y' },
    ]);

    const document = await createBackupDocument();

    expect(document.data.sharedSessionSources).toEqual([link]);
    expect(parseTransferDocument(JSON.stringify(document)).data.sharedSessionSources).toEqual([link]);
  });

  it('restores links with the connections, keeping or replacing one that is already there', async () => {
    const backup = (sources: unknown[]) =>
      parseTransferDocument(
        JSON.stringify({
          format: 'muxus-backup',
          version: 2,
          createdAt: '2026-11-20T00:00:00.000Z',
          data: {
            sshHosts: [],
            savedHosts: [],
            hostOrder: [],
            preferences: {},
            tunnels: [],
            loggingPolicies: [],
            historySettings: { maxTotalBytes: 1, minFreeBytes: 0, minFreePercent: 0 },
            sharedSessionSources: sources,
          },
        }),
      );
    const restore = async (strategy: 'keep' | 'replace') => {
      apiFetchMock.mockReset();
      apiFetchMock.mockImplementation(async (url, init) => {
        if (url === '/api/ssh/config') return { hosts: [] } as never;
        if (url === '/api/profiles') return { profiles: [] } as never;
        if (url === '/api/shared-sessions' && !init?.method) return { sources: [{ id: 'lab-link' }] } as never;
        return {} as never;
      });
      const result = await restoreTransferDocument(
        backup([link, { ...link, id: 'new-link', name: 'New', hostCount: 3 }]),
        { preferences: false, connections: true, tunnels: false, logging: false, workspaces: false, library: false },
        strategy,
      );
      const puts = apiFetchMock.mock.calls
        .filter(([url, init]) => url === '/api/shared-sessions' && init?.method === 'PUT')
        .map(([, init]) => JSON.parse(init?.body as string) as unknown);
      return { result, puts };
    };

    const kept = await restore('keep');
    expect(kept.puts).toEqual([{ ...link, id: 'new-link', name: 'New' }]);
    expect(kept.result).toEqual({ added: 1, updated: 0, skipped: 1 });

    const replaced = await restore('replace');
    expect(replaced.puts).toEqual([link, { ...link, id: 'new-link', name: 'New' }]);
    expect(replaced.result).toEqual({ added: 1, updated: 1, skipped: 0 });
  });

  it('refuses a backup whose links are malformed', () => {
    expect(() =>
      parseTransferDocument(
        JSON.stringify({
          format: 'muxus-backup',
          version: 2,
          createdAt: '2026-11-20T00:00:00.000Z',
          data: {
            sshHosts: [],
            savedHosts: [],
            hostOrder: [],
            preferences: {},
            tunnels: [],
            loggingPolicies: [],
            historySettings: { maxTotalBytes: 1, minFreeBytes: 0, minFreePercent: 0 },
            sharedSessionSources: [{ ...link, refreshMinutes: -5 }],
          },
        }),
      ),
    ).toThrow('The backup data is incomplete or too large.');
  });
});
