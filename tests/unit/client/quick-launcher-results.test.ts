import { describe, expect, it } from 'vitest';
import type { ForwardInfo, SessionLogSummary, SshHostEntry } from '@muxus/shared';
import { DEFAULT_COMMAND_GROUP } from '../../../client/src/command-buttons.js';
import {
  buildActionResults,
  buildCatalogResults,
  buildQueryResults,
  type LauncherResult,
} from '../../../client/src/components/quick-launcher-results.js';
import { selectQuickLauncherItems } from '../../../client/src/quick-launcher.js';

const noQuery = {
  sshHosts: [],
  savedHosts: [],
  environmentNames: new Set<string>(),
  history: [],
  historyQuery: '',
};

const noSession = {
  activeFiles: false,
  activeLine: 'none',
  activeBreak: false,
  activeSpecialKeys: undefined,
  activeSystemOpenSsh: false,
  activeEditor: false,
  sourceControl: true,
  keybindings: {},
} as const;

const session = (host: string, status: SessionLogSummary['status']) =>
  ({
    id: `${host}-${status}`,
    kind: 'ssh',
    title: host,
    host,
    startedAt: '2026-12-22T10:00:00.000Z',
    status,
  }) as SessionLogSummary;

/** A result as the catalog holds it, with the lowest priority one has. */
const saved = (kind: 'tab' | 'host' | 'workspace', label: string, detail = '') =>
  ({ id: `${kind}:${label}`, kind, label, detail, priority: 0, showWhenEmpty: false }) as unknown as LauncherResult;

const emptyCatalog = {
  tabs: [],
  activeId: null,
  sshHosts: [],
  savedHosts: [],
  workspaces: [],
  openWorkspaceWindowCounts: {},
  commandGroups: [DEFAULT_COMMAND_GROUP],
  shownCommandGroup: DEFAULT_COMMAND_GROUP.id,
  commands: [],
  vault: undefined,
  localShellProfiles: [],
  wslShellProfiles: [],
  tunnels: [],
  forwards: [],
  activeConnected: true,
};

