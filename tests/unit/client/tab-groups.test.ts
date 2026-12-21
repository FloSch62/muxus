import {
  state,
  ssh,
  host,
  visible,
  order,
  labels,
  strip,
  branch,
  saved,
  connections,
} from './group-fixtures.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { isOnScreen, tabsInOrder, type SessionTab } from '../../../client/src/state/tabs.js';
import { workspaceRoot } from '../../../client/src/state/tab-groups.js';
import { serializeWorkspace, type PaneNode } from '../../../client/src/state/workspace-layout.js';
import {
  choosePane,
  closeButtonLabel,
  connectionProtocol,
  memberName,
  openPaneTargets,
  openTool,
  paneSessionOptions,
  splitSession,
} from '../../../client/src/pane-actions.js';
import { hostSessionTabs } from '../../../client/src/host-sessions.js';
import { newKeptSession } from '../../../client/src/rex-sessions.js';
import type { RexHostRecord } from '../../../client/src/state/rex-hosts.js';
import {
  openLocalTerminal,
  requestCloseTabTerminal,
  requestCloseTabs,
} from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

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

describe('the new pane host list', () => {
  it('prefers the first hidden tab, then the first visible one, and ignores other hosts', () => {
    const first = state().openPane(host('example'));
    const second = state().openPane(host('example'));
    const third = state().openPane(host('example'));
    state().activate(first);
    const lookup = () => openPaneTargets(state().tabs, state().tabViews, true);
    expect(lookup()(ssh('example'))).toBe(second);
    expect(lookup()(ssh('other'))).toBeUndefined();
    state().close(second);
    state().close(third);
    expect(lookup()(ssh('example'))).toBe(first);
    expect(openPaneTargets(state().tabs, [], false)(ssh('example'))).toBeUndefined();
  });

  it('reuses a busy serial device across profiles even without grouped tabs', () => {
    const serial = connections.find(([p]) => p.kind === 'serial')![0];
    if (serial.kind !== 'serial') throw new Error('Missing serial connection');
    const id = state().open({ ...serial, profileId: 'original' }, 'Device');
    const lookup = () => openPaneTargets(state().tabs, [], false)({ ...serial, profileId: 'other' });
    expect(lookup()).toBe(id);
    state().update(id, { status: 'closed' });
    expect(lookup()).toBeUndefined();
  });
});
