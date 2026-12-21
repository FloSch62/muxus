export interface WorkspaceConnectionRef {
  source: 'openssh' | 'profile';
  /** OpenSSH alias when source=openssh, stable database profile ID otherwise. */
  id: string;
}

/** What a pane shows in place of a terminal. A `new` pane still asks what it should show. */
export type PaneTool = 'files' | 'ports' | 'git' | 'workloads' | 'stats' | 'new';

export type WorkspaceTabLayout =
  | {
      id: string;
      kind: 'terminal';
      tool?: PaneTool;
      title: string;
      /** The name Muxus gives the tab, while `title` is one the person gave it. */
      autoTitle?: string;
      profile: import('./ws-protocol.js').SessionProfile;
      cwdHint?: string;
      /** User-set color flag marking the tab. */
      color?: string;
      /** Pinned tabs stay at the start of their pane's tab strip. */
      pinned?: boolean;
      /** Restoring a layout may offer a fresh connection; it never resumes a process. */
      offerReconnect: boolean;
    }
  /** The host monitor or the hosts tab: a view of Muxus itself, with no session to restore. */
  | {
      id: string;
      kind: 'monitor' | 'hosts';
      title: string;
      autoTitle?: string;
      color?: string;
      pinned?: boolean;
    }
  | {
      id: string;
      kind: 'sftp';
      title: string;
      connection: WorkspaceConnectionRef;
      path?: string;
    }
  | {
      id: string;
      kind: 'editor';
      title: string;
      connection: WorkspaceConnectionRef;
      path?: string;
    };

export type WorkspaceNode =
  | {
      id: string;
      type: 'pane';
      tabs: WorkspaceTabLayout[];
      activeTabId?: string;
    }
  | {
      id: string;
      type: 'split';
      direction: 'horizontal' | 'vertical';
      /** Fraction occupied by children[0]. */
      ratio: number;
      children: [WorkspaceNode, WorkspaceNode];
    };

export interface WorkspaceLayoutV1 {
  version: 1;
  root: WorkspaceNode | null;
  /** Focus and tabs-only mode per target or kept session, identified by a member tab. */
  groupFocus?: Array<{ tabId: string; tabsOnly: boolean; visible?: boolean; order?: number }>;
  activePaneId?: string;
  /** Tabs kept tiled as they open and close; absent while they join the focused pane. */
  tiling?: 'columns' | 'rows';
  /**
   * The tab views the one tab strip was split into, left to right: the tabs
   * of each in the order of its row, its share of the width, and the tab it
   * had in focus. Absent while the window has one row of tabs.
   */
  tabViews?: { tabIds: string[]; share: number; front?: string }[];
}

/** A reusable mirrored-input target set owned by one workspace. */
export interface WorkspaceMultiExecGroup {
  id: string;
  name: string;
  /** Stable workspace terminal-tab IDs. */
  tabIds: string[];
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  layout: WorkspaceLayoutV1;
  multiExecGroups: WorkspaceMultiExecGroup[];
  /** Locked workspaces only change through an explicit save. */
  isLocked: boolean;
  /** At most one workspace is selected for startup. */
  isStartup: boolean;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string;
}

export type WorkspaceSummary = Omit<WorkspaceRecord, 'layout' | 'multiExecGroups'>;

/** Persisted scrollback for one workspace terminal tab. */
export interface TerminalSnapshotRecord {
  tabId: string;
  /** Serialized terminal buffer, replayable by writing it back to a terminal. */
  data: string;
  /** Encoding version used to distinguish legacy unmarked UI dividers. */
  formatVersion: number;
  updatedAt: string;
}

/** Upper bound for one tab's serialized scrollback, enforced on both sides. */
export const TERMINAL_SNAPSHOT_MAX_CHARS = 512_000;
export const TERMINAL_SNAPSHOT_FORMAT_VERSION = 2;
