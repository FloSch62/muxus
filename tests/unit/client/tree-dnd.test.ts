import { describe, expect, it } from 'vitest';
import type { SshHostEntry } from '@muxus/shared';
import { groupManagedHosts } from '../../../client/src/managed-hosts.js';
import {
  buildHostTree,
  flattenVisibleTree,
  folderKey,
  type VisibleNode,
} from '../../../client/src/host-tree.js';
import {
  canDrop,
  containerFor,
  dragSourceForRow,
  dropTargetForRow,
  droppedFolderPath,
  folderOrderAfterDrop,
  isPureReorder,
  sameTarget,
  targetPath,
  type DragSource,
} from '../../../client/src/components/sidebar/tree-dnd.js';

const ROOT = '/home/test/.ssh/config';

function sshHost(alias: string, group?: string): SshHostEntry {
  return {
    alias,
    aliases: [alias],
    file: ROOT,
    options: {},
    resolved: {
      hostname: `${alias}.example.test`,
      port: 22,
      identityFiles: [],
      certificateFiles: [],
      identitiesOnly: false,
      forwardAgent: false,
      proxyJump: [],
      forwards: [],
      passwordOnly: false,
    },
    metadata: group ? { profileId: alias, group, connectCount: 0 } : undefined,
  };
}

/**
 *  Prod            folder
 *    EU            folder
 *      edge        host
 *    core          host
 *  Lab             folder
 *    lab-1         host
 *  Hosts           ssh_config file group
 *    loose         host
 */
const HOSTS = [
  sshHost('edge', 'Prod/EU'),
  sshHost('core', 'Prod'),
  sshHost('lab-1', 'Lab'),
  sshHost('loose'),
];

const tree = buildHostTree(groupManagedHosts(HOSTS, [], [ROOT], ROOT));
const rows = flattenVisibleTree(tree, () => true);
const row = (key: string): VisibleNode => rows.find((entry) => entry.key === key)!;

const fileGroupKey = `file:${ROOT}`;
const dragEdge: DragSource = {
  kind: 'host',
  hosts: [{ hostKey: 'ssh:edge', parentKey: folderKey('Prod/EU') }],
};
const dragLoose: DragSource = {
  kind: 'host',
  hosts: [{ hostKey: 'ssh:loose', parentKey: fileGroupKey }],
};
const dragProd: DragSource = { kind: 'folder', folderKey: folderKey('Prod'), path: 'Prod' };
const dragLab: DragSource = { kind: 'folder', folderKey: folderKey('Lab'), path: 'Lab' };

describe('dropTargetForRow', () => {
  it('splits a host row into a before and an after half', () => {
    expect(dropTargetForRow(row('ssh:edge'), 0.2)).toMatchObject({ edge: 'before' });
    expect(dropTargetForRow(row('ssh:edge'), 0.8)).toMatchObject({ edge: 'after' });
  });

  it('treats the middle of a folder as "drop inside"', () => {
    expect(dropTargetForRow(row(folderKey('Lab')), 0.5)).toEqual({
      kind: 'into-folder',
      folderKey: folderKey('Lab'),
    });
  });

  it('treats a folder edge as "place beside this folder"', () => {
    expect(dropTargetForRow(row(folderKey('Prod/EU')), 0.1)).toEqual({
      kind: 'folder-edge',
      folderKey: folderKey('Prod/EU'),
      parentKey: folderKey('Prod'),
      edge: 'before',
    });
    // A top-level folder has no parent key: its edges join the top level.
    expect(dropTargetForRow(row(folderKey('Prod')), 0.9)).toEqual({
      kind: 'folder-edge',
      folderKey: folderKey('Prod'),
      parentKey: undefined,
      edge: 'after',
    });
  });

  it('sends an ssh_config file group edge to the root', () => {
    expect(dropTargetForRow(row(fileGroupKey), 0.9)).toEqual({ kind: 'root' });
  });

  it('takes a row beneath a host for the place after that host', () => {
    const withSessions = flattenVisibleTree(tree, () => true, undefined, {
      of: (key) =>
        key === 'ssh:core'
          ? [
              {
                kind: 'session',
                key: 'tab:t1',
                hostKey: key,
                label: 'core',
                row: { kind: 'tab', tabId: 't1', title: 'core', status: 'connected', detaches: false, current: false },
              },
            ]
          : undefined,
      isExpanded: () => true,
    });
    const session = withSessions.find((entry) => entry.key === 'tab:t1')!;
    const after = { kind: 'host-edge', hostKey: 'ssh:core', parentKey: folderKey('Prod'), edge: 'after' };
    // Wherever on the row: it has no before of its own.
    expect(dropTargetForRow(session, 0.1)).toEqual(after);
    expect(dropTargetForRow(session, 0.9)).toEqual(after);
    // The host cannot be dropped beneath itself, another can be dropped after it.
    const dragCore: DragSource = { kind: 'host', hosts: [{ hostKey: 'ssh:core', parentKey: folderKey('Prod') }] };
    expect(canDrop(dragCore, dropTargetForRow(session, 0.5)!, tree)).toBe(false);
    expect(canDrop(dragEdge, dropTargetForRow(session, 0.5)!, tree)).toBe(true);
    // A row of a host outside the tree is nowhere to drop.
    expect(dropTargetForRow({ ...session, host: undefined }, 0.5)).toBeUndefined();
  });
});

