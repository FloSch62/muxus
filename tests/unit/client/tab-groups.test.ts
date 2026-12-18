import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import {
  canHidePane, canPlaceTabBeside, isOnScreen, useTabsStore, tabsInOrder, type SessionTab,
} from '../../../client/src/state/tabs.js';
import { groupsInStrip, tabLabels, workspaceGroupFocus, workspaceRoot } from '../../../client/src/state/tab-groups.js';
import {
  dropZoneAt, flattenPaneLayout, panesInOrder, serializeWorkspace, type PaneNode,
} from '../../../client/src/state/workspace-layout.js';
import { aimCanvasDrop, dropOnCanvas, railTabAction } from '../../../client/src/canvas-drop.js';
import {
  choosePane, closeButtonLabel, connectionProtocol, memberName, openTool, paneSessionOptions, splitSession,
} from '../../../client/src/pane-actions.js';
import { hostSessionTabs } from '../../../client/src/host-sessions.js';
import { newKeptSession } from '../../../client/src/rex-sessions.js';
import type { RexHostRecord } from '../../../client/src/state/rex-hosts.js';
import {
  openLocalTerminal, requestCloseTabTerminal, requestCloseTabs, splitBeside, splitCopiesSession, splitTabPane,
} from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

const state = useTabsStore.getState;
const ssh = (target: string) => ({ kind: 'ssh' as const, target });
const host = (title: string) => ({ profile: ssh(title), title });
const visible = () =>
  panesInOrder(state().root)
    .filter((pane) => !state().zoomedPaneId || pane.id === state().zoomedPaneId)
    .map((pane) => pane.activeTabId);
const ordered = () => tabsInOrder(state().root, state().tabs, state().groups, state().groupHeaders);
const order = () => ordered().map((tab) => tab.id);
const labels = () => tabLabels(ordered(), state().layouts, state().stage);
/** The strip's groups: the tabs of each host, or of each Rex or tmux session. */
const strip = (folded: string[] = []) =>
  groupsInStrip(state().groups!, state().stage, state().tabs, new Map(folded.map((key) => [key, false])), state().activeId);