describe('quick launcher ranking', () => {
  const ranked = (query: string, others: LauncherResult[] = [], history: SessionLogSummary[] = []) =>
    selectQuickLauncherItems(
      [...others, ...buildQueryResults({ ...noQuery, history, directTarget: query }), ...buildActionResults(noSession)],
      query,
    ).map(({ kind, label }) => `${kind} ${label}`);

  it('offers to connect to a bare word below every other match', () => {
    expect(ranked('cache', [saved('host', 'cache-01'), saved('host', 'web-01', 'cache.example.test')])).toEqual([
      'host cache-01',
      'host web-01',
      'quick-connect Connect to cache',
    ]);
    expect(ranked('settings').slice(0, 2)).toEqual(['action Open settings', 'quick-connect Connect to settings']);
    // The row's own label starts with this word, which would rank it higher.
    expect(ranked('connect', [saved('host', 'db', 'connect')]).at(-1)).toBe('quick-connect Connect to connect');
    // Whether the history has arrived must not change what Enter does.
    expect(ranked('lab-7', [], [session('lab-7', 'active')])).toEqual([
      'quick-connect Connect to lab-7',
      'history lab-7',
    ]);
    expect(ranked('nowhere')).toEqual(['quick-connect Connect to nowhere']);
  });

  it('keeps an address with an @, a colon or a dot in it first', () => {
    for (const target of ['admin@web', 'web:2222', 'web.example']) {
      expect(ranked(target, [saved('host', target)])[0], target).toBe(`quick-connect Connect to ${target}`);
    }
  });

  it('ranks what Enter runs at once below a host that matches as well', () => {
    const running = buildCatalogResults({
      ...emptyCatalog,
      commands: [{ id: 'c', label: 'Prod deploy', command: 'make deploy', sendEnter: true }],
      tunnels: [
        { id: 't', name: 'Prod database', target: 'bastion', type: 'dynamic', bindPort: 1080, autoStart: false, autoReconnect: false, createdAt: '', updatedAt: '' },
      ],
      forwards: [
        { id: 'f', tunnelId: 't', connId: 'c', type: 'dynamic', bindPort: 1080, status: 'active', source: 'tunnel' },
      ] as unknown as ForwardInfo[],
    });
    expect(ranked('prod', [...running, saved('host', 'prod-01')])).toEqual([
      'host prod-01',
      'command Prod deploy',
      'tunnel Prod database',
      'quick-connect Connect to prod',
    ]);
    // Also one that has the word only somewhere in its name.
    expect(ranked('deploy', [...running, saved('host', 'ci-deploy'), saved('tab', 'autodeploy')])).toEqual([
      'host ci-deploy',
      'tab autodeploy',
      'command Prod deploy',
      'quick-connect Connect to deploy',
    ]);
    // A better match still comes first, and an empty launcher keeps its order.
    expect(ranked('prod deploy', [...running, saved('host', 'web-01', 'prod deploy')])[0]).toBe('command Prod deploy');
    expect(ranked('', [saved('host', 'prod-01'), ...running])).toEqual(['tunnel Prod database', 'command Prod deploy']);
  });

  it('offers to connect before what Enter runs at once and only its text or target matches', () => {
    const catalog = buildCatalogResults({
      ...emptyCatalog,
      commands: [{ id: 'c', label: 'Nightly copy', command: 'rsync -a . nas:/backup', sendEnter: true }],
      tunnels: [
        { id: 't', name: 'Grafana', target: 'bastion', type: 'local', bindPort: 3000, targetHost: 'nas', targetPort: 3000, autoStart: false, autoReconnect: false, createdAt: '', updatedAt: '' },
      ],
    });
    expect(ranked('nas', catalog, [session('nas', 'active')])).toEqual([
      'quick-connect Connect to nas',
      'command Nightly copy',
      'tunnel Grafana',
      'history nas',
    ]);
    expect(ranked('nightly', catalog)[0]).toBe('command Nightly copy');
    // Nobody connects to two words, and the history must not come first once it is there.
    expect(ranked('rsync nas', catalog, [session('rsync nas', 'active')])).toEqual([
      'command Nightly copy',
      'history rsync nas',
    ]);
  });

  it('sends no key to the session for a word that is only what the key is for', () => {
    const connected = buildActionResults({
      ...noSession, activeLine: 'ready', activeBreak: true, activeSpecialKeys: 'libvirt',
    });
    const first = (query: string) =>
      selectQuickLauncherItems([...buildQueryResults({ ...noQuery, directTarget: query }), ...connected], query)[0]!.label;
    for (const word of ['router', 'cisco', 'virsh', 'logout', 'rommon']) {
      expect(first(word), word).toBe(`Connect to ${word}`);
    }
    expect(first('ctrl+d')).toBe('Send Ctrl+D');
    expect(first('send break')).toBe('Send BREAK');
  });

  it('ranks what cannot be used now below what can, but above an offer to connect', () => {
    const [command] = buildCatalogResults({
      ...emptyCatalog,
      activeConnected: false,
      commands: [{ id: 'c', label: 'cache', command: 'flush', sendEnter: true }],
    });
    expect(ranked('cache', [command!, saved('host', 'cache-01'), saved('host', 'web-01', 'cache.example.test')])).toEqual([
      'host cache-01',
      'host web-01',
      'command cache',
      'quick-connect Connect to cache',
    ]);
    // Not when the word is not even in its name.
    expect(ranked('ftp').slice(0, 2)).toEqual(['quick-connect Connect to ftp', 'action Toggle file browser']);
  });

  it('ranks a word in the name above a part of a word', () => {
    const container = { ...saved('host', 'node-exporter'), kind: 'environment', priority: 140 } as LauncherResult;
    expect(ranked('port', [container]).slice(0, 2)).toEqual(['action Open port forwarding', 'environment node-exporter']);
  });

  it('ranks session history below every other result', () => {
    const history = [session('web-01', 'completed'), session('web-01', 'active')];
    expect(
      ranked('web-01', [saved('host', 'web-01'), saved('tab', 'web-01'), saved('workspace', 'Night', 'web-01')], history),
    ).toEqual([
      'host web-01',
      'tab web-01',
      'workspace Night',
      'quick-connect Connect to web-01',
      'history web-01',
      'history web-01',
    ]);
    expect(ranked('logs', [], [session('logs', 'active')])[0]).toBe('action Open session history');
  });
});

