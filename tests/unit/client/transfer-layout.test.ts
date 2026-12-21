import { describe, expect, it } from 'vitest';
import { sanitizePreferences, type BackupPreferences } from '../../../client/src/data-transfer.js';

describe('restoring sidebar folder preferences', () => {
  /** Only the folder keys matter here; the rest of the shape is unvalidated. */
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores well-formed folder state', () => {
    const input = {
      sidebarCollapsedFolders: ['folder:prod', 'folder:prod/eu'],
      sidebarEmptyFolders: ['Staging/Blue'],
      sidebarFolderStyles: { 'folder:prod': { color: '#ef5350', icon: 'cloud' } },
    };

    expect(sanitizePreferences(prefs(input))).toMatchObject(input);
  });

  it('drops an oversized folder list rather than importing it', () => {
    const tooMany = Array.from({ length: 501 }, (_entry, index) => `folder:${index}`);
    const tooLong = ['x'.repeat(401)];

    expect(sanitizePreferences(prefs({ sidebarEmptyFolders: tooMany })).sidebarEmptyFolders)
      .toBeUndefined();
    expect(sanitizePreferences(prefs({ sidebarCollapsedFolders: tooLong })).sidebarCollapsedFolders)
      .toBeUndefined();
  });

  it('drops folder styles carrying a bad colour or an unknown icon', () => {
    expect(
      sanitizePreferences(prefs({ sidebarFolderStyles: { a: { color: 'red' } } }))
        .sidebarFolderStyles,
    ).toBeUndefined();
    expect(
      sanitizePreferences(prefs({ sidebarFolderStyles: { a: { icon: 'skull' } } }))
        .sidebarFolderStyles,
    ).toBeUndefined();
    expect(
      sanitizePreferences(prefs({ sidebarFolderStyles: { a: { icon: 'lab' } } }))
        .sidebarFolderStyles,
    ).toEqual({ a: { icon: 'lab' } });
  });
});

describe('restoring the font color preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores a hex override and the explicit scheme-default empty string', () => {
    expect(sanitizePreferences(prefs({ fontColor: '#AABB00' }))).toMatchObject({
      fontColor: '#AABB00',
    });
    expect(sanitizePreferences(prefs({ fontColor: '' }))).toMatchObject({ fontColor: '' });
  });

  it('drops a malformed font color rather than importing it', () => {
    expect(sanitizePreferences(prefs({ fontColor: 'red' })).fontColor).toBeUndefined();
    expect(sanitizePreferences(prefs({ fontColor: '#fff' })).fontColor).toBeUndefined();
    expect(sanitizePreferences(prefs({ fontColor: 42 })).fontColor).toBeUndefined();
  });
});

describe('restoring the background color preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores a hex override and the explicit scheme-default empty string', () => {
    expect(sanitizePreferences(prefs({ backgroundColor: '#102030' }))).toMatchObject({
      backgroundColor: '#102030',
    });
    expect(sanitizePreferences(prefs({ backgroundColor: '' }))).toMatchObject({
      backgroundColor: '',
    });
  });

  it('drops a malformed background color rather than importing it', () => {
    expect(sanitizePreferences(prefs({ backgroundColor: 'black' })).backgroundColor).toBeUndefined();
    expect(sanitizePreferences(prefs({ backgroundColor: '#000' })).backgroundColor).toBeUndefined();
    expect(sanitizePreferences(prefs({ backgroundColor: 42 })).backgroundColor).toBeUndefined();
  });
});

describe('restoring the OSC 52 clipboard preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean clipboard-write choices', () => {
    expect(sanitizePreferences(prefs({ allowOsc52ClipboardWrite: false })))
      .toMatchObject({ allowOsc52ClipboardWrite: false });
    expect(
      sanitizePreferences(prefs({ allowOsc52ClipboardWrite: 'yes' }))
        .allowOsc52ClipboardWrite,
    ).toBeUndefined();
  });
});

