import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import type { SftpEntry, SftpListResponse } from '@muxus/shared';
import { apiFetch } from '../../api/http.js';
import { useSftpList } from '../../api/queries.js';
import { emptySftpListingLabel, startingSftpPlace, type SftpPlace } from '../../sftp-panel-state.js';
import {
  EMPTY_SFTP_SELECTION,
  selectSftpEntry,
  sftpContextSelection,
  visibleSftpSelection,
  type SftpSelectGesture,
  type SftpSelection,
} from '../../sftp-selection.js';
import { DEFAULT_SFTP_SORT, type SftpSort } from '../../sftp-sort.js';
import { expandedFolderPaths, fileRows, type FileRow } from '../../sftp-view.js';
import { usePrefsStore } from '../../state/prefs.js';
import { showToast } from '../../state/toast.js';

const NO_ENTRIES: readonly SftpEntry[] = [];
const NOTHING_EXPANDED: ReadonlySet<string> = new Set();

export function useFileListing({
  connId,
  initialPath,
  terminalPath,
  followTerminalFolder,
  place,
  placeId,
  onPlaceChange,
}: {
  connId: string;
  initialPath: string;
  terminalPath?: string;
  followTerminalFolder: boolean;
  place?: SftpPlace;
  placeId?: string;
  onPlaceChange?: (place: SftpPlace) => void;
}) {
  const startingPlace = () => startingSftpPlace(initialPath, terminalPath, followTerminalFolder, place);
  const [opening] = useState(startingPlace);
  const [placeOwner, setPlaceOwner] = useState(placeId);
  const [followedPath, setFollowedPath] = useState(opening.followedPath);
  const [path, setPath] = useState(opening.path);
  const [pathInput, setPathInput] = useState(opening.path);
  const [sort, setSort] = useState<SftpSort>(DEFAULT_SFTP_SORT);
  const [selection, setSelection] = useState<SftpSelection>(EMPTY_SFTP_SELECTION);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(opening.expanded));
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const homePathRef = useRef<string | undefined>(undefined);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const showHiddenFiles = usePrefsStore((state) => state.showHiddenFiles);
  const view = usePrefsStore((state) => state.fileBrowserView);

  const goTo = useCallback((next: string, open: ReadonlySet<string> = NOTHING_EXPANDED) => {
    setPath(next);
    setPathInput(next);
    setSelection(EMPTY_SFTP_SELECTION);
    setExpanded(open);
    setFilter('');
  }, []);
  // Both while rendering, so neither the last owner's folder nor the terminal's last one is shown or kept.
  if (placeOwner !== placeId) {
    const next = startingPlace();
    setPlaceOwner(placeId);
    setFollowedPath(next.followedPath);
    goTo(next.path, new Set(next.expanded));
  } else if (!followTerminalFolder) {
    // Following again goes to the terminal's folder, also when that is still the same.
    if (followedPath !== undefined) setFollowedPath(undefined);
  } else if (terminalPath && terminalPath !== followedPath) {
    setFollowedPath(terminalPath);
    goTo(terminalPath);
  }
  useEffect(() => {
    onPlaceChange?.({
      path,
      expanded: [...expanded],
      ...(followedPath === undefined ? {} : { followedPath }),
    });
  }, [path, expanded, followedPath, onPlaceChange]);

  const { data, isFetching, error } = useSftpList(connId, path);
  useEffect(() => {
    if (!data?.path) return;
    if (path === '.') homePathRef.current = data.path;
    setPathInput(data.path);
  }, [data?.path, path, placeId]);
  // A path longer than its field shows where it ends, which is where folders differ.
  useEffect(() => {
    const input = pathInputRef.current;
    if (input && document.activeElement !== input) input.scrollLeft = input.scrollWidth;
  }, [pathInput]);

  const currentPath = data?.path ?? path;
  const homePath = homePathRef.current ?? (path === '.' ? data?.path : undefined) ?? '.';
  const entries = data?.entries ?? NO_ENTRIES;

  // The tree lists every opened folder beside the one on show.
  const opened = useMemo(
    () => (view === 'tree' && data ? expandedFolderPaths(currentPath, expanded) : []),
    [view, data, currentPath, expanded],
  );
  const openedListings = useQueries({
    queries: opened.map((folder) => ({
      queryKey: ['sftp-list', connId, folder.path],
      queryFn: () =>
        apiFetch<SftpListResponse>(`/api/sftp/${connId}/list?path=${encodeURIComponent(folder.path)}`),
    })),
    combine: useCallback(
      (results: ReadonlyArray<{ data?: SftpListResponse; error: unknown }>) =>
        results.map((result) => ({
          entries: result.data?.entries,
          error: result.error
            ? result.error instanceof Error
              ? result.error.message
              : 'it could not be listed'
            : undefined,
        })),
      [],
    ),
  });
  const openedEntries = useMemo(() => {
    const byKey = new Map<string, readonly SftpEntry[]>();
    for (const [index, folder] of opened.entries()) {
      const listed = openedListings[index]?.entries;
      if (listed) byKey.set(folder.key, listed);
    }
    return byKey;
  }, [opened, openedListings]);
  // A folder that cannot be listed closes again and says why.
  useEffect(() => {
    const failed = opened.filter((_, index) => openedListings[index]?.error !== undefined);
    if (failed.length === 0) return;
    const [first] = failed;
    showToast('error', `Could not open ${first!.key}: ${openedListings[opened.indexOf(first!)]!.error}`);
    setExpanded((current) => {
      const next = new Set(current);
      for (const folder of failed) next.delete(folder.key);
      return next;
    });
  }, [opened, openedListings]);

  const rows = useMemo(
    () =>
      fileRows(currentPath, entries, {
        sort,
        showHidden: showHiddenFiles,
        filter,
        ...(view === 'tree' ? { expanded, children: (key: string) => openedEntries.get(key) } : {}),
      }),
    [currentPath, entries, sort, showHiddenFiles, filter, view, expanded, openedEntries],
  );
  const emptyLabel = useMemo(
    () => (isFetching || !data ? undefined : emptySftpListingLabel(entries, filter)),
    [isFetching, data, entries, filter],
  );
  const rowKeys = useMemo(() => rows.map((row) => row.key), [rows]);
  const rowsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  // Rows the filter, the hidden-files button or a closed folder hides drop out of the selection and close their menu.
  useEffect(() => {
    setSelection((current) => visibleSftpSelection(current, rowKeys));
    setMenu((current) => (current && rowsByKey.has(current.key) ? current : null));
  }, [rowKeys, rowsByKey]);
  const selectedRows = useMemo(
    () => rows.filter((row) => selection.names.has(row.key)),
    [rows, selection],
  );
  const navigate = useCallback((next: string) => goTo(next), [goTo]);
  const select = useCallback(
    (key: string, gesture: SftpSelectGesture) =>
      setSelection((current) => selectSftpEntry(current, key, gesture, rowKeys)),
    [rowKeys],
  );
  const clearSelection = useCallback(() => setSelection(EMPTY_SFTP_SELECTION), []);
  const openContextMenu = useCallback((row: FileRow, x: number, y: number) => {
    setSelection((current) => sftpContextSelection(current, row.key));
    setMenu({ x, y, key: row.key });
  }, []);
  const toggleFolder = useCallback((row: FileRow) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(row.key)) {
        // What it showed closes with it, so opening it again starts tidy.
        for (const key of next) if (key === row.key || key.startsWith(`${row.key}/`)) next.delete(key);
      } else {
        next.add(row.key);
      }
      return next;
    });
  }, []);

  return {
    pathInputRef, pathInput, setPathInput, currentPath, homePath, navigate,
    showHiddenFiles, view, filter, setFilter, sort, setSort,
    isFetching, error, emptyLabel, rows, rowKeys, rowsByKey, toggleFolder,
    selection, setSelection, selectedRows, select, clearSelection, menu, setMenu, openContextMenu,
  };
}
