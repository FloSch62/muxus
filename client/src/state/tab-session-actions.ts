import { groupCanvas, groupKey, tabsInStrip } from './tab-groups.js';
import { viewOfTab, viewsAfterTabs, viewsOfCanvas, type NewViewPlace, type TabView } from './tab-views.js';
import { isKeptTarget, isTerminalProfile, type SessionProfile } from '@muxus/shared';
import type { ReattachMode } from '../connection-recovery.js';
import { closeEditorTab, openEditorTab, type EditorTabs } from '../editor-tabs.js';
import { SESSIONS_PANEL_LABEL } from '../panel-names.js';
import {
  findPane,
  firstPane,
  restoreWorkspace as restoreWorkspaceLayout,
  collapsePane,
  updatePane,
  type PaneLeaf,
} from './workspace-layout.js';
import type {
  TabBase,
  SessionTab,
  EmptyTab,
  ViewKind,
  TerminalTab,
  ReconnectOptions,
  TabsState,
  SetTabs,
} from './tab-state.js';
import {
  newId,
  initialPane,
  terminalIsVisible,
  clearVisibleOutput,
  clearOutput,
  partOf,
  panesOfViews,
  stripWindow,
  buildSessionSetTree,
  newTabPane,
} from './tab-canvas.js';

/** A tab still waiting for the user to choose a session. */
export function isEmptyTab(tab: TerminalTab): tab is EmptyTab {
  return tab.profile === null && tab.view === undefined;
}

export const HOST_MONITOR_TAB_TITLE = 'Host monitor';
export const HOSTS_TAB_TITLE = SESSIONS_PANEL_LABEL;

const VIEW_TAB_TITLES: Record<ViewKind, string> = {
  monitor: HOST_MONITOR_TAB_TITLE,
  hosts: HOSTS_TAB_TITLE,
};

/** What a tab without a session shows, in the lists of tabs. */
export const VIEW_TAB_DETAILS: Record<ViewKind, string> = {
  monitor: 'Statistics of every connected host',
  hosts: 'Every saved host',
};

/** Session tabs that dial a transport — everything but local shells. */
export function isRemoteSessionTab(tab: TerminalTab): tab is SessionTab {
  return !!tab.profile && tab.profile.kind !== 'local';
}

/**
 * Connected terminal sessions, the tabs mirrored input can reach. Remote
 * desktops and management sessions are connected too, but have no terminal
 * to type into.
 */
export function isMultiExecTarget(tab: TerminalTab): boolean {
  return !tab.tool && !!tab.profile && tab.status === 'connected' && isTerminalProfile(tab.profile);
}

/** Whether the tab's session lost its connection or never had one. */
export function tabLostConnection(tabs: readonly TerminalTab[], tabId: string): boolean {
  const reason = tabs.find((tab) => tab.id === tabId)?.disconnectReason;
  return reason !== undefined && reason !== 'completed';
}

/**
 * Shared patch for dialing a replacement session into an existing tab. An
 * unfulfilled fresh-transport request survives retries — the ready handler
 * clears it on success — so a failed forced dial never falls back silently
 * onto the very transport it was meant to replace.
 */
function reconnectPatch(
  tab: SessionTab,
  options?: { reattach?: ReattachMode; freshTransport?: string; unattended?: boolean },
) {
  return {
    status: 'connecting' as const,
    reconnectUnattended: options?.unattended === true,
    connectOnMount: true,
    connId: undefined,
    terminalId: undefined,
    transferId: undefined,
    reconnectRequest: tab.reconnectRequest + 1,
    reconnectMode: tab.profile.kind === 'ssh' ? options?.reattach : undefined,
    freshTransport: options?.freshTransport ?? tab.freshTransport,
    failureReason: undefined,
    disconnectReason: undefined,
  };
}

/** The files open beside a session, as the editor strip's rules know them. */
function editorTabs(tab: TabBase): EditorTabs {
  return { paths: tab.editorPaths, active: tab.activeEditorPath, preview: tab.previewEditorPath };
}

function tabDefaults() {
  return {
    searchRequest: 0,
    editorPaths: [],
    loggingPaused: false,
    captureInput: false,
    reconnectRequest: 0,
  };
}

