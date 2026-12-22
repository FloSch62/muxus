import type {
  PaneTool,
  SessionProfile,
  WorkspaceLayoutV1,
  WorkspaceNode,
} from '@muxus/shared';
import { VIEW_TAB_TITLES } from '../panel-names.js';

export interface PaneLeaf {
  id: string;
  type: 'pane';
  activeTabId: string | null;
}

export interface SplitNode {
  id: string;
  type: 'split';
  direction: 'horizontal' | 'vertical';
  ratio: number;
  children: [PaneNode, PaneNode];
}

export type PaneNode = PaneLeaf | SplitNode;

/** Where a new pane goes, or which neighbour to look for. */
export type PaneDirection = 'left' | 'right' | 'up' | 'down';

/** Horizontal splits stack left/right; vertical splits stack top/bottom. */
export function splitAxis(direction: PaneDirection): SplitNode['direction'] {
  return direction === 'left' || direction === 'right' ? 'horizontal' : 'vertical';
}

/** Left/up place the new pane before the existing one. */
export function placesPaneFirst(direction: PaneDirection): boolean {
  return direction === 'left' || direction === 'up';
}

export interface PersistableTerminalTab {
  id: string;
  paneId: string;
  title: string;
  autoTitle?: string;
  profile: SessionProfile;
  tool?: PaneTool;
  color?: string;
  pinned?: boolean;
}

/** A tab that shows a view of Muxus itself, such as the host monitor. */
export interface PersistableViewTab {
  id: string;
  paneId: string;
  title: string;
  autoTitle?: string;
  view: 'monitor' | 'hosts';
  profile?: undefined;
  color?: string;
  pinned?: boolean;
}

export type PersistableTab = PersistableTerminalTab | PersistableViewTab;

export interface RestoredTerminalTab extends PersistableTerminalTab {
  /** Local shells start fresh immediately; remote sessions dial only when the restore opts in. */
  connectOnMount: boolean;
}

export type RestoredTab = RestoredTerminalTab | PersistableViewTab;

export interface RestoreWorkspaceOptions {
  /** Dial restored remote sessions instead of waiting for a key press. */
  connectRemote?: boolean;
}

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlatPaneLayout {
  panes: Array<{ pane: PaneLeaf; rect: LayoutRect }>;
  dividers: Array<{
    splitId: string;
    direction: SplitNode['direction'];
    bounds: LayoutRect;
    ratio: number;
  }>;
}

/** Flatten a nested split tree into stable, absolute pane rectangles. */
export function flattenPaneLayout(root: PaneNode): FlatPaneLayout {
  const result: FlatPaneLayout = { panes: [], dividers: [] };
  const visit = (node: PaneNode, rect: LayoutRect): void => {
    if (node.type === 'pane') {
      result.panes.push({ pane: node, rect });
      return;
    }
    result.dividers.push({
      splitId: node.id,
      direction: node.direction,
      bounds: rect,
      ratio: node.ratio,
    });
    if (node.direction === 'horizontal') {
      const firstWidth = rect.width * node.ratio;
      visit(node.children[0], { ...rect, width: firstWidth });
      visit(node.children[1], {
        ...rect,
        x: rect.x + firstWidth,
        width: rect.width - firstWidth,
      });
    } else {
      const firstHeight = rect.height * node.ratio;
      visit(node.children[0], { ...rect, height: firstHeight });
      visit(node.children[1], {
        ...rect,
        y: rect.y + firstHeight,
        height: rect.height - firstHeight,
      });
    }
  };
  visit(root, { x: 0, y: 0, width: 1, height: 1 });
  return result;
}

/** The side of a rectangle a point is nearest to, in the rectangle's own proportions. */
export function nearestEdge(rect: LayoutRect, x: number, y: number): PaneDirection {
  const across = rect.width > 0 ? (x - rect.x) / rect.width : 0.5;
  const down = rect.height > 0 ? (y - rect.y) / rect.height : 0.5;
  const sides: [PaneDirection, number][] = [
    ['right', 1 - across],
    ['left', across],
    ['down', 1 - down],
    ['up', down],
  ];
  return sides.reduce((nearest, side) => (side[1] < nearest[1] ? side : nearest))[0];
}

