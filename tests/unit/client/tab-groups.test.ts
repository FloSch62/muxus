import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { useTabsStore, tabsInOrder, type SessionTab } from '../../../client/src/state/tabs.js';
import { groupMembers, workspaceGroupFocus, workspaceRoot } from '../../../client/src/state/tab-groups.js';
import { panesInOrder, serializeWorkspace } from '../../../client/src/state/workspace-layout.js';
import {
  closeButtonLabel, connectionProtocol, memberName, openTool, splitSession,
} from '../../../client/src/pane-actions.js';
import { requestCloseTabTerminal, requestCloseTabs } from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

const state = useTabsStore.getState;
const ssh = (target: string) => ({ kind: 'ssh' as const, target });
const host = (title: string) => ({ profile: ssh(title), title });
const visible = () =>
  panesInOrder(state().root)
    .filter((pane) => !state().zoomedPaneId || pane.id === state().zoomedPaneId)
    .map((pane) => pane.activeTabId);
const order = () => tabsInOrder(state().root, state().tabs, state().groups).map((tab) => tab.id);

beforeEach(() => {
  state().restore({ version: 1, root: null });
  state().setGrouped(true);
});

afterEach(() => {
  state().setGrouped(false);
  state().restore({ version: 1, root: null });
});

const connections: [SessionProfile, string, string][] = [
  [{ kind: 'rdp', host: 'server', port: 3389 }, 'RDP', 'Desktop'],
  [{ kind: 'vnc', host: 'server', port: 5900 }, 'VNC', 'Desktop'],
  [{ kind: 'gnmi', host: 'router', port: 57400 }, 'gNMI', 'Workbench'],
  [{ kind: 'netconf', host: 'router', port: 830 }, 'NETCONF', 'Workbench'],
  [{ kind: 'telnet', host: 'router', port: 23 }, 'Telnet', 'Console'],
  [{ kind: 'serial', path: '/dev/test', baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' }, 'Serial', 'Console'],
];

describe('desktop, management and console panes', () => {
  beforeEach(() => {
    usePrefsStore.setState({ keptTabCloseAction: 'end', confirmRexEnd: false, confirmCloseConnected: true, confirmDisconnectOnClose: true });
    useDialogStore.setState({ queue: [] });
  });

  afterEach(() => {
    usePrefsStore.setState({ keptTabCloseAction: 'ask', confirmRexEnd: true, confirmCloseConnected: true, confirmDisconnectOnClose: true });
    useDialogStore.setState({ queue: [] });
  });

  it.each(connections)('identifies %s and offers a disconnect without ending a terminal', async (profile, protocol, view) => {
    const id = state().open(profile, 'lab');
    state().update(id, { status: 'connected' });
    const tab = state().tabs[0]!;
    expect(connectionProtocol(profile)).toBe(protocol);
    expect(memberName(tab)).toBe(view);
    expect(closeButtonLabel(tab, 'end', [tab])).toBe(`Disconnect ${protocol} and close “lab”`);

    const close = requestCloseTabTerminal(tab);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm', confirmLabel: 'Disconnect', destructive: false, description: expect.stringContaining(protocol),
    });
    useDialogStore.getState().resolveHead(false);
    await close;
    expect(state().activeId).toBe(id);
    const confirm = requestCloseTabTerminal(tab);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const prompt = useDialogStore.getState().queue[0];
    if (prompt?.kind !== 'confirm') throw new Error('Missing disconnect confirmation');
    prompt.checkbox?.onChecked();
    useDialogStore.getState().resolveHead(true);
    await confirm;
    expect(usePrefsStore.getState()).toMatchObject({ confirmDisconnectOnClose: false, confirmCloseConnected: true });
    const another = state().open(profile, 'second');
    state().update(another, { status: 'connected' });
    await requestCloseTabTerminal(state().tabs[0]!);
    expect(state().tabs).toHaveLength(0);
    expect(useDialogStore.getState().queue).toHaveLength(0);
  });

  it.each(connections)('splits %s into a fresh connection except for exclusive serial ports', async (profile, _, view) => {
    const id = state().open(profile, 'lab');
    await splitSession(state().tabs[0]!, 'right');
    expect(state().groups).toHaveLength(1);
    if (profile.kind === 'serial') {
      expect(visible()).toEqual([id]);
      return;
    }
    expect(visible()).toEqual([id, state().tabs[1]!.id]);
    expect(state().tabs[1]!.profile).toEqual(profile);
    expect(state().tabs.map((tab) => memberName(tab, state().tabs))).toEqual([view + ' 1', view + ' 2']);
  });

  it('still asks before ending a terminal in a mixed selection when disconnects are silent', async () => {
    usePrefsStore.setState({ confirmDisconnectOnClose: false });
    const ids = [
      state().open({ kind: 'local' }, 'Local'),
      state().open({ kind: 'vnc', host: 'lab', port: 5900 }, 'lab'),
      state().open({ kind: 'gnmi', host: 'lab', port: 57400 }, 'lab'),
      state().open({ kind: 'local', environment: { kind: 'tmux', block: 'a', session: 'b' } }, 'work'),
    ];
    for (const id of ids) state().update(id, { status: 'connected' });
    const close = requestCloseTabs(ids);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useDialogStore.getState().queue[0]).toMatchObject({
      kind: 'confirm', description: 'This will end 1 terminal and disconnect 2 sessions.', destructive: true, checkbox: undefined,
    });
    useDialogStore.getState().resolveHead(true);
    await close;
    expect(state().tabs).toHaveLength(0);
  });
});

