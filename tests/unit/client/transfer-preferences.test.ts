import { apiFetchMock, mockBackupSnapshot } from './transfer-fixtures.js';
import { describe, expect, it } from 'vitest';
import {
  createBackupDocument,
  sanitizePreferences,
  type BackupPreferences,
} from '../../../client/src/data-transfer.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';
import { customSchemeCopyOf } from '../../../client/src/terminal/custom-schemes.js';
import { terminalScheme } from '../../../client/src/terminal/palette.js';

describe('backing up preferences', () => {
  it('keeps a secret command button as a reference to the vault', async () => {
    const enable = {
      id: 'enable',
      label: 'Enable',
      command: '',
      sendEnter: true,
      secretId: 'vault-secret-1',
      shortcut: 'Ctrl+Alt+KeyE',
    };
    usePrefsStore.setState({ commandButtons: [enable] });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.commandButtons).toEqual([enable]);
    // The backup never asks the vault for anything.
    expect(apiFetchMock.mock.calls.map(([url]) => String(url))).not.toContainEqual(
      expect.stringContaining('/api/password-vault'),
    );
    expect(
      sanitizePreferences({ commandButtons: [enable] } as unknown as BackupPreferences).commandButtons,
    ).toEqual([enable]);
    usePrefsStore.setState({ commandButtons: [] });
  });

  it('includes display and update-notification choices', async () => {
    usePrefsStore.setState({
      notifyOnNewVersion: false,
      showCommandBar: false,
      commandBarPosition: 'bottom',
      sidebarPosition: 'right',
      sidebarOpenGesture: 'double-click',
      showStatusBar: true,
      statusBarItems: ['memory', 'network'],
      backgroundColor: '#102030',
      lightTerminalScheme: 'paper',
      darkTerminalScheme: 'dracula',
      activePaneBorder: false,
      dimInactivePanes: true,
      inactivePaneDimStrength: 0.35,
      terminalFileLinkActivation: 'ctrl',
    });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.notifyOnNewVersion).toBe(false);
    expect(document.data.preferences.backgroundColor).toBe('#102030');
    expect(document.data.preferences.showCommandBar).toBe(false);
    expect(document.data.preferences.commandBarPosition).toBe('bottom');
    expect(document.data.preferences.sidebarPosition).toBe('right');
    expect(document.data.preferences.sidebarOpenGesture).toBe('double-click');
    expect(document.data.preferences.showStatusBar).toBe(true);
    expect(document.data.preferences.statusBarItems).toEqual(['memory', 'network']);
    expect(document.data.preferences.lightTerminalScheme).toBe('paper');
    expect(document.data.preferences.darkTerminalScheme).toBe('dracula');
    expect(document.data.preferences.activePaneBorder).toBe(false);
    expect(document.data.preferences.dimInactivePanes).toBe(true);
    expect(document.data.preferences.inactivePaneDimStrength).toBe(0.35);
    expect(document.data.preferences.terminalFileLinkActivation).toBe('ctrl');
  });

  it('round-trips both window themes and a mix of automatic and pinned terminal colors', async () => {
    const themes = {
      lightTheme: 'linen',
      darkTheme: 'fjord',
      lightTerminalScheme: '',
      darkTerminalScheme: 'dracula',
    } as const;
    usePrefsStore.setState(themes);
    mockBackupSnapshot();

    const document = await createBackupDocument();
    expect(sanitizePreferences(document.data.preferences)).toMatchObject(themes);
  });

  it('includes custom terminal color schemes', async () => {
    const custom = customSchemeCopyOf(terminalScheme('nord'), []);
    usePrefsStore.setState({ customTerminalSchemes: [custom], darkTerminalScheme: custom.id });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.customTerminalSchemes).toEqual([custom]);
    expect(document.data.preferences.darkTerminalScheme).toBe(custom.id);
  });

  it('includes saved local shell profiles and their default selection', async () => {
    usePrefsStore.setState({
      localShellProfiles: [
        {
          id: 'ubuntu',
          name: 'Ubuntu',
          shell: 'wsl.exe',
          args: ['-d', 'Ubuntu'],
          cwd: 'C:\\work',
          startupCommand: 'cd project',
        },
      ],
      defaultLocalShellProfileId: 'ubuntu',
      showWslDistributions: false,
    });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.localShellProfiles).toHaveLength(1);
    expect(document.data.preferences.defaultLocalShellProfileId).toBe('ubuntu');
    expect(document.data.preferences.showWslDistributions).toBe(false);
  });

  it('includes reusable keyword highlighting profiles', async () => {
    const profile = {
      id: 'nokia-sros',
      name: 'Nokia SR OS',
      rules: [
        {
          id: 'alarm',
          keyword: 'MAJOR',
          foreground: '#ffffff',
          caseSensitive: true,
          wholeWord: true,
        },
      ],
    };
    usePrefsStore.setState({ keywordHighlightProfiles: [profile] });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.keywordHighlightProfiles).toEqual([profile]);
  });

  it('includes the look-alike paste confirmation', async () => {
    usePrefsStore.setState({ pasteWarnLookalikes: false });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.pasteWarnLookalikes).toBe(false);
  });

  it('keeps shell and device confirmation choices independent in backups', async () => {
    usePrefsStore.setState({ confirmCloseConnected: true, confirmDisconnectOnClose: false });
    mockBackupSnapshot();
    const document = await createBackupDocument();
    expect(document.data.preferences).toMatchObject({ confirmCloseConnected: true, confirmDisconnectOnClose: false });
  });

  it('includes closing tabs when their shell exits', async () => {
    usePrefsStore.setState({ closeTabOnCleanExit: true });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.closeTabOnCleanExit).toBe(true);
  });

  it('includes the close button and confirmation choices for Rex and tmux', async () => {
    usePrefsStore.setState({ confirmRexEnd: false, keptTabCloseAction: 'detach' });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.confirmRexEnd).toBe(false);
    expect(document.data.preferences.keptTabCloseAction).toBe('detach');
  });

  it('includes what a new terminal is', async () => {
    usePrefsStore.setState({ newTerminals: 'rex' });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.newTerminals).toBe('rex');
  });

  it('includes what happens to links a program in a Rex terminal asks to open', async () => {
    usePrefsStore.setState({ rexOpenLinks: 'never' });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.rexOpenLinks).toBe('never');
  });

  it('includes whether the file browser lists hidden files', async () => {
    usePrefsStore.setState({ showHiddenFiles: false });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.showHiddenFiles).toBe(false);
  });

  it('includes how the file browser is laid out', async () => {
    usePrefsStore.setState({ fileBrowserView: 'tree', fileBrowserLocalSide: true });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences).toMatchObject({ fileBrowserView: 'tree', fileBrowserLocalSide: true });
  });
});