/** The half of a rectangle that a pane added on that side takes. */
export function halfRect(rect: LayoutRect, direction: PaneDirection): LayoutRect {
  if (splitAxis(direction) === 'horizontal') {
    const width = rect.width / 2;
    return { ...rect, width, x: direction === 'left' ? rect.x : rect.x + width };
  }
  const height = rect.height / 2;
  return { ...rect, height, y: direction === 'up' ? rect.y : rect.y + height };
}

/** Where something dragged over the canvas lands. Each place is drawn as the room it would take. */
export type DropZone =
  /**
   * Along a whole side of what a tab view shows, beside everything on screen
   * there. `view` is the place of that tab view in the window, left to right.
   */
  | { kind: 'edge'; direction: PaneDirection; rect: LayoutRect; view?: number }
  /** On a side of one pane: the two share its room. */
  | { kind: 'side'; paneId: string; direction: PaneDirection; rect: LayoutRect }
  /** On the pane itself: in its place. */
  | { kind: 'center'; paneId: string; rect: LayoutRect }
  /** At a side of the window, where one more tab view would stand. */
  | { kind: 'view'; side: 'left' | 'right'; rect: LayoutRect };

/** How many panes stand side by side along a side of the canvas: columns for left and right, rows for up and down. */
function tracks(root: PaneNode, axis: SplitNode['direction']): number {
  return root.type === 'split' && root.direction === axis
    ? tracks(root.children[0], axis) + tracks(root.children[1], axis)
    : 1;
}

/** The share of the canvas a pane takes along a whole side of it: that of one more column or row. */
export function edgeShare(root: PaneNode, direction: PaneDirection): number {
  return 1 / (tracks(root, splitAxis(direction)) + 1);
}

export function edgeRect(root: PaneNode, direction: PaneDirection): LayoutRect {
  const share = edgeShare(root, direction);
  const across = splitAxis(direction) === 'horizontal';
  return {
    x: direction === 'right' ? 1 - share : 0,
    y: direction === 'down' ? 1 - share : 0,
    width: across ? share : 1,
    height: across ? 1 : share,
  };
}

/**
 * The place a point of the canvas stands for. The middle of a pane is the
 * pane itself, the rest of it is its nearest side, and a band along the
 * canvas's own border is that side of the whole canvas. `margin` is the width
 * of that band, in the canvas's own proportions.
 */
export function dropZoneAt(
  root: PaneNode,
  x: number,
  y: number,
  margin?: { x: number; y: number },
  heading?: string,
): DropZone | undefined {
  const { panes } = flattenPaneLayout(root);
  if (heading) {
    const target = panes.find(({ pane }) => pane.id === heading);
    if (target) return { kind: 'center', paneId: heading, rect: target.rect };
  }
  if (margin && panes.length > 1) {
    const borders: [PaneDirection, number][] = [
      ['left', x / margin.x],
      ['right', (1 - x) / margin.x],
      ['up', y / margin.y],
      ['down', (1 - y) / margin.y],
    ];
    const [direction, distance] = borders.reduce((nearest, side) => (side[1] < nearest[1] ? side : nearest));
    if (distance < 1) {
      return { kind: 'edge', direction, rect: edgeRect(root, direction) };
    }
  }
  const entry = panes.find(
    ({ rect }) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height,
  );
  if (!entry) return undefined;
  const { rect, pane } = entry;
  const across = rect.width > 0 ? (x - rect.x) / rect.width : 0.5;
  const down = rect.height > 0 ? (y - rect.y) / rect.height : 0.5;
  if (Math.abs(across - 0.5) < 0.25 && Math.abs(down - 0.5) < 0.25) return { kind: 'center', paneId: pane.id, rect };
  const direction = nearestEdge(rect, x, y);
  return { kind: 'side', paneId: pane.id, direction, rect: halfRect(rect, direction) };
}

export function findPane(root: PaneNode, paneId: string): PaneLeaf | undefined {
  if (root.type === 'pane') return root.id === paneId ? root : undefined;
  return findPane(root.children[0], paneId) ?? findPane(root.children[1], paneId);
}

export function containsPane(root: PaneNode, paneId: string): boolean {
  return findPane(root, paneId) !== undefined;
}

export function firstPane(root: PaneNode): PaneLeaf {
  return root.type === 'pane' ? root : firstPane(root.children[0]);
}

