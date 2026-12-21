import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INTERFACE_ZOOM_STEPS,
  MAX_INTERFACE_ZOOM,
  MIN_INTERFACE_ZOOM,
  clampInterfaceZoom,
  interfaceZoomLabel,
} from '../../../client/src/interface-zoom.js';
import { themeForMode, themePreference } from '../../../client/src/appearance.js';
import { DEFAULT_SIDEBAR_WIDTH } from '../../../client/src/sidebar-width.js';
import {
  DEFAULT_INACTIVE_PANE_DIM_STRENGTH,
  DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS,
  MONO_FONT_FALLBACK,
  TERMINAL_BOX_FONT,
  TERMINAL_SYMBOL_FONT,
  clampInactivePaneDimStrength,
  followPrefsFromOtherWindows,
  isLocalShellProfileArray,
  mergePersistedPrefs,
  migratePrefsState,
  paneFocusOpacity,
  terminalFontStack,
  terminalSchemeIdForMode,
  usePrefsStore,
  withoutCustomTerminalScheme,
} from '../../../client/src/state/prefs.js';
import { customSchemeCopyOf } from '../../../client/src/terminal/custom-schemes.js';
import { terminalScheme } from '../../../client/src/terminal/palette.js';
import {
  BUILTIN_HIGHLIGHT_PROFILES,
  NOKIA_SRLINUX_HIGHLIGHT_PROFILE,
  NOKIA_SROS_HIGHLIGHT_PROFILE,
} from '../../../client/src/builtin-highlight-profiles.js';

const ubuntuProfile = {
  id: 'ubuntu',
  name: 'Ubuntu',
  shell: 'wsl.exe',
  args: ['-d', 'Ubuntu'],
  cwd: 'C:\\work',
  startupCommand: 'cd project',
};

describe('command button groups preference', () => {
  const uptime = { id: 'uptime', label: 'Uptime', command: 'uptime', sendEnter: true };

  it('starts with the default group shown', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.commandButtonGroups).toEqual([{ id: 'default', name: 'Default' }]);
    expect(initial.selectedCommandButtonGroup).toBe('default');
  });

  it('keeps buttons saved before groups existed, all in the default group', () => {
    expect(migratePrefsState({ commandButtons: [uptime] }, 16)).toEqual({ commandButtons: [uptime] });
  });

  it('keeps button shortcuts, one button per chord', () => {
    const bound = { ...uptime, shortcut: 'Ctrl+Alt+KeyU' };
    expect(
      migratePrefsState({ commandButtons: [bound, { ...bound, id: 'again' }] }, 16),
    ).toEqual({ commandButtons: [bound, { ...uptime, id: 'again' }] });
  });

  it('repairs groups and buttons instead of discarding them', () => {
    expect(
      migratePrefsState(
        {
          commandButtonGroups: [{ id: 'juniper', name: 'Juniper' }, { id: 'juniper', name: 'Twice' }],
          commandButtons: [
            { ...uptime, groupId: 'juniper', color: 'blue' },
            { ...uptime, id: 'gone', groupId: 'cisco', color: 'neon' },
            { id: 'broken' },
          ],
          selectedCommandButtonGroup: 'cisco',
        },
        16,
      ),
    ).toEqual({
      commandButtonGroups: [
        { id: 'default', name: 'Default' },
        { id: 'juniper', name: 'Juniper' },
      ],
      commandButtons: [
        { ...uptime, groupId: 'juniper', color: 'blue' },
        { ...uptime, id: 'gone' },
      ],
    });
    expect(
      migratePrefsState(
        { commandButtonGroups: [{ id: 'juniper', name: 'Juniper' }], selectedCommandButtonGroup: 'juniper' },
        16,
      ),
    ).toMatchObject({ selectedCommandButtonGroup: 'juniper' });
  });
});

describe('SSH session preferences', () => {
  it('reconnects open tabs by default and leaves remembered Rex and tmux hosts offline', () => {
    const defaults = usePrefsStore.getInitialState();
    expect(defaults.autoReconnectRemote).toBe(true);
    expect(defaults.rexStayConnected).toBe(false);
    const old = migratePrefsState({ rexStayConnected: true, autoReconnectRemote: false }, 21);
    expect(mergePersistedPrefs(old, defaults)).toMatchObject({ rexStayConnected: false, autoReconnectRemote: false });
    expect(migratePrefsState({ rexStayConnected: true }, 22)).toMatchObject({ rexStayConnected: true });
  });
});

describe('SSH keepalive preference', () => {
  it('defaults to a 30-second fallback', () => {
    expect(usePrefsStore.getInitialState().sshKeepaliveIntervalSeconds).toBe(
      DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS,
    );
  });

  it('keeps valid values and drops malformed persisted values', () => {
    expect(migratePrefsState({ sshKeepaliveIntervalSeconds: 60 }, 13)).toEqual({
      sshKeepaliveIntervalSeconds: 60,
    });
    expect(
      migratePrefsState({ sshKeepaliveIntervalSeconds: -1, monoFontSize: 16 }, 13),
    ).toEqual({ monoFontSize: 16 });
  });
});

