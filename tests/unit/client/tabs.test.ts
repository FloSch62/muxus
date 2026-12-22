import './tab-fixtures.js';
import { describe, expect, it } from 'vitest';
import { openSessionProfile } from '../../../client/src/session-actions.js';
import {
  managedHostSupportsSftp,
  openManagedHostSftp,
} from '../../../client/src/components/sidebar/host-sftp-action.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { isEmptyTab, recentTabIds, tabLostConnection, useTabsStore } from '../../../client/src/state/tabs.js';
import { useUiStore } from '../../../client/src/state/ui.js';
import { findPane } from '../../../client/src/state/workspace-layout.js';

describe('terminal output notifications', () => {
  it('marks output on a hidden tab and clears it when the tab is activated', () => {
    const store = useTabsStore.getState();
    const backgroundId = store.open({ kind: 'local' }, 'Background');
    const activeId = store.open({ kind: 'local' }, 'Active');

    useTabsStore.getState().notifyOutput(backgroundId);
    useTabsStore.getState().notifyOutput(activeId);

    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set([backgroundId]));

    useTabsStore.getState().activate(backgroundId);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());
  });

  it('does not update state again for subsequent output while a notification is unread', () => {
    const store = useTabsStore.getState();
    const backgroundId = store.open({ kind: 'local' }, 'Background');
    store.open({ kind: 'local' }, 'Active');
    useTabsStore.getState().notifyOutput(backgroundId);
    const unreadOutputIds = useTabsStore.getState().unreadOutputIds;

    useTabsStore.getState().notifyOutput(backgroundId);

    expect(useTabsStore.getState().unreadOutputIds).toBe(unreadOutputIds);
  });

  it('clears notifications when cycling to or closing a background tab', () => {
    const store = useTabsStore.getState();
    const firstId = store.open({ kind: 'local' }, 'First');
    const secondId = store.open({ kind: 'local' }, 'Second');
    useTabsStore.getState().notifyOutput(firstId);

    useTabsStore.getState().cycle(true);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());

    useTabsStore.getState().notifyOutput(secondId);
    useTabsStore.getState().close(secondId);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());
  });

  it('treats the selected tab in every split pane as visible', () => {
    const store = useTabsStore.getState();
    const leftId = store.open({ kind: 'local' }, 'Left');
    store.split('pane-test', 'right');
    useTabsStore.getState().open({ kind: 'local' }, 'Right');

    useTabsStore.getState().notifyOutput(leftId);

    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());
  });

  it('notifies for panes hidden by zoom and clears when they become visible again', () => {
    const store = useTabsStore.getState();
    const leftId = store.open({ kind: 'local' }, 'Left');
    store.split('pane-test', 'right');
    useTabsStore.getState().open({ kind: 'local' }, 'Right');
    useTabsStore.getState().toggleZoom();

    useTabsStore.getState().notifyOutput(leftId);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set([leftId]));

    useTabsStore.getState().toggleZoom();
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());
  });

  it('treats a terminal covered by its remote editor as hidden', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'router' }, 'Router');
    store.openEditor(id, '/etc/hosts');

    useTabsStore.getState().notifyOutput(id);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set([id]));

    useTabsStore.getState().closeEditor(id, '/etc/hosts');
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());
  });

  it('preserves unread output for the selected tab in a zoom-hidden pane', () => {
    const store = useTabsStore.getState();
    const closingId = store.open({ kind: 'local' }, 'Closing');
    const unreadId = store.open({ kind: 'local' }, 'Unread');
    store.split('pane-test', 'right');
    useTabsStore.getState().open({ kind: 'local' }, 'Zoomed');
    useTabsStore.getState().toggleZoom();
    useTabsStore.getState().notifyOutput(unreadId);

    useTabsStore.getState().close(closingId);

    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set([unreadId]));
  });
});

describe('recently used tabs', () => {
  it('lists the tab in front first, then the ones before it, and forgets closed ones', () => {
    const store = useTabsStore.getState();
    const first = store.open({ kind: 'local' }, 'First');
    const second = store.open({ kind: 'local' }, 'Second');
    const third = store.open({ kind: 'local' }, 'Third');
    expect(recentTabIds()).toEqual([third, second, first]);

    store.activate(first);
    expect(recentTabIds()).toEqual([first, third, second]);

    store.close(third);
    expect(recentTabIds()).toEqual([first, second]);
  });
});

