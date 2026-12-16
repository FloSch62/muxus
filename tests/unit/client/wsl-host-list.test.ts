import { beforeEach, describe, expect, it } from 'vitest';
import type { SshHostEntry } from '@muxus/shared';
import { canDrop, targetPath } from '../../../client/src/components/sidebar/tree-dnd.js';
import { deleteFolderPlan, folderRewritePlan, moveHostsPlan } from '../../../client/src/components/sidebar/folder-mutations.js';
import { canDropOnSection, hostSections } from '../../../client/src/host-sections.js';
import { buildHostTree, flattenVisibleTree, UNFILED_KEY, UNPLACED_KEY } from '../../../client/src/host-tree.js';
import { buildHostListTree, buildHostScopeTree } from '../../../client/src/host-views.js';
import { wslLauncherHosts } from '../../../client/src/local-shell-launchers.js';
import {
  bestManagedHostMatch,
  groupManagedHosts,
  isSavedManagedHost,
  managedHostDisplayName,
  managedHostKey,
  wslManagedHosts,
  type ManagedHost,
} from '../../../client/src/managed-hosts.js';
import { connectManagedHost } from '../../../client/src/session-actions.js';
import { usePrefsStore, type LocalShellProfileConfig, type WslHostPlacement } from '../../../client/src/state/prefs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { placeWslHosts, wslSortOrders } from '../../../client/src/wsl-host-placement.js';

const ROOT = '/home/test/.ssh/config';
const OTHER = '/home/test/.ssh/lab.conf';

function sshHost(alias: string, group?: string, sortOrder?: number, file = ROOT): SshHostEntry {
  return {
    alias,
    aliases: [alias],
    file,
    line: 1,
    options: {},
    resolved: { hostname: alias, identityFiles: [], proxyJump: [] },
    metadata: { profileId: alias, connectCount: 0, group, sortOrder },
  } as unknown as SshHostEntry;
}

const launcher = (id: string, name: string, args: string[]): LocalShellProfileConfig => ({
  id,
  name,
  shell: 'wsl.exe',
  args,
  cwd: '',
  startupCommand: '',
});

const AUTOMATIC = [launcher('wsl:Containerlab', 'Containerlab', ['-d', 'Containerlab']), launcher('wsl:Ubuntu', 'Ubuntu', ['-d', 'Ubuntu'])];
const INSTALLED = [{ name: 'Containerlab' }, { name: 'Ubuntu' }];

function distributions(placement: Record<string, WslHostPlacement> = {}): ManagedHost[] {
  return wslManagedHosts(AUTOMATIC, wslLauncherHosts(AUTOMATIC, INSTALLED), placement, AUTOMATIC);
}

function tree(hosts: readonly SshHostEntry[], wsl: readonly ManagedHost[], knownFolders: readonly string[] = []) {
  return buildHostTree(groupManagedHosts(hosts, [], [ROOT, OTHER], ROOT, '', wsl), {
    knownFolders,
    fileGroups: 'merged',
  });
}

/** The rows as the list reads top to bottom: a folder as `[name]`, a host indented by its depth. */
function rows(built: ReturnType<typeof tree>, unfolded: (key: string) => boolean = () => true): string[] {
  return flattenVisibleTree(built, unfolded).map((row) =>
    row.node.kind === 'host'
      ? `${'  '.repeat(row.depth)}${managedHostDisplayName(row.node.host)}`
      : `${'  '.repeat(row.depth)}[${row.node.kind === 'session' ? '' : row.node.label}]`,
  );
}