const branch = (node: PaneNode, index: 0 | 1): PaneNode => {
  if (node.type !== 'split') throw new Error('Not a split');
  return node.children[index];
};
/** What is saved of the window, and read back as a workspace is. */
const saved = () => {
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
    if (profile.kind === 'serial') {
      expect(state().tabs).toHaveLength(1);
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

describe('one pane per tab', () => {
  it('opens a standalone tab on its own and restores the entire split from either member', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    state().resizeSplit(state().root.id, 0.63);
    const split = state().root;
    const c = state().openPane(host('a'));
    expect(visible()).toEqual([c]);
    expect(labels().get(c)?.tile).toBeUndefined();
    expect(labels().get(a)?.tile).toMatchObject({ members: [a, b], visible: false });
    expect(isOnScreen(state(), b)).toBe(false);
    state().activate(b);
    expect(visible()).toEqual([a, b]);
    expect(state().root).toEqual(split);
    state().activate(a);
    expect(state().activeId).toBe(a);
    state().activate(c);
    expect(visible()).toEqual([c]);
    state().activate(a);
    expect(state().root).toEqual(split);
    expect(order()).toEqual([a, b, c]);
  });

  it('keeps separate mixed-host layouts and moves only the dragged tab between them', () => {
    const a = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    const b = state().openPane(host('b'));
    const ports = state().openPane(host('c'), 'ports', { source: b, direction: 'right' });
    expect(visible()).toEqual([b, ports]);
    state().activate(files);
    expect(visible()).toEqual([a, files]);
    state().showBeside(files, 'left', ports);
    expect(visible()).toEqual([b, files, ports]);
    expect(order()).toEqual([a, b, files, ports]);
    state().activate(a);
    expect(visible()).toEqual([a]);
    state().activate(ports);
    expect(visible()).toEqual([b, files, ports]);
    state().showAlone([files]);
    expect(visible()).toEqual([files]);
    expect(labels().get(files)?.tile).toBeUndefined();
    state().activate(b);
    expect(visible()).toEqual([b, ports]);
    expect(state().layouts).toHaveLength(1);
  });

  it('places a resumed session as a unit at the edge and keeps its split ratios', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const one = state().openPane(host('kept'));
    const two = state().openPane(host('kept'), undefined, { source: one, direction: 'down' });
    state().resizeSplit(state().root.id, 0.62);
    state().fillPane(one, b, 'left', true);
    expect(visible()).toEqual([one, two, a, b]);
    expect(branch(state().root, 0)).toMatchObject({ direction: 'vertical', ratio: 0.62 });
    expect(state().layouts).toHaveLength(1);
    state().restore(saved());
    expect(visible()).toEqual([one, two, a, b]);
    expect(state().activeId).toBe(one);
  });

  it('lets a pane leave a visible or background split while keeping the other panes and tabs open', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'down' });
    state().separateTab(b);
    expect(visible()).toEqual([a, c]);
    expect(state().activeId).toBe(c);
    expect(labels().get(b)?.tile).toBeUndefined();
    state().activate(b);
    expect(visible()).toEqual([b]);
    state().separateTab(a);
    expect(visible()).toEqual([b]);
    expect(state().layouts).toHaveLength(0);
    expect(state().tabs.map((tab) => tab.id)).toEqual([a, b, c]);
    state().activate(c);
    expect(visible()).toEqual([c]);
  });

  it('allows focus changes while zoomed and restores the layout after a standalone tab', () => {
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    state().resizeSplit(state().root.id, 0.65);
    const { root } = state();
    state().toggleZoom();
    state().notifyOutput(shell);
    expect(visible()).toEqual([files]);
    expect(state().unreadOutputIds.has(shell)).toBe(true);

    // A click is never what brings the others back: the tab clicked fills the window instead.
    state().activate(shell);
    expect(visible()).toEqual([shell]);
    expect(state().unreadOutputIds.has(shell)).toBe(false);
    const b = state().openPane(host('b'));
    expect(visible()).toEqual([b]);
    state().activate(shell);
    expect(visible()).toEqual([shell, files]);
    expect(state().root).toEqual(root);
    expect(state().zoomedPaneId).toBeNull();
  });

  it('maps adjacent tabs by split membership across hosts and preserves both layouts on restore', () => {
    const background = state().openPane(host('c'), 'files');
    const first = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: first, direction: 'right' });
    state().resizeSplit(state().root.id, 0.34);
    const second = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: second, direction: 'down' });
    state().resizeSplit(state().root.id, 0.61);
    expect(visible()).toEqual([second, b]);
    const folded = strip([strip()[1]!.key]);
    expect(order()).toEqual([background, first, files, second, b]);
    const marks = labels();
    expect(marks.get(first)).toMatchObject({ number: 2, tile: { visible: false }, joinedLeft: false, joinedRight: true });
    expect(marks.get(second)).toMatchObject({ number: 4, tile: { visible: true }, joinedLeft: false, joinedRight: true });
    expect(marks.get(files)?.tile).toBe(marks.get(first)?.tile);
    expect(marks.get(b)?.tile).toBe(marks.get(second)?.tile);
    expect(marks.get(files)?.tile).not.toBe(marks.get(second)?.tile);
    expect(folded.map((group) => group.expanded)).toEqual([false, false, true]);
    state().activate(background);
    state().restore(saved());
    expect(visible()).toEqual([background]);
    state().activate(files);
    expect(visible()).toEqual([first, files]);
    expect(state().root).toMatchObject({ direction: 'horizontal', ratio: 0.34 });
    state().activate(b);
    expect(visible()).toEqual([second, b]);
    expect(labels()).toEqual(marks);
  });

  it('moves a tab anywhere in a flat strip, leaving its host, names and panes intact', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    expect(order()).toEqual([first, second, b]);
    expect(state().reorderTab(second, first, 'before')).toBe(true);
    expect(order()).toEqual([second, first, b]);
    expect(state().reorderTab(second, first, 'before')).toBe(false);
    expect(state().reorderTab(b, first, 'before')).toBe(true);
    expect(order()).toEqual([second, b, first]);
    const marks = labels();
    expect(marks.get(first)).toMatchObject({ number: 3, joinedLeft: false, joinedRight: false });
    expect(marks.get(second)?.tile).toBeUndefined();
    expect(marks.get(first)?.tile).toBeUndefined();
    expect(strip().map((group) => group.members.length)).toEqual([2, 1]);
    state().activate(second);
    expect(state().moveTabWithinPane(1)).toBe(true);
    expect(order()).toEqual([b, second, first]);
    // The strip's order is not the panes'.
    expect(visible()).toEqual([second]);
  });

  it.each(['rex', 'tmux'] as const)('reorders %s terminals, other sessions and whole groups without disturbing splits', (kind) => {
    const kept = (block: string) => ({
      profile: { ...ssh('host'), environment: { kind, session: 'build', block } }, title: 'build',
    });
    const a = state().openPane(kept('1'));
    const b = state().openPane(kept('2'), undefined, { source: a, direction: 'down' });
    const plain = state().openPane(host('host'), undefined, { source: b, direction: 'right' });
    const other = state().openPane(host('other'));
    state().activate(plain);
    const root = state().root;
    state().reorderTab(plain, b, 'before');
    expect(order()).toEqual([a, plain, b, other]);
    state().toggleGroupHeaders();
    expect(order()).toEqual([a, b, plain, other]);
    state().activateTabIndex(1);
    expect(state().activeId).toBe(b);
    state().toggleGroupHeaders();
    expect(order()).toEqual([a, plain, b, other]);
    state().toggleGroupHeaders();
    state().reorderTab(b, a, 'before');
    state().reorderTab(a, other, 'after');
    expect(order()).toEqual([plain, other, b, a]);
    expect(state().root).toEqual(root);
    state().toggleGroupHeaders();
    state().reorderTab(b, plain, 'before');
    const before = labels();
    state().restore(saved());
    expect(order()).toEqual([b, plain, other, a]);
    expect(visible()).toEqual([a, b, plain]);
    expect(labels()).toEqual(before);
  });

  it('preserves unrelated tab positions when moving a group and when dropping it back in its place', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const c = state().openPane(host('c'));
    state().reorderTab(b, second, 'before');
    expect(order()).toEqual([first, b, second, c]);
    state().toggleGroupHeaders();
    expect(state().reorderTab(c, b, 'after')).toBe(false);
    state().reorderTab(c, first, 'before');
    expect(order()).toEqual([c, first, second, b]);
    state().toggleGroupHeaders();
    expect(order()).toEqual([c, first, b, second]);
  });

  it('keeps pins first and gives equal-named Rex and tmux sessions different marks', () => {
    const open = (kind: 'rex' | 'tmux', block: string) =>
      state().open({ kind: 'local', environment: { kind, session: 'same', block } }, 'same');
    const r = open('rex', '1');
    const t = open('tmux', '1');
    const r2 = open('rex', '2');
    const t2 = open('tmux', '2');
    expect(order()).toEqual([r, t, r2, t2]);
    expect(labels().get(r)?.tile).toBeUndefined();
    state().showBeside(r2, 'right', r);
    state().showBeside(t2, 'right', t);
    expect(order()).toEqual([r, r2, t, t2]);
    expect(labels().get(r)?.tile?.index).not.toBe(labels().get(t)?.tile?.index);
    state().setPinned(t2, true);
    expect(order()).toEqual([t2, r, r2, t]);
    expect(state().reorderTab(r, t2, 'before')).toBe(false);
    expect(state().reorderTab(t, r2, 'before')).toBe(true);
    expect(order()).toEqual([t2, r, t, r2]);
  });

  it('says where the tabs of each host are: all of the screen, part of it, or out of sight', () => {
    const a = state().openPane({ ...host('a'), color: '#ef5350' });
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    state().openPane({ ...host('b'), color: '#42a5f5' });
    const other = state().openPane(host('b'));
    state().showInPlace(other, files);
    expect(visible()).toEqual([a, other]);
    const placed = () => strip().map((entry) => entry.placement);
    const front = () => strip().map((entry) => entry.front.id);

    expect(placed()).toEqual(['split', 'split']);
    expect(strip().map((entry) => entry.color)).toEqual(['#ef5350', '#42a5f5']);
    expect(front()).toEqual([a, other]);
    state().showAlone([other]);
    expect(placed()).toEqual(['background', 'single']);
    expect(strip().map((entry) => entry.expanded)).toEqual([false, true]);
    state().showBeside(files, 'right');
    expect(visible()).toEqual([other, files]);
    expect(front()).toEqual([files, other]);
    // A host's panes leave together from its name.
    expect(state().hidePanes(strip()[1]!.members.map((tab) => tab.id))).toBe(true);
    expect(placed()).toEqual(['single', 'background']);
    expect(visible()).toEqual([files]);
  });

  it('folds only the groups whose tabs were explicitly hidden', () => {
    state().openPane(host('a'));
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const files = state().openPane(host('b'), 'files', { source: b, direction: 'down' });
    const [first, second] = strip().map((entry) => entry.key);
    const expanded = (...keys: string[]) => strip(keys).map((entry) => entry.expanded);
    expect(expanded(first!)).toEqual([false, true]);
    expect(expanded(first!, second!)).toEqual([false, false]);
    state().activate(a);
    expect(expanded(second!)).toEqual([true, false]);
    state().close(files);
    expect(expanded(second!)).toEqual([true, true]);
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
    expect(strip().map((entry) => entry.members.length)).toEqual([2, 2, 1, 2, 1, 2, 1]);
    expect(state().groups).toHaveLength(11);
  });

  it('keeps focus and numbering when one pane is replaced, two are swapped or one is closed', () => {
    const a = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    const b = state().openPane(host('b'), undefined, { source: files, direction: 'right' });
    expect(visible()).toEqual([a, files, b]);
    const c = state().openPane(host('c'));
    expect(visible()).toEqual([c]);
    state().showInPlace(c, b);
    expect(visible()).toEqual([a, files, c]);
    state().showInPlace(b, c);
    expect(visible()).toEqual([a, files, b]);
    expect(order()).toEqual([a, files, b, c]);
    state().swapPanes(state().activePaneId, state().tabs[0]!.paneId);
    expect(visible()).toEqual([b, files, a]);
    expect(order()).toEqual([b, files, a, c]);
    state().close(b);
    expect(visible()).toEqual([files, a]);
    state().close(c);
    expect(visible()).toEqual([files, a]);
    state().close(a);
    state().close(files);
    expect(state().activeId).toBeNull();
    expect(state().groups).toEqual([]);
  });

  it('takes the pane of a closed tab away, and gives the only pane on screen to the next tab', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'));
    const third = state().openPane(host('b'), undefined, { source: second, direction: 'right' });
    expect(visible()).toEqual([second, third]);
    state().activate(second);
    state().close(second);
    expect(visible()).toEqual([third]);
    expect(state().activeId).toBe(third);
    state().close(third);
    expect(visible()).toEqual([first]);
    expect(state().activeId).toBe(first);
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
    // In view already, it only takes the focus.
    state().activate(source);
    openTool(ssh('b'), 'ports', 'b', undefined, { source, direction: 'down' });
    expect(visible()).toEqual([ports, source]);
    expect(state().activeId).toBe(ports);
  });

  it('lays the terminals of a kept session out together, where the pane in focus is', () => {
    const other = state().openPane(host('z'));
    choosePane({ source: other, direction: 'right' });
    const asking = state().activeId!;
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'));
    const third = state().openPane(host('a'));
    expect(visible()).toEqual([third]);
    const leaf = (id: string): PaneNode => ({
      type: 'pane', id: state().tabs.find((tab) => tab.id === id)!.paneId, activeTabId: id,
    });
    state().showTogether({
      type: 'split', id: 'kept-1', direction: 'horizontal', ratio: 0.3,
      children: [leaf(first), { type: 'split', id: 'kept-2', direction: 'vertical', ratio: 0.6, children: [leaf(second), leaf(third)] }],
    });
    expect(visible()).toEqual([first, second, third]);
    state().fillPane(third, asking);
    state().close(asking);
    expect(visible()).toEqual([other, first, second, third]);
    expect(branch(state().root, 1)).toMatchObject({ ratio: 0.3, children: [{}, { ratio: 0.6, direction: 'vertical' }] });
    expect(state().activeId).toBe(third);
    // Each is a pane like any other afterwards.
    expect(state().hidePanes([second])).toBe(true);
    expect(visible()).toEqual([other, first, third]);
  });

  it('restores what was in view, with its geometry, tools and selection', () => {
    const parked = state().openPane(host('c'));
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    state().resizeSplit(state().root.id, 0.62);
    const ports = state().openPane(host('b'), 'ports', { source: files, direction: 'left' });
    state().resizeSplit(branch(state().root, 1).id, 0.35);
    expect(visible()).toEqual([shell, ports, files]);

    state().restore(saved());
    expect(order()).toEqual([parked, shell, ports, files]);
    expect(visible()).toEqual([shell, ports, files]);
    expect(state().activeId).toBe(ports);
    expect(state().tabs.find((item) => item.id === ports)?.tool).toBe('ports');
    expect(state().root).toMatchObject({
      direction: 'vertical', ratio: 0.62, children: [{}, { direction: 'horizontal', ratio: 0.35 }],
    });
    state().activate(parked);
    expect(visible()).toEqual([parked]);
    state().activate(shell);
    expect(visible()).toEqual([shell, ports, files]);
  });

  it('reads a workspace saved when each host kept a layout of its own', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'), undefined, { source: first, direction: 'down' });
    const b = state().openPane(host('b'), undefined, { source: second, direction: 'right' });
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'right' });
    const layout = saved();
    // One entry per host: `a` showed both of its panes, `b` was out of sight, `c` was in view.
    const older = (tabsOnly: boolean) => ({
      ...layout,
      groupFocus: [
        { tabId: second, tabsOnly, order: 0, visible: true },
        { tabId: b, tabsOnly: false, order: 1, visible: false },
        { tabId: c, tabsOnly: false, order: 2, visible: true },
      ],
    });
    state().restore(older(false));
    expect(visible()).toEqual([first, second, c]);
    expect(order()).toEqual([first, second, b, c]);
    // A host that showed its panes as tabs had only the one in front in view.
    state().restore(older(true));
    expect(visible()).toEqual([second, c]);
    expect(order()).toEqual([first, second, b, c]);
  });

  it('folds tabs out of sight into a strip when the shared strip is switched off', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('b'));
    const third = state().openPane(host('b'));
    state().setGrouped(false);
    expect(visible()).toEqual([third]);
    expect(order()).toEqual([first, second, third]);
    state().activate(first);
    expect(visible()).toEqual([first]);
  });

  it('adds a pane that asks what to show beside a tab and fills it where it is', () => {
    const shell = state().openPane(host('a'));
    const other = state().openPane(host('b'), undefined, { source: shell, direction: 'right' });
    state().activate(shell);
    choosePane({ source: shell, direction: 'down' });
    const asking = state().activeId!;
    expect(state().tabs.find((tab) => tab.id === asking)).toMatchObject({ tool: 'new', title: 'a' });
    expect(memberName(state().tabs.find((tab) => tab.id === asking)!, state().tabs)).toBe('New pane');
    expect(visible()).toEqual([shell, asking, other]);
    // In the strip it is one of its host's tabs.
    expect(strip().map((entry) => entry.members.length)).toEqual([2, 1]);

    // A host asks one question at a time.
    state().activate(shell);
    choosePane({ source: shell, direction: 'right' });
    expect(state().activeId).toBe(asking);
    expect(state().tabs).toHaveLength(3);
    // Out of sight, the pane that is asking comes to the side asked for.
    expect(state().hidePanes([asking])).toBe(true);
    choosePane({ source: shell, direction: 'down' });
    expect(visible()).toEqual([shell, asking, other]);
    expect(state().tabs).toHaveLength(3);

    const { activePaneId } = state();
    state().resizeSplit(branch(state().root, 0).id, 0.7);
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'right' }, asking);
    expect(visible()).toEqual([shell, files, other]);
    expect(state().activePaneId).toBe(activePaneId);
    expect(branch(state().root, 0)).toMatchObject({ direction: 'vertical', ratio: 0.7 });
    expect(state().tabs.some((tab) => tab.id === asking)).toBe(false);
  });

  it('opens a different host where the chooser was dragged and keeps the new arrangement on restore', () => {
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    choosePane({ source: shell, direction: 'right' });
    const asking = state().activeId!;
    expect(visible()).toEqual([shell, asking, files]);
    state().showAtEdge(asking, 'up');
    state().resizeSplit(state().root.id, 0.3);
    const pane = state().activePaneId;
    const other = openLocalTerminal(asking, { plain: true });
    expect(visible()).toEqual([other, shell, files]);
    expect(state().activePaneId).toBe(pane);
    expect(state().tabs.some((tab) => tab.id === asking)).toBe(false);
    state().restore(saved());
    expect(visible()).toEqual([other, shell, files]);
    expect(state().root).toMatchObject({ direction: 'vertical', ratio: 0.3 });
  });

  it('places an existing tool in a moved chooser without changing its terminal neighbours', () => {
    const ports = state().openPane(host('b'), 'ports');
    const shell = state().openPane(host('a'));
    const other = state().openPane(host('c'), undefined, { source: shell, direction: 'right' });
    const split = { source: shell, direction: 'down' as const };
    choosePane(split);
    const asking = state().activeId!;
    state().showInPlace(asking, other);
    expect(visible()).toEqual([shell, other, asking]);
    openTool(ssh('b'), 'ports', 'b', undefined, split, asking);
    expect(visible()).toEqual([shell, other, ports]);
    expect(state().tabs).toHaveLength(3);
  });

  it('opens the choice in a tab of its own when there is no session to add a pane to', () => {
    choosePane({});
    expect(state().tabs).toMatchObject([{ profile: null, title: 'New tab' }]);
    choosePane({});
    expect(state().tabs).toHaveLength(1);
  });

  it.each(['rex', 'tmux'] as const)('starts a new remote %s session in its own tab beside an existing layout', (kind) => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('b'), undefined, { source: first, direction: 'right' });
    choosePane({});
    const empty = state().activeId!;
    expect(visible()).toEqual([empty]);
    const profile = { ...ssh('b'), environment: newKeptSession(kind) };
    const id = state().openPane({ profile, title: 'b' }, undefined, undefined, empty);
    expect(visible()).toEqual([id]);
    expect(state().tabs.map((tab) => tab.id)).toEqual([first, second, id]);
    expect(strip()).toHaveLength(3);
    state().setRexTerminal(id, { session: 's1', block: 't1' });
    expect(visible()).toEqual([id]);
    state().activate(first);
    expect(visible()).toEqual([first, second]);
  });

  it('keeps a pane that is still asking out of the sidebar and of saved workspaces', () => {
    const shell = state().openPane(host('a'));
    choosePane({ source: shell });
    const { root, tabs, groups, stage, activePaneId } = state();
    expect(hostSessionTabs(tabsInOrder(root, tabs), 'ssh:a').map((tab) => tab.id)).toEqual([shell]);
    const sessions = tabs.filter((tab): tab is SessionTab => tab.profile !== null);
    const kept = serializeWorkspace(workspaceRoot(groups!, root, stage, state().layouts), sessions, activePaneId);
    expect(JSON.stringify(kept)).not.toContain('"tool":"new"');
    expect(JSON.stringify(kept)).toContain(shell);
  });

  it('converts an old strip with a tab out of sight without reusing the active pane ID', () => {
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

describe('splitting a tab with the mouse', () => {
  const serial = connections[5]![0];
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const tab = (id: string) => state().tabs.find((item) => item.id === id)!;

  beforeEach(() => usePrefsStore.setState({ splitInheritsSession: true }));
  afterEach(() => usePrefsStore.setState({ splitInheritsSession: true }));

  it('opens the session again on the side asked for, with nothing to answer', async () => {
    const shell = state().openPane(host('a'));
    state().update(shell, { color: '#ef5350' });
    splitBeside(tab(shell), 'right');
    await settle();
    const right = state().activeId!;
    expect(tab(right)).toMatchObject({ profile: ssh('a'), color: '#ef5350' });
    expect(tab(right).tool).toBeUndefined();
    expect(visible()).toEqual([shell, right]);
    expect(state().root).toMatchObject({ type: 'split', direction: 'horizontal' });

    splitBeside(tab(right), 'down');
    await settle();
    const below = state().activeId!;
    expect(visible()).toEqual([shell, right, below]);
    expect(branch(state().root, 1)).toMatchObject({ type: 'split', direction: 'vertical' });
    expect(state().tabs.every((item) => !item.tool)).toBe(true);
  });

  it('splits the tab whose menu asked, not the one that has the keyboard', async () => {
    const left = state().openPane(host('a'));
    const right = state().openPane(host('b'), undefined, { source: left, direction: 'right' });
    expect(state().activeId).toBe(right);
    expect(splitTabPane(left, 'down')).toBe(true);
    await settle();
    const below = state().activeId!;
    expect(tab(below)).toMatchObject({ profile: ssh('a') });
    expect(visible()).toEqual([left, below, right]);
    expect(splitTabPane('gone', 'right')).toBe(false);
  });

  it('asks what to show where there is no session to open again', async () => {
    const shell = state().openPane(host('a'));
    expect(splitCopiesSession(tab(shell), true)).toBe(true);
    expect(splitCopiesSession(tab(shell), false)).toBe(false);
    expect(splitCopiesSession(undefined, true)).toBe(false);

    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'right' });
    expect(splitCopiesSession(tab(files), true)).toBe(false);
    splitBeside(tab(files), 'down');
    await settle();
    const asking = state().activeId!;
    expect(tab(asking)).toMatchObject({ tool: 'new', newPane: { source: files, direction: 'down' } });
    state().close(asking);

    const console_ = state().openPane({ profile: serial, title: 'Console' });
    expect(splitCopiesSession(tab(console_), true)).toBe(false);
    splitBeside(tab(console_), 'right');
    await settle();
    expect(tab(state().activeId!)).toMatchObject({ tool: 'new' });
  });

  it('asks every time once new splits no longer continue the session', async () => {
    usePrefsStore.setState({ splitInheritsSession: false });
    const shell = state().openPane(host('a'));
    splitTabPane(shell, 'right');
    await settle();
    expect(state().tabs).toHaveLength(2);
    expect(tab(state().activeId!)).toMatchObject({ tool: 'new', newPane: { source: shell, direction: 'right' } });
  });

  it('splits around the tab in a pane that has a strip of its own', () => {
    state().setGrouped(false);
    const first = state().open(ssh('a'), 'a');
    const second = state().open(ssh('b'), 'b');
    expect(state().activeId).toBe(second);
    expect(splitTabPane(first, 'right')).toBe(true);
    expect(state().root).toMatchObject({ type: 'split', direction: 'horizontal' });
    const added = state().tabs.at(-1)!;
    expect(added).toMatchObject({ profile: ssh('a'), paneId: state().activePaneId });
    expect(added.paneId).not.toBe(tab(first).paneId);
    state().setGrouped(true);
  });
});

