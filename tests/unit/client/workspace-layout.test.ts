import { describe, expect, it } from 'vitest';
import {
  containsPane,
  equalizeSplits,
  flattenPaneLayout,
  halfRect,
  nearestEdge,
  neighborPaneId,
  panesInOrder,
  parentSplit,
  removePane,
  restoreWorkspace,
  serializeWorkspace,
  updatePane,
  updateSplitRatio,
  visibleTabIds,
  type PaneNode,
} from '../../../client/src/state/workspace-layout.js';

const root: PaneNode = {
  id: 'split-root',
  type: 'split',
  direction: 'horizontal',
  ratio: 0.6,
  children: [
    { id: 'pane-left', type: 'pane', activeTabId: 'tab-a' },
    {
      id: 'split-right',
      type: 'split',
      direction: 'vertical',
      ratio: 0.5,
      children: [
        { id: 'pane-top', type: 'pane', activeTabId: null },
        { id: 'pane-bottom', type: 'pane', activeTabId: 'tab-b' },
      ],
    },
  ],
};

describe('pane tree operations', () => {
  it('flattens nested splits into stable absolute pane rectangles', () => {
    const flat = flattenPaneLayout(root);
    expect(flat.panes).toEqual([
      {
        pane: expect.objectContaining({ id: 'pane-left' }),
        rect: { x: 0, y: 0, width: 0.6, height: 1 },
      },
      {
        pane: expect.objectContaining({ id: 'pane-top' }),
        rect: { x: 0.6, y: 0, width: 0.4, height: 0.5 },
      },
      {
        pane: expect.objectContaining({ id: 'pane-bottom' }),
        rect: { x: 0.6, y: 0.5, width: 0.4, height: 0.5 },
      },
    ]);
    expect(flat.dividers.map((divider) => divider.splitId)).toEqual(['split-root', 'split-right']);
  });

  it('updates one leaf and clamps divider ratios', () => {
    expect(updateSplitRatio(root, 'split-right', 0.5)).toBe(root);
    const activated = updatePane(root, 'pane-top', (pane) => ({ ...pane, activeTabId: 'tab-c' }));
    const resized = updateSplitRatio(activated, 'split-right', 0.99);
    expect(resized).toMatchObject({
      children: [
        {},
        {
          ratio: 0.9,
          children: [{ activeTabId: 'tab-c' }, {}],
        },
      ],
    });
  });

  it('collapses a parent split when an empty pane is removed', () => {
    const withoutTop = removePane(root, 'pane-top');
    expect(withoutTop).toMatchObject({
      id: 'split-root',
      children: [{ id: 'pane-left' }, { id: 'pane-bottom' }],
    });
  });

  it('counts the tab of every pane on screen, and only the zoomed one', () => {
    expect(visibleTabIds(root)).toEqual(['tab-a', 'tab-b']);
    // A zoomed pane covers the canvas: the rest are behind it, not on screen.
    expect(visibleTabIds(root, 'pane-bottom')).toEqual(['tab-b']);
    // A pane the zoom outlived leaves the whole canvas visible again.
    expect(visibleTabIds(root, 'pane-gone')).toEqual(['tab-a', 'tab-b']);
  });
});

