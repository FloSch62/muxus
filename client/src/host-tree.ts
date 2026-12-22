import type { SavedHostProfile, SshHostEntry } from '@muxus/shared';
import {
  knownHostGroups,
  managedHostKey,
  sortManagedHosts,
  type ManagedHost,
  type ManagedHostGroup,
} from './managed-hosts.js';
import type { SessionNode } from './sidebar-sessions.js';

/**
 * Folders are not a separate record type: a host's Muxus group string *is* its
 * folder path, with `/` between levels. Nesting therefore needs no schema
 * change, no new endpoint, and no migration — `Production/EU/Edge` is just a
 * group name that this module knows how to read as three levels.
 */
export const FOLDER_SEPARATOR = '/';

/** Deeper than this and the path stops being a useful organizational tool. */
export const MAX_FOLDER_DEPTH = 8;

/** Mirrors the server's `group` cap so the UI can refuse before the round trip. */
export const MAX_GROUP_PATH = 300;

/** How far rows keep indenting; deeper folders render at this level. */
export const MAX_INDENT_DEPTH = 5;

/** Stands in for "no parent" when keying the top level's manual order. */
export const TREE_ROOT_KEY = 'root';

/** The hosts that are in no folder, where they are listed as one run without a heading. */
export const UNFILED_KEY = 'file:unfiled';

/**
 * The WSL distributions nobody has placed yet: found on this computer, and
 * listed first, above the folders, until one is moved somewhere.
 */
export const UNPLACED_KEY = 'file:unplaced';

/** A distribution that was neither filed in a folder nor given a place among the hosts. */
function isUnplaced(host: ManagedHost): boolean {
  return host.kind === 'wsl' && !host.entry.metadata.group && host.entry.metadata.sortOrder === undefined;
}

export interface FolderNode {
  kind: 'folder';
  /** `folder:production/eu` — lowercased, so casing edits keep their identity. */
  key: string;
  /** Canonical display path, e.g. `Production/EU`. */
  path: string;
  /** Last segment only. */
  label: string;
  depth: number;
  parentKey?: string;
  children: TreeNode[];
  descendantHostCount: number;
  /** No host anywhere below — the folder exists only because prefs remember it. */
  empty: boolean;
}

export interface HostNode {
  kind: 'host';
  key: string;
  host: ManagedHost;
  depth: number;
  parentKey: string;
}

/**
 * A group that came from an ssh_config file rather than a Muxus group. These
 * stay flat and read-only: their membership is decided by the config file, not
 * by anything the user can drag.
 */
export interface FileGroupNode {
  kind: 'file';
  key: string;
  label: string;
  tooltip?: string;
  depth: 0;
  children: HostNode[];
  descendantHostCount: number;
  /**
   * Listed without a row of its own: its hosts follow what is above them
   * directly, at the top level. Only a folder somebody made is a heading.
   */
  headless?: boolean;
}

export type TreeNode = FolderNode | HostNode | FileGroupNode;
export type ContainerNode = FolderNode | FileGroupNode;

export interface HostTree {
  /** The distributions not placed yet, the custom folders, then the hosts that are in none. */
  roots: ContainerNode[];
  foldersByKey: Map<string, FolderNode>;
  /** Every host in the tree, in render order. */
  hosts: ManagedHost[];
}

/**
 * Split a stored group string into folder segments. Leading, trailing and
 * doubled separators collapse, and each segment is trimmed — normalization
 * happens on read so no stored value ever has to be rewritten.
 */
