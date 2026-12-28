import { settle, answerDialog } from './tab-fixtures.js';
import { describe, expect, it } from 'vitest';
import { requestClosePane, splitActivePane } from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { closableTabIdsToRight, useTabsStore } from '../../../client/src/state/tabs.js';
import { findPane, panesInOrder } from '../../../client/src/state/workspace-layout.js';

describe('pane closing', () => {
  it('closes a non-empty pane and its tabs', () => {
    const store = useTabsStore.getState();
    const survivingTabId = store.open({ kind: 'local' }, 'Local');
    store.split('pane-test', 'right');
    const closingPaneId = useTabsStore.getState().activePaneId;
    const closingTabId = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');

    useTabsStore.getState().closePane(closingPaneId);

    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({ id: 'pane-test', type: 'pane' });
    expect(state.tabs.map((tab) => tab.id)).toEqual([survivingTabId]);
    expect(state.tabs.some((tab) => tab.id === closingTabId)).toBe(false);
    expect(state.activePaneId).toBe('pane-test');
    expect(state.activeId).toBe(survivingTabId);
  });

  /** Splits off a second pane holding one connected SSH tab. */
  const paneWithLiveTab = () => {
    const store = useTabsStore.getState();
    store.open({ kind: 'local' }, 'Local');
    store.split('pane-test', 'right');
    const paneId = useTabsStore.getState().activePaneId;
    const tabId = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');
    useTabsStore.getState().update(tabId, { status: 'connected' });
    return { paneId, tabId };
  };

  it('gates a pane containing live tabs behind the close confirmation', async () => {
    const { paneId } = paneWithLiveTab();

    void requestClosePane(paneId);
    await settle();

    expect(useDialogStore.getState().queue).toMatchObject([
      { kind: 'confirm', title: 'Close this pane?', destructive: true },
    ]);
    expect(useTabsStore.getState().root.type).toBe('split');
  });

  it('closes the pane once the confirmation is accepted', async () => {
    const { paneId } = paneWithLiveTab();

    void requestClosePane(paneId);
    await settle();
    await answerDialog(true);

    expect(useTabsStore.getState().root).toMatchObject({ id: 'pane-test', type: 'pane' });
  });

  it('keeps the pane when the confirmation is declined', async () => {
    const { paneId, tabId } = paneWithLiveTab();

    void requestClosePane(paneId);
    await settle();
    await answerDialog(false);

    expect(useTabsStore.getState().root.type).toBe('split');
    expect(useTabsStore.getState().tabs.some((tab) => tab.id === tabId)).toBe(true);
  });

  it('turns the preference off when the confirmation is accepted with "don’t ask again"', async () => {
    const { paneId } = paneWithLiveTab();

    void requestClosePane(paneId);
    await settle();
    const request = useDialogStore.getState().queue[0];
    if (request?.kind !== 'confirm') throw new Error('expected a confirmation');
    request.checkbox?.onChecked();
    await answerDialog(true);

    expect(usePrefsStore.getState().confirmCloseConnected).toBe(false);
  });

  it('closes a live pane immediately when confirmation is disabled', async () => {
    usePrefsStore.setState({ confirmCloseConnected: false });
    const { paneId } = paneWithLiveTab();

    await requestClosePane(paneId);

    expect(useDialogStore.getState().queue).toHaveLength(0);
    expect(useTabsStore.getState().root).toMatchObject({ id: 'pane-test', type: 'pane' });
  });
});

