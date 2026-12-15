import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
  type Ref,
} from 'react';
import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import ListItemIcon from '@mui/material/ListItemIcon';
import ListItemText from '@mui/material/ListItemText';
import ListSubheader from '@mui/material/ListSubheader';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import AccountTreeOutlinedIcon from '@mui/icons-material/AccountTreeOutlined';
import AppsOutlinedIcon from '@mui/icons-material/AppsOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import GridViewOutlinedIcon from '@mui/icons-material/GridViewOutlined';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import LaunchOutlinedIcon from '@mui/icons-material/LaunchOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import ViewListOutlinedIcon from '@mui/icons-material/ViewListOutlined';
import ViewModuleOutlinedIcon from '@mui/icons-material/ViewModuleOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import {
  localNativePath,
  type LocalOpenTarget,
  type SftpEntry,
  type SftpListResponse,
} from '@muxus/shared';
import { apiFetch } from '../../api/http.js';
import { useAppInfo, useSftpList } from '../../api/queries.js';
import { downloadMtimeMs, type DownloadOptions } from '../../api/transfers.js';
import { openCompare, remoteFileCompareText } from '../../compare-sources.js';
import { editorFileUrl, READ_AHEAD_MAX_BYTES, readEditorFileAhead } from '../../editor-files.js';
import { filePreviewFormat } from '../../file-preview.js';
import { beginFilesDrag, endFilesDrag, FILES_DRAG_TYPE, filesDragOver } from '../../files-drag.js';
import { loadCompareDialog, loadMonacoTextEditor, loadRemoteEditorWorkspace } from '../../lazy-features.js';
import {
  canOpenLocalFiles,
  canOpenLocally,
  openDownloadedFile,
  openLocalFile,
} from '../../local-open.js';
import { IS_MAC } from '../../platform.js';
import {
  copyBetween,
  copyRefusal,
  copySummary,
  isLocalSide,
  type CopySide,
} from '../../sftp-copy.js';
import {
  canPickDownloadFolder,
  downloadFromRemote,
  downloadResume,
  downloadSingleFile,
  downloadSummary,
  forgetInterruptedDownload,
  pickDownloadFolder,
} from '../../sftp-download.js';
import {
  emptySftpListingLabel,
  filesListLabel,
  isFileEntry,
  isFolderEntry,
  startingSftpPlace,
  type SftpPlace,
} from '../../sftp-panel-state.js';
import {
  EMPTY_SFTP_SELECTION,
  selectAllSftpEntries,
  selectSftpEntry,
  sftpContextSelection,
  sftpEntryCount,
  visibleSftpSelection,
  type SftpSelectGesture,
  type SftpSelection,
} from '../../sftp-selection.js';
import { DEFAULT_SFTP_SORT, nextSftpSort, type SftpSort, type SftpSortKey } from '../../sftp-sort.js';
import {
  cleanRelativePath,
  collectDrop,
  isEmptyPayload,
  joinRemotePath as joinPath,
  uploadSummary,
  uploadToRemote,
  type DropPayload,
} from '../../sftp-upload.js';
import {
  expandedFolderPaths,
  FILE_BROWSER_VIEW_LABELS,
  FILE_BROWSER_VIEWS,
  fileRows,
  rowParentPath,
  type FileBrowserView,
  type FileRow,
} from '../../sftp-view.js';
import { confirmAction, promptForText } from '../../state/dialogs.js';
import { useLocalCopiesStore } from '../../state/local-copies.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useSftpUploadsStore } from '../../state/sftp-uploads.js';
import { tabLostConnection, useTabsStore } from '../../state/tabs.js';
import { showErrorToast, showToast } from '../../state/toast.js';
import { SYSTEM_OPENSSH_UNAVAILABLE } from '../../system-openssh.js';
import {
  CONNECTION_LOST,
  reportStoppedTransfer,
  TRANSFER_CANCELLED,
  type TransferProgressState,
} from '../../transfer-progress.js';
import { useOpenWith } from '../OpenWithDialog.js';
import { TransferProgress } from '../TransferProgress.js';
import { FileListing } from './FileListing.js';
import { FilePaneTitle } from './FilePaneTitle.js';

/** One entry and where it is, as transfers take them. */
/** How long the editor's code waits for a quiet moment where the page cannot name one itself. */
const EDITOR_PRELOAD_DELAY_MS = 500;

export interface FileTarget {
  entry: SftpEntry;
  path: string;
}

/** What the browser's frame asks of a pane. */
export interface FilePaneHandle {
  /** Copy entries of the other side into `directory`, or into the folder on show. */
  receive: (from: CopySide, targets: readonly FileTarget[], directory?: string) => void;
  /** The folder on show. */
  path: () => string;
}

/** The other side, where two are shown. */
export interface FilePanePeer {
  label: string;
  /** Where it lies: `after` is to the right, or below when the sides are stacked. */
  position: 'before' | 'after';
  /** Hand entries of this pane to it. */
  send: (targets: readonly FileTarget[]) => void;
}

type TransferState = TransferProgressState & { id: number };

function parentPath(dir: string): string {
  if (dir === '/') return '/';
  const idx = dir.lastIndexOf('/');
  return idx <= 0 ? '/' : dir.slice(0, idx);
}

const FOLDER_DOWNLOADS_UNAVAILABLE =
  'This browser cannot download folders. The desktop app and Chromium browsers can.';

/**
 * A pane too narrow for the filter beside the toolbar buttons, such as the
 * browser docked in the sidebar. The pane is the size container.
 */
const NARROW_PANE = '@container (max-width: 359px)';
/** No room for the drag hint between the toolbar buttons and the filter, as at the default width. */
const COMPACT_PANE = '@container (max-width: 479px)';
/** The two sides are stacked instead of side by side; see FileBrowser. */
export const STACKED_SIDES = '@container file-browser (max-width: 639px)';

