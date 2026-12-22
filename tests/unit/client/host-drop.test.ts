import { beforeEach, describe, expect, it } from 'vitest';
import type { SshHostEntry } from '@muxus/shared';
import { leftToHostsTab } from '../../../client/src/canvas-drop.js';
import { openDraggedHosts } from '../../../client/src/host-drop.js';
import { managedHostKey } from '../../../client/src/managed-hosts.js';
import { useHostDragStore } from '../../../client/src/state/host-drag.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { panesInOrder, type PaneNode } from '../../../client/src/state/workspace-layout.js';

beforeEach(() => {
  useTabsStore.setState({
    tabs: [],
    unreadOutputIds: new Set(),
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
  });
  useHostDragStore.setState({ source: null });
});

describe('hosts dragged over the hosts tab', () => {
  const over = (hostsTab: boolean) => ({ closest: () => (hostsTab ? {} : null) }) as unknown as Element;
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  const middle = { kind: 'center', paneId: 'pane-test', rect } as const;

  it('are filed and put in order there, and open a session over any other pane', () => {
    expect(leftToHostsTab({ kind: 'hosts' }, middle, over(true))).toBe(true);
    expect(leftToHostsTab({ kind: 'hosts' }, middle, over(false))).toBe(false);
  });

  it('open a tab view at the side of the window all the same', () => {
    expect(leftToHostsTab({ kind: 'hosts' }, { kind: 'view', side: 'left', rect }, over(true))).toBe(false);
  });

  it('are the only thing it keeps from the canvas', () => {
    expect(leftToHostsTab({ kind: 'rail', item: 'monitor' }, middle, over(true))).toBe(false);
  });
});

describe('hosts dropped on a pane', () => {
  it('opens a host beside a background tab without disturbing the current split', () => {
    const store = useTabsStore.getState;
    store().setGrouped(true);
    try {
      const background = store().open({ kind: 'local' }, 'Logs');
      const a = store().open({ kind: 'local' }, 'One');
      const b = store().open({ kind: 'local' }, 'Two');
      store().showBeside(b, 'down', a);
      const firstSplit = store().root;
      const router = { kind: 'ssh', entry: { alias: 'router' } as SshHostEntry } as const;
      useHostDragStore.getState().setSource({
        kind: 'host', hosts: [{ hostKey: managedHostKey(router), parentKey: '' }],
      });
      openDraggedHosts(store().activePaneId, [router], background);
      const last = store().tabs.at(-1)!;
      expect(last.title).toBe('router');
      expect(panesInOrder(store().root).map((pane) => pane.activeTabId)).toEqual([background, last.id]);
      store().activate(a);
      expect(store().root).toEqual(firstSplit);
    } finally {
      store().setGrouped(false);
    }
  });

  it('open in that pane and end tiling, leaving the grid as it is', () => {
    for (const title of ['One', 'Two', 'Three']) {
      useTabsStore.getState().open({ kind: 'local' }, title);
    }
    useTabsStore.getState().arrangeTabs('columns');
    const { root, tabs } = useTabsStore.getState();
    const paneId = tabs[0]!.paneId;
    const router = { kind: 'ssh', entry: { alias: 'router' } as SshHostEntry } as const;
    useHostDragStore.getState().setSource({
      kind: 'host',
      hosts: [{ hostKey: managedHostKey(router), parentKey: '' }],
    });

    openDraggedHosts(paneId, [router]);

    const state = useTabsStore.getState();
    const paneIds = (node: PaneNode) => panesInOrder(node).map((pane) => pane.id);
    expect(state.tiling).toBeNull();
    expect(paneIds(state.root)).toEqual(paneIds(root));
    expect(state.tabs.filter((tab) => tab.paneId === paneId).map((tab) => tab.title)).toEqual([
      'One',
      'router',
    ]);
    expect(useHostDragStore.getState().source).toBeNull();
  });
});
