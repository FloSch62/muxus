import { useCallback, useMemo, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha, useTheme } from '@mui/material/styles';
import AppsOutlinedIcon from '@mui/icons-material/AppsOutlined';
import CloseIcon from '@mui/icons-material/Close';
import CodeOutlinedIcon from '@mui/icons-material/CodeOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import LaunchOutlinedIcon from '@mui/icons-material/LaunchOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SaveAsOutlinedIcon from '@mui/icons-material/SaveAsOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import { LOCAL_FILES_CONNECTION, localBrowserPath, localNativePath, type LocalOpenTarget } from '@muxus/shared';
import { useAppInfo } from '../api/queries.js';
import { downloadMtimeMs } from '../api/transfers.js';
import { GENERAL_TEXT_LANGUAGE_ID, languageForPath } from '../editor/language-detection.js';
import type { EditorSourceKind } from '../editor-files.js';
import type { EditorPosition } from '../editor-tabs.js';
import { binaryPreviewFormat, fileFallbackText, filePreviewKindName, type FileFallbackReason } from '../file-preview.js';
import { canOpenLocalFiles, canOpenLocally, openDownloadedFile, openLocalFile } from '../local-open.js';
import { downloadSingleFile, saveDownload } from '../sftp-download.js';
import { diffTabFile, isDiffTabPath, repositoryFilePath } from '../source-control.js';
import { confirmAction } from '../state/dialogs.js';
import { useLocalCopiesStore } from '../state/local-copies.js';
import { useTabsStore } from '../state/tabs.js';
import { showErrorToast } from '../state/toast.js';
import { loadMonacoTextEditor } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import { FileFallback, FilePreview } from './FilePreview.js';
import { FileTypeIcon } from './FileTypeIcon.js';
import { GitDiffView } from './GitDiffView.js';
import { useOpenWith } from './OpenWithDialog.js';
import { formatSize } from './TransferProgress.js';
import { baseName, useEditorDocuments } from './useEditorDocuments.js';
import { EditorTabStrip } from './EditorTabStrip.js';

const MonacoTextEditor = lazyReady(loadMonacoTextEditor, (module) => module.default);

/**
 * VS Code-like, multi-file Monaco workspace attached to one terminal session.
 * With `onShowTerminal`, the file strip leads with that session's terminal and
 * stays above it while `terminalShown`; the files remain mounted behind it so
 * their undo history and view state survive the switch.
 *
 * A file the browser engine draws or plays (a picture, sound, video, PDF or
 * font) is shown as itself instead, and one that is neither that nor text is
 * offered to the user's own programs.
 */
