import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexEnvironment, SavedHostProfile, SessionProfile, SshHostEntry } from '@muxus/shared';
import { newKeptSession, newTerminalsServer, rexTabAttached } from '../../../client/src/rex-sessions.js';
import {
  connectHost,
  connectManagedHost,
  connectSavedHost,
  connectTarget,
  launchManagedHostGroup,
  openLocalTerminal,
} from '../../../client/src/session-actions.js';
import type { EnvironmentHost } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

const REX: RexEnvironment = { kind: 'rex', running: true, sessions: [] };
const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };
const BUILD: EnvironmentHost = {
  key: 'ssh:build-01',
  label: 'build-01',
  profile: { kind: 'ssh', target: 'build-01' },
};
const TYPED: EnvironmentHost = {
  key: 'target:ops@jump.example.test',
  label: 'ops@jump.example.test',
  profile: { kind: 'ssh', target: 'ops@jump.example.test' },
};
const SAVED: EnvironmentHost = {
  key: 'profile:lab',
  label: 'Lab',
  profile: { kind: 'ssh', target: 'lab.example.test', profileId: 'lab' },
};

const entry = (alias: string, displayName?: string): SshHostEntry =>
  ({
    alias,
    aliases: [alias],
    file: '/home/alice/.ssh/config',
    options: {},
    resolved: {},
    ...(displayName ? { metadata: { displayName } } : {}),
  }) as SshHostEntry;

const saved = (profile: SavedHostProfile['profile'], id = 'lab', name = 'Lab'): SavedHostProfile => ({
  id,
  kind: profile.kind,
  name,
  profile,
  metadata: { profileId: id, connectCount: 0 },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});
const savedSsh = saved({ kind: 'ssh', target: 'lab.example.test', profileId: 'lab' });

const rex = () => useRexHostsStore.getState();
const tabs = () => useTabsStore.getState().tabs;
const profileOf = (id: string): SessionProfile | null | undefined => tabs().find((tab) => tab.id === id)?.profile;

/** Past the window in which a second launch counts as a repeated click. */
const settle = () => vi.advanceTimersByTime(1000);

beforeAll(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-09T10:00:00Z') });
});
afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  useTabsStore.setState({
    tabs: [],
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
  });
  usePrefsStore.setState({
    newTerminals: 'rex',
    localShell: 'auto',
    localShellProfiles: [],
    defaultLocalShellProfileId: '',
  });
  useRexHostsStore.setState({ hosts: {}, order: [], collapsed: [], links: {} });
  settle();
});

describe('where a new terminal is a Rex session', () => {
  it('is nowhere while new terminals are normal ones, or asked for at the +', () => {
    rex().remember(BUILD, { rex: REX });
    usePrefsStore.setState({ newTerminals: 'normal' });
    expect(newTerminalsServer('ssh:build-01')).toBeUndefined();
    usePrefsStore.setState({ newTerminals: 'ask' });
    expect(newTerminalsServer('ssh:build-01')).toBeUndefined();
    usePrefsStore.setState({ newTerminals: 'rex' });
    expect(newTerminalsServer('ssh:build-01')).toBe('rex');
  });

  it('is only where Rex was found', () => {
    rex().remember(BUILD, { rex: REX });
    expect(newTerminalsServer('ssh:edge-router')).toBeUndefined();
    expect(newTerminalsServer('local')).toBeUndefined();
  });

  it('counts a server that is not running, which the tab starts', () => {
    rex().remember(BUILD, { rex: { ...REX, running: false } });
    expect(newTerminalsServer('ssh:build-01')).toBe('rex');
  });

  it('leaves out a host whose Rex sessions were taken out of the sidebar', () => {
    rex().remember(BUILD, { rex: REX });
    rex().setHidden('ssh:build-01', true);
    expect(newTerminalsServer('ssh:build-01')).toBeUndefined();
  });
});

