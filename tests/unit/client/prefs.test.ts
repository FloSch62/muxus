import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INTERFACE_ZOOM_STEPS,
  MAX_INTERFACE_ZOOM,
  MIN_INTERFACE_ZOOM,
  clampInterfaceZoom,
  interfaceZoomLabel,
} from '../../../client/src/interface-zoom.js';
import { DEFAULT_SIDEBAR_WIDTH } from '../../../client/src/sidebar-width.js';
import {
  DEFAULT_SSH_KEEPALIVE_INTERVAL_SECONDS,
  followPrefsFromOtherWindows,
  isLocalShellProfileArray,
  mergePersistedPrefs,
  migratePrefsState,
  usePrefsStore,
} from '../../../client/src/state/prefs.js';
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

describe('migratePrefsState monitor columns', () => {
  const previousDefault = ['latency', 'cpu', 'load', 'memory', 'disk', 'diskIo', 'network', 'uptime'];

  it('hides Uptime for those who never chose columns', () => {
    const defaults = usePrefsStore.getInitialState();
    for (const persisted of [{}, { monitorColumns: previousDefault }]) {
      const merged = mergePersistedPrefs(migratePrefsState(persisted, 22), defaults);
      expect(merged.monitorColumns).toEqual(['latency', 'cpu', 'load', 'memory', 'disk', 'diskIo', 'network']);
    }
  });

  it('keeps chosen columns as they are, and Uptime once it is turned on again', () => {
    for (const monitorColumns of [['cpu', 'uptime'], [...previousDefault, 'os'], []]) {
      expect(migratePrefsState({ monitorColumns }, 22)).toEqual({ monitorColumns });
    }
    expect(migratePrefsState({ monitorColumns: previousDefault }, 23)).toEqual({ monitorColumns: previousDefault });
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
