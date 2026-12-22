import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManagedHost } from '../../../client/src/managed-hosts.js';
import { openManagedHosts } from '../../../client/src/session-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

const host = (name: string): ManagedHost => ({
  kind: 'profile',
  entry: {
    id: name,
    kind: 'telnet',
    name,
    profile: { kind: 'telnet', profileId: name, host: `${name}.example.test`, port: 23 },
    metadata: { profileId: name, connectCount: 0 },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
});
const many = (count: number) => Array.from({ length: count }, (_, index) => host(`host-${index + 1}`));
const titles = () => useTabsStore.getState().tabs.map((tab) => tab.title);
const inFront = () => {
  const { tabs, activeId } = useTabsStore.getState();
  return tabs.find((tab) => tab.id === activeId)?.title;
};

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 0);
  useDialogStore.setState({ queue: [] });
  useTabsStore.setState({
    tabs: [],
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('openManagedHosts', () => {
  it('gives each host a tab, with the first in front', async () => {
    await openManagedHosts([host('web'), host('db'), host('cache')]);

    expect(titles()).toEqual(['web', 'db', 'cache']);
    expect(inFront()).toBe('web');
  });

  it('does not open a host again that has a session', async () => {
    await openManagedHosts([host('db')]);
    await openManagedHosts([host('db'), host('web')]);

    expect(titles()).toEqual(['db', 'web']);
    expect(inFront()).toBe('db');
  });

  it('connects a host whose session ended in the tab it has', async () => {
    await openManagedHosts([host('db')]);
    const [tab] = useTabsStore.getState().tabs;
    useTabsStore.getState().update(tab!.id, { status: 'closed' });

    await openManagedHosts([host('db'), host('web')]);

    expect(titles()).toEqual(['db', 'web']);
    expect(useTabsStore.getState().tabs[0]?.status).toBe('connecting');
  });

  it('opens a host that has only a file browser', async () => {
    const files = host('db');
    if (files.kind !== 'profile') throw new Error('unexpected kind');
    useTabsStore.getState().openPane({ profile: files.entry.profile, title: 'db' }, 'files');

    await openManagedHosts([files]);

    expect(useTabsStore.getState().tabs.map((tab) => tab.tool)).toEqual(['files', undefined]);
  });

  it('asks before it opens more than ten', async () => {
    await openManagedHosts(many(10));
    expect(useDialogStore.getState().queue).toHaveLength(0);

    // The ten that are open do not count.
    const opened = openManagedHosts(many(21));
    expect(useDialogStore.getState().queue[0]).toMatchObject({ kind: 'confirm', title: 'Open 11 hosts?' });
    useDialogStore.getState().resolveHead(false);
    await opened;
    expect(titles()).toHaveLength(10);
  });
});
