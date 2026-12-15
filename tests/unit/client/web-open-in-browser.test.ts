import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedHostProfile, WebPageBrowsers } from '@muxus/shared';
import { connectSavedHost } from '../../../client/src/session-actions.js';
import { useTabsStore, type TerminalTab } from '../../../client/src/state/tabs.js';

let serial = 0;

/** A saved page of its own for each test: a repeated launch of one host is ignored for a moment. */
function page(profile: object = {}): SavedHostProfile {
  const id = `page-${++serial}`;
  return {
    id,
    kind: 'web',
    name: 'Grafana',
    profile: { kind: 'web', url: 'https://grafana.internal/', ...profile },
    metadata: { profileId: id, connectCount: 0 },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  } as SavedHostProfile;
}

/** The desktop app's bridge, with the browsers this computer has. */
function desktop(browsers: WebPageBrowsers = { defaultName: 'Chrome', gatewayName: 'Chrome', running: false }) {
  const bridge = {
    setWebPageRoute: vi.fn(),
    webPageBrowsers: vi.fn(async () => browsers),
    openWebPageInBrowser: vi.fn(async () => ({ ok: true as const })),
  };
  vi.stubGlobal('window', { muxusDesktop: bridge });
  return bridge;
}

const webTabs = () => useTabsStore.getState().tabs.filter((tab) => tab.profile?.kind === 'web');

beforeEach(() => {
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

describe('a page set to open in the browser', () => {
  it('starts the browser and opens no tab', async () => {
    const bridge = desktop();
    const host = page({ openInBrowser: true });
    expect(connectSavedHost(host)).toBe('');
    await vi.waitFor(() => expect(bridge.openWebPageInBrowser).toHaveBeenCalledTimes(1));
    expect(bridge.openWebPageInBrowser).toHaveBeenCalledWith({ key: host.id, url: 'https://grafana.internal/' });
    expect(webTabs()).toEqual([]);
  });

  it('opens in a tab when the setting is off', () => {
    const bridge = desktop();
    const id = connectSavedHost(page());
    expect(webTabs().map((tab) => tab.id)).toEqual([id]);
    expect(bridge.openWebPageInBrowser).not.toHaveBeenCalled();
  });

  it('opens in a tab when it was given a place', () => {
    const bridge = desktop();
    const id = connectSavedHost(page({ openInBrowser: true }), undefined, { inTab: true });
    expect(webTabs().map((tab) => tab.id)).toEqual([id]);
    expect(bridge.openWebPageInBrowser).not.toHaveBeenCalled();
  });

  it('fills the pane that was just added for it', () => {
    const bridge = desktop();
    const asked = useTabsStore.getState().openEmpty();
    useTabsStore.setState((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.id === asked ? ({ ...tab, newPane: { group: 'g', source: asked, direction: 'right' } } as TerminalTab) : tab,
      ),
    }));
    connectSavedHost(page({ openInBrowser: true }), asked);
    expect(webTabs()).toHaveLength(1);
    expect(bridge.openWebPageInBrowser).not.toHaveBeenCalled();
  });

  it('closes the New tab it was picked in', async () => {
    const bridge = desktop();
    const asked = useTabsStore.getState().openEmpty();
    connectSavedHost(page({ openInBrowser: true }), asked);
    await vi.waitFor(() => expect(bridge.openWebPageInBrowser).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useTabsStore.getState().tabs).toEqual([]));
  });

  it('opens in a tab after all when no browser can take its gateway', async () => {
    // Safari alone: the default browser is not one that takes a proxy for one profile.
    const bridge = desktop({ running: false });
    connectSavedHost(page({ openInBrowser: true, sshGateway: { target: 'bastion' } }));
    await vi.waitFor(() => expect(webTabs()).toHaveLength(1));
    expect(bridge.openWebPageInBrowser).not.toHaveBeenCalled();
  });
});
