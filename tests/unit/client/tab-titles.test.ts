import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionProfile, WorkspaceLayoutV1 } from '@muxus/shared';
import { duplicateTab } from '../../../client/src/session-actions.js';
import { restoreWorkspace, serializeWorkspace } from '../../../client/src/state/workspace-layout.js';
import { useTabsStore, type SessionTab, type TerminalTab } from '../../../client/src/state/tabs.js';
import {
  addressTitle,
  automaticTitle,
  automaticTitlePatch,
  renamePatch,
  tabTitle,
  tabTitleAndFolder,
  tabTitleHint,
  takesProgramTitle,
} from '../../../client/src/tab-titles.js';

const CONSOLE: SessionProfile = { kind: 'telnet', host: '192.0.2.10', port: 30013 };
const ADDRESS = '192.0.2.10:30013';

beforeEach(() => {
  useTabsStore.setState({
    tabs: [],
    unreadOutputIds: new Set(),
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
  });
});

const tab = (id: string): TerminalTab => useTabsStore.getState().tabs.find((candidate) => candidate.id === id)!;
const rename = (id: string, name: string) => {
  const patch = renamePatch(tab(id), name);
  if (patch) useTabsStore.getState().update(id, patch);
};

describe('what a tab is called with its folder', () => {
  const web = { title: 'web-02', status: 'connected', terminalCwd: '/var/log' } as const;

  it('names the folder of a running terminal', () => {
    expect(tabTitleAndFolder(web)).toBe('web-02 · /var/log');
    expect(tabTitleAndFolder({ ...web, terminalCwd: undefined })).toBe('web-02');
    // What a dropped terminal or a file browser pane remembers is no place to type.
    expect(tabTitleAndFolder({ ...web, status: 'closed' })).toBe('web-02');
    expect(tabTitleAndFolder({ ...web, autoTitle: 'web-02', tool: 'files' })).toBe('web-02');
  });

  it('does not repeat a folder the name has already', () => {
    expect(tabTitleAndFolder({ ...web, programTitle: 'vim /var/log/syslog' })).toBe('vim /var/log/syslog · web-02');
  });

  it('writes a folder in WSL the way Linux does', () => {
    const wsl = { distribution: 'Ubuntu' } as TerminalTab['wsl'];
    expect(tabTitleAndFolder({ ...web, title: 'Ubuntu', wsl, terminalCwd: 'C:\\Users\\me' })).toBe('Ubuntu · /mnt/c/Users/me');
  });
});