describe('restoring terminal file link activation preferences', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it.each(['direct', 'alt', 'ctrl', 'meta'] as const)('restores %s activation', (value) => {
    expect(sanitizePreferences(prefs({ terminalFileLinkActivation: value }))).toMatchObject({
      terminalFileLinkActivation: value,
    });
  });

  it('drops malformed activation settings', () => {
    expect(
      sanitizePreferences(prefs({ terminalFileLinkActivation: 'double-click' }))
        .terminalFileLinkActivation,
    ).toBeUndefined();
  });
});

describe('restoring the middle-click preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it.each(['paste', 'none'] as const)('restores %s', (value) => {
    expect(sanitizePreferences(prefs({ middleClickAction: value }))).toMatchObject({
      middleClickAction: value,
    });
  });

  it('drops a choice it does not know', () => {
    expect(sanitizePreferences(prefs({ middleClickAction: 'menu' })).middleClickAction).toBeUndefined();
  });
});

describe('restoring paste pacing preferences', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores delays in range and drops the rest', () => {
    expect(
      sanitizePreferences(prefs({ pasteLineDelayMs: 300, pasteCharDelayMs: 0 })),
    ).toMatchObject({ pasteLineDelayMs: 300, pasteCharDelayMs: 0 });
    const restored = sanitizePreferences(
      prefs({ pasteLineDelayMs: 60_000, pasteCharDelayMs: 'slow' }),
    );
    expect(restored.pasteLineDelayMs).toBeUndefined();
    expect(restored.pasteCharDelayMs).toBeUndefined();
  });
});

describe('restoring terminal color scheme preferences', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('drops unknown themes and those from the other mode', () => {
    expect(sanitizePreferences(prefs({ lightTheme: 'midnight', darkTheme: 'linen' }))).toEqual({});
  });

  it.each(['classic', 'graphite'])('maps %s in older backups to Dark', (darkTheme) => {
    expect(sanitizePreferences(prefs({ darkTheme }))).toEqual({ darkTheme: 'dark' });
  });

  it('restores separate light and dark selections', () => {
    expect(
      sanitizePreferences(
        prefs({ lightTerminalScheme: 'paper', darkTerminalScheme: 'dracula' }),
      ),
    ).toMatchObject({
      lightTerminalScheme: 'paper',
      darkTerminalScheme: 'dracula',
    });
  });

  it('restores a legacy single selection into both appearances', () => {
    expect(sanitizePreferences(prefs({ terminalScheme: 'nord' }))).toMatchObject({
      lightTerminalScheme: 'nord',
      darkTerminalScheme: 'nord',
    });
  });

  it('drops malformed selections', () => {
    const restored = sanitizePreferences(
      prefs({ lightTerminalScheme: 42, darkTerminalScheme: 'x'.repeat(101) }),
    );
    expect(restored.lightTerminalScheme).toBeUndefined();
    expect(restored.darkTerminalScheme).toBeUndefined();
  });

  it('restores custom schemes and drops a malformed list', () => {
    const custom = customSchemeCopyOf(terminalScheme('nord'), []);

    expect(
      sanitizePreferences(
        prefs({ customTerminalSchemes: [custom], darkTerminalScheme: custom.id }),
      ),
    ).toMatchObject({ customTerminalSchemes: [custom], darkTerminalScheme: custom.id });
    expect(
      sanitizePreferences(prefs({ customTerminalSchemes: [{ ...custom, name: '' }] }))
        .customTerminalSchemes,
    ).toBeUndefined();
  });
});

