import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexEnvironment, RexSession, SshProfile } from '@muxus/shared';
import type { EnvironmentHost } from '../../../client/src/state/environments.js';
import {
  followRexHostsFromOtherWindows,
  orderRexSessions,
  rexRecordHost,
  useRexHostsStore,
  type RexHostRecord,
} from '../../../client/src/state/rex-hosts.js';

const session = (id: string): RexSession => ({
  id: `session:${id}`,
  label: id,
  windows: [{ id: `window:${id}`, label: 'w', terminals: [{ id: `block:${id}`, label: 'shell' }], layout: { terminal: `block:${id}` } }],
});
const rexOf = (sessions: RexSession[], extra: Partial<RexEnvironment> = {}): RexEnvironment => ({
  kind: 'rex',
  running: true,
  sessions,
  ...extra,
});
const BUILD: EnvironmentHost = {
  key: 'config:build-01',
  label: 'build-01',
  profile: { kind: 'ssh', target: 'build-01', useConfig: true } as SshProfile,
  color: '#22c55e',
};
const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };
const rex = () => useRexHostsStore.getState();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
  useRexHostsStore.setState({ hosts: {}, order: [], collapsed: [], links: {} });
});
afterEach(() => vi.useRealTimers());

describe('the hosts Rex was found on', () => {
  it('are kept with their sessions, in the order they were found', () => {
    rex().remember(BUILD, { rex: rexOf([session('work')], { version: '1.0.2' }) });
    rex().remember(LOCAL, { rex: rexOf([]) });
    expect(rex().order).toEqual(['config:build-01', 'local']);
    expect(rex().hosts['config:build-01']).toEqual({
      key: 'config:build-01',
      label: 'build-01',
      profile: BUILD.profile,
      color: '#22c55e',
      version: '1.0.2',
      running: true,
      sessions: [session('work')],
      seenAt: Date.now(),
    });
    expect(rex().hosts.local).toEqual({ key: 'local', label: 'This computer', running: true, sessions: [], seenAt: Date.now() });

    // Read again: the place in the list stays, the sessions follow.
    rex().remember(BUILD, { rex: rexOf([session('work'), session('logs')]) });
    expect(rex().order).toEqual(['config:build-01', 'local']);
    expect(rex().hosts['config:build-01']!.sessions).toHaveLength(2);
    expect(rex().hosts['config:build-01']!.version).toBeUndefined();
  });

  it('follow the host when it was renamed or recoloured', () => {
    rex().remember(BUILD, { rex: rexOf([]) });
    rex().remember({ ...BUILD, label: 'builder', color: undefined, systemOpenSsh: true }, { rex: rexOf([]) });
    expect(rex().hosts['config:build-01']).toMatchObject({ label: 'builder', systemOpenSsh: true });
    expect(rex().hosts['config:build-01']!.color).toBeUndefined();
  });

  it('are not written again for a reading that says the same, but for the minute it was read in', () => {
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    const first = rex().hosts;
    const seen = first['config:build-01']!.seenAt;

    vi.advanceTimersByTime(4_000);
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    expect(rex().hosts).toBe(first);

    vi.advanceTimersByTime(60_000);
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    expect(rex().hosts['config:build-01']!.seenAt).toBe(seen + 64_000);

    // A change is kept at once.
    vi.advanceTimersByTime(1_000);
    rex().remember(BUILD, { rex: rexOf([session('work'), session('logs')]) });
    expect(rex().hosts['config:build-01']!.seenAt).toBe(seen + 65_000);
  });

  it('keep what the person chose for them across readings', () => {
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    rex().setHidden(BUILD.key, true);
    rex().setAsks(BUILD.key, true);
    rex().remember(BUILD, { rex: rexOf([session('work'), session('logs')]) });
    expect(rex().hosts[BUILD.key]).toMatchObject({ hidden: true, asks: true });

    rex().setHidden(BUILD.key, false);
    rex().setAsks(BUILD.key, false);
    expect(rex().hosts[BUILD.key]).not.toHaveProperty('hidden');
    expect(rex().hosts[BUILD.key]).not.toHaveProperty('asks');
  });

  it('change nothing where nothing changes', () => {
    rex().remember(BUILD, { rex: rexOf([]) });
    const before = rex();
    rex().setHidden(BUILD.key, false);
    rex().setAsks(BUILD.key, false);
    rex().setCollapsed(BUILD.key, false);
    rex().setHidden('config:unknown', true);
    rex().setAsks('config:unknown', true);
    rex().forget('config:unknown');
    expect(rex().hosts).toBe(before.hosts);
    expect(rex().collapsed).toBe(before.collapsed);
    expect(rex().order).toBe(before.order);

    rex().setLink(BUILD.key, { state: 'offline', reason: 'unreachable', problem: 'timed out' });
    const links = rex().links;
    rex().setLink(BUILD.key, { state: 'offline', reason: 'unreachable', problem: 'timed out' });
    expect(rex().links).toBe(links);
    rex().setLink(BUILD.key, { state: 'offline', reason: 'unreachable', problem: 'no route to host' });
    expect(rex().links).not.toBe(links);
    rex().setLink(BUILD.key, { state: 'offline', reason: 'login' });
    expect(rex().links[BUILD.key]).toEqual({ state: 'offline', reason: 'login' });
  });

  it('are forgotten with everything said about them', () => {
    rex().remember(BUILD, { rex: rexOf([]) });
    rex().remember(LOCAL, { rex: rexOf([]) });
    rex().setCollapsed(BUILD.key, true);
    rex().setCollapsed(LOCAL.key, true);
    rex().setLink(BUILD.key, { state: 'live' });
    rex().forget(BUILD.key);
    expect(rex().hosts).toEqual({ local: expect.objectContaining({ key: 'local' }) });
    expect(rex().order).toEqual(['local']);
    expect(rex().collapsed).toEqual(['local']);
    expect(rex().links).toEqual({});
  });

  it('fold and unfold', () => {
    rex().setCollapsed(BUILD.key, true);
    rex().setCollapsed(BUILD.key, true);
    expect(rex().collapsed).toEqual([BUILD.key]);
    rex().setCollapsed(BUILD.key, false);
    expect(rex().collapsed).toEqual([]);
  });

  it('remember the folds of a few hundred rows, and let go of the oldest beyond', () => {
    for (let index = 0; index < 502; index++) rex().setCollapsed(`ssh:host-${index}`, true);
    expect(rex().collapsed).toHaveLength(500);
    expect(rex().collapsed[0]).toBe('ssh:host-2');
    expect(rex().collapsed.at(-1)).toBe('ssh:host-501');
  });

  it('move to the saved host when a typed one is saved', () => {
    const typed: EnvironmentHost = { key: 'target:alice@devbox', label: 'alice@devbox', profile: { kind: 'ssh', target: 'alice@devbox' } as SshProfile };
    const saved: EnvironmentHost = { key: 'ssh:devbox', label: 'devbox', profile: { kind: 'ssh', target: 'devbox' } as SshProfile, color: '#3b82f6' };
    rex().remember(LOCAL, { rex: rexOf([]) });
    rex().remember(typed, { rex: rexOf([session('debug')], { version: '1.0.2' }) });
    rex().remember(BUILD, { rex: rexOf([]) });
    rex().setAsks(typed.key, true);
    rex().setHidden(typed.key, true);
    rex().setCollapsed(typed.key, true);
    rex().setLink(typed.key, { state: 'live' });
    const seen = rex().hosts[typed.key]!.seenAt;

    rex().adopt(typed.key, saved);
    // In its place, with what was read of it; shown again, and read again from there on.
    expect(rex().order).toEqual(['local', 'ssh:devbox', BUILD.key]);
    expect(rex().hosts).not.toHaveProperty(typed.key);
    expect(rex().hosts['ssh:devbox']).toEqual({
      key: 'ssh:devbox',
      label: 'devbox',
      profile: saved.profile,
      color: '#3b82f6',
      version: '1.0.2',
      running: true,
      sessions: [session('debug')],
      seenAt: seen,
      asks: true,
    });
    expect(rex().collapsed).toEqual([]);
    expect(rex().links).toEqual({});
  });

  it('keep what was read of the saved host itself when both were', () => {
    const typed: EnvironmentHost = { key: 'target:build-01', label: 'build-01', profile: { kind: 'ssh', target: 'build-01' } as SshProfile };
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    rex().remember(typed, { rex: rexOf([session('old')]) });
    const kept = rex().hosts[BUILD.key];

    rex().adopt(typed.key, BUILD);
    expect(rex().order).toEqual([BUILD.key]);
    expect(rex().hosts).toEqual({ [BUILD.key]: kept });

    // Nothing to move: an unknown host, or a host onto itself.
    const before = rex();
    rex().adopt('target:unknown', BUILD);
    rex().adopt(BUILD.key, BUILD);
    expect(rex().hosts).toBe(before.hosts);
    expect(rex().order).toBe(before.order);
  });

  it('drop the oldest beyond two hundred', () => {
    for (let index = 0; index < 203; index += 1) {
      rex().remember({ ...BUILD, key: `config:host-${index}`, label: `host-${index}` }, { rex: rexOf([]) });
    }
    expect(rex().order).toHaveLength(200);
    expect(rex().order[0]).toBe('config:host-3');
    expect(Object.keys(rex().hosts)).toHaveLength(200);
    expect(rex().hosts['config:host-0']).toBeUndefined();
  });

  it('stand for the host again, to connect to it', () => {
    rex().remember({ ...BUILD, systemOpenSsh: true }, { rex: rexOf([session('work')]) });
    rex().remember(LOCAL, { rex: rexOf([]) });
    expect(rexRecordHost(rex().hosts[BUILD.key]!)).toEqual({ ...BUILD, systemOpenSsh: true });
    expect(rexRecordHost(rex().hosts.local!)).toEqual(LOCAL);
  });
});