describe('what a tab is called', () => {
  it('is the name the far end gave it, in place of the address', () => {
    const id = useTabsStore.getState().open(CONSOLE, ADDRESS);
    expect(tabTitle(tab(id))).toBe(ADDRESS);
    expect(tabTitleHint(tab(id))).toBe(ADDRESS);
    useTabsStore.getState().update(id, { programTitle: 'R3' });
    expect(tabTitle(tab(id))).toBe('R3');
    expect(tabTitleHint(tab(id))).toBe(`R3 · ${ADDRESS}`);
    // The name it has for good, which history and workspaces keep, stays the address.
    expect(tab(id).title).toBe(ADDRESS);
  });

  it('is the name the person gave it, until they take that away', () => {
    const id = useTabsStore.getState().open(CONSOLE, ADDRESS);
    useTabsStore.getState().update(id, { programTitle: 'R3' });
    rename(id, '  Edge router ');
    expect(tabTitle(tab(id))).toBe('Edge router');
    useTabsStore.getState().update(id, { programTitle: 'R4' });
    expect(tabTitle(tab(id))).toBe('Edge router');
    rename(id, 'Edge');
    expect(automaticTitle(tab(id))).toBe(ADDRESS);
    rename(id, '');
    expect(tabTitle(tab(id))).toBe('R4');
    expect(tab(id)).toMatchObject({ title: ADDRESS, autoTitle: undefined });
  });

  it('stays automatic when the name is left as it was, or was never there to take away', () => {
    const id = useTabsStore.getState().open(CONSOLE, ADDRESS);
    useTabsStore.getState().update(id, { programTitle: 'R3' });
    expect(renamePatch(tab(id), 'R3')).toBeUndefined();
    expect(renamePatch(tab(id), '')).toBeUndefined();
  });

  it('can be the address, by the person’s choice', () => {
    const id = useTabsStore.getState().open(CONSOLE, ADDRESS);
    useTabsStore.getState().update(id, { programTitle: 'R3' });
    rename(id, ADDRESS);
    expect(tabTitle(tab(id))).toBe(ADDRESS);
  });

  it('takes a new name of Muxus’s own behind the one the person gave', () => {
    expect(automaticTitlePatch({ title: 'old' }, 'new')).toEqual({ title: 'new' });
    expect(automaticTitlePatch({ title: 'mine', autoTitle: 'old' }, 'new')).toEqual({ autoTitle: 'new' });
  });

  it('goes with a duplicate, and not with what replaces an empty tab', () => {
    const id = useTabsStore.getState().open(CONSOLE, ADDRESS);
    rename(id, 'Edge');
    duplicateTab(id);
    const copy = useTabsStore.getState().tabs.at(-1)!;
    expect(copy).toMatchObject({ title: 'Edge', autoTitle: ADDRESS });

    const empty = useTabsStore.getState().openEmpty();
    rename(empty, 'Later');
    useTabsStore.getState().replaceEmpty(empty, CONSOLE, ADDRESS);
    expect(tab(empty)).toMatchObject({ title: ADDRESS, autoTitle: undefined });
  });

  it('is kept in a workspace, but for the name the far end gave', () => {
    const id = useTabsStore.getState().open(CONSOLE, ADDRESS);
    useTabsStore.getState().update(id, { programTitle: 'R3' });
    const save = (): WorkspaceLayoutV1 =>
      JSON.parse(
        JSON.stringify(serializeWorkspace(useTabsStore.getState().root, [tab(id) as SessionTab], 'pane-test')),
      );
    expect(JSON.stringify(save())).not.toContain('R3');
    expect(restoreWorkspace(save())!.tabs[0]).toMatchObject({ title: ADDRESS });
    rename(id, 'Edge');
    // `title` is what shows, also to a Muxus that knows no `autoTitle`.
    expect(restoreWorkspace(save())!.tabs[0]).toMatchObject({ title: 'Edge', autoTitle: ADDRESS });
  });
});

describe('the tabs that take a name from the far end', () => {
  const HOSTS = [{ aliases: ['edge-router'] }];
  const takes = (profile: SessionProfile, title: string, hosts: typeof HOSTS | undefined = HOSTS) =>
    takesProgramTitle({ profile, title }, hosts);

  it('are the ones opened by their address', () => {
    expect(takes(CONSOLE, ADDRESS)).toBe(true);
    expect(takes({ kind: 'telnet', host: 'switch-01', port: 23 }, 'switch-01')).toBe(true);
    expect(takes({ kind: 'telnet', host: '2001:db8::1', port: 2001 }, '[2001:db8::1]:2001')).toBe(true);
    expect(takes({ kind: 'ssh', target: 'admin@192.0.2.1' }, 'admin@192.0.2.1')).toBe(true);
  });

  it('are none that have a name', () => {
    expect(takes({ ...CONSOLE, profileId: 'saved-1' } as SessionProfile, ADDRESS)).toBe(false);
    expect(takes(CONSOLE, 'Renamed before Muxus told names apart')).toBe(false);
    expect(takes({ kind: 'ssh', target: 'edge-router' }, 'edge-router')).toBe(false);
    expect(takes({ kind: 'local' }, 'Local')).toBe(false);
  });

  it('are none of a Rex or tmux session, whose server tells the titles', () => {
    expect(
      takes({ kind: 'ssh', target: '192.0.2.1', environment: { kind: 'tmux', session: '$1' } }, '192.0.2.1'),
    ).toBe(false);
  });

  it('wait for the host list over SSH, where the target may be an alias', () => {
    const target: SessionProfile = { kind: 'ssh', target: '192.0.2.1' };
    expect(takesProgramTitle({ profile: target, title: '192.0.2.1' }, undefined)).toBe(false);
    expect(takesProgramTitle({ profile: { ...target, useConfig: false }, title: '192.0.2.1' }, undefined)).toBe(true);
  });

  it('are called as links and quick connect name them', () => {
    expect(addressTitle({ kind: 'telnet', host: 'switch-01', port: 23 })).toBe('switch-01');
    expect(addressTitle({ kind: 'ssh', target: 'admin@host:2222' })).toBe('admin@host:2222');
  });
});
