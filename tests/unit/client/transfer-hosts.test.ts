import {
  apiFetchMock,
  connections,
  mockExistingMultiAliasHost,
  mockBackupSnapshot,
} from './transfer-fixtures.js';
import { describe, expect, it } from 'vitest';
import { savedHostHop, type HostUpsertRequest, type SavedHostProfile } from '@muxus/shared';
import {
  createBackupDocument,
  createOpenSshExport,
  parseTransferDocument,
  restoreImportedConnections,
  restoreTransferDocument,
} from '../../../client/src/data-transfer.js';

describe('backing up folder credentials', () => {
  it('exports folder auth defaults but never password-only rows', async () => {
    mockBackupSnapshot([
      { id: 'a', path: 'Prod', auth: { user: 'root', port: 2222 }, hasPassword: true },
      // A folder whose only setting is its vault password: the password
      // cannot leave the vault, so there is nothing to export.
      { id: 'b', path: 'Lab', auth: {}, hasPassword: true },
    ]);

    const document = await createBackupDocument();

    expect(document.data.folderSettings).toEqual([
      { path: 'Prod', auth: { user: 'root', port: 2222 } },
    ]);
  });
});

describe('backing up login sequences', () => {
  const sequence = {
    steps: [
      { id: 'w', kind: 'wait', pattern: 'Password:', timeoutSeconds: 10 },
      { id: 'k', kind: 'secret', secretId: 'vault-secret-1', enter: true },
    ],
  };

  it('exports host and folder sequences as references, including sequence-only folders', async () => {
    mockBackupSnapshot(
      [
        { id: 'a', path: 'Network', auth: {}, hasPassword: true, loginSequence: sequence },
        { id: 'b', path: 'Lab', auth: { user: 'lab' }, hasPassword: false },
      ],
      [
        {
          id: 'console',
          kind: 'telnet',
          name: 'Console',
          profile: { kind: 'telnet', host: 'console.example.test', port: 23 },
          metadata: { profileId: 'console', loginSequence: { steps: [] }, connectCount: 0 },
          createdAt: '2026-08-10T00:00:00.000Z',
          updatedAt: '2026-08-10T00:00:00.000Z',
        },
      ],
    );

    const document = await createBackupDocument();

    expect(document.data.folderSettings).toEqual([
      { path: 'Network', auth: {}, loginSequence: sequence },
      { path: 'Lab', auth: { user: 'lab' } },
    ]);
    expect(document.data.savedHosts[0]?.metadata.loginSequence).toEqual({ steps: [] });
    // A round trip through the file keeps it, and keeps every secret out of it.
    const text = JSON.stringify(document);
    expect(parseTransferDocument(text).data.folderSettings?.[0]?.loginSequence).toEqual(sequence);
    expect(text).toContain('vault-secret-1');
  });

  it('restores valid sequences and drops a malformed one rather than the folder', async () => {
    apiFetchMock
      .mockResolvedValueOnce({ hosts: [] })
      .mockResolvedValueOnce({ profiles: [] })
      .mockResolvedValueOnce({ folders: [] })
      .mockResolvedValue({ folder: null });
    const backup = {
      format: 'muxus-backup',
      version: 2,
      createdAt: '2026-08-10T00:00:00.000Z',
      data: {
        ...connections,
        sshHosts: [],
        hostOrder: [],
        preferences: {},
        tunnels: [],
        loggingPolicies: [],
        historySettings: { maxTotalBytes: 1, minFreeBytes: 0, minFreePercent: 0 },
        folderSettings: [
          { path: 'Network', auth: {}, loginSequence: sequence },
          { path: 'Broken', auth: { user: 'x' }, loginSequence: { steps: [{ kind: 'wait' }] } },
        ],
      },
    };

    await restoreTransferDocument(
      parseTransferDocument(JSON.stringify(backup)),
      { preferences: false, connections: true, tunnels: false, logging: false, workspaces: false, library: false },
      'replace',
    );

    const puts = apiFetchMock.mock.calls
      .filter(([url, init]) => url === '/api/folders/settings' && init?.method === 'PUT')
      .map(([, init]) => JSON.parse(init?.body as string) as unknown);
    expect(puts).toEqual([
      { path: 'Network', auth: {}, loginSequence: sequence },
      { path: 'Broken', auth: { user: 'x' } },
    ]);
  });
});

