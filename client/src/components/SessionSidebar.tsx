import { memo, useCallback, useMemo, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import List from '@mui/material/List';
import ListItemButton from '@mui/material/ListItemButton';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import AddIcon from '@mui/icons-material/Add';
import BoltIcon from '@mui/icons-material/Bolt';
import ClearIcon from '@mui/icons-material/Clear';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { useQueryClient } from '@tanstack/react-query';
import {
  confirmRemoveSharedSessions,
  refreshSharedSessionsNow,
  sharedSessionsOrigin,
  sharedSessionsState,
  useDeleteSharedSessionSource,
  useSharedSessionSources,
  useSharedSessionsBeingRead,
} from '../api/shared-sessions.js';
import { tabHostKey } from '../host-sessions.js';
import {
  flattenSessionRows,
  folderKey,
  folderParentPath,
  shareVisibleRows,
  type ContainerNode,
  type VisibleNode,
} from '../host-tree.js';
import { inListOrder, managedHostKey, type ManagedHost } from '../managed-hosts.js';
import { canMoveSessionRow, closeSessionRow, moveSessionRow, openSessionRow } from '../session-row-actions.js';
import {
  connectManagedHost,
  connectTarget,
  isQuickConnectTarget,
  openManagedHosts,
  requestCloseTabs,
} from '../session-actions.js';
import type { SessionNode } from '../sidebar-sessions.js';
import { loadHostEditorDialog, loadSidebarMenus, loadTerminalViewImpl } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import { LOCAL_ENVIRONMENT_KEY, type EnvironmentHost } from '../state/environments.js';
import { usePrefsStore, type LocalShellProfileConfig } from '../state/prefs.js';
import { useRexHostsStore } from '../state/rex-hosts.js';
import { useTabsStore } from '../state/tabs.js';
import { focusActiveTab } from '../tab-focus.js';
import { openScriptsFor } from '../scripts/script-jobs.js';
import { useUiStore } from '../state/ui.js';
import { clickOpensRow, type HostActivation } from './sidebar/row-clicks.js';
import { treeLabelSx, treeRowSx } from './sidebar/tree-row-style.js';
import type { FolderMenuState } from './sidebar/FolderContextMenu.js';
import type { HostMenuState } from './sidebar/HostContextMenu.js';
import type { HostSessionsMenuState } from './sidebar/HostSessionsMenu.js';
import type { LocalShellMenuState } from './sidebar/LocalShellContextMenu.js';
import { HostTree, type HostTreeHandle, type TreeSessionsBinding } from './sidebar/HostTree.js';
import { HostViewBar } from './sidebar/HostViewBar.js';
import { SelectionBar } from './sidebar/SelectionBar.js';
import type { RexHostMenuState, SessionRowMenuState } from './sidebar/SessionRowMenu.js';
import {
  LocalTerminalRows,
  UnsavedRexHosts,
  type SessionRowHandlers,
  type UnsavedRexHost,
} from './sidebar/SidebarPinnedRows.js';
import type { LaunchTarget } from './sidebar/LaunchGroupDialog.js';
import { useSaveRexHost } from './sidebar/useSaveRexHost.js';
import { useSessionFolds } from './sidebar/useSessionFolds.js';
import { layout } from '../theme.js';
import { useSidebarTree } from './sidebar/useSidebarTree.js';
import { useSidebarTreeActions } from './sidebar/useSidebarTreeActions.js';

const SidebarMenus = lazyReady(loadSidebarMenus, (module) => module.SidebarMenus);

const EMPTY_SHELLS: LocalShellProfileConfig[] = [];
const NO_ROWS: readonly VisibleNode[] = [];

/** The fold of the group of Rex hosts that are no sidebar hosts, kept where the hosts' folds are. */
const UNSAVED_REX_KEY = 'section:rex-unsaved';

/** The fixed rows above the tree share the tree rows' exact geometry. */
const fixedRowSx = [treeRowSx(0, undefined), { gap: 0.75 }] as const;

/** The host manager follows the stores it reads and ignores unrelated changes in the shell. */
export const SessionSidebar = memo(function SessionSidebar() {
  const setHostEditor = useUiStore((s) => s.setHostEditor);
  const setFolderDialog = useUiStore((s) => s.setFolderDialog);
  const setSharedSessionsDialog = useUiStore((s) => s.setSharedSessionsDialog);
  const sidebarPosition = usePrefsStore((state) => state.sidebarPosition);
  const openGesture = usePrefsStore((state) => state.sidebarOpenGesture);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HostTreeHandle>(null);
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<HostMenuState | null>(null);
  const [sessionsMenu, setSessionsMenu] = useState<HostSessionsMenuState | null>(null);
  const [folderMenu, setFolderMenu] = useState<FolderMenuState | null>(null);
  const [panelMenu, setPanelMenu] = useState<{ top: number; left: number } | null>(null);
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null);
  const [shellMenu, setShellMenu] = useState<LocalShellMenuState | null>(null);
  const [sessionMenu, setSessionMenu] = useState<SessionRowMenuState | null>(null);
  const [rexHostMenu, setRexHostMenu] = useState<RexHostMenuState | null>(null);
  const [launchTarget, setLaunchTarget] = useState<LaunchTarget | null>(null);
  /** Only the rows something runs on: a Rex session, or a tab of this window. */
  const [activeOnly, setActiveOnly] = useState(false);

  const catalog = useSidebarTree(filter, activeOnly);
  const {
    config, allHosts, liveByKey, wslLauncherHosts, wslShellProfiles, visibleLocalShellProfiles,
    normalizedFilter, savedMatch, bestMatch, matchKey, needle, filtering, tree, shownTree, hostView, hostGrouping,
    sessions, folders, hostDetail, scope, setScopePath, isExpandedShown, setExpandedShown,
    collapseSubtree, empty, setPrefs,
  } = catalog;
  const {
    selection, setSelection, clearSelection, selectedHosts, editHosts, requestDelete,
    requestDeleteHosts, moveHosts, reorderEnabled, alphabetizeHosts, moveHostByKey, moveHost,
    moveFolderByKey, moveFolder, dnd, deleteFolder, menuPosition, folderMenuPosition, folderMenuHostCount,
  } = useSidebarTreeActions(catalog, menu, folderMenu);

  // Shared sessions links, by the folder each keeps its hosts in.
  const queryClient = useQueryClient();
  const { data: sharedSessions } = useSharedSessionSources();
  const sharedSessionsBeingRead = useSharedSessionsBeingRead();
  const stopFollowing = useDeleteSharedSessionSource();
  const linkByFolderKey = useMemo(
    () => new Map((sharedSessions?.sources ?? []).map((source) => [folderKey(source.folder), source])),
    [sharedSessions],
  );
  const folderLink = useCallback(
    (key: string) => {
      const source = linkByFolderKey.get(key);
      if (!source) return undefined;
      const state = sharedSessionsState(source);
      const failing = state.tone === 'error';
      return {
        tooltip: failing
          ? `Shared sessions not updated: ${state.text}`
          : `Shared sessions from ${sharedSessionsOrigin(source.url)} · ${state.text}`,
        failing,
      };
    },
    [linkByFolderKey],
  );
  const folderMenuLink = folderMenu ? linkByFolderKey.get(folderMenu.node.key) : undefined;

  const folderColor = useCallback(
    (key: string) => folders.folderStyle(key)?.color,
    [folders],
  );
  const folderIconId = useCallback(
    (key: string) => folders.folderStyle(key)?.icon,
    [folders],
  );

  const quickConnectable = !!normalizedFilter && !savedMatch && isQuickConnectTarget(filter);

  const onEnter = () => {
    if (bestMatch) connectManagedHost(bestMatch);
    else if (quickConnectable) connectTarget(filter.trim());
    else return;
    setFilter('');
  };

  const openMenu = useCallback(
    (host: ManagedHost, anchor: HTMLElement, position?: { top: number; left: number }) => {
      if (host.kind !== 'wsl') {
        setMenu({ anchor, position, host });
        return;
      }
      // A distribution is entered by a shell, and its menu is that shell's.
      const box = anchor.getBoundingClientRect();
      setShellMenu({
        position: position ?? { top: box.bottom, left: box.left },
        profile: host.entry.launcher,
        wsl: host.entry.automatic,
      });
    },
    [],
  );

  /**
   * A host that already has tabs in this window lists them first, so a click
   * lands on the session you had instead of stacking up duplicates. A
   * middle-click, and any host with nothing open, connect straight away.
   */
  const activateHost = useCallback(
    (host: ManagedHost, anchor: HTMLElement | undefined, gesture: HostActivation) => {
      const key = managedHostKey(host);
      const hasSessions = useTabsStore.getState().tabs.some((tab) => tabHostKey(tab) === key);
      // The second click of a double-click on a host that had nothing open
      // finds the tab the first click just made; connecting again lets the
      // launch guard swallow it rather than answering with a menu.
      if (gesture.plain) {
        connectManagedHost(host, undefined, { plain: true });
        return;
      }
      if (!anchor || !hasSessions || gesture.newSession || gesture.repeat) {
        connectManagedHost(host);
        // The first click has opened the tab, and the second has put the keyboard on the row.
        if (gesture.repeat) focusActiveTab();
        return;
      }
      setSessionsMenu({ anchor, host, openedAt: performance.now() });
    },
    [],
  );

  const launchNode = useCallback(
    (node: ContainerNode) =>
      setLaunchTarget({ label: node.label, hosts: collectHosts(node) }),
    [],
  );

  const openFolderMenu = useCallback(
    (node: ContainerNode, anchor: HTMLElement, position?: { top: number; left: number }) => {
      // ssh_config file groups are defined by the config file, not by Muxus.
      if (node.kind !== 'folder') return;
      setFolderMenu({ anchor, position, node });
    },
    [],
  );

  // What a host lists beneath itself folds apart from the folders.
  const { isExpanded: sessionsExpanded, setExpanded: setSessionsExpanded } = useSessionFolds(
    filtering,
    `${needle}\n${activeOnly}`,
  );

  const openSessionMenu = useCallback(
    (node: SessionNode, position: { top: number; left: number }) => setSessionMenu({ node, position }),
    [],
  );
  // Read when a row moves, so the rows keep one handler however the list changes.
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const moveSession = useCallback(
    (node: SessionNode, delta: -1 | 1) => moveSessionRow(sessionsRef.current, node, delta),
    [],
  );
  const treeSessions = useMemo<TreeSessionsBinding>(
    () => ({
      byKey: sessions.byKey,
      isExpanded: sessionsExpanded,
      setExpanded: setSessionsExpanded,
      onOpen: openSessionRow,
      onClose: closeSessionRow,
      onMenu: openSessionMenu,
      onMove: moveSession,
    }),
    [sessions.byKey, sessionsExpanded, setSessionsExpanded, openSessionMenu, moveSession],
  );
  const toggleSessionRow = useCallback(
    (row: VisibleNode) => setSessionsExpanded(row.key, !row.expanded),
    [setSessionsExpanded],
  );
  const pinnedRowHandlers = useMemo<SessionRowHandlers>(
    () => ({
      onOpen: openSessionRow,
      onToggle: toggleSessionRow,
      onClose: closeSessionRow,
      onMenu: openSessionMenu,
      onMove: moveSession,
    }),
    [toggleSessionRow, openSessionMenu, moveSession],
  );

  // This computer, above the tree: the shells it starts and what runs here.
  const localSessions = sessions.byKey.get(LOCAL_ENVIRONMENT_KEY);
  // The row the shell menu is open for keeps its sessions under this key.
  const shellMenuKey = shellMenu?.profile
    ? (wslLauncherHosts.get(shellMenu.profile.id)?.key ?? '')
    : LOCAL_ENVIRONMENT_KEY;
  const shellMenuRexHidden = useRexHostsStore((state) => !!state.hosts[shellMenuKey]?.hidden);
  const localExpanded = sessionsExpanded(LOCAL_ENVIRONMENT_KEY);
  const localRowsRef = useRef<readonly VisibleNode[]>(NO_ROWS);
  const localRows = useMemo(
    () =>
      localSessions && localExpanded
        ? shareVisibleRows(
            localRowsRef.current,
            flattenSessionRows(localSessions.rows, sessionsExpanded, { depth: 1 }),
          )
        : NO_ROWS,
    [localSessions, localExpanded, sessionsExpanded],
  );
  localRowsRef.current = localRows;
  const toggleLocal = useCallback(
    () => setSessionsExpanded(LOCAL_ENVIRONMENT_KEY, !localExpanded),
    [setSessionsExpanded, localExpanded],
  );
  // Narrowed to what runs, the shells that could be started are not it.
  const shownLocalShellProfiles = activeOnly ? EMPTY_SHELLS : visibleLocalShellProfiles;
  const localShown = !activeOnly || sessions.active.has(LOCAL_ENVIRONMENT_KEY);

  // Rex hosts that are no hosts of the sidebar, in a group of their own.
  const unsavedHosts = useMemo<UnsavedRexHost[]>(
    () =>
      sessions.unsaved.flatMap((key): UnsavedRexHost[] => {
        const entry = sessions.byKey.get(key);
        if (!entry?.rex) return [];
        if (activeOnly && !sessions.active.has(key)) return [];
        const expanded = entry.rows.length > 0 ? sessionsExpanded(key) : undefined;
        return [
          {
            key,
            sessions: entry,
            expanded,
            rows: expanded ? flattenSessionRows(entry.rows, sessionsExpanded, { depth: 1 }) : NO_ROWS,
          },
        ];
      }),
    [sessions, activeOnly, sessionsExpanded],
  );
  const unsavedOpen = sessionsExpanded(UNSAVED_REX_KEY);
  const toggleUnsaved = useCallback(
    () => setSessionsExpanded(UNSAVED_REX_KEY, !unsavedOpen),
    [setSessionsExpanded, unsavedOpen],
  );
  const connectUnsaved = useCallback((host: EnvironmentHost, plain = false) => {
    if (host.profile?.kind === 'ssh') connectTarget(host.profile.target, undefined, undefined, { plain });
  }, []);
  const openRexHostMenu = useCallback(
    (host: EnvironmentHost, position: { top: number; left: number }) =>
      setRexHostMenu({ host, position }),
    [],
  );

  const saveRexHost = useSaveRexHost(allHosts);

  const toggleActiveOnly = useCallback(() => setActiveOnly((only) => !only), []);
  // What a search or the narrowing to what runs found above the tree.
  const pinnedFound =
    unsavedHosts.length > 0 || (localShown && (localSessions?.rows.length ?? 0) > 0);
  // Hover cards open toward the panes, wherever the sidebar docks.
  const onRight = sidebarPosition === 'right';
  const hoverPlacement = onRight ? 'left' : 'right';

  return (
    <Box
      // Every menu and the launch dialog live in one lazy chunk. Pointing at
      // the sidebar at all is enough warning to have it ready by the time a
      // right-click lands.
      onMouseEnter={() => void loadSidebarMenus()}
      sx={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* As tall as the other panels' title rows and the tab strip beside
          them, so search, titles and tabs share one line. */}
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          height: layout.tabStripHeight,
          flexShrink: 0,
          boxSizing: 'border-box',
          pl: 1.25,
          pr: 0.75,
          alignItems: 'center',
        }}
      >
        <TextField
          fullWidth
          inputRef={searchRef}
          placeholder="Search or user@host ⏎"
          value={filter}
          onChange={(e) => {
            const next = e.target.value;
            setFilter(next);
            // Quick-connect commonly goes straight from typing to Enter, so
            // overlap the lazy terminal chunk with the user's input.
            if (next.trim()) void loadTerminalViewImpl();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onEnter();
            if (e.key === 'Escape') setFilter('');
            if (e.key === 'ArrowDown') {
              // Hand off to the tree rather than moving the text cursor.
              e.preventDefault();
              treeRef.current?.focusMatch();
            }
          }}
          slotProps={{
            htmlInput: { 'data-app-shortcuts': true },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ fontSize: 17 }} />
                </InputAdornment>
              ),
              endAdornment: filter ? (
                <InputAdornment position="end">
                  <Tooltip title="Clear search">
                    <IconButton
                      edge="end"
                      size="small"
                      // Escape does this from the keyboard, and Enter here would also connect.
                      tabIndex={-1}
                      aria-label="Clear search"
                      onClick={() => {
                        setFilter('');
                        searchRef.current?.focus();
                      }}
                    >
                      <ClearIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                </InputAdornment>
              ) : undefined,
              sx: { height: layout.tabStripHeight - 6, fontSize: 13, pl: 1.25 },
            },
          }}
        />
        {/* Adding a folder lives in the panel's right-click menu: one action in
            the header leaves the search box the width it needs to say that it
            also connects. */}
        <Tooltip title={addMenu ? '' : 'Add a host, folder or shared sessions link'}>
          <IconButton
            size="small"
            aria-label="Add"
            aria-haspopup="menu"
            aria-expanded={addMenu ? true : undefined}
            onMouseEnter={() => void loadHostEditorDialog()}
            onFocus={() => void loadHostEditorDialog()}
            onClick={(event) => setAddMenu(event.currentTarget)}
          >
            <AddIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>

      <HostViewBar
        view={hostView}
        onViewChange={(sidebarHostView) => setPrefs({ sidebarHostView })}
        grouping={hostGrouping}
        onGroupingChange={(sidebarHostGrouping) => setPrefs({ sidebarHostGrouping })}
        scopePath={filtering ? '' : scope.path}
        onScopeChange={setScopePath}
        summary={hostSummary(allHosts.length)}
        active={{ count: sessions.active.size, only: activeOnly, onToggle: toggleActiveOnly }}
        onOpenHostsTab={() => useTabsStore.getState().openHosts()}
      />

      <Box
        ref={scrollRef}
        sx={{ flex: 1, overflowY: 'auto', pb: 1 }}
        // Rows stop this from reaching the panel, so anything that gets here is
        // empty space: the one place a root-level folder can be asked for.
        onContextMenu={(event) => {
          event.preventDefault();
          setPanelMenu({ top: event.clientY, left: event.clientX });
        }}
        // Where a plain click selects a host, a click beside the rows lets go
        // of it, as in a file manager.
        onClick={(event) => {
          if (openGesture !== 'double-click') return;
          if (!(event.target as Element).closest('li, button')) clearSelection();
        }}
      >
        <List dense disablePadding>
          {localShown ? (
            <LocalTerminalRows
              openGesture={openGesture}
              hoverPlacement={hoverPlacement}
              launchers={shownLocalShellProfiles}
              wslLaunchers={wslShellProfiles}
              sessions={localSessions}
              expanded={localExpanded}
              onToggle={toggleLocal}
              rows={localRows}
              handlers={pinnedRowHandlers}
              onShellMenu={setShellMenu}
            />
          ) : null}
          {quickConnectable && (
            <ListItemButton
              component="li"
              sx={fixedRowSx}
              onMouseEnter={() => void loadTerminalViewImpl()}
              onFocus={() => void loadTerminalViewImpl()}
              onClick={(event) => {
                if (!clickOpensRow(event.detail, openGesture)) return;
                connectTarget(filter.trim());
                setFilter('');
              }}
            >
              <BoltIcon sx={{ fontSize: 16, flexShrink: 0 }} color="primary" />
              <Box component="span" sx={{ ...treeLabelSx, minWidth: 0, color: 'primary.main' }}>
                Connect to {filter.trim()}
              </Box>
            </ListItemButton>
          )}
        </List>

        <UnsavedRexHosts
          hosts={unsavedHosts}
          open={unsavedOpen}
          onToggleOpen={toggleUnsaved}
          onToggleHost={setSessionsExpanded}
          openGesture={openGesture}
          handlers={pinnedRowHandlers}
          onConnect={connectUnsaved}
          onSave={saveRexHost}
          onMenu={openRexHostMenu}
        />

        {config?.error && (
          <Alert severity="warning" sx={{ mx: 1, my: 0.5, py: 0, fontSize: 12 }}>
            {config.error}
          </Alert>
        )}

        <HostTree
          ref={treeRef}
          tree={shownTree}
          flat={hostView !== 'tree'}
          hostDetail={hostDetail}
          onBack={
            hostView === 'scope' && scope.path && !filtering
              ? () => setScopePath(folderParentPath(scope.path))
              : undefined
          }
          scrollContainer={scrollRef}
          matchKey={matchKey}
          sessionsMenuKey={sessionsMenu ? managedHostKey(sessionsMenu.host) : undefined}
          selectedKeys={selection}
          onSelectionChange={setSelection}
          isExpanded={isExpandedShown}
          setExpanded={setExpandedShown}
          folderColor={folderColor}
          folderIconId={folderIconId}
          folderLink={folderLink}
          liveByKey={liveByKey}
          // Alt+Arrow moves a host among its siblings, which only the tree shows.
          reorderEnabled={reorderEnabled && hostView === 'tree'}
          openGesture={openGesture}
          onActivate={activateHost}
          onHostMenu={openMenu}
          onFolderMenu={openFolderMenu}
          onLaunch={launchNode}
          onMoveHost={moveHost}
          onMoveFolder={moveFolder}
          // Escape lets go of a selection before it leaves the tree.
          onEscape={() =>
            selection.size > 0 ? clearSelection() : searchRef.current?.focus()
          }
          hoverPlacement={hoverPlacement}
          dnd={dnd.binding}
          sessions={treeSessions}
        />

        {empty && (
          <Stack spacing={1.5} sx={{ alignItems: 'center', p: 3, textAlign: 'center' }}>
            <DnsOutlinedIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
            <Typography variant="body2" color="textSecondary">
              No saved hosts yet.
            </Typography>
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddIcon />}
              onMouseEnter={() => void loadHostEditorDialog()}
              onFocus={() => void loadHostEditorDialog()}
              onClick={() => setHostEditor({ mode: 'new' })}
            >
              Add your first host
            </Button>
          </Stack>
        )}
        {!empty && tree.hosts.length === 0 && !filtering && activeOnly && !pinnedFound ? (
          <Stack spacing={1.5} sx={{ alignItems: 'center', p: 2, textAlign: 'center' }}>
            <Typography variant="body2" color="textSecondary">
              Nothing is running.
            </Typography>
            <Button size="small" variant="outlined" onClick={toggleActiveOnly}>
              Show every host
            </Button>
          </Stack>
        ) : null}
        {!empty && tree.hosts.length === 0 && (filtering || !activeOnly) && !pinnedFound ? (
          // Nothing matched is the moment you are most likely to want the host
          // you just typed, so offer to save it rather than only saying no.
          <Stack spacing={1.5} sx={{ alignItems: 'center', p: 2, textAlign: 'center' }}>
            <Typography variant="body2" color="textSecondary">
              No hosts match.
            </Typography>
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddIcon />}
              sx={{ maxWidth: '100%' }}
              onMouseEnter={() => void loadHostEditorDialog()}
              onFocus={() => void loadHostEditorDialog()}
              onClick={() => setHostEditor({ mode: 'new', prefillTarget: filter.trim() })}
            >
              Add “{filter.trim()}”
            </Button>
          </Stack>
        ) : null}
      </Box>

      {selectedHosts.length > 0 ? (
        <SelectionBar
          count={selectedHosts.length}
          onEdit={() => editHosts(selectedHosts)}
          onMove={() => moveHosts(selectedHosts)}
          onDelete={() => requestDeleteHosts(selectedHosts)}
          onRunScript={() => openScriptsFor(selectedHosts, 'The selection')}
          onClear={clearSelection}
        />
      ) : null}

      {(menu ||
        sessionsMenu ||
        folderMenu ||
        panelMenu ||
        shellMenu ||
        launchTarget ||
        addMenu ||
        sessionMenu ||
        rexHostMenu) && (
        <SidebarMenus
          host={{
            menu,
            onClose: () => setMenu(null),
            canMoveUp: reorderEnabled && menuPosition.index > 0,
            canMoveDown:
              reorderEnabled &&
              menuPosition.index >= 0 &&
              menuPosition.index < menuPosition.total - 1,
            onMove: (delta) => {
              if (menu) moveHostByKey(managedHostKey(menu.host), delta);
            },
            onDelete: requestDelete,
            onRunScript: (host) => openScriptsFor([host], 'This host'),
            onMoveToFolder: (host) => moveHosts([host]),
            // Only from a host inside a selection of several.
            selection:
              menu && selectedHosts.length > 1 && selection.has(managedHostKey(menu.host))
                ? {
                    count: selectedHosts.length,
                    onOpen: () =>
                      void openManagedHosts(inListOrder(selectedHosts, shownTree.roots.flatMap(collectHosts))),
                    onEdit: () => editHosts(selectedHosts),
                    onMove: () => moveHosts(selectedHosts),
                    onRunScript: () => openScriptsFor(selectedHosts, 'The selection'),
                    onDelete: () => requestDeleteHosts(selectedHosts),
                  }
                : undefined,
          }}
          sessions={{
            menu: sessionsMenu,
            placement: hoverPlacement,
            onClose: () => setSessionsMenu(null),
          }}
          folder={{
            menu: folderMenu,
            onClose: () => setFolderMenu(null),
            onNewHost: (node) => setHostEditor({ mode: 'new', group: node.path }),
            onNewChild: (node) => setFolderDialog({ mode: 'new', parentPath: node.path }),
            onEdit: (node) => setFolderDialog({ mode: 'edit', path: node.path }),
            onLaunch: launchNode,
            onEditHosts: (node) => editHosts(collectHosts(node)),
            onRunScript: (node) => openScriptsFor(collectHosts(node), `“${node.label}”`),
            onCollapseAll: collapseSubtree,
            onDelete: deleteFolder,
            onMove: (node, delta) => moveFolderByKey(node.key, delta),
            onSortHosts: (node) =>
              alphabetizeHosts(
                node.children.flatMap((child) =>
                  child.kind === 'host' ? [child.host] : [],
                ),
              ),
            canMoveUp: reorderEnabled && folderMenuPosition.index > 0,
            canMoveDown:
              reorderEnabled &&
              folderMenuPosition.index >= 0 &&
              folderMenuPosition.index < folderMenuPosition.total - 1,
            canSortHosts: reorderEnabled && folderMenuHostCount > 1,
            link: folderMenuLink,
            linkBusy: !!folderMenuLink && sharedSessionsBeingRead.has(folderMenuLink.id),
            onRefreshLink: (link) => void refreshSharedSessionsNow(queryClient, link),
            onEditLink: (link) => setSharedSessionsDialog({ mode: 'link', sourceId: link.id }),
            onShare: (node) => setSharedSessionsDialog({ mode: 'share', path: node.path }),
            onStopFollowing: (link) =>
              void confirmRemoveSharedSessions(link).then((answer) => {
                if (answer) stopFollowing.mutate({ id: link.id, keepHosts: answer.keepHosts });
              }),
          }}
          panel={{
            position: panelMenu,
            onClose: () => setPanelMenu(null),
            onNewHost: () => setHostEditor({ mode: 'new' }),
            onNewFolder: () => setFolderDialog({ mode: 'new' }),
            onFollowLink: () => setSharedSessionsDialog({ mode: 'link' }),
            onSortHosts: () => alphabetizeHosts(allHosts),
            folderEditsEnabled: reorderEnabled,
            canSortHosts: reorderEnabled && allHosts.length > 1,
            sidebarPosition,
            onMoveSidebar: () =>
              setPrefs({ sidebarPosition: onRight ? 'left' : 'right' }),
          }}
          shell={{
            menu: shellMenu,
            onClose: () => setShellMenu(null),
            // Of the row the menu is for: this computer's, or a distribution's.
            sessions: shellMenu?.profile
              ? sessions.byKey.get(shellMenuKey)
              : localSessions,
            rexHidden: shellMenuRexHidden,
            onShowRex: () => useRexHostsStore.getState().setHidden(shellMenuKey, false),
            wslHost: shellMenu?.profile ? wslLauncherHosts.get(shellMenu.profile.id) : undefined,
          }}
          session={{
            menu: sessionMenu,
            onClose: () => setSessionMenu(null),
            onOpen: openSessionRow,
            onCloseTabs: closeSessionRow,
            canMove: (node, delta) => canMoveSessionRow(sessions, node, delta),
            onMove: moveSession,
          }}
          rexHost={{
            menu: rexHostMenu,
            sessions: rexHostMenu ? sessions.byKey.get(rexHostMenu.host.key) : undefined,
            onClose: () => setRexHostMenu(null),
            onSave: saveRexHost,
            onCloseTabs: (ids) => void requestCloseTabs(ids),
          }}
          launch={{ target: launchTarget, onClose: () => setLaunchTarget(null) }}
          add={{
            anchor: addMenu,
            onClose: () => setAddMenu(null),
            onNewHost: () => setHostEditor({ mode: 'new' }),
            onNewFolder: () => setFolderDialog({ mode: 'new' }),
            onFollowLink: () => setSharedSessionsDialog({ mode: 'link' }),
            folderEditsEnabled: reorderEnabled,
          }}
        />
      )}
    </Box>
  );
});

/** "13 hosts": what the bar above the tree says. */
function hostSummary(total: number): string {
  return `${total} host${total === 1 ? '' : 's'}`;
}

function collectHosts(node: ContainerNode): ManagedHost[] {
  const out: ManagedHost[] = [];
  const walk = (container: ContainerNode) => {
    for (const child of container.children) {
      if (child.kind === 'host') out.push(child.host);
      else if (child.kind === 'folder') walk(child);
    }
  };
  walk(node);
  return out;
}