describe('dropping sidebar icons on the tab strip', () => {
  it('uses the tab under the pointer and leaves its split intact', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const pane = state().activePaneId;
    const open = railTabAction('workloads', pane, a);
    expect(visible()).toEqual([a, b]);
    expect(state().activeId).toBe(b);
    open!();
    const tool = state().activeId!;
    expect(visible()).toEqual([tool]);
    expect(state().tabs.find((tab) => tab.id === tool)).toMatchObject({ profile: ssh('a'), tool: 'workloads' });
    state().activate(b);
    expect(visible()).toEqual([a, b]);
    railTabAction('workloads', pane, a)!();
    expect(state().activeId).toBe(tool);
    expect(state().tabs).toHaveLength(3);
  });

  it('uses the current session on empty space and respects the chosen session’s capabilities', () => {
    const local = state().openPane({ profile: { kind: 'local' }, title: 'Local' });
    const sshId = state().openPane(host('a'));
    const pane = state().activePaneId;
    expect(railTabAction('ports', pane, local)).toBeUndefined();
    expect(railTabAction('files', pane, 'missing')).toBeUndefined();
    state().update(sshId, { sftpAvailable: false });
    expect(railTabAction('git', pane)).toBeUndefined();
    expect(railTabAction('workloads', pane)).toBeUndefined();
    railTabAction('ports', pane)!();
    expect(state().tabs.at(-1)).toMatchObject({ profile: ssh('a'), tool: 'ports' });
  });

  it('opens files in the chosen terminal’s directory, including on an independent strip', () => {
    state().setGrouped(false);
    const first = state().openPane(host('a'));
    state().update(first, { terminalCwd: '/first' });
    const other = state().openPane(host('a'));
    state().update(other, { terminalCwd: '/other' });
    const pane = state().activePaneId;
    state().openPane(host('b'), undefined, { source: other, direction: 'right' });
    railTabAction('files', pane, other)!();
    expect(state().activePaneId).toBe(pane);
    expect(state().tabs.at(-1)).toMatchObject({ paneId: pane, tool: 'files', terminalCwd: '/other' });
  });

  it('opens the Sessions and Host monitor tabs without a host', () => {
    state().openEmpty();
    railTabAction('pane', state().activePaneId)!();
    railTabAction('monitor', state().activePaneId)!();
    expect(state().tabs.map((tab) => tab.view)).toEqual(['hosts', 'monitor']);
  });
});

