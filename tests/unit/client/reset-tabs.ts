import { useTabsStore } from '../../../client/src/state/tabs.js';

export function resetTabs(): void {
  useTabsStore.setState({
    tabs: [],
    unreadOutputIds: new Set(),
    root: { id: 'pane-test', type: 'pane', activeTabId: null },
    activePaneId: 'pane-test',
    activeId: null,
    zoomedPaneId: null,
    tiling: null,
  });
}