export function folderSegments(group: string | null | undefined): string[] {
  if (!group) return [];
  return group
    .split(FOLDER_SEPARATOR)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/** The canonical stored form of a group string; '' means "no folder". */
export function normalizeGroupPath(group: string | null | undefined): string {
  return folderSegments(group).join(FOLDER_SEPARATOR);
}

/** A folder name is a single segment, so the separator can never appear in one. */
export function sanitizeFolderName(name: string): string {
  return name.split(FOLDER_SEPARATOR).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Identity of a folder, case-insensitive per segment — the same rule the flat
 * groups already used, applied at every level.
 */
export function folderKey(path: string): string {
  return `folder:${folderSegments(path)
    .map((segment) => segment.toLocaleLowerCase())
    .join(FOLDER_SEPARATOR)}`;
}

export function folderPath(segments: readonly string[]): string {
  return segments.join(FOLDER_SEPARATOR);
}

/** '' for a top-level folder. */
export function folderParentPath(path: string): string {
  const segments = folderSegments(path);
  return folderPath(segments.slice(0, -1));
}

export function folderLabel(path: string): string {
  const segments = folderSegments(path);
  return segments[segments.length - 1] ?? '';
}

export function folderDepth(path: string): number {
  return folderSegments(path).length;
}

/**
 * Segment-aware ancestry. `Production` is not inside `Prod` — comparing the raw
 * strings with startsWith would say otherwise and quietly move the wrong hosts.
 */
export function isDescendantPath(candidate: string, ancestor: string): boolean {
  const parent = folderSegments(ancestor);
  const child = folderSegments(candidate);
  if (parent.length === 0 || child.length <= parent.length) return false;
  return parent.every(
    (segment, index) => segment.toLocaleLowerCase() === child[index]?.toLocaleLowerCase(),
  );
}

export function isSamePath(a: string, b: string): boolean {
  return folderKey(a) === folderKey(b);
}

/** The path `hostPath` ends up at when the folder `from` is renamed to `to`. */
export function renameFolderPath(hostPath: string, from: string, to: string): string | undefined {
  if (isSamePath(hostPath, from)) return normalizeGroupPath(to);
  if (!isDescendantPath(hostPath, from)) return undefined;
  const tail = folderSegments(hostPath).slice(folderDepth(from));
  return folderPath([...folderSegments(to), ...tail]);
}

/** Re-parenting a folder is a rename to `<newParent>/<its own name>`. */
export function moveFolderPath(path: string, newParentPath: string): string {
  return folderPath([...folderSegments(newParentPath), folderLabel(path)]);
}

/** Every ancestor of a path, outermost first, excluding the path itself. */
export function ancestorPaths(path: string): string[] {
  const segments = folderSegments(path);
  return segments.slice(0, -1).map((_segment, index) => folderPath(segments.slice(0, index + 1)));
}

/**
 * Re-parent the flat groups `groupManagedHosts` produced into a folder tree.
 *
 * Only `custom` groups nest; ssh_config file groups keep their existing flat,
 * read-only shape and are pinned below every folder. Intermediate folders are
 * synthesized, so a lone `A/B/C` still yields navigable `A` and `A/B` levels.
 */
export function buildHostTree(
  groups: readonly ManagedHostGroup[],
  options: {
    knownFolders?: readonly string[];
    /** Manual sibling order for a parent, innermost-first by folder key. */
    folderOrder?: (parentKey: string) => readonly string[] | undefined;
    /**
     * How the hosts that are in no folder are listed. `merged` is what the
     * lists show: one run in the hosts' own order, with no heading, whichever
     * ssh_config file a host comes from, and before the folders the WSL
     * distributions nobody has placed yet. `separate` keeps one group per file,
     * for whatever has to tell the files apart.
     */
    fileGroups?: 'merged' | 'separate';
  } = {},
): HostTree {
  const foldersByKey = new Map<string, FolderNode>();
  const rootFolders: FolderNode[] = [];

  /** Create the folder and every missing ancestor; first writer fixes casing. */
  const ensureFolder = (path: string): FolderNode | undefined => {
    const segments = folderSegments(path);
    if (segments.length === 0) return undefined;
    let parent: FolderNode | undefined;
    for (let depth = 0; depth < segments.length; depth++) {
      const currentPath = folderPath(segments.slice(0, depth + 1));
      const key = folderKey(currentPath);
      let node = foldersByKey.get(key);
      if (!node) {
        node = {
          kind: 'folder',
          key,
          path: parent ? `${parent.path}${FOLDER_SEPARATOR}${segments[depth]}` : segments[depth]!,
          label: segments[depth]!,
          depth,
          parentKey: parent?.key,
          children: [],
          descendantHostCount: 0,
          empty: true,
        };
        foldersByKey.set(key, node);
        if (parent) parent.children.push(node);
        else rootFolders.push(node);
      }
      parent = node;
    }
    return parent;
  };

  // Folders are created in sorted path order so the label a case-insensitive
  // collision settles on never depends on the order hosts arrived in.
  const customGroups = groups.filter((group) => group.kind === 'custom');
  const declaredPaths = [
    ...customGroups.map((group) => group.label),
    ...(options.knownFolders ?? []),
  ]
    .map(normalizeGroupPath)
    .filter((path) => path.length > 0)
    .sort((a, b) => a.localeCompare(b));
  for (const path of declaredPaths) ensureFolder(path);

  for (const group of customGroups) {
    const folder = ensureFolder(group.label);
    if (!folder) continue;
    for (const host of group.hosts) {
      folder.children.push({
        kind: 'host',
        key: managedHostKey(host),
        host,
        depth: folder.depth + 1,
        parentKey: folder.key,
      });
    }
  }

  const merged = options.fileGroups === 'merged';
  const loose = groups.filter((group) => group.kind === 'file').flatMap((group) => group.hosts);
  const headless = (key: string, label: string, hosts: readonly ManagedHost[]): FileGroupNode[] =>
    hosts.length > 0
      ? [
          {
            kind: 'file',
            key,
            label,
            depth: 0,
            headless: true,
            descendantHostCount: hosts.length,
            children: sortManagedHosts(hosts).map((host) => ({
              kind: 'host',
              key: managedHostKey(host),
              host,
              depth: 0,
              parentKey: key,
            })),
          },
        ]
      : [];
  const unplaced = merged ? headless(UNPLACED_KEY, 'WSL', loose.filter(isUnplaced)) : [];
  const fileGroups: FileGroupNode[] =
    merged
      ? headless(UNFILED_KEY, 'Hosts', loose.filter((host) => !isUnplaced(host)))
      : groups
    .filter((group) => group.kind === 'file')
    .map((group) => ({
      kind: 'file' as const,
      key: group.key,
      label: group.label,
      tooltip: group.tooltip,
      depth: 0 as const,
      descendantHostCount: group.hosts.length,
      children: group.hosts.map((host) => ({
        kind: 'host' as const,
        key: managedHostKey(host),
        host,
        depth: 1,
        parentKey: group.key,
      })),
    }));

  const rankIn = (parentKey: string) => {
    const order = options.folderOrder?.(parentKey);
    if (!order || order.length === 0) return undefined;
    return new Map(order.map((key, index) => [key, index]));
  };
  for (const folder of rootFolders) finalizeFolder(folder, rankIn);
  sortFolders(rootFolders, rankIn(TREE_ROOT_KEY));

  const roots: ContainerNode[] = [...unplaced, ...rootFolders, ...fileGroups];
  const hosts: ManagedHost[] = [];
  const collect = (nodes: readonly TreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'host') hosts.push(node.host);
      else collect(node.children);
    }
  };
  collect(roots);

  return { roots, foldersByKey, hosts };
}