describe('placing a tab beside a pane', () => {
  const paneOf = (id: string) => state().tabs.find((tab) => tab.id === id)!.paneId;
  const drag = (tabId: string) => ({ kind: 'tab' as const, tabId, transferId: 'local' });
  const rectOf = (id: string) =>
    flattenPaneLayout(state().root).panes.find(({ pane }) => pane.activeTabId === id)!.rect;
  const previewRight = (id: string, beside: string) => {
    const { x, y, width, height } = rectOf(beside);
    const zone = dropZoneAt(state().root, x + width * 0.9, y + height / 2);
    return aimCanvasDrop(drag(id), zone)?.zone.rect;
  };

  it('previews and tiles a tab dropped on the middle of a standalone terminal', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const aim = aimCanvasDrop(drag(a), dropZoneAt(state().root, 0.5, 0.5))!;
    expect(aim.zone).toMatchObject({ kind: 'side', direction: 'right', rect: { x: 0.5, width: 0.5 } });
    dropOnCanvas(drag(a), aim.zone, []);
    expect(visible()).toEqual([b, a]);
  });

  it('shows a tab that is out of sight on the chosen side of the one in view', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    expect(visible()).toEqual([b]);

    expect(state().placeTabBeside(a, paneOf(b), 'left')).toBe(true);
    expect(visible()).toEqual([a, b]);
    expect(state().stage).toMatchObject({ type: 'split', direction: 'horizontal' });
    expect(state().activeId).toBe(a);

    // Dropped again, it only changes sides.
    expect(state().placeTabBeside(a, paneOf(b), 'down')).toBe(true);
    expect(visible()).toEqual([b, a]);
    expect(state().stage).toMatchObject({ type: 'split', direction: 'vertical' });
    expect(state().tabs).toHaveLength(2);
  });

  it('brings only the tab that was placed, of a host with several', () => {
    const a = state().openPane(host('a'));
    const first = state().openPane(host('b'));
    const second = state().openPane(host('b'));
    state().activate(a);
    expect(visible()).toEqual([a]);

    expect(state().placeTabBeside(first, paneOf(a), 'right')).toBe(true);
    expect(visible()).toEqual([a, first]);
    expect(isOnScreen(state(), second)).toBe(false);
  });

  it('lands beside the pane it is dropped on, whatever else its host shows', () => {
    const b = state().openPane(host('b'));
    const a = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: a, direction: 'down' });
    expect(visible()).toEqual([a, files]);

    expect(previewRight(b, a)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
    expect(state().placeTabBeside(b, paneOf(a), 'right')).toBe(true);
    expect(visible()).toEqual([a, b, files]);
    const { panes } = flattenPaneLayout(state().root);
    expect(panes.find(({ pane }) => pane.activeTabId === b)!.rect).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
  });

  it('puts two tabs of one host side by side like any two', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'));
    expect(visible()).toEqual([second]);
    expect(previewRight(first, second)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 });

    expect(state().placeTabBeside(first, paneOf(second), 'right')).toBe(true);
    expect(visible()).toEqual([second, first]);
    expect(previewRight(first, second)).toEqual(rectOf(first));
  });

  it('refuses a tab on its own pane', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    const before = state().root;
    expect(canPlaceTabBeside(state(), b, paneOf(b))).toBe(false);
    expect(previewRight(b, b)).toBeUndefined();
    expect(state().placeTabBeside(b, paneOf(b), 'right')).toBe(false);
    expect(state().root).toBe(before);
    expect(canPlaceTabBeside(state(), a, paneOf(b))).toBe(true);
  });

  it.each(['tmux', 'rex'] as const)('uses the heading, centre, side and outer edge for a %s tab', (kind) => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const kept = state().openPane({ profile: { ...ssh('a'), environment: { kind, session: 's', block: 't' } }, title: 's' });
    state().showInPlace(kept, b);
    const margin = { x: 0.03, y: 0.03 };
    const drop = (id: string, x: number, y: number, heading?: string) => {
      const aim = aimCanvasDrop(drag(id), dropZoneAt(state().root, x, y, margin, heading))!;
      dropOnCanvas(drag(id), aim.zone, []);
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        expect(rectOf(id)[key]).toBeCloseTo(aim.zone.rect[key], 10);
      }
      return aim.zone.kind;
    };
    expect(drop(kept, 0.2, 0.01, paneOf(a))).toBe('center');
    expect(visible()).toEqual([kept, a]);
    expect(drop(b, 0.25, 0.5)).toBe('center');
    expect(visible()).toEqual([b, a]);
    expect(drop(kept, 0.25, 0.9)).toBe('side');
    expect(visible()).toEqual([b, kept, a]);
    expect(drop(kept, 0.99, 0.5)).toBe('edge');
    expect(visible()).toEqual([b, a, kept]);
    expect(state().tabs.map((tab) => tab.id)).toEqual([a, b, kept]);
  });
});