describe('a WSL distribution as a host of the list', () => {
  it('is a host with the key its sessions are kept under', () => {
    const [lab, ubuntu] = distributions();
    expect(lab && managedHostKey(lab)).toBe('wsl:containerlab');
    expect(ubuntu && managedHostDisplayName(ubuntu)).toBe('Ubuntu');
    expect(lab?.kind === 'wsl' && lab.entry.automatic).toBe(true);
    expect(distributions().some(isSavedManagedHost)).toBe(false);
  });

  it('is the saved profile that stands for it, where one does', () => {
    const saved = launcher('mine', 'Lab', ['-d', 'Containerlab']);
    const launchers = [saved, AUTOMATIC[1]!];
    const [lab] = wslManagedHosts(launchers, wslLauncherHosts(launchers, INSTALLED), {}, [AUTOMATIC[1]!]);
    expect(lab && managedHostDisplayName(lab)).toBe('Lab');
    expect(lab?.kind === 'wsl' && lab.entry.automatic).toBe(false);
    expect(lab && managedHostKey(lab)).toBe('wsl:containerlab');
  });

  it('is filed in the folder it was put in', () => {
    const [lab, ubuntu] = distributions({ 'wsl:containerlab': { group: 'Labs/Local' } });
    expect(lab?.entry.metadata?.group).toBe('Labs/Local');
    expect(ubuntu?.entry.metadata?.group).toBeUndefined();
  });

  it('is found by a search for its name or for WSL', () => {
    const find = (needle: string) =>
      groupManagedHosts([sshHost('web-01')], [], [ROOT], ROOT, needle, distributions())
        .flatMap((group) => group.hosts)
        .map(managedHostDisplayName);
    expect(find('ubun')).toEqual(['Ubuntu']);
    expect(find('wsl')).toEqual(['Containerlab', 'Ubuntu']);
    expect(find('web')).toEqual(['web-01']);
    expect(bestManagedHostMatch(distributions(), 'contain')?.kind).toBe('wsl');
  });
});

describe('the host list without headings of its own', () => {
  it('lists the hosts that are in no folder directly, after the folders', () => {
    const built = tree(
      [sshHost('web-01', 'Production'), sshHost('loose'), sshHost('lab-01', undefined, undefined, OTHER)],
      distributions({ 'wsl:containerlab': { sortOrder: 0.5 }, 'wsl:ubuntu': { sortOrder: 1.5 } }),
    );
    expect(rows(built)).toEqual(['[Production]', '  web-01', 'Containerlab', 'Ubuntu', 'lab-01', 'loose']);
    // One run, whichever ssh_config file a host comes from, with no row of its own.
    expect(built.roots.map((root) => root.key)).toEqual(['folder:production', UNFILED_KEY]);
    expect(built.hosts).toHaveLength(5);
  });

  it('lists a distribution nobody has placed yet first, above the folders', () => {
    const hosts = [sshHost('web-01', 'Production'), sshHost('loose')];
    const found = tree(hosts, distributions());
    expect(rows(found)).toEqual(['Containerlab', 'Ubuntu', '[Production]', '  web-01', 'loose']);
    expect(found.roots.map((root) => root.key)).toEqual([UNPLACED_KEY, 'folder:production', UNFILED_KEY]);
    // Once it was given a place among the hosts, or a folder, it is listed there.
    const placed = tree(hosts, distributions({ 'wsl:containerlab': { sortOrder: 0.5 }, 'wsl:ubuntu': { group: 'Production' } }));
    expect(rows(placed)).toEqual(['[Production]', '  Ubuntu', '  web-01', 'Containerlab', 'loose']);
    expect(placed.roots.map((root) => root.key)).toEqual(['folder:production', UNFILED_KEY]);
  });

  it('keeps a heading for nothing but a folder somebody made', () => {
    const built = tree([sshHost('loose')], distributions());
    expect(flattenVisibleTree(built, () => true).every((row) => row.node.kind === 'host')).toBe(true);
    expect(flattenVisibleTree(built, () => false).map((row) => row.key)).toEqual([
      'wsl:containerlab',
      'wsl:ubuntu',
      'ssh:loose',
    ]);
  });

  it('lists a distribution inside the folder it is filed in', () => {
    const built = tree([sshHost('web-01', 'Labs')], distributions({ 'wsl:ubuntu': { group: 'Labs' } }));
    expect(rows(built)).toEqual(['Containerlab', '[Labs]', '  Ubuntu', '  web-01']);
  });

  it('makes a folder of one that only a distribution is in', () => {
    const built = tree([], distributions({ 'wsl:ubuntu': { group: 'Local/Linux' } }));
    expect(rows(built)).toEqual(['Containerlab', '[Local]', '  [Linux]', '    Ubuntu']);
  });

  it('puts the hosts where they were dragged to, a distribution between saved ones', () => {
    const built = tree(
      [sshHost('a', undefined, 0), sshHost('b', undefined, 1)],
      distributions({ 'wsl:ubuntu': { sortOrder: 0.5 }, 'wsl:containerlab': { sortOrder: -0.5 } }),
    );
    expect(rows(built)).toEqual(['Containerlab', 'a', 'Ubuntu', 'b']);
  });

  it('has no heading in the flat list by name, nor above the hosts of a scope', () => {
    const built = tree([sshHost('web-01', 'Production'), sshHost('loose')], distributions());
    const list = buildHostListTree(built, { grouping: 'name', liveKeys: new Set(), now: 0 });
    expect(rows(list)).toEqual(['Containerlab', 'loose', 'Ubuntu', 'web-01']);
    const scope = buildHostScopeTree(built, '');
    // A scope lists its folders to step into, folded, and every host below it after them.
    expect(rows(scope.tree, () => false)).toEqual(['[Production]', 'Containerlab', 'loose', 'Ubuntu', 'web-01']);
  });

  it('names the kinds of hosts when the list is grouped by kind', () => {
    const built = tree([sshHost('loose')], distributions());
    const list = buildHostListTree(built, { grouping: 'kind', liveKeys: new Set(), now: 0 });
    expect(rows(list)).toEqual(['[SSH]', '  loose', '[WSL]', '  Containerlab', '  Ubuntu']);
  });
});