describe('blank session tabs', () => {
  it('opens an idle chooser instead of starting a local process', () => {
    const id = useTabsStore.getState().openEmpty();
    const state = useTabsStore.getState();

    expect(state.activeId).toBe(id);
    expect(state.tabs).toEqual([
      expect.objectContaining({
        id,
        title: 'New tab',
        profile: null,
        status: 'idle',
        connectOnMount: false,
      }),
    ]);
  });

  it('replaces the chooser when a local session is selected', () => {
    const state = useTabsStore.getState();
    const id = state.openEmpty();

    expect(state.replaceEmpty(id, { kind: 'local' }, 'Local')).toBe(true);
    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id,
        title: 'Local',
        profile: expect.objectContaining({ kind: 'local' }),
        status: 'connecting',
        connectOnMount: true,
      }),
    ]);
  });

  it('replaces the chooser when an SSH target is selected', () => {
    const state = useTabsStore.getState();
    const id = state.openEmpty();

    expect(
      state.replaceEmpty(id, { kind: 'ssh', target: 'edge-router' }, 'Edge router'),
    ).toBe(true);
    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id,
        title: 'Edge router',
        profile: expect.objectContaining({ kind: 'ssh', target: 'edge-router' }),
        status: 'connecting',
      }),
    ]);
  });
});

describe('host SFTP action', () => {
  const host = {
    kind: 'ssh' as const,
    entry: {
      alias: 'router',
      aliases: ['router'],
      file: '/home/test/.ssh/config',
      options: {},
      resolved: {
        hostname: 'router.example.test',
        port: 22,
        identityFiles: [],
        certificateFiles: [],
        identitiesOnly: false,
        forwardAgent: false,
        proxyJump: [],
        forwards: [],
        passwordOnly: false,
      },
    },
  };

  it('connects with the file browser in front, ready for the session', () => {
    const id = openManagedHostSftp(host);

    expect(useTabsStore.getState()).toMatchObject({
      activeId: id,
      tabs: [{ id, profile: { kind: 'ssh', target: 'router' }, status: 'connecting' }],
    });
    expect(useUiStore.getState().sidebarView).toBe('files');
  });

  it('reuses and activates an existing suitable connection', () => {
    const existingId = useTabsStore
      .getState()
      .open({ kind: 'ssh', target: 'router' }, 'Router');
    useTabsStore.getState().update(existingId, {
      status: 'connected',
      connId: 'connection-1',
      sftpAvailable: true,
    });
    useTabsStore.getState().open({ kind: 'local' }, 'Local');

    expect(openManagedHostSftp(host)).toBe(existingId);
    expect(useTabsStore.getState()).toMatchObject({
      activeId: existingId,
      tabs: [{ id: existingId }, { profile: { kind: 'local' } }],
    });
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useUiStore.getState().sidebarView).toBe('files');
  });

  it('brings a hidden sidebar back for the file browser', () => {
    usePrefsStore.setState({ sidebarCollapsed: true });
    useUiStore.setState({ sidebarPanelOpen: false });

    const id = openManagedHostSftp(host);

    expect(useTabsStore.getState().activeId).toBe(id);
    expect(usePrefsStore.getState().sidebarCollapsed).toBe(false);
    expect(useUiStore.getState()).toMatchObject({ sidebarView: 'files', sidebarPanelOpen: true });
  });

  it('does nothing when SFTP is explicitly disabled', () => {
    const disabled = {
      ...host,
      entry: {
        ...host.entry,
        metadata: {
          profileId: 'ssh-router',
          connectCount: 0,
          disableSftp: true,
        },
      },
    };

    expect(managedHostSupportsSftp(disabled)).toBe(false);
    expect(openManagedHostSftp(disabled)).toBeUndefined();
    expect(useTabsStore.getState().tabs).toEqual([]);
  });
});