describe('restoring the disconnect preference', () => {
  it('accepts a separate switch or the old shared setting', () => {
    const saved = { confirmCloseConnected: true, confirmDisconnectOnClose: false };
    expect(sanitizePreferences(saved as BackupPreferences)).toMatchObject(saved);
    expect(sanitizePreferences({ confirmCloseConnected: false } as BackupPreferences))
      .toMatchObject({ confirmDisconnectOnClose: false });
  });
});

describe('restoring the close tab on clean exit preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean choices and leaves older backups at the default', () => {
    expect(sanitizePreferences(prefs({ closeTabOnCleanExit: true })))
      .toMatchObject({ closeTabOnCleanExit: true });
    expect(sanitizePreferences(prefs({ closeTabOnCleanExit: 1 })).closeTabOnCleanExit)
      .toBeUndefined();
    expect(sanitizePreferences(prefs({})).closeTabOnCleanExit).toBeUndefined();
  });
});

describe('restoring close preferences for Rex and tmux', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean choices and leaves older backups at the default', () => {
    expect(sanitizePreferences(prefs({ confirmRexEnd: false }))).toMatchObject({ confirmRexEnd: false });
    expect(sanitizePreferences(prefs({ confirmRexEnd: 0 })).confirmRexEnd).toBeUndefined();
    expect(sanitizePreferences(prefs({})).confirmRexEnd).toBeUndefined();
  });

  it('only restores known close actions', () => {
    for (const keptTabCloseAction of ['ask', 'detach', 'end']) {
      expect(sanitizePreferences(prefs({ keptTabCloseAction }))).toMatchObject({ keptTabCloseAction });
    }
    expect(sanitizePreferences(prefs({ keptTabCloseAction: true })).keptTabCloseAction).toBeUndefined();
    expect(sanitizePreferences(prefs({})).keptTabCloseAction).toBeUndefined();
  });
});

describe('restoring what a new terminal is', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only a kind it knows and leaves older backups at the default', () => {
    expect(sanitizePreferences(prefs({ newTerminals: 'rex' }))).toMatchObject({ newTerminals: 'rex' });
    expect(sanitizePreferences(prefs({ newTerminals: 'normal' }))).toMatchObject({ newTerminals: 'normal' });
    expect(sanitizePreferences(prefs({ newTerminals: 'ask' }))).toMatchObject({ newTerminals: 'ask' });
    expect(sanitizePreferences(prefs({ newTerminals: 'tmux' }))).toMatchObject({ newTerminals: 'tmux' });
    expect(sanitizePreferences(prefs({ newTerminals: 'screen' })).newTerminals).toBeUndefined();
    expect(sanitizePreferences(prefs({})).newTerminals).toBeUndefined();
  });
});

describe('restoring the look-alike paste preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean choices and leaves older backups at the default', () => {
    expect(sanitizePreferences(prefs({ pasteWarnLookalikes: false })))
      .toMatchObject({ pasteWarnLookalikes: false });
    expect(sanitizePreferences(prefs({ pasteWarnLookalikes: 'no' })).pasteWarnLookalikes)
      .toBeUndefined();
    expect(sanitizePreferences(prefs({})).pasteWarnLookalikes).toBeUndefined();
  });
});

describe('restoring the GPU renderer preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean renderer choices', () => {
    expect(sanitizePreferences(prefs({ webglRenderer: true })))
      .toMatchObject({ webglRenderer: true });
    expect(sanitizePreferences(prefs({ webglRenderer: 'off' })).webglRenderer).toBeUndefined();
  });
});

describe('restoring the update notification preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean notification choices', () => {
    expect(sanitizePreferences(prefs({ notifyOnNewVersion: false })))
      .toMatchObject({ notifyOnNewVersion: false });
    expect(
      sanitizePreferences(prefs({ notifyOnNewVersion: 'disabled' }))
        .notifyOnNewVersion,
    ).toBeUndefined();
  });
});