describe('the order of a host\'s sessions', () => {
  const ids = (key: string) => {
    const record = rex().hosts[key]!;
    return orderRexSessions(record.sessions, record.sessionOrder).map((entry) => entry.id);
  };

  it('is the server\'s until a session is moved', () => {
    rex().remember(BUILD, { rex: rexOf([session('work'), session('test'), session('logs')]) });
    expect(rex().hosts[BUILD.key]).not.toHaveProperty('sessionOrder');
    expect(ids(BUILD.key)).toEqual(['session:work', 'session:test', 'session:logs']);
    expect(orderRexSessions([session('a'), session('b')], [])).toEqual([session('a'), session('b')]);
  });

  it('puts a session before or after another', () => {
    rex().remember(BUILD, { rex: rexOf([session('work'), session('test'), session('logs')]) });
    rex().placeSession(BUILD.key, 'session:logs', 'session:work', 'before');
    expect(ids(BUILD.key)).toEqual(['session:logs', 'session:work', 'session:test']);
    rex().placeSession(BUILD.key, 'session:logs', 'session:test', 'after');
    expect(ids(BUILD.key)).toEqual(['session:work', 'session:test', 'session:logs']);
    rex().placeSession(BUILD.key, 'session:work', 'session:test', 'after');
    expect(ids(BUILD.key)).toEqual(['session:test', 'session:work', 'session:logs']);
    // What the server lists is left as it was read.
    expect(rex().hosts[BUILD.key]!.sessions.map((entry) => entry.id)).toEqual(['session:work', 'session:test', 'session:logs']);
  });

  it('changes nothing for a move that goes nowhere', () => {
    rex().remember(BUILD, { rex: rexOf([session('work'), session('test')]) });
    const before = rex().hosts;
    rex().placeSession(BUILD.key, 'session:work', 'session:work', 'before');
    rex().placeSession(BUILD.key, 'session:work', 'session:test', 'before');
    rex().placeSession(BUILD.key, 'session:test', 'session:work', 'after');
    rex().placeSession(BUILD.key, 'session:gone', 'session:work', 'before');
    rex().placeSession(BUILD.key, 'session:work', 'session:gone', 'before');
    rex().placeSession('config:nowhere', 'session:work', 'session:test', 'after');
    expect(rex().hosts).toBe(before);
  });

  it('holds across readings, with a new session after the others and an ended one let go', () => {
    rex().remember(BUILD, { rex: rexOf([session('work'), session('test'), session('logs')]) });
    rex().placeSession(BUILD.key, 'session:logs', 'session:work', 'before');

    rex().remember(BUILD, { rex: rexOf([session('work'), session('test'), session('logs'), session('new')]) });
    expect(ids(BUILD.key)).toEqual(['session:logs', 'session:work', 'session:test', 'session:new']);

    rex().remember(BUILD, { rex: rexOf([session('work'), session('logs'), session('new')]) });
    expect(rex().hosts[BUILD.key]!.sessionOrder).toEqual(['session:logs', 'session:work']);
    expect(ids(BUILD.key)).toEqual(['session:logs', 'session:work', 'session:new']);

    // The last arranged session ends: nothing is left to arrange.
    rex().remember(BUILD, { rex: rexOf([session('new')]) });
    expect(rex().hosts[BUILD.key]).not.toHaveProperty('sessionOrder');
  });

  it('outlasts a server that stopped and came back', () => {
    rex().remember(BUILD, { rex: rexOf([session('work'), session('test')]) });
    rex().placeSession(BUILD.key, 'session:test', 'session:work', 'before');
    rex().remember(BUILD, { rex: rexOf([], { running: false }) });
    expect(rex().hosts[BUILD.key]!.sessionOrder).toEqual(['session:test', 'session:work']);
    rex().remember(BUILD, { rex: rexOf([session('work'), session('test')]) });
    expect(ids(BUILD.key)).toEqual(['session:test', 'session:work']);
  });

  it('moves with a typed host that is saved', () => {
    const typed: EnvironmentHost = { key: 'target:alice@devbox', label: 'alice@devbox', profile: { kind: 'ssh', target: 'alice@devbox' } as SshProfile };
    const saved: EnvironmentHost = { key: 'ssh:devbox', label: 'devbox', profile: { kind: 'ssh', target: 'devbox' } as SshProfile };
    rex().remember(typed, { rex: rexOf([session('work'), session('test')]) });
    rex().placeSession(typed.key, 'session:test', 'session:work', 'before');
    rex().adopt(typed.key, saved);
    expect(ids('ssh:devbox')).toEqual(['session:test', 'session:work']);
  });
});

