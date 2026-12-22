import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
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
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import AppsOutlinedIcon from '@mui/icons-material/AppsOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import DriveFileRenameOutlineIcon from '@mui/icons-material/DriveFileRenameOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import LaunchOutlinedIcon from '@mui/icons-material/LaunchOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import { localNativePath } from '@muxus/shared';
import { copyToClipboard } from '../../clipboard.js';
import { openCompare, remoteFileCompareText } from '../../compare-sources.js';
import { editorFileUrl, READ_AHEAD_MAX_BYTES, readEditorFileAhead } from '../../editor-files.js';
import { filePreviewFormat } from '../../file-preview.js';
import { beginFilesDrag, endFilesDrag, FILES_DRAG_TYPE, filesDragOver } from '../../files-drag.js';
import { loadCompareDialog, loadMonacoTextEditor, loadRemoteEditorWorkspace } from '../../lazy-features.js';
import { canOpenLocalFiles, canOpenLocally } from '../../local-open.js';
import { IS_MAC } from '../../platform.js';
import { isLocalSide, type CopySide } from '../../sftp-copy.js';
import { canPickDownloadFolder } from '../../sftp-download.js';
import { filesListLabel, isFileEntry, isFolderEntry, type SftpPlace } from '../../sftp-panel-state.js';
import { EMPTY_SFTP_SELECTION, selectAllSftpEntries, sftpContextSelection } from '../../sftp-selection.js';
import { collectDrop } from '../../sftp-upload.js';
import { rowParentPath, type FileRow } from '../../sftp-view.js';
import { usePrefsStore } from '../../state/prefs.js';
import { showErrorToast, showToast } from '../../state/toast.js';
import { SYSTEM_OPENSSH_UNAVAILABLE } from '../../system-openssh.js';
import { TransferProgress } from '../TransferProgress.js';
import { useSelectOnFocus } from '../useSelectOnFocus.js';
import { FileListing } from './FileListing.js';
import { FilePaneTitle } from './FilePaneTitle.js';
import { copiedPaths, type FileTarget } from './file-targets.js';
import { FileViewMenu } from './FileViewMenu.js';
import { useFileListing } from './useFileListing.js';
import { useFileOperations } from './useFileOperations.js';

export type { FileTarget } from './file-targets.js';

/** How long the editor's code waits for a quiet moment where the page cannot name one itself. */
const EDITOR_PRELOAD_DELAY_MS = 500;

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
  transferSlot,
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
  /** Where the pane's transfers show, so one that outlasts the pane is found by the next pane on these files. */
  transferSlot: string;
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
  const [dragOver, setDragOver] = useState<{ kind: 'files' | 'entries'; from?: string; dropKey?: string }>();
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectPath = useSelectOnFocus();
  const openGesture = usePrefsStore((state) => state.fileBrowserOpenGesture);
  const setPrefs = usePrefsStore((state) => state.set);
  const {
    pathInputRef, pathInput, setPathInput, currentPath, homePath, navigate,
    showHiddenFiles, view, filter, setFilter, sort, setSort,
    isFetching, error, emptyLabel, rows, rowKeys, rowsByKey, toggleFolder,
    selection, setSelection, selectedRows, select, clearSelection, menu, setMenu, openContextMenu,
  } = useFileListing({ connId, initialPath, terminalPath, followTerminalFolder, place, placeId, onPlaceChange });
  const {
    busy, transfer, terminalUpload, refresh, openWith, openLocally, downloadFiles,
    upload, receive, waitYourTurn, mkdir, rename, remove, reveal, windowsFiles,
  } = useFileOperations({ connId, label, transferSlot, currentPath, shown, terminalUploads, clearSelection });
  useImperativeHandle(ref, () => ({ receive, path: () => currentPath }));

  // A folder is downloaded into a picked folder, which Firefox and Safari cannot pick.
  const folderDownloads = canPickDownloadFolder();
  const downloadable = (row: FileRow) =>
    row.entry.type === 'file' || (folderDownloads && row.entry.type === 'dir');
  const copyable = (row: FileRow) => isFileEntry(row.entry) || isFolderEntry(row.entry);
  const selectedDownloads = selectedRows.filter(downloadable);
  const selectedCopies = selectedRows.filter(copyable);
  const single = selectedRows.length === 1 ? selectedRows[0] : undefined;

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
      navigate(rowParentPath({ path: currentPath }));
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
    const dragged = selection.names.has(row.key) ? selectedCopies : [row];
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
  const copyPaths = (targets: readonly FileRow[]) => {
    void copyToClipboard(copiedPaths(targets, local && windowsFiles)).then((ok) => {
      if (ok) showToast('success', targets.length > 1 ? `Copied ${targets.length} paths.` : 'Copied the path.');
    });
  };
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
              onClick={() => navigate(rowParentPath({ path: currentPath }))}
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
          onFocus={selectPath.onFocus}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && pathInput.trim()) {
              navigate(pathInput.trim());
            } else if (event.key === 'Escape' && pathInput !== currentPath) {
              event.preventDefault();
              setPathInput(currentPath);
            }
          }}
          slotProps={{
            htmlInput: {
              'aria-label': 'Folder',
              spellCheck: false,
              onBlur: (event: FocusEvent<HTMLInputElement>) => {
                selectPath.onBlur(event);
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
              htmlInput: { 'aria-label': 'Filter files by name', 'data-app-shortcuts': true },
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
          <FileViewMenu view={view} sort={sort} onSortChange={setSort} />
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
          host={transfer.host}
          onCancel={transfer.cancel}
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
            <ListItemText>Rename…</ListItemText>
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
            {menuTargets.length > 1 ? `Delete ${menuTargets.length} items…` : 'Delete…'}
          </ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem
          onClick={() => {
            copyPaths(menuTargets);
            closeMenu();
          }}
        >
          <ListItemIcon>
            <ContentCopyOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Copy path</ListItemText>
        </MenuItem>
      </Menu>
      {openWith.dialog}
    </Box>
  );
}