describe('restoring split pane focus preferences', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores the two indicators and dimming strength independently', () => {
    expect(
      sanitizePreferences(
        prefs({ activePaneBorder: false, dimInactivePanes: true, inactivePaneDimStrength: 0.35 }),
      ),
    ).toMatchObject({
      activePaneBorder: false,
      dimInactivePanes: true,
      inactivePaneDimStrength: 0.35,
    });
  });

  it('drops malformed or unreadable dimming choices', () => {
    const restored = sanitizePreferences(
      prefs({ activePaneBorder: 'yes', dimInactivePanes: 'yes', inactivePaneDimStrength: 0.9 }),
    );
    expect(restored.activePaneBorder).toBeUndefined();
    expect(restored.dimInactivePanes).toBeUndefined();
    expect(restored.inactivePaneDimStrength).toBeUndefined();
  });
});

describe('restoring local shell profiles', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;
  const ubuntu = {
    id: 'ubuntu',
    name: 'Ubuntu',
    shell: 'wsl.exe',
    args: ['-d', 'Ubuntu'],
    cwd: 'C:\\work',
    startupCommand: 'cd project',
  };

  it('restores bounded profiles and their default selection', () => {
    expect(
      sanitizePreferences(
        prefs({ localShellProfiles: [ubuntu], defaultLocalShellProfileId: 'ubuntu' }),
      ),
    ).toMatchObject({
      localShellProfiles: [ubuntu],
      defaultLocalShellProfileId: 'ubuntu',
    });
  });

  it('drops malformed profiles rather than importing them', () => {
    expect(
      sanitizePreferences(prefs({ localShellProfiles: [{ ...ubuntu, args: '-d Ubuntu' }] }))
        .localShellProfiles,
    ).toBeUndefined();
  });

  it('restores whether installed WSL distributions are listed', () => {
    expect(sanitizePreferences(prefs({ showWslDistributions: false }))).toMatchObject({
      showWslDistributions: false,
    });
    expect(
      sanitizePreferences(prefs({ showWslDistributions: 'false' })).showWslDistributions,
    ).toBeUndefined();
  });
});

describe('restoring the SSH session summary preference', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores the switch and drops a malformed value', () => {
    expect(sanitizePreferences(prefs({ sshSessionSummary: true }))).toMatchObject({
      sshSessionSummary: true,
    });
    expect(
      sanitizePreferences(prefs({ sshSessionSummary: 'on' })).sshSessionSummary,
    ).toBeUndefined();
  });

  it('is part of a backup', async () => {
    usePrefsStore.setState({ sshSessionSummary: true });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences.sshSessionSummary).toBe(true);
  });
});

describe('restoring the new-host and password prompt defaults', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;

  it('restores valid choices and drops malformed values', () => {
    expect(
      sanitizePreferences(
        prefs({ rememberPasswordsByDefault: true, newSshHostStorage: 'muxus' }),
      ),
    ).toMatchObject({ rememberPasswordsByDefault: true, newSshHostStorage: 'muxus' });
    const malformed = sanitizePreferences(
      prefs({ rememberPasswordsByDefault: 1, newSshHostStorage: 'database' }),
    );
    expect(malformed.rememberPasswordsByDefault).toBeUndefined();
    expect(malformed.newSshHostStorage).toBeUndefined();
  });

  it('are part of a backup', async () => {
    usePrefsStore.setState({ rememberPasswordsByDefault: true, newSshHostStorage: 'muxus' });
    mockBackupSnapshot();

    const document = await createBackupDocument();

    expect(document.data.preferences).toMatchObject({
      rememberPasswordsByDefault: true,
      newSshHostStorage: 'muxus',
    });
  });
});

describe('restoring keyword highlighting profiles', () => {
  const prefs = (patch: Record<string, unknown>) => patch as unknown as BackupPreferences;
  const profile = {
    id: 'nokia-sros',
    name: 'Nokia SR OS',
    rules: [
      {
        id: 'alarm',
        keyword: 'MAJOR',
        foreground: '#ffffff',
        caseSensitive: true,
        wholeWord: true,
      },
    ],
  };

  it('restores bounded reusable profiles', () => {
    expect(
      sanitizePreferences(prefs({ keywordHighlightProfiles: [profile] })),
    ).toMatchObject({ keywordHighlightProfiles: [profile] });
  });

  it('drops malformed reusable profiles', () => {
    expect(
      sanitizePreferences(
        prefs({ keywordHighlightProfiles: [{ ...profile, name: '' }] }),
      ).keywordHighlightProfiles,
    ).toBeUndefined();
  });
});
