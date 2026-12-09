import { create } from 'zustand';
import { useTabsStore, type TerminalTab } from './tabs.js';

interface RemoteTitleState {
  /**
   * Titles remote programs set, by tab. Kept out of the tabs store, so a shell
   * retitling its tab at every prompt re-renders the tab's name and nothing else.
   */
  byTab: Readonly<Record<string, string>>;
  /** Undefined gives the tab its own title back. */
  set: (tabId: string, title: string | undefined) => void;
}

export const useRemoteTitleStore = create<RemoteTitleState>()((set, get) => ({
  byTab: {},
  set: (tabId, title) => {
    const { byTab } = get();
    if (byTab[tabId] === title) return;
    const next = { ...byTab };
    if (title === undefined) delete next[tabId];
    else next[tabId] = title;
    set({ byTab: next });
  },
}));

/** What a tab is called on screen: the title its remote program set, else its own. */
export function tabTitle(tab: Pick<TerminalTab, 'id' | 'title'>): string {
  return useRemoteTitleStore.getState().byTab[tab.id] ?? tab.title;
}

// Closed tabs drop their titles.
useTabsStore.subscribe((state, previous) => {
  if (state.tabs === previous.tabs) return;
  const { byTab } = useRemoteTitleStore.getState();
  const open = new Set(state.tabs.map((tab) => tab.id));
  const closed = Object.keys(byTab).filter((tabId) => !open.has(tabId));
  if (!closed.length) return;
  const next = { ...byTab };
  for (const tabId of closed) delete next[tabId];
  useRemoteTitleStore.setState({ byTab: next });
});