describe('paste pacing preferences', () => {
  it('sends pastes at once by default', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.pasteLineDelayMs).toBe(0);
    expect(initial.pasteCharDelayMs).toBe(0);
  });

  it('keeps delays in range and drops malformed ones', () => {
    expect(migratePrefsState({ pasteLineDelayMs: 250, pasteCharDelayMs: 5 }, 17)).toEqual({
      pasteLineDelayMs: 250,
      pasteCharDelayMs: 5,
    });
    expect(
      migratePrefsState(
        { pasteLineDelayMs: 10_001, pasteCharDelayMs: 1.5, monoFontSize: 16 },
        17,
      ),
    ).toEqual({ monoFontSize: 16 });
    expect(migratePrefsState({ pasteLineDelayMs: '100', pasteCharDelayMs: -1 }, 17)).toEqual({});
  });
});

describe('close tab on clean exit preference', () => {
  it('is off by default, also for preferences saved before it existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.closeTabOnCleanExit).toBe(false);
    expect(mergePersistedPrefs({ confirmCloseConnected: false }, initial).closeTabOnCleanExit).toBe(false);
  });

  it('drops a stored value that is not a boolean', () => {
    expect(migratePrefsState({ closeTabOnCleanExit: 'yes' }, 17)).not.toHaveProperty('closeTabOnCleanExit');
    expect(migratePrefsState({ closeTabOnCleanExit: true }, 17)).toMatchObject({ closeTabOnCleanExit: true });
  });
});

describe('desktop and device disconnect confirmation', () => {
  it('preserves the former shared preference when upgrading, then allows independent choices', () => {
    expect(usePrefsStore.getInitialState().confirmDisconnectOnClose).toBe(true);
    expect(migratePrefsState({ confirmCloseConnected: false }, 18)).toMatchObject({ confirmDisconnectOnClose: false });
    const saved = { confirmCloseConnected: true, confirmDisconnectOnClose: false };
    expect(migratePrefsState(saved, 18)).toMatchObject(saved);
    expect(migratePrefsState({ confirmDisconnectOnClose: 1 }, 19)).not.toHaveProperty('confirmDisconnectOnClose');
  });
});

describe('close button on Rex and tmux tabs', () => {
  it('asks by default even if the existing end confirmation was disabled', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.keptTabCloseAction).toBe('ask');
    expect(mergePersistedPrefs({ confirmRexEnd: false }, initial).keptTabCloseAction).toBe('ask');
    expect(mergePersistedPrefs({ keptTabCloseAction: 'detach' }, initial).keptTabCloseAction).toBe('detach');
  });

  it('keeps only known choices', () => {
    expect(migratePrefsState({ keptTabCloseAction: 'kill' }, 17)).not.toHaveProperty('keptTabCloseAction');
    for (const keptTabCloseAction of ['ask', 'detach', 'end']) {
      expect(migratePrefsState({ keptTabCloseAction }, 17)).toMatchObject({ keptTabCloseAction });
    }
  });
});

describe('asking before a Rex session or terminal is ended', () => {
  it('is on by default, also for preferences saved before it existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.confirmRexEnd).toBe(true);
    expect(mergePersistedPrefs({ confirmCloseConnected: false }, initial).confirmRexEnd).toBe(true);
    expect(mergePersistedPrefs({ confirmRexEnd: false }, initial).confirmRexEnd).toBe(false);
  });

  it('drops a stored value that is not a boolean', () => {
    expect(migratePrefsState({ confirmRexEnd: 'no' }, 17)).not.toHaveProperty('confirmRexEnd');
    expect(migratePrefsState({ confirmRexEnd: false }, 17)).toMatchObject({ confirmRexEnd: false });
  });
});

describe('links a program in a Rex terminal asks to open', () => {
  it('are asked about first by default, also for preferences saved before the choice existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.rexOpenLinks).toBe('ask');
    expect(mergePersistedPrefs({ confirmRexEnd: false }, initial).rexOpenLinks).toBe('ask');
    expect(mergePersistedPrefs({ rexOpenLinks: 'never' }, initial).rexOpenLinks).toBe('never');
  });

  it('drops a stored value that is none of the choices', () => {
    expect(migratePrefsState({ rexOpenLinks: 'always' }, 17)).not.toHaveProperty('rexOpenLinks');
    expect(migratePrefsState({ rexOpenLinks: true }, 17)).not.toHaveProperty('rexOpenLinks');
    for (const rexOpenLinks of ['ask', 'open', 'never']) {
      expect(migratePrefsState({ rexOpenLinks }, 17)).toMatchObject({ rexOpenLinks });
    }
  });
});

describe('what a new terminal is', () => {
  it('is asked for at the + by default, also for preferences saved before the choice existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.newTerminals).toBe('ask');
    expect(mergePersistedPrefs({ confirmRexEnd: false }, initial).newTerminals).toBe('ask');
    expect(mergePersistedPrefs({ newTerminals: 'rex' }, initial).newTerminals).toBe('rex');
    expect(mergePersistedPrefs({ newTerminals: 'normal' }, initial).newTerminals).toBe('normal');
  });

  it('drops a stored value that is none of the choices', () => {
    expect(migratePrefsState({ newTerminals: 'screen' }, 17)).not.toHaveProperty('newTerminals');
    expect(migratePrefsState({ newTerminals: true }, 17)).not.toHaveProperty('newTerminals');
    for (const newTerminals of ['normal', 'rex', 'tmux', 'ask']) {
      expect(migratePrefsState({ newTerminals }, 17)).toMatchObject({ newTerminals });
    }
  });
});

