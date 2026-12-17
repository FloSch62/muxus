import { isKeptTarget, type SessionProfile, type WorkspaceLayoutV1 } from '@muxus/shared';
import type { TerminalTab } from './tabs.js';
import {
  KEPT_SPLIT,
  edgeShare,
  findPane,
  firstPane,
  panesInOrder,
  placesPaneFirst,
  splitAxis,
  updatePane,
  type PaneDirection,
  type PaneLeaf,
  type PaneNode,
  type SplitNode,
} from './workspace-layout.js';

/**
 * One tab of the shared strip and the pane that shows it. The list holds every
 * open tab in the strip's order, and the stage holds the slots of the tabs on
 * screen. `key` and `focused` are both the tab's id; they differ only while a
 * tab takes over the pane of the one it replaces.
 */
export interface TabGroup {
  /** The id of the tab's slot on the stage. */
  key: string;
  root: PaneLeaf;
  /** The tab the pane shows. */
  focused: string;
}

export type GroupLayout = 'columns' | 'rows' | 'grid' | 'left' | 'right';

/**
 * A side of the window that stays in view while the one strip changes what the
 * other side shows. Its tabs are out of the strip and out of every split: they
 * share one pane, which shows them one at a time.
 */
export interface KeptSide {
  /** The pane of this side, and the tab it shows. */
  pane: PaneLeaf;
  /** Its tabs, in the order of its own row of tabs. */
  ids: string[];
  side: 'left' | 'right';
  /** Its share of the canvas's width. */
  share: number;
  /** The tab of the strip that was in focus before this side took the focus. */
  beside: string | null;
}

export { KEPT_SPLIT };

export function keptShare(share: number): number {
  return Math.max(0.1, Math.min(0.9, share));
}

/** The whole canvas: the kept side beside what the strip shows. */
export function keptFrame(kept: KeptSide, rest: PaneNode): SplitNode {
  const first = kept.side === 'left';
  return {
    type: 'split',
    id: KEPT_SPLIT,
    direction: 'horizontal',
    ratio: first ? kept.share : 1 - kept.share,
    children: first ? [kept.pane, rest] : [rest, kept.pane],
  };
}

/** What the strip shows: the canvas without the side kept in view. */
export function besideKept(root: PaneNode, kept: KeptSide | null | undefined): PaneNode {
  if (!kept || root.type !== 'split' || root.id !== KEPT_SPLIT) return root;
  return root.children.find((child) => child.id !== kept.pane.id) ?? root;
}

/** The tabs of the kept side in the order it shows them, pinned ones first. */
export function tabsOfKept(kept: KeptSide | null | undefined, tabs: readonly TerminalTab[]): TerminalTab[] {
  if (!kept) return [];
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  return kept.ids.flatMap((id) => byId.get(id) ?? []).sort(pinnedFirst);
}

/** A saved profile is its own destination even if its display name or address changes. */
export function targetKey(profile: SessionProfile): string {
  if (profile.kind === 'local') return 'local';
  if (profile.profileId) return 'profile:' + profile.profileId;
  if (profile.kind === 'ssh') {
    return JSON.stringify([
      'ssh',
      profile.target,
      profile.user,
      profile.port,
      profile.useConfig !== false,
      profile.proxyJump,
    ]);
  }
  if (profile.kind === 'serial') return 'serial:' + profile.path;
  if (profile.kind === 'web') return 'web:' + profile.url;
  return JSON.stringify([profile.kind, profile.host, profile.port]);
}

export function keptSession(profile: SessionProfile | null) {
  const env = profile?.kind === 'local' || profile?.kind === 'ssh' ? profile.environment : undefined;
  return isKeptTarget(env) ? env : undefined;
}

export function groupKey(tab: TerminalTab): string {
  // A pane that still asks what to show belongs to the group it was added to.
  if (tab.newPane) return tab.newPane.group;
  if (!tab.profile) return 'view:' + tab.id;
  const host = targetKey(tab.profile);
  const kept = keptSession(tab.profile);
  if (!kept) return host;
  // A new session only learns its permanent id when the server attaches it.
  return JSON.stringify([host, kept.kind, kept.session ?? (kept.startNew ? tab.id : (kept.name ?? tab.id))]);
}

/** The entry of the tab a pane shows. */
export function groupOf(groups: readonly TabGroup[], paneId: string) {
  return groups.find((group) => group.root.id === paneId);
}