function sessionDefaults() {
  return {
    ...tabDefaults(),
    sftpAvailable: undefined,
    systemOpenSsh: undefined,
    terminalCwd: undefined,
    activeEditorPath: undefined,
    editorPosition: undefined,
    previewEditorPath: undefined,
    terminalShown: undefined,
    loggingEnabled: undefined,
    sessionLogId: undefined,
    loggingWarning: undefined,
    logFilePath: undefined,
  };
}

type SessionActions = Pick<TabsState,
  | 'adoptTab'
  | 'openPane'
  | 'openNewPane'
  | 'open'
  | 'openEmpty'
  | 'openMonitor'
  | 'openHosts'
  | 'replaceEmpty'
  | 'close'
  | 'requestSearch'
  | 'openEditor'
  | 'keepEditor'
  | 'activateEditor'
  | 'closeEditor'
  | 'showTerminal'
  | 'restore'
  | 'restoreCount'
  | 'launchSet'
  | 'reconnect'
  | 'reconnectAll'
  | 'forceReconnectAll'
  | 'forceReconnect'
  | 'notifyOutput'
  | 'setRexTerminal'
  | 'update'
>;

export function createSessionActions(
  set: SetTabs,
  get: () => TabsState,
  retile: () => void,
  viewFor: (id?: string) => TabView | undefined,
): SessionActions {
  function reconnectClosed(options?: ReconnectOptions, requested?: Set<string>) {
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.profile && tab.status === 'closed' && (!requested || requested.has(tab.id))
          ? { ...tab, ...reconnectPatch(tab, options) }
          : tab,
      ),
    }));
  }

  // One token per gesture. SSH tabs in the same gesture share a replacement transport.
  function forceReconnect(id?: string) {
    const freshTransport = newId('fresh');
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        (id === undefined || tab.id === id) && isRemoteSessionTab(tab)
          ? { ...tab, ...reconnectPatch(tab, { freshTransport: tab.profile.kind === 'ssh' ? freshTransport : undefined }) }
          : tab,
      ),
    }));
  }

  /** A view can occupy an untouched chooser. A new session always gets its own tab. */
  function openTab(
    entry: { title: string; profile: SessionProfile } | { title: string; profile: null; view?: ViewKind },
    where?: NewViewPlace,
  ): string {
    const id = newId('tab');
    set((state) => {
      const pane = newTabPane(state);
      const base = { id, paneId: pane.id, ...tabDefaults() };
      const tab: TerminalTab = entry.profile
        ? { ...base, ...entry, status: 'connecting', connectOnMount: true }
        : entry.view
          ? { ...base, ...entry, view: entry.view, status: 'idle', connectOnMount: false }
          : { ...base, profile: null, title: entry.title, status: 'idle', connectOnMount: false };
      const active = tab.view && state.tabs.find((item) => item.id === pane.activeTabId);
      const tabs = active && isEmptyTab(active)
        ? state.tabs.map((item) => item === active ? { ...tab, pinned: item.pinned } : item)
        : [...state.tabs, tab];
      if (where && state.groups) return viewsAfterTabs(state, tabs, id, { home: where });
      return {
        tabs,
        root: updatePane(state.root, pane.id, (leaf) => ({ ...leaf, activeTabId: id })),
        activePaneId: pane.id,
        activeId: id,
      };
    });
    retile();
    return id;
  }

  function openViewTab(view: ViewKind): string {
    const existing = get().tabs.find((tab) => tab.view === view);
    if (!existing) return openTab({ title: VIEW_TAB_TITLES[view], profile: null, view });
    get().activate(existing.id);
    return existing.id;
  }

  return {
    adoptTab: (tabs, id, home) => {
      const state = get();
      if (home && state.groups) set({ ...viewsAfterTabs(state, tabs, id, { home }), tiling: null });
      else set({ tabs, activeId: id, tiling: null });
      get().activate(id);
    },
    openPane: (entry, tool, split, replaceId) => {
      const state = get();
      const id = newId('tab');
      const tab: SessionTab = {
        ...entry, id, paneId: state.activePaneId, tool, status: 'connecting', connectOnMount: true,
        ...tabDefaults(),
      };
      const replaced = state.tabs.find(
        (candidate) => candidate.id === replaceId && (isEmptyTab(candidate) || candidate.tool === 'new'),
      );
      const tabs = state.tabs.filter((candidate) => candidate !== replaced);
      tabs.push(tab);
      if (state.groups) {
        // It opens in the tab view of what it stands beside, or of what it replaces.
        const home = viewFor(replaceId ?? split?.source);
        // The chooser may have been resized or dragged away from its original
        // neighbour. Fill its current slot, even when changing hosts or sessions.
        const inPlace = replaced && (!isEmptyTab(replaced) || !split);
        const previous = inPlace
          ? home?.groups.map((group) =>
              group.focused === replaced.id ? { ...group, root: { ...group.root, activeTabId: id }, focused: id } : group,
            )
          : undefined;
        set(viewsAfterTabs(state, tabs, id, {
          home: home?.id, previous, split: inPlace ? undefined : split,
          // A pane added to a side is asked to be seen. Anything else leaves a pane that fills its tab view as it is.
          keepZoom: !!inPlace || !split,
        }));
      } else {
        const paneId = split ? state.split(state.activePaneId, split.direction) : state.activePaneId;
        tab.paneId = paneId ?? state.activePaneId;
        set({ tabs });
        get().activate(id);
      }
      return id;
    },
    openNewPane: (entry, source, direction) => {
      const state = get();
      const from = state.tabs.find((tab) => tab.id === source);
      const home = viewOfTab(state.tabViews, source);
      if (!home || !from) return undefined;
      const id = newId('tab');
      // It connects to nothing: it only keeps a place beside the tab it was added to.
      const tab: SessionTab = {
        ...entry, id, paneId: state.activePaneId, tool: 'new', status: 'connected', connectOnMount: false,
        newPane: { group: groupKey(from), source, direction },
        ...tabDefaults(),
      };
      set(viewsAfterTabs(state, [...state.tabs, tab], id, { home: home.id, split: { source, direction }, keepZoom: false }));
      return id;
    },
    open: (profile, title) => openTab({ title, profile }),
    openEmpty: (where) => openTab({ title: 'New tab', profile: null }, where),
    openMonitor: () => openViewTab('monitor'),
    openHosts: () => openViewTab('hosts'),
    replaceEmpty: (id, profile, title) => {
      let replaced = false;
      set((state) => ({
        tabs: state.tabs.map((tab) => {
          if (tab.id !== id || !isEmptyTab(tab)) return tab;
          replaced = true;
          return {
            ...tab,
            title,
            autoTitle: undefined,
            programTitle: undefined,
            profile,
            status: 'connecting' as const,
            connectOnMount: true as const,
            connId: undefined,
            ...sessionDefaults(),
          };
        }),
      }));
      return replaced;
    },
    close: (id) => {
      set((state) => {
        const closing = state.tabs.find((tab) => tab.id === id);
        if (!closing) return state;
        if (state.groups && state.activeId === id && state.stage?.type === 'pane') {
          // The only pane on screen: the next tab of the strip takes its place, as in a browser.
          const strip = tabsInStrip(state.groups, state.tabs, state.groupHeaders);
          const index = strip.findIndex((tab) => tab.id === id);
          const next = strip[index + 1] ?? strip[index - 1];
          if (next) return {
            tabs: state.tabs.filter((tab) => tab.id !== id),
            activeId: next.id,
            unreadOutputIds: clearOutput(state.unreadOutputIds, id),
          };
        }
        const paneTabs = state.tabs.filter((tab) => tab.paneId === closing.paneId);
        const index = paneTabs.findIndex((tab) => tab.id === id);
        const replacement = (paneTabs[index + 1] ?? paneTabs[index - 1])?.id ?? null;
        const tabs = state.tabs.filter((tab) => tab.id !== id);
        // The last tab of a split pane takes the pane with it, the way closing
        // the last program in a tmux pane does.
        const collapsed = replacement === null ? collapsePane(partOf(state, closing.paneId), closing.paneId) : undefined;
        if (collapsed) {
          const focused = state.activePaneId === closing.paneId;
          const zoomedPaneId = state.zoomedPaneId === closing.paneId ? null : state.zoomedPaneId;
          return {
            tabs,
            root: collapsed.root,
            unreadOutputIds: clearVisibleOutput(
              clearOutput(state.unreadOutputIds, id),
              tabs,
              collapsed.root,
              zoomedPaneId,
            ),
            zoomedPaneId,
            activePaneId: focused ? collapsed.focus.id : state.activePaneId,
            activeId: focused ? collapsed.focus.activeTabId : state.activeId,
          };
        }
        const pane = findPane(state.root, closing.paneId);
        const paneActiveId = pane?.activeTabId === id ? replacement : (pane?.activeTabId ?? null);
        const root = updatePane(state.root, closing.paneId, (leaf) => ({ ...leaf, activeTabId: paneActiveId }));
        return {
          tabs,
          root,
          unreadOutputIds: clearVisibleOutput(
            clearOutput(state.unreadOutputIds, id),
            tabs,
            root,
            state.zoomedPaneId,
          ),
          activeId: state.activeId === id ? paneActiveId : state.activeId,
        };
      });
      retile();
    },
    requestSearch: () =>
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === state.activeId ? { ...tab, searchRequest: tab.searchRequest + 1 } : tab,
        ),
      })),
    openEditor: (tabId, path, preview = false, position) =>
      set((state) => ({
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId || !tab.profile) return tab;
          const opened = openEditorTab(editorTabs(tab), path, preview);
          return {
            ...tab,
            editorPaths: opened.paths,
            activeEditorPath: opened.active,
            editorPosition: position,
            previewEditorPath: opened.preview,
            terminalShown: false,
          };
        }),
      })),
    keepEditor: (tabId, path) =>
      set((state) =>
        state.tabs.some((tab) => tab.id === tabId && tab.previewEditorPath === path)
          ? {
              tabs: state.tabs.map((tab) =>
                tab.id === tabId ? { ...tab, previewEditorPath: undefined } : tab,
              ),
            }
          : state,
      ),
    activateEditor: (tabId, path) =>
      set((state) => ({
        tabs: state.tabs.map((tab) =>
          tab.id === tabId && tab.editorPaths.includes(path)
            ? { ...tab, activeEditorPath: path, editorPosition: undefined, terminalShown: false }
            : tab,
        ),
      })),
    closeEditor: (tabId, path) =>
      set((state) => {
        const tabs = state.tabs.map((tab) => {
          if (tab.id !== tabId || !tab.editorPaths.includes(path)) return tab;
          const closed = closeEditorTab(editorTabs(tab), path);
          return {
            ...tab,
            editorPaths: closed.paths,
            activeEditorPath: closed.active,
            editorPosition: closed.active === tab.activeEditorPath ? tab.editorPosition : undefined,
            previewEditorPath: closed.preview,
            terminalShown: closed.paths.length > 0 && tab.terminalShown,
          };
        });
        return {
          tabs,
          unreadOutputIds: clearVisibleOutput(
            state.unreadOutputIds,
            tabs,
            state.root,
            state.zoomedPaneId,
          ),
        };
      }),
    showTerminal: (tabId) =>
      set((state) => {
        if (!state.tabs.some((tab) => tab.id === tabId && tab.activeEditorPath && !tab.terminalShown)) {
          return state;
        }
        const tabs = state.tabs.map((tab) =>
          tab.id === tabId ? { ...tab, terminalShown: true, editorPosition: undefined } : tab,
        );
        return {
          tabs,
          unreadOutputIds: clearVisibleOutput(
            state.unreadOutputIds,
            tabs,
            state.root,
            state.zoomedPaneId,
          ),
        };
      }),
    restoreCount: 0,
    restore: (layout, options) =>
      set((state) => {
        if (!layout.root) {
          const pane = initialPane();
          return {
            ...(state.groups && { tabViews: [] }),
            tabs: [],
            unreadOutputIds: new Set(),
            root: pane,
            activePaneId: pane.id,
            activeId: null,
            zoomedPaneId: null,
            tiling: null,
          };
        }
        const restored = restoreWorkspaceLayout(layout, options);
        if (!restored) return state;
        const patch = {
          ...restored,
          restoreCount: state.restoreCount + 1,
          zoomedPaneId: null,
          unreadOutputIds: new Set<string>(),
          tabs: restored.tabs.map((tab): TerminalTab => {
            if ('view' in tab) {
              return {
                ...tab,
                profile: null,
                status: 'idle',
                connectOnMount: false,
                ...tabDefaults(),
              };
            }
            return {
              ...tab,
              restored: true,
              status: tab.connectOnMount ? 'connecting' as const : 'closed' as const,
              ...sessionDefaults(),
            };
          }),
        };
        if (!state.groups && !layout.groupFocus) return patch;
        const canvas = groupCanvas(patch.tabs, patch.activeId, {
          initialRoot: patch.root, focus: layout.groupFocus,
        });
        if (state.groups) return { ...patch, ...stripWindow(canvas, layout) };
        // A strip on every pane: the tab views of the workspace open as the panes they showed.
        return { ...patch, ...panesOfViews({ ...canvas, tabViews: viewsOfCanvas(canvas, layout) }) };
      }),
    launchSet: (entries, layout) => {
      if (entries.length === 0) return [];
      const ids = entries.map(() => newId('tab'));
      const paneIds =
        layout === 'tabs'
          ? [newId('pane')]
          : entries.map(() => newId('pane'));
      const tabs: SessionTab[] = entries.map((entry, index) => ({
        id: ids[index]!,
        paneId: layout === 'tabs' ? paneIds[0]! : paneIds[index]!,
        title: entry.title,
        profile: entry.profile,
        status: 'connecting',
        connectOnMount: true,
        ...tabDefaults(),
        color: entry.color,
      }));
      const leaves = paneIds.map(
        (id, index): PaneLeaf => ({
          id,
          type: 'pane',
          activeTabId: layout === 'tabs' ? ids.at(-1)! : ids[index]!,
        }),
      );
      const root =
        layout === 'tabs'
          ? leaves[0]!
          : buildSessionSetTree(
              leaves,
              layout === 'rows' ? 'vertical' : 'horizontal',
              layout === 'grid',
            );
      const activePane = firstPane(root);
      set({
        tabs,
        root,
        unreadOutputIds: new Set(),
        activePaneId: activePane.id,
        activeId: activePane.activeTabId,
        zoomedPaneId: null,
        tiling: null,
        ...(get().groups ? stripWindow(groupCanvas(tabs, activePane.activeTabId, { initialRoot: root })) : {}),
      });
      return ids;
    },
    reconnect: (ids, options) => reconnectClosed(options, new Set(ids)),
    reconnectAll: (options) => reconnectClosed(options),
    forceReconnectAll: () => forceReconnect(),
    forceReconnect: (id) => forceReconnect(id),
    notifyOutput: (id) =>
      set((state) => {
        const tab = state.tabs.find((candidate) => candidate.id === id);
        if (!tab?.profile) return state;
        const visible = terminalIsVisible(tab, state.root, state.zoomedPaneId);
        const unread = state.unreadOutputIds.has(id);
        if (unread === !visible) return state;
        const unreadOutputIds = new Set(state.unreadOutputIds);
        if (visible) unreadOutputIds.delete(id);
        else unreadOutputIds.add(id);
        return { unreadOutputIds };
      }),
    setRexTerminal: (id, terminal) =>
      set((state) => {
        const tab = state.tabs.find((candidate) => candidate.id === id);
        const profile = tab?.profile;
        if (!profile || (profile.kind !== 'ssh' && profile.kind !== 'local')) return state;
        const target = profile.environment;
        if (!isKeptTarget(target)) return state;
        const name = terminal.name ?? target.name;
        if (target.session === terminal.session && target.block === terminal.block && target.name === name) return state;
        // A tab that asked for a session of its own has it now, and comes back to it.
        const { startNew: _started, ...known } = target;
        const next: SessionProfile = {
          ...profile,
          environment: { ...known, session: terminal.session, block: terminal.block, ...(name ? { name } : {}) },
        };
        return {
          tabs: state.tabs.map(
            (candidate): TerminalTab =>
              candidate.id === id && candidate.profile ? { ...candidate, profile: next } : candidate,
          ),
        };
      }),
    update: (id, patch) =>
      set((state) => {
        const tab = state.tabs.find((candidate) => candidate.id === id);
        if (!tab) return state;
        const {
          status: _status,
          connId: _connId,
          sftpAvailable: _sftpAvailable,
          systemOpenSsh: _systemOpenSsh,
          terminalCwd: _terminalCwd,
          wsl: _wsl,
          sftpFollowTerminal: _sftpFollowTerminal,
          sftpPlace: _sftpPlace,
          ...emptyPatch
        } = patch;
        const next = tab.profile ? { ...tab, ...patch } : { ...tab, ...emptyPatch };
        // The tab strips render again for every change, and a session that
        // starts sends several that only clear what was never set.
        const same = (Object.keys(patch) as (keyof typeof patch)[]).every((key) =>
          Object.is((next as typeof patch)[key], (tab as typeof patch)[key]),
        );
        return same ? state : { tabs: state.tabs.map((candidate) => (candidate === tab ? next : candidate)) };
      }),
  };
}