describe('filing a distribution in a folder', () => {
  beforeEach(() => usePrefsStore.setState(usePrefsStore.getInitialState()));

  it('lets a host leave its folder by being dropped beside one that is in none', () => {
    const built = tree([sshHost('web-01', 'Production'), sshHost('loose')], distributions());
    const beside = { kind: 'host-edge', hostKey: 'ssh:loose', parentKey: UNFILED_KEY, edge: 'after' } as const;
    expect(targetPath(beside, built)).toBe('');
    expect(canDrop({ kind: 'host', hosts: [{ hostKey: 'ssh:web-01', parentKey: 'folder:production' }] }, beside, built)).toBe(true);
    // A distribution goes into a folder like any host, and among the hosts that are in none.
    const fresh = { kind: 'host', hosts: [{ hostKey: 'wsl:ubuntu', parentKey: UNPLACED_KEY }] } as const;
    expect(canDrop(fresh, { kind: 'into-folder', folderKey: 'folder:production' }, built)).toBe(true);
    expect(canDrop(fresh, beside, built)).toBe(true);
    // Those not placed yet have no order to drop anything into.
    const amongFresh = { kind: 'host-edge', hostKey: 'wsl:containerlab', parentKey: UNPLACED_KEY, edge: 'before' } as const;
    expect(canDrop(fresh, amongFresh, built)).toBe(false);
    expect(canDrop({ kind: 'host', hosts: [{ hostKey: 'ssh:loose', parentKey: UNFILED_KEY }] }, amongFresh, built)).toBe(false);
  });

  it('plans a move, a folder rename and a folder removal for a distribution as for a saved host', () => {
    const hosts = distributions({ 'wsl:ubuntu': { group: 'Labs/Local' } });
    const names = (plan: readonly { host: ManagedHost; group: string | null }[]) =>
      plan.map((move) => [managedHostKey(move.host), move.group]);
    expect(names(moveHostsPlan(hosts, 'Labs'))).toEqual([
      ['wsl:containerlab', 'Labs'],
      ['wsl:ubuntu', 'Labs'],
    ]);
    expect(names(folderRewritePlan(hosts, 'Labs', 'Lab'))).toEqual([['wsl:ubuntu', 'Lab/Local']]);
    expect(names(deleteFolderPlan(hosts, 'Labs/Local'))).toEqual([['wsl:ubuntu', 'Labs']]);
    expect(names(deleteFolderPlan(hosts, 'Labs'))).toEqual([['wsl:ubuntu', 'Local']]);
  });

  it('keeps the folder and the place of a distribution with the preferences', () => {
    placeWslHosts(new Map([['wsl:ubuntu', { group: 'Labs' }]]));
    placeWslHosts(new Map([['wsl:ubuntu', { sortOrder: 1.5 }], ['wsl:containerlab', { sortOrder: 0.5 }]]));
    expect(usePrefsStore.getState().wslHostPlacement).toEqual({
      'wsl:ubuntu': { group: 'Labs', sortOrder: 1.5 },
      'wsl:containerlab': { sortOrder: 0.5 },
    });
    // Out of every folder again: only its place is left.
    placeWslHosts(new Map([['wsl:ubuntu', { group: null }]]));
    expect(usePrefsStore.getState().wslHostPlacement['wsl:ubuntu']).toEqual({ sortOrder: 1.5 });
    expect(distributions(usePrefsStore.getState().wslHostPlacement)[1]?.entry.metadata?.group).toBeUndefined();
  });

  it('numbers distributions between the saved hosts around them', () => {
    const order = (keys: string[]) =>
      Object.fromEntries(wslSortOrders(keys.map((key) => ({ key, wsl: key.startsWith('wsl:') }))));
    // The saved hosts are numbered 0, 1, 2 by the server, in the order sent.
    expect(order(['ssh:a', 'wsl:u', 'ssh:b', 'ssh:c'])).toEqual({ 'wsl:u': 0.5 });
    expect(order(['wsl:u', 'ssh:a'])).toEqual({ 'wsl:u': -0.5 });
    expect(order(['ssh:a', 'wsl:u'])).toEqual({ 'wsl:u': 0.5 });
    const two = order(['ssh:a', 'wsl:u', 'wsl:c', 'ssh:b']);
    expect(two['wsl:u']).toBeGreaterThan(0);
    expect(two['wsl:c']).toBeGreaterThan(two['wsl:u']!);
    expect(two['wsl:c']).toBeLessThan(1);
    expect(order(['wsl:u', 'wsl:c'])['wsl:u']).toBeLessThan(order(['wsl:u', 'wsl:c'])['wsl:c']!);
  });
});

