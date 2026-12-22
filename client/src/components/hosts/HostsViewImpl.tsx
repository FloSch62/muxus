import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import ClearIcon from '@mui/icons-material/Clear';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import SearchIcon from '@mui/icons-material/Search';
import TableRowsOutlinedIcon from '@mui/icons-material/TableRowsOutlined';
import TerminalIcon from '@mui/icons-material/Terminal';
import { useSavedHostProfiles, useSshConfig } from '../../api/queries.js';
import { hostSections, type HostSection } from '../../host-sections.js';
import {
  buildHostTree,
  flattenSessionRows,
  narrowFolder,
  type VisibleNode,
} from '../../host-tree.js';
import {
  HOST_KIND_LABELS,
  hostsTableRow,
  managedHostKind,
  nextHostsTableSort,
  sortHostsTableRows,
  type HostKind,
} from '../../hosts-table.js';
import { loadHostEditorDialog, loadTerminalViewImpl } from '../../lazy-features.js';
import { useWslLauncherHosts, useWslShellProfiles } from '../../local-shell-launchers.js';
import {
  bestManagedHostMatch,
  groupManagedHosts,
  inListOrder,
  managedHostKey,
  type ManagedHost,
} from '../../managed-hosts.js';
import { openScriptsFor } from '../../scripts/script-jobs.js';
import {
  connectTarget,
  isQuickConnectTarget,
  openLocalTerminal,
  openManagedHosts,
  requestCloseTabs,
} from '../../session-actions.js';
import { canMoveSessionRow, closeSessionRow, moveSessionRow, openSessionRow } from '../../session-row-actions.js';
import { localRowMatches, type SessionNode } from '../../sidebar-sessions.js';
import { LOCAL_ENVIRONMENT_KEY, type EnvironmentHost } from '../../state/environments.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { useUiStore } from '../../state/ui.js';
import { FolderContextMenu } from '../sidebar/FolderContextMenu.js';
import { HostContextMenu, type HostMenuState } from '../sidebar/HostContextMenu.js';
import { HostSessionsMenu, type HostSessionsMenuState } from '../sidebar/HostSessionsMenu.js';
import { LaunchGroupDialog } from '../sidebar/LaunchGroupDialog.js';
import { LocalShellContextMenu, type LocalShellMenuState } from '../sidebar/LocalShellContextMenu.js';
import { ImportHostsButton } from '../sidebar/ImportHostsButton.js';
import {
  openHost,
  savedHost,
  sessionsUnderSearch,
  typedHost,
  type OpenableHost,
  type OpenGesture,
} from '../sidebar/open-host.js';
import { hostClickOutcome, type HostActivation } from '../sidebar/row-clicks.js';
import { SelectionBar } from '../sidebar/SelectionBar.js';
import {
  RexHostMenu,
  SessionRowMenu,
  type RexHostMenuState,
  type SessionRowMenuState,
} from '../sidebar/SessionRowMenu.js';
import type { SessionRowHandlers } from '../sidebar/SidebarPinnedRows.js';
import { useListedHosts } from '../sidebar/useAllManagedHosts.js';
import { useFolderMenu } from '../sidebar/useFolderMenu.js';
import { useFolderPrefs } from '../sidebar/useFolderPrefs.js';
import { useHostActions } from '../sidebar/useHostActions.js';
import { useLiveHostCounts } from '../sidebar/useLiveHostCounts.js';
import { useSaveRexHost } from '../sidebar/useSaveRexHost.js';
import { useSessionFolds } from '../sidebar/useSessionFolds.js';
import { useSidebarSessions } from '../sidebar/useSidebarSessions.js';
import { RunCard, type CardRunning } from './HostCard.js';
import { useHostsDnd } from './useHostsDnd.js';
import { TableHeader, RunTableRow, UnsavedRexHost } from './HostTable.js';
import { HostCardItem, HostTableItem, firstScreenful, outlinesSx, useWatchNear } from './HostListItem.js';
import { KindChip, LayoutToggle, SectionHeading, Heading, EmptyFolder, EmptyState } from './HostListControls.js';
import { rangeOf, neighbourKey } from './host-navigation.js';

const EMPTY_KEYS: ReadonlySet<string> = new Set();
const NO_ROWS: readonly VisibleNode[] = [];
const NO_UNSAVED: readonly string[] = [];
const CARD_GRID = 'repeat(auto-fill, minmax(212px, 1fr))';