describe('backing up host terminal schemes', () => {
  it('keeps the per-host override in portable metadata', async () => {
    mockBackupSnapshot([], [
      {
        id: 'console',
        kind: 'telnet',
        name: 'Console',
        profile: { kind: 'telnet', host: 'console.example.test', port: 23 },
        metadata: {
          profileId: 'console',
          terminalScheme: 'solarized-dark',
          terminalFontColor: '#fdf6e3',
          terminalBackgroundColor: '#002b36',
          pasteLineDelayMs: 200,
          pasteCharDelayMs: 0,
          pastePromptWait: { timeoutMs: 20_000 },
          antiIdle: { intervalSeconds: 120, text: ' ', enter: false },
          backspaceKey: 'ctrl-h',
          enterKey: 'crlf',
          localEcho: true,
          connectCount: 0,
        },
        createdAt: '2026-08-10T00:00:00.000Z',
        updatedAt: '2026-08-10T00:00:00.000Z',
      },
    ]);

    const document = await createBackupDocument();

    expect(document.data.savedHosts[0]?.metadata.terminalScheme).toBe('solarized-dark');
    expect(document.data.savedHosts[0]?.metadata.terminalFontColor).toBe('#fdf6e3');
    expect(document.data.savedHosts[0]?.metadata.terminalBackgroundColor).toBe('#002b36');
    // An explicit 0 is an override too: this host is never paced.
    expect(document.data.savedHosts[0]?.metadata).toMatchObject({
      pasteLineDelayMs: 200,
      pasteCharDelayMs: 0,
      pastePromptWait: { timeoutMs: 20_000 },
      antiIdle: { intervalSeconds: 120, text: ' ', enter: false },
      backspaceKey: 'ctrl-h',
      enterKey: 'crlf',
      localEcho: true,
    });
  });
});

describe('backing up host icons', () => {
  it('keeps a host icon in the backup file and gives it back on restore', async () => {
    mockBackupSnapshot([], [
      {
        id: 'edge',
        kind: 'telnet',
        name: 'Edge',
        profile: { kind: 'telnet', host: 'edge.example.test', port: 23 },
        metadata: { profileId: 'edge', color: '#4285f4', icon: 'nokia', connectCount: 0 },
        createdAt: '2026-11-22T00:00:00.000Z',
        updatedAt: '2026-11-22T00:00:00.000Z',
      },
    ]);

    const document = await createBackupDocument();
    expect(document.data.savedHosts[0]?.metadata).toMatchObject({ color: '#4285f4', icon: 'nokia' });

    // Through the file as it is written and read back.
    const read = parseTransferDocument(JSON.stringify(document));
    apiFetchMock.mockReset();
    apiFetchMock
      .mockResolvedValueOnce({ hosts: [] })
      .mockResolvedValueOnce({ profiles: [] })
      .mockResolvedValue({});

    await expect(
      restoreImportedConnections(
        {
          sshHosts: [
            {
              alias: 'web',
              aliases: ['web'],
              options: { hostname: 'web.example.test' },
              metadata: { icon: 'ubuntu' },
            },
          ],
          savedHosts: read.data.savedHosts,
          hostOrder: [],
        },
        'replace',
      ),
    ).resolves.toEqual({ added: 2, updated: 0, skipped: 0 });

    const icons = apiFetchMock.mock.calls
      .filter(([route]) => route.endsWith('/metadata'))
      .map(([route, init]) => [
        route,
        typeof init?.body === 'string' ? JSON.parse(init.body).icon : undefined,
      ]);
    expect(icons).toEqual([
      ['/api/ssh/config/hosts/web/metadata', 'ubuntu'],
      ['/api/profiles/edge/metadata', 'nokia'],
    ]);
  });
});