describe('quick launcher actions', () => {
  const found = (query: string, sourceControl = true) =>
    selectQuickLauncherItems(buildActionResults({ ...noSession, sourceControl }), query).map(({ label }) => label);

  it('finds the panels by the names the sidebar gives them', () => {
    expect(found('workloads')).toEqual(['Open workloads']);
    expect(found('containers vms')).toEqual(['Open workloads']);
    expect(found('source control')).toEqual(['Open source control']);
    expect(found('source control', false)).toEqual([]);
  });

  it('lists scripts and find once, and settings by what is in them', () => {
    expect(found('scripts')).toEqual(['Run a script on hosts…']);
    expect(found('find')).toEqual(['Find in terminal']);
    for (const word of ['theme', 'dark mode', 'paste', 'right-click', 'import']) {
      expect(found(word), word).toContain('Open settings');
    }
  });

  it('offers the way to the open files only while there are some', () => {
    const toFiles = 'Switch between terminal and open files';
    expect(found('switch')).not.toContain(toFiles);
    const withFile = buildActionResults({ ...noSession, activeEditor: true });
    expect(selectQuickLauncherItems(withFile, 'switch').map(({ label }) => label)).toContain(toFiles);
  });
});

describe('quick launcher catalog', () => {
  it('resolves command groups and keeps stale command text out of secret results', () => {
    const group = { id: 'ops', name: 'Operations' };
    const results = buildCatalogResults({
      ...emptyCatalog,
      commandGroups: [DEFAULT_COMMAND_GROUP, group],
      shownCommandGroup: group.id,
      commands: [
        { id: 'one', label: 'Status', command: 'status', groupId: group.id, sendEnter: true },
        { id: 'two', label: 'Other', command: 'ls', groupId: 'removed', sendEnter: false },
        { id: 'three', label: 'Enable', command: 'stale text', groupId: group.id, secretId: 's1', sendEnter: true },
      ],
    });

    expect(results).toMatchObject([
      { detail: 'Operations · Run · status', showWhenEmpty: true },
      { detail: 'Default · Insert · ls', showWhenEmpty: false },
      { detail: 'Operations · Types secret', showWhenEmpty: true },
    ]);
    expect(results[2]!.keywords).not.toContain('stale text');
  });

  it('does not find every SSH host by the path of its config file', () => {
    const results = buildCatalogResults({
      ...emptyCatalog,
      sshHosts: [
        {
          alias: 'web-01', aliases: ['web-01'], file: '/home/deploy/.ssh/config', description: 'Front end',
          resolved: { hostname: '10.0.0.1', user: 'root' },
        },
      ] as unknown as SshHostEntry[],
    });
    const found = (query: string) => selectQuickLauncherItems(results, query).map(({ label }) => label);
    for (const word of ['home', 'deploy', 'config']) expect(found(word), word).toEqual([]);
    for (const word of ['web', 'front', '10.0', 'root']) expect(found(word), word).toEqual(['web-01']);
  });

  it('does not offer an ad-hoc connection for a known environment name', () => {
    const query = { ...noQuery, environmentNames: new Set(['lab-switch']) };
    expect(buildQueryResults({ ...query, directTarget: ' Lab-Switch ' })).toEqual([]);
    expect(buildQueryResults({ ...query, directTarget: ' admin@lab-switch ' })).toMatchObject([
      { kind: 'quick-connect', target: 'admin@lab-switch' },
    ]);
  });

  it('shows why a system SSH session cannot use SFTP and omits unavailable key commands', () => {
    const actions = buildActionResults({
      ...noSession,
      activeLine: 'ready',
      activeSystemOpenSsh: true,
    });
    expect(actions.find(({ id }) => id === 'action:sftp')?.disabledReason).toMatch(/system OpenSSH/);
    expect(actions.find(({ id }) => id === 'keymap:terminal.send-break')).toBeUndefined();
    expect(actions.find(({ id }) => id === 'keymap:terminal.send-text-file')).toBeDefined();
  });
});
