import { isKeptTarget, type SessionProfile, type WorkspaceLayoutV1 } from '@muxus/shared';
import { tabTitleHint } from '../tab-titles.js';
import type { TerminalTab } from './tabs.js';
import {
  findPane,
  firstPane,
  panesInOrder,
  placesPaneFirst,
  splitAxis,
  updatePane,
  type PaneDirection,
  type PaneLeaf,
  type PaneNode,
} from './workspace-layout.js';

export interface TabGroup {
  key: string;
  root: PaneNode;
  focused: string;
  tabsOnly: boolean;
}

export type GroupLayout = 'columns' | 'rows' | 'grid' | 'left' | 'right';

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

export function groupOf(groups: readonly TabGroup[], paneId: string) {
  return groups.find((group) => findPane(group.root, paneId));
}

export function groupMembers(group: TabGroup, tabs: readonly TerminalTab[]): TerminalTab[] {
  return orderedMembers(group, new Map(tabs.map((tab) => [tab.id, tab])));
}

function orderedMembers(group: TabGroup, byId: ReadonlyMap<string, TerminalTab>): TerminalTab[] {
  return panesInOrder(group.root)
    .flatMap(({ activeTabId }) => byId.get(activeTabId ?? '') ?? [])
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
}

export interface StripGroup {
  group: TabGroup;
  members: TerminalTab[];
  placement: 'single' | 'split' | 'background';
  expanded: boolean;
  color?: string;
}

/** Every group in the layout keeps its tabs out as focus moves between panes. */
export function groupsInStrip(
  groups: readonly TabGroup[],
  stage: PaneNode | null,
  tabs: readonly TerminalTab[],
  folded: ReadonlySet<string>,
): StripGroup[] {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const visible = new Set(stage && panesInOrder(stage).map((pane) => pane.id));
  return groups.map((group) => {
    const members = orderedMembers(group, byId);
    const onScreen = visible.has(group.key);
    return {
      group,
      members,
      placement: !onScreen ? 'background' : stage?.type === 'split' ? 'split' : 'single',
      expanded: onScreen && (members.length === 1 || !folded.has(group.key)),
      color: members.find((tab) => tab.color)?.color,
    };
  });
}