describe('backing up the algorithm lists of saved SSH hosts', () => {
  const routeServer: SavedHostProfile = {
    id: 'route-server',
    kind: 'ssh',
    name: 'Route server',
    profile: {
      kind: 'ssh',
      profileId: 'route-server',
      target: 'route-server.example.test',
      useConfig: false,
      kexAlgorithms: '+diffie-hellman-group14-sha1',
      hostKeyAlgorithms: '+ssh-rsa',
    },
    metadata: { profileId: 'route-server', connectCount: 0 },
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  };

  it('keeps them in the backup file and gives them back on restore', async () => {
    mockBackupSnapshot([], [routeServer]);
    const document = await createBackupDocument();

    const read = parseTransferDocument(JSON.stringify(document));
    apiFetchMock.mockReset();
    apiFetchMock
      .mockResolvedValueOnce({ hosts: [] })
      .mockResolvedValueOnce({ profiles: [] })
      .mockResolvedValue({});
    await restoreImportedConnections(
      { sshHosts: [], savedHosts: read.data.savedHosts, hostOrder: [] },
      'replace',
    );

    const body = apiFetchMock.mock.calls.find(
      ([route, init]) => route === '/api/profiles' && init?.method === 'PUT',
    )?.[1]?.body;
    if (typeof body !== 'string') throw new Error('the host was not restored');
    expect(JSON.parse(body).profile).toMatchObject({
      kexAlgorithms: '+diffie-hellman-group14-sha1',
      hostKeyAlgorithms: '+ssh-rsa',
    });
  });

  it('writes them as option lines in an OpenSSH export', async () => {
    const previews: HostUpsertRequest[] = [];
    apiFetchMock.mockImplementation(async (url, options) => {
      if (url === '/api/ssh/config') return { hosts: [] } as never;
      if (url === '/api/profiles') return { profiles: [routeServer] } as never;
      if (url === '/api/folders/settings') return { folders: [] } as never;
      if (url === '/api/ssh/config/preview') {
        if (typeof options?.body !== 'string') throw new Error('preview body was not JSON');
        previews.push(JSON.parse(options.body) as HostUpsertRequest);
        return { text: 'Host Route-server' } as never;
      }
      throw new Error(`unexpected request: ${url}`);
    });

    await createOpenSshExport();

    expect(previews[0]?.options.extras).toEqual([
      { keyword: 'KexAlgorithms', value: '+diffie-hellman-group14-sha1' },
      { keyword: 'HostKeyAlgorithms', value: '+ssh-rsa' },
    ]);
  });
});

describe('exporting Muxus-only SSH hosts to OpenSSH', () => {
  it('materializes non-secret folder defaults and marks an omitted folder password', async () => {
    const previews: HostUpsertRequest[] = [];
    apiFetchMock.mockImplementation(async (url, options) => {
      if (url === '/api/ssh/config') return { hosts: [] } as never;
      if (url === '/api/profiles') {
        return {
          profiles: [
            {
              id: 'saved-1',
              kind: 'ssh',
              name: 'Core router',
              profile: {
                kind: 'ssh',
                profileId: 'saved-1',
                target: 'router.example.test',
                useConfig: false,
                user: 'profile-user',
              },
              metadata: {
                profileId: 'saved-1',
                group: 'Prod/EU',
                connectCount: 0,
              },
              createdAt: '2026-08-07T00:00:00.000Z',
              updatedAt: '2026-08-07T00:00:00.000Z',
            },
          ],
        } as never;
      }
      if (url === '/api/folders/settings') {
        return {
          folders: [
            {
              id: 'prod',
              path: 'Prod',
              auth: {
                user: 'folder-user',
                identityFiles: ['~/.ssh/prod'],
                identityAgent: 'SSH_AUTH_SOCK',
              },
              hasPassword: true,
              createdAt: '2026-08-07T00:00:00.000Z',
              updatedAt: '2026-08-07T00:00:00.000Z',
            },
            {
              id: 'prod-eu',
              path: 'Prod/EU',
              auth: { port: 2222 },
              hasPassword: false,
              createdAt: '2026-08-07T00:00:00.000Z',
              updatedAt: '2026-08-07T00:00:00.000Z',
            },
          ],
        } as never;
      }
      if (url === '/api/ssh/config/preview') {
        if (typeof options?.body !== 'string') throw new Error('preview body was not JSON');
        const request = JSON.parse(options.body) as HostUpsertRequest;
        previews.push(request);
        return { text: `Host ${request.aliases[0]}` } as never;
      }
      throw new Error(`unexpected request: ${url}`);
    });

    await expect(createOpenSshExport()).resolves.toContain('Host Core-router');
    expect(previews).toEqual([
      expect.objectContaining({
        aliases: ['Core-router'],
        description:
          'Exported from Muxus app data. Shared folder password omitted.',
        options: expect.objectContaining({
          hostname: 'router.example.test',
          user: 'profile-user',
          port: 2222,
          identityFiles: ['~/.ssh/prod'],
          identityAgent: 'SSH_AUTH_SOCK',
        }),
      }),
    ]);
  });
});

