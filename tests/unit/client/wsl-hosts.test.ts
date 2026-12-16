import { describe, expect, it } from 'vitest';
import { environmentProfile } from '../../../client/src/environment-sessions.js';
import { localEnterProfile } from '../../../client/src/environment-hosts.js';
import { wslLauncherHosts, wslStateLabel } from '../../../client/src/local-shell-launchers.js';
import { buildSidebarSessions, listRexHosts, sidebarTabHostKey, type SidebarTab } from '../../../client/src/sidebar-sessions.js';
import type { EnvironmentHost } from '../../../client/src/state/environments.js';
import type { LocalShellProfileConfig } from '../../../client/src/state/prefs.js';
import { rexLinkOf, type RexHostRecord } from '../../../client/src/state/rex-hosts.js';
import type { TerminalTab } from '../../../client/src/state/tabs.js';
import {
  isWslHostKey,
  tabWslDistribution,
  useWslStore,
  wslEnvironmentHost,
  wslHostKey,
  wslProfile,
  wslRunning,
} from '../../../client/src/wsl-hosts.js';

const launcher = (id: string, name: string, args: string[], shell = 'wsl.exe'): LocalShellProfileConfig => ({
  id,
  name,
  shell,
  args,
  cwd: '',
  startupCommand: '',
});
const LAB = wslEnvironmentHost('Containerlab');
const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };
const record = (host: EnvironmentHost, sessions: RexHostRecord['sessions'] = []): RexHostRecord => ({
  key: host.key,
  label: host.label,
  ...(host.wsl ? { wsl: host.wsl } : {}),
  running: true,
  sessions,
  seenAt: 1,
});

describe('a WSL distribution as a host', () => {
  it('has a key of its own, whatever case its name is written in', () => {
    expect(wslHostKey('Containerlab')).toBe('wsl:containerlab');
    expect(isWslHostKey(wslHostKey('Ubuntu'))).toBe(true);
    expect(isWslHostKey('local')).toBe(false);
    expect(LAB).toEqual({ key: 'wsl:containerlab', label: 'Containerlab', wsl: 'Containerlab' });
  });

  it('shows what runs in it through a profile that names it as a shell profile does', () => {
    expect(wslProfile('Ubuntu', { kind: 'rex', session: 's1' })).toEqual({
      kind: 'local',
      shell: 'wsl.exe',
      args: ['-d', 'Ubuntu'],
      environment: { kind: 'rex', session: 's1' },
    });
    const container = { kind: 'container', runtime: 'docker', container: 'node1' } as const;
    expect(environmentProfile(LAB, container)).toEqual(wslProfile('Containerlab', container));
    expect(environmentProfile(LOCAL, container)).toEqual({ kind: 'local', environment: container });
  });

  it('is told from the tab: by the launch, or for plain wsl.exe by what the server said', () => {
    const tab = (profile: TerminalTab['profile'], wsl?: { distribution: string }) => ({ profile, wsl });
    expect(tabWslDistribution(tab({ kind: 'local', shell: 'wsl.exe', args: ['-d', 'Ubuntu'] }))).toBe('Ubuntu');
    expect(tabWslDistribution(tab({ kind: 'local', shell: 'wsl.exe' }, { distribution: 'Containerlab' }))).toBe('Containerlab');
    expect(tabWslDistribution(tab({ kind: 'local', shell: 'wsl.exe' }))).toBeUndefined();
    expect(tabWslDistribution(tab({ kind: 'local', shell: 'pwsh.exe' }))).toBeUndefined();
    expect(tabWslDistribution(tab({ kind: 'ssh', target: 'box' }))).toBeUndefined();
  });

  it('is read only while it runs', () => {
    useWslStore.getState().set([
      { name: 'Containerlab', isDefault: true, running: true },
      { name: 'Ubuntu', isDefault: false, running: false },
      { name: 'Debian', isDefault: false },
    ]);
    expect(wslRunning('containerlab')).toBe(true);
    expect(wslRunning('Ubuntu')).toBe(false);
    // WSL did not say: it is taken to run.
    expect(wslRunning('Debian')).toBe(true);
    expect(wslRunning('Fedora')).toBe(false);
    useWslStore.getState().set([]);
  });

  it('has no connection to make: its sessions are offline until it is seen to run', () => {
    expect(rexLinkOf({}, LAB)).toEqual({ state: 'offline' });
    expect(rexLinkOf({ [LAB.key]: { state: 'live' } }, LAB)).toEqual({ state: 'live' });
    expect(rexLinkOf({}, LOCAL)).toEqual({ state: 'live' });
  });

  it('keeps a workload as a shell profile that enters it from inside the distribution', () => {
    const target = { kind: 'container', runtime: 'docker', container: 'node1' } as const;
    const plain = localEnterProfile('node1', target);
    expect(localEnterProfile('node1', target, 'Lab')).toEqual({
      ...plain,
      shell: 'wsl.exe',
      args: ['-d', 'Lab', '--cd', '~', '--exec', plain.shell, ...plain.args],
    });
  });
});