/** Include folded and background tabs in shortcut order. Keep duplicate numbers outside the clipped title. */
export function ungroupedStrip(groups: readonly StripGroup[]) {
  const tabs = groups.flatMap(({ members }) => members);
  const byTitle = new Map<string, string[]>();
  for (const tab of tabs) {
    const title = tabTitleHint(tab);
    const ids = byTitle.get(title);
    if (ids) ids.push(tab.id);
    else byTitle.set(title, [tab.id]);
  }
  const suffixes = new Map<string, number>();
  for (const ids of byTitle.values()) {
    if (ids.length > 1) ids.forEach((id, index) => suffixes.set(id, index + 1));
  }
  return { tabs, suffixes };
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

export function arrangeGroup(root: PaneNode, active: string, mode: GroupLayout): PaneNode {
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

export function previewSplit(root: PaneNode, paneId: string, direction: PaneDirection, leaf: PaneLeaf): PaneNode {
  return updatePane(root, paneId, (source) =>
    placesPaneFirst(direction)
      ? pair(leaf, source, splitAxis(direction))
      : pair(source, leaf, splitAxis(direction)),
  );
}

/** Keep the existing split geometry for surviving members, dropping empty branches. */
function project(root: PaneNode, ids: Set<string>, used: Set<string>): PaneNode | undefined {
  if (root.type === 'pane') return root.activeTabId && ids.has(root.activeTabId) ? root : undefined;
  const first = project(root.children[0], ids, used);
  const second = project(root.children[1], ids, used);
  if (!first || !second) return first ?? second;
  const id = used.has(root.id) ? nextId() : root.id;
  used.add(id);
  return first === root.children[0] && second === root.children[1] && id === root.id
    ? root
    : { ...root, id, children: [first, second] };
}

interface GroupOptions {
  previous?: readonly TabGroup[];
  stage?: PaneNode | null;
  activePaneId?: string;
  initialRoot?: PaneNode;
  focus?: WorkspaceLayoutV1['groupFocus'];
  split?: { source: string; direction: PaneDirection };
}

/** One leaf per tab. Switching groups never changes a tab's id or its mounted view. */
export function groupCanvas(tabs: TerminalTab[], activeId: string | null, options: GroupOptions = {}) {
  const { previous = [], initialRoot, focus, split } = options;
  // A session takes a new key once its server names it. A pane added to it follows.
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  tabs = tabs.map((tab) => {
    const source = tab.newPane && byId.get(tab.newPane.source);
    const group = source && !source.newPane ? groupKey(source) : tab.newPane?.group;
    return tab.newPane && group !== tab.newPane.group ? { ...tab, newPane: { ...tab.newPane, group: group! } } : tab;
  });
  const buckets = new Map<string, TerminalTab[]>();
  for (const tab of tabs) {
    const key = groupKey(tab);
    const list = buckets.get(key) ?? [];
    list.push(tab);
    buckets.set(key, list);
  }
  const groups: TabGroup[] = [];
  const reserved = new Map(initialRoot && panesInOrder(initialRoot).map((pane) => [pane.id, pane.activeTabId]));
  const byTab = new Map<string, string>();
  const used = new Set<string>();
  for (const [key, members] of buckets) {
    const ids = new Set(members.map((tab) => tab.id));
    const prior =
      previous.find((item) => item.key === key) ??
      previous.find((item) => ids.has(item.focused) && !buckets.has(item.key));
    const saved = focus?.find((item) => ids.has(item.tabId));
    const base = prior?.root ?? initialRoot;
    let root = base && project(base, ids, used);
    const previousFocus = prior && ids.has(prior.focused) ? prior.focused : undefined;
    const focused =
      activeId && ids.has(activeId)
        ? activeId
        : (saved?.tabId ?? previousFocus ?? (root && firstPane(root).activeTabId) ?? members[0]!.id);
    let tabsOnly = saved?.tabsOnly ?? prior?.tabsOnly ?? false;
    if (root) {
      for (const leaf of panesInOrder(root)) {
        used.add(leaf.id);
        byTab.set(leaf.activeTabId!, leaf.id);
      }
    }
    for (const tab of members) {
      if (byTab.has(tab.id)) continue;
      const occupied = reserved.has(tab.paneId) && reserved.get(tab.paneId) !== tab.id;
      const id = occupied || used.has(tab.paneId) || (!initialRoot && previous.length) ? nextId() : tab.paneId;
      used.add(id);
      byTab.set(tab.id, id);
      const leaf: PaneLeaf = { id, type: 'pane', activeTabId: tab.id };
      if (!root) {
        root = leaf;
        continue;
      }
      const source = byTab.get(split?.source ?? prior?.focused ?? '');
      if (split && source && findPane(root, source)) {
        root = previewSplit(root, source, split.direction, leaf);
        tabsOnly = false;
      } else {
        // Ordinary launches join the strip. A split is the explicit request for more space.
        root = pair(root, leaf, 'horizontal');
        tabsOnly = true;
      }
    }
    groups.push({ key, root: root!, focused, tabsOnly: members.length > 1 && tabsOnly });
  }
  if (previous.length) {
    const order = new Map(previous.map((group, index) => [group.key, index]));
    groups.sort((a, b) => (order.get(a.key) ?? groups.length) - (order.get(b.key) ?? groups.length));
  }
  if (focus) {
    const order = new Map(focus.map((item, index) => [item.tabId, item.order ?? index]));
    groups.sort((a, b) => (order.get(a.focused) ?? groups.length) - (order.get(b.focused) ?? groups.length));
  }
  const current = groups.find((group) => group.focused === activeId) ?? groups[0];
  let stage = options.stage ?? null;
  if (initialRoot) {
    // Restore the workspace split tree using one representative leaf per visible
    // group. Old workspaces have no hints, so keep all groups previously in view.
    const representatives = new Map<string, TabGroup>();
    for (const leaf of panesInOrder(initialRoot)) {
      if (!leaf.activeTabId) continue;
      const group = groups.find((item) => findPane(item.root, leaf.id));
      if (!group || representatives.has(group.key)) continue;
      if (focus && !focus.some((item) => item.visible && item.tabId === group.focused)) continue;
      representatives.set(group.key, group);
    }
    const ids = new Set([...representatives.values()].map((item) => item.focused));
    const tree = project(initialRoot, ids, used);
    const toSlots = (node: PaneNode): PaneNode => {
      if (node.type === 'pane') return slot(groups.find((item) => item.focused === node.activeTabId)!);
      return { ...node, children: [toSlots(node.children[0]), toSlots(node.children[1])] };
    };
    stage = tree ? toSlots(tree) : null;
  }
  // An attaching session can replace a temporary identity with its server id.
  for (const old of previous) {
    if (!stage || groups.some((item) => item.key === old.key)) continue;
    const successor = groups.find((item) => item.focused === old.focused);
    if (successor && !findPane(stage, successor.key)) stage = updatePane(stage, old.key, () => slot(successor));
  }
  stage = stage ? (project(stage, new Set(groups.map((group) => group.key)), new Set()) ?? null) : null;
  if (current && (!stage || !findPane(stage, current.key))) {
    const origin = previous.find((item) => item.focused === split?.source);
    const active = options.activePaneId && groupOf(previous, options.activePaneId);
    if (origin && stage && findPane(stage, origin.key)) {
      stage = previewSplit(stage, origin.key, split!.direction, slot(current));
    } else if (active && stage && findPane(stage, active.key)) {
      stage = updatePane(stage, active.key, () => slot(current));
    } else stage = slot(current);
  }
  const root: PaneNode = stage ? composeGroups(groups, stage) : { type: 'pane', id: nextId(), activeTabId: null };
  const activePaneId = byTab.get(current?.focused ?? '') ?? firstPane(root).id;
  return {
    groups,
    stage,
    root,
    activeId: current?.focused ?? null,
    activePaneId,
    zoomedPaneId: stage?.type === 'pane' && current?.tabsOnly ? activePaneId : null,
    tiling: null,
    tabs: tabs.map((tab) => {
      const paneId = byTab.get(tab.id)!;
      return tab.paneId === paneId ? tab : { ...tab, paneId };
    }),
  };
}

export function workspaceGroupFocus(
  groups: readonly TabGroup[],
  stage: PaneNode | null,
): WorkspaceLayoutV1['groupFocus'] {
  return groups.map(({ key, focused, tabsOnly }, order) => ({
    tabId: focused,
    tabsOnly,
    order,
    visible: !!stage && !!findPane(stage, key),
  }));
}

/**
 * Independent strips have no background groups. Keep the panes that were on
 * screen and fold the remaining tabs into an existing strip.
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
    stage: null,
    root,
    activePaneId,
    zoomedPaneId: null,
    tabs: tabs.map((tab) =>
      visible.has(tab.paneId) ? tab : { ...tab, paneId: owner.get(groupKey(tab)) ?? activePaneId },
    ),
  };
}

/** A balanced envelope keeps every group's tree in the existing workspace format. */
export function slot(group: TabGroup): PaneLeaf {
  return { type: 'pane', id: group.key, activeTabId: group.key };
}

/** The outer tree positions targets. Each target supplies its own inner tree. */
export function composeGroups(groups: readonly TabGroup[], stage: PaneNode, full = false): PaneNode {
  const expand = (node: PaneNode): PaneNode => {
    if (node.type === 'split') return { ...node, children: [expand(node.children[0]), expand(node.children[1])] };
    const group = groups.find((item) => item.key === node.id)!;
    if (!full && stage.type === 'split' && group.tabsOnly) {
      return panesInOrder(group.root).find((leaf) => leaf.activeTabId === group.focused)!;
    }
    return group.root;
  };
  return expand(stage);
}

export function workspaceRoot(groups: readonly TabGroup[], fallback: PaneNode, stage?: PaneNode | null): PaneNode {
  const roots = stage
    ? [
        composeGroups(groups, stage, true),
        ...groups.filter((item) => !findPane(stage, item.key)).map((item) => item.root),
      ]
    : groups.map((item) => item.root);
  const join = (start: number, end: number): PaneNode => {
    if (end - start === 1) return roots[start]!;
    const mid = Math.floor((start + end) / 2);
    return pair(join(start, mid), join(mid, end), 'horizontal', 0.5, 'groups-' + start + '-' + end);
  };
  return roots.length ? join(0, roots.length) : fallback;
}