/** The tabs of the same host, or of the same Rex or tmux session, as `tab`. */
export function groupMates(tab: TerminalTab, tabs: readonly TerminalTab[]): TerminalTab[] {
  const key = groupKey(tab);
  return tabs.filter((other) => groupKey(other) === key);
}

/** The strip order is independent of the split tree, including for hidden tabs. */
function stripOrder(groups: readonly TabGroup[], tabs: readonly TerminalTab[]): TerminalTab[] {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  return groups.flatMap((group) => byId.get(group.focused) ?? []);
}

const pinnedFirst = (a: TerminalTab, b: TerminalTab) => Number(!!b.pinned) - Number(!!a.pinned);

/** Project the free strip order into groups without changing the order we return to when headers are hidden. */
function hostBuckets(groups: readonly TabGroup[], tabs: readonly TerminalTab[]): Map<string, TerminalTab[]> {
  const buckets = Map.groupBy(stripOrder(groups, tabs), groupKey);
  for (const list of buckets.values()) list.sort(pinnedFirst);
  return buckets;
}

/** Every tab of the shared strip, in the order the strip shows them. */
export function tabsInStrip(groups: readonly TabGroup[], tabs: readonly TerminalTab[], headers = false): TerminalTab[] {
  return headers ? [...hostBuckets(groups, tabs).values()].flat() : stripOrder(groups, tabs).sort(pinnedFirst);
}

/** Move a tab freely in the flat strip. Under headers a move across hosts moves the whole group. */
export function reorderStrip(
  groups: TabGroup[],
  tabs: readonly TerminalTab[],
  headers: boolean,
  tab: TerminalTab,
  target: TerminalTab,
  edge: 'before' | 'after',
): TabGroup[] {
  const key = groupKey(tab);
  const across = headers && key !== groupKey(target);
  if (!across && !!tab.pinned !== !!target.pinned) return groups;
  const byId = new Map(groups.map((group) => [group.key, group]));
  const move = <T>(items: T[], from: T, to: T) => {
    const rest = items.filter((item) => item !== from);
    rest.splice(rest.indexOf(to) + Number(edge === 'after'), 0, from);
    return rest;
  };
  let ordered: TerminalTab[];
  if (!headers) {
    ordered = move(tabsInStrip(groups, tabs), tab, target);
  } else {
    const buckets = hostBuckets(groups, tabs);
    const members = buckets.get(key)!;
    if (across) {
      // Only collect the group being moved. Other groups may have interleaved
      // tabs in the flat strip, and even a no-op drop should leave them alone.
      const keys = [...buckets.keys()];
      const moved = move(keys, key, groupKey(target));
      const index = moved.indexOf(key);
      if (keys[index] === key) return groups;
      const next = moved[index + 1];
      ordered = stripOrder(groups, tabs).filter((item) => groupKey(item) !== key);
      const at = next ? ordered.findIndex((item) => groupKey(item) === next) : ordered.length;
      ordered.splice(at, 0, ...members);
    } else {
      // Reassign only this group's slots, preserving intervening tabs in the flat view.
      const sorted = move(members, tab, target);
      let next = 0;
      ordered = stripOrder(groups, tabs).map((item) => groupKey(item) === key ? sorted[next++]! : item);
    }
  }
  const result = ordered.map((item) => byId.get(item.id)!);
  return result.every((item, index) => item === groups[index]) ? groups : result;
}

/** The tabs of one host, or of one Rex or tmux session, as the strip names them together. */
export interface StripGroup {
  key: string;
  members: TerminalTab[];
  /** The tab that stands for the group: the one in focus, else one on screen, else its first. */
  front: TerminalTab;
  /** Whether its panes are all that is on screen, share it with others, or are out of sight. */
  placement: 'single' | 'split' | 'background';
  expanded: boolean;
  color?: string;
}