const NO_ENTRIES: readonly SftpEntry[] = [];
const NOTHING_EXPANDED: ReadonlySet<string> = new Set();

const VIEW_ICONS: Readonly<Record<FileBrowserView, typeof ViewListOutlinedIcon>> = {
  details: ViewListOutlinedIcon,
  tree: AccountTreeOutlinedIcon,
  icons: ViewModuleOutlinedIcon,
  'large-icons': GridViewOutlinedIcon,
};

const SORT_LABELS: ReadonlyArray<[SftpSortKey, string]> = [
  ['name', 'Name'],
  ['size', 'Size'],
  ['modified', 'Modified'],
];

/** The view of every file browser, and the order of this pane, behind one button. */
function ViewMenu({
  view,
  sort,
  onSortChange,
}: {
  view: FileBrowserView;
  sort: SftpSort;
  onSortChange: (sort: SftpSort) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const setPrefs = usePrefsStore((state) => state.set);
  const Current = VIEW_ICONS[view];
  const SortArrow = sort.descending ? ArrowDownwardRoundedIcon : ArrowUpwardRoundedIcon;
  return (
    <>
      <Tooltip title={`View: ${FILE_BROWSER_VIEW_LABELS[view]}`}>
        <IconButton
          size="small"
          aria-label="Change view"
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <Current fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        slotProps={{ list: { dense: true, 'aria-label': 'View' } }}
      >
        <ListSubheader sx={{ lineHeight: '28px', bgcolor: 'transparent' }}>View</ListSubheader>
        {FILE_BROWSER_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option];
          return (
            <MenuItem
              key={option}
              role="menuitemradio"
              aria-checked={option === view}
              selected={option === view}
              onClick={() => {
                setPrefs({ fileBrowserView: option });
                setAnchor(null);
              }}
            >
              <ListItemIcon>
                <Icon fontSize="small" />
              </ListItemIcon>
              <ListItemText>{FILE_BROWSER_VIEW_LABELS[option]}</ListItemText>
              {option === view ? <CheckRoundedIcon sx={{ fontSize: 16, ml: 2, color: 'primary.main' }} /> : null}
            </MenuItem>
          );
        })}
        <Divider />
        <ListSubheader sx={{ lineHeight: '28px', bgcolor: 'transparent' }}>Sort by</ListSubheader>
        {SORT_LABELS.map(([key, label]) => (
          <MenuItem
            key={key}
            role="menuitemradio"
            aria-checked={sort.key === key}
            // The sorted column reverses, as its header does.
            onClick={() => onSortChange(nextSftpSort(sort, key))}
          >
            <ListItemIcon>
              {sort.key === key ? <SortArrow fontSize="small" sx={{ color: 'primary.main' }} /> : null}
            </ListItemIcon>
            <ListItemText>{label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/**
 * One side of the file browser: the files of a live SSH connection, or of this
 * computer. Files open in the editor, or as the pictures, sound, video, PDFs
 * and fonts they are, on a click or a double-click as the user set it; a
 * download, an upload or a copy to the other side is one gesture away.
 */
export function FilePane({
  ref,
  connId,
  label,
  tabId,
  initialPath = '.',
  placeId,
  place,
  onPlaceChange,
  terminalPath,
  followTerminalFolder = false,
  followTerminalFolderUnavailable = false,
  onFollowTerminalFolderChange,
  inSidebar = false,
  shown = true,
  titled = false,
  onChangeSource,
  terminalUploads = true,
  peer,
  onOpenFile,
}: {
  ref?: Ref<FilePaneHandle>;
  /** The connection whose files these are; `local` for this computer's. */
  connId: string;
  /** Whose files these are: the session's name, or "This computer". */
  label: string;
  /** The tab whose session the pane serves, so a transfer cut by its lost connection says so. */
  tabId?: string;
  initialPath?: string;
  /** Who the place belongs to: when it changes, the pane goes where the new owner left it. */
  placeId?: string;
  /** Where the pane was left, to open there again. */
  place?: SftpPlace;
  /** Told where the pane is as that changes; stable for as long as `placeId` is. */
  onPlaceChange?: (place: SftpPlace) => void;
  /** Latest working directory reported by the terminal sharing this connection. */
  terminalPath?: string;
  /** Whether the pane follows terminal working-directory reports. */
  followTerminalFolder?: boolean;
  /** The terminal has no shell integration to report its folder with. */
  followTerminalFolderUnavailable?: boolean;
  onFollowTerminalFolderChange?: (follow: boolean) => void;
  /** In the window sidebar rather than a window of its own. */
  inSidebar?: boolean;
  /** False while kept mounted out of sight, as in the sidebar behind the hosts. */
  shown?: boolean;
  /** Says whose files these are above the toolbar, as where two sides are shown. */
  titled?: boolean;
  /** Makes the title a button to show other files here, given what to anchor the choice to. */
  onChangeSource?: (anchor: HTMLElement) => void;
  /** Whether files dropped onto a terminal of this connection report their upload here. */
  terminalUploads?: boolean;
  peer?: FilePanePeer;
  /** Open a file in the editor; absent where the editor in reach edits another side's files. */
  onOpenFile?: (path: string, preview?: boolean) => void;
}) {
  const local = isLocalSide(connId);
  /** How messages name this side. */
  const where = local ? 'this computer' : label;
  const paneId = useId();
  const startingPlace = () => startingSftpPlace(initialPath, terminalPath, followTerminalFolder, place);
  const [opening] = useState(startingPlace);
  const [placeOwner, setPlaceOwner] = useState(placeId);
  const [followedPath, setFollowedPath] = useState(opening.followedPath);
  const [path, setPath] = useState(opening.path);
  const [pathInput, setPathInput] = useState(opening.path);
  const [dragOver, setDragOver] = useState<{ kind: 'files' | 'entries'; from?: string; dropKey?: string }>();
  const [sort, setSort] = useState<SftpSort>(DEFAULT_SFTP_SORT);
  const [selection, setSelection] = useState<SftpSelection>(EMPTY_SFTP_SELECTION);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(opening.expanded));
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [transfer, setTransfer] = useState<TransferState>();
  const nextTransferIdRef = useRef(1);
  const transferControllerRef = useRef<AbortController | undefined>(undefined);
  const homePathRef = useRef<string | undefined>(undefined);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const showHiddenFiles = usePrefsStore((state) => state.showHiddenFiles);
  const view = usePrefsStore((state) => state.fileBrowserView);
  const openGesture = usePrefsStore((state) => state.fileBrowserOpenGesture);
  const setPrefs = usePrefsStore((state) => state.set);
  const windowsFiles = useAppInfo().data?.platform === 'win32';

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
  useEffect(() => () => transferControllerRef.current?.abort(), []);
  // A lost connection also closes the browser: abort before that, so the transfer reports the loss.
  useEffect(() => {
    if (!tabId) return undefined;
    return useTabsStore.subscribe((state) => {
      if (tabLostConnection(state.tabs, tabId)) transferControllerRef.current?.abort(CONNECTION_LOST);
    });
  }, [tabId]);
  const reportsUploads = terminalUploads && !local;
  const terminalUpload = useSftpUploadsStore((state) => (reportsUploads ? state.uploads[connId] : undefined));
  useEffect(
    () => (shown && reportsUploads ? useSftpUploadsStore.getState().attachBrowser(connId) : undefined),
    [connId, shown, reportsUploads],
  );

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
  // A folder is downloaded into a picked folder, which Firefox and Safari cannot pick.
  const folderDownloads = canPickDownloadFolder();
  const downloadable = (row: FileRow) =>
    row.entry.type === 'file' || (folderDownloads && row.entry.type === 'dir');
  const copyable = (row: FileRow) => isFileEntry(row.entry) || isFolderEntry(row.entry);
  const selectedDownloads = selectedRows.filter(downloadable);
  const selectedCopies = selectedRows.filter(copyable);
  const single = selectedRows.length === 1 ? selectedRows[0] : undefined;

  const navigate = useCallback((next: string) => goTo(next), [goTo]);
  const select = useCallback(
    (key: string, gesture: SftpSelectGesture) =>
      setSelection((current) => selectSftpEntry(current, key, gesture, rowKeys)),
    [rowKeys],
  );
  const clearSelection = useCallback(() => setSelection(EMPTY_SFTP_SELECTION), []);
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ['sftp-list', connId] }),
    [connId, queryClient],
  );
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

  const localOpen = local ? canOpenLocalFiles() : canOpenLocally();

  // The editor is the heaviest code of the app, and it arrives in a chain of
  // pieces. Fetched once the files are on screen and the page has a moment,
  // the first file opens as quickly as every one after it.
  const editorInReach = onOpenFile !== undefined;
  useEffect(() => {
    if (!shown || !editorInReach) return undefined;
    const load = () => {
      void loadRemoteEditorWorkspace().catch(() => undefined);
      void loadMonacoTextEditor().catch(() => undefined);
    };
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(load, EDITOR_PRELOAD_DELAY_MS);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(load, { timeout: 4 * EDITOR_PRELOAD_DELAY_MS });
    return () => window.cancelIdleCallback(idle);
  }, [shown, editorInReach]);
  const desktop = local ? window.muxusDesktop : undefined;
  const reveal = desktop ? (file: string) => desktop.showItemInFolder(file) : undefined;

  const begin = (state: Omit<TransferState, 'id'>) => {
    const id = nextTransferIdRef.current++;
    const controller = new AbortController();
    transferControllerRef.current = controller;
    setBusy(true);
    setTransfer({ id, ...state });
    return { id, controller };
  };
  const finish = (id: number, controller: AbortController, done: boolean) => {
    if (transferControllerRef.current === controller) transferControllerRef.current = undefined;
    setBusy(false);
    if (done) setTimeout(() => setTransfer((current) => (current?.id === id ? undefined : current)), 1_200);
    else setTransfer(undefined);
  };
  const waitYourTurn = () => showToast('warning', 'Wait for the current file operation to finish.');

  /** Track a download to a picked file or to a local program's working copy. */
  const fetchFile = (
    { entry, path: file }: FileTarget,
    transferFile: (url: string, options: DownloadOptions) => Promise<boolean>,
  ) => {
    if (busy) {
      waitYourTurn();
      return;
    }
    void (async () => {
      const shape = { direction: 'download' as const, name: entry.name, fileIndex: 1, fileCount: 1 };
      const { id, controller } = begin({
        ...shape,
        loaded: 0,
        total: entry.size,
        bytesPerSecond: 0,
        phase: 'preparing',
      });
      const resume = downloadResume(file, controller.signal);
      let done = false;
      try {
        let loaded = 0;
        done = await transferFile(`/api/sftp/${connId}/download?path=${encodeURIComponent(file)}`, {
          signal: controller.signal,
          resume,
          onProgress: (progress) => {
            loaded = progress.loaded;
            setTransfer({ id, ...shape, ...progress, phase: 'transferring' });
          },
          onFinalizing: () => setTransfer({ id, ...shape, loaded, total: loaded, bytesPerSecond: 0, phase: 'finalizing' }),
        });
        if (!done) return;
        forgetInterruptedDownload(file);
        setTransfer({ id, ...shape, loaded, total: loaded, bytesPerSecond: 0, phase: 'complete' });
      } catch (downloadError) {
        reportStoppedTransfer(downloadError, controller.signal, {
          cancelled: `Cancelled download of ${entry.name}`,
          connectionLost: `Download of ${entry.name} stopped: connection lost`,
        });
      } finally {
        resume.release();
        finish(id, controller, done);
      }
    })();
  };

  const download = (target: FileTarget) =>
    fetchFile(target, async (url, options) => {
      const saved = await downloadSingleFile(url, target.entry.name, options);
      if (saved) showToast('success', `Downloaded ${target.entry.name}`);
      return saved;
    });

  /**
   * Several files, or folders with everything in them: into one folder picked
   * up front where the page can write to one, so the desktop app does not ask
   * where to save each file, and otherwise one by one to the browser's
   * downloads.
   */
  const downloadFiles = (targets: readonly FileTarget[]) => {
    const [first] = targets;
    if (!first) return;
    if (targets.length === 1 && first.entry.type === 'file') {
      download(first);
      return;
    }
    if (busy) {
      waitYourTurn();
      return;
    }
    void (async () => {
      let folder: FileSystemDirectoryHandle | null | undefined;
      try {
        folder = await pickDownloadFolder();
      } catch (pickError) {
        showErrorToast(pickError);
        return;
      }
      if (folder === null) return;
      const { id, controller } = begin({
        direction: 'download',
        name: first.entry.name,
        loaded: 0,
        bytesPerSecond: 0,
        phase: 'preparing',
      });
      let done = false;
      try {
        const result = await downloadFromRemote(connId, targets, folder, {
          signal: controller.signal,
          onProgress: (progress) => setTransfer({ id, ...progress }),
        });
        if (!result || result.cancelled) {
          if (result) showToast('info', downloadSummary(result, folder?.name));
          return;
        }
        showToast(
          result.skipped.length > 0 ? 'warning' : 'success',
          downloadSummary(result, folder?.name),
          result.skipped.join('\n') || undefined,
        );
        done = true;
      } catch (downloadError) {
        reportStoppedTransfer(downloadError, controller.signal, {
          cancelled: 'Download cancelled',
          connectionLost: 'Download stopped: connection lost',
        });
      } finally {
        finish(id, controller, done);
      }
    })();
  };

  // This computer's files open where they are. A remote file is copied here
  // first, and saves in the program are offered for upload back to the file
  // (LocalCopySync).
  const openLocally = (target: FileTarget, program: LocalOpenTarget) => {
    if (local) {
      const native = localNativePath(target.path, windowsFiles);
      if (native) void openLocalFile(native, program).catch(showErrorToast);
      return;
    }
    fetchFile(target, async (url, options) => {
      let remoteMtimeMs: number | undefined;
      const onHeaders = (headers: Headers) => {
        remoteMtimeMs = downloadMtimeMs(headers);
      };
      const id = await openDownloadedFile(target.entry.name, { url, options: { ...options, onHeaders } }, program);
      useLocalCopiesStore.getState().track({
        id,
        connId,
        remotePath: target.path,
        name: target.entry.name,
        host: label,
        ...(remoteMtimeMs === undefined ? {} : { remoteMtimeMs }),
        autoUpload: false,
      });
      return true;
    });
  };

  const openWith = useOpenWith<FileTarget>(local ? 'local' : 'remote', openLocally);

  /** Files from outside the window, into `directory`. */
  const upload = (payload: DropPayload, directory: string) => {
    if (busy || isEmptyPayload(payload)) return;
    void (async () => {
      const { id, controller } = begin({
        direction: local ? 'copy' : 'upload',
        name: payload.files[0]?.relativePath ?? payload.directories[0] ?? 'Upload',
        loaded: 0,
        bytesPerSecond: 0,
        phase: 'preparing',
      });
      let done = false;
      try {
        const result = await uploadToRemote(connId, directory, payload, {
          signal: controller.signal,
          onProgress: (progress) =>
            setTransfer({ id, ...progress, direction: local ? 'copy' : 'upload' }),
          where,
        });
        showToast('success', local ? uploadSummary(result).replace(/^Uploaded/, 'Copied') : uploadSummary(result));
        refresh();
        done = true;
      } catch (uploadError) {
        reportStoppedTransfer(uploadError, controller.signal, {
          cancelled: local ? 'Copy cancelled' : 'Upload cancelled',
          connectionLost: 'Upload stopped: connection lost',
        });
      } finally {
        finish(id, controller, done);
      }
    })();
  };

  /** Entries of the other side, into `directory`. */
  const receive = (from: CopySide, targets: readonly FileTarget[], directory = currentPath) => {
    const [first] = targets;
    if (!first) return;
    if (busy) {
      waitYourTurn();
      return;
    }
    const to: CopySide = { connId, label: where };
    const refusal = copyRefusal(from, targets, to, directory);
    if (refusal) {
      showToast('warning', refusal);
      return;
    }
    void (async () => {
      const { id, controller } = begin({
        direction: 'copy',
        name: first.entry.name,
        loaded: 0,
        bytesPerSecond: 0,
        phase: 'preparing',
      });
      let done = false;
      try {
        const result = await copyBetween(from, targets, to, directory, {
          signal: controller.signal,
          onProgress: (progress) => setTransfer({ id, ...progress }),
        });
        refresh();
        showToast(
          result.cancelled ? 'info' : result.skipped.length > 0 ? 'warning' : 'success',
          copySummary(result, where),
          result.skipped.join('\n') || undefined,
        );
        done = !result.cancelled;
      } catch (copyError) {
        refresh();
        reportStoppedTransfer(copyError, controller.signal, {
          cancelled: 'Copy cancelled',
          connectionLost: 'Copy stopped: connection lost',
        });
      } finally {
        finish(id, controller, done);
      }
    })();
  };
  useImperativeHandle(ref, () => ({ receive, path: () => currentPath }));

  const run = (operation: () => Promise<unknown>) => {
    void (async () => {
      setBusy(true);
      try {
        await operation();
        refresh();
      } catch (operationError) {
        showErrorToast(operationError);
      } finally {
        setBusy(false);
      }
    })();
  };

  const validName = (value: string) =>
    cleanRelativePath(value) ? null : 'Enter a name without path separators.';

  const mkdir = () => {
    void promptForText({
      title: 'New folder',
      description: `Created in ${currentPath}`,
      label: 'Folder name',
      confirmLabel: 'Create',
      validate: validName,
    }).then((name) => {
      if (!name) return;
      run(() =>
        apiFetch(`/api/sftp/${connId}/mkdir`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ path: joinPath(currentPath, cleanRelativePath(name)) }),
        }),
      );
    });
  };

  const rename = (row: FileRow) => {
    void promptForText({
      title: `Rename ${row.entry.name}`,
      label: 'New name',
      initialValue: row.entry.name,
      confirmLabel: 'Rename',
      validate: validName,
    }).then((name) => {
      if (!name || name === row.entry.name) return;
      run(() =>
        apiFetch(`/api/sftp/${connId}/rename`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ from: row.path, to: joinPath(rowParentPath(row), cleanRelativePath(name)) }),
        }),
      );
    });
  };

  const remove = (targets: readonly FileRow[]) => {
    const [first] = targets;
    if (!first) return;
    // A folder takes what is in it along, so what it holds is not deleted twice.
    const tops = targets.filter(
      (row) => !targets.some((other) => other !== row && isFolderEntry(other.entry) && row.key.startsWith(`${other.key}/`)),
    );
    const files = tops.map((row) => row.path);
    const folders = tops.some((row) => row.entry.type === 'dir');
    const from = local ? 'this computer, not moved to its trash' : 'the remote host';
    void confirmAction({
      title: tops.length === 1 ? `Delete ${tops[0]!.entry.name}?` : `Delete ${tops.length} items?`,
      description:
        tops.length > 1
          ? `${sftpEntryCount(tops.map((row) => row.entry))} are removed from ${from}${
              folders ? ', with everything inside the folders' : ''
            }. This cannot be undone.`
          : tops[0]!.entry.type === 'dir'
            ? `The folder and everything inside it is removed from ${from}. This cannot be undone.`
            : `The file is removed from ${from}. This cannot be undone.`,
      confirmLabel: 'Delete',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      setSelection(EMPTY_SFTP_SELECTION);
      // One at a time: the SFTP channel is shared, and a failure stops the rest.
      run(async () => {
        for (const file of files) {
          await apiFetch(`/api/sftp/${connId}/delete`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: file }),
          });
        }
      });
    });
  };

  const sendToPeer = (targets: readonly FileRow[]) => {
    const copies = targets.filter(copyable);
    if (peer && copies.length > 0) peer.send(copies.map(({ entry, path: file }) => ({ entry, path: file })));
  };

  const open = (row: FileRow) => {
    if (isFolderEntry(row.entry)) navigate(row.path);
    else if (row.entry.type === 'file' && onOpenFile) onOpenFile(row.path);
    // Without an editor for this side's files, a file goes where the editor is.
    else if (!onOpenFile) sendToPeer([row]);
  };
  /**
   * What a plain click opens, where a single click opens: a folder, which the
   * tree unfolds in place, and a file the editor takes. A copy to the other
   * side stays a double-click away.
   */
  const clickAction = (row: FileRow) => {
    if (isFolderEntry(row.entry)) return () => (view === 'tree' ? toggleFolder(row) : navigate(row.path));
    // Only looked at, until a double-click or an edit keeps it.
    if (row.entry.type === 'file' && onOpenFile) return () => onOpenFile(row.path, true);
    return undefined;
  };

  const onListingKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const mod = IS_MAC ? event.metaKey : event.ctrlKey;
    if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
      setSelection(selectAllSftpEntries(rowKeys));
    } else if (event.key === 'Escape' && selection.names.size > 0) {
      // Taken: the same key shrinks a browser that fills the window, one step later.
      setSelection(EMPTY_SFTP_SELECTION);
    } else if (
      (event.key === 'Delete' || (IS_MAC && event.metaKey && event.key === 'Backspace')) &&
      selectedRows.length > 0
    ) {
      remove(selectedRows);
    } else if (event.key === 'Backspace' && !mod && !event.altKey && currentPath !== '/') {
      navigate(parentPath(currentPath));
    } else if (event.key === 'F2' && single) {
      rename(single);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const hasLocalFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
  /** What is being dragged over the pane, if the pane takes it. */
  const incoming = (event: DragEvent) => {
    if (hasLocalFiles(event)) return { kind: 'files' as const };
    const drag = filesDragOver(Array.from(event.dataTransfer.types), paneId);
    return drag ? { kind: 'entries' as const, drag } : undefined;
  };
  /** The folder under the pointer, which a drop goes into. */
  const folderUnder = (event: DragEvent): FileRow | undefined => {
    const key = (event.target as HTMLElement).closest<HTMLElement>('[data-file-row]')?.dataset.fileRow;
    const row = key === undefined ? undefined : rowsByKey.get(key);
    return row && isFolderEntry(row.entry) ? row : undefined;
  };

  const rowsDraggable = useCallback(
    (row: FileRow) => (peer ? isFileEntry(row.entry) || isFolderEntry(row.entry) : !!row.entry.downloadTicket),
    [peer],
  );
  const onRowDragStart = (row: FileRow, event: DragEvent<HTMLElement>) => {
    if (!rowsDraggable(row)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'copy';
    // Dragging a row outside the selection drags that row alone, and selects it.
    const dragged = selection.names.has(row.key) ? selectedRows.filter(copyable) : [row];
    if (!selection.names.has(row.key)) setSelection(sftpContextSelection(selection, row.key));
    if (peer) {
      beginFilesDrag({
        paneId,
        from: { connId, label: where },
        targets: dragged.map(({ entry, path: file }) => ({ entry, path: file })),
      });
      event.dataTransfer.setData(FILES_DRAG_TYPE, String(dragged.length));
    }
    // Out of the window, a single file downloads where it is dropped.
    if (dragged.length === 1 && row.entry.downloadTicket) {
      const url = new URL(
        `/api/sftp/${encodeURIComponent(connId)}/drag-download?ticket=${encodeURIComponent(row.entry.downloadTicket)}`,
        window.location.href,
      ).toString();
      const dragName = row.entry.name.replaceAll(/[\r\n:]/g, '_');
      event.dataTransfer.setData('DownloadURL', `application/octet-stream:${dragName}:${url}`);
      event.dataTransfer.setData('text/uri-list', url);
    }
  };

  const downloadNoun = (targets: readonly FileRow[]) =>
    targets.some((row) => row.entry.type === 'dir') ? 'items' : 'files';
  const downloadLabel =
    selectedDownloads.length > 1
      ? `Download ${selectedDownloads.length} selected ${downloadNoun(selectedDownloads)}`
      : selectedDownloads[0]?.entry.type === 'dir'
        ? 'Download selected folder'
        : 'Download selected file';
  const foldersUnavailable = !folderDownloads && selectedRows.some((row) => row.entry.type === 'dir');
  const downloadTooltip = foldersUnavailable ? FOLDER_DOWNLOADS_UNAVAILABLE : downloadLabel;
  const copyLabel = peer
    ? selectedCopies.length > 1
      ? `Copy ${selectedCopies.length} selected items to ${peer.label}`
      : `Copy to ${peer.label}`
    : '';
  // A right-click inside a selection of several acts on all of them.
  const menuRow = menu ? rowsByKey.get(menu.key) : undefined;
  const menuTargets = !menuRow
    ? []
    : selectedRows.length > 1 && selection.names.has(menuRow.key)
      ? selectedRows
      : [menuRow];
  const menuFile = menuTargets.length === 1 && menuRow?.entry.type === 'file' ? menuRow : undefined;
  const menuDownloads = local ? [] : menuTargets.filter(downloadable);
  const menuCopies = peer ? menuTargets.filter(copyable) : [];
  const closeMenu = () => setMenu(null);
  const dropFolder = dragOver?.dropKey === undefined ? undefined : rowsByKey.get(dragOver.dropKey);
  const dropInto = dropFolder?.path ?? currentPath;
  const CopyArrow = peer?.position === 'after' ? ArrowForwardIcon : ArrowBackIcon;

  return (
    <Box
      data-file-pane={local ? 'local' : 'remote'}
      sx={{
        // Whatever holds it, the sidebar's card or a window, sets its size.
        flex: '1 1 0',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: inSidebar ? 'sidebar' : 'background.paper',
        position: 'relative',
        containerType: 'inline-size',
      }}
      onDragEnter={(event) => {
        const what = incoming(event);
        if (!what) return;
        event.preventDefault();
        dragDepthRef.current++;
        setDragOver({ kind: what.kind, ...(what.kind === 'entries' ? { from: what.drag.from.label } : {}) });
      }}
      onDragOver={(event) => {
        const what = incoming(event);
        if (!what) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        const dropKey = folderUnder(event)?.key;
        setDragOver((current) =>
          current && current.dropKey === dropKey
            ? current
            : {
                kind: what.kind,
                ...(what.kind === 'entries' ? { from: what.drag.from.label } : {}),
                ...(dropKey === undefined ? {} : { dropKey }),
              },
        );
      }}
      onDragLeave={(event) => {
        if (!incoming(event)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(undefined);
      }}
      onDrop={(event) => {
        const what = incoming(event);
        if (!what) return;
        event.preventDefault();
        dragDepthRef.current = 0;
        setDragOver(undefined);
        const directory = folderUnder(event)?.path ?? currentPath;
        if (what.kind === 'entries') {
          receive(what.drag.from, what.drag.targets, directory);
          endFilesDrag();
          return;
        }
        if (busy) {
          waitYourTurn();
          return;
        }
        const items = Array.from(event.dataTransfer.items);
        void collectDrop(items)
          .then((payload) => upload(payload, directory))
          .catch(showErrorToast);
      }}
    >
      {titled ? (
        <FilePaneTitle label={label} local={local} onChangeSource={onChangeSource} />
      ) : null}
      <Stack direction="row" spacing={0.25} sx={{ p: 0.75, alignItems: 'center' }}>
        <Tooltip title="Parent directory">
          <span>
            <IconButton
              size="small"
              aria-label="Parent directory"
              disabled={currentPath === '/'}
              onClick={() => navigate(parentPath(currentPath))}
            >
              <ArrowUpwardIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Home">
          <IconButton size="small" aria-label="Home directory" onClick={() => navigate(homePath)}>
            <HomeOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <TextField
          fullWidth
          inputRef={pathInputRef}
          value={pathInput}
          onChange={(event) => setPathInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && pathInput.trim()) navigate(pathInput.trim());
          }}
          slotProps={{
            htmlInput: {
              'aria-label': 'Folder',
              spellCheck: false,
              onBlur: (event: FocusEvent<HTMLInputElement>) => {
                event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
              },
            },
            input: { sx: { fontFamily: '"JetBrains Mono", monospace', fontSize: 11.5 } },
          }}
        />
        <Tooltip title="Refresh">
          <IconButton size="small" aria-label="Refresh listing" onClick={refresh}>
            <RefreshIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <Stack
        direction="row"
        spacing={0.25}
        useFlexGap
        sx={{ px: 0.75, pb: 0.75, alignItems: 'center', flexWrap: 'wrap', rowGap: 0.75 }}
      >
        <Tooltip title="New folder">
          <IconButton size="small" aria-label="New folder" disabled={busy} onClick={mkdir}>
            <CreateNewFolderOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {local ? null : (
          <>
            <Tooltip title="Upload files">
              <IconButton
                size="small"
                aria-label="Upload files"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadFileOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) {
                  upload(
                    { files: files.map((file) => ({ file, relativePath: file.name })), directories: [] },
                    currentPath,
                  );
                }
                event.target.value = '';
              }}
            />
            <Tooltip title={downloadTooltip}>
              <span>
                <IconButton
                  size="small"
                  // With nothing it can download, it reads as its tooltip, which says why.
                  aria-label={selectedDownloads.length > 0 ? downloadLabel : downloadTooltip}
                  disabled={busy || selectedDownloads.length === 0}
                  onClick={() => downloadFiles(selectedDownloads)}
                >
                  <DownloadOutlinedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </>
        )}
        {onOpenFile ? (
          <Tooltip title="Open selected file in editor">
            <span>
              <IconButton
                size="small"
                aria-label="Open selected file in editor"
                disabled={busy || single?.entry.type !== 'file'}
                onMouseEnter={() => void loadMonacoTextEditor()}
                onFocus={() => void loadMonacoTextEditor()}
                onClick={() => single && onOpenFile(single.path)}
              >
                <EditOutlinedIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        ) : null}
        {peer ? (
          <Tooltip title={copyLabel}>
            <span>
              <IconButton
                size="small"
                color="primary"
                aria-label={copyLabel}
                disabled={selectedCopies.length === 0}
                onClick={() => sendToPeer(selectedCopies)}
              >
                <CopyArrow
                  fontSize="small"
                  // Stacked, the other side is above or below.
                  sx={{ [STACKED_SIDES]: { transform: 'rotate(90deg)' } }}
                />
              </IconButton>
            </span>
          </Tooltip>
        ) : null}
        {selectedRows.length > 1 ? (
          <Typography
            variant="caption"
            color="textSecondary"
            noWrap
            sx={{ ml: 0.5, [NARROW_PANE]: { flex: '1 1 0' } }}
          >
            {selectedRows.length} selected
          </Typography>
        ) : (
          <Typography
            variant="caption"
            color="textDisabled"
            noWrap
            sx={{ ml: 0.5, flex: '1 1 0', [COMPACT_PANE]: { display: 'none' } }}
          >
            {peer
              ? `Drag to ${peer.label} to copy`
              : local
                ? ''
                : 'Drag in to upload · drag out to download'}
          </Typography>
        )}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.25,
            ml: 'auto',
            flex: '1 1 140px',
            maxWidth: 264,
            [NARROW_PANE]: { flexBasis: '100%', maxWidth: 'none' },
          }}
        >
          <TextField
            fullWidth
            placeholder="Filter by name"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !filter) return;
              event.preventDefault();
              setFilter('');
            }}
            slotProps={{
              htmlInput: { 'aria-label': 'Filter files by name' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ fontSize: 16 }} />
                  </InputAdornment>
                ),
                sx: { fontSize: 12 },
              },
            }}
          />
          <ViewMenu view={view} sort={sort} onSortChange={setSort} />
          <Tooltip title={showHiddenFiles ? 'Hide hidden files' : 'Show hidden files'}>
            <IconButton
              size="small"
              aria-label="Show hidden files"
              aria-pressed={showHiddenFiles}
              onClick={() => setPrefs({ showHiddenFiles: !showHiddenFiles })}
            >
              {showHiddenFiles ? (
                <VisibilityOutlinedIcon fontSize="small" />
              ) : (
                <VisibilityOffOutlinedIcon fontSize="small" />
              )}
            </IconButton>
          </Tooltip>
        </Box>
      </Stack>
      {transfer && (
        <TransferProgress
          transfer={transfer}
          host={transfer.direction === 'download' ? undefined : where}
          onCancel={() => {
            setTransfer((current) =>
              current ? { ...current, phase: 'cancelling', bytesPerSecond: 0 } : current,
            );
            transferControllerRef.current?.abort(TRANSFER_CANCELLED);
          }}
          sx={{ mx: 0.75, mb: 0.75 }}
        />
      )}
      {terminalUpload && (
        <TransferProgress
          transfer={terminalUpload}
          onCancel={terminalUpload.cancel}
          sx={{ mx: 0.75, mb: 0.75 }}
        />
      )}
      <FileListing
        connId={connId}
        label={filesListLabel(local)}
        view={view}
        rows={rows}
        selected={selection.names}
        sort={sort}
        onSortChange={setSort}
        resetKey={currentPath}
        emptyLabel={emptyLabel}
        busy={(isFetching || busy) && !transfer}
        error={error ? (error instanceof Error ? error.message : String(error)) : undefined}
        dropKey={dragOver?.dropKey}
        rowsDraggable={rowsDraggable}
        onSelect={select}
        onClear={clearSelection}
        onOpen={open}
        clickAction={openGesture === 'click' ? clickAction : undefined}
        onToggle={toggleFolder}
        onContextMenu={openContextMenu}
        onRowPointerDown={(row, event) => {
          if (row.entry.type !== 'file' || !onOpenFile) return;
          void loadMonacoTextEditor();
          // Where a click opens, the press already says which file: its text
          // is on the way before the button is let go. This computer's files
          // are there at once either way.
          const plain = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey;
          if (
            plain &&
            openGesture === 'click' &&
            !local &&
            !filePreviewFormat(row.entry.name) &&
            (row.entry.size ?? Infinity) <= READ_AHEAD_MAX_BYTES
          ) {
            readEditorFileAhead(editorFileUrl('sftp', connId, row.path));
          }
        }}
        onRowDragStart={onRowDragStart}
        onRowDragEnd={endFilesDrag}
        onKeyDown={onListingKeyDown}
      />
      {onFollowTerminalFolderChange && (
        <FormControlLabel
          control={(
            <Checkbox
              size="small"
              disabled={followTerminalFolderUnavailable}
              checked={followTerminalFolder}
              onChange={(event) => onFollowTerminalFolderChange(event.target.checked)}
            />
          )}
          label="Follow terminal folder"
          title={followTerminalFolderUnavailable ? SYSTEM_OPENSSH_UNAVAILABLE : undefined}
          sx={{
            m: 0,
            px: 0.75,
            py: 0.25,
            borderTop: 1,
            borderColor: 'divider',
            '& .MuiFormControlLabel-label': { fontSize: 12 },
          }}
        />
      )}
      {dragOver && (
        <Box
          // A frame and a line of text, so the folders a drop can go into stay in view.
          sx={(theme) => ({
            position: 'absolute',
            inset: 4,
            zIndex: 8,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            pb: 1.5,
            pointerEvents: 'none',
            border: '2px dashed',
            borderColor: 'primary.main',
            borderRadius: 2,
            boxShadow: `inset 0 0 40px ${alpha(theme.palette.primary.main, 0.1)}`,
          })}
        >
          <Stack
            direction="row"
            useFlexGap
            sx={(theme) => ({
              alignItems: 'center',
              gap: 0.75,
              maxWidth: 'calc(100% - 24px)',
              px: 1.25,
              py: 0.6,
              borderRadius: 999,
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              boxShadow: theme.shadows[4],
            })}
          >
            <UploadFileOutlinedIcon sx={{ fontSize: 16 }} />
            <Typography variant="caption" noWrap sx={{ fontWeight: 600 }}>
              {dragOver.kind === 'entries'
                ? `Copy from ${dragOver.from} into ${dropInto}`
                : local
                  ? `Copy into ${dropInto}`
                  : `Upload into ${dropInto}`}
            </Typography>
          </Stack>
        </Box>
      )}
      <Menu
        open={!!menuRow}
        onClose={closeMenu}
        anchorReference="anchorPosition"
        anchorPosition={menu ? { top: menu.y, left: menu.x } : undefined}
      >
        {menuRow && menuTargets.length === 1 && isFolderEntry(menuRow.entry) && (
          <MenuItem
            onClick={() => {
              navigate(menuRow.path);
              closeMenu();
            }}
          >
            <ListItemIcon>
              <FolderOpenOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Open</ListItemText>
          </MenuItem>
        )}
        {menuFile && onOpenFile && (
          <MenuItem
            onMouseEnter={() => void loadMonacoTextEditor()}
            onFocus={() => void loadMonacoTextEditor()}
            onClick={() => {
              onOpenFile(menuFile.path);
              closeMenu();
            }}
          >
            <ListItemIcon>
              {filePreviewFormat(menuFile.entry.name) ? (
                <VisibilityOutlinedIcon fontSize="small" />
              ) : (
                <EditOutlinedIcon fontSize="small" />
              )}
            </ListItemIcon>
            <ListItemText>{filePreviewFormat(menuFile.entry.name) ? 'Preview' : 'Open in editor'}</ListItemText>
          </MenuItem>
        )}
        {menuFile && localOpen && (
          <MenuItem
            onClick={() => {
              openLocally(menuFile, { kind: 'default' });
              closeMenu();
            }}
          >
            <ListItemIcon>
              <LaunchOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Open with default program</ListItemText>
          </MenuItem>
        )}
        {menuFile && openWith.choose && (
          <MenuItem
            onClick={() => {
              openWith.choose?.(menuFile, menuFile.entry.name);
              closeMenu();
            }}
          >
            <ListItemIcon>
              <AppsOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Open with…</ListItemText>
          </MenuItem>
        )}
        {menuRow && menuTargets.length === 1 && reveal && (
          <MenuItem
            onClick={() => {
              const native = localNativePath(menuRow.path, windowsFiles);
              if (native) reveal(native);
              closeMenu();
            }}
          >
            <ListItemIcon>
              <LaunchOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Show in file manager</ListItemText>
          </MenuItem>
        )}
        {menuCopies.length > 0 && peer && (
          <MenuItem
            onClick={() => {
              sendToPeer(menuCopies);
              closeMenu();
            }}
          >
            <ListItemIcon>
              <CopyArrow fontSize="small" sx={{ [STACKED_SIDES]: { transform: 'rotate(90deg)' } }} />
            </ListItemIcon>
            <ListItemText>
              {menuCopies.length > 1 ? `Copy ${menuCopies.length} items to ${peer.label}` : `Copy to ${peer.label}`}
            </ListItemText>
          </MenuItem>
        )}
        {menuDownloads.length > 0 && (
          <MenuItem
            onClick={() => {
              downloadFiles(menuDownloads);
              closeMenu();
            }}
          >
            <ListItemIcon>
              <DownloadOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>
              {menuDownloads.length > 1
                ? `Download ${menuDownloads.length} ${downloadNoun(menuDownloads)}`
                : 'Download'}
            </ListItemText>
          </MenuItem>
        )}
        {menuFile && (
          <MenuItem
            onMouseEnter={() => void loadCompareDialog()}
            onFocus={() => void loadCompareDialog()}
            onClick={() => {
              const file = menuFile.path;
              openCompare(() => remoteFileCompareText(connId, label, file));
              closeMenu();
            }}
          >
            <ListItemIcon>
              <CompareArrowsIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Compare with…</ListItemText>
          </MenuItem>
        )}
        {menuTargets.length < 2 && (
          <MenuItem
            onClick={() => {
              if (menuRow) rename(menuRow);
              closeMenu();
            }}
          >
            <ListItemIcon>
              <DriveFileRenameOutlineIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>Rename</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            remove(menuTargets);
            closeMenu();
          }}
          sx={{ color: 'error.main' }}
        >
          <ListItemIcon sx={{ color: 'error.main' }}>
            <DeleteOutlineIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {menuTargets.length > 1 ? `Delete ${menuTargets.length} items` : 'Delete'}
          </ListItemText>
        </MenuItem>
      </Menu>
      {openWith.dialog}
    </Box>
  );
}