describe('folder ordering', () => {
  it('reorders a folder among the siblings it already has', () => {
    const target = {
      kind: 'folder-edge' as const,
      folderKey: folderKey('Lab'),
      parentKey: undefined,
      edge: 'before' as const,
    };
    expect(canDrop(dragProd, target, tree)).toBe(true);
    expect(targetPath(target, tree)).toBe('');
  });

  it('refuses to drop a folder beside itself', () => {
    expect(
      canDrop(
        dragProd,
        { kind: 'folder-edge', folderKey: folderKey('Prod'), parentKey: undefined, edge: 'after' },
        tree,
      ),
    ).toBe(false);
  });

  it('still refuses a folder edge inside its own subtree', () => {
    expect(
      canDrop(
        dragProd,
        {
          kind: 'folder-edge',
          folderKey: folderKey('Prod/EU'),
          parentKey: folderKey('Prod'),
          edge: 'before',
        },
        tree,
      ),
    ).toBe(false);
  });

  it('inserts before or after the folder it was dropped on', () => {
    const siblings = ['a', 'b', 'c'];
    expect(folderOrderAfterDrop(siblings, 'c', 'c', 'a', 'before')).toEqual(['c', 'a', 'b']);
    expect(folderOrderAfterDrop(siblings, 'a', 'a', 'b', 'after')).toEqual(['b', 'a', 'c']);
  });

  it('appends when no target folder was named', () => {
    expect(folderOrderAfterDrop(['a', 'b'], 'x', 'x', undefined)).toEqual(['a', 'b', 'x']);
  });

  it('uses the new key when the drop also re-parents the folder', () => {
    // Dragging Lab into Prod changes its key from folder:lab to folder:prod/lab.
    expect(folderOrderAfterDrop(['a', 'b'], 'folder:lab', 'folder:prod/lab', 'a', 'after')).toEqual(
      ['a', 'folder:prod/lab', 'b'],
    );
  });
});

describe('dragSourceForRow', () => {
  it('describes hosts and folders', () => {
    expect(dragSourceForRow(row('ssh:edge'), tree)).toEqual(dragEdge);
    expect(dragSourceForRow(row(folderKey('Prod')), tree)).toEqual(dragProd);
  });

  it('refuses to drag an ssh_config file group', () => {
    expect(dragSourceForRow(row(fileGroupKey), tree)).toBeUndefined();
  });

  it('carries the whole selection, in tree order, when a selected host is grabbed', () => {
    const selection = new Set(['ssh:loose', 'ssh:edge', 'ssh:lab-1']);
    expect(dragSourceForRow(row('ssh:lab-1'), tree, selection)).toEqual({
      kind: 'host',
      // Top-level folders sort alphabetically, so Lab comes before Prod.
      hosts: [
        { hostKey: 'ssh:lab-1', parentKey: folderKey('Lab') },
        { hostKey: 'ssh:edge', parentKey: folderKey('Prod/EU') },
        { hostKey: 'ssh:loose', parentKey: fileGroupKey },
      ],
    });
  });

  it('includes selected hosts inside collapsed folders', () => {
    // The visible rows do not matter: the selection is resolved against the tree.
    const collapsed = flattenVisibleTree(tree, (key) => key !== folderKey('Prod'));
    const lab = collapsed.find((entry) => entry.key === 'ssh:lab-1')!;
    const source = dragSourceForRow(lab, tree, new Set(['ssh:lab-1', 'ssh:core']));
    expect(source?.kind === 'host' && source.hosts.map((host) => host.hostKey)).toEqual([
      'ssh:lab-1',
      'ssh:core',
    ]);
  });

  it('drags a host outside the selection on its own', () => {
    expect(dragSourceForRow(row('ssh:edge'), tree, new Set(['ssh:core', 'ssh:lab-1']))).toEqual(
      dragEdge,
    );
  });
});