describe('directional splits', () => {
  it('places the new pane on the side that was asked for', () => {
    const store = useTabsStore.getState();
    store.open({ kind: 'local' }, 'Local');

    const created = store.split('pane-test', 'left');

    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({
      type: 'split',
      direction: 'horizontal',
      children: [{ id: created }, { id: 'pane-test' }],
    });
    expect(state.activePaneId).toBe(created);
    expect(state.activeId).toBeNull();
  });

  it('stacks vertically when splitting up or down', () => {
    const store = useTabsStore.getState();
    const created = store.split('pane-test', 'down');

    expect(useTabsStore.getState().root).toMatchObject({
      type: 'split',
      direction: 'vertical',
      children: [{ id: 'pane-test' }, { id: created }],
    });
  });

  it('carries the current session, and its color, into the new pane', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'ssh', target: 'router' }, 'Router');
    useTabsStore.getState().update(id, { color: '#ef5350' });

    expect(splitActivePane('right')).toBe(true);

    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({ type: 'split', direction: 'horizontal' });
    expect(state.tabs).toHaveLength(2);
    expect(state.tabs[1]).toMatchObject({
      profile: { kind: 'ssh', target: 'router' },
      title: 'Router',
      color: '#ef5350',
      paneId: state.activePaneId,
      status: 'connecting',
    });
    expect(state.activeId).toBe(state.tabs[1]!.id);
    expect(state.tabs[1]!.startFolder).toBeUndefined();
  });

  it('starts the new pane’s shell in the folder the current one is in', () => {
    const id = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');
    useTabsStore.getState().update(id, { status: 'connected', terminalCwd: '/var/log/my app' });

    expect(splitActivePane('down')).toBe(true);

    const state = useTabsStore.getState();
    expect(state.tabs[1]).toMatchObject({ profile: { kind: 'ssh', target: 'router' }, startFolder: '/var/log/my app' });
    expect(state.tabs[0]!.startFolder).toBeUndefined();
  });

  it('leaves the session chooser for serial consoles and when opted out', () => {
    const store = useTabsStore.getState();
    store.open(
      {
        kind: 'serial',
        path: '/dev/ttyUSB0',
        baudRate: 115_200,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      },
      'Console',
    );

    splitActivePane('right');
    expect(useTabsStore.getState().tabs).toHaveLength(1);

    usePrefsStore.setState({ splitInheritsSession: false });
    useTabsStore.getState().open({ kind: 'local' }, 'Local');
    splitActivePane('down');
    expect(useTabsStore.getState().tabs).toHaveLength(2);
    expect(useTabsStore.getState().activeId).toBeNull();
  });
});

describe('keyboard pane focus', () => {
  it('moves focus to the pane on that side and reports when there is none', () => {
    const store = useTabsStore.getState();
    const localId = store.open({ kind: 'local' }, 'Local');
    const rightPane = store.split('pane-test', 'right')!;
    const remoteId = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');

    expect(useTabsStore.getState().focusPaneDirection('left')).toBe(true);
    expect(useTabsStore.getState()).toMatchObject({ activePaneId: 'pane-test', activeId: localId });

    expect(useTabsStore.getState().focusPaneDirection('right')).toBe(true);
    expect(useTabsStore.getState()).toMatchObject({ activePaneId: rightPane, activeId: remoteId });

    // Nothing further right: the key is left to the terminal.
    expect(useTabsStore.getState().focusPaneDirection('right')).toBe(false);
    expect(useTabsStore.getState().focusPaneDirection('up')).toBe(false);
  });

  it('cycles panes in reading order', () => {
    const store = useTabsStore.getState();
    const rightPane = store.split('pane-test', 'right')!;
    useTabsStore.getState().focusPane('pane-test');

    expect(useTabsStore.getState().cyclePane(false)).toBe(true);
    expect(useTabsStore.getState().activePaneId).toBe(rightPane);
    expect(useTabsStore.getState().cyclePane(false)).toBe(true);
    expect(useTabsStore.getState().activePaneId).toBe('pane-test');
  });

});