describe('leaving a split', () => {
  const open = () => state().tabs.map((tab) => tab.id);

  it('shows one tab alone and keeps the others open', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'));
    state().showBeside(a, 'right');
    expect(visible()).toEqual([b, a]);

    state().showAlone([a]);
    expect(visible()).toEqual([a]);
    expect(state().stage).toMatchObject({ type: 'pane' });
    expect(state().activeId).toBe(a);
    expect(open()).toEqual([a, b]);
    // A click on the other tab now shows that one, alone.
    state().activate(b);
    expect(visible()).toEqual([b]);
  });

  it('hides any pane while another stays, one of three of a host included', () => {
    const first = state().openPane(host('a'));
    const second = state().openPane(host('a'), undefined, { source: first, direction: 'right' });
    const third = state().openPane(host('a'), undefined, { source: second, direction: 'right' });
    expect(visible()).toEqual([first, second, third]);
    expect([first, second, third].map((id) => canHidePane(state(), id))).toEqual([true, true, true]);

    expect(state().hidePanes([second])).toBe(true);
    expect(visible()).toEqual([first, third]);
    expect(open()).toEqual([first, second, third]);
    // A pane that left a layout stays separate until explicitly tiled.
    state().activate(second);
    expect(visible()).toEqual([second]);
    state().showBeside(first, 'left');
    expect(visible()).toEqual([first, second]);

    expect(state().hidePanes([first])).toBe(true);
    expect(visible()).toEqual([second]);
    // The last pane in view has nothing to leave the view to.
    expect(canHidePane(state(), second)).toBe(false);
    expect(state().hidePanes([second])).toBe(false);
    expect(visible()).toEqual([second]);
    expect(open()).toEqual([first, second, third]);
  });

  it('leaves the focus where it is, or gives it to the pane that takes the room', () => {
    const a = state().openPane(host('a'));
    const b = state().openPane(host('b'), undefined, { source: a, direction: 'right' });
    const c = state().openPane(host('c'), undefined, { source: b, direction: 'down' });
    expect(visible()).toEqual([a, b, c]);
    expect(state().hidePanes([a])).toBe(true);
    expect(state().activeId).toBe(c);
    expect(state().hidePanes([c])).toBe(true);
    expect(visible()).toEqual([b]);
    expect(state().activeId).toBe(b);
  });

  it('leaves the panes of several tabs on screen as they are laid out', () => {
    const shell = state().openPane(host('a'));
    const files = state().openPane(host('a'), 'files', { source: shell, direction: 'down' });
    const b = state().openPane(host('b'), undefined, { source: files, direction: 'right' });
    expect(visible()).toEqual([shell, files, b]);

    state().showAlone([shell, files]);
    expect(visible()).toEqual([shell, files]);
    expect(state().stage).toMatchObject({ type: 'split', direction: 'vertical' });
    expect(state().activeId).toBe(shell);
    expect(open()).toEqual([shell, files, b]);
  });
});