describe('exporting Muxus jump hosts to OpenSSH', () => {
  function savedSsh(
    id: string,
    name: string,
    profile: Omit<Extract<SavedHostProfile['profile'], { kind: 'ssh' }>, 'kind' | 'useConfig'>,
  ): SavedHostProfile {
    return {
      id,
      kind: 'ssh',
      name,
      profile: { kind: 'ssh', useConfig: false, profileId: id, ...profile },
      metadata: { profileId: id, connectCount: 0 },
      createdAt: '2026-08-07T00:00:00.000Z',
      updatedAt: '2026-08-07T00:00:00.000Z',
    };
  }

  it('points ProxyJump at the exported block of a saved jump host', async () => {
    const previews: HostUpsertRequest[] = [];
    apiFetchMock.mockImplementation(async (url, options) => {
      if (url === '/api/ssh/config') return { hosts: [] } as never;
      if (url === '/api/profiles') {
        return {
          profiles: [
            // Listed before the jump host it names, whose alias it still needs.
            savedSsh('app', 'App', {
              target: 'app.internal',
              proxyJump: [savedHostHop('bastion'), 'edge', savedHostHop('deleted')],
            }),
            savedSsh('bastion', 'Bastion EU', {
              target: 'bastion.example.test',
              user: 'jump',
              identityFiles: ['~/.ssh/bastion'],
            }),
          ],
        } as never;
      }
      if (url === '/api/folders/settings') return { folders: [] } as never;
      if (url === '/api/ssh/config/preview') {
        if (typeof options?.body !== 'string') throw new Error('preview body was not JSON');
        const request = JSON.parse(options.body) as HostUpsertRequest;
        previews.push(request);
        return { text: `Host ${request.aliases[0]}` } as never;
      }
      throw new Error(`unexpected request: ${url}`);
    });

    await createOpenSshExport();

    expect(previews.map((request) => [request.aliases, request.options.proxyJump])).toEqual([
      [['App'], ['Bastion-EU', 'edge']],
      [['Bastion-EU'], undefined],
    ]);
  });
});

describe('restoring SSH hosts', () => {
  const importedSecondaryAlias = {
    sshHosts: [
      {
        alias: 'prod-alt',
        aliases: ['prod-alt'],
        options: { hostname: 'new.example.com' },
      },
    ],
    savedHosts: [],
    hostOrder: [],
  };

  it('keeps a host when an imported alias matches one of its secondary aliases', async () => {
    mockExistingMultiAliasHost();

    await expect(
      restoreImportedConnections(importedSecondaryAlias, 'keep'),
    ).resolves.toEqual({ added: 0, updated: 0, skipped: 1 });
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the owning primary alias when replacing through a secondary alias', async () => {
    mockExistingMultiAliasHost();
    apiFetchMock.mockResolvedValueOnce({ file: '/home/test/.ssh/config' });

    await expect(
      restoreImportedConnections(importedSecondaryAlias, 'replace'),
    ).resolves.toEqual({ added: 0, updated: 1, skipped: 0 });

    expect(apiFetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/ssh/config/hosts',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          aliases: ['prod-alt'],
          options: { hostname: 'new.example.com' },
          previousAlias: 'production',
          file: '/home/test/.ssh/config',
        }),
      }),
    );
  });
});