describe('moving tabs between panes', () => {
  it('drops a background tab at an exact position in another pane', () => {
    const store = useTabsStore.getState();
    const movingId = store.open({ kind: 'local' }, 'Moving');
    const stayingId = store.open({ kind: 'local' }, 'Staying');
    const rightPane = store.split('pane-test', 'right')!;
    const firstRightId = useTabsStore.getState().open({ kind: 'local' }, 'Right one');
    const secondRightId = useTabsStore.getState().open({ kind: 'local' }, 'Right two');

    expect(
      useTabsStore.getState().moveTabToPane(movingId, rightPane, secondRightId, 'before'),
    ).toBe(true);

    const state = useTabsStore.getState();
    expect(
      state.tabs.filter((tab) => tab.paneId === rightPane).map((tab) => tab.id),
    ).toEqual([firstRightId, movingId, secondRightId]);
    expect(findPane(state.root, 'pane-test')?.activeTabId).toBe(stayingId);
    expect(state).toMatchObject({ activePaneId: rightPane, activeId: movingId });
  });

  it('splits a pane off for a tab dropped on the side of a pane', () => {
    const store = useTabsStore.getState();
    const stayingId = store.open({ kind: 'local' }, 'Staying');
    const movingId = store.open({ kind: 'local' }, 'Moving');

    expect(useTabsStore.getState().placeTabBeside(movingId, 'pane-test', 'left')).toBe(true);

    let state = useTabsStore.getState();
    expect(panesInOrder(state.root).map((pane) => pane.activeTabId)).toEqual([movingId, stayingId]);
    expect(state.activeId).toBe(movingId);

    // Alone in its pane, it has nothing to leave behind there.
    const own = state.tabs.find((tab) => tab.id === movingId)!.paneId;
    expect(state.placeTabBeside(movingId, own, 'down')).toBe(false);
    expect(useTabsStore.getState().root).toBe(state.root);

    // On the other pane it moves, and the pane it left closes.
    expect(state.placeTabBeside(movingId, 'pane-test', 'down')).toBe(true);
    state = useTabsStore.getState();
    expect(state.root).toMatchObject({ type: 'split', direction: 'vertical' });
    expect(panesInOrder(state.root).map((pane) => pane.activeTabId)).toEqual([stayingId, movingId]);
  });

  it('collapses a split after its last tab is dropped into its sibling', () => {
    const store = useTabsStore.getState();
    const leftId = store.open({ kind: 'local' }, 'Left');
    const rightPane = store.split('pane-test', 'right')!;
    const movingId = useTabsStore.getState().open({ kind: 'local' }, 'Right');

    expect(useTabsStore.getState().moveTabToPane(movingId, 'pane-test', leftId)).toBe(true);

    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({ id: 'pane-test', type: 'pane', activeTabId: movingId });
    expect(state.tabs.map((tab) => [tab.id, tab.paneId])).toEqual([
      [leftId, 'pane-test'],
      [movingId, 'pane-test'],
    ]);
    expect(state.activePaneId).toBe('pane-test');
    expect(rightPane).not.toBe('pane-test');
  });

  it('sends the active tab to the neighbouring pane', () => {
    const store = useTabsStore.getState();
    const stayId = store.open({ kind: 'local' }, 'Local');
    const rightPane = store.split('pane-test', 'right')!;
    const movingId = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');

    expect(useTabsStore.getState().moveTabToDirection('left')).toBe(true);

    const state = useTabsStore.getState();
    // The emptied pane collapses, leaving both tabs in the surviving pane.
    expect(state.root).toMatchObject({ id: 'pane-test', type: 'pane' });
    expect(state.tabs.map((tab) => [tab.id, tab.paneId])).toEqual([
      [stayId, 'pane-test'],
      [movingId, 'pane-test'],
    ]);
    expect(state).toMatchObject({ activePaneId: 'pane-test', activeId: movingId });
    expect(rightPane).not.toBe('pane-test');
  });

  it('splits off a new pane when there is none in that direction', () => {
    const store = useTabsStore.getState();
    const firstId = store.open({ kind: 'local' }, 'Local');
    const secondId = store.open({ kind: 'ssh', target: 'router' }, 'Router');

    expect(useTabsStore.getState().moveTabToDirection('down')).toBe(true);

    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({
      type: 'split',
      direction: 'vertical',
      children: [{ id: 'pane-test', activeTabId: firstId }, { activeTabId: secondId }],
    });
    expect(state.activeId).toBe(secondId);
    expect(state.tabs.find((tab) => tab.id === secondId)?.paneId).toBe(state.activePaneId);
  });

  it('splits a specific background tab into a new right pane', () => {
    const store = useTabsStore.getState();
    const movingId = store.open({ kind: 'local' }, 'Move me');
    const stayingId = store.open({ kind: 'ssh', target: 'router' }, 'Stay here');

    expect(useTabsStore.getState().moveTabToNewPane(movingId, 'right')).toBe(true);

    const state = useTabsStore.getState();
    expect(state.root).toMatchObject({
      type: 'split',
      direction: 'horizontal',
      children: [
        { id: 'pane-test', activeTabId: stayingId },
        { activeTabId: movingId },
      ],
    });
    expect(state.tabs.find((tab) => tab.id === movingId)?.paneId).toBe(state.activePaneId);
    expect(state.activeId).toBe(movingId);
  });

  it('splits a specific tab into a new lower pane', () => {
    const store = useTabsStore.getState();
    const stayingId = store.open({ kind: 'local' }, 'Stay here');
    const movingId = store.open({ kind: 'ssh', target: 'router' }, 'Move me');

    expect(useTabsStore.getState().moveTabToNewPane(movingId, 'down')).toBe(true);

    expect(useTabsStore.getState().root).toMatchObject({
      type: 'split',
      direction: 'vertical',
      children: [
        { id: 'pane-test', activeTabId: stayingId },
        { activeTabId: movingId },
      ],
    });
  });

  it('does not move the only tab into a new pane', () => {
    const id = useTabsStore.getState().open({ kind: 'local' }, 'Only tab');

    expect(useTabsStore.getState().moveTabToNewPane(id, 'right')).toBe(false);
    expect(useTabsStore.getState().root).toMatchObject({ id: 'pane-test', type: 'pane' });
  });

  it('declines to move the only tab of a pane into a new pane', () => {
    const store = useTabsStore.getState();
    store.open({ kind: 'local' }, 'Local');

    expect(useTabsStore.getState().moveTabToDirection('right')).toBe(false);
    expect(useTabsStore.getState().root).toMatchObject({ type: 'pane' });
  });

  it('reorders tabs inside the strip', () => {
    const store = useTabsStore.getState();
    const firstId = store.open({ kind: 'local' }, 'One');
    const secondId = store.open({ kind: 'local' }, 'Two');

    expect(useTabsStore.getState().moveTabWithinPane(-1)).toBe(true);
    expect(useTabsStore.getState().tabs.map((tab) => tab.id)).toEqual([secondId, firstId]);
    expect(useTabsStore.getState().moveTabWithinPane(-1)).toBe(false);
  });

  it('reorders a dragged tab relative to its drop target', () => {
    const store = useTabsStore.getState();
    const firstId = store.open({ kind: 'local' }, 'One');
    const secondId = store.open({ kind: 'local' }, 'Two');
    const thirdId = store.open({ kind: 'local' }, 'Three');

    expect(useTabsStore.getState().reorderTab(firstId, thirdId, 'after')).toBe(true);
    expect(useTabsStore.getState().tabs.map((tab) => tab.id)).toEqual([
      secondId,
      thirdId,
      firstId,
    ]);
    expect(useTabsStore.getState().reorderTab(firstId, thirdId, 'after')).toBe(false);
  });

  it('groups pinned tabs first and reorders only within the same pin group', () => {
    const store = useTabsStore.getState();
    const firstId = store.open({ kind: 'local' }, 'One');
    const secondId = store.open({ kind: 'local' }, 'Two');
    const thirdId = store.open({ kind: 'local' }, 'Three');

    expect(useTabsStore.getState().setPinned(secondId, true)).toBe(true);
    expect(useTabsStore.getState().setPinned(thirdId, true)).toBe(true);
    expect(useTabsStore.getState().tabs.map((tab) => tab.id)).toEqual([
      secondId,
      thirdId,
      firstId,
    ]);
    expect(useTabsStore.getState().reorderTab(firstId, secondId, 'before')).toBe(false);
    expect(useTabsStore.getState().reorderTab(thirdId, secondId, 'before')).toBe(true);
    expect(useTabsStore.getState().setPinned(thirdId, false)).toBe(true);
    expect(useTabsStore.getState().tabs.map((tab) => [tab.id, !!tab.pinned])).toEqual([
      [secondId, true],
      [thirdId, false],
      [firstId, false],
    ]);
  });

  it('selects only unpinned tabs to the right for browser-style bulk close', () => {
    const store = useTabsStore.getState();
    const pinnedSourceId = store.open({ kind: 'local' }, 'Pinned source');
    const pinnedNeighborId = store.open({ kind: 'local' }, 'Pinned neighbor');
    const firstId = store.open({ kind: 'local' }, 'One');
    const secondId = store.open({ kind: 'local' }, 'Two');
    useTabsStore.getState().setPinned(pinnedSourceId, true);
    useTabsStore.getState().setPinned(pinnedNeighborId, true);
    const tabs = useTabsStore.getState().tabs;

    expect(closableTabIdsToRight(tabs, pinnedSourceId)).toEqual([firstId, secondId]);
    expect(closableTabIdsToRight(tabs, firstId)).toEqual([secondId]);
    expect(closableTabIdsToRight(tabs, secondId)).toEqual([]);
    expect(closableTabIdsToRight(tabs, 'missing')).toEqual([]);
  });

  it('keeps a pinned tab ahead of unpinned tabs when moving it to another pane', () => {
    const store = useTabsStore.getState();
    store.open({ kind: 'local' }, 'Stay');
    const pinnedId = store.open({ kind: 'local' }, 'Pinned');
    useTabsStore.getState().setPinned(pinnedId, true);
    const rightPane = useTabsStore.getState().split('pane-test', 'right')!;
    const firstRightId = useTabsStore.getState().open({ kind: 'ssh', target: 'one' }, 'One');
    const secondRightId = useTabsStore.getState().open({ kind: 'ssh', target: 'two' }, 'Two');
    useTabsStore.getState().activate(pinnedId);

    expect(useTabsStore.getState().moveTabToDirection('right')).toBe(true);
    expect(
      useTabsStore.getState().tabs
        .filter((tab) => tab.paneId === rightPane)
        .map((tab) => [tab.id, !!tab.pinned]),
    ).toEqual([
      [pinnedId, true],
      [firstRightId, false],
      [secondRightId, false],
    ]);
  });

  it('activates tabs by their window-wide pane and strip order', () => {
    const store = useTabsStore.getState();
    const firstId = store.open({ kind: 'local' }, 'Left one');
    store.open({ kind: 'local' }, 'Left two');
    const rightPane = store.split('pane-test', 'right')!;
    const thirdId = useTabsStore.getState().open({ kind: 'local' }, 'Right one');
    useTabsStore.getState().open({ kind: 'local' }, 'Right two');

    expect(useTabsStore.getState().activateTabIndex(0)).toBe(true);
    expect(useTabsStore.getState()).toMatchObject({ activePaneId: 'pane-test', activeId: firstId });
    expect(useTabsStore.getState().activateTabIndex(2)).toBe(true);
    expect(useTabsStore.getState()).toMatchObject({ activePaneId: rightPane, activeId: thirdId });
    expect(useTabsStore.getState().activateTabIndex(4)).toBe(false);
  });
});