describe('targetPath', () => {
  it('resolves folders and the root, but not file groups', () => {
    expect(targetPath({ kind: 'root' }, tree)).toBe('');
    expect(targetPath({ kind: 'into-folder', folderKey: folderKey('Prod/EU') }, tree)).toBe('Prod/EU');
    expect(targetPath({ kind: 'into-folder', folderKey: fileGroupKey }, tree)).toBeUndefined();
  });
});

describe('canDrop', () => {
  it('moves a host between folders and out to the root', () => {
    expect(canDrop(dragEdge, { kind: 'into-folder', folderKey: folderKey('Lab') }, tree)).toBe(true);
    expect(canDrop(dragEdge, { kind: 'root' }, tree)).toBe(true);
  });

  it('never drops anything into an ssh_config file group', () => {
    expect(canDrop(dragEdge, { kind: 'into-folder', folderKey: fileGroupKey }, tree)).toBe(false);
    expect(canDrop(dragProd, { kind: 'into-folder', folderKey: fileGroupKey }, tree)).toBe(false);
  });

  it('still allows reordering inside a file group, which changes no folder', () => {
    const target = {
      kind: 'host-edge' as const,
      hostKey: 'ssh:other',
      parentKey: fileGroupKey,
      edge: 'after' as const,
    };
    expect(canDrop(dragLoose, target, tree)).toBe(true);
    expect(isPureReorder(dragLoose, target)).toBe(true);
  });

  it('refuses to drop a host onto itself', () => {
    const onSelf = {
      kind: 'host-edge' as const,
      hostKey: 'ssh:edge',
      parentKey: folderKey('Prod/EU'),
      edge: 'before' as const,
    };
    expect(canDrop(dragEdge, onSelf, tree)).toBe(false);
  });

  it('refuses to move a folder into itself or a descendant', () => {
    expect(canDrop(dragProd, { kind: 'into-folder', folderKey: folderKey('Prod') }, tree)).toBe(false);
    expect(canDrop(dragProd, { kind: 'into-folder', folderKey: folderKey('Prod/EU') }, tree)).toBe(
      false,
    );
  });

  it('refuses a folder move that changes nothing', () => {
    // Lab is already at the root.
    expect(canDrop(dragLab, { kind: 'root' }, tree)).toBe(false);
    // EU is already inside Prod.
    const eu: DragSource = { kind: 'folder', folderKey: folderKey('Prod/EU'), path: 'Prod/EU' };
    expect(canDrop(eu, { kind: 'into-folder', folderKey: folderKey('Prod') }, tree)).toBe(false);
  });

  it('allows a genuine folder re-parent', () => {
    expect(canDrop(dragLab, { kind: 'into-folder', folderKey: folderKey('Prod') }, tree)).toBe(true);
  });

  it('allows a move that lands exactly on the depth cap', () => {
    // target/a/b/c/d/e/f/g is eight levels, which is MAX_FOLDER_DEPTH.
    const deep = buildHostTree(
      groupManagedHosts([sshHost('x', 'a/b/c/d/e/f/g'), sshHost('y', 'target')], [], [ROOT], ROOT),
    );
    const source: DragSource = { kind: 'folder', folderKey: folderKey('a'), path: 'a' };
    expect(canDrop(source, { kind: 'into-folder', folderKey: folderKey('target') }, deep)).toBe(
      true,
    );
  });

  it('refuses a move that would nest past the depth cap', () => {
    const deeper = buildHostTree(
      groupManagedHosts(
        [sshHost('x', 'a/b/c/d/e/f/g/h'), sshHost('y', 'target')],
        [],
        [ROOT],
        ROOT,
      ),
    );
    const source: DragSource = { kind: 'folder', folderKey: folderKey('a'), path: 'a' };
    expect(canDrop(source, { kind: 'into-folder', folderKey: folderKey('target') }, deeper)).toBe(
      false,
    );
  });
});