export function groupsInStrip(
  groups: readonly TabGroup[],
  stage: PaneNode | null,
  tabs: readonly TerminalTab[],
  expansion: ReadonlyMap<string, boolean>,
  activeId: string | null,
  labels?: ReadonlyMap<string, TabLabel>,
): StripGroup[] {
  const shown = new Set(stage && panesInOrder(stage).map((pane) => pane.id));
  return [...hostBuckets(groups, tabs)].map(([key, members]) => {
    const onScreen = members.filter((tab) => shown.has(tab.id));
    const tiled = members.find((tab) => labels?.get(tab.id)?.tile);
    return {
      key,
      members,
      front: members.find((tab) => tab.id === activeId) ?? onScreen[0] ?? tiled ?? members[0]!,
      placement: !onScreen.length ? 'background' : onScreen.length === shown.size ? 'single' : 'split',
      expanded: members.length === 1 ? onScreen.length > 0 : (expansion.get(key) ?? (onScreen.length > 0 || !!tiled)),
      color: members.find((tab) => tab.color)?.color,
    };
  });
}

/** On a placement, gather the split in reading order at its destination.
 * Ordinary tab reordering, resizing and switching views never run this. */
export function gatherTabs(groups: TabGroup[], layout: SplitNode, moving?: string): TabGroup[] {
  const members = panesInOrder(layout).map((pane) => pane.id);
  const byId = new Map(groups.map((group) => [group.key, group]));
  const ids = new Set(members);
  const result: TabGroup[] = [];
  let placed = false;
  for (const group of groups) {
    if (!ids.has(group.key)) result.push(group);
    else if (!placed && group.key !== moving) {
      result.push(...members.map((id) => byId.get(id)!));
      placed = true;
    }
  }
  return result.every((group, i) => group === groups[i]) ? groups : result;
}

/** Each tab belongs to at most one split, independently of its connection. */
export function layoutOf(layouts: readonly SplitNode[], id: string) {
  return layouts.find((root) => findPane(root, id));
}

/** Replace the edited layout and take moved tabs out of any other layout.
 * The last remaining tab in a split becomes a standalone tab automatically. */
export function editLayouts(layouts: readonly SplitNode[], next: PaneNode, previous?: PaneNode | null): SplitNode[] {
  const members = new Set(panesInOrder(next).map((pane) => pane.id));
  const result: SplitNode[] = [];
  for (const root of layouts) {
    if (root === previous) {
      if (next.type === 'split') result.push(next);
      continue;
    }
    const others = new Set(panesInOrder(root).map((pane) => pane.id).filter((id) => !members.has(id)));
    const remaining = keepPanes(root, others);
    if (remaining?.type === 'split') result.push(remaining);
  }
  if (next.type === 'split' && !result.includes(next)) result.push(next);
  return result;
}

export interface TabLabel {
  /** The keyboard shortcut follows strip order. */
  number: number;
  tile?: { root: SplitNode; index: number; members: string[]; visible: boolean };
  joinedLeft: boolean;
  joinedRight: boolean;
}

/** One diagram per layout, with the corresponding pane highlighted on each tab. */
export function tabLabels(ordered: readonly TerminalTab[], layouts: readonly SplitNode[], stage: PaneNode | null) {
  const tiles = new Map<string, NonNullable<TabLabel['tile']>>();
  layouts.forEach((root, index) => {
    const members = panesInOrder(root).map((pane) => pane.id);
    const tile = { root, index, members, visible: root === stage };
    for (const id of members) tiles.set(id, tile);
  });
  const labels = new Map<string, TabLabel>();
  ordered.forEach((tab, index) => {
    const tile = tiles.get(tab.id);
    const joined = (other?: TerminalTab) => !!tile && !!other && tiles.get(other.id) === tile;
    labels.set(tab.id, {
      number: index + 1,
      tile,
      joinedLeft: joined(ordered[index - 1]),
      joinedRight: joined(ordered[index + 1]),
    });
  });
  return labels;
}

let sequence = 0;
const nextId = () => 'layout-' + Date.now().toString(36) + '-' + sequence++;

function pair(
  a: PaneNode,
  b: PaneNode,
  direction: 'horizontal' | 'vertical',
  ratio = 0.5,
  id = nextId(),
): PaneNode {
  return { type: 'split', children: [a, b], direction, ratio, id };
}

