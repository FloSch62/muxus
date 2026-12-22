import { describe, expect, it } from 'vitest';
import type { RexSession, RexTerminal, SshHostEntry } from '@muxus/shared';
import { sessionRowStatus } from '../../../client/src/components/sidebar/session-row-status.js';
import { groupManagedHosts, managedHostKey } from '../../../client/src/managed-hosts.js';
import {
  buildHostSessions,
  buildSidebarSessions,
  isSessionRowKey,
  listRexHosts,
  localRowMatches,
  narrowHostGroups,
  parseSidebarTabs,
  readAgo,
  rexSessionMatches,
  rexSessionNeighbour,
  shareSidebarSessions,
  sidebarTabs,
  sidebarTabsSignature,
  typedHostTabKey,
  type RexListing,
  type SidebarTab,
} from '../../../client/src/sidebar-sessions.js';
import type { EnvironmentHost } from '../../../client/src/state/environments.js';
import type { RexHostRecord, RexLink } from '../../../client/src/state/rex-hosts.js';
import type { TerminalTab } from '../../../client/src/state/tabs.js';

const terminal = (id: string, extra: Partial<RexTerminal> = {}): RexTerminal => ({ id: `block:${id}`, label: 'shell', ...extra });
const session = (id: string, terminals: RexTerminal[] = [terminal(id)]): RexSession => ({
  id: `session:${id}`,
  label: id,
  windows: [{ id: `window:${id}`, label: 'w', terminals, layout: { terminal: terminals[0]!.id } }],
});

const BUILD: EnvironmentHost = { key: 'ssh:build-01', label: 'build-01', profile: { kind: 'ssh', target: 'build-01' } };
const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };

const record = (host: EnvironmentHost, sessions: RexSession[], extra: Partial<RexHostRecord> = {}): RexHostRecord => ({
  key: host.key,
  label: host.label,
  ...(host.profile ? { profile: host.profile } : {}),
  running: true,
  sessions,
  seenAt: 1_000,
  ...extra,
});
const listing = (host: EnvironmentHost, sessions: RexSession[], link: RexLink = { state: 'live' }): RexListing => ({
  host,
  record: record(host, sessions),
  link,
});
const tab = (id: string, hostKey: string, extra: Partial<SidebarTab> = {}): SidebarTab => ({
  id,
  hostKey,
  title: id,
  status: 'connected',
  ...extra,
});