/** Panes in visual reading order — the order keyboard cycling follows. */
export function panesInOrder(root: PaneNode): PaneLeaf[] {
  if (root.type === 'pane') return [root];
  return [...panesInOrder(root.children[0]), ...panesInOrder(root.children[1])];
}

export function countPanes(root: PaneNode): number {
  return root.type === 'pane' ? 1 : countPanes(root.children[0]) + countPanes(root.children[1]);
}

/**
 * The splits between the tab views carry, in their id, the id of the view on
 * their left. They are no part of a layout: a pane that fills the canvas fills
 * the part of its own tab view only, and the other tab views stay beside it.
 */
const VIEW_SPLIT = 'tab-view:';

export function viewSplitId(viewId: string): string {
  return `${VIEW_SPLIT}${viewId}`;
}

export function isViewSplit(splitId: string): boolean {
  return splitId.startsWith(VIEW_SPLIT);
}

/** One tab view's part of the canvas: what it shows, and the room it has. */
export interface ViewPart {
  node: PaneNode;
  rect: LayoutRect;
}

/** The parts of the canvas the tab views stand in, left to right. One part where the window has one tab view. */
export function viewParts(root: PaneNode): ViewPart[] {
  const parts: ViewPart[] = [];
  let node = root;
  let x = 0;
  while (node.type === 'split' && isViewSplit(node.id)) {
    const width = (1 - x) * node.ratio;
    parts.push({ node: node.children[0], rect: { x, y: 0, width, height: 1 } });
    x += width;
    node = node.children[1];
  }
  parts.push({ node, rect: { x, y: 0, width: 1 - x, height: 1 } });
  return parts;
}

/** The part of the canvas a pane shares with the other panes of its tab view. */
export function viewPartOf(root: PaneNode, paneId: string): ViewPart {
  const parts = viewParts(root);
  return parts.find((part) => findPane(part.node, paneId)) ?? parts[0]!;
}

/** Whether a pane stays in view beside a zoomed one: a pane of another tab view does. */
export function staysBesideZoom(root: PaneNode, paneId: string, zoomedPaneId: string): boolean {
  return paneId !== zoomedPaneId && !findPane(viewPartOf(root, zoomedPaneId).node, paneId);
}

/** The panes anyone can see: all of them, or a zoomed pane with what stays beside it. */
export function panesInView(root: PaneNode, zoomedPaneId?: string | null): PaneLeaf[] {
  const zoomed = zoomedPaneId ? findPane(root, zoomedPaneId) : undefined;
  if (!zoomed) return panesInOrder(root);
  return panesInOrder(root).filter((pane) => pane === zoomed || staysBesideZoom(root, pane.id, zoomed.id));
}

/**
 * The tab on screen in each pane, in reading order. A zoomed pane covers the
 * panes it shares the canvas with, so while one is zoomed anything that acts
 * on "what is visible" must not reach the panes behind it.
 */
export function visibleTabIds(root: PaneNode, zoomedPaneId?: string | null): string[] {
  return panesInView(root, zoomedPaneId)
    .map((pane) => pane.activeTabId)
    .filter((tabId): tabId is string => !!tabId);
}

/** Splits from the root down to a pane, with the branch each one descends. */
export function splitPath(root: PaneNode, paneId: string): Array<{ split: SplitNode; branch: 0 | 1 }> {
  if (root.type === 'pane') return [];
  for (const branch of [0, 1] as const) {
    const child = root.children[branch];
    if (!containsPane(child, paneId)) continue;
    return [{ split: root, branch }, ...splitPath(child, paneId)];
  }
  return [];
}

/** The split a pane shares with its closest sibling subtree. */
export function parentSplit(
  root: PaneNode,
  paneId: string,
): { split: SplitNode; branch: 0 | 1 } | undefined {
  return splitPath(root, paneId).at(-1);
}

/**
 * The pane a directional move lands on, chosen by geometry rather than tree
 * shape: candidates must sit on that side and overlap the source pane across
 * the movement axis; the nearest one wins, then the one sharing the most edge.
 */