describe('look-alike paste preference', () => {
  it('is on by default, also for preferences saved before it existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.pasteWarnLookalikes).toBe(true);
    expect(mergePersistedPrefs({ pasteWarnMultiline: false }, initial).pasteWarnLookalikes).toBe(true);
  });
});

describe('appearance preference', () => {
  it('defaults new installations to the system appearance', () => {
    const prefs = usePrefsStore.getInitialState();
    expect(prefs.themeMode).toBe('os');
    expect(themeForMode(prefs, 'light').id).toBe('light');
    expect(themeForMode(prefs, 'dark').id).toBe('dark');
  });

  it.each(['light', 'dark', 'os'])('preserves the original palettes when upgrading from %s', (themeMode) => {
    const saved = { themeMode, lightTerminalScheme: 'vscode-light', darkTerminalScheme: 'vscode-dark' };
    const prefs = mergePersistedPrefs(migratePrefsState(saved, 19), usePrefsStore.getInitialState());
    expect(prefs.themeMode).toBe(themeMode);
    expect(prefs.lightTheme).toBe('light');
    expect(prefs.darkTheme).toBe('dark');
    expect(terminalSchemeIdForMode(prefs, 'light')).toBe('vscode-light');
    expect(terminalSchemeIdForMode(prefs, 'dark')).toBe('vscode-dark');
    expect(migratePrefsState({ ...saved, darkTheme: 'nord' }, 19)).toMatchObject({ darkTheme: 'nord' });
  });

  it.each(['graphite', 'classic', 'dark'])('updates the old Cloud and %s pair only once', (darkTheme) => {
    const saved = { themeMode: 'light', lightTheme: 'cloud', darkTheme, lightTerminalScheme: 'paper' };
    expect(migratePrefsState(saved, 20)).toEqual({ ...saved, lightTheme: 'light', darkTheme: 'dark' });
    expect(migratePrefsState({ ...saved, darkTheme: 'dark' }, 21)).toEqual({ ...saved, darkTheme: 'dark' });
  });

  it('keeps custom pairs and replaces removed themes independently', () => {
    const custom = { darkTheme: 'nord', lightTheme: 'cloud' };
    expect(migratePrefsState(custom, 20)).toEqual(custom);
    expect(migratePrefsState({ lightTheme: 'latte', darkTheme: 'graphite' }, 20))
      .toEqual({ lightTheme: 'latte', darkTheme: 'dark' });
  });

  it('keeps the original Dark palette selected after the rename', () => {
    const saved = { themeMode: 'dark', darkTheme: 'classic' };
    const restored = mergePersistedPrefs(saved, usePrefsStore.getInitialState());
    expect(restored.darkTheme).toBe('dark');
    expect(themeForMode(restored, 'dark').name).toBe('Dark');
  });

  it('remembers each mode independently and ignores wrong-mode or unknown themes', () => {
    const prefs = { lightTheme: 'linen', darkTheme: 'fjord' } as const;
    expect(migratePrefsState(prefs, 19)).toEqual(prefs);
    const cloud = themeForMode({ lightTheme: 'cloud' }, 'light');
    expect({ ...prefs, ...themePreference(cloud) }).toEqual({ lightTheme: 'cloud', darkTheme: 'fjord' });
    const invalid = { lightTheme: 'fjord', darkTheme: 'missing' };
    expect(migratePrefsState(invalid, 19)).toEqual({});
    const merged = mergePersistedPrefs(invalid, usePrefsStore.getInitialState());
    expect(themeForMode(merged, 'light').id).toBe('light');
    expect(themeForMode(merged, 'dark').id).toBe('dark');
  });

  it.each(['light', 'dark'] as const)(
    'retains an existing explicit %s preference during migration',
    (themeMode) => {
      expect(migratePrefsState({ themeMode }, 0)).toMatchObject({ themeMode });
    },
  );

  it('falls back to System when a persisted preference is invalid', () => {
    expect(migratePrefsState({ themeMode: 'sepia', monoFontSize: 16 }, 7)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('layout preferences', () => {
  it('docks the sidebar on the left and the command bar on top by default', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.sidebarPosition).toBe('left');
    expect(initial.commandBarPosition).toBe('top');
  });

  it('keeps valid positions during migration', () => {
    expect(
      migratePrefsState({ sidebarPosition: 'right', commandBarPosition: 'bottom' }, 16),
    ).toEqual({ sidebarPosition: 'right', commandBarPosition: 'bottom' });
  });

  it('shows a sidebar that was hidden before it held the rail, once', () => {
    expect(migratePrefsState({ sidebarCollapsed: true, monoFontSize: 16 }, 17)).toEqual({
      monoFontSize: 16,
    });
    // Hidden again in the new layout, it stays hidden.
    expect(migratePrefsState({ sidebarCollapsed: true }, 18)).toEqual({ sidebarCollapsed: true });
  });

  it('forgets where the file browser used to dock and how wide it was there', () => {
    for (const fileBrowserPosition of ['pane', 'sidebar']) {
      expect(
        migratePrefsState({ fileBrowserPosition, sftpPanelWidth: 420, monoFontSize: 16 }, 17),
      ).toEqual({ monoFontSize: 16 });
    }
  });

  it('falls back to the defaults when a persisted position is invalid', () => {
    expect(
      migratePrefsState(
        {
          sidebarPosition: 'bottom',
          commandBarPosition: 'left',
          monoFontSize: 16,
        },
        16,
      ),
    ).toEqual({ monoFontSize: 16 });
  });
});

describe('sidebar layout preferences', () => {
  it('starts with an unpinned rail, the folder tree and cards arranged by folder', () => {
    expect(usePrefsStore.getInitialState()).toMatchObject({
      sidebarRailPinned: false,
      sidebarHostView: 'tree',
      sidebarHostGrouping: 'recent',
      hostsTabView: 'cards',
      hostsTabSort: { descending: false },
    });
  });

  it('keeps valid choices during migration', () => {
    const saved = {
      sidebarRailPinned: true,
      sidebarHostView: 'scope',
      sidebarHostGrouping: 'kind',
      hostsTabView: 'table',
      hostsTabSort: { column: 'lastUsed', descending: true },
    };
    expect(migratePrefsState(saved, 17)).toEqual(saved);
  });

  it('drops what it cannot read and falls back to the defaults', () => {
    expect(
      migratePrefsState(
        {
          sidebarRailPinned: 'yes',
          sidebarHostView: 'grid',
          sidebarHostGrouping: 'color',
          hostsTabView: 'list',
          hostsTabSort: { column: 'owner', descending: false },
          monoFontSize: 16,
        },
        17,
      ),
    ).toEqual({ monoFontSize: 16 });
  });
});

describe('sidebar open gesture preference', () => {
  it('opens sidebar entries on a single click by default', () => {
    expect(usePrefsStore.getInitialState().sidebarOpenGesture).toBe('click');
  });

  it.each(['click', 'double-click'] as const)(
    'keeps the valid %s gesture during migration',
    (sidebarOpenGesture) => {
      expect(migratePrefsState({ sidebarOpenGesture }, 16)).toEqual({ sidebarOpenGesture });
    },
  );

  it('drops a malformed persisted gesture', () => {
    expect(migratePrefsState({ sidebarOpenGesture: 'triple-click', monoFontSize: 16 }, 16)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('file browser open gesture preference', () => {
  it('opens files and folders on a single click by default, also for preferences saved before it existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.fileBrowserOpenGesture).toBe('click');
    expect(mergePersistedPrefs({ sftpPanelWidth: 420 }, initial).fileBrowserOpenGesture).toBe('click');
  });

  it.each(['click', 'double-click'] as const)(
    'keeps the valid %s gesture during migration',
    (fileBrowserOpenGesture) => {
      expect(migratePrefsState({ fileBrowserOpenGesture }, 18)).toEqual({ fileBrowserOpenGesture });
    },
  );

  it('drops a malformed persisted gesture', () => {
    expect(migratePrefsState({ fileBrowserOpenGesture: 'hover', monoFontSize: 16 }, 18)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('file browser hidden files preference', () => {
  it('lists hidden files by default, also for preferences saved before it existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.showHiddenFiles).toBe(true);
    expect(mergePersistedPrefs({ sftpPanelWidth: 420 }, initial).showHiddenFiles).toBe(true);
  });

  it('drops a stored value that is not a boolean', () => {
    expect(migratePrefsState({ showHiddenFiles: 'no' }, 17)).not.toHaveProperty('showHiddenFiles');
    expect(migratePrefsState({ showHiddenFiles: false }, 17)).toMatchObject({ showHiddenFiles: false });
  });
});

describe('file browser layout preferences', () => {
  it('starts as one list of details, also for preferences saved before the views existed', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.fileBrowserView).toBe('details');
    expect(initial.fileBrowserLocalSide).toBe(false);
    expect(mergePersistedPrefs({ sftpPanelWidth: 420 }, initial)).toMatchObject({
      fileBrowserView: 'details',
      fileBrowserLocalSide: false,
    });
  });

  it.each(['details', 'tree', 'icons', 'large-icons'] as const)('keeps the %s view', (fileBrowserView) => {
    expect(migratePrefsState({ fileBrowserView, fileBrowserLocalSide: true }, 18)).toEqual({
      fileBrowserView,
      fileBrowserLocalSide: true,
    });
  });

  it('drops a view it does not know and a side that is not a boolean', () => {
    expect(migratePrefsState({ fileBrowserView: 'columns', fileBrowserLocalSide: 'yes', monoFontSize: 16 }, 18)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('status bar preferences', () => {
  it('starts shown, with every item chosen in bar order', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.showStatusBar).toBe(true);
    expect(initial.statusBarItems).toEqual([
      'hostname',
      'os',
      'cpu',
      'memory',
      'disk',
      'network',
      'uptime',
      'users',
    ]);
  });

  it('keeps valid persisted values during migration', () => {
    expect(
      migratePrefsState({ showStatusBar: true, statusBarItems: ['cpu', 'disk'] }, 17),
    ).toEqual({ showStatusBar: true, statusBarItems: ['cpu', 'disk'] });
    expect(migratePrefsState({ statusBarItems: [] }, 17)).toEqual({ statusBarItems: [] });
  });

  it('drops a malformed switch or item list', () => {
    expect(
      migratePrefsState(
        { showStatusBar: 'yes', statusBarItems: ['cpu', 'temperature'], monoFontSize: 16 },
        17,
      ),
    ).toEqual({ monoFontSize: 16 });
    expect(migratePrefsState({ statusBarItems: ['cpu', 'cpu'] }, 17)).toEqual({});
  });
});

describe('terminal file link activation preference', () => {
  it('defaults to Alt + left click so normal terminal selection remains available', () => {
    expect(usePrefsStore.getInitialState().terminalFileLinkActivation).toBe('alt');
  });

  it.each(['direct', 'alt', 'ctrl', 'meta'] as const)(
    'keeps the valid %s activation setting during migration',
    (terminalFileLinkActivation) => {
      expect(migratePrefsState({ terminalFileLinkActivation }, 12)).toEqual({
        terminalFileLinkActivation,
      });
    },
  );

  it('drops malformed persisted activation settings', () => {
    expect(
      migratePrefsState({ terminalFileLinkActivation: 'double-click', monoFontSize: 16 }, 12),
    ).toEqual({ monoFontSize: 16 });
  });
});

describe('split pane focus preferences', () => {
  it('leaves both indicators off by default with dimming set to 15%', () => {
    const initial = usePrefsStore.getInitialState();
    expect(initial.activePaneBorder).toBe(false);
    expect(initial.dimInactivePanes).toBe(false);
    expect(initial.inactivePaneDimStrength).toBe(DEFAULT_INACTIVE_PANE_DIM_STRENGTH);
  });

  it('keeps valid choices and drops malformed persisted values', () => {
    expect(
      migratePrefsState(
        { activePaneBorder: false, dimInactivePanes: true, inactivePaneDimStrength: 0.4 },
        10,
      ),
    ).toEqual({ activePaneBorder: false, dimInactivePanes: true, inactivePaneDimStrength: 0.4 });
    expect(
      migratePrefsState(
        { activePaneBorder: 'yes', dimInactivePanes: 1, inactivePaneDimStrength: 0.95 },
        10,
      ),
    ).toEqual({});
  });

  it('dims only inactive panes and bounds presentation opacity', () => {
    expect(paneFocusOpacity(true, true, 0.4)).toBe(1);
    expect(paneFocusOpacity(false, false, 0.4)).toBe(1);
    expect(paneFocusOpacity(false, true, 0.4)).toBe(0.6);
    expect(clampInactivePaneDimStrength(Number.NaN)).toBe(DEFAULT_INACTIVE_PANE_DIM_STRENGTH);
    expect(paneFocusOpacity(false, true, 1)).toBe(0.4);
  });
});

describe('GPU renderer preference', () => {
  it('defaults to the GPU renderer', () => {
    expect(usePrefsStore.getInitialState().webglRenderer).toBe(true);
  });

  it('keeps a boolean choice and drops malformed persisted values', () => {
    expect(migratePrefsState({ webglRenderer: true }, 12)).toEqual({ webglRenderer: true });
    expect(migratePrefsState({ webglRenderer: 'off', monoFontSize: 16 }, 12)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('SSH session summary preference', () => {
  it('is off until the user asks for it', () => {
    expect(usePrefsStore.getInitialState().sshSessionSummary).toBe(false);
  });

  it('keeps a boolean choice and drops malformed persisted values', () => {
    expect(migratePrefsState({ sshSessionSummary: true }, 16)).toEqual({ sshSessionSummary: true });
    expect(migratePrefsState({ sshSessionSummary: 'yes', monoFontSize: 16 }, 16)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('new-host and password prompt defaults', () => {
  it('keep the current behavior until the user changes them', () => {
    expect(usePrefsStore.getInitialState()).toMatchObject({
      rememberPasswordsByDefault: false,
      newSshHostStorage: 'openssh',
    });
  });

  it('keep valid choices and drop malformed persisted values', () => {
    expect(
      migratePrefsState({ rememberPasswordsByDefault: true, newSshHostStorage: 'muxus' }, 16),
    ).toEqual({ rememberPasswordsByDefault: true, newSshHostStorage: 'muxus' });
    expect(
      migratePrefsState(
        { rememberPasswordsByDefault: 'yes', newSshHostStorage: 'database', monoFontSize: 16 },
        16,
      ),
    ).toEqual({ monoFontSize: 16 });
  });
});

describe('tab number visibility preference', () => {
  it('defaults to revealing numbers while the tab modifier is held', () => {
    expect(usePrefsStore.getInitialState().tabNumberVisibility).toBe('shortcut');
  });

  it('keeps valid persisted values and drops invalid ones', () => {
    expect(migratePrefsState({ tabNumberVisibility: 'always' }, 9)).toEqual({
      tabNumberVisibility: 'always',
    });
    expect(migratePrefsState({ tabNumberVisibility: 'sometimes' }, 9)).toEqual({});
    expect(migratePrefsState({ tabNumberVisibility: 'never' }, 9)).toEqual({});
  });
});

describe('Option as Meta preference', () => {
  it('defaults to Option typing characters', () => {
    expect(usePrefsStore.getInitialState().macOptionAsMeta).toBe('off');
  });

  it('keeps valid persisted values and drops invalid ones', () => {
    for (const value of ['off', 'left', 'right', 'both']) {
      expect(migratePrefsState({ macOptionAsMeta: value }, 9)).toEqual({ macOptionAsMeta: value });
    }
    expect(migratePrefsState({ macOptionAsMeta: true }, 9)).toEqual({});
    expect(migratePrefsState({ macOptionAsMeta: 'meta' }, 9)).toEqual({});
  });
});

describe('terminal color scheme preferences', () => {
  it('defaults new installations to matching light and dark schemes', () => {
    const initial = usePrefsStore.getInitialState();
    expect(terminalSchemeIdForMode(initial, 'light')).toBe('vscode-light');
    expect(terminalSchemeIdForMode(initial, 'dark')).toBe('vscode-dark');
    const changed = { ...initial, lightTheme: 'linen', darkTheme: 'fjord' } as const;
    expect(terminalSchemeIdForMode(changed, 'light')).toBe('paper');
    expect(terminalSchemeIdForMode(changed, 'dark')).toBe('nord');
    expect(terminalSchemeIdForMode({ ...changed, darkTerminalScheme: 'dracula' }, 'dark')).toBe('dracula');
  });

  it('moves the old default pair to automatic matching and preserves pinned schemes', () => {
    const defaults = { lightTerminalScheme: 'vscode-light', darkTerminalScheme: 'vscode-dark' };
    expect(migratePrefsState(defaults, 19)).toEqual({ lightTerminalScheme: '', darkTerminalScheme: '' });
    expect(migratePrefsState(defaults, 20)).toEqual(defaults);
    const customized = { ...defaults, darkTerminalScheme: 'scheme-custom' };
    expect(migratePrefsState(customized, 19)).toEqual(customized);
  });

  it.each(['dracula', 'nord'] as const)('matches the %s terminal unless a scheme is pinned', (darkTheme) => {
    const prefs = { ...usePrefsStore.getInitialState(), lightTheme: 'latte', darkTheme } as const;
    expect(terminalSchemeIdForMode(prefs, 'light')).toBe('catppuccin-latte');
    expect(terminalSchemeIdForMode(prefs, 'dark')).toBe(darkTheme);
    expect(terminalSchemeIdForMode({ ...prefs, darkTerminalScheme: 'monokai' }, 'dark')).toBe('monokai');
  });

  it('selects the scheme for the effective appearance', () => {
    const prefs = { lightTerminalScheme: 'paper', darkTerminalScheme: 'dracula' };
    expect(terminalSchemeIdForMode(prefs, 'light')).toBe('paper');
    expect(terminalSchemeIdForMode(prefs, 'dark')).toBe('dracula');
  });

  it('migrates a single saved scheme into both appearances', () => {
    expect(migratePrefsState({ terminalScheme: 'nord' }, 8)).toEqual({
      lightTerminalScheme: 'nord',
      darkTerminalScheme: 'nord',
    });
  });

  it('keeps split selections when reprocessing an older snapshot', () => {
    expect(
      migratePrefsState(
        {
          terminalScheme: 'nord',
          lightTerminalScheme: 'paper',
          darkTerminalScheme: 'dracula',
        },
        8,
      ),
    ).toEqual({
      lightTerminalScheme: 'paper',
      darkTerminalScheme: 'dracula',
    });
  });
});

describe('custom terminal color scheme preferences', () => {
  const custom = customSchemeCopyOf(terminalScheme('nord'), []);

  it('starts without custom schemes', () => {
    expect(usePrefsStore.getInitialState().customTerminalSchemes).toEqual([]);
  });

  it('keeps valid custom schemes and drops a malformed list during migration', () => {
    expect(migratePrefsState({ customTerminalSchemes: [custom] }, 16)).toEqual({
      customTerminalSchemes: [custom],
    });
    expect(
      migratePrefsState(
        { customTerminalSchemes: [{ ...custom, colors: { background: '#000000' } }] },
        16,
      ),
    ).toEqual({});
  });

  it('returns a terminal theme to its default when its custom scheme is deleted', () => {
    const other = customSchemeCopyOf(terminalScheme('paper'), [custom]);

    expect(
      withoutCustomTerminalScheme(
        {
          customTerminalSchemes: [custom, other],
          lightTerminalScheme: other.id,
          darkTerminalScheme: custom.id,
        },
        custom.id,
      ),
    ).toEqual({ customTerminalSchemes: [other], darkTerminalScheme: '' });
    expect(
      withoutCustomTerminalScheme(
        {
          customTerminalSchemes: [custom, other],
          lightTerminalScheme: other.id,
          darkTerminalScheme: 'dracula',
        },
        other.id,
      ),
    ).toEqual({ customTerminalSchemes: [custom], lightTerminalScheme: '' });
  });
});

describe('terminalFontStack', () => {
  it('always includes the bundled Nerd Font symbol fallback', () => {
    expect(MONO_FONT_FALLBACK).toContain('"Pure Nerd Font"');
    expect(terminalFontStack('Iosevka')).toBe(`Iosevka, ${MONO_FONT_FALLBACK}`);
  });

  it('takes box drawing from the bundled cell-sized face before the symbol font', () => {
    const families = MONO_FONT_FALLBACK.split(', ');
    expect(families.indexOf(TERMINAL_BOX_FONT)).toBe(families.indexOf('"JetBrains Mono"') + 1);
    expect(families.indexOf(TERMINAL_BOX_FONT)).toBeLessThan(families.indexOf(TERMINAL_SYMBOL_FONT));
  });

  it('does not duplicate the bundled default font', () => {
    expect(terminalFontStack('JetBrains Mono')).toBe(MONO_FONT_FALLBACK);
    expect(terminalFontStack('"JetBrains Mono"')).toBe(MONO_FONT_FALLBACK);
    expect(terminalFontStack('monospace')).toBe(MONO_FONT_FALLBACK);
    expect(terminalFontStack('  ')).toBe(MONO_FONT_FALLBACK);
  });

  it('quotes custom family names containing spaces', () => {
    expect(terminalFontStack('Cascadia Code')).toBe(`"Cascadia Code", ${MONO_FONT_FALLBACK}`);
  });
});

describe('migratePrefsState folder preferences', () => {
  it('keeps well-formed folder state', () => {
    const persisted = {
      sidebarCollapsedFolders: ['folder:prod'],
      sidebarEmptyFolders: ['Prod/EU'],
      sidebarFolderStyles: { 'folder:prod': { color: '#ef5350', icon: 'cloud' } },
    };

    expect(migratePrefsState(persisted, 4)).toEqual(persisted);
  });

  it('drops folder state of the wrong shape so readers get the defaults', () => {
    const persisted = {
      monoFontSize: 16,
      sidebarCollapsedFolders: 'folder:prod',
      sidebarEmptyFolders: [1, 2],
      sidebarFolderStyles: { 'folder:prod': 'red' },
    };

    expect(migratePrefsState(persisted, 4)).toEqual({ monoFontSize: 16 });
    // The stored snapshot itself is left untouched.
    expect(persisted.sidebarCollapsedFolders).toBe('folder:prod');
  });

  it('rejects a style record carrying unknown keys', () => {
    const migrated = migratePrefsState(
      { sidebarFolderStyles: { 'folder:prod': { colour: '#ef5350' } } },
      4,
    ) as Record<string, unknown>;

    expect(migrated.sidebarFolderStyles).toBeUndefined();
  });
});

describe('migratePrefsState sidebar width', () => {
  it('widens a stored copy of the old default but keeps a dragged width', () => {
    expect(migratePrefsState({ sidebarWidth: 248 }, 5)).toEqual({
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    });
    expect(migratePrefsState({ sidebarWidth: 320 }, 5)).toEqual({ sidebarWidth: 320 });
    expect(migratePrefsState({ sidebarWidth: 248 }, 6)).toEqual({ sidebarWidth: 248 });
  });
});

describe('migratePrefsState', () => {
  it('removes the retired TERM preference without mutating the snapshot', () => {
    const persisted = { termName: 'xterm-kitty', monoFontSize: 16 };

    expect(migratePrefsState(persisted, 1)).toEqual({
      monoFontSize: 16,
    });
    expect(persisted.termName).toBe('xterm-kitty');
  });

  it('removes every legacy TERM override', () => {
    expect(migratePrefsState({ termName: 'screen-256color' }, 2)).toEqual({});
  });

  it('still applies the original color-scheme migration', () => {
    expect(migratePrefsState({ terminalScheme: 'muxus', termName: 'xterm-kitty' }, 0)).toEqual({
      lightTerminalScheme: 'vscode-dark',
      darkTerminalScheme: 'vscode-dark',
    });
  });
});

describe('local shell profile preferences', () => {
  it('keeps complete profiles and rejects duplicate IDs', () => {
    expect(isLocalShellProfileArray([ubuntuProfile])).toBe(true);
    expect(isLocalShellProfileArray([ubuntuProfile, { ...ubuntuProfile }])).toBe(false);
  });

  it('drops malformed persisted profiles without changing other preferences', () => {
    expect(
      migratePrefsState(
        {
          monoFontSize: 16,
          localShellProfiles: [{ ...ubuntuProfile, args: '-d Ubuntu' }],
        },
        6,
      ),
    ).toEqual({ monoFontSize: 16 });
  });

  it('lists installed WSL distributions unless turned off', () => {
    expect(usePrefsStore.getInitialState().showWslDistributions).toBe(true);
    expect(migratePrefsState({ showWslDistributions: false }, 16)).toEqual({
      showWslDistributions: false,
    });
    expect(migratePrefsState({ showWslDistributions: 'no', monoFontSize: 16 }, 16)).toEqual({
      monoFontSize: 16,
    });
  });
});

describe('keyword highlighting profile preferences', () => {
  const profile = {
    id: 'nokia-sros',
    name: 'Nokia SR OS',
    rules: [
      {
        id: 'alarm',
        keyword: 'MAJOR',
        foreground: '#ffffff',
        background: '#b91c1c',
        caseSensitive: true,
        wholeWord: true,
      },
    ],
  };

  // Also covers a built-in profile the user deleted after v15 seeded it.
  it('keeps valid reusable profiles during preference migration', () => {
    expect(migratePrefsState({ keywordHighlightProfiles: [profile] }, 15)).toEqual({
      keywordHighlightProfiles: [profile],
    });
  });

  it('ships the built-in profiles with new installations', () => {
    expect(usePrefsStore.getState().keywordHighlightProfiles).toEqual(
      BUILTIN_HIGHLIGHT_PROFILES,
    );
  });

  it('names built-in rules that an earlier build seeded without names', () => {
    const seeded = {
      ...NOKIA_SROS_HIGHLIGHT_PROFILE,
      rules: NOKIA_SROS_HIGHLIGHT_PROFILE.rules.map(({ name: _name, ...rule }) => rule),
    };
    expect(migratePrefsState({ keywordHighlightProfiles: [seeded] }, 15)).toEqual({
      keywordHighlightProfiles: [NOKIA_SROS_HIGHLIGHT_PROFILE],
    });
  });

  it('adds built-in profiles once to an existing installation, keeping edited copies', () => {
    const edited = { ...NOKIA_SROS_HIGHLIGHT_PROFILE, name: 'Edge SR OS', rules: [] };
    expect(migratePrefsState({ keywordHighlightProfiles: [profile, edited] }, 14)).toEqual({
      keywordHighlightProfiles: [profile, edited, NOKIA_SRLINUX_HIGHLIGHT_PROFILE],
    });
  });

  it('drops malformed reusable profiles without changing other preferences', () => {
    expect(
      migratePrefsState(
        {
          monoFontSize: 16,
          keywordHighlightProfiles: [{ ...profile, rules: [{ ...profile.rules[0], foreground: 'red' }] }],
        },
        11,
      ),
    ).toEqual({ monoFontSize: 16 });
  });
});

describe('interface zoom', () => {
  it('keeps the window scale inside a usable range', () => {
    expect(clampInterfaceZoom(1)).toBe(1);
    expect(clampInterfaceZoom(0.1)).toBe(MIN_INTERFACE_ZOOM);
    expect(clampInterfaceZoom(9)).toBe(MAX_INTERFACE_ZOOM);
    expect(clampInterfaceZoom(Number.NaN)).toBe(1);
  });

  it('offers 100% as a step and labels steps as percentages', () => {
    expect(INTERFACE_ZOOM_STEPS).toContain(1);
    expect(INTERFACE_ZOOM_STEPS.every((step) => clampInterfaceZoom(step) === step)).toBe(true);
    expect(interfaceZoomLabel(1.25)).toBe('125%');
  });
});

describe('migratePrefsState folder order', () => {
  it('keeps a well-formed order map', () => {
    const persisted = { sidebarFolderOrder: { root: ['folder:prod', 'folder:lab'] } };
    expect(migratePrefsState(persisted, 4)).toEqual(persisted);
  });

  it('drops an order map of the wrong shape', () => {
    const migrated = migratePrefsState(
      { sidebarFolderOrder: { root: 'folder:prod' } },
      4,
    ) as Record<string, unknown>;
    expect(migrated.sidebarFolderOrder).toBeUndefined();
  });
});

describe('preferences shared between windows', () => {
  const version = usePrefsStore.persist.getOptions().version;

  function savedCopy(patch: Record<string, unknown>): string {
    return JSON.stringify({ state: { ...usePrefsStore.getState(), ...patch }, version });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    usePrefsStore.setState(usePrefsStore.getInitialState(), true);
  });

  it('keeps live arrays and maps for values that did not change', () => {
    const current = usePrefsStore.getState();
    const merged = mergePersistedPrefs(
      JSON.parse(savedCopy({ themeMode: 'dark', commandButtons: [] })).state,
      current,
    );

    expect(merged.themeMode).toBe('dark');
    expect(merged.keywordHighlightProfiles).toBe(current.keywordHighlightProfiles);
    expect(merged.commandButtons).toBe(current.commandButtons);
    expect(merged.sidebarFolderStyles).toBe(current.sidebarFolderStyles);
    expect(merged.set).toBe(current.set);
  });

  it('takes what another desktop window saved, without saving it again', () => {
    const saved = new Map<string, string>();
    const listeners = new Set<(name: string) => void>();
    const setItem = vi.fn();
    vi.stubGlobal('window', {
      muxusDesktop: {
        stateStorage: {
          getItem: (name: string) => saved.get(name) ?? null,
          setItem,
          removeItem: vi.fn(),
          onChange(callback: (name: string) => void) {
            listeners.add(callback);
            return () => listeners.delete(callback);
          },
        },
      },
    });
    const before = usePrefsStore.getState();
    const stop = followPrefsFromOtherWindows();

    saved.set('muxus-prefs', savedCopy({ themeMode: 'dark', monoFontSize: 16 }));
    for (const listener of listeners) listener('muxus-last-backup');
    expect(usePrefsStore.getState().themeMode).toBe('os');

    for (const listener of listeners) listener('muxus-prefs');
    const after = usePrefsStore.getState();
    expect(after.themeMode).toBe('dark');
    expect(after.monoFontSize).toBe(16);
    expect(after.keywordHighlightProfiles).toBe(before.keywordHighlightProfiles);
    expect(setItem).not.toHaveBeenCalled();

    stop();
    expect(listeners.size).toBe(0);
  });

  it('follows other browser tabs through the storage event', () => {
    const storage = new Map<string, string>();
    const listeners = new Set<(event: { key: string | null }) => void>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (name: string) => storage.get(name) ?? null,
        setItem: (name: string, value: string) => storage.set(name, value),
        removeItem: (name: string) => storage.delete(name),
      },
      addEventListener: (type: string, listener: (event: { key: string | null }) => void) => {
        if (type === 'storage') listeners.add(listener);
      },
      removeEventListener: (type: string, listener: (event: { key: string | null }) => void) => {
        if (type === 'storage') listeners.delete(listener);
      },
    });
    const stop = followPrefsFromOtherWindows();

    storage.set('muxus-prefs', savedCopy({ sidebarPosition: 'right' }));
    for (const listener of listeners) listener({ key: 'muxus-prefs' });
    expect(usePrefsStore.getState().sidebarPosition).toBe('right');

    stop();
    expect(listeners.size).toBe(0);
  });
});
