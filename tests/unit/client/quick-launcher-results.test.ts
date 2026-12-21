import { describe, expect, it } from 'vitest';
import { DEFAULT_COMMAND_GROUP } from '../../../client/src/command-buttons.js';
import {
  buildActionResults,
  buildCatalogResults,
  buildQueryResults,
} from '../../../client/src/components/quick-launcher-results.js';

describe('quick launcher catalog', () => {
  it('resolves command groups and keeps stale command text out of secret results', () => {
    const group = { id: 'ops', name: 'Operations' };
    const results = buildCatalogResults({
      tabs: [],
      activeId: null,
      sshHosts: [],
      savedHosts: [],
      workspaces: [],
      openWorkspaceWindowCounts: {},
      commandGroups: [DEFAULT_COMMAND_GROUP, group],
      shownCommandGroup: group.id,
      commands: [
        { id: 'one', label: 'Status', command: 'status', groupId: group.id, sendEnter: true },
        { id: 'two', label: 'Other', command: 'ls', groupId: 'removed', sendEnter: false },
        { id: 'three', label: 'Enable', command: 'stale text', groupId: group.id, secretId: 's1', sendEnter: true },
      ],
      vault: undefined,
      localShellProfiles: [],
      wslShellProfiles: [],
      tunnels: [],
      forwards: [],
      activeConnected: true,
    });

    expect(results).toMatchObject([
      { detail: 'Operations · Run · status', showWhenEmpty: true },
      { detail: 'Default · Insert · ls', showWhenEmpty: false },
      { detail: 'Operations · Types secret', showWhenEmpty: true },
    ]);
    expect(results[2]!.keywords).not.toContain('stale text');
  });

  it('does not offer an ad-hoc connection for a known environment name', () => {
    const query = {
      sshHosts: [],
      savedHosts: [],
      environmentNames: new Set(['lab-switch']),
      history: [],
      historyQuery: '',
    };
    expect(buildQueryResults({ ...query, directTarget: ' Lab-Switch ' })).toEqual([]);
    expect(buildQueryResults({ ...query, directTarget: ' admin@lab-switch ' })).toMatchObject([
      { kind: 'quick-connect', target: 'admin@lab-switch' },
    ]);
  });

  it('shows why a system SSH session cannot use SFTP and omits unavailable key commands', () => {
    const actions = buildActionResults({
      activeConnected: true,
      activeFiles: false,
      activeLine: 'ready',
      activeBreak: false,
      activeSpecialKeys: undefined,
      activeSystemOpenSsh: true,
      keybindings: {},
    });
    expect(actions.find(({ id }) => id === 'action:sftp')?.disabledReason).toMatch(/system OpenSSH/);
    expect(actions.find(({ id }) => id === 'keymap:terminal.send-break')).toBeUndefined();
    expect(actions.find(({ id }) => id === 'keymap:terminal.send-text-file')).toBeDefined();
  });
});