describe('opening a terminal on this computer', () => {
  it('starts a Rex session of its own where Rex runs here', () => {
    rex().remember(LOCAL, { rex: REX });
    const id = openLocalTerminal();
    expect(profileOf(id)).toEqual({ kind: 'local', environment: { kind: 'rex', startNew: true } });
  });

  it('stays an ordinary shell without Rex, or with new terminals set to normal or to be asked for', () => {
    expect(profileOf(openLocalTerminal())).toEqual({ kind: 'local', shell: undefined });
    rex().remember(LOCAL, { rex: REX });
    for (const newTerminals of ['normal', 'ask'] as const) {
      usePrefsStore.setState({ newTerminals });
      settle();
      expect(profileOf(openLocalTerminal())).toEqual({ kind: 'local', shell: undefined });
    }
  });

  it('opens an ordinary shell when that is what was asked for', () => {
    rex().remember(LOCAL, { rex: REX });
    const id = openLocalTerminal(undefined, { plain: true });
    expect(profileOf(id)).toEqual({ kind: 'local', shell: undefined });
  });

  it('does not take a normal terminal asked for right after a Rex one for a repeated click', () => {
    rex().remember(LOCAL, { rex: REX });
    const first = openLocalTerminal();
    const second = openLocalTerminal(undefined, { plain: true });
    expect(second).not.toBe(first);
    expect(tabs()).toHaveLength(2);
  });
});

describe('connecting to a host', () => {
  it('starts a Rex session on a host from the SSH config that has Rex', () => {
    rex().remember(BUILD, { rex: REX });
    const id = connectTarget('build-01');
    expect(profileOf(id)).toEqual({ kind: 'ssh', target: 'build-01', environment: newKeptSession('rex') });
    expect(profileOf(connectTarget('edge-router'))).toEqual({ kind: 'ssh', target: 'edge-router' });
  });

  it('starts one on a destination that was only typed', () => {
    rex().remember(TYPED, { rex: REX });
    const id = connectTarget('ops@jump.example.test');
    expect(profileOf(id)).toEqual({
      kind: 'ssh',
      target: 'ops@jump.example.test',
      environment: newKeptSession('rex'),
    });
  });

  it('keeps the host’s name and color on the tab', () => {
    rex().remember(BUILD, { rex: REX });
    const host = { ...entry('build-01', 'Build box'), metadata: { displayName: 'Build box', color: '#22c55e' } };
    const id = connectHost(host as SshHostEntry);
    expect(tabs().find((tab) => tab.id === id)).toMatchObject({ title: 'Build box', color: '#22c55e' });
    expect(profileOf(id)).toMatchObject({ environment: newKeptSession('rex') });
  });

  it('starts one on a saved SSH host', () => {
    rex().remember(SAVED, { rex: REX });
    const id = connectSavedHost(savedSsh);
    expect(profileOf(id)).toEqual({
      kind: 'ssh',
      target: 'lab.example.test',
      profileId: 'lab',
      environment: newKeptSession('rex'),
    });
  });

  it('leaves a saved host alone that opens in an environment of its own, or is no SSH host', () => {
    rex().remember(SAVED, { rex: REX });
    const inContainer = saved({
      kind: 'ssh',
      target: 'lab.example.test',
      profileId: 'lab',
      environment: { kind: 'container', runtime: 'docker', container: 'web' },
    });
    expect(profileOf(connectSavedHost(inContainer))).toMatchObject({
      environment: { kind: 'container', container: 'web' },
    });
    settle();
    const telnet = saved({ kind: 'telnet', profileId: 'lab', host: 'lab.example.test', port: 23 });
    expect(profileOf(connectSavedHost(telnet))).toEqual({
      kind: 'telnet',
      profileId: 'lab',
      host: 'lab.example.test',
      port: 23,
    });
  });

  it('opens an ordinary session when that is what was asked for', () => {
    rex().remember(BUILD, { rex: REX });
    rex().remember(SAVED, { rex: REX });
    expect(profileOf(connectTarget('build-01', undefined, undefined, { plain: true }))).toEqual({
      kind: 'ssh',
      target: 'build-01',
    });
    expect(profileOf(connectManagedHost({ kind: 'ssh', entry: entry('build-01') }, undefined, { plain: true }))).toEqual({
      kind: 'ssh',
      target: 'build-01',
    });
    expect(profileOf(connectManagedHost({ kind: 'profile', entry: savedSsh }, undefined, { plain: true }))).toEqual({
      kind: 'ssh',
      target: 'lab.example.test',
      profileId: 'lab',
    });
  });

  it('does not take an ordinary session asked for right after a Rex one for a repeated click', () => {
    rex().remember(BUILD, { rex: REX });
    const first = connectTarget('build-01');
    const second = connectTarget('build-01', undefined, undefined, { plain: true });
    expect(second).not.toBe(first);
    expect(tabs()).toHaveLength(2);
  });

  it('opens a whole group the same way, host by host', async () => {
    rex().remember(BUILD, { rex: REX });
    rex().remember(SAVED, { rex: REX });
    const ids = await launchManagedHostGroup(
      [
        { kind: 'ssh', entry: entry('build-01') },
        { kind: 'ssh', entry: entry('edge-router') },
        { kind: 'profile', entry: savedSsh },
      ],
      'grid',
    );
    expect(ids.map(profileOf)).toEqual([
      { kind: 'ssh', target: 'build-01', environment: newKeptSession('rex') },
      { kind: 'ssh', target: 'edge-router' },
      { kind: 'ssh', target: 'lab.example.test', profileId: 'lab', environment: newKeptSession('rex') },
    ]);
  });
});