describe('sidebar status icons and labels', () => {
  const request = {
    unseen: false,
    records: [{ id: '', seq: 1, state: 'blocked', kind: 'permission', msg: 'Run tests?' }],
  } as const;

  it('uses the tab report only while connected, retaining the interruption reason', () => {
    const row = buildHostSessions({ key: BUILD.key, tabs: [tab('t', BUILD.key)] }).rows[0]!.row;
    if (row.kind !== 'tab') throw new Error('expected a tab');
    expect(sessionRowStatus(row, false, {})).toEqual({ icon: 'terminal' });
    const reports = { t: request };
    expect(sessionRowStatus(row, false, reports)).toMatchObject({
      icon: 'permission', label: 'Needs approval', hint: 'Waiting for your permission: Run tests?',
    });
    expect(sessionRowStatus({ ...row, status: 'connecting' }, false, reports)?.icon).toBe('connecting');
    expect(sessionRowStatus({ ...row, status: 'closed' }, false, reports)?.label).toBe('Disconnected');
    expect(sessionRowStatus({ ...row, status: 'interrupted', failure: 'Network down' }, false, reports))
      .toMatchObject({ label: 'Interrupted', hint: 'Network down' });
  });

  it.each([
    ['question', 'question', 'Needs input'],
    ['auth', 'auth', 'Sign in'],
    [undefined, 'waiting', 'Waiting for you'],
  ])('distinguishes blocked programs waiting for %s', (kind, icon, label) => {
    const work = session('work', [terminal('t', { status: { state: 'blocked', kind } })]);
    const row = buildHostSessions({ key: BUILD.key, rex: listing(BUILD, [work]), tabs: [] }).rows[0]!.row;
    expect(sessionRowStatus(row, false, {})).toMatchObject({ icon, label, color: 'warning' });
  });

  it('moves the most urgent status to the folded session and ignores stale reports', () => {
    const work = session('work', [
      terminal('one', { status: { state: 'working', progress: 64 } }),
      terminal('two'),
      terminal('three'),
    ]);
    work.server = 'tmux';
    const node = buildHostSessions({
      key: BUILD.key,
      rex: listing(BUILD, [work]),
      tabs: [
        tab('one', BUILD.key, { rex: { session: work.id, block: 'block:one' } }),
        tab('t', BUILD.key, { rex: { session: work.id, block: 'block:two' } }),
      ],
    }).rows[0]!;
    if (node.row.kind !== 'rex-session') throw new Error('expected a session');
    const reports = { t: request };
    expect(sessionRowStatus(node.row, true, reports)).toBeUndefined();
    expect(sessionRowStatus(node.row, false, reports)?.icon).toBe('permission');
    // A report from the server supersedes an old request from that same pane.
    expect(sessionRowStatus(node.row, false, { one: request })).toMatchObject({
      icon: 'working', progress: 64, label: 'Working 64%',
    });
    expect(sessionRowStatus({ ...node.row, live: false }, false, reports)?.icon).toBe('clock');
    expect(sessionRowStatus(node.children![1]!.row, false, reports)?.icon).toBe('permission');
    expect(sessionRowStatus(node.children![2]!.row, false, reports)).toEqual({ icon: 'unlinked', hint: 'Detached' });
  });

  it('keeps failures ahead of completion and restores the terminal after a tab result is seen', () => {
    const work = session('work', [
      terminal('one', { status: { state: 'done' } }),
      terminal('two', { status: { state: 'error' } }),
    ]);
    const rows = buildHostSessions({ key: BUILD.key, rex: listing(BUILD, [work]), tabs: [tab('t', BUILD.key)] }).rows;
    expect(sessionRowStatus(rows[0]!.row, false, {})?.label).toBe('Failed');
    expect(sessionRowStatus(rows[0]!.children![0]!.row, false, {})?.label).toBe('Done');
    const records = [{ id: '', seq: 2, state: 'done' }] as const;
    expect(sessionRowStatus(rows[1]!.row, false, { t: { records, unseen: true } })?.icon).toBe('done');
    expect(sessionRowStatus(rows[1]!.row, false, { t: { records, unseen: false } })?.icon).toBe('terminal');
  });
});

