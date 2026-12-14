import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { useTabsStore, tabsInOrder, type SessionTab } from '../../../client/src/state/tabs.js';
import {
  groupMembers, groupsInStrip, ungroupedStrip, workspaceGroupFocus, workspaceRoot,
} from '../../../client/src/state/tab-groups.js';
import { panesInOrder, serializeWorkspace } from '../../../client/src/state/workspace-layout.js';
import {
  choosePane, closeButtonLabel, connectionProtocol, memberName, openTool, paneSessionOptions, splitSession,
} from '../../../client/src/pane-actions.js';
import { hostSessionTabs } from '../../../client/src/host-sessions.js';
import { newKeptSession } from '../../../client/src/rex-sessions.js';
import type { RexHostRecord } from '../../../client/src/state/rex-hosts.js';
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

describe('New tab session choices', () => {
  const profile = ssh('build');

  it('allows an explicit Rex or tmux session on a new SSH address without changing its default', () => {
    expect(paneSessionOptions(profile, undefined, undefined, 'tmux')).toEqual({
      servers: ['rex', 'tmux'], defaultServer: undefined,
    });
    expect(paneSessionOptions(profile, undefined, 'ready', 'tmux').servers).toEqual([]);
    expect(paneSessionOptions(profile, undefined, 'unsupported', 'rex').servers).toEqual([]);
    expect(paneSessionOptions({ kind: 'local' }, undefined, undefined, 'rex').servers).toEqual([]);
  });

  it('offers only usable servers after discovery and honors the preferred one', () => {
    const both: RexHostRecord = {
      key: 'ssh:build', label: 'build', profile, running: false, sessions: [], seenAt: 1, servers: ['rex', 'tmux'],
    };
    expect(paneSessionOptions(profile, both, 'ready', 'tmux')).toEqual({
      servers: ['rex', 'tmux'], defaultServer: 'tmux',
    });
    const old = { ...both, tmux: { unsupported: 'too old' } };
    expect(paneSessionOptions(profile, old, 'ready', 'tmux')).toEqual({ servers: ['rex'], defaultServer: undefined });
    expect(paneSessionOptions(profile, { ...both, hidden: true }, 'ready', 'rex').servers).toEqual([]);
    expect(paneSessionOptions({ ...profile, environment: newKeptSession('rex') }, both, 'ready', 'tmux').servers)
      .toEqual([]);
  });
});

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
  it('shows all tabs in shortcut order and numbers duplicate titles without changing the split or folds', () => {
    const background = state().openPane(host('c'), 'files');
    const first = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: first, direction: 'right' });
    const second = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: second, direction: 'right' });
    const { groups, stage, tabs } = state();
    const before = visible();
    const strip = groupsInStrip(groups!, stage, tabs, new Set([groups![1]!.key]));
    const flat = ungroupedStrip(strip);
    expect(flat.tabs.map((tab) => tab.id)).toEqual(order());
    expect(flat.tabs.map((tab) => tab.id)).toEqual([background, first, files, second, b]);
    expect(flat.suffixes).toEqual(new Map([[first, 1], [second, 2]]));
    expect(strip.map((group) => group.expanded)).toEqual([false, false, true]);
    expect(visible()).toEqual(before);
  });

  it('keeps the tabs of every group in the split visible as focus moves', () => {
    const a = state().openPane({ ...host('a'), color: '#ef5350' });
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    const b = state().openPane({ ...host('b'), color: '#42a5f5' });
    const other = state().openPane(host('b'));
    const strip = () => groupsInStrip(state().groups!, state().stage, state().tabs, new Set());
    const shown = () => strip().filter((entry) => entry.expanded).map(({ members }) => members.map((tab) => tab.id));

    expect(strip().map((entry) => entry.placement)).toEqual(['background', 'single']);
    expect(shown()).toEqual([[b, other]]);
    state().showBeside(files, 'right');
    expect(visible()).toEqual([other, a, files]);
    expect(strip().map((entry) => entry.placement)).toEqual(['split', 'split']);
    expect(strip().map((entry) => entry.color)).toEqual(['#ef5350', '#42a5f5']);
    expect(shown()).toEqual([[a, files], [b, other]]);
    state().activate(b);
    expect(visible()).toEqual([b, a, files]);
    expect(shown()).toEqual([[a, files], [b, other]]);

    state().removeGroupFromSplit(strip()[1]!.group.key);
    expect(strip().map((entry) => entry.placement)).toEqual(['single', 'background']);
    expect(shown()).toEqual([[a, files]]);
    state().showBeside(b, 'down');
    expect(state().stage).toMatchObject({ type: 'split', direction: 'vertical' });
    expect(shown()).toEqual([[a, files], [b, other]]);
  });

  it('folds only the groups whose tabs were explicitly hidden', () => {
    state().openPane(host('a'));
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const files = state().openPane(host('b'), 'files', { source: b, direction: 'down' });
    const [first, second] = state().groups!;
    const expanded = (...keys: string[]) =>
      groupsInStrip(state().groups!, state().stage, state().tabs, new Set(keys)).map((entry) => entry.expanded);
    expect(expanded(first!.key)).toEqual([false, true]);
    expect(expanded(first!.key, second!.key)).toEqual([false, false]);
    state().activate(a);
    expect(expanded(second!.key)).toEqual([true, false]);
    state().close(files);
    expect(expanded(second!.key)).toEqual([true, true]);
  });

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

  it('adds a pane that asks what to show to its group and fills it where it is', () => {
    const shell = state().openPane(host('a'));
    const other = state().openPane(host('b'), undefined, { source: shell, direction: 'right' });
    state().activate(shell);
    choosePane({ source: shell, direction: 'down' });
    const asking = state().activeId!;
    expect(state().tabs.find((tab) => tab.id === asking)).toMatchObject({ tool: 'new', title: 'a' });
    expect(memberName(state().tabs.find((tab) => tab.id === asking)!, state().tabs)).toBe('New pane');
    expect(visible()).toEqual([shell, asking, other]);
    expect(state().groups?.map((group) => groupMembers(group, state().tabs).length)).toEqual([2, 1]);

    // A group asks one question at a time.
    state().activate(shell);
    choosePane({ source: shell, direction: 'right' });
    expect(state().activeId).toBe(asking);
    expect(state().tabs).toHaveLength(3);

    const { activePaneId } = state();
    state().resizeSplit(state().groups![0]!.root.id, 0.7);
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'right' }, asking);
    expect(visible()).toEqual([shell, files, other]);
    expect(state().activePaneId).toBe(activePaneId);
    expect(state().groups![0]!.root).toMatchObject({ direction: 'vertical', ratio: 0.7 });
    expect(state().tabs.some((tab) => tab.id === asking)).toBe(false);
  });

  it('opens another host beside the group once the asking pane is given back', () => {
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    choosePane({ source: shell, direction: 'right' });
    const asking = state().activeId!;
    expect(visible()).toEqual([shell, asking, files]);
    state().close(asking);
    state().activate(shell);
    const other = state().openPane(host('b'), undefined, { source: shell, direction: 'right' });
    expect(visible()).toEqual([shell, files, other]);
    expect(state().stage).toMatchObject({ type: 'split', direction: 'horizontal' });
  });

  it('opens the choice in a tab of its own when there is no session to add a pane to', () => {
    choosePane({});
    expect(state().tabs).toMatchObject([{ profile: null, title: 'New tab' }]);
    choosePane({});
    expect(state().tabs).toHaveLength(1);
  });

  it.each(['rex', 'tmux'] as const)('starts a new remote %s session in the New tab slot beside another host', (kind) => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('b'), undefined, { source: first, direction: 'right' });
    choosePane({});
    const empty = state().activeId!;
    expect(visible()).toEqual([first, empty]);
    const profile = { ...ssh('b'), environment: newKeptSession(kind) };
    const id = state().openPane({ profile, title: 'b' }, undefined, undefined, empty);
    expect(visible()).toEqual([first, id]);
    expect(state().tabs.map((tab) => tab.id)).toEqual([first, second, id]);
    expect(state().groups).toHaveLength(3);
    state().setRexTerminal(id, { session: 's1', block: 't1' });
    expect(visible()).toEqual([first, id]);
  });

  it('keeps a pane that is still asking out of the sidebar and of saved workspaces', () => {
    const shell = state().openPane(host('a'));
    choosePane({ source: shell });
    const { root, tabs, groups, stage, activePaneId } = state();
    expect(hostSessionTabs(root, tabs, 'ssh:a').map((tab) => tab.id)).toEqual([shell]);
    const sessions = tabs.filter((tab): tab is SessionTab => tab.profile !== null);
    const saved = serializeWorkspace(workspaceRoot(groups!, root, stage), sessions, activePaneId);
    expect(JSON.stringify(saved)).not.toContain('"tool":"new"');
    expect(JSON.stringify(saved)).toContain(shell);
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