type RankLookup = (parentKey: string) => Map<string, number> | undefined;

/** Sort children and roll host counts up, depth-first. */
function finalizeFolder(folder: FolderNode, rankIn: RankLookup): number {
  let count = 0;
  for (const child of folder.children) {
    if (child.kind === 'folder') count += finalizeFolder(child, rankIn);
    else count += 1;
  }
  // Folders sort before hosts; hosts keep the order groupManagedHosts settled
  // (sortOrder → name), so the sortOrder column keeps working.
  const folders = folder.children.filter((child) => child.kind === 'folder');
  const rest = folder.children.filter((child) => child.kind !== 'folder');
  sortFolders(folders, rankIn(folder.key));
  folder.children = [...folders, ...rest];
  folder.descendantHostCount = count;
  folder.empty = count === 0;
  return count;
}

/**
 * Manual order first, then alphabetical for anything the user has not placed —
 * the same rule hosts follow with `sortOrder`, so a folder a user dragged stays
 * put while a newly created sibling still lands somewhere predictable.
 */
function sortFolders(folders: FolderNode[], rank: Map<string, number> | undefined): void {
  folders.sort(
    (a, b) =>
      (rank?.get(a.key) ?? Number.MAX_SAFE_INTEGER) -
        (rank?.get(b.key) ?? Number.MAX_SAFE_INTEGER) || a.label.localeCompare(b.label),
  );
}

/** What a host lists beneath itself, and which of it is unfolded. */
export interface SessionRows {
  /** The rows beneath a host, by the key of its row; none for a host nothing runs on. */
  of: (hostKey: string) => readonly SessionNode[] | undefined;
  isExpanded: (key: string) => boolean;
}

