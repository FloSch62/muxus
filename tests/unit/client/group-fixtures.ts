import { afterEach, beforeEach } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { useTabsStore, tabsInOrder, type SessionTab } from '../../../client/src/state/tabs.js';
import {
  groupsInStrip,
  tabLabels,
  workspaceGroupFocus,
  workspaceRoot,
} from '../../../client/src/state/tab-groups.js';
import { panesInOrder, serializeWorkspace, type PaneNode } from '../../../client/src/state/workspace-layout.js';

export const state = useTabsStore.getState;
export const ssh = (target: string) => ({ kind: 'ssh' as const, target });
export const host = (title: string) => ({ profile: ssh(title), title });
export const visible = () =>
  panesInOrder(state().root)
    .filter((pane) => !state().zoomedPaneId || pane.id === state().zoomedPaneId)
    .map((pane) => pane.activeTabId);
export const ordered = () => tabsInOrder(state().root, state().tabs, state().groups, state().groupHeaders);
export const order = () => ordered().map((tab) => tab.id);
export const labels = () => tabLabels(ordered(), state().layouts, state().stage);
/** The strip's groups: the tabs of each host, or of each Rex or tmux session. */
export const strip = (folded: string[] = []) =>
  groupsInStrip(state().groups!, state().stage, state().tabs, new Map(folded.map((key) => [key, false])), state().activeId);
export const branch = (node: PaneNode, index: 0 | 1): PaneNode => {
  if (node.type !== 'split') throw new Error('Not a split');
  return node.children[index];
};
/** What is saved of the window, and read back as a workspace is. */
export const saved = () => {
  const { groups, stage, tabs, activePaneId, root } = state();
  const layout = serializeWorkspace(workspaceRoot(groups!, root, stage, state().layouts), tabs as SessionTab[], activePaneId);
  layout.groupFocus = workspaceGroupFocus(groups!, stage, tabs);
  return JSON.parse(JSON.stringify(layout)) as typeof layout;
};

beforeEach(() => {
  state().restore({ version: 1, root: null });
  state().setGrouped(true);
});

afterEach(() => {
  if (state().groupHeaders) state().toggleGroupHeaders();
  state().setGrouped(false);
  state().restore({ version: 1, root: null });
});

export const connections: [SessionProfile, string, string][] = [
  [{ kind: 'rdp', host: 'server', port: 3389 }, 'RDP', 'Desktop'],
  [{ kind: 'vnc', host: 'server', port: 5900 }, 'VNC', 'Desktop'],
  [{ kind: 'gnmi', host: 'router', port: 57400 }, 'gNMI', 'Workbench'],
  [{ kind: 'netconf', host: 'router', port: 830 }, 'NETCONF', 'Workbench'],
  [{ kind: 'telnet', host: 'router', port: 23 }, 'Telnet', 'Console'],
  [{ kind: 'serial', path: '/dev/test', baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' }, 'Serial', 'Console'],
];