export function neighborPaneId(
  root: PaneNode,
  paneId: string,
  direction: PaneDirection,
): string | undefined {
  const epsilon = 1e-6;
  const { panes } = flattenPaneLayout(root);
  const source = panes.find((entry) => entry.pane.id === paneId);
  if (!source) return undefined;
  const horizontal = splitAxis(direction) === 'horizontal';
  const forward = direction === 'right' || direction === 'down';
  const span = (rect: LayoutRect) =>
    horizontal
      ? { start: rect.x, end: rect.x + rect.width, crossStart: rect.y, crossEnd: rect.y + rect.height }
      : { start: rect.y, end: rect.y + rect.height, crossStart: rect.x, crossEnd: rect.x + rect.width };
  const from = span(source.rect);

  let bestId: string | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of panes) {
    if (candidate.pane.id === paneId) continue;
    const to = span(candidate.rect);
    const gap = forward ? to.start - from.end : from.start - to.end;
    if (gap < -epsilon) continue;
    const overlap =
      Math.min(from.crossEnd, to.crossEnd) - Math.max(from.crossStart, to.crossStart);
    if (overlap <= epsilon) continue;
    const score = gap * 1_000 - overlap;
    if (score < bestScore) {
      bestScore = score;
      bestId = candidate.pane.id;
    }
  }
  return bestId;
}

/** Give every pane an equal share of the canvas along its split axis. */
export function equalizeSplits(root: PaneNode): PaneNode {
  if (root.type === 'pane') return root;
  const first = equalizeSplits(root.children[0]);
  const second = equalizeSplits(root.children[1]);
  const ratio = clampRatio(countPanes(first) / (countPanes(first) + countPanes(second)));
  return first === root.children[0] && second === root.children[1] && ratio === root.ratio
    ? root
    : { ...root, ratio, children: [first, second] };
}

export function updatePane(
  root: PaneNode,
  paneId: string,
  update: (pane: PaneLeaf) => PaneNode,
): PaneNode {
  if (root.type === 'pane') return root.id === paneId ? update(root) : root;
  const first = updatePane(root.children[0], paneId, update);
  const second = updatePane(root.children[1], paneId, update);
  return first === root.children[0] && second === root.children[1]
    ? root
    : { ...root, children: [first, second] };
}

export function updateSplitRatio(root: PaneNode, splitId: string, ratio: number): PaneNode {
  if (root.type === 'pane') return root;
  if (root.id === splitId) {
    const clamped = clampRatio(ratio);
    return clamped === root.ratio ? root : { ...root, ratio: clamped };
  }
  const first = updateSplitRatio(root.children[0], splitId, ratio);
  const second = updateSplitRatio(root.children[1], splitId, ratio);
  return first === root.children[0] && second === root.children[1]
    ? root
    : { ...root, children: [first, second] };
}

/** Remove an empty pane and collapse its parent split around the sibling. */
export function removePane(root: PaneNode, paneId: string): PaneNode | undefined {
  if (root.type === 'pane') return root.id === paneId ? undefined : root;
  const first = removePane(root.children[0], paneId);
  const second = removePane(root.children[1], paneId);
  if (!first) return second;
  if (!second) return first;
  return first === root.children[0] && second === root.children[1]
    ? root
    : { ...root, children: [first, second] };
}

/**
 * Drop an emptied pane and hand focus to the sibling that takes over its
 * space, so closing the last tab of a split behaves like closing the pane.
 * Returns undefined when the pane is the whole canvas — that one stays.
 */
export function collapsePane(
  root: PaneNode,
  paneId: string,
): { root: PaneNode; focus: PaneLeaf } | undefined {
  if (root.type === 'pane') return undefined;
  const parent = parentSplit(root, paneId);
  const sibling = parent ? parent.split.children[parent.branch === 0 ? 1 : 0] : undefined;
  const next = removePane(root, paneId);
  if (!next) return undefined;
  return { root: next, focus: firstPane(sibling ?? next) };
}