export interface VisibleNode {
  node: TreeNode | SessionNode;
  key: string;
  depth: number;
  /** aria-level is 1-based. */
  level: number;
  posInSet: number;
  setSize: number;
  /** Undefined for a row with nothing beneath it — a leaf must not carry aria-expanded at all. */
  expanded?: boolean;
  /** Colour of the nearest coloured ancestor folder, for the indent rail. */
  railColor?: string;
  /** Ancestor folder keys, outermost first; one indent guide per entry. */
  ancestors: string[];
  /** For a row beneath a host: that host. */
  host?: HostNode;
}

/**
 * The whole visible list, flattened once. Rendering, arrow-key navigation,
 * type-ahead and drop hit-testing all read this single array, so they can never
 * disagree about what is on screen.
 */
export function flattenVisibleTree(
  tree: HostTree,
  isExpanded: (key: string) => boolean,
  folderColor: (key: string) => string | undefined = () => undefined,
  sessions?: SessionRows,
): VisibleNode[] {
  const out: VisibleNode[] = [];

  const walk = (
    nodes: readonly TreeNode[],
    depth: number,
    ancestors: string[],
    inheritedColor: string | undefined,
  ) => {
    nodes.forEach((node, index) => {
      // No row of its own: its hosts are listed where it stands, as rows of this level.
      if (node.kind === 'file' && node.headless) {
        walk(node.children, depth, ancestors, inheritedColor);
        return;
      }
      const ownColor = node.kind === 'folder' ? folderColor(node.key) : undefined;
      const railColor = ownColor ?? inheritedColor;
      const below = node.kind === 'host' ? sessions?.of(node.key) : undefined;
      const expanded =
        node.kind !== 'host'
          ? isExpanded(node.key)
          : below && below.length > 0
            ? sessions!.isExpanded(node.key)
            : undefined;
      out.push({
        node,
        key: node.key,
        depth,
        level: depth + 1,
        posInSet: index + 1,
        setSize: nodes.length,
        expanded,
        railColor,
        ancestors,
      });
      if (node.kind === 'host') {
        if (expanded && below && sessions) {
          out.push(
            ...flattenSessionRows(below, sessions.isExpanded, {
              depth: depth + 1,
              railColor,
              ancestors,
              host: node,
            }),
          );
        }
      } else if (expanded && node.children.length > 0) {
        walk(node.children, depth + 1, [...ancestors, node.key], railColor);
      }
    });
  };

  walk(tree.roots, 0, [], undefined);
  return out;
}

/**
 * The flattened rows, with the object a row had wherever it still says the
 * same. The list is made again for every search, every fold and every step of
 * a session, and a memoized row that is handed the same object does not draw
 * again.
 */
export function shareVisibleRows(
  previous: readonly VisibleNode[],
  next: VisibleNode[],
): VisibleNode[] {
  if (previous.length === 0) return next;
  const before = new Map(previous.map((row) => [row.key, row]));
  return next.map((row) => {
    const old = before.get(row.key);
    return old && sameRow(old, row) ? old : row;
  });
}

function sameRow(a: VisibleNode, b: VisibleNode): boolean {
  return (
    (a.node === b.node || sameHostNode(a.node, b.node)) &&
    a.host === b.host &&
    a.depth === b.depth &&
    a.level === b.level &&
    a.posInSet === b.posInSet &&
    a.setSize === b.setSize &&
    a.expanded === b.expanded &&
    a.railColor === b.railColor &&
    a.ancestors.length === b.ancestors.length &&
    a.ancestors.every((key, index) => key === b.ancestors[index])
  );
}

/** The same host at the same place: a search makes the nodes anew around the same records. */
function sameHostNode(a: VisibleNode['node'], b: VisibleNode['node']): boolean {
  return (
    a.kind === 'host' &&
    b.kind === 'host' &&
    a.host.kind === b.host.kind &&
    a.host.entry === b.host.entry &&
    a.depth === b.depth &&
    a.parentKey === b.parentKey
  );
}

/**
 * The rows beneath one host as they show: each of them, and the terminals of
 * a session that is unfolded. The tree uses it for its hosts, and so do the
 * rows above the tree that are no part of it, such as this computer's.
 */
export function flattenSessionRows(
  nodes: readonly SessionNode[],
  isExpanded: (key: string) => boolean,
  at: { depth: number; railColor?: string; ancestors?: string[]; host?: HostNode },
): VisibleNode[] {
  const out: VisibleNode[] = [];
  const walk = (list: readonly SessionNode[], depth: number) => {
    list.forEach((node, index) => {
      const expanded = node.children && node.children.length > 0 ? isExpanded(node.key) : undefined;
      out.push({
        node,
        key: node.key,
        depth,
        level: depth + 1,
        posInSet: index + 1,
        setSize: list.length,
        expanded,
        railColor: at.railColor,
        ancestors: at.ancestors ?? [],
        ...(at.host ? { host: at.host } : {}),
      });
      if (expanded && node.children) walk(node.children, depth + 1);
    });
  };
  walk(nodes, at.depth);
  return out;
}