describe('remote editor tabs', () => {
  it('applies terminal locations only to the file reached by that click', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'local' }, 'Shell');
    const position = { lineNumber: 12, column: 3 };
    const current = () => useTabsStore.getState().tabs[0]!.editorPosition;
    store.openEditor(id, '/a.ts', false, position);
    expect(current()).toEqual(position);
    store.openEditor(id, '/b.ts');
    expect(current()).toBeUndefined();
    store.openEditor(id, '/a.ts', false, position);
    store.activateEditor(id, '/b.ts');
    expect(current()).toBeUndefined();
    store.openEditor(id, '/a.ts', false, position);
    store.closeEditor(id, '/a.ts');
    expect(current()).toBeUndefined();
  });

  it('opens, activates, and closes remote files without disturbing the terminal tab', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'edge-router' }, 'Edge router');

    store.openEditor(id, '/etc/hosts');
    store.openEditor(id, '/etc/ssh/sshd_config');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts', '/etc/ssh/sshd_config'],
      activeEditorPath: '/etc/ssh/sshd_config',
    });

    store.activateEditor(id, '/etc/hosts');
    store.closeEditor(id, '/etc/hosts');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      profile: { kind: 'ssh', target: 'edge-router' },
      editorPaths: ['/etc/ssh/sshd_config'],
      activeEditorPath: '/etc/ssh/sshd_config',
    });

    store.closeEditor(id, '/etc/ssh/sshd_config');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: [],
      activeEditorPath: undefined,
    });
  });

  it('shows a file that is only looked at in a tab the next one takes over', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'edge-router' }, 'Edge router');

    store.openEditor(id, '/etc/hosts');
    store.openEditor(id, '/etc/motd', true);
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts', '/etc/motd'],
      activeEditorPath: '/etc/motd',
      previewEditorPath: '/etc/motd',
    });

    store.openEditor(id, '/etc/issue', true);
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts', '/etc/issue'],
      activeEditorPath: '/etc/issue',
      previewEditorPath: '/etc/issue',
    });
  });

  it('keeps a file that was only looked at once it is kept or opened for good', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'edge-router' }, 'Edge router');

    store.openEditor(id, '/etc/motd', true);
    store.keepEditor(id, '/etc/motd');
    store.openEditor(id, '/etc/issue', true);
    store.openEditor(id, '/etc/issue');
    store.openEditor(id, '/etc/hosts', true);

    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/motd', '/etc/issue', '/etc/hosts'],
      activeEditorPath: '/etc/hosts',
      previewEditorPath: '/etc/hosts',
    });
  });

  it('keeps only the file that is being looked at, and leaves the tabs as they are otherwise', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'edge-router' }, 'Edge router');
    store.openEditor(id, '/etc/hosts');
    store.openEditor(id, '/etc/motd', true);
    const before = useTabsStore.getState().tabs;

    store.keepEditor(id, '/etc/hosts');
    store.keepEditor('no-such-tab', '/etc/motd');

    expect(useTabsStore.getState().tabs).toBe(before);
  });

  it('forgets a closed file was only looked at', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'edge-router' }, 'Edge router');

    store.openEditor(id, '/etc/hosts');
    store.openEditor(id, '/etc/motd', true);
    store.closeEditor(id, '/etc/motd');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts'],
      activeEditorPath: '/etc/hosts',
      previewEditorPath: undefined,
    });

    store.openEditor(id, '/etc/issue', true);
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts', '/etc/issue'],
      previewEditorPath: '/etc/issue',
    });
  });

  it('brings the terminal in front of open files and back without closing them', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'edge-router' }, 'Edge router');
    store.openEditor(id, '/etc/hosts');
    store.openEditor(id, '/etc/motd');

    store.showTerminal(id);
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts', '/etc/motd'],
      activeEditorPath: '/etc/motd',
      terminalShown: true,
    });

    // Closing a file from the strip leaves the terminal in front.
    store.closeEditor(id, '/etc/motd');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: ['/etc/hosts'],
      activeEditorPath: '/etc/hosts',
      terminalShown: true,
    });

    store.activateEditor(id, '/etc/hosts');
    expect(useTabsStore.getState().tabs[0]?.terminalShown).toBe(false);

    store.showTerminal(id);
    store.openEditor(id, '/etc/resolv.conf');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      activeEditorPath: '/etc/resolv.conf',
      terminalShown: false,
    });

    store.showTerminal(id);
    store.closeEditor(id, '/etc/hosts');
    store.closeEditor(id, '/etc/resolv.conf');
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      editorPaths: [],
      terminalShown: false,
    });
  });

  it('ignores a terminal request when no file is in front', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'local' }, 'Local');
    const before = useTabsStore.getState();

    store.showTerminal(id);

    expect(useTabsStore.getState()).toBe(before);
  });

  it('marks terminal output unread behind a file and clears it once the terminal is shown', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'local' }, 'Local');
    store.openEditor(id, '/tmp/notes.txt');

    useTabsStore.getState().notifyOutput(id);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set([id]));

    useTabsStore.getState().showTerminal(id);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());

    useTabsStore.getState().notifyOutput(id);
    expect(useTabsStore.getState().unreadOutputIds).toEqual(new Set());
  });
});