describe('the list kept between runs', () => {
  const options = () => useRexHostsStore.persist.getOptions();
  const record = (key: string, extra: Partial<RexHostRecord> = {}): RexHostRecord => ({
    key,
    label: key,
    running: true,
    sessions: [session('work')],
    seenAt: 1,
    ...extra,
  });

  it('holds the hosts, their order and what is folded, but not how they are connected', () => {
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    rex().setCollapsed(BUILD.key, true);
    rex().setLink(BUILD.key, { state: 'live' });
    expect(options().partialize!(rex())).toEqual({
      hosts: rex().hosts,
      order: [BUILD.key],
      collapsed: [BUILD.key],
    });
  });

  it('starts empty from the first shape, which only named the hosts', () => {
    expect(options().migrate!({ keys: ['local', 'config:build-01'] }, 1)).toEqual({ hosts: {}, order: [], collapsed: [] });
    expect(options().migrate!(null, 2)).toEqual({ hosts: {}, order: [], collapsed: [] });
    const saved = { hosts: { local: record('local') }, order: ['local'], collapsed: [] };
    expect(options().migrate!(saved, 2)).toBe(saved);
  });

  it('takes in only what it can list', () => {
    const merged = options().merge!(
      {
        hosts: {
          local: record('local', { asks: true }),
          'config:broken': { key: 'config:broken', label: 'broken', sessions: 'none' },
          'config:mismatch': record('config:other'),
          'config:orphan': record('config:orphan'),
        },
        order: ['config:missing', 'local', 'config:broken', 'config:mismatch'],
        collapsed: ['local', 'config:broken', 'config:gone'],
      },
      rex(),
    );
    expect(merged.order).toEqual(['local']);
    expect(merged.hosts).toEqual({ local: record('local', { asks: true }) });
    // Any row folds, not only a host Rex was found on: a host with nothing but tabs beneath it too.
    expect(merged.collapsed).toEqual(['local', 'config:broken', 'config:gone']);
    expect(merged.links).toEqual({});

    // An order of sessions that is no list of names is let go, and the host is kept.
    const arranged = options().merge!(
      {
        hosts: {
          local: record('local', { sessionOrder: ['session:work'] }),
          'config:odd': { ...record('config:odd'), sessionOrder: { 0: 'session:work' } },
          'config:mixed': { ...record('config:mixed'), sessionOrder: ['session:work', 7] },
        },
        order: ['local', 'config:odd', 'config:mixed'],
        collapsed: [],
      },
      rex(),
    );
    expect(arranged.hosts).toEqual({
      local: record('local', { sessionOrder: ['session:work'] }),
      'config:odd': record('config:odd'),
      'config:mixed': record('config:mixed'),
    });

    // Nothing saved, or something else entirely.
    expect(options().merge!(undefined, rex())).toMatchObject({ hosts: {}, order: [], collapsed: [] });
    expect(options().merge!({ hosts: [], order: 'x', collapsed: 3 }, rex())).toMatchObject({ hosts: {}, order: [], collapsed: [] });
  });
});