/** Every host of a container, those of the folders inside it included, in render order. */
export function folderHosts(node: ContainerNode): ManagedHost[] {
  return node.children.flatMap((child) => (child.kind === 'host' ? [child.host] : folderHosts(child)));
}

/** A folder with everything inside it, as keys. */
export function subtreeFolderKeys(node: FolderNode): string[] {
  return [
    node.key,
    ...node.children.flatMap((child) => (child.kind === 'folder' ? subtreeFolderKeys(child) : [])),
  ];
}

/** A folder with only the hosts `keep` takes, as a filtered list shows it. */
export function narrowFolder(node: FolderNode, keep: (host: ManagedHost) => boolean): FolderNode {
  const children = node.children.flatMap((child): TreeNode[] =>
    child.kind === 'folder' ? [narrowFolder(child, keep)] : child.kind === 'host' && !keep(child.host) ? [] : [child],
  );
  return {
    ...node,
    children,
    descendantHostCount: children.reduce(
      (count, child) => count + (child.kind === 'folder' ? child.descendantHostCount : 1),
      0,
    ),
  };
}

/** Sibling host keys of a container, in render order — what reordering acts on. */
export function siblingHostKeys(node: ContainerNode): string[] {
  return node.children.flatMap((child) => (child.kind === 'host' ? [child.key] : []));
}

/** Sibling folder keys of a container, in render order. */
export function siblingFolderKeys(node: ContainerNode): string[] {
  return node.children.flatMap((child) => (child.kind === 'folder' ? [child.key] : []));
}

/** Top-level folder keys, in render order; file groups are never reordered. */
export function rootFolderKeys(tree: HostTree): string[] {
  return tree.roots.flatMap((root) => (root.kind === 'folder' ? [root.key] : []));
}

/**
 * Where a folder sits among its siblings, and under which order key. Top-level
 * folders report `TREE_ROOT_KEY`, so callers never special-case the root.
 */
export function folderSiblings(
  tree: HostTree,
  key: string,
): { parentKey: string; keys: string[] } | undefined {
  const folder = tree.foldersByKey.get(key);
  if (!folder) return undefined;
  if (!folder.parentKey) return { parentKey: TREE_ROOT_KEY, keys: rootFolderKeys(tree) };
  const parent = tree.foldersByKey.get(folder.parentKey);
  return parent
    ? { parentKey: parent.key, keys: siblingFolderKeys(parent) }
    : undefined;
}

/**
 * Every folder path in use plus each of its ancestors, for pickers.
 *
 * Deeper paths are rebuilt from the casing their ancestors already settled on,
 * so a picker never offers `production/eu` and `Production/EU/Edge` side by
 * side. Sorting the input first makes the winning casing independent of the
 * order the caller happened to collect paths in.
 */
export function expandFolderPaths(paths: Iterable<string>): string[] {
  const canonical = new Map<string, string>();
  const sorted = [...paths]
    .map(normalizeGroupPath)
    .filter((path) => path.length > 0)
    .sort((a, b) => a.localeCompare(b));
  for (const path of sorted) {
    let prefix = '';
    for (const segment of folderSegments(path)) {
      const candidate = prefix ? `${prefix}${FOLDER_SEPARATOR}${segment}` : segment;
      const key = folderKey(candidate);
      const existing = canonical.get(key);
      if (existing) {
        prefix = existing;
      } else {
        canonical.set(key, candidate);
        prefix = candidate;
      }
    }
  }
  return [...canonical.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * Every folder path a picker should offer: the groups in use, each of their
 * ancestors, and any folder the user created that holds no host yet. Offering
 * only leaf paths would make `Production` unreachable the moment its last host
 * moved down into `Production/EU`.
 */
export function knownFolderPaths(
  sshHosts: readonly SshHostEntry[],
  savedProfiles: readonly SavedHostProfile[],
  extraPaths: readonly string[] = [],
): string[] {
  return expandFolderPaths([...knownHostGroups(sshHosts, savedProfiles), ...extraPaths]);
}