describe('the rows beneath a host', () => {
  it('list its Rex sessions first, then the tabs that show none of them', () => {
    const work = session('work');
    const logs = session('logs', [terminal('tail', { process: 'tail' }), terminal('less', { title: 'less app.log' })]);
    const built = buildHostSessions({
      key: BUILD.key,
      rex: listing(BUILD, [work, logs]),
      tabs: [
        tab('t1', BUILD.key, { cwd: '/srv' }),
        tab('t2', BUILD.key, { rex: { session: work.id, block: 'block:work' } }),
        tab('t3', BUILD.key, { rex: { session: logs.id, block: 'block:less' } }),
      ],
      activeId: 't3',
    });

    expect(built.rows.map((row) => row.key)).toEqual([
      'rex:ssh:build-01:session:work',
      'rex:ssh:build-01:session:logs',
      'tab:t1',
    ]);
    expect(built.rows.every((row) => row.hostKey === BUILD.key && isSessionRowKey(row.key))).toBe(true);
    // One terminal is the session's own row; several unfold beneath it.
    expect(built.rows[0]!.children).toBeUndefined();
    expect(built.rows[0]!.row).toMatchObject({ kind: 'rex-session', tabIds: ['t2'], live: true, current: false });
    expect(built.rows[1]!.row).toMatchObject({ kind: 'rex-session', tabIds: ['t3'], current: true });
    expect(built.rows[1]!.children!.map((row) => [row.key, row.label])).toEqual([
      ['rex:ssh:build-01:session:logs:block:tail', 'tail'],
      ['rex:ssh:build-01:session:logs:block:less', 'less app.log'],
    ]);
    expect(built.rows[1]!.children![0]!.row).toMatchObject({ kind: 'rex-terminal', current: false });
    expect(built.rows[1]!.children![0]!.row).not.toHaveProperty('tabId');
    expect(built.rows[1]!.children![1]!.row).toMatchObject({ kind: 'rex-terminal', tabId: 't3', current: true });
    expect(built.rows[2]!.row).toEqual({
      kind: 'tab',
      tabId: 't1',
      title: 't1',
      status: 'connected',
      cwd: '/srv',
      detaches: false,
      current: false,
    });
    // Closing its tabs closes all three, and all three are up.
    expect(built.tabIds).toEqual(['t1', 't2', 't3']);
    expect(built.liveTabs).toBe(3);
  });

  it('call a terminal by the name it or its window was given, and are found by it', () => {
    const dev: RexSession = {
      id: 'session:dev',
      label: 'dev',
      windows: [
        {
          id: 'window:1',
          label: 'Window ddea9ec8',
          terminals: [terminal('server', { label: 'Server', named: true, process: 'node' }), terminal('sh', { process: 'zsh' })],
        },
        { id: 'window:2', label: 'Tests', named: true, terminals: [terminal('tests', { process: 'vitest' })] },
      ],
    };
    const rows = (needle = '') =>
      buildHostSessions({ key: BUILD.key, rex: listing(BUILD, [dev, session('other')]), tabs: [], needle }).rows;
    expect(rows()[0]!.children?.map((row) => row.label)).toEqual(['Server', 'zsh', 'Tests']);
    // Searching for a window's name finds the terminal in it, and nothing else of the session.
    expect(rows('tests').map((row) => row.label)).toEqual(['dev']);
    expect(rows('tests')[0]!.children?.map((row) => row.label)).toEqual(['Tests']);
    expect(rows('server')[0]!.children?.map((row) => row.label)).toEqual(['Server']);
    // The name Rex made up for a window finds nothing.
    expect(rows('ddea9ec8')).toEqual([]);
  });

  it('say whether the sessions are read now or were last seen', () => {
    const stale = buildHostSessions({ key: BUILD.key, rex: listing(BUILD, [session('work')], { state: 'offline', reason: 'login' }), tabs: [] });
    expect(stale.rows[0]!.row).toMatchObject({ live: false });
    expect(stale.rex!.link).toEqual({ state: 'offline', reason: 'login' });
  });

  it('keep a tab of its own for a Rex terminal the list does not name', () => {
    const built = buildHostSessions({
      key: BUILD.key,
      rex: listing(BUILD, [session('work')]),
      tabs: [
        tab('gone', BUILD.key, { status: 'closed', rex: { session: 'session:ended' } }),
        tab('down', BUILD.key, { status: 'interrupted', failure: 'timed out' }),
      ],
    });
    expect(built.rows.map((row) => row.key)).toEqual(['rex:ssh:build-01:session:work', 'tab:gone', 'tab:down']);
    expect(built.rows[1]!.row).toMatchObject({ kind: 'tab', detaches: true, status: 'closed' });
    expect(built.rows[2]!.row).toMatchObject({ kind: 'tab', detaches: false, failure: 'timed out' });
    expect(built.liveTabs).toBe(0);
  });

  it('are only the tabs for a host Rex was never found on, and none for a host nothing runs on', () => {
    const plain = buildHostSessions({ key: 'ssh:db', tabs: [tab('t1', 'ssh:db', { status: 'connecting' })] });
    expect(plain.rex).toBeUndefined();
    expect(plain.rows.map((row) => row.key)).toEqual(['tab:t1']);
    expect(plain.liveTabs).toBe(1);
    expect(buildHostSessions({ key: 'ssh:db', tabs: [] }).rows).toEqual([]);
  });

  it('are cut down to what a search finds, unless the search found the host itself', () => {
    const logs = session('logs', [terminal('tail', { process: 'tail', cwd: '/var/log' }), terminal('less', { process: 'less' })]);
    const input = {
      key: BUILD.key,
      rex: listing(BUILD, [session('work'), logs]),
      tabs: [tab('t1', BUILD.key, { title: 'build-01', cwd: '/srv/www' })],
    };

    // By what runs in a terminal: its session, and only that terminal.
    const byProgram = buildHostSessions({ ...input, needle: 'tail' });
    expect(byProgram.rows.map((row) => row.label)).toEqual(['logs']);
    expect(byProgram.rows[0]!.children!.map((row) => row.label)).toEqual(['tail']);
    // By the session's name: every terminal of it.
    expect(buildHostSessions({ ...input, needle: 'logs' }).rows[0]!.children).toHaveLength(2);
    // By where a tab is.
    expect(buildHostSessions({ ...input, needle: 'www' }).rows.map((row) => row.key)).toEqual(['tab:t1']);
    expect(buildHostSessions({ ...input, needle: 'nothing' }).rows).toEqual([]);
    // What closing its tabs closes is not a matter of the search.
    expect(buildHostSessions({ ...input, needle: 'nothing' }).tabIds).toEqual(['t1']);
    // The host itself was found: everything on it stays.
    expect(buildHostSessions({ ...input, needle: 'nothing', hostMatches: true }).rows).toHaveLength(3);
  });

  it('are found by name, by program, by directory and by the word rex', () => {
    const logs = session('logs', [terminal('tail', { process: 'tail', cwd: '/var/log', title: 'Follow' })]);
    for (const needle of ['logs', 'tail', '/var', 'follow', 'rex']) expect(rexSessionMatches(needle, logs)).toBe(true);
    expect(rexSessionMatches('vim', logs)).toBe(false);
  });
});