describe('restoring imported serial hosts', () => {
  const importedSerial = {
    sshHosts: [],
    savedHosts: [
      {
        id: 'securecrt-serial-console',
        name: 'Rack console',
        profile: {
          kind: 'serial' as const,
          path: '/dev/ttyUSB0',
          baudRate: 115200,
          dataBits: 8 as const,
          stopBits: 1 as const,
          parity: 'none' as const,
          flowControl: 'none' as const,
        },
        metadata: {
          group: 'Lab',
          terminalScheme: 'nord',
          terminalFontColor: '#eceff4',
          terminalBackgroundColor: '#2e3440',
        },
      },
    ],
    hostOrder: [],
  };

  it('keeps a native profile with the same deterministic import ID', async () => {
    apiFetchMock
      .mockResolvedValueOnce({ hosts: [] })
      .mockResolvedValueOnce({ profiles: [{ id: 'securecrt-serial-console' }] });

    await expect(
      restoreImportedConnections(importedSerial, 'keep'),
    ).resolves.toEqual({ added: 0, updated: 0, skipped: 1 });
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
  });

  it('upserts and organizes a selected serial profile', async () => {
    apiFetchMock
      .mockResolvedValueOnce({ hosts: [] })
      .mockResolvedValueOnce({ profiles: [] })
      .mockResolvedValueOnce({ id: 'securecrt-serial-console' })
      .mockResolvedValueOnce({ id: 'securecrt-serial-console' });

    await expect(
      restoreImportedConnections(importedSerial, 'replace'),
    ).resolves.toEqual({ added: 1, updated: 0, skipped: 0 });
    expect(apiFetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/profiles',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          id: 'securecrt-serial-console',
          name: 'Rack console',
          profile: importedSerial.savedHosts[0]?.profile,
        }),
      }),
    );
    expect(apiFetchMock).toHaveBeenNthCalledWith(
      4,
      '/api/profiles/securecrt-serial-console/metadata',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          displayName: null,
          group: 'Lab',
          color: null,
          icon: null,
          terminalScheme: 'nord',
          terminalFontColor: '#eceff4',
          terminalBackgroundColor: '#2e3440',
          keywordHighlights: null,
          commandButtonGroup: null,
          pasteLineDelayMs: null,
          pasteCharDelayMs: null,
          pastePromptWait: null,
          antiIdle: null,
          backspaceKey: null,
          enterKey: null,
          implicitCr: false,
          localEcho: false,
          disableSftp: false,
          consoleCompatibility: false,
          systemOpenSsh: false,
          discoverEnvironments: null,
          sourceControl: null,
          loginSequence: null,
          proxyJumpFallbacks: null,
        }),
      }),
    );
  });

  it('restores prompt waiting, and drops a setting that does not check out', async () => {
    const restoredPromptWait = async (pastePromptWait: unknown) => {
      apiFetchMock.mockReset();
      apiFetchMock
        .mockResolvedValueOnce({ hosts: [] })
        .mockResolvedValueOnce({ profiles: [] })
        .mockResolvedValueOnce({ id: 'securecrt-serial-console' })
        .mockResolvedValueOnce({ id: 'securecrt-serial-console' });
      const host = importedSerial.savedHosts[0]!;
      await restoreImportedConnections(
        {
          ...importedSerial,
          savedHosts: [{ ...host, metadata: { ...host.metadata, pastePromptWait } as never }],
        },
        'replace',
      );
      const patch = apiFetchMock.mock.calls[3]?.[1]?.body as string;
      return (JSON.parse(patch) as { pastePromptWait: unknown }).pastePromptWait;
    };
    const own = { promptPattern: '[>#\\]]\\s*$', timeoutMs: 20_000 };

    expect(await restoredPromptWait(own)).toEqual(own);
    expect(await restoredPromptWait({})).toEqual({});
    expect(await restoredPromptWait({ promptPattern: '([' })).toBeNull();
    expect(await restoredPromptWait({ errorPattern: '' })).toBeNull();
    expect(await restoredPromptWait({ timeoutMs: 10 })).toBeNull();
    expect(await restoredPromptWait([])).toBeNull();
  });

  it('restores anti-idle, and drops a setting that does not check out', async () => {
    const restoredAntiIdle = async (antiIdle: unknown) => {
      apiFetchMock.mockReset();
      apiFetchMock
        .mockResolvedValueOnce({ hosts: [] })
        .mockResolvedValueOnce({ profiles: [] })
        .mockResolvedValueOnce({ id: 'securecrt-serial-console' })
        .mockResolvedValueOnce({ id: 'securecrt-serial-console' });
      const host = importedSerial.savedHosts[0]!;
      await restoreImportedConnections(
        { ...importedSerial, savedHosts: [{ ...host, metadata: { ...host.metadata, antiIdle } as never }] },
        'replace',
      );
      const patch = apiFetchMock.mock.calls[3]?.[1]?.body as string;
      return (JSON.parse(patch) as { antiIdle: unknown }).antiIdle;
    };
    const space = { intervalSeconds: 120, text: ' ', enter: false };

    expect(await restoredAntiIdle(space)).toEqual(space);
    expect(await restoredAntiIdle({ intervalSeconds: 1, text: ' ', enter: false })).toBeNull();
    expect(await restoredAntiIdle({ intervalSeconds: 120, text: '', enter: false })).toBeNull();
    // A hidden Enter or Ctrl+C in the text is not restored.
    expect(await restoredAntiIdle({ intervalSeconds: 120, text: 'a\rb\u0003', enter: false })).toBeNull();
  });

  it('restores keys and echo, and drops values this release does not know', async () => {
    const restoredModes = async (modes: Record<string, unknown>) => {
      apiFetchMock.mockReset();
      apiFetchMock
        .mockResolvedValueOnce({ hosts: [] })
        .mockResolvedValueOnce({ profiles: [] })
        .mockResolvedValueOnce({ id: 'securecrt-serial-console' })
        .mockResolvedValueOnce({ id: 'securecrt-serial-console' });
      const host = importedSerial.savedHosts[0]!;
      await restoreImportedConnections(
        { ...importedSerial, savedHosts: [{ ...host, metadata: { ...host.metadata, ...modes } as never }] },
        'replace',
      );
      const patch = JSON.parse(apiFetchMock.mock.calls[3]?.[1]?.body as string) as Record<string, unknown>;
      return {
        backspaceKey: patch.backspaceKey,
        enterKey: patch.enterKey,
        implicitCr: patch.implicitCr,
        localEcho: patch.localEcho,
      };
    };
    const modes = { backspaceKey: 'ctrl-h', enterKey: 'lf', implicitCr: true, localEcho: true };
    const defaults = { backspaceKey: null, enterKey: null, implicitCr: false, localEcho: false };

    expect(await restoredModes(modes)).toEqual(modes);
    expect(
      await restoredModes({ backspaceKey: 'bs', enterKey: '\r\n', implicitCr: 1, localEcho: 'yes' }),
    ).toEqual(defaults);
  });
});

