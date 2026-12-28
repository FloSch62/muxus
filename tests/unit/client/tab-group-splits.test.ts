import { state, ssh, host, visible, branch, connections } from './group-fixtures.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canHidePane, canPlaceTabBeside, isOnScreen } from '../../../client/src/state/tabs.js';
import { dropZoneAt, flattenPaneLayout } from '../../../client/src/state/workspace-layout.js';
import { aimCanvasDrop, dropOnCanvas, railTabAction } from '../../../client/src/canvas-drop.js';
import { splitBeside, splitCopiesSession, splitTabPane } from '../../../client/src/session-actions.js';
import { splitFolder, splitSessionToTabView } from '../../../client/src/pane-actions.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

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

  it('starts the new shell in the folder of the one it was split from', async () => {
    const shell = state().openPane(host('a'));
    state().update(shell, { status: 'connected', terminalCwd: '/srv/my app' });
    splitBeside(tab(shell), 'right');
    await settle();
    const right = state().activeId!;
    expect(tab(right)).toMatchObject({ profile: ssh('a'), startFolder: '/srv/my app' });
    // Where its own shell is, that shell says once it runs.
    expect(tab(right).terminalCwd).toBeUndefined();

    // A shell that never said where it is passes nothing on.
    splitBeside(tab(right), 'down');
    await settle();
    expect(tab(state().activeId!).startFolder).toBeUndefined();

    // A split of the row of tabs opens the session again as well.
    await splitSessionToTabView(tab(shell));
    expect(tab(state().activeId!)).toMatchObject({ profile: ssh('a'), startFolder: '/srv/my app' });
  });

  it('names the folder as the shell does, and only for a shell of the host itself', () => {
    const at = (patch: object) => splitFolder({ ...tab(state().openPane(host('a'))), ...patch } as never);
    expect(at({ terminalCwd: '/srv/app' })).toBe('/srv/app');
    expect(at({})).toBeUndefined();
    // A shell in WSL is in /srv/app, whatever Windows calls that folder.
    const wsl = { distribution: 'Ubuntu', home: '/home/me' };
    const local = { kind: 'local' as const, shell: 'wsl.exe', args: ['-d', 'Ubuntu', '--cd', '~'] };
    expect(at({ profile: local, wsl, terminalCwd: '\\\\wsl.localhost\\Ubuntu\\srv\\app' })).toBe('/srv/app');
    expect(at({ profile: local, wsl, terminalCwd: 'C:\\Users\\me' })).toBe('/mnt/c/Users/me');
    expect(at({ profile: { kind: 'local' }, terminalCwd: 'C:\\Users\\me' })).toBe('C:\\Users\\me');
    // A container's folders are not its host's, and a file browser is no shell.
    const container = { kind: 'container' as const, runtime: 'docker' as const, container: 'web', shell: 'auto' as const };
    expect(at({ profile: { ...ssh('a'), environment: container }, terminalCwd: '/srv/app' })).toBeUndefined();
    expect(at({ tool: 'files', terminalCwd: '/srv/app' })).toBeUndefined();
    // A terminal that Rex or tmux keeps is split by its server, which knows the folder itself.
    const kept = { kind: 'tmux' as const, session: '1796800000$0', block: '1796800000%0' };
    expect(at({ profile: { ...ssh('a'), environment: kept }, terminalCwd: '/srv/app' })).toBeUndefined();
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