describe('the order of the sessions beneath a host', () => {
  const sessions = [session('work'), session('test'), session('logs')];
  const arranged = (order: string[] | undefined, needle = '') =>
    buildHostSessions({
      key: LOCAL.key,
      rex: { host: LOCAL, record: record(LOCAL, sessions, order ? { sessionOrder: order } : {}), link: { state: 'live' } },
      tabs: [tab('t1', LOCAL.key)],
      needle,
    });
  const keys = (built: ReturnType<typeof arranged>) => built.rows.map((row) => row.key);

  it('is the one they were put in, with the tabs after them still', () => {
    expect(keys(arranged(undefined))).toEqual(['rex:local:session:work', 'rex:local:session:test', 'rex:local:session:logs', 'tab:t1']);
    expect(keys(arranged(['session:logs', 'session:work']))).toEqual([
      'rex:local:session:logs',
      'rex:local:session:work',
      'rex:local:session:test',
      'tab:t1',
    ]);
    // A session that ended since is no place to be.
    expect(keys(arranged(['session:gone', 'session:test']))).toEqual([
      'rex:local:session:test',
      'rex:local:session:work',
      'rex:local:session:logs',
      'tab:t1',
    ]);
  });

  it('tells a session the one it would trade places with', () => {
    const built = arranged(['session:logs', 'session:work']);
    const [logs, work, test, shell] = built.rows;
    expect(rexSessionNeighbour(built, logs!, -1)).toBeUndefined();
    expect(rexSessionNeighbour(built, logs!, 1)).toBe(work);
    expect(rexSessionNeighbour(built, work!, -1)).toBe(logs);
    expect(rexSessionNeighbour(built, test!, -1)).toBe(work);
    // The tabs listed after the sessions are no place for one, and move nowhere themselves.
    expect(rexSessionNeighbour(built, test!, 1)).toBeUndefined();
    expect(rexSessionNeighbour(built, shell!, -1)).toBeUndefined();
    expect(rexSessionNeighbour(undefined, work!, 1)).toBeUndefined();
  });

  it('trades places among what a search left', () => {
    const found = arranged(undefined, 'log');
    expect(keys(found)).toEqual(['rex:local:session:logs']);
    expect(rexSessionNeighbour(found, found.rows[0]!, -1)).toBeUndefined();
    const all = arranged(undefined);
    // A row of another listing is not found in this one.
    expect(rexSessionNeighbour(found, all.rows[0]!, 1)).toBeUndefined();
  });
});