describe('restoring the command bar preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores only boolean visibility choices', () => {
    expect(sanitizePreferences(prefs({ showCommandBar: false })))
      .toMatchObject({ showCommandBar: false });
    expect(
      sanitizePreferences(prefs({ showCommandBar: 'hidden' })).showCommandBar,
    ).toBeUndefined();
  });
});

describe('restoring command button groups', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;
  const juniper = { id: 'juniper', name: 'Juniper' };
  const bgp = {
    id: 'bgp',
    label: 'BGP',
    command: 'show bgp summary',
    sendEnter: true,
    groupId: 'juniper',
    color: 'purple',
  };

  it('restores groups, the selected group, and each button in its group', () => {
    expect(
      sanitizePreferences(
        prefs({
          commandButtonGroups: [juniper],
          commandButtons: [bgp],
          selectedCommandButtonGroup: 'juniper',
        }),
      ),
    ).toMatchObject({
      commandButtonGroups: [{ id: 'default', name: 'Default' }, juniper],
      commandButtons: [bgp],
      selectedCommandButtonGroup: 'juniper',
    });
  });

  it('files buttons from a backup without groups under the default group', () => {
    const restored = sanitizePreferences(
      prefs({ commandButtons: [bgp], selectedCommandButtonGroup: 'juniper' }),
    );
    expect(restored.commandButtons).toEqual([
      { id: 'bgp', label: 'BGP', command: 'show bgp summary', sendEnter: true, color: 'purple' },
    ]);
    expect(restored.commandButtonGroups).toBeUndefined();
    expect(restored.selectedCommandButtonGroup).toBeUndefined();
  });

  it('restores button shortcuts, and buttons from backups made before them unbound', () => {
    const bound = { ...bgp, shortcut: 'Ctrl+Alt+KeyB' };
    expect(
      sanitizePreferences(prefs({ commandButtonGroups: [juniper], commandButtons: [bound] }))
        .commandButtons,
    ).toEqual([bound]);
    expect(
      sanitizePreferences(prefs({ commandButtonGroups: [juniper], commandButtons: [bgp] }))
        .commandButtons,
    ).toEqual([bgp]);
    expect(
      sanitizePreferences(
        prefs({ commandButtonGroups: [juniper], commandButtons: [{ ...bgp, shortcut: 'KeyB' }] }),
      ).commandButtons,
    ).toEqual([bgp]);
  });

  it('drops a malformed button without losing the rest', () => {
    expect(
      sanitizePreferences(prefs({ commandButtons: [{ id: 'x', command: 7 }, { ...bgp, groupId: undefined }] }))
        .commandButtons,
    ).toEqual([{ ...bgp, groupId: undefined }].map(({ groupId: _groupId, ...button }) => button));
  });
});

