import { beforeEach, vi } from 'vitest';
import { apiFetch } from '../../../client/src/api/http.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

vi.mock('../../../client/src/api/http.js', () => ({
  apiFetch: vi.fn(),
}));

export const apiFetchMock = vi.mocked(apiFetch);

beforeEach(() => {
  apiFetchMock.mockReset();
  usePrefsStore.setState({
    notifyOnNewVersion: true,
    showCommandBar: true,
    commandBarPosition: 'top',
    sidebarPosition: 'left',
    sidebarOpenGesture: 'click',
    showStatusBar: false,
    statusBarItems: ['hostname', 'cpu'],
    backgroundColor: '',
    lightTheme: 'light',
    darkTheme: 'dark',
    lightTerminalScheme: 'vscode-light',
    darkTerminalScheme: 'vscode-dark',
    customTerminalSchemes: [],
    activePaneBorder: false,
    dimInactivePanes: false,
    inactivePaneDimStrength: 0.15,
    terminalFileLinkActivation: 'alt',
    localShellProfiles: [],
    defaultLocalShellProfileId: '',
    showWslDistributions: true,
    sshSessionSummary: false,
    rememberPasswordsByDefault: false,
    newSshHostStorage: 'openssh',
    keywordHighlightProfiles: [],
    pasteWarnLookalikes: true,
    showHiddenFiles: true,
    fileBrowserView: 'details',
    fileBrowserLocalSide: false,
  });
});

export const connections = {
  sshHosts: [
    {
      alias: 'production',
      aliases: ['production'],
      options: { hostname: 'prod.example.com', user: 'deploy' },
      metadata: { group: 'Work' },
    },
  ],
  savedHosts: [],
  hostOrder: [{ kind: 'ssh', alias: 'production' }],
};

export function mockExistingMultiAliasHost(): void {
  apiFetchMock
    .mockResolvedValueOnce({
      path: '/home/test/.ssh/config',
      files: ['/home/test/.ssh/config'],
      hosts: [
        {
          alias: 'production',
          aliases: ['production', 'prod-alt'],
          file: '/home/test/.ssh/config',
        },
      ],
    })
    .mockResolvedValueOnce({ profiles: [] });
}

export function mockBackupSnapshot(
  folders: unknown[] = [],
  profiles: unknown[] = [],
  policies: unknown[] = [],
  sharedSessionSources: unknown[] = [],
  library: {
    passwordManagers?: unknown[];
    workspaces?: { id: string }[];
    scripts?: unknown[];
    requests?: unknown[];
  } = {},
): void {
  apiFetchMock
    .mockResolvedValueOnce({ hosts: [] })
    .mockResolvedValueOnce({ profiles })
    .mockResolvedValueOnce({ tunnels: [] });
  for (let index = 0; index < 2 + profiles.length; index++) {
    apiFetchMock.mockResolvedValueOnce(policies[index] ?? { overridden: false });
  }
  apiFetchMock
    .mockResolvedValueOnce({
      settings: {
        storageLocation: '/tmp/muxus-history',
        maxTotalBytes: 5 * 1024 ** 3,
        minFreeBytes: 2 * 1024 ** 3,
        minFreePercent: 5,
      },
    })
    .mockResolvedValueOnce({
      settings: {
        directory: '/home/test/logs',
        filenamePattern: '{host}/{date}.log',
        timestamps: true,
      },
      activeDirectory: '/home/test/logs',
    })
    .mockResolvedValueOnce({ folders })
    .mockResolvedValueOnce({ sources: sharedSessionSources })
    .mockResolvedValueOnce({ sources: library.passwordManagers ?? [], installed: [] })
    .mockResolvedValueOnce({ workspaces: library.workspaces ?? [] })
    .mockResolvedValueOnce({ scripts: library.scripts ?? [] })
    .mockResolvedValueOnce({ requests: library.requests ?? [] });
  // The list of workspaces has no layouts; each one is then read in full.
  for (const workspace of library.workspaces ?? []) apiFetchMock.mockResolvedValueOnce(workspace);
}
