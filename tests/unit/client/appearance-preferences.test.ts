import { describe, expect, it } from 'vitest';
import { themeForMode, themePreference } from '../../../client/src/appearance.js';
import {
  DEFAULT_INACTIVE_PANE_DIM_STRENGTH,
  MONO_FONT_FALLBACK,
  TERMINAL_BOX_FONT,
  TERMINAL_SYMBOL_FONT,
  clampInactivePaneDimStrength,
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

describe('Command shortcuts in RDP sessions preference', () => {
  it('defaults to Command copying and pasting as on the Mac', () => {
    expect(usePrefsStore.getInitialState().rdpMacCommandShortcuts).toBe(true);
  });

  it('keeps valid persisted values and drops invalid ones', () => {
    for (const value of [true, false]) {
      expect(migratePrefsState({ rdpMacCommandShortcuts: value }, 23)).toEqual({ rdpMacCommandShortcuts: value });
    }
    expect(migratePrefsState({ rdpMacCommandShortcuts: 'off' }, 23)).toEqual({});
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