/** The same panes in one of the ready-made layouts. `active` takes the main place where there is one. */
export function arrangePanes(root: PaneNode, active: string, mode: GroupLayout): PaneNode {
  const leaves = panesInOrder(root);
  if (leaves.length < 2) return root;
  function build(nodes: PaneNode[], axis: 'horizontal' | 'vertical'): PaneNode {
    if (nodes.length === 1) return nodes[0]!;
    const mid = Math.ceil(nodes.length / 2);
    const next = mode === 'grid' ? (axis === 'horizontal' ? 'vertical' : 'horizontal') : axis;
    return pair(build(nodes.slice(0, mid), next), build(nodes.slice(mid), next), axis, mid / nodes.length);
  }
  if (mode === 'left' || mode === 'right') {
    const main = findPane(root, active) ?? firstPane(root);
    const stack = build(
      leaves.filter((leaf) => leaf.id !== main.id),
      'vertical',
    );
    return mode === 'left' ? pair(main, stack, 'horizontal', 0.56) : pair(stack, main, 'horizontal', 0.44);
  }
  return build(leaves, mode === 'rows' ? 'vertical' : 'horizontal');
}

export function previewSplit(root: PaneNode, paneId: string, direction: PaneDirection, leaf: PaneNode): PaneNode {
  return updatePane(root, paneId, (source) =>
    placesPaneFirst(direction)
      ? pair(leaf, source, splitAxis(direction))
      : pair(source, leaf, splitAxis(direction)),
  );
}

/** A pane along a whole side of what is on screen. It takes the room of one more column or row. */
export function edgeSplit(root: PaneNode, direction: PaneDirection, leaf: PaneNode): PaneNode {
  const share = edgeShare(root, direction);
  return placesPaneFirst(direction)
    ? pair(leaf, root, splitAxis(direction), share)
    : pair(root, leaf, splitAxis(direction), 1 - share);
}

/**
 * The panes of these tabs, with the split geometry they have. Branches left
 * empty are dropped. `used` renames a split whose id is taken.
 */
export function keepPanes(root: PaneNode, ids: ReadonlySet<string>, used = new Set<string>()): PaneNode | undefined {
  if (root.type === 'pane') return root.activeTabId && ids.has(root.activeTabId) ? root : undefined;
  const first = keepPanes(root.children[0], ids, used);
  const second = keepPanes(root.children[1], ids, used);
  if (!first || !second) return first ?? second;
  const id = used.has(root.id) ? nextId() : root.id;
  used.add(id);
  return first === root.children[0] && second === root.children[1] && id === root.id
    ? root
    : { ...root, id, children: [first, second] };
}

export interface GroupOptions {
  previous?: readonly TabGroup[];
  layouts?: readonly SplitNode[];
  initialRoot?: PaneNode;
  focus?: WorkspaceLayoutV1['groupFocus'];
  split?: { source: string; direction: PaneDirection };
  /** A pane fills the canvas for now. It stays so when a new tab takes that pane. */
  zoomed?: boolean;
}

/**
 * Only an explicit split or placement joins a layout. A new tab opens on its
 * own, leaving the other layouts intact until one of their tabs is selected.
 */