describe('the hosts tab without headings of its own', () => {
  it('shows the hosts that are in no folder as one section without a heading, which takes drops', () => {
    const built = tree([sshHost('web-01', 'Production'), sshHost('loose')], distributions());
    const sections = hostSections(built);
    expect(sections.map((section) => [section.label, section.headless ?? false])).toEqual([
      ['WSL', true],
      ['Production', false],
      ['Hosts', true],
    ]);
    const [unplaced, , unfiled] = sections as [(typeof sections)[number], unknown, (typeof sections)[number]];
    expect(unplaced.hosts.map(managedHostKey)).toEqual(['wsl:containerlab', 'wsl:ubuntu']);
    // Nothing is dropped among those not placed yet; one of them is placed by being dropped elsewhere.
    expect(canDropOnSection({ kind: 'host', hosts: [{ hostKey: 'wsl:ubuntu', parentKey: unplaced.key }] }, unplaced)).toBe(false);
    expect(canDropOnSection({ kind: 'host', hosts: [{ hostKey: 'wsl:ubuntu', parentKey: unplaced.key }] }, unfiled)).toBe(true);
    expect(unfiled.hosts.map(managedHostKey)).toEqual(['ssh:loose']);
    expect(
      canDropOnSection({ kind: 'host', hosts: [{ hostKey: 'ssh:web-01', parentKey: 'folder:production' }] }, unfiled),
    ).toBe(true);
    expect(unfiled.path).toBe('');
  });
});

describe('opening a distribution from the host list', () => {
  beforeEach(() => useTabsStore.setState(useTabsStore.getInitialState()));

  it('opens its login shell', () => {
    const [lab] = distributions();
    connectManagedHost(lab!);
    const [tab] = useTabsStore.getState().tabs;
    expect(tab?.profile).toMatchObject({ kind: 'local', shell: 'wsl.exe', args: ['-d', 'Containerlab'] });
    expect(tab?.title).toBe('Containerlab');
  });
});