describe('the Rex hosts the sidebar lists', () => {
  const typed: EnvironmentHost = { key: 'target:alice@devbox', label: 'alice@devbox', profile: { kind: 'ssh', target: 'alice@devbox' } };
  const records = {
    local: record(LOCAL, []),
    [BUILD.key]: record(BUILD, [session('work')]),
    'ssh:gone': record({ key: 'ssh:gone', label: 'gone', profile: { kind: 'ssh', target: 'gone' } }, []),
    'profile:p1': record({ key: 'profile:p1', label: 'saved', profile: { kind: 'ssh', target: 'saved', profileId: 'p1' } }, []),
    [typed.key]: record(typed, [], { color: '#ff0000', systemOpenSsh: true }),
    'ssh:hidden': record({ key: 'ssh:hidden', label: 'hidden', profile: { kind: 'ssh', target: 'hidden' } }, [], { hidden: true }),
  };
  const order = ['ssh:hidden', BUILD.key, 'ssh:gone', 'local', 'profile:p1', typed.key, 'ssh:unknown'];
  const renamed: EnvironmentHost = { ...BUILD, label: 'Build server' };
  const list = (ready: { configReady: boolean; savedReady: boolean }, links: Record<string, RexLink> = {}) =>
    listRexHosts({ order, records, links, hosts: new Map([[BUILD.key, renamed]]), local: LOCAL, ...ready });

  it('are those not hidden, as the sidebar knows them now', () => {
    const listed = list({ configReady: false, savedReady: false }, { [BUILD.key]: { state: 'connecting' } });
    expect(listed.map((entry) => entry.host.key)).toEqual([BUILD.key, 'ssh:gone', 'local', 'profile:p1', typed.key]);
    expect(listed[0]!.host).toBe(renamed);
    expect(listed[0]!.link).toEqual({ state: 'connecting' });
    // Until something was tried, a host that takes a connection has none, and this computer needs none.
    expect(listed[1]!.link).toEqual({ state: 'offline' });
    expect(listed[2]!.link).toEqual({ state: 'live' });
    expect(listed[4]!.host).toEqual({ ...typed, color: '#ff0000', systemOpenSsh: true });
  });

  it('lose a sidebar host that was deleted, once its list has been read', () => {
    expect(list({ configReady: true, savedReady: false }).map((entry) => entry.host.key)).toEqual([BUILD.key, 'local', 'profile:p1', typed.key]);
    expect(list({ configReady: true, savedReady: true }).map((entry) => entry.host.key)).toEqual([BUILD.key, 'local', typed.key]);
  });
});