/**
 * Every saved host as a tab: cards filed under their folders, or one table
 * that sorts by any column. It is the sidebar's list with room to spread out
 * — the same hosts, the same clicks, the same menus — and the place to
 * arrange them: drag a host to another folder or another spot, alone or as a
 * selection, here or across to the sidebar.
 *
 * Like the sidebar it lists what runs on each of them beneath it: the Rex
 * sessions its server keeps and the tabs of this window open to it. This
 * computer and the Rex hosts that were only typed come first, since they have
 * no folder to be filed under.
 */
export function HostsViewImpl({ visible }: { visible: boolean }) {
  const { data: config, isSuccess: sshConfigReady } = useSshConfig();
  const { data: savedData, isSuccess: savedProfilesReady } = useSavedHostProfiles();
  const hosts = config?.hosts;
  const profiles = savedData?.profiles;
  const folders = useFolderPrefs();
  // Every host the list shows, the WSL distributions of this computer among them.
  const allHosts = useListedHosts();
  const wslManaged = useMemo(() => allHosts.filter((host) => host.kind === 'wsl'), [allHosts]);
  const liveByKey = useLiveHostCounts();
  const openGesture = usePrefsStore((state) => state.sidebarOpenGesture);
  const mode = usePrefsStore((state) => state.hostsTabView);
  const sort = usePrefsStore((state) => state.hostsTabSort);
  const setPrefs = usePrefsStore((state) => state.set);
  const setHostEditor = useUiStore((state) => state.setHostEditor);

  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  const needle = useDeferredValue(normalizedQuery);
  const [kind, setKind] = useState<HostKind | 'all'>('all');
  const [selection, setSelection] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  const [focusedKey, setFocusedKey] = useState<string | undefined>();
  const [menu, setMenu] = useState<HostMenuState | null>(null);
  const [sessionsMenu, setSessionsMenu] = useState<HostSessionsMenuState | null>(null);
  const [sessionMenu, setSessionMenu] = useState<SessionRowMenuState | null>(null);
  const [rexHostMenu, setRexHostMenu] = useState<RexHostMenuState | null>(null);
  const [shellMenu, setShellMenu] = useState<LocalShellMenuState | null>(null);
  // "Today" in the last-used column is settled once per look at the tab.
  const now = useMemo(() => (visible ? Date.now() : 0), [visible]);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const refCallbacks = useRef(new Map<string, (element: HTMLElement | null) => void>());
  const anchorRef = useRef<string | undefined>(undefined);

  const files = config?.files;
  const configPath = config?.path;
  // The whole tree, never filtered: a drag has to know every host of a folder
  // to settle the order of the ones that stay.
  const tree = useMemo(
    () =>
      buildHostTree(
        groupManagedHosts(hosts ?? [], profiles ?? [], files ?? [], configPath, '', wslManaged),
        {
          knownFolders: folders.emptyFolders,
          folderOrder: folders.folderOrder,
          fileGroups: 'merged',
        },
      ),
    [hosts, profiles, files, configPath, wslManaged, folders.emptyFolders, folders.folderOrder],
  );
  const sections = useMemo(() => hostSections(tree), [tree]);
  const hostByKey = useMemo(
    () => new Map(allHosts.map((host) => [managedHostKey(host), host])),
    [allHosts],
  );

  const matching = useMemo(() => {
    if (!needle) return undefined;
    return new Set(
      groupManagedHosts(hosts ?? [], profiles ?? [], files ?? [], configPath, needle, wslManaged).flatMap(
        (group) => group.hosts.map(managedHostKey),
      ),
    );
  }, [hosts, profiles, files, configPath, needle, wslManaged]);
  // The shells that enter a WSL distribution: the menu of its host is that shell's.
  const savedShells = usePrefsStore((state) => state.localShellProfiles);
  const wslShells = useWslShellProfiles();
  const shells = useMemo(() => [...savedShells, ...wslShells], [savedShells, wslShells]);
  const wslLauncherHosts = useWslLauncherHosts(shells);
  // What runs on the hosts. Behind another tab the list keeps what it had.
  const sessions = useSidebarSessions({
    managed: allHosts,
    needle,
    hostMatches: matching,
    paused: !visible,
  });
  // A search also finds a host by what runs on it, which is then all it lists.
  const foundBySessions = useMemo(
    () =>
      matching
        ? new Set([...sessions.byKey].flatMap(([key, entry]) => (entry.rows.length > 0 ? [key] : [])))
        : undefined,
    [matching, sessions],
  );
  const shows = useCallback(
    (host: ManagedHost) => {
      if (kind !== 'all' && managedHostKind(host) !== kind) return false;
      const key = managedHostKey(host);
      return !matching || matching.has(key) || !!foundBySessions?.has(key);
    },
    [kind, matching, foundBySessions],
  );
  const kindCounts = useMemo(() => {
    const counts = new Map<HostKind, number>();
    for (const host of allHosts) {
      const hostKind = managedHostKind(host);
      counts.set(hostKind, (counts.get(hostKind) ?? 0) + 1);
    }
    return counts;
  }, [allHosts]);
  // A kind whose last host is gone must not keep hiding everything.
  useEffect(() => {
    if (kind !== 'all' && !kindCounts.has(kind)) setKind('all');
  }, [kind, kindCounts]);

  const clearSelection = useCallback(() => {
    anchorRef.current = undefined;
    setSelection(EMPTY_KEYS);
  }, []);
  const hostActions = useHostActions(hostByKey, clearSelection);
  const { editHosts, requestDelete, requestDeleteHosts, moveHosts, commitOrder, dropHosts, mutating } = hostActions;

  const filtering = !!needle || kind !== 'all';
  // Cards always follow the folders; the table does until a column is picked.
  const arranged = mode === 'cards' || !sort.column;
  // Only the hosts' own order, whole, can take a drop that says where to go.
  const droppable = sshConfigReady && savedProfilesReady && !filtering && arranged && !mutating;

  const { openFolderMenu, folderMenu, launch } = useFolderMenu({
    tree,
    allHosts,
    folders,
    reorderEnabled: droppable,
    hostActions,
  });
  // As in the sidebar, the menu acts on the hosts a search leaves of the folder.
  const openSectionMenu = useCallback(
    (section: HostSection, anchor: HTMLElement, position: { top: number; left: number }) => {
      const node = tree.foldersByKey.get(section.key);
      if (node) openFolderMenu(filtering ? narrowFolder(node, shows) : node, anchor, position);
    },
    [tree, filtering, shows, openFolderMenu],
  );

  const shownSections = useMemo(
    () => sections.map((section) => ({ section, hosts: section.hosts.filter(shows) })),
    [sections, shows],
  );
  const tableRows = useMemo(
    () =>
      mode === 'table'
        ? new Map(allHosts.map((host) => [managedHostKey(host), hostsTableRow(host, profiles)]))
        : undefined,
    [mode, allHosts, profiles],
  );
  const sortedRows = useMemo(
    () =>
      arranged || !tableRows
        ? []
        : sortHostsTableRows(
            [...tableRows.values()].filter((row) => shows(row.host)),
            sort,
          ),
    [arranged, tableRows, shows, sort],
  );
  const orderedKeys = useMemo(
    () =>
      arranged
        ? shownSections.flatMap((entry) => entry.hosts.map(managedHostKey))
        : sortedRows.map((row) => row.key),
    [arranged, shownSections, sortedRows],
  );
  const selectedHosts = useMemo(
    () => [...selection].flatMap((key) => hostByKey.get(key) ?? []),
    [selection, hostByKey],
  );
  // A deleted host simply drops out of the selection.
  useEffect(() => {
    setSelection((current) => {
      if ([...current].every((key) => hostByKey.has(key))) return current;
      return new Set([...current].filter((key) => hostByKey.has(key)));
    });
  }, [hostByKey]);

  const dnd = useHostsDnd({
    tree,
    sections,
    layout: mode === 'cards' ? 'cards' : 'rows',
    droppable,
    selection,
    scrollRef,
    contentRef,
    onDrop: (plan) => dropHosts(plan.hostKeys, plan.path, plan.order),
  });

  // Read through refs, so the callbacks handed to every card stay the same.
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const orderedRef = useRef(orderedKeys);
  orderedRef.current = orderedKeys;
  const gestureRef = useRef(openGesture);
  gestureRef.current = openGesture;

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

  // What a host lists beneath itself. The tab has the room to show it all,
  // so only a session with several terminals folds.
  const { isExpanded: sessionExpanded, setExpanded: setSessionExpanded } = useSessionFolds(!!needle, needle);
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
  const rowHandlers = useMemo<SessionRowHandlers>(
    () => ({
      onOpen: openSessionRow,
      onToggle: (row) => setSessionExpanded(row.key, !row.expanded),
      onClose: closeSessionRow,
      onMenu: openSessionMenu,
      onMove: moveSession,
    }),
    [setSessionExpanded, openSessionMenu, moveSession],
  );
  // A host whose rows did not change keeps the object it had, and its card is left alone.
  const runningBefore = useRef<ReadonlyMap<string, CardRunning>>(new Map());
  const running = useMemo(() => {
    const next = new Map<string, CardRunning>();
    for (const [key, entry] of sessions.byKey) {
      const rows = flattenSessionRows(entry.rows, sessionExpanded, { depth: 0 });
      const before = runningBefore.current.get(key);
      const same =
        before &&
        before.sessions === entry &&
        before.openGesture === openGesture &&
        before.handlers === rowHandlers &&
        before.rows.length === rows.length &&
        before.rows.every((row, index) => row.key === rows[index]!.key && row.expanded === rows[index]!.expanded);
      next.set(key, same ? before : { hostKey: key, sessions: entry, rows, openGesture, handlers: rowHandlers });
    }
    runningBefore.current = next;
    return next;
  }, [sessions, sessionExpanded, openGesture, rowHandlers]);
  /** For what nothing runs on: it lists nothing, and still opens by the same clicks. */
  const idle = useMemo<CardRunning>(
    () => ({ rows: NO_ROWS, openGesture, handlers: rowHandlers }),
    [openGesture, rowHandlers],
  );

  // This computer and the Rex hosts that are no saved host: no kind of saved
  // host, so they show while every kind does.
  const localEntry = sessions.byKey.get(LOCAL_ENVIRONMENT_KEY);
  // The row the shell menu is open for keeps its sessions under this key.
  const shellMenuKey = shellMenu?.profile
    ? (wslLauncherHosts.get(shellMenu.profile.id)?.key ?? '')
    : LOCAL_ENVIRONMENT_KEY;
  const shellMenuRexHidden = useRexHostsStore((state) => !!state.hosts[shellMenuKey]?.hidden);
  const localShown =
    kind === 'all' && (!needle || localRowMatches(needle) || (localEntry?.rows.length ?? 0) > 0);
  const unsavedKeys = kind === 'all' ? sessions.unsaved : NO_UNSAVED;
  const openLocalMenu = useCallback(
    (position: { top: number; left: number }) => setShellMenu({ position, profile: null, wsl: false }),
    [],
  );
  const activateLocal = useCallback(
    (_anchor: HTMLElement | undefined, { plain }: OpenGesture) => void openLocalTerminal(undefined, { plain }),
    [],
  );
  const open = useCallback((host: OpenableHost, anchor: HTMLElement | undefined, gesture: OpenGesture) => {
    openHost(host, gesture, () => {
      if (anchor) setSessionsMenu({ anchor, position: gesture.position, host, openedAt: performance.now() });
    });
  }, []);
  const activateUnsaved = useCallback(
    (host: EnvironmentHost, anchor: HTMLElement | undefined, gesture: OpenGesture) => {
      if (host.profile?.kind === 'ssh') open(typedHost(host.profile.target), anchor, gesture);
    },
    [open],
  );
  const openRexHostMenu = useCallback(
    (host: EnvironmentHost, position: { top: number; left: number }) => setRexHostMenu({ host, position }),
    [],
  );
  const saveRexHost = useSaveRexHost(allHosts);

  /**
   * The sidebar's click rules: Ctrl/Cmd-click toggles, Shift-click selects a
   * range, and a plain click connects — or selects, where hosts open on a
   * double-click.
   */
  const activate = useCallback(
    (host: ManagedHost, anchor: HTMLElement | undefined, gesture: HostActivation) => {
      const key = managedHostKey(host);
      const current = selectionRef.current;
      switch (hostClickOutcome(gesture, gestureRef.current, current.size > 0)) {
        case 'toggle': {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          anchorRef.current = key;
          setSelection(next);
          return;
        }
        case 'extend':
          setSelection(rangeOf(orderedRef.current, anchorRef.current ?? key, key));
          anchorRef.current ??= key;
          return;
        case 'select':
          anchorRef.current = key;
          setSelection(new Set([key]));
          return;
        case 'open': {
          if ((gesture.clicks ?? 0) > 0) anchorRef.current = key;
          const repeat = gestureRef.current === 'click' && gesture.repeat;
          open(savedHost(host), anchor, { ...gesture, repeat });
          return;
        }
        case 'ignore':
          return;
      }
    },
    [open],
  );
  const toggleSelected = useCallback((key: string) => {
    setSelection((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    anchorRef.current = key;
  }, []);

  const registerRef = useCallback((key: string) => {
    let callback = refCallbacks.current.get(key);
    if (!callback) {
      callback = (element: HTMLElement | null) => {
        if (element) itemRefs.current.set(key, element);
        else itemRefs.current.delete(key);
      };
      refCallbacks.current.set(key, callback);
    }
    return callback;
  }, []);

  const watchNear = useWatchNear(scrollRef);
  const firstKeys = useMemo(
    () => new Set(orderedKeys.slice(0, firstScreenful(mode))),
    [orderedKeys, mode],
  );
  const tabStop = focusedKey && orderedKeys.includes(focusedKey) ? focusedKey : orderedKeys[0];
  const focusKey = (key: string | undefined) => {
    if (!key) return;
    // A host that was not drawn yet is, as the tab stop: only then can it take the focus.
    flushSync(() => setFocusedKey(key));
    itemRefs.current.get(key)?.focus();
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection(new Set(orderedKeys));
      return;
    }
    if (event.key === 'Escape') {
      if (selection.size === 0) return;
      event.preventDefault();
      clearSelection();
      return;
    }
    // What a host lists has keys of its own, and what is no saved host is
    // neither deleted nor part of the walk through them.
    if ((event.target as HTMLElement).closest('[data-running-rows], [data-run-head]')) return;
    if (event.key === 'Delete' && !modifier) {
      // A heading or the button of an empty folder stands for no host.
      const pressedOn = (event.target as HTMLElement).closest<HTMLElement>('[data-host-key]')?.dataset.hostKey;
      const targets = selectedHosts.length > 0 ? selectedHosts : hostsOf(hostByKey, pressedOn);
      if (targets.length === 0) return;
      event.preventDefault();
      requestDeleteHosts(targets);
      return;
    }
    if (modifier || event.altKey || !tabStop) return;
    const next = neighbourKey(event.key, tabStop, orderedKeys, itemRefs.current, mode);
    if (next === undefined) return;
    event.preventDefault();
    if (event.shiftKey) {
      anchorRef.current ??= tabStop;
      setSelection(rangeOf(orderedKeys, anchorRef.current, next));
    }
    focusKey(next);
  };

  const savedMatch = useMemo(
    () => bestManagedHostMatch(allHosts, normalizedQuery),
    [allHosts, normalizedQuery],
  );
  // Of the hosts that are listed, that is.
  const bestMatch = useMemo(
    () =>
      kind === 'all'
        ? savedMatch
        : bestManagedHostMatch(allHosts.filter((host) => managedHostKind(host) === kind), normalizedQuery),
    [allHosts, kind, normalizedQuery, savedMatch],
  );
  const bestKey = bestMatch && managedHostKey(bestMatch);
  // The name of a host that is not listed is no address, nor is a bare word among other kinds than SSH.
  const dials = !savedMatch && (kind === 'all' || kind === 'ssh' || query.includes('@'));
  const onSearchEnter = (field: HTMLElement, newSession: boolean) => {
    const clear = () => setQuery('');
    if (bestMatch) {
      const host = savedHost(bestMatch);
      const opened = openHost(host, { newSession, repeat: false }, () =>
        setSessionsMenu(sessionsUnderSearch(host, field, 'right', clear)),
      );
      // While the list asks which session, the search still shows whose they are.
      if (!opened) return;
    } else if (dials && isQuickConnectTarget(query)) connectTarget(query.trim());
    else return;
    clear();
  };

  const total = allHosts.length;
  const shown = orderedKeys.length;
  const draggingHere = dnd.dragging && droppable;
  const renderedSections = shownSections.filter(
    ({ section, hosts: list }) =>
      list.length > 0 ||
      (section.empty && !filtering) ||
      // Mid-drag every folder is somewhere to drop, also one that holds only folders.
      (draggingHere && section.kind === 'folder'),
  );
  const menuSection = menu
    ? sections.find((section) => section.hosts.includes(menu.host))
    : undefined;
  const menuIndex = menuSection && menu ? menuSection.hosts.indexOf(menu.host) : -1;
  const sectionStyle = (section: HostSection) =>
    section.kind === 'folder' ? folders.folderStyle(section.key) : undefined;

  const itemProps = (host: ManagedHost, key: string) => ({
    hostKey: key,
    host,
    live: liveByKey.get(key),
    selected: selection.has(key),
    focused: key === tabStop,
    dragging: dnd.draggedKeys.has(key),
    onActivate: activate,
    onMenu: openMenu,
    onDragStart: dnd.onDragStart,
    onDragEnd: dnd.onDragEnd,
    registerRef: registerRef(key),
    running: running.get(key),
    first: firstKeys.has(key),
    watchNear,
  });
  const cards = mode === 'cards';
  const sectionSx = { pt: cards ? 1 : 0, pb: cards ? 0.5 : 0 };
  const gridSx = { display: 'grid', gridTemplateColumns: CARD_GRID, gap: 1 };
  const renderSection = ({ section, hosts: list }: (typeof renderedSections)[number]) => {
    const style = sectionStyle(section);
    const accepting = draggingHere && dnd.target?.sectionKey === section.key;
    const placeholder =
      list.length === 0 ? (
        <EmptyFolder
          dragging={draggingHere}
          accepting={accepting}
          table={!cards}
          onAdd={() => setHostEditor({ mode: 'new', group: section.path })}
        />
      ) : null;
    return (
      <Box key={section.key} data-section-key={section.key} sx={sectionSx}>
        {section.headless ? null : (
          <SectionHeading
            section={section}
            count={list.length}
            color={style?.color}
            iconId={style?.icon}
            accepting={accepting}
            table={mode === 'table'}
            onMenu={openSectionMenu}
          />
        )}
        {mode === 'cards' ? (
          <Box sx={gridSx}>
            {list.map((host) => {
              const key = managedHostKey(host);
              return <HostCardItem key={key} {...itemProps(host, key)} />;
            })}
            {placeholder}
          </Box>
        ) : (
          <>
            {list.map((host) => {
              const key = managedHostKey(host);
              const row = tableRows?.get(key);
              return row ? (
                <HostTableItem key={key} {...itemProps(host, key)} row={row} now={now} onToggleSelected={toggleSelected} />
              ) : null;
            })}
            {placeholder}
          </>
        )}
      </Box>
    );
  };
  const RunItem = cards ? RunCard : RunTableRow;

  return (
    <Box
      data-muxus-hosts-tab=""
      sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}
    >
      <Stack
        direction="row"
        useFlexGap
        sx={{ flexShrink: 0, flexWrap: 'wrap', alignItems: 'center', gap: 1, px: 2.5, pt: 1.75, pb: 1.25 }}
      >
        <TextField
          inputRef={searchRef}
          placeholder="Search or user@host ⏎"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (event.target.value.trim()) void loadTerminalViewImpl();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSearchEnter(event.currentTarget, event.shiftKey);
            if (event.key === 'Escape' && query) {
              event.stopPropagation();
              setQuery('');
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              focusKey(bestKey && orderedKeys.includes(bestKey) ? bestKey : orderedKeys[0]);
            }
          }}
          slotProps={{
            htmlInput: { 'aria-label': 'Search hosts or connect', 'data-app-shortcuts': true },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
              endAdornment: query ? (
                <InputAdornment position="end">
                  <Tooltip title="Clear search">
                    <IconButton
                      edge="end"
                      size="small"
                      // Escape does this from the keyboard, and Enter here would also connect.
                      tabIndex={-1}
                      aria-label="Clear search"
                      onClick={() => {
                        setQuery('');
                        searchRef.current?.focus();
                      }}
                    >
                      <ClearIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                </InputAdornment>
              ) : undefined,
            },
          }}
          sx={{ flex: '1 1 240px', maxWidth: 360 }}
        />
        <Stack direction="row" component="fieldset" aria-label="Kind of host" useFlexGap sx={{ gap: 0.75, m: 0, p: 0, border: 0, minWidth: 0, flexWrap: 'wrap' }}>
          <KindChip label="All" count={total} checked={kind === 'all'} onClick={() => setKind('all')} />
          {(Object.keys(HOST_KIND_LABELS) as HostKind[])
            .filter((entry) => kindCounts.has(entry))
            .map((entry) => (
              <KindChip
                key={entry}
                label={HOST_KIND_LABELS[entry]}
                count={kindCounts.get(entry) ?? 0}
                checked={kind === entry}
                onClick={() => setKind(kind === entry ? 'all' : entry)}
              />
            ))}
        </Stack>
        <Box sx={{ flex: 1 }} />
        {mode === 'table' && sort.column ? (
          <Tooltip title="Back to the folders, in the sidebar's order, where rows can be dragged">
            <Button size="small" color="inherit" onClick={() => setPrefs({ hostsTabSort: { descending: false } })}>
              Arrange by folder
            </Button>
          </Tooltip>
        ) : null}
        <Stack
          direction="row"
          component="fieldset"
          aria-label="Layout"
          sx={{ m: 0, p: 0, minWidth: 0, border: 1, borderColor: 'divider', borderRadius: '7px', overflow: 'hidden' }}
        >
          <LayoutToggle mode="cards" current={mode} label="Cards" onChange={(hostsTabView) => setPrefs({ hostsTabView })}>
            <GridViewOutlinedIcon sx={{ fontSize: 16 }} />
          </LayoutToggle>
          <LayoutToggle mode="table" current={mode} label="Table" onChange={(hostsTabView) => setPrefs({ hostsTabView })}>
            <TableRowsOutlinedIcon sx={{ fontSize: 16 }} />
          </LayoutToggle>
        </Stack>
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddIcon />}
          onMouseEnter={() => void loadHostEditorDialog()}
          onFocus={() => void loadHostEditorDialog()}
          onClick={() => setHostEditor({ mode: 'new' })}
        >
          Add host…
        </Button>
      </Stack>

      <Box
        ref={scrollRef}
        onKeyDown={onListKeyDown}
        onFocus={(event) => {
          const target = event.target as HTMLElement;
          const key = target.closest<HTMLElement>('[data-host-key]')?.dataset.hostKey;
          // Something other than the keys here put the focus on a host that is not drawn yet.
          if (target.hasAttribute('data-host-outline')) focusKey(key);
          else if (key) setFocusedKey(key);
        }}
        onClick={(event) => {
          // A click beside the hosts lets go of a selection, as in a file manager.
          if (!(event.target as Element).closest('[data-host-key], button, [role="button"]')) clearSelection();
        }}
        {...dnd.containerProps}
        sx={{ flex: 1, minHeight: 0, overflow: 'auto', px: 2.5, pb: 2.5 }}
      >
        <Box ref={contentRef} sx={[{ position: 'relative', minWidth: mode === 'table' ? 860 : undefined }, outlinesSx]}>
          {mode === 'table' ? (
            <TableHeader
              sort={sort}
              allSelected={shown > 0 && orderedKeys.every((key) => selection.has(key))}
              someSelected={selection.size > 0}
              onSort={(column) => setPrefs({ hostsTabSort: nextHostsTableSort(sort, column) })}
              onToggleAll={() =>
                setSelection(
                  orderedKeys.every((key) => selection.has(key)) ? EMPTY_KEYS : new Set(orderedKeys),
                )
              }
            />
          ) : null}

          {localShown ? (
            <Box sx={sectionSx}>
              <Box sx={cards ? gridSx : undefined}>
                <RunItem
                  environmentKey={LOCAL_ENVIRONMENT_KEY}
                  title="Local terminal"
                  subtitle="Shell on this computer"
                  icon={<TerminalIcon sx={{ fontSize: cards ? 17 : 16, color: 'text.secondary' }} />}
                  plainLabel="New terminal"
                  onActivate={activateLocal}
                  onMenu={openLocalMenu}
                  running={running.get(LOCAL_ENVIRONMENT_KEY) ?? idle}
                />
              </Box>
            </Box>
          ) : null}
          {/* The hosts in no folder follow this computer directly: only a folder is a heading. */}
          {arranged ? renderedSections.filter(({ section }) => section.headless).map(renderSection) : null}
          {unsavedKeys.length > 0 ? (
            <Box sx={sectionSx}>
              {arranged ? (
                <Heading
                  icon={DnsOutlinedIcon}
                  label="Session hosts not saved"
                  count={unsavedKeys.length}
                  tooltip="Rex or tmux sessions were found on them, but they are no saved hosts. Save one to file it in a folder."
                  table={!cards}
                />
              ) : null}
              <Box sx={cards ? gridSx : undefined}>
                {unsavedKeys.map((key) => {
                  const entry = running.get(key);
                  const rex = entry?.sessions?.rex;
                  return entry && rex ? (
                    <UnsavedRexHost
                      key={key}
                      rex={rex}
                      running={entry}
                      cards={cards}
                      onActivate={activateUnsaved}
                      onSave={saveRexHost}
                      onMenu={openRexHostMenu}
                    />
                  ) : null;
                })}
              </Box>
            </Box>
          ) : null}

          {arranged
            ? renderedSections.filter(({ section }) => !section.headless).map(renderSection)
            : sortedRows.map((row) => (
                <HostTableItem
                  key={row.key}
                  {...itemProps(row.host, row.key)}
                  row={row}
                  now={now}
                  onToggleSelected={toggleSelected}
                />
              ))}

          {dnd.indicator && draggingHere ? (
            <Box
              aria-hidden
              data-hosts-drop-indicator
              sx={(theme) => ({
                position: 'absolute',
                left: dnd.indicator!.left,
                top: dnd.indicator!.top,
                width: dnd.indicator!.width,
                height: dnd.indicator!.height,
                borderRadius: '2px',
                bgcolor: 'primary.main',
                boxShadow: `0 0 8px ${alpha(theme.palette.primary.main, 0.55)}`,
                pointerEvents: 'none',
                zIndex: 3,
              })}
            />
          ) : null}

          {total === 0 ? (
            <EmptyState
              title="No saved hosts yet."
              action="Add your first host"
              onAction={() => setHostEditor({ mode: 'new' })}
            >
              <ImportHostsButton />
            </EmptyState>
          ) : shown === 0 && !localShown && unsavedKeys.length === 0 ? (
            <EmptyState
              title="No hosts match."
              action={query.trim() ? `Add “${query.trim()}”` : undefined}
              onAction={() => setHostEditor({ mode: 'new', prefillTarget: query.trim() })}
            />
          ) : null}
        </Box>
      </Box>

      {selectedHosts.length > 0 ? (
        <Box sx={{ flexShrink: 0, bgcolor: 'sidebar' }}>
          <SelectionBar
            count={selectedHosts.length}
            onEdit={() => editHosts(selectedHosts)}
            onMove={() => moveHosts(selectedHosts)}
            onDelete={() => requestDeleteHosts(selectedHosts)}
            onRunScript={() => openScriptsFor(selectedHosts, 'The selection')}
            onClear={clearSelection}
          />
        </Box>
      ) : null}

      <HostContextMenu
        menu={menu}
        onClose={() => setMenu(null)}
        canMoveUp={droppable && menuIndex > 0}
        canMoveDown={droppable && menuIndex >= 0 && menuIndex < (menuSection?.hosts.length ?? 0) - 1}
        onMove={(delta) => {
          if (!menuSection || menuIndex < 0) return;
          const keys = menuSection.hosts.map(managedHostKey);
          const to = menuIndex + delta;
          if (to < 0 || to >= keys.length) return;
          [keys[menuIndex], keys[to]] = [keys[to]!, keys[menuIndex]!];
          commitOrder(keys);
        }}
        onDelete={requestDelete}
        onMoveToFolder={(host) => moveHosts([host])}
        onRunScript={(host) => openScriptsFor([host], 'This host')}
        selection={
          menu && selectedHosts.length > 1 && selection.has(managedHostKey(menu.host))
            ? {
                count: selectedHosts.length,
                onOpen: () =>
                  void openManagedHosts(
                    inListOrder(selectedHosts, orderedKeys.flatMap((key) => hostByKey.get(key) ?? [])),
                  ),
                onEdit: () => editHosts(selectedHosts),
                onMove: () => moveHosts(selectedHosts),
                onRunScript: () => openScriptsFor(selectedHosts, 'The selection'),
                onDelete: () => requestDeleteHosts(selectedHosts),
              }
            : undefined
        }
      />
      <FolderContextMenu {...folderMenu} />
      <LaunchGroupDialog {...launch} />
      <HostSessionsMenu menu={sessionsMenu} placement="right" onClose={() => setSessionsMenu(null)} />
      <SessionRowMenu
        menu={sessionMenu}
        onClose={() => setSessionMenu(null)}
        onOpen={openSessionRow}
        onCloseTabs={closeSessionRow}
        canMove={(node, delta) => canMoveSessionRow(sessions, node, delta)}
        onMove={moveSession}
      />
      <RexHostMenu
        menu={rexHostMenu}
        sessions={rexHostMenu ? sessions.byKey.get(rexHostMenu.host.key) : undefined}
        onClose={() => setRexHostMenu(null)}
        onSave={saveRexHost}
        onCloseTabs={(ids) => void requestCloseTabs(ids)}
      />
      <LocalShellContextMenu
        menu={shellMenu}
        onClose={() => setShellMenu(null)}
        // Of the row the menu is for: this computer's, or a distribution's.
        sessions={shellMenu?.profile ? sessions.byKey.get(shellMenuKey) : localEntry}
        rexHidden={shellMenuRexHidden}
        onShowRex={() => useRexHostsStore.getState().setHidden(shellMenuKey, false)}
        wslHost={shellMenu?.profile ? wslLauncherHosts.get(shellMenu.profile.id) : undefined}
      />
    </Box>
  );
}

function hostsOf(hostByKey: ReadonlyMap<string, ManagedHost>, key: string | undefined): ManagedHost[] {
  const host = key ? hostByKey.get(key) : undefined;
  return host ? [host] : [];
}