describe('a tab that started its session', () => {
  it('comes back to that session from then on, and is named after it', () => {
    rex().remember(BUILD, { rex: REX });
    const id = connectTarget('build-01', 'Build box');
    rexTabAttached(id, { session: 'session:7', block: 'block:7', name: 'session-3' });
    expect(profileOf(id)).toEqual({
      kind: 'ssh',
      target: 'build-01',
      environment: { kind: 'rex', session: 'session:7', block: 'block:7', name: 'session-3' },
    });
    expect(tabs().find((tab) => tab.id === id)?.title).toBe('session-3 · Build box');
  });

  it('is named after the session alone on this computer', () => {
    rex().remember(LOCAL, { rex: REX });
    const id = openLocalTerminal();
    rexTabAttached(id, { session: 'session:7', block: 'block:7', name: 'session-3' });
    expect(profileOf(id)).toEqual({
      kind: 'local',
      environment: { kind: 'rex', session: 'session:7', block: 'block:7', name: 'session-3' },
    });
    expect(tabs().find((tab) => tab.id === id)?.title).toBe('session-3');
  });

  it('keeps its title when it attached to a session it was opened for', () => {
    const id = useTabsStore
      .getState()
      .open({ kind: 'ssh', target: 'build-01', environment: { kind: 'rex', name: 'work' } }, 'work · build-01');
    rexTabAttached(id, { session: 'session:1', block: 'block:1', name: 'work' });
    expect(tabs().find((tab) => tab.id === id)?.title).toBe('work · build-01');
    // Attached again after a reconnect: still its own title.
    rexTabAttached(id, { session: 'session:1', block: 'block:2', name: 'work' });
    expect(tabs().find((tab) => tab.id === id)?.title).toBe('work · build-01');
  });

  it('does not rename itself a second time after reconnecting', () => {
    rex().remember(BUILD, { rex: REX });
    const id = connectTarget('build-01');
    rexTabAttached(id, { session: 'session:7', block: 'block:7', name: 'session-3' });
    rexTabAttached(id, { session: 'session:7', block: 'block:8', name: 'session-3' });
    expect(tabs().find((tab) => tab.id === id)?.title).toBe('session-3 · build-01');
  });
});
