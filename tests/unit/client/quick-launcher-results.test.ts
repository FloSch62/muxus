import { describe, expect, it } from 'vitest';
import type { ForwardInfo, SavedHostProfile, SessionLogSummary, SshHostEntry, WorkspaceSummary } from '@muxus/shared';
import { DEFAULT_COMMAND_GROUP } from '../../../client/src/command-buttons.js';
import {
  buildActionResults,
  buildCatalogResults,
  buildQueryResults,
  type LauncherResult,
} from '../../../client/src/components/quick-launcher-results.js';
import { selectQuickLauncherItems } from '../../../client/src/quick-launcher.js';
import type { TerminalTab } from '../../../client/src/state/tabs.js';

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
  editingHost: false,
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
  recentTabIds: [],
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

describe('quick launcher before anything is typed', () => {
  const tab = (id: string, target: string, patch: object = {}) =>
    ({ id, title: target, status: 'connected', profile: { kind: 'ssh', target }, editorPaths: [], ...patch }) as unknown as TerminalTab;
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const sshHost = (alias: string, lastConnectedAt?: string) =>
    ({
      alias,
      aliases: [alias],
      file: 'config',
      resolved: { hostname: `${alias}.test` },
      metadata: { group: 'Production/Data', connectCount: lastConnectedAt ? 1 : 0, lastConnectedAt },
    }) as unknown as SshHostEntry;
  const workspace = (id: string, lastOpenedAt: string) =>
    ({ id, name: id, updatedAt: lastOpenedAt, lastOpenedAt }) as WorkspaceSummary;
  const start = (catalog: object, query = '') =>
    selectQuickLauncherItems(buildCatalogResults({ ...emptyCatalog, ...catalog }), query);
  const ids = (catalog: object, query = '') => start(catalog, query).map(({ id }) => id);

  it('starts with the tab before, and leaves out the one in front', () => {
    const tabs = [tab('a', 'web-01'), tab('b', 'web-02'), tab('c', 'db'), tab('d', 'web-01', { status: 'closed' })];
    const catalog = { tabs, activeId: 'a', recentTabIds: ['a', 'c', 'd'] };
    expect(ids(catalog)).toEqual(['tab:c', 'tab:d', 'tab:b']);
    // Typed, every tab is found, the one in front first.
    expect(ids(catalog, 'web')).toEqual(['tab:a', 'tab:b', 'tab:d']);
  });

  it('goes back to the host monitor, but lets a typed word open other things first', () => {
    const monitor = { id: 'm', title: 'Host monitor', status: 'idle', profile: null, view: 'monitor', editorPaths: [] };
    const catalog = { tabs: [tab('a', 'web-01'), monitor], activeId: 'a', recentTabIds: ['a', 'm'], sshHosts: [sshHost('monitor-db')] };
    expect(ids(catalog)).toEqual(['tab:m']);
    expect(ids(catalog, 'monitor')).toEqual(['host:ssh:monitor-db', 'tab:m']);
  });

  it('goes on with the hosts used last that are not open, then the other workspaces', () => {
    const savedHost = (id: string, lastConnectedAt: string) =>
      ({ id, name: id, kind: 'telnet', profile: { kind: 'telnet', host: id, port: 23 }, metadata: { connectCount: 1, lastConnectedAt } }) as unknown as SavedHostProfile;
    const catalog = {
      tabs: [tab('a', 'web-01')],
      activeId: 'a',
      sshHosts: [sshHost('old', daysAgo(5)), sshHost('never'), sshHost('web-01', daysAgo(0)), sshHost('db-01', daysAgo(0))],
      savedHosts: [savedHost('switch', daysAgo(1))],
      workspaces: [workspace('Lab', daysAgo(0)), workspace('Old', daysAgo(9)), workspace('Night', daysAgo(1))],
      activeWorkspaceId: 'Lab',
      localShellProfiles: [{ id: 'bash', name: 'Bash', shell: 'bash', args: [], cwd: '', startupCommand: '' }],
    };
    const results = start(catalog);
    expect(results.map(({ id }) => id)).toEqual([
      'host:ssh:db-01',
      'host:profile:switch',
      'host:ssh:old',
      'workspace:Night',
      'workspace:Old',
      'local-shell:bash',
    ]);
    expect(results.slice(0, 3).map(({ detailWhenEmpty }) => detailWhenEmpty)).toEqual([
      'Production / Data · last used today',
      'last used yesterday',
      'Production / Data · last used 5 days ago',
    ]);
    const many = Array.from({ length: 12 }, (_, index) => sshHost(`host-${index}`, daysAgo(index)));
    expect(ids({ sshHosts: many })).toEqual(many.slice(0, 8).map(({ alias }) => `host:ssh:${alias}`));
    expect(ids({ sshHosts: many }, 'host-11')).toEqual(['host:ssh:host-11']);
  });

  it('offers a host of which only the file browser is open', () => {
    const files = tab('a', 'web-01', { tool: 'files' });
    const catalog = { activeId: 'a', sshHosts: [sshHost('web-01', daysAgo(0))] };
    expect(ids({ ...catalog, tabs: [files] })).toEqual(['host:ssh:web-01']);
    expect(ids({ ...catalog, tabs: [files, tab('b', 'web-01')] })).toEqual(['tab:b']);
  });

  it('leaves out the file in front of you', () => {
    const file = { editorPaths: ['/etc/hosts'], activeEditorPath: '/etc/hosts' };
    expect(ids({ tabs: [tab('a', 'web-01', file)], activeId: 'a' })).toEqual([]);
    expect(ids({ tabs: [tab('a', 'web-01', { ...file, terminalShown: true })], activeId: 'a' })).toEqual(['editor:a:/etc/hosts']);
  });

  it('shows the folder and kind of a running terminal, and is still found by its state and address', () => {
    const tabs = [tab('a', 'web-01', { terminalCwd: '/var/log' }), tab('b', 'web-01', { status: 'closed', terminalCwd: '/srv' })];
    expect(start({ tabs }).map(({ shownDetail }) => shownDetail)).toEqual(['/var/log · SSH', undefined]);
    expect(ids({ tabs }, 'connected web-01')).toContain('tab:a');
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

  it('leads to the hosts by the name of their tab, and does not open a second editor', () => {
    expect(found('hosts')[0]).toBe('Open hosts tab');
    // "Sessions" was its name before. No session ends by typing that and Enter.
    expect(found('sessions')).toContain('Force reconnect all remote sessions');
    expect(found('sessions')[0]).not.toBe('Force reconnect all remote sessions');
    expect(found('force')[0]).toBe('Force reconnect all remote sessions');
    expect(found('sessions')).toContain('Open hosts tab');
    const add = (editingHost: boolean) =>
      buildActionResults({ ...noSession, editingHost }).find(({ label }) => label === 'Add host…');
    expect(add(false)).toMatchObject({ disabledReason: undefined });
    expect(add(true)).toMatchObject({ disabledReason: 'Close the open host editor first' });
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