describe('directional pane navigation', () => {
  it('follows what the eye sees rather than the tree shape', () => {
    // pane-left spans the full height, so both right-hand panes border it.
    expect(neighborPaneId(root, 'pane-left', 'right')).toBe('pane-top');
    expect(neighborPaneId(root, 'pane-bottom', 'left')).toBe('pane-left');
    expect(neighborPaneId(root, 'pane-top', 'down')).toBe('pane-bottom');
    expect(neighborPaneId(root, 'pane-bottom', 'up')).toBe('pane-top');
  });

  it('has no neighbour at the edges of the canvas', () => {
    expect(neighborPaneId(root, 'pane-left', 'left')).toBeUndefined();
    expect(neighborPaneId(root, 'pane-left', 'up')).toBeUndefined();
    expect(neighborPaneId(root, 'pane-top', 'right')).toBeUndefined();
    expect(neighborPaneId(root, 'pane-bottom', 'down')).toBeUndefined();
    expect(neighborPaneId(root, 'missing', 'left')).toBeUndefined();
  });

  it('skips panes that only touch at a corner', () => {
    const stacked: PaneNode = {
      id: 'split-root',
      type: 'split',
      direction: 'horizontal',
      ratio: 0.5,
      children: [
        {
          id: 'split-left',
          type: 'split',
          direction: 'vertical',
          ratio: 0.5,
          children: [
            { id: 'pane-nw', type: 'pane', activeTabId: null },
            { id: 'pane-sw', type: 'pane', activeTabId: null },
          ],
        },
        {
          id: 'split-right',
          type: 'split',
          direction: 'vertical',
          ratio: 0.5,
          children: [
            { id: 'pane-ne', type: 'pane', activeTabId: null },
            { id: 'pane-se', type: 'pane', activeTabId: null },
          ],
        },
      ],
    };
    expect(neighborPaneId(stacked, 'pane-nw', 'right')).toBe('pane-ne');
    expect(neighborPaneId(stacked, 'pane-sw', 'right')).toBe('pane-se');
  });

  it('reports pane order, membership, and the enclosing split', () => {
    expect(panesInOrder(root).map((pane) => pane.id)).toEqual([
      'pane-left',
      'pane-top',
      'pane-bottom',
    ]);
    expect(containsPane(root, 'pane-bottom')).toBe(true);
    expect(containsPane(root, 'pane-missing')).toBe(false);
    expect(parentSplit(root, 'pane-top')).toMatchObject({ split: { id: 'split-right' }, branch: 0 });
    expect(parentSplit(root, 'pane-left')).toMatchObject({ split: { id: 'split-root' }, branch: 0 });
  });

  it('weights an even layout by how many panes each side holds', () => {
    expect(equalizeSplits(root)).toMatchObject({
      id: 'split-root',
      ratio: 1 / 3,
      children: [{ id: 'pane-left' }, { id: 'split-right', ratio: 0.5 }],
    });
  });
});