describe('pane zoom', () => {
  it('fills the canvas with one pane and restores it on the next press', () => {
    const store = useTabsStore.getState();
    store.open({ kind: 'local' }, 'Local');
    const rightPane = store.split('pane-test', 'right')!;

    expect(useTabsStore.getState().toggleZoom()).toBe(true);
    expect(useTabsStore.getState().zoomedPaneId).toBe(rightPane);
    expect(useTabsStore.getState().toggleZoom()).toBe(true);
    expect(useTabsStore.getState().zoomedPaneId).toBeNull();
  });

  it('does not zoom a canvas that has a single pane', () => {
    expect(useTabsStore.getState().toggleZoom()).toBe(false);
    expect(useTabsStore.getState().zoomedPaneId).toBeNull();
  });

  it('drops the zoom as soon as another pane takes focus', () => {
    const store = useTabsStore.getState();
    store.split('pane-test', 'right');
    useTabsStore.getState().toggleZoom();

    useTabsStore.getState().focusPane('pane-test');
    expect(useTabsStore.getState().zoomedPaneId).toBeNull();
  });

  it('drops the zoom when the zoomed pane closes', () => {
    const store = useTabsStore.getState();
    store.open({ kind: 'local' }, 'Local');
    const rightPane = store.split('pane-test', 'right')!;
    useTabsStore.getState().toggleZoom();

    useTabsStore.getState().closePane(rightPane);
    expect(useTabsStore.getState()).toMatchObject({
      zoomedPaneId: null,
      activePaneId: 'pane-test',
    });
  });
});