describe('everything the sidebar lists beneath its rows', () => {
  const typed: EnvironmentHost = { key: 'target:alice@devbox', label: 'alice@devbox', profile: { kind: 'ssh', target: 'alice@devbox' } };
  const hostKeys = new Set(['ssh:build-01', 'ssh:db', 'ssh:idle', 'ssh:quiet']);
  const quiet: EnvironmentHost = { key: 'ssh:quiet', label: 'quiet', profile: { kind: 'ssh', target: 'quiet' } };
  const listings = [listing(BUILD, [session('work')]), listing(LOCAL, [session('notes')]), listing(typed, [session('debug')]), listing(quiet, [])];
  const tabs = [
    tab('t1', 'ssh:db'),
    tab('t2', 'local', { title: 'zsh' }),
    tab('t3', 'ssh:alice@devbox'),
    tab('t4', 'ssh:stranger'),
    tab('t5', 'ssh:build-01', { rex: { session: 'session:work', block: 'block:work' } }),
  ];

  it('is keyed by row: sidebar hosts, this computer, and Rex hosts that are no sidebar hosts', () => {
    const built = buildSidebarSessions({ listings, hostKeys, tabs, activeId: 't5' });
    expect([...built.byKey.keys()]).toEqual(['local', 'ssh:build-01', 'ssh:db', 'ssh:quiet', typed.key]);
    expect(built.byKey.get('local')!.rows.map((row) => row.label)).toEqual(['notes', 'zsh']);
    expect(built.byKey.get('ssh:build-01')!.rows[0]!.row).toMatchObject({ kind: 'rex-session', tabIds: ['t5'], current: true });
    expect(built.byKey.get('ssh:db')!.rows.map((row) => row.key)).toEqual(['tab:t1']);
    // A tab opened by typing the same destination is listed with the typed host.
    expect(built.byKey.get(typed.key)!.rows.map((row) => row.key)).toEqual([`rex:${typed.key}:session:debug`, 'tab:t3']);
    expect(built.byKey.get(typed.key)!.tabIds).toEqual(['t3']);
    expect(built.unsaved).toEqual([typed.key]);
    // A host Rex was found on is known even while nothing runs there; that is not active.
    expect(built.byKey.get('ssh:quiet')).toMatchObject({ rows: [], tabIds: [] });
    expect([...built.active].sort()).toEqual(['local', 'ssh:build-01', 'ssh:db', typed.key].sort());
  });

  it('leaves a typed destination its tabs only where no sidebar host goes by that name', () => {
    const alias: EnvironmentHost = { key: 'target:db', label: 'db', profile: { kind: 'ssh', target: 'db' } };
    const built = buildSidebarSessions({ listings: [listing(alias, [])], hostKeys, tabs });
    expect(built.byKey.get('ssh:db')!.tabIds).toEqual(['t1']);
    expect(built.byKey.get('target:db')!.tabIds).toEqual([]);
    expect(built.active.has('target:db')).toBe(false);
  });

  it('narrows to what a search finds, and says which typed hosts are still listed', () => {
    const byHost = buildSidebarSessions({ listings, hostKeys, tabs, needle: 'build', hostMatches: new Set(['ssh:build-01']) });
    expect(byHost.byKey.get('ssh:build-01')!.rows).toHaveLength(1);
    expect(byHost.byKey.get('local')!.rows).toEqual([]);
    expect(byHost.unsaved).toEqual([]);
    // What runs anywhere is active whatever the search shows of it.
    expect(byHost.active.has('local')).toBe(true);

    const bySession = buildSidebarSessions({ listings, hostKeys, tabs, needle: 'debug', hostMatches: new Set() });
    expect(bySession.byKey.get('ssh:build-01')!.rows).toEqual([]);
    expect(bySession.byKey.get(typed.key)!.rows.map((row) => row.label)).toEqual(['debug']);
    expect(bySession.unsaved).toEqual([typed.key]);

    // The typed host by its own name, and this computer by what its row is called.
    expect(buildSidebarSessions({ listings, hostKeys, tabs, needle: 'alice', hostMatches: new Set() }).byKey.get(typed.key)!.rows).toHaveLength(2);
    expect(buildSidebarSessions({ listings, hostKeys, tabs, needle: 'local', hostMatches: new Set() }).byKey.get('local')!.rows).toHaveLength(2);
  });

  it('hands back what it had wherever nothing that shows changed', () => {
    const first = shareSidebarSessions(undefined, buildSidebarSessions({ listings, hostKeys, tabs }));
    const again = shareSidebarSessions(first, buildSidebarSessions({ listings, hostKeys, tabs }));
    expect(again).toBe(first);

    // One host's tab changed: that host is new, the others and the lists are the same objects.
    const moved = tabs.map((entry) => (entry.id === 't1' ? { ...entry, cwd: '/tmp' } : entry));
    const next = shareSidebarSessions(first, buildSidebarSessions({ listings, hostKeys, tabs: moved }));
    expect(next).not.toBe(first);
    expect(next.byKey.get('ssh:db')).not.toBe(first.byKey.get('ssh:db'));
    expect(next.byKey.get('ssh:build-01')).toBe(first.byKey.get('ssh:build-01'));
    expect(next.unsaved).toBe(first.unsaved);
    expect(next.active).toBe(first.active);

    // A host gone, or one more: the list is a new one.
    const fewer = shareSidebarSessions(first, buildSidebarSessions({ listings, hostKeys, tabs: tabs.filter((entry) => entry.id !== 't1') }));
    expect(fewer.byKey.has('ssh:db')).toBe(false);
    expect(fewer.active).not.toBe(first.active);
    expect(fewer.byKey.get('local')).toBe(first.byKey.get('local'));
  });

  it('keeps the rows of the other tabs when one of a host changes', () => {
    const listed = [tab('l1', 'local'), tab('l2', 'local'), tab('l3', 'local')];
    const at = (activeId: string) => buildSidebarSessions({ listings: [], hostKeys, tabs: listed, activeId });
    const first = shareSidebarSessions(undefined, at('l1'));
    const next = shareSidebarSessions(first, at('l2'));
    const [before, after] = [first, next].map((sessions) => sessions.byKey.get('local')!.rows);
    expect(after!.map((row, index) => row === before![index])).toEqual([false, false, true]);
    expect(after!.map((row) => row.row.current)).toEqual([false, true, false]);
  });

  it('does not take the minute a server was read in for a change while it is read', () => {
    const at = (seenAt: number, link: RexLink) => [{ host: BUILD, record: record(BUILD, [session('work')], { seenAt }), link }];
    const live = shareSidebarSessions(undefined, buildSidebarSessions({ listings: at(1_000, { state: 'live' }), hostKeys, tabs: [] }));
    expect(shareSidebarSessions(live, buildSidebarSessions({ listings: at(61_000, { state: 'live' }), hostKeys, tabs: [] }))).toBe(live);

    // Not read any more, how long ago it was is what the row says.
    const offline = shareSidebarSessions(live, buildSidebarSessions({ listings: at(61_000, { state: 'offline' }), hostKeys, tabs: [] }));
    expect(offline.byKey.get(BUILD.key)!.rex!.record.seenAt).toBe(61_000);
    const later = shareSidebarSessions(offline, buildSidebarSessions({ listings: at(121_000, { state: 'offline' }), hostKeys, tabs: [] }));
    expect(later.byKey.get(BUILD.key)!.rex!.record.seenAt).toBe(121_000);
  });
});