describe('lost connections', () => {
  it('counts a dropped connection, not an ended shell, a reconnect or a closed tab', () => {
    const id = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');
    const { update } = useTabsStore.getState();
    const lost = () => tabLostConnection(useTabsStore.getState().tabs, id);

    update(id, { status: 'connected', connId: 'conn-1' });
    expect(lost()).toBe(false);

    // Updated as the terminal does when the transport drops.
    update(id, { status: 'interrupted', connId: undefined, disconnectReason: 'disconnected' });
    expect(lost()).toBe(true);
    update(id, { status: 'closed', disconnectReason: 'failed' });
    expect(lost()).toBe(true);

    update(id, { disconnectReason: 'completed' });
    expect(lost()).toBe(false);

    update(id, { disconnectReason: 'disconnected' });
    useTabsStore.getState().reconnect([id]);
    expect(lost()).toBe(false);

    useTabsStore.getState().close(id);
    expect(lost()).toBe(false);
  });
});

describe('the host monitor tab', () => {
  it('opens once per window: asking again goes to the tab that is there', () => {
    const first = useTabsStore.getState().openMonitor();
    const sessionId = useTabsStore.getState().open({ kind: 'local' }, 'Shell');
    expect(useTabsStore.getState().activeId).toBe(sessionId);

    const second = useTabsStore.getState().openMonitor();

    expect(second).toBe(first);
    const state = useTabsStore.getState();
    expect(state.tabs.filter((tab) => tab.view === 'monitor')).toHaveLength(1);
    expect(state.activeId).toBe(first);
    expect(state.tabs[0]).toMatchObject({ title: 'Host monitor', profile: null, status: 'idle', view: 'monitor' });
  });

  it('opens the hosts as a tab of their own, once per window, beside the monitor', () => {
    const monitorId = useTabsStore.getState().openMonitor();
    const hostsId = useTabsStore.getState().openHosts();
    expect(hostsId).not.toBe(monitorId);
    useTabsStore.getState().activate(monitorId);

    expect(useTabsStore.getState().openHosts()).toBe(hostsId);

    const state = useTabsStore.getState();
    expect(state.activeId).toBe(hostsId);
    expect(state.tabs.map((tab) => tab.view)).toEqual(['monitor', 'hosts']);
    expect(state.tabs[1]).toMatchObject({ title: 'Sessions', profile: null, status: 'idle' });
    expect(isEmptyTab(state.tabs[1]!)).toBe(false);
  });

  it('takes the place of an untouched new tab in front', () => {
    const emptyId = useTabsStore.getState().openEmpty();
    const monitorId = useTabsStore.getState().openMonitor();
    const state = useTabsStore.getState();
    expect(state.tabs.map((tab) => tab.id)).toEqual([monitorId]);
    expect(state.tabs.some((tab) => tab.id === emptyId)).toBe(false);
    expect(findPane(state.root, 'pane-test')?.activeTabId).toBe(monitorId);
  });

  it('is not a tab still choosing its session: a host opened next gets a tab of its own', () => {
    const monitorId = useTabsStore.getState().openMonitor();
    expect(isEmptyTab(useTabsStore.getState().tabs[0]!)).toBe(false);
    expect(useTabsStore.getState().replaceEmpty(monitorId, { kind: 'local' }, 'Shell')).toBe(false);

    const sessionId = openSessionProfile({ kind: 'ssh', target: 'web-01' }, 'web-01');

    const state = useTabsStore.getState();
    expect(sessionId).not.toBe(monitorId);
    expect(state.tabs.map((tab) => tab.view ?? tab.profile?.kind)).toEqual(['monitor', 'ssh']);
  });

  it('comes back from a saved layout as a monitor, not as a session', () => {
    useTabsStore.getState().restore({
      version: 1,
      activePaneId: 'pane',
      root: {
        id: 'pane',
        type: 'pane',
        activeTabId: 'monitor-tab',
        tabs: [
          { id: 'monitor-tab', kind: 'monitor', title: 'Host monitor', pinned: true },
          {
            id: 'ssh-tab',
            kind: 'terminal',
            title: 'web-01',
            profile: { kind: 'ssh', target: 'web-01' },
            offerReconnect: true,
          },
        ],
      },
    });
    const state = useTabsStore.getState();
    expect(state.activeId).toBe('monitor-tab');
    expect(state.tabs[0]).toMatchObject({ id: 'monitor-tab', view: 'monitor', profile: null, status: 'idle', pinned: true });
    expect(state.tabs[1]).toMatchObject({ id: 'ssh-tab', status: 'closed', restored: true });
    // Asking for the monitor afterwards finds the restored one.
    expect(state.openMonitor()).toBe('monitor-tab');
  });
});