describe('workspace serialization', () => {
  it('round-trips pinned tabs in their strip order', () => {
    const layout = serializeWorkspace(
      { id: 'pane', type: 'pane', activeTabId: 'regular-tab' },
      [
        {
          id: 'pinned-tab',
          paneId: 'pane',
          title: 'Pinned',
          profile: { kind: 'ssh', target: 'pinned' },
          pinned: true,
        },
        {
          id: 'regular-tab',
          paneId: 'pane',
          title: 'Regular',
          profile: { kind: 'ssh', target: 'regular' },
        },
      ],
      'pane',
    );

    expect(layout.root).toMatchObject({
      type: 'pane',
      tabs: [
        { id: 'pinned-tab', pinned: true },
        { id: 'regular-tab' },
      ],
    });
    expect(restoreWorkspace(layout)?.tabs.map((tab) => [tab.id, !!tab.pinned])).toEqual([
      ['pinned-tab', true],
      ['regular-tab', false],
    ]);
  });

  it('does not persist a blank chooser as the active terminal', () => {
    const layout = serializeWorkspace(
      { id: 'pane', type: 'pane', activeTabId: 'blank-tab' },
      [
        {
          id: 'session-tab',
          paneId: 'pane',
          title: 'Production',
          profile: { kind: 'ssh', target: 'production' },
        },
      ],
      'pane',
    );

    expect(layout.root).toMatchObject({
      type: 'pane',
      activeTabId: 'session-tab',
      tabs: [{ id: 'session-tab' }],
    });
  });

  it('automatically reconnects local tabs while remote tabs wait', () => {
    const layout = serializeWorkspace(
      root,
      [
        {
          id: 'tab-a',
          paneId: 'pane-left',
          title: 'Production',
          profile: { kind: 'ssh', target: 'production' },
        },
        {
          id: 'tab-b',
          paneId: 'pane-bottom',
          title: 'Local',
          profile: { kind: 'local', cwd: '/srv/app' },
        },
      ],
      'pane-bottom',
    );

    expect(layout.root).toMatchObject({
      type: 'split',
      children: [
        {
          type: 'pane',
          tabs: [
            {
              kind: 'terminal',
              profile: { kind: 'ssh', target: 'production' },
              offerReconnect: true,
            },
          ],
        },
        {
          type: 'split',
          children: [
            { tabs: [] },
            { tabs: [{ cwdHint: '/srv/app', offerReconnect: true }] },
          ],
        },
      ],
    });

    const restored = restoreWorkspace(layout)!;
    expect(restored.activePaneId).toBe('pane-bottom');
    expect(restored.activeId).toBe('tab-b');
    expect(restored.tabs).toEqual([
      expect.objectContaining({ id: 'tab-a', paneId: 'pane-left', connectOnMount: false }),
      expect.objectContaining({ id: 'tab-b', paneId: 'pane-bottom', connectOnMount: true }),
    ]);
  });

  it('dials remote tabs too when the restore opts in', () => {
    const layout = serializeWorkspace(
      root,
      [
        {
          id: 'tab-a',
          paneId: 'pane-left',
          title: 'Production',
          profile: { kind: 'ssh', target: 'production' },
        },
        {
          id: 'tab-b',
          paneId: 'pane-bottom',
          title: 'Local',
          profile: { kind: 'local', cwd: '/srv/app' },
        },
      ],
      'pane-bottom',
    );

    const restored = restoreWorkspace(layout, { connectRemote: true })!;
    expect(restored.tabs).toEqual([
      expect.objectContaining({ id: 'tab-a', connectOnMount: true }),
      expect.objectContaining({ id: 'tab-b', connectOnMount: true }),
    ]);
  });

  it('strips retired TERM overrides from restored profiles', () => {
    const layout = serializeWorkspace(
      { id: 'pane', type: 'pane', activeTabId: 'ssh-tab' },
      [
        {
          id: 'ssh-tab',
          paneId: 'pane',
          title: 'Router',
          profile: { kind: 'ssh', target: 'router' },
        },
        {
          id: 'screen-tab',
          paneId: 'pane',
          title: 'Screen host',
          profile: { kind: 'ssh', target: 'screen-host' },
        },
      ],
      'pane',
    );
    const pane = layout.root?.type === 'pane' ? layout.root : undefined;
    if (pane?.tabs[0]?.kind === 'terminal') Object.assign(pane.tabs[0].profile, { term: 'xterm-kitty' });
    if (pane?.tabs[1]?.kind === 'terminal') Object.assign(pane.tabs[1].profile, { term: 'screen-256color' });

    const restored = restoreWorkspace(layout)!;
    expect(restored.tabs.map((tab) => tab.profile)).toEqual([
      { kind: 'ssh', target: 'router' },
      { kind: 'ssh', target: 'screen-host' },
    ]);
    expect(pane?.tabs[0]?.kind === 'terminal' && 'term' in pane.tabs[0].profile).toBe(true);
  });

  it('keeps the host monitor in its place in the strip, pinned or coloured as it was', () => {
    const layout = serializeWorkspace(
      { id: 'pane', type: 'pane', activeTabId: 'monitor-tab' },
      [
        { id: 'monitor-tab', paneId: 'pane', title: 'Host monitor', view: 'monitor', pinned: true, color: '#42a5f5' },
        { id: 'ssh-tab', paneId: 'pane', title: 'Router', profile: { kind: 'ssh', target: 'router' } },
      ],
      'pane',
    );
    expect(layout.root).toMatchObject({
      type: 'pane',
      activeTabId: 'monitor-tab',
      tabs: [
        { id: 'monitor-tab', kind: 'monitor', title: 'Host monitor', pinned: true, color: '#42a5f5' },
        { id: 'ssh-tab', kind: 'terminal' },
      ],
    });

    const restored = restoreWorkspace(layout)!;
    expect(restored.activeId).toBe('monitor-tab');
    expect(restored.tabs).toMatchObject([
      { id: 'monitor-tab', paneId: 'pane', view: 'monitor', title: 'Host monitor', pinned: true, color: '#42a5f5' },
      { id: 'ssh-tab', profile: { kind: 'ssh', target: 'router' }, connectOnMount: false },
    ]);
  });

  it('saves the hosts tab and brings it back as the hosts tab', () => {
    const layout = serializeWorkspace(
      { id: 'pane', type: 'pane', activeTabId: 'ssh-tab' },
      [
        { id: 'hosts-tab', paneId: 'pane', title: 'Hosts', view: 'hosts', pinned: true },
        { id: 'ssh-tab', paneId: 'pane', title: 'Router', profile: { kind: 'ssh', target: 'router' } },
      ],
      'pane',
    );
    expect(layout.root).toMatchObject({
      type: 'pane',
      tabs: [
        { id: 'hosts-tab', kind: 'hosts', title: 'Hosts', pinned: true },
        { id: 'ssh-tab', kind: 'terminal' },
      ],
    });

    expect(restoreWorkspace(layout)!.tabs).toMatchObject([
      { id: 'hosts-tab', paneId: 'pane', view: 'hosts', title: 'Hosts', pinned: true },
      { id: 'ssh-tab', profile: { kind: 'ssh', target: 'router' } },
    ]);
  });

  it('gives a hosts tab from an older workspace the name it has now, unless it was renamed', () => {
    const saved = (tab: { title: string; autoTitle?: string }) =>
      serializeWorkspace(
        { id: 'pane', type: 'pane', activeTabId: 'hosts-tab' },
        [{ id: 'hosts-tab', paneId: 'pane', view: 'hosts', ...tab }],
        'pane',
      );

    const [untouched] = restoreWorkspace(saved({ title: 'Sessions' }))!.tabs;
    expect(untouched).toMatchObject({ title: 'Hosts', autoTitle: undefined });

    // Emptying the name of a renamed one gives it the present name, too.
    const [renamed] = restoreWorkspace(saved({ title: 'My lab', autoTitle: 'Sessions' }))!.tabs;
    expect(renamed).toMatchObject({ title: 'My lab', autoTitle: 'Hosts' });
  });

  it('keeps a window tiling, and writes nothing more for one that is not', () => {
    const pane: PaneNode = { id: 'pane', type: 'pane', activeTabId: null };

    expect(restoreWorkspace(serializeWorkspace(pane, [], 'pane', 'columns'))?.tiling).toBe('columns');
    expect(JSON.stringify(serializeWorkspace(pane, [], 'pane'))).toBe(
      '{"version":1,"root":{"id":"pane","type":"pane","tabs":[]},"activePaneId":"pane"}',
    );
    expect(restoreWorkspace(serializeWorkspace(pane, [], 'pane'))?.tiling).toBeNull();
  });
});

describe('where a dropped tab lands', () => {
  const wide = { x: 0.5, y: 0, width: 0.5, height: 0.25 };

  it('takes the side the pointer is nearest to, in the proportions of the box', () => {
    expect(nearestEdge(wide, 0.52, 0.12)).toBe('left');
    expect(nearestEdge(wide, 0.98, 0.12)).toBe('right');
    // Near the top in pixels would also be near the left of a wide box; shares decide.
    expect(nearestEdge(wide, 0.75, 0.02)).toBe('up');
    expect(nearestEdge(wide, 0.75, 0.24)).toBe('down');
    expect(nearestEdge({ x: 0, y: 0, width: 0, height: 0 }, 0.3, 0.3)).toBe('right');
  });

  it('gives the new pane the half on that side', () => {
    expect(halfRect(wide, 'left')).toEqual({ x: 0.5, y: 0, width: 0.25, height: 0.25 });
    expect(halfRect(wide, 'right')).toEqual({ x: 0.75, y: 0, width: 0.25, height: 0.25 });
    expect(halfRect(wide, 'up')).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.125 });
    expect(halfRect(wide, 'down')).toEqual({ x: 0.5, y: 0.125, width: 0.5, height: 0.125 });
  });
});