describe('pane and tab symbiosis', () => {
  it('closes the pane along with its last tab', () => {
    const store = useTabsStore.getState();
    const keptId = store.open({ kind: 'local' }, 'Local');
    store.split('pane-test', 'right');
    const closingId = useTabsStore.getState().open({ kind: 'ssh', target: 'router' }, 'Router');

    useTabsStore.getState().close(closingId);

    expect(useTabsStore.getState()).toMatchObject({
      root: { id: 'pane-test', type: 'pane' },
      activePaneId: 'pane-test',
      activeId: keptId,
    });
  });

  it('keeps the canvas when the last tab of the only pane closes', () => {
    const store = useTabsStore.getState();
    const id = store.open({ kind: 'local' }, 'Local');

    useTabsStore.getState().close(id);

    expect(useTabsStore.getState()).toMatchObject({
      root: { id: 'pane-test', type: 'pane', activeTabId: null },
      tabs: [],
      activeId: null,
    });
  });

  it('resizes the focused pane inside its own split and evens panes out again', () => {
    const store = useTabsStore.getState();
    store.split('pane-test', 'right');
    useTabsStore.getState().focusPane('pane-test');

    expect(useTabsStore.getState().resizeActivePane(0.1)).toBe(true);
    expect(useTabsStore.getState().root).toMatchObject({ ratio: 0.6 });

    // The second child grows in the other direction.
    expect(useTabsStore.getState().cyclePane(false)).toBe(true);
    expect(useTabsStore.getState().resizeActivePane(0.1)).toBe(true);
    expect(useTabsStore.getState().root).toMatchObject({ ratio: 0.5 });

    useTabsStore.getState().resizeActivePane(0.2);
    expect(useTabsStore.getState().equalizePanes()).toBe(true);
    expect(useTabsStore.getState().root).toMatchObject({ ratio: 0.5 });
  });
});