describe('what another window wrote', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is taken over, while the connections this window holds stay its own', async () => {
    const saved = new Map<string, string>();
    const listeners = new Set<(name: string) => void>();
    const setItem = vi.fn();
    vi.stubGlobal('window', {
      muxusDesktop: {
        stateStorage: {
          getItem: (name: string) => saved.get(name) ?? null,
          setItem,
          removeItem: vi.fn(),
          onChange(callback: (name: string) => void) {
            listeners.add(callback);
            return () => listeners.delete(callback);
          },
        },
      },
    });
    rex().remember(BUILD, { rex: rexOf([session('work')]) });
    rex().setLink(BUILD.key, { state: 'live' });
    setItem.mockClear();
    const stop = followRexHostsFromOtherWindows();

    // The other window found Rex on this computer too, and took build-01 out of its sidebar.
    const theirs = {
      hosts: {
        [BUILD.key]: { ...rex().hosts[BUILD.key]!, hidden: true },
        local: { key: 'local', label: 'This computer', running: true, sessions: [session('notes')], seenAt: 1 },
      },
      order: [BUILD.key, 'local'],
      collapsed: ['local'],
    };
    saved.set('muxus-rex-hosts', JSON.stringify({ state: theirs, version: 2 }));
    for (const listener of listeners) listener('muxus-prefs');
    expect(rex().order).toEqual([BUILD.key]);

    for (const listener of listeners) listener('muxus-rex-hosts');
    await vi.waitFor(() => expect(rex().order).toEqual([BUILD.key, 'local']));
    expect(rex().hosts[BUILD.key]!.hidden).toBe(true);
    expect(rex().collapsed).toEqual(['local']);
    expect(rex().links[BUILD.key]).toEqual({ state: 'live' });
    expect(setItem).not.toHaveBeenCalled();

    stop();
    expect(listeners.size).toBe(0);
  });
});