describe('the tabs the sidebar lists', () => {
  const base = { paneId: 'pane', reconnectRequest: 0 };
  const tabs = [
    { ...base, id: 'a', title: 'build-01', status: 'connected', profile: { kind: 'ssh', target: 'build-01' }, terminalCwd: '/srv' },
    { ...base, id: 'b', title: 'saved', status: 'interrupted', profile: { kind: 'ssh', target: 'x', profileId: 'p1' }, failureReason: 'timed out' },
    { ...base, id: 'c', title: 'zsh', status: 'connected', profile: { kind: 'local' } },
    {
      ...base,
      id: 'd',
      title: 'work',
      status: 'connecting',
      profile: { kind: 'ssh', target: 'build-01', environment: { kind: 'rex', session: 'session:work', block: 'block:work' } },
    },
    { ...base, id: 'e', title: 'router', status: 'connected', profile: { kind: 'telnet', host: 'r1', port: 23, profileId: 'p2' } },
    { ...base, id: 'f', title: 'Hosts', status: 'connected', profile: null },
  ] as unknown as TerminalTab[];

  it('are those of a host or of this computer, cut down to what a row shows', () => {
    expect(sidebarTabs(tabs)).toEqual([
      { id: 'a', hostKey: 'ssh:build-01', title: 'build-01', status: 'connected', cwd: '/srv' },
      { id: 'b', hostKey: 'profile:p1', title: 'saved', status: 'interrupted', failure: 'timed out' },
      { id: 'c', hostKey: 'local', title: 'zsh', status: 'connected' },
      { id: 'd', hostKey: 'ssh:build-01', title: 'work', status: 'connecting', rex: { session: 'session:work', block: 'block:work' } },
      { id: 'e', hostKey: 'profile:p2', title: 'router', status: 'connected' },
    ]);
  });

  it('travel as text that only changes when something a row shows does', () => {
    const signature = sidebarTabsSignature(tabs, 'd');
    expect(parseSidebarTabs(signature)).toEqual({ active: 'd', tabs: sidebarTabs(tabs) });
    const busier = tabs.map((entry) => ({ ...entry, reconnectRequest: 4, hasActivity: true })) as unknown as TerminalTab[];
    expect(sidebarTabsSignature(busier, 'd')).toBe(signature);
    expect(sidebarTabsSignature(tabs, 'a')).not.toBe(signature);
    expect(parseSidebarTabs(sidebarTabsSignature([], undefined))).toEqual({ active: null, tabs: [] });
  });
});