describe('canDrop with several hosts', () => {
  const dragMixed: DragSource = {
    kind: 'host',
    hosts: [
      { hostKey: 'ssh:core', parentKey: folderKey('Prod') },
      { hostKey: 'ssh:lab-1', parentKey: folderKey('Lab') },
    ],
  };

  it('moves them into a folder or out to the root', () => {
    expect(canDrop(dragMixed, { kind: 'into-folder', folderKey: folderKey('Prod/EU') }, tree)).toBe(
      true,
    );
    expect(canDrop(dragMixed, { kind: 'root' }, tree)).toBe(true);
    // Lab already holds one of them; the other still moves in.
    const intoLab = { kind: 'into-folder', folderKey: folderKey('Lab') } as const;
    expect(canDrop(dragMixed, intoLab, tree)).toBe(true);
    expect(isPureReorder(dragMixed, intoLab)).toBe(false);
  });

  it('refuses to place them beside one of themselves', () => {
    expect(
      canDrop(
        dragMixed,
        { kind: 'host-edge', hostKey: 'ssh:lab-1', parentKey: folderKey('Lab'), edge: 'after' },
        tree,
      ),
    ).toBe(false);
  });

  it('reorders inside a file group only when every host already sits there', () => {
    const intoFile = {
      kind: 'host-edge' as const,
      hostKey: 'ssh:loose',
      parentKey: fileGroupKey,
      edge: 'after' as const,
    };
    expect(canDrop(dragMixed, intoFile, tree)).toBe(false);
    const fromFile: DragSource = {
      kind: 'host',
      hosts: [
        { hostKey: 'ssh:a', parentKey: fileGroupKey },
        { hostKey: 'ssh:b', parentKey: fileGroupKey },
      ],
    };
    expect(canDrop(fromFile, intoFile, tree)).toBe(true);
    expect(isPureReorder(fromFile, intoFile)).toBe(true);
  });
});

describe('containerFor', () => {
  it('finds folders and file groups alike', () => {
    expect(containerFor({ kind: 'into-folder', folderKey: folderKey('Prod') }, tree)?.key).toBe(
      folderKey('Prod'),
    );
    expect(
      containerFor(
        { kind: 'host-edge', hostKey: 'ssh:loose', parentKey: fileGroupKey, edge: 'after' },
        tree,
      )?.key,
    ).toBe(fileGroupKey);
    expect(containerFor({ kind: 'root' }, tree)).toBeUndefined();
  });
});

describe('sameTarget', () => {
  const folderEdge = (path: string, edge: 'before' | 'after') =>
    ({ kind: 'folder-edge', folderKey: folderKey(path), edge }) as const;

  it('holds the current target when the pointer resolves to the same spot', () => {
    expect(sameTarget(folderEdge('Prod', 'before'), folderEdge('Prod', 'before'))).toBe(true);
    expect(sameTarget({ kind: 'root' }, { kind: 'root' })).toBe(true);
  });

  it('separates the two edges of one folder', () => {
    expect(sameTarget(folderEdge('Prod', 'before'), folderEdge('Prod', 'after'))).toBe(false);
  });

  it('separates the same edge of two folders', () => {
    expect(sameTarget(folderEdge('Prod', 'before'), folderEdge('Lab', 'before'))).toBe(false);
  });

  it('separates host edges, folders and kinds', () => {
    const before = {
      kind: 'host-edge',
      hostKey: 'ssh:edge',
      parentKey: folderKey('Prod/EU'),
      edge: 'before',
    } as const;
    expect(sameTarget(before, { ...before, edge: 'after' })).toBe(false);
    expect(sameTarget(before, { ...before, hostKey: 'ssh:core' })).toBe(false);
    expect(sameTarget(before, folderEdge('Prod', 'before'))).toBe(false);
    expect(
      sameTarget(
        { kind: 'into-folder', folderKey: folderKey('Prod') },
        { kind: 'into-folder', folderKey: folderKey('Lab') },
      ),
    ).toBe(false);
    expect(sameTarget(null, { kind: 'root' })).toBe(false);
  });
});

describe('droppedFolderPath', () => {
  it('keeps the folder name and swaps its parent', () => {
    expect(droppedFolderPath(dragProd, 'Lab')).toBe('Lab/Prod');
    expect(droppedFolderPath(dragProd, '')).toBe('Prod');
    const eu: DragSource = { kind: 'folder', folderKey: folderKey('Prod/EU'), path: 'Prod/EU' };
    expect(droppedFolderPath(eu, 'Lab')).toBe('Lab/EU');
  });
});