export function groupCanvas(tabs: TerminalTab[], activeId: string | null, options: GroupOptions = {}) {
  const { previous = [], initialRoot, focus, split } = options;
  // A session takes a new key once its server names it. A pane added to it follows.
  const given = new Map(tabs.map((tab) => [tab.id, tab]));
  tabs = tabs.map((tab) => {
    const source = tab.newPane && given.get(tab.newPane.source);
    const group = source && !source.newPane ? groupKey(source) : tab.newPane?.group;
    return tab.newPane && group !== tab.newPane.group ? { ...tab, newPane: { ...tab.newPane, group: group! } } : tab;
  });
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));

  // Panes that exist keep their ids, so that no mounted view is torn down.
  const prior = new Map(previous.map((group) => [group.focused, group]));
  const saved = new Map<string, PaneLeaf>();
  const reserved = new Map<string, string | null>();
  for (const leaf of initialRoot ? panesInOrder(initialRoot) : []) {
    reserved.set(leaf.id, leaf.activeTabId);
    if (leaf.activeTabId) saved.set(leaf.activeTabId, leaf);
  }
  const used = new Set<string>();
  const leaves = new Map<string, PaneLeaf>();
  for (const tab of tabs) {
    const leaf = prior.get(tab.id)?.root ?? saved.get(tab.id);
    if (!leaf || used.has(leaf.id)) continue;
    used.add(leaf.id);
    leaves.set(tab.id, leaf);
  }
  for (const tab of tabs) {
    if (leaves.has(tab.id)) continue;
    const occupied = reserved.has(tab.paneId) && reserved.get(tab.paneId) !== tab.id;
    const id = occupied || used.has(tab.paneId) || (!initialRoot && previous.length) ? nextId() : tab.paneId;
    used.add(id);
    leaves.set(tab.id, { id, type: 'pane', activeTabId: tab.id });
  }

  // New standalone tabs append without cutting into an existing split.
  const order = previous.flatMap((group) => byId.get(group.focused) ?? []);
  order.push(...tabs.filter((tab) => !prior.has(tab.id)));
  // A workspace saved before every tab had a pane of its own names one tab per
  // host: the host's other tabs take its place in the order, and were in view
  // with it unless it showed them one at a time.
  const savedHost = (tab: TerminalTab) => {
    const key = groupKey(tab);
    return focus?.find((item) => {
      const other = byId.get(item.tabId);
      return !!other && groupKey(other) === key;
    });
  };
  if (focus) {
    const at = new Map(focus.map((item, index) => [item.tabId, item.order ?? index]));
    const rank = (tab: TerminalTab) => {
      const host = at.has(tab.id) ? undefined : savedHost(tab);
      return at.get(tab.id) ?? (host && at.get(host.tabId)) ?? order.length;
    };
    order.sort((a, b) => rank(a) - rank(b));
  }
  const groups: TabGroup[] = order.map((tab) => ({ key: tab.id, root: leaves.get(tab.id)!, focused: tab.id }));
  const current = groups.find((group) => group.focused === activeId) ?? groups[0];

  const openIds = new Set(byId.keys());
  let layouts: SplitNode[] = [];
  if (initialRoot) {
    // Older workspaces stored a single visible layout. A workspace created
    // with independent strips has one visible tab per pane.
    const visible = new Set(tabs.filter((tab) => {
      if (!saved.has(tab.id)) return false;
      if (!focus) return true;
      const own = focus.find((item) => item.tabId === tab.id);
      if (own) return !!own.visible;
      const host = savedHost(tab);
      return !!host?.visible && !host.tabsOnly;
    }).map((tab) => tab.id));
    const envelope = focus && isLayoutBoundary(initialRoot);
    for (const tree of envelope ? workspaceLayouts(initialRoot) : [initialRoot]) {
      const kept = keepPanes(tree, envelope ? openIds : visible, used);
      if (kept?.type === 'split') layouts.push(toSlots(kept));
    }
  } else {
    // Replacing a chooser preserves the position it has now, including moves
    // made since it was opened. Closing a tab only removes its own leaf.
    const replacements = previous.filter((item) => item.key !== item.focused);
    for (const layout of options.layouts ?? []) {
      let tree: PaneNode = layout;
      for (const item of replacements) tree = updatePane(tree, item.key, () => slot(item));
      const kept = keepPanes(tree, openIds);
      if (kept?.type === 'split') layouts.push(kept);
    }
  }
  if (current && split && openIds.has(split.source) && current.key !== split.source) {
    const old = layoutOf(layouts, split.source);
    const origin = old ?? slot(groups.find((item) => item.key === split.source)!);
    const joined = previewSplit(origin, split.source, split.direction, slot(current));
    layouts = editLayouts(layouts, joined, old);
  }
  const stage = current ? layoutOf(layouts, current.key) ?? slot(current) : null;
  const root: PaneNode = stage ? composeGroups(groups, stage) : { type: 'pane', id: nextId(), activeTabId: null };
  const activePaneId = current?.root.id ?? firstPane(root).id;
  // The split tree is read in screen order. Restore the original tab list
  // too, so duplicate names and session colours survive moving panes.
  if (focus) {
    const restored = focus.flatMap(({ tabId }) => byId.get(tabId) ?? []);
    if (restored.length === tabs.length && new Set(restored).size === tabs.length) tabs = restored;
  }
  return {
    groups: split && stage?.type === 'split' ? gatherTabs(groups, stage, activeId ?? undefined) : groups,
    layouts,
    stage,
    root,
    activeId: current?.focused ?? null,
    activePaneId,
    zoomedPaneId: options.zoomed && stage?.type === 'split' ? activePaneId : null,
    tiling: null,
    tabs: tabs.map((tab) => {
      const paneId = leaves.get(tab.id)!.id;
      return tab.paneId === paneId ? tab : { ...tab, paneId };
    }),
  };
}