describe('helpers', () => {
  const ROOT = '/home/test/.ssh/config';
  const sshHost = (alias: string, group?: string): SshHostEntry => ({
    alias,
    aliases: [alias],
    file: ROOT,
    options: {},
    resolved: {
      hostname: `${alias}.example.test`,
      port: 22,
      identityFiles: [],
      certificateFiles: [],
      identitiesOnly: false,
      forwardAgent: false,
      proxyJump: [],
      forwards: [],
      passwordOnly: false,
    },
    metadata: group ? { profileId: alias, group, connectCount: 0 } : undefined,
  });

  it('cut groups down to some hosts, dropping a group left empty', () => {
    const groups = groupManagedHosts([sshHost('edge', 'Prod'), sshHost('core', 'Prod'), sshHost('lab', 'Lab'), sshHost('loose')], [], [ROOT], ROOT);
    const narrowed = narrowHostGroups(groups, new Set(['ssh:core', 'ssh:loose']));
    expect(narrowed.map((group) => [group.label, group.hosts.map(managedHostKey)])).toEqual([
      ['Prod', ['ssh:core']],
      [groups[groups.length - 1]!.label, ['ssh:loose']],
    ]);
    expect(narrowHostGroups(groups, new Set())).toEqual([]);
  });

  it('know the key a typed destination opens its tabs under', () => {
    expect(typedHostTabKey('target:alice@devbox')).toBe('ssh:alice@devbox');
    expect(typedHostTabKey('ssh:build-01')).toBeUndefined();
    expect(typedHostTabKey('local')).toBeUndefined();
  });

  it('find this computer by what its row is called', () => {
    for (const needle of ['local', 'terminal', 'local terminal', 'this comp', 'computer']) expect(localRowMatches(needle)).toBe(true);
    for (const needle of ['', 'build', 'local terminals']) expect(localRowMatches(needle)).toBe(false);
  });

  it('tell session rows from host rows by their key', () => {
    expect(isSessionRowKey('rex:ssh:build-01:session:work')).toBe(true);
    expect(isSessionRowKey('tab:t1')).toBe(true);
    for (const key of ['ssh:build-01', 'profile:p1', 'target:a@b', 'local', 'folder:prod']) expect(isSessionRowKey(key)).toBe(false);
  });

  it('say how long ago something was read', () => {
    const now = 10 * 24 * 3_600_000;
    expect(readAgo(now - 20_000, now)).toBe('just now');
    expect(readAgo(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(readAgo(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(readAgo(now - 3 * 24 * 3_600_000, now)).toBe('3 days ago');
  });
});
