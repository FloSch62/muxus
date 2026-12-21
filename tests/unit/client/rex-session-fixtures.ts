import { resetTabs } from './reset-tabs.js';
import { beforeEach, vi } from 'vitest';
import type { RexSession, RexTerminal, SshProfile } from '@muxus/shared';
import { apiFetch } from '../../../client/src/api/http.js';
import { useEnvironmentsStore, type EnvironmentHost } from '../../../client/src/state/environments.js';
import { useRexHostsStore } from '../../../client/src/state/rex-hosts.js';
import { renamePatch } from '../../../client/src/tab-titles.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useToastStore } from '../../../client/src/state/toast.js';
import type { PaneNode } from '../../../client/src/state/workspace-layout.js';

vi.mock('../../../client/src/api/http.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../client/src/api/http.js')>()),
  apiFetch: vi.fn(),
}));
export const apiFetchMock = vi.mocked(apiFetch);

export const LOCAL: EnvironmentHost = { key: 'local', label: 'This computer' };
export const BUILD: EnvironmentHost = {
  key: 'config:build-01',
  label: 'build-01',
  profile: { kind: 'ssh', target: 'build-01', useConfig: true } as SshProfile,
  color: '#22c55e',
};

export const terminal = (id: string, extra: Partial<RexTerminal> = {}): RexTerminal => ({ id: `block:${id}`, label: 'shell', ...extra });

/** What the rename dialog of a tab does. */
export function rename(id: string, name: string): void {
  const patch = renamePatch(tabs().find((tab) => tab.id === id)!, name);
  if (patch) useTabsStore.getState().update(id, patch);
}

/** A session with two windows: three terminals tiled in the first, one in the second. */
export function work(): RexSession {
  return {
    id: 'session:work',
    label: 'work',
    activeWindow: 'window:1',
    windows: [
      {
        id: 'window:1',
        label: 'main',
        focused: 'block:b',
        terminals: [
          terminal('a', { process: 'vim', title: 'notes.md' }),
          terminal('b', { process: 'bash' }),
          terminal('c', { label: 'logs' }),
        ],
        layout: {
          direction: 'horizontal',
          ratio: 0.3,
          first: { terminal: 'block:a' },
          second: { direction: 'vertical', ratio: 0.6, first: { terminal: 'block:b' }, second: { terminal: 'block:c' } },
        },
      },
      { id: 'window:2', label: 'side', terminals: [terminal('d')], layout: { terminal: 'block:d' } },
    ],
  };
}

export const single = (): RexSession => ({
  id: 'session:one',
  label: 'deploys',
  windows: [{ id: 'window:9', label: 'w', terminals: [terminal('x', { process: 'bash' })], layout: { terminal: 'block:x' } }],
});

export const tabs = () => useTabsStore.getState().tabs;
export const targetOf = (id: string) => {
  const profile = tabs().find((tab) => tab.id === id)?.profile;
  return profile && (profile.kind === 'ssh' || profile.kind === 'local') ? profile.environment : undefined;
};

/** The canvas as nested arrays of tab titles, with each split's direction and share. */
export function shape(node: PaneNode): unknown {
  if (node.type === 'pane') return tabs().filter((tab) => tab.paneId === node.id).map((tab) => tab.title);
  return { [node.direction]: Math.round(node.ratio * 100) / 100, panes: node.children.map(shape) };
}

beforeEach(() => {
  apiFetchMock.mockReset();
  resetTabs();
  useEnvironmentsStore.setState({ entries: {}, order: [] });
  useRexHostsStore.setState({ hosts: {}, order: [], collapsed: [], links: {} });
  useToastStore.setState({ toast: null });
});