describe('restoring Muxus-only SSH hosts', () => {
  const importedSsh = {
    sshHosts: [],
    savedHosts: [
      {
        id: 'mobaxterm-ssh-router',
        name: 'Core router',
        profile: {
          kind: 'ssh' as const,
          target: 'router.example.test',
          useConfig: false as const,
          user: 'admin',
          passwordOnly: true,
        },
        metadata: { group: 'Lab' },
      },
    ],
    hostOrder: [],
  };

  it('restores through the native profile endpoint rather than ssh_config', async () => {
    apiFetchMock
      .mockResolvedValueOnce({ hosts: [] })
      .mockResolvedValueOnce({ profiles: [] })
      .mockResolvedValueOnce({ id: 'mobaxterm-ssh-router' })
      .mockResolvedValueOnce({ id: 'mobaxterm-ssh-router' });

    await expect(
      restoreImportedConnections(importedSsh, 'replace'),
    ).resolves.toEqual({ added: 1, updated: 0, skipped: 0 });
    expect(apiFetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/profiles',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          id: 'mobaxterm-ssh-router',
          name: 'Core router',
          profile: importedSsh.savedHosts[0]?.profile,
        }),
      }),
    );
    expect(
      apiFetchMock.mock.calls.some(([url]) => url === '/api/ssh/config/hosts'),
    ).toBe(false);
  });
});