export function RemoteEditorWorkspace({
  tabId,
  sourceKind,
  connId,
  hostLabel,
  paths,
  activePath,
  position,
  previewPath,
  active = false,
  terminalShown = false,
  onActivate,
  onKeep,
  onClose,
  onShowTerminal,
  paneLabel,
}: {
  tabId: string;
  sourceKind: EditorSourceKind;
  connId?: string;
  /** Whose files these are, to say where a save in another program is uploaded to. */
  hostLabel?: string;
  paths: string[];
  activePath?: string;
  position?: EditorPosition;
  /** The file that is only being looked at: its tab goes to the next file opened that way. */
  previewPath?: string;
  /** The editor is in front of the focused pane, so it should take focus. */
  active?: boolean;
  terminalShown?: boolean;
  onActivate: (path: string) => void;
  /** Keep the file that is only being looked at: it was changed, or its tab double-clicked. */
  onKeep?: (path: string) => void;
  /** After the workspace let go of a file the user closed. */
  onClose: (path: string) => void;
  onShowTerminal?: () => void;
  paneLabel?: string;
}) {
  const theme = useTheme();
  const local = sourceKind === 'local';
  /** The file being fetched for one of the user's programs. */
  const [opening, setOpening] = useState<string>();
  const windowsFiles = useAppInfo().data?.platform === 'win32';
  /** This computer's files, whichever way they are reached. */
  const ownFiles = local || connId === LOCAL_FILES_CONNECTION;

  /** Where a file's bytes are served, as they are; undefined while nothing serves them. */
  const downloadUrl = useCallback(
    (path: string): string | undefined => {
      if (!local) {
        return connId ? `/api/sftp/${connId}/download?path=${encodeURIComponent(path)}` : undefined;
      }
      // The editor knows this computer's files by the system's path, the file routes by the browser's.
      const browserPath = localBrowserPath(path, windowsFiles);
      return browserPath === undefined
        ? undefined
        : `/api/sftp/${LOCAL_FILES_CONNECTION}/download?path=${encodeURIComponent(browserPath)}`;
    },
    [connId, local, windowsFiles],
  );
  /** The path the system knows one of this computer's files by. */
  const nativePath = (path: string): string | undefined =>
    local ? path : ownFiles ? localNativePath(path, windowsFiles) : undefined;

  const {
    activeDiff, activeFormat, available, close, dirtyPaths, documents, languageOverrides, load, loadPreview,
    previewing, previews, save, saveAll, savingCount, setShownAsText, setLanguage, updateContent,
    markPreviewFailed, setPreviewDetail,
  } = useEditorDocuments({
    tabId, sourceKind, connId, paths, activePath, previewPath, terminalShown, onActivate, onKeep, onClose, downloadUrl,
  });

  // What the text editor holds: files, and no comparison.
  const filePaths = useMemo(() => paths.filter((path) => !isDiffTabPath(path)), [paths]);
  const [inlineDiff, setInlineDiff] = useState(false);
  const singlePreview =
    activeDiff &&
    (!activeDiff.request.original || !activeDiff.request.modified) &&
    binaryPreviewFormat(diffTabFile(activeDiff));
  // One of the two stands for the active file: its text, or the file itself.
  const document = activePath && !previewing ? documents[activePath] : undefined;
  const preview = activePath && previewing ? previews[activePath] : undefined;
  const language = activePath
    ? languageOverrides[activePath] ?? languageForPath(activePath, document?.content)
    : 'plaintext';

  const textReady = (path: string) => {
    const candidate = documents[path];
    return !!candidate && !candidate.loading && !candidate.error;
  };
  const textShown = !!activePath && !previewing && textReady(activePath);
  // Monaco stays mounted behind whatever else is shown, on a file it already
  // holds: unmounting it disposes every open file's model, and with it the
  // undo history.
  const heldEditorPath = useRef<string | undefined>(undefined);
  const editorPath = textShown
    ? activePath
    : heldEditorPath.current && paths.includes(heldEditorPath.current) && textReady(heldEditorPath.current)
      ? heldEditorPath.current
      : paths.find(textReady);
  heldEditorPath.current = editorPath;
  const editorLanguage = editorPath
    ? languageOverrides[editorPath] ?? languageForPath(editorPath, documents[editorPath]?.content)
    : 'plaintext';

  /** Why the active file is not shown, where trying again would not show it either. */
  const fallbackReason: FileFallbackReason | undefined = previewing ? preview?.failure : document?.refusal;
  const fallback =
    activePath && fallbackReason
      ? fileFallbackText(baseName(activePath), fallbackReason, {
          kind: activeFormat?.kind,
          serverMessage: document?.error,
        })
      : undefined;
  const loadError = fallback ? undefined : previewing ? preview?.error : document?.error;
  const loading = previewing ? preview?.loading : document?.loading;

  // This computer's files open where they are. A remote file is copied here
  // first, and saves in the program are offered for upload back to the file
  // (LocalCopySync).
  const openExternally = (path: string, target: LocalOpenTarget) => {
    if (ownFiles) {
      const native = nativePath(path);
      if (native) void openLocalFile(native, target).catch(showErrorToast);
      return;
    }
    const url = downloadUrl(path);
    if (!connId || !url || opening) return;
    setOpening(path);
    void (async () => {
      try {
        const name = baseName(path);
        // What is on screen is what opens: a file already fetched is not fetched twice.
        let remoteMtimeMs = previews[path]?.mtimeMs;
        const onHeaders = (headers: Headers) => {
          remoteMtimeMs = downloadMtimeMs(headers);
        };
        const source = previews[path]?.blob ?? { url, options: { onProgress: () => undefined, onHeaders } };
        const id = await openDownloadedFile(name, source, target);
        useLocalCopiesStore.getState().track({
          id,
          connId,
          remotePath: path,
          name,
          ...(hostLabel === undefined ? {} : { host: hostLabel }),
          ...(remoteMtimeMs === undefined ? {} : { remoteMtimeMs }),
          autoUpload: false,
        });
      } catch (error) {
        showErrorToast(error);
      } finally {
        setOpening(undefined);
      }
    })();
  };
  const openWith = useOpenWith<string>(ownFiles ? 'local' : 'remote', openExternally);
  const activeNativePath = activePath ? nativePath(activePath) : undefined;
  const canOpenExternally = ownFiles
    ? canOpenLocalFiles() && activeNativePath !== undefined
    : canOpenLocally() && !!connId;
  const reveal =
    ownFiles && activeNativePath !== undefined && window.muxusDesktop
      ? () => window.muxusDesktop?.showItemInFolder(activeNativePath)
      : undefined;
  // This computer's files are downloaded only where they are another
  // computer's: in a browser, which reaches them through the server.
  const offersDownload = !ownFiles || !window.muxusDesktop;
  const canDownload = offersDownload && !!activePath && downloadUrl(activePath) !== undefined;
  const download = (path: string) => {
    const url = downloadUrl(path);
    if (!url) return;
    const held = previews[path]?.blob;
    if (held) saveDownload(baseName(path), held);
    else void downloadSingleFile(url, baseName(path), { onProgress: () => undefined }).catch(showErrorToast);
  };

  const activateRelative = (offset: number) => {
    if (!activePath || paths.length < 2) return;
    const currentIndex = paths.indexOf(activePath);
    const nextIndex = (currentIndex + offset + paths.length) % paths.length;
    onActivate(paths[nextIndex]!);
  };

  return (
    <Box
      sx={{
        height: terminalShown ? 'auto' : '100%',
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'background.default',
      }}
    >
      <EditorTabStrip
        paths={paths}
        activePath={activePath}
        previewPath={previewPath}
        terminalShown={terminalShown}
        paneLabel={paneLabel}
        onShowTerminal={onShowTerminal}
        onActivate={onActivate}
        onKeep={onKeep}
        dirtyPaths={dirtyPaths}
        close={close}
      />
      {activePath && activeDiff && !terminalShown && (
        <Stack
          direction="row"
          sx={{ minHeight: 38, px: 1.25, gap: 0.5, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}
        >
          <FileTypeIcon name={baseName(diffTabFile(activeDiff))} />
          <Typography
            variant="caption"
            color="textSecondary"
            noWrap
            title={[activeDiff.request.original?.label ?? 'Not there before', activeDiff.request.modified?.label ?? 'Deleted'].join(' ↔ ')}
            sx={{ flex: 1, minWidth: 0, fontFamily: '"JetBrains Mono", monospace' }}
          >
            {activeDiff.request.original?.label ?? 'Not there before'} ↔ {activeDiff.request.modified?.label ?? 'Deleted'}
          </Typography>
          {singlePreview ? null : (
            <ToggleButtonGroup
              size="small"
              exclusive
              value={inlineDiff ? 'inline' : 'side-by-side'}
              onChange={(_event, value: string | null) => {
                if (value) setInlineDiff(value === 'inline');
              }}
              sx={{ flexShrink: 0, mr: 0.5, '& .MuiToggleButton-root': { py: 0, px: 1, fontSize: 12, textTransform: 'none' } }}
            >
              <ToggleButton value="side-by-side">Side by side</ToggleButton>
              <ToggleButton value="inline">Inline</ToggleButton>
            </ToggleButtonGroup>
          )}
          {activeDiff.request.modified?.version.kind === 'worktree' ? (
            <Tooltip title="Open file">
              <IconButton
                size="small"
                aria-label="Open file"
                onClick={() => {
                  const file = activeDiff.request.modified!.path;
                  useTabsStore
                    .getState()
                    .openEditor(tabId, repositoryFilePath(activeDiff.root, file, local && windowsFiles));
                }}
              >
                <InsertDriveFileOutlinedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          ) : null}
          <IconButton size="small" aria-label="Close comparison" onClick={() => void close(activePath)}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      )}
      {activePath && !activeDiff && !terminalShown && (
        <Stack
          direction="row"
          sx={{ minHeight: 38, px: 1.25, gap: 0.5, alignItems: 'center', borderBottom: 1, borderColor: 'divider' }}
        >
          <FileTypeIcon name={baseName(activePath)} />
          <Typography
            variant="caption"
            color="textSecondary"
            noWrap
            title={activePath}
            sx={{ flex: 1, minWidth: 0, fontFamily: '"JetBrains Mono", monospace' }}
          >
            {activePath}
          </Typography>
          <Typography variant="caption" color="textDisabled" noWrap sx={{ mr: 0.5, flexShrink: 0 }}>
            {previewing && activeFormat
              ? [
                  filePreviewKindName(activeFormat.kind),
                  preview?.detail,
                  preview?.blob ? formatSize(preview.blob.size) : undefined,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : document?.refusal
                ? ''
                : language === GENERAL_TEXT_LANGUAGE_ID
                  ? 'General text'
                  : language}
          </Typography>
          <Tooltip title={ownFiles ? 'Reload from disk' : 'Reload from remote'}>
            <span>
              <IconButton
                size="small"
                aria-label={ownFiles ? 'Reload from disk' : 'Reload from remote'}
                disabled={loading}
                onClick={() => {
                  if (previewing) {
                    void loadPreview(activePath);
                    return;
                  }
                  if (!dirtyPaths.has(activePath)) {
                    void load(activePath);
                    return;
                  }
                  void confirmAction({
                    title: ownFiles ? 'Reload from disk?' : 'Reload from remote?',
                    description: 'Your unsaved changes to this file are discarded.',
                    confirmLabel: 'Discard and reload',
                    destructive: true,
                  }).then((confirmed) => {
                    if (confirmed) void load(activePath);
                  });
                }}
              >
                <RefreshIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          {activeFormat?.text ? (
            <Tooltip title={previewing ? 'Edit as text' : 'Show preview'}>
              <IconButton
                size="small"
                aria-label={previewing ? 'Edit as text' : 'Show preview'}
                onMouseEnter={() => void loadMonacoTextEditor()}
                onFocus={() => void loadMonacoTextEditor()}
                onClick={() => setShownAsText(activePath, previewing)}
              >
                {previewing ? <CodeOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
          ) : null}
          {canOpenExternally ? (
            <Tooltip title="Open with default program">
              <span>
                <IconButton
                  size="small"
                  aria-label="Open with default program"
                  disabled={opening !== undefined}
                  onClick={() => openExternally(activePath, { kind: 'default' })}
                >
                  <LaunchOutlinedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          ) : null}
          {offersDownload ? (
            <Tooltip title="Download">
              <span>
                <IconButton
                  size="small"
                  aria-label="Download this file"
                  disabled={!canDownload}
                  onClick={() => download(activePath)}
                >
                  <DownloadOutlinedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          ) : null}
          <Tooltip title="Save (Ctrl/Cmd+S)">
            <span>
              <IconButton
                size="small"
                aria-label="Save this file"
                color={dirtyPaths.has(activePath) ? 'primary' : 'default'}
                disabled={!document || document.loading || document.saving || !!document.error || !available}
                onClick={() => void save(activePath)}
              >
                {document?.saving ? <CircularProgress size={16} /> : <SaveOutlinedIcon fontSize="small" />}
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Save all (Ctrl/Cmd+K, S)">
            <span>
              <IconButton
                size="small"
                aria-label="Save all files"
                color={dirtyPaths.size > 0 ? 'primary' : 'default'}
                disabled={dirtyPaths.size === 0 || savingCount > 0 || !available}
                onClick={() => void saveAll()}
              >
                {savingCount > 0 ? <CircularProgress size={16} /> : <SaveAsOutlinedIcon fontSize="small" />}
              </IconButton>
            </span>
          </Tooltip>
          <IconButton size="small" aria-label="Close editor" onClick={() => void close(activePath)}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      )}
      {document?.conflict && activePath && !activeDiff && !terminalShown && (
        <Alert
          severity="warning"
          sx={{ borderRadius: 0, py: 0.25 }}
          action={
            <Stack direction="row" spacing={0.5}>
              <Button
                color="inherit"
                onClick={() => {
                  void confirmAction({
                    title: local ? 'Load the version on disk?' : 'Load the remote version?',
                    description: 'Your unsaved changes to this file are discarded.',
                    confirmLabel: 'Discard and reload',
                    destructive: true,
                  }).then((confirmed) => {
                    if (confirmed) void load(activePath);
                  });
                }}
              >
                {local ? 'Reload disk' : 'Reload remote'}
              </Button>
              <Button color="warning" variant="contained" onClick={() => void save(activePath, true)}>
                {local ? 'Overwrite disk' : 'Overwrite remote'}
              </Button>
            </Stack>
          }
        >
          {local
            ? 'The file changed on disk after you opened it.'
            : 'The remote file changed after you opened it.'}
        </Alert>
      )}
      {(loading || opening === activePath) && activePath && !activeDiff && !terminalShown && (
        <LinearProgress
          {...(preview?.loading && preview.total
            ? { variant: 'determinate', value: Math.min(100, (preview.loaded / preview.total) * 100) }
            : {})}
        />
      )}
      {/* Hidden rather than unmounted behind the terminal: unmounting Monaco
          disposes every open file's model, and with it the undo history. */}
      <Box sx={{ flex: 1, minHeight: 0, position: 'relative', display: terminalShown ? 'none' : 'block' }}>
        {activeDiff ? (
          <GitDiffView
            key={activePath}
            diff={activeDiff}
            inline={inlineDiff}
            active={active && !terminalShown}
          />
        ) : null}
        {editorPath ? (
          // Behind a comparison, a picture or a file that is still loading for the same reason.
          <Box sx={{ height: '100%', display: textShown ? 'block' : 'none' }}>
            <MonacoTextEditor
              fallback={<LinearProgress />}
              workspaceId={tabId}
              openPaths={filePaths}
              path={editorPath}
              position={textShown ? position : undefined}
              active={active && !terminalShown && textShown}
              language={editorLanguage}
              value={documents[editorPath]?.content ?? ''}
              readOnly={!available}
              onChange={(content) => updateContent(editorPath, content)}
              onLanguageChange={(nextLanguage) => setLanguage(editorPath, nextLanguage)}
              onSave={() => void save(editorPath)}
              onSaveAll={() => void saveAll()}
              onClose={() => void close(editorPath)}
              onNextTab={() => activateRelative(1)}
              onPreviousTab={() => activateRelative(-1)}
            />
          </Box>
        ) : null}
        {textShown || activeDiff ? null : fallback && activePath ? (
          <FileFallback name={baseName(activePath)} title={fallback.title} detail={fallback.detail}>
            {canOpenExternally ? (
              <Button
                variant="contained"
                startIcon={<LaunchOutlinedIcon />}
                disabled={opening !== undefined}
                onClick={() => openExternally(activePath, { kind: 'default' })}
              >
                Open with default program
              </Button>
            ) : null}
            {canOpenExternally && openWith.choose ? (
              <Button
                startIcon={<AppsOutlinedIcon />}
                disabled={opening !== undefined}
                onClick={() => openWith.choose?.(activePath, baseName(activePath))}
              >
                Open with…
              </Button>
            ) : null}
            {reveal ? (
              <Button startIcon={<FolderOpenOutlinedIcon />} onClick={reveal}>
                Show in file manager
              </Button>
            ) : null}
            {canDownload ? (
              <Button startIcon={<DownloadOutlinedIcon />} onClick={() => download(activePath)}>
                Download
              </Button>
            ) : null}
            {fallbackReason === 'preview-failed' ? (
              <Button
                startIcon={<CodeOutlinedIcon />}
                onMouseEnter={() => void loadMonacoTextEditor()}
                onFocus={() => void loadMonacoTextEditor()}
                onClick={() => setShownAsText(activePath, true)}
              >
                Open as text
              </Button>
            ) : null}
          </FileFallback>
        ) : loadError ? (
          <Stack sx={{ height: '100%', alignItems: 'center', justifyContent: 'center', p: 3 }} spacing={1.5}>
            <Typography variant="body2" color="error">
              {loadError}
            </Typography>
            <Button
              startIcon={<RefreshIcon />}
              disabled={!available}
              onClick={() => activePath && void (previewing ? loadPreview(activePath) : load(activePath))}
            >
              Try again
            </Button>
          </Stack>
        ) : preview?.blob && activePath && activeFormat ? (
          <FilePreview
            key={activePath}
            format={activeFormat}
            blob={preview.blob}
            name={baseName(activePath)}
            onFailed={() => markPreviewFailed(activePath)}
            onDetail={(detail) => setPreviewDetail(activePath, detail)}
          />
        ) : (
          <Stack
            spacing={1.25}
            sx={{
              height: '100%',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'text.secondary',
              bgcolor: alpha(theme.palette.background.paper, 0.35),
            }}
          >
            {loading ? <CircularProgress size={22} /> : null}
            {preview?.loading && preview.total ? (
              <Typography variant="caption">
                {formatSize(preview.loaded)} / {formatSize(preview.total)}
              </Typography>
            ) : null}
          </Stack>
        )}
      </Box>
      {openWith.dialog}
    </Box>
  );
}