describe('the rows that stand for a distribution', () => {
  const installed = [{ name: 'Containerlab' }, { name: 'Ubuntu' }];

  it('are the first launchers that open each one in its login shell, as its own user', () => {
    const hosts = wslLauncherHosts(
      [
        launcher('pwsh', 'PowerShell', [], 'pwsh.exe'),
        launcher('top', 'Lab top', ['-d', 'Containerlab', '--exec', 'top']),
        launcher('root', 'Lab as root', ['-d', 'containerlab', '-u', 'root']),
        launcher('gone', 'Debian', ['-d', 'Debian']),
        launcher('auto-lab', 'Containerlab', ['-d', 'Containerlab']),
        launcher('auto-ubuntu', 'Ubuntu', ['-d', 'Ubuntu']),
        launcher('default', 'WSL', []),
      ],
      installed,
    );
    // One that runs a command there, or enters as another user, is something in the distribution.
    expect([...hosts]).toEqual([
      ['auto-lab', wslEnvironmentHost('Containerlab')],
      ['auto-ubuntu', wslEnvironmentHost('Ubuntu')],
    ]);
    expect([...wslLauncherHosts([launcher('a', 'Lab', ['-d', 'CONTAINERLAB', '--cd', '~']), launcher('b', 'Lab 2', ['-d', 'Containerlab'])], installed).keys()]).toEqual(['a']);
  });

  it('say in a few words whether the distribution runs, and why', () => {
    expect(wslStateLabel({})).toBeUndefined();
    expect(wslStateLabel({ running: false })).toBe('Stopped');
    expect(wslStateLabel({ running: true })).toBe('Running');
    expect(wslStateLabel({ running: true, kept: true, sessions: 2 })).toBe('Kept running');
    expect(wslStateLabel({ running: true, sessions: 1 })).toBe('Kept running for its session');
    expect(wslStateLabel({ running: true, sessions: 3 })).toBe('Kept running for its 3 sessions');
  });
});

describe('what the sidebar lists beneath a distribution', () => {
  const tab = (id: string, hostKey: string, extra: Partial<SidebarTab> = {}): SidebarTab => ({
    id,
    hostKey,
    title: id,
    status: 'connected',
    ...extra,
  });
  const session = { id: 's1', label: 'work', windows: [{ id: 'w1', label: 'w', terminals: [{ id: 'b1', label: 'zsh' }], layout: { terminal: 'b1' } }] };
  const tabs = [tab('t1', LAB.key), tab('t2', 'wsl:ubuntu'), tab('t3', 'local')];

  it('files a tab under its distribution, whatever it shows there', () => {
    const local = { id: 'a', profile: { kind: 'local' } } as TerminalTab;
    const shell = { id: 'b', profile: { kind: 'local', shell: 'wsl.exe', args: ['-d', 'Ubuntu'] } } as TerminalTab;
    const kept = { id: 'c', profile: wslProfile('Containerlab', { kind: 'rex', session: 's1' }) } as TerminalTab;
    expect(sidebarTabHostKey(local)).toBe('local');
    expect(sidebarTabHostKey(shell)).toBe('wsl:ubuntu');
    expect(sidebarTabHostKey(kept)).toBe('wsl:containerlab');
  });

  it('is its sessions and its tabs, and it is no unsaved host', () => {
    const listing = { host: LAB, record: record(LAB, [session]), link: { state: 'live' } as const };
    const built = buildSidebarSessions({ listings: [listing], hostKeys: new Set(), wslKeys: new Set([LAB.key, 'wsl:ubuntu']), tabs });
    expect(built.byKey.get(LAB.key)!.rows.map((row) => row.label)).toEqual(['work', 't1']);
    expect(built.byKey.get('wsl:ubuntu')!.tabIds).toEqual(['t2']);
    expect(built.byKey.get('local')!.tabIds).toEqual(['t3']);
    expect(built.unsaved).toEqual([]);
    expect(built.active.has(LAB.key)).toBe(true);
  });

  it('goes to this computer where the distribution has no row', () => {
    const built = buildSidebarSessions({ listings: [], hostKeys: new Set(), wslKeys: new Set([LAB.key]), tabs });
    expect(built.byKey.get('local')!.tabIds).toEqual(['t2', 't3']);
    expect(built.byKey.has('wsl:ubuntu')).toBe(false);
    const none = buildSidebarSessions({ listings: [], hostKeys: new Set(), tabs });
    expect(none.byKey.get('local')!.tabIds).toEqual(['t1', 't2', 't3']);
  });

  it('lists the sessions of a distribution only while it has a row', () => {
    const records = { [LAB.key]: record(LAB, [session]) };
    const list = (hosts: Map<string, EnvironmentHost>) =>
      listRexHosts({ order: [LAB.key], records, links: {}, hosts, local: LOCAL, configReady: true, savedReady: true });
    expect(list(new Map())).toEqual([]);
    expect(list(new Map([[LAB.key, LAB]]))).toEqual([{ host: LAB, record: records[LAB.key], link: { state: 'offline' } }]);
  });
});