describe('restoring the layout preferences', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores the sidebar side and the command bar position', () => {
    expect(
      sanitizePreferences(prefs({ sidebarPosition: 'right', commandBarPosition: 'bottom' })),
    ).toMatchObject({ sidebarPosition: 'right', commandBarPosition: 'bottom' });
  });

  it('leaves out the file browser dock and width of older backups', () => {
    const restored = sanitizePreferences(
      prefs({ fileBrowserPosition: 'pane', sftpPanelWidth: 420, sidebarPosition: 'right' }),
    ) as Record<string, unknown>;
    expect(restored.sidebarPosition).toBe('right');
    expect(restored.fileBrowserPosition).toBeUndefined();
    expect(restored.sftpPanelWidth).toBeUndefined();
  });

  it('drops positions it does not know', () => {
    const restored = sanitizePreferences(
      prefs({ sidebarPosition: 'top', commandBarPosition: 'left' }),
    );
    expect(restored.sidebarPosition).toBeUndefined();
    expect(restored.commandBarPosition).toBeUndefined();
  });

  it('restores the status bar and its items, and drops items it does not know', () => {
    expect(
      sanitizePreferences(prefs({ showStatusBar: true, statusBarItems: ['uptime', 'users'] })),
    ).toMatchObject({ showStatusBar: true, statusBarItems: ['uptime', 'users'] });
    const restored = sanitizePreferences(
      prefs({ showStatusBar: 'on', statusBarItems: ['uptime', 'gpu'] }),
    );
    expect(restored.showStatusBar).toBeUndefined();
    expect(restored.statusBarItems).toBeUndefined();
  });

  it('restores how sidebar entries open, and drops a gesture it does not know', () => {
    expect(sanitizePreferences(prefs({ sidebarOpenGesture: 'double-click' }))).toMatchObject({
      sidebarOpenGesture: 'double-click',
    });
    expect(
      sanitizePreferences(prefs({ sidebarOpenGesture: 'hover' })).sidebarOpenGesture,
    ).toBeUndefined();
  });

  it('restores how files and folders open in the file browser, and drops a gesture it does not know', () => {
    expect(sanitizePreferences(prefs({ fileBrowserOpenGesture: 'double-click' }))).toMatchObject({
      fileBrowserOpenGesture: 'double-click',
    });
    expect(
      sanitizePreferences(prefs({ fileBrowserOpenGesture: 'hover' })).fileBrowserOpenGesture,
    ).toBeUndefined();
  });

  it('restores the sidebar and hosts tab layout, and drops what it does not know', () => {
    const layout = {
      sidebarRailPinned: true,
      sidebarHostView: 'list',
      sidebarHostGrouping: 'name',
      hostsTabView: 'table',
      hostsTabSort: { column: 'address', descending: true },
    };
    expect(sanitizePreferences(prefs(layout))).toMatchObject(layout);
    const unknown = sanitizePreferences(
      prefs({
        sidebarRailPinned: 1,
        sidebarHostView: 'grid',
        sidebarHostGrouping: 'size',
        hostsTabView: 'list',
        hostsTabSort: { column: 'owner', descending: true },
      }),
    );
    expect(unknown.sidebarRailPinned).toBeUndefined();
    expect(unknown.sidebarHostView).toBeUndefined();
    expect(unknown.sidebarHostGrouping).toBeUndefined();
    expect(unknown.hostsTabView).toBeUndefined();
    expect(unknown.hostsTabSort).toBeUndefined();
  });

  it('restores whether the file browser lists hidden files, and leaves older backups at the default', () => {
    expect(sanitizePreferences(prefs({ showHiddenFiles: false }))).toMatchObject({
      showHiddenFiles: false,
    });
    expect(sanitizePreferences(prefs({ showHiddenFiles: 'no' })).showHiddenFiles).toBeUndefined();
    expect(sanitizePreferences(prefs({})).showHiddenFiles).toBeUndefined();
  });

  it('restores how the file browser is laid out, and drops what it does not know', () => {
    expect(
      sanitizePreferences(prefs({ fileBrowserView: 'large-icons', fileBrowserLocalSide: true })),
    ).toMatchObject({ fileBrowserView: 'large-icons', fileBrowserLocalSide: true });
    const unknown = sanitizePreferences(prefs({ fileBrowserView: 'columns', fileBrowserLocalSide: 'yes' }));
    expect(unknown.fileBrowserView).toBeUndefined();
    expect(unknown.fileBrowserLocalSide).toBeUndefined();
  });
});

describe('restoring manual folder order', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores a well-formed order map', () => {
    const input = { sidebarFolderOrder: { root: ['folder:prod'], 'folder:prod': ['folder:prod/eu'] } };
    expect(sanitizePreferences(prefs(input))).toMatchObject(input);
  });

  it('drops an order map that is oversized or the wrong shape', () => {
    expect(
      sanitizePreferences(prefs({ sidebarFolderOrder: { root: [1, 2] } })).sidebarFolderOrder,
    ).toBeUndefined();
    const tooMany = Object.fromEntries(
      Array.from({ length: 501 }, (_entry, i) => [`folder:${i}`, []]),
    );
    expect(
      sanitizePreferences(prefs({ sidebarFolderOrder: tooMany })).sidebarFolderOrder,
    ).toBeUndefined();
  });
});