export function serializeWorkspace(
  root: PaneNode,
  tabs: readonly PersistableTab[],
  activePaneId: string,
  tiling: WorkspaceLayoutV1['tiling'] | null = null,
): WorkspaceLayoutV1 {
  const byPane = new Map<string, PersistableTab[]>();
  for (const tab of tabs) {
    // A pane that still asks what to show holds nothing to come back to.
    if ('tool' in tab && tab.tool === 'new') continue;
    const list = byPane.get(tab.paneId) ?? [];
    list.push(tab);
    byPane.set(tab.paneId, list);
  }
  const serializeNode = (node: PaneNode): WorkspaceNode => {
    if (node.type === 'split') {
      return {
        ...node,
        children: [serializeNode(node.children[0]), serializeNode(node.children[1])],
      };
    }
    const paneTabs = byPane.get(node.id) ?? [];
    const activeTabId = paneTabs.some((tab) => tab.id === node.activeTabId)
      ? (node.activeTabId ?? undefined)
      : paneTabs[0]?.id;
    return {
      id: node.id,
      type: 'pane',
      tabs: paneTabs.map((tab) =>
        'view' in tab
          ? { id: tab.id, kind: tab.view, title: tab.title, autoTitle: tab.autoTitle, color: tab.color, pinned: tab.pinned }
          : {
              id: tab.id,
              kind: 'terminal',
              tool: tab.tool,
              title: tab.title,
              autoTitle: tab.autoTitle,
              profile: tab.profile,
              cwdHint: tab.profile.kind === 'local' ? tab.profile.cwd : undefined,
              color: tab.color,
              pinned: tab.pinned,
              offerReconnect: true,
            },
      ),
      activeTabId,
    };
  };
  return { version: 1, root: serializeNode(root), activePaneId, tiling: tiling ?? undefined };
}

export function restoreWorkspace(
  layout: WorkspaceLayoutV1,
  options?: RestoreWorkspaceOptions,
): {
  root: PaneNode;
  tabs: RestoredTab[];
  activePaneId: string;
  activeId: string | null;
  tiling: NonNullable<WorkspaceLayoutV1['tiling']> | null;
} | undefined {
  if (!layout.root) return undefined;
  const tabs: RestoredTab[] = [];
  const restoreNode = (node: WorkspaceNode): PaneNode => {
    if (node.type === 'split') {
      return {
        id: node.id,
        type: 'split',
        direction: node.direction,
        ratio: clampRatio(node.ratio),
        children: [restoreNode(node.children[0]), restoreNode(node.children[1])],
      };
    }
    const terminalTabs = node.tabs.filter(
      (tab) => tab.kind === 'terminal' || tab.kind === 'monitor' || tab.kind === 'hosts',
    );
    for (const tab of terminalTabs) {
      if (tab.kind === 'monitor' || tab.kind === 'hosts') {
        // The workspace may be older than the name Muxus has for it now.
        const name = VIEW_TAB_TITLES[tab.kind];
        const renamed = tab.autoTitle !== undefined;
        tabs.push({
          id: tab.id,
          paneId: node.id,
          title: renamed ? tab.title : name,
          autoTitle: renamed ? name : undefined,
          view: tab.kind,
          color: tab.color,
          pinned: tab.pinned,
        });
        continue;
      }
      if (tab.kind !== 'terminal') continue;
      // Workspaces written before TERM became fixed may still carry an
      // override. Strip it at the restore boundary and persist the clean
      // profile on the next workspace save.
      const profile = stripLegacyTerm(tab.profile);
      tabs.push({
        id: tab.id,
        paneId: node.id,
        title: tab.title,
        autoTitle: tab.autoTitle,
        profile,
        tool: tab.tool,
        color: tab.color,
        pinned: tab.pinned,
        connectOnMount:
          profile.kind === 'local' || (options?.connectRemote === true && tab.offerReconnect),
      });
    }
    const activeTabId =
      terminalTabs.some((tab) => tab.id === node.activeTabId)
        ? (node.activeTabId ?? null)
        : (terminalTabs[0]?.id ?? null);
    return { id: node.id, type: 'pane', activeTabId };
  };
  const root = restoreNode(layout.root);
  const requestedPane = layout.activePaneId
    ? findPane(root, layout.activePaneId)
    : undefined;
  const activePane = requestedPane ?? firstPane(root);
  return {
    root,
    tabs,
    activePaneId: activePane.id,
    activeId: activePane.activeTabId,
    tiling: layout.tiling ?? null,
  };
}

function stripLegacyTerm(profile: SessionProfile): SessionProfile {
  if (!('term' in profile)) return profile;
  const { term: _term, ...clean } = profile;
  return clean as SessionProfile;
}

function clampRatio(ratio: number): number {
  return Math.min(0.9, Math.max(0.1, ratio));
}