describe('workspace tab groups', () => {
  it('distinguishes login targets and kept sessions even when labels and session IDs match', () => {
    const open = (profile: SessionProfile) => state().open(profile, 'same');
    open({ kind: 'local' });
    open({ kind: 'local', shell: '/bin/bash' });
    open(ssh('prod'));
    open(ssh('prod'));
    open({ ...ssh('prod'), user: 'other' });
    for (const kind of ['rex', 'tmux'] as const) {
      for (const block of ['one', 'two']) {
        open({ ...ssh('prod'), environment: { kind, session: 'same', block } });
      }
      open({ ...ssh('other'), environment: { kind, session: 'same', block: 'one' } });
    }
    expect(state().groups?.map((group) => groupMembers(group, state().tabs).length)).toEqual([
      2, 2, 1, 2, 1, 2, 1,
    ]);
  });

  it('keeps focus and numbering when replacing one visible target, swapping groups or closing a pane', () => {
    const a = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    const b = state().openPane(host('b'), undefined, { source: files, direction: 'right' });
    expect(visible()).toEqual([a, files, b]);
    const c = state().openPane(host('c'));
    expect(visible()).toEqual([a, files, c]);
    state().activate(b);
    expect(visible()).toEqual([a, files, b]);
    expect(order()).toEqual([a, files, b, c]);
    state().swapPanes(state().activePaneId, state().tabs[0]!.paneId);
    expect(visible()).toEqual([b, a, files]);
    state().close(b);
    expect(visible()).toEqual([a, files]);
    state().close(c);
    expect(visible()).toEqual([a, files]);
    state().close(a);
    state().close(files);
    expect(state().activeId).toBeNull();
    expect(state().groups).toEqual([]);
  });

  it('restores the focused group from a maximized pane without moving focus or changing the split', () => {
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    state().resizeSplit(state().root.id, 0.65);
    const { root, activePaneId } = state();
    state().toggleZoom();
    state().notifyOutput(shell);
    expect(visible()).toEqual([files]);
    expect(state().unreadOutputIds.has(shell)).toBe(true);

    state().activate(files, { showSplits: true });
    expect(visible()).toEqual([shell, files]);
    expect(state().unreadOutputIds.has(shell)).toBe(false);
    state().activate(files, { showSplits: true });
    expect(state().root).toEqual(root);
    expect(state().activePaneId).toBe(activePaneId);
    expect(state().zoomedPaneId).toBeNull();
  });

  it('brings a background split forward without expanding the neighbouring group', () => {
    const a = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    state().toggleGroupTabs();
    const b = state().openPane(host('b'));
    const ports = state().openPane(host('b'), 'ports', { source: b, direction: 'right' });
    state().toggleGroupTabs();
    const c = state().openPane(host('c'), undefined, { source: ports, direction: 'left' });
    expect(visible()).toEqual([c, ports]);
    state().activate(files, { showSplits: true });
    expect(visible()).toEqual([a, files, ports]);
    expect(state().activeId).toBe(files);
    state().activate(c, { showSplits: true });
    expect(visible()).toEqual([c, ports]);
    expect(state().activeId).toBe(c);
    expect(order()).toEqual([a, files, b, ports, c]);
  });

  it('removes just one group from a split and can bring it back with its panes intact', () => {
    const a = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    const b = state().openPane(host('b'), undefined, { source: files, direction: 'right' });
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    const [first, second, third] = state().groups!;
    expect(visible()).toEqual([a, files, b, c]);
    state().removeGroupFromSplit(first!.key);
    expect(visible()).toEqual([b, c]);
    expect(state().activeId).toBe(c);
    state().removeGroupFromSplit(third!.key);
    expect(visible()).toEqual([b]);
    expect(state().activeId).toBe(b);
    state().removeGroupFromSplit(second!.key);
    expect(visible()).toEqual([b]);
    state().showBeside(files, 'right');
    state().removeGroupFromSplit(third!.key);
    expect(visible()).toEqual([b, a, files]);
    expect(state().activeId).toBe(files);
    expect(order()).toEqual([a, files, b, c]);
  });

  it('preserves the layout when the server assigns a permanent session ID', () => {
    const a = state().openPane(host('a'));
    const id = state().openPane(
      {
        title: 'work',
        profile: {
          kind: 'local',
          environment: { kind: 'rex', startNew: true },
        },
      },
      undefined,
      { source: a, direction: 'left' },
    );
    const pane = state().activePaneId;
    state().setRexTerminal(id, { session: 'assigned', block: 'one' });
    expect(state().activePaneId).toBe(pane);
    expect(visible()).toEqual([id, a]);
  });

  it('shows an already open tool beside another server without duplicating it', () => {
    openTool(ssh('b'), 'ports', 'b');
    const ports = state().activeId;
    const source = state().openPane(host('a'));
    openTool(ssh('b'), 'ports', 'b', undefined, { source, direction: 'left' });
    expect(visible()).toEqual([ports, source]);
    expect(state().tabs).toHaveLength(2);
  });

  it('restores nested geometry, hidden targets, tools, tab mode and selection', () => {
    const parked = state().openPane(host('c'));
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    state().resizeSplit(state().root.id, 0.62);
    state().toggleGroupTabs();
    const ports = state().openPane(host('b'), 'ports', { source: files, direction: 'left' });
    state().resizeSplit(state().root.id, 0.35);
    const { groups, stage, tabs, activePaneId, root } = state();
    const layout = serializeWorkspace(workspaceRoot(groups!, root, stage), tabs as SessionTab[], activePaneId);
    layout.groupFocus = workspaceGroupFocus(groups!, stage);
    state().restore(JSON.parse(JSON.stringify(layout)));
    expect(order()).toEqual([parked, shell, files, ports]);
    expect(visible()).toEqual([ports, files]);
    expect(state().activeId).toBe(ports);
    expect(state().tabs.find((item) => item.id === ports)?.tool).toBe('ports');
    state().activate(files);
    expect(visible()).toEqual([ports, files]);
    state().activate(files, { showSplits: true });
    expect(visible()).toEqual([ports, shell, files]);
    expect(state().root).toMatchObject({ ratio: 0.35, children: [{}, { ratio: 0.62, direction: 'vertical' }] });
  });

  it('keeps focus in a tabbed group when closing its foreground tab alongside another host', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'));
    const third = state().openPane(host('b'), undefined, { source: second, direction: 'right' });
    state().activate(second);
    state().close(second);
    expect(visible()).toEqual([first, third]);
    expect(state().activeId).toBe(first);
  });

  it('folds hidden groups into a strip when grouping is switched off', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('b'));
    const third = state().openPane(host('b'));
    state().setGrouped(false);
    expect(visible()).toEqual([third]);
    expect(order()).toEqual([first, second, third]);
    state().activate(first);
    expect(visible()).toEqual([first]);
  });

  it('converts an old strip with a background tab without reusing the active pane ID', () => {
    state().setGrouped(false);
    const a = state().open(ssh('a'), 'a');
    const b = state().open(ssh('b'), 'b');
    state().setGrouped(true);
    expect(new Set(state().tabs.map((tab) => tab.paneId)).size).toBe(2);
    expect(visible()).toEqual([b]);
    state().showBeside(a, 'down');
    expect(visible()).toEqual([b, a]);
  });
});