export function workspaceGroupFocus(
  groups: readonly TabGroup[],
  stage: PaneNode | null,
  tabs?: readonly TerminalTab[],
): WorkspaceLayoutV1['groupFocus'] {
  // List entries in creation order. The explicit order is the user's strip
  // order, which can differ from both creation order and screen position.
  const positions = new Map(groups.map(({ focused }, index) => [focused, index]));
  const ids = tabs ? tabs.map((tab) => tab.id) : [...positions.keys()];
  return ids.map((tabId) => ({
    tabId,
    tabsOnly: false,
    order: positions.get(tabId),
    visible: !!stage && !!findPane(stage, tabId),
  }));
}

/**
 * With independent strips, no tab is out of sight without a pane. Keep the
 * panes that were on screen and fold the remaining tabs into an existing strip.
 */
export function independentStrips(
  canvas: Pick<ReturnType<typeof groupCanvas>, 'root' | 'tabs' | 'activePaneId' | 'zoomedPaneId'>,
) {
  const { activePaneId, tabs, zoomedPaneId } = canvas;
  const root = (zoomedPaneId && findPane(canvas.root, zoomedPaneId)) || canvas.root;
  const visible = new Set(panesInOrder(root).map((pane) => pane.id));
  const owner = new Map(tabs.filter((tab) => visible.has(tab.paneId)).map((tab) => [groupKey(tab), tab.paneId]));
  return {
    groups: null,
    layouts: [],
    stage: null,
    root,
    activePaneId,
    zoomedPaneId: null,
    tabs: tabs.map((tab) =>
      visible.has(tab.paneId) ? tab : { ...tab, paneId: owner.get(groupKey(tab)) ?? activePaneId },
    ),
  };
}

/** The place on the stage of a tab's pane. */
export function slot(group: TabGroup): PaneLeaf {
  return { type: 'pane', id: group.focused, activeTabId: group.focused };
}

/** The panes on screen: the stage, with each slot filled by the pane of its tab. */
export function composeGroups(groups: readonly TabGroup[], stage: PaneNode): PaneNode {
  const panes = new Map(groups.map((group) => [group.key, group.root]));
  const expand = (node: PaneNode): PaneNode =>
    node.type === 'split'
      ? { ...node, children: [expand(node.children[0]), expand(node.children[1])] }
      : panes.get(node.id)!;
  return expand(stage);
}

/** Turn a tree of pane ids into the tab ids used in a shared layout. */
export function toSlots(node: SplitNode): SplitNode;
export function toSlots(node: PaneNode): PaneNode;
export function toSlots(node: PaneNode): PaneNode {
  return node.type === 'pane'
    ? { type: 'pane', id: node.activeTabId!, activeTabId: node.activeTabId }
    : { ...node, children: [toSlots(node.children[0]), toSlots(node.children[1])] };
}

// The workspace format has a single root. Give the branches that combine
// independent layouts their own id namespace so they never become real splits.
const boundaryPrefix = 'tab-layouts-';
const isLayoutBoundary = (node: PaneNode) => node.type === 'split' && node.id.startsWith(boundaryPrefix);

function workspaceLayouts(node: PaneNode): PaneNode[] {
  return node.type === 'split' && isLayoutBoundary(node) ? node.children.flatMap(workspaceLayouts) : [node];
}

export function workspaceRoot(
  groups: readonly TabGroup[],
  fallback: PaneNode,
  stage?: PaneNode | null,
  layouts: readonly SplitNode[] = stage?.type === 'split' ? [stage] : [],
  kept?: KeptSide | null,
): PaneNode {
  const tiled = new Set(layouts.flatMap((layout) => panesInOrder(layout).map((leaf) => leaf.id)));
  const roots: PaneNode[] = [
    // The pane of the kept side holds all its tabs. A version that does not know it opens them as tabs.
    ...(kept ? [kept.pane] : []),
    ...layouts.map((layout) => composeGroups(groups, layout)),
    ...groups.filter((item) => !tiled.has(item.key)).map((item) => item.root),
  ];
  const join = (start: number, end: number): PaneNode => {
    if (end - start === 1) return roots[start]!;
    const mid = Math.floor((start + end) / 2);
    return pair(join(start, mid), join(mid, end), 'horizontal', 0.5, boundaryPrefix + start + '-' + end);
  };
  return roots.length ? join(0, roots.length) : fallback;
}
