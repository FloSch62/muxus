import { settle, answerDialog } from './tab-fixtures.js';
import type { WorkspaceLayoutV1 } from '@muxus/shared';
import { describe, expect, it } from 'vitest';
import { requestForceReconnect, requestForceReconnectAll } from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

describe('workspace restoration', () => {
  it('starts restored local shells without reconnecting remote sessions', () => {
    useTabsStore.getState().restore({
      version: 1,
      root: {
        id: 'pane-restored',
        type: 'pane',
        activeTabId: 'local-tab',
        tabs: [
          {
            id: 'local-tab',
            kind: 'terminal',
            title: 'Local',
            profile: { kind: 'local', cwd: '/srv/app' },
            offerReconnect: true,
          },
          {
            id: 'ssh-tab',
            kind: 'terminal',
            title: 'Router',
            profile: { kind: 'ssh', target: 'router' },
            offerReconnect: true,
          },
        ],
      },
      activePaneId: 'pane-restored',
    });

    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id: 'local-tab',
        status: 'connecting',
        connectOnMount: true,
        restored: true,
      }),
      expect.objectContaining({
        id: 'ssh-tab',
        status: 'closed',
        connectOnMount: false,
        restored: true,
      }),
    ]);
  });

  it('starts tabs over that are open under the ids of the layout', () => {
    const layout: WorkspaceLayoutV1 = {
      version: 1,
      root: {
        id: 'pane-restored',
        type: 'pane',
        activeTabId: 'ssh-tab',
        tabs: [
          {
            id: 'ssh-tab',
            kind: 'terminal',
            title: 'Router',
            profile: { kind: 'ssh', target: 'router' },
            offerReconnect: true,
          },
        ],
      },
      activePaneId: 'pane-restored',
    };
    const store = useTabsStore.getState;
    store().restore(layout, { connectRemote: true });
    store().update('ssh-tab', { status: 'connected' });
    const { restoreCount } = store();

    store().restore(layout, { connectRemote: true });
    expect(store().tabs).toEqual([
      expect.objectContaining({ id: 'ssh-tab', status: 'connecting', connectOnMount: true }),
    ]);
    // The canvas shows new views for them, which connect.
    expect(store().restoreCount).toBe(restoreCount + 1);
  });

  it('dials restored remote sessions when the restore opts in', () => {
    useTabsStore.getState().restore(
      {
        version: 1,
        root: {
          id: 'pane-restored',
          type: 'pane',
          activeTabId: 'ssh-tab',
          tabs: [
            {
              id: 'ssh-tab',
              kind: 'terminal',
              title: 'Router',
              profile: { kind: 'ssh', target: 'router' },
              offerReconnect: true,
            },
          ],
        },
        activePaneId: 'pane-restored',
      },
      { connectRemote: true },
    );

    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id: 'ssh-tab',
        status: 'connecting',
        connectOnMount: true,
      }),
    ]);
  });

  it('remembers whether a reconnect was the tab’s own doing or asked for', () => {
    const id = useTabsStore.getState().open({ kind: 'ssh', target: 'web-01', useConfig: true }, 'web-01');
    const tab = () => useTabsStore.getState().tabs.find((candidate) => candidate.id === id)!;
    useTabsStore.getState().update(id, { status: 'closed' });
    useTabsStore.getState().reconnect([id], { unattended: true });
    expect(tab()).toMatchObject({ status: 'connecting', reconnectRequest: 1, reconnectUnattended: true });
    useTabsStore.getState().update(id, { status: 'closed' });
    useTabsStore.getState().reconnect([id]);
    expect(tab()).toMatchObject({ reconnectRequest: 2, reconnectUnattended: false });
  });

  it('reconnects only selected ended sessions', () => {
    useTabsStore.getState().restore({
      version: 1,
      root: {
        id: 'pane-restored',
        type: 'pane',
        tabs: [
          {
            id: 'ssh-a',
            kind: 'terminal',
            title: 'A',
            profile: { kind: 'ssh', target: 'a' },
            offerReconnect: true,
          },
          {
            id: 'ssh-b',
            kind: 'terminal',
            title: 'B',
            profile: { kind: 'ssh', target: 'b' },
            offerReconnect: true,
          },
        ],
      },
    });

    useTabsStore.getState().reconnect(['ssh-b']);

    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({ id: 'ssh-a', status: 'closed', reconnectRequest: 0 }),
      expect.objectContaining({ id: 'ssh-b', status: 'connecting', reconnectRequest: 1 }),
    ]);
  });

  it('reconnects every ended workspace session with optional SSH reattachment', () => {
    useTabsStore.getState().restore({
      version: 1,
      root: {
        id: 'pane-restored',
        type: 'pane',
        tabs: [
          {
            id: 'ssh-a',
            kind: 'terminal',
            title: 'A',
            profile: { kind: 'ssh', target: 'a' },
            offerReconnect: true,
          },
          {
            id: 'telnet-b',
            kind: 'terminal',
            title: 'B',
            profile: { kind: 'telnet', host: 'b', port: 23 },
            offerReconnect: true,
          },
        ],
      },
    });

    useTabsStore.getState().reconnectAll({ reattach: 'tmux' });

    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id: 'ssh-a',
        status: 'connecting',
        reconnectRequest: 1,
        reconnectMode: 'tmux',
      }),
      expect.objectContaining({
        id: 'telnet-b',
        status: 'connecting',
        reconnectRequest: 1,
        reconnectMode: undefined,
      }),
    ]);
  });

  it('force reconnects every remote session without replacing local shells', () => {
    const localId = useTabsStore.getState().open({ kind: 'local' }, 'Local');
    const sshId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router',
    );
    const telnetId = useTabsStore.getState().open(
      { kind: 'telnet', host: 'console', port: 23 },
      'Console',
    );
    useTabsStore.getState().update(sshId, {
      status: 'connected',
      connId: 'old-transport',
    });
    useTabsStore.getState().update(telnetId, {
      status: 'interrupted',
      failureReason: 'not responding',
      disconnectReason: 'disconnected',
    });

    useTabsStore.getState().forceReconnectAll();

    expect(useTabsStore.getState().tabs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: localId,
          status: 'connecting',
          reconnectRequest: 0,
        }),
        expect.objectContaining({
          id: sshId,
          status: 'connecting',
          connId: undefined,
          reconnectRequest: 1,
          freshTransport: expect.any(String),
          failureReason: undefined,
        }),
        expect.objectContaining({
          id: telnetId,
          status: 'connecting',
          reconnectRequest: 1,
          freshTransport: undefined,
          failureReason: undefined,
          disconnectReason: undefined,
        }),
      ]),
    );
  });

  it('confirms before force reconnecting live remote sessions', async () => {
    const sshId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router',
    );
    useTabsStore.getState().update(sshId, { status: 'connected' });

    const pending = requestForceReconnectAll();
    await settle();

    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm',
      title: 'Force reconnect 1 remote session?',
      destructive: true,
    });
    await answerDialog(true);

    expect(await pending).toBe(true);
    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id: sshId,
        status: 'connecting',
        reconnectRequest: 1,
        freshTransport: expect.any(String),
      }),
    ]);
  });

  it('force reconnects one session while its siblings keep their transport', () => {
    const sshId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router',
    );
    const siblingId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router 2',
    );
    useTabsStore.getState().update(sshId, { status: 'connected', connId: 'shared' });
    useTabsStore.getState().update(siblingId, { status: 'connected', connId: 'shared' });

    useTabsStore.getState().forceReconnect(sshId);

    expect(useTabsStore.getState().tabs).toEqual([
      expect.objectContaining({
        id: sshId,
        status: 'connecting',
        connId: undefined,
        reconnectRequest: 1,
        freshTransport: expect.any(String),
      }),
      expect.objectContaining({
        id: siblingId,
        status: 'connected',
        connId: 'shared',
        reconnectRequest: 0,
      }),
    ]);
    expect(useTabsStore.getState().tabs[1]!.freshTransport).toBeUndefined();
  });

  it('confirms before force reconnecting one live session', async () => {
    const sshId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router',
    );
    useTabsStore.getState().update(sshId, { status: 'connected' });

    const pending = requestForceReconnect(sshId);
    await settle();

    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm',
      title: 'Force reconnect Router?',
      destructive: true,
    });
    await answerDialog(true);

    expect(await pending).toBe(true);
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      status: 'connecting',
      reconnectRequest: 1,
      freshTransport: expect.any(String),
    });
  });

  it('force reconnects an ended session without a confirmation', async () => {
    const sshId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router',
    );
    useTabsStore.getState().update(sshId, { status: 'closed' });

    expect(await requestForceReconnect(sshId)).toBe(true);

    expect(useDialogStore.getState().queue).toEqual([]);
    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      status: 'connecting',
      reconnectRequest: 1,
      freshTransport: expect.any(String),
    });
  });

  it('keeps an unfulfilled fresh-transport request across retries until success', () => {
    const sshId = useTabsStore.getState().open(
      { kind: 'ssh', target: 'router' },
      'Router',
    );
    useTabsStore.getState().update(sshId, { status: 'connected' });
    useTabsStore.getState().forceReconnectAll();
    const token = useTabsStore.getState().tabs[0]!.freshTransport;
    expect(token).toEqual(expect.any(String));

    // A failed forced dial retries through reconnect() and must stay fresh —
    // never silently multiplex onto the transport it was meant to replace.
    useTabsStore.getState().update(sshId, { status: 'closed' });
    useTabsStore.getState().reconnect([sshId]);
    expect(useTabsStore.getState().tabs[0]!.freshTransport).toBe(token);

    // Success clears it, the way the terminal ready handler does.
    useTabsStore.getState().update(sshId, {
      status: 'connected',
      freshTransport: undefined,
    });
    expect(useTabsStore.getState().tabs[0]!.freshTransport).toBeUndefined();
  });

  it('clears stale failure details when manually reconnecting', () => {
    useTabsStore.getState().restore({
      version: 1,
      root: {
        id: 'pane-restored',
        type: 'pane',
        tabs: [
          {
            id: 'ssh-a',
            kind: 'terminal',
            title: 'A',
            profile: { kind: 'ssh', target: 'a' },
            offerReconnect: true,
          },
        ],
      },
    });
    useTabsStore.getState().update('ssh-a', {
      failureReason: 'network unreachable',
      disconnectReason: 'failed',
    });

    useTabsStore.getState().reconnect(['ssh-a'], { reattach: 'screen' });

    expect(useTabsStore.getState().tabs[0]).toMatchObject({
      status: 'connecting',
      reconnectMode: 'screen',
      failureReason: undefined,
      disconnectReason: undefined,
    });
  });

  it('clears the canvas when opening an empty workspace', () => {
    useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');
    useTabsStore.getState().restore({ version: 1, root: null });

    expect(useTabsStore.getState()).toMatchObject({
      tabs: [],
      root: { type: 'pane', activeTabId: null },
      activeId: null,
    });
  });
});

describe('session-set layouts', () => {
  const entries = [
    { profile: { kind: 'ssh' as const, target: 'a' }, title: 'A' },
    { profile: { kind: 'ssh' as const, target: 'b' }, title: 'B' },
    { profile: { kind: 'ssh' as const, target: 'c' }, title: 'C' },
    { profile: { kind: 'ssh' as const, target: 'd' }, title: 'D' },
  ];

  it('launches a group as tabs in one pane', () => {
    useTabsStore.getState().launchSet(entries, 'tabs');
    const state = useTabsStore.getState();
    expect(state.root.type).toBe('pane');
    expect(new Set(state.tabs.map((tab) => tab.paneId)).size).toBe(1);
    expect(state.tabs.every((tab) => tab.status === 'connecting')).toBe(true);
  });

  it('launches a group as an even grid', () => {
    useTabsStore.getState().launchSet(entries, 'grid');
    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({
      type: 'split',
      direction: 'horizontal',
      children: [
        { type: 'split', direction: 'vertical' },
        { type: 'split', direction: 'vertical' },
      ],
    });
    expect(new Set(state.tabs.map((tab) => tab.paneId)).size).toBe(4);
  });
});
