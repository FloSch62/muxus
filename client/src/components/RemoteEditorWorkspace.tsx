import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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
import { alpha, useTheme, type Theme } from '@mui/material/styles';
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
import TerminalIcon from '@mui/icons-material/Terminal';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import {
  LOCAL_FILES_CONNECTION,
  localBrowserPath,
  localNativePath,
  type EditorFileSaveResponse,
  type LocalOpenTarget,
} from '@muxus/shared';
import { ApiError, apiFetch, apiFetchRaw } from '../api/http.js';
import { useAppInfo } from '../api/queries.js';
import { downloadBlobWithProgress } from '../api/transfers.js';
import {
  GENERAL_TEXT_LANGUAGE_ID,
  languageForPath,
} from '../editor/language-detection.js';
import { registerRemoteEditor } from '../editor/remote-editor-registry.js';
import { editorFileUrl, readEditorFile, type EditorSourceKind } from '../editor-files.js';
import type { EditorPosition } from '../editor-tabs.js';
import {
  editorRefusal,
  fileFallbackText,
  filePreviewFormat,
  filePreviewKindName,
  MAX_PREVIEW_BYTES,
  type EditorRefusal,
  type FileFallbackReason,
} from '../file-preview.js';
import { useChordLabel } from '../keymap/hints.js';
import {
  canOpenLocalFiles,
  canOpenLocally,
  openDownloadedFile,
  openLocalFile,
} from '../local-open.js';
import {
  diffTabFile,
  isDiffTabPath,
  parseDiffTabPath,
  repositoryFilePath,
  type DiffTab,
} from '../source-control.js';
import { confirmAction } from '../state/dialogs.js';
import { useLocalCopiesStore } from '../state/local-copies.js';
import { useTabsStore } from '../state/tabs.js';
import { showErrorToast, showToast } from '../state/toast.js';
import { loadGitDiffView, loadMonacoTextEditor } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import { withChord } from './ChordHint.js';
import { FileFallback, FilePreview } from './FilePreview.js';
import { FileTypeIcon } from './FileTypeIcon.js';
import { useOpenWith } from './OpenWithDialog.js';
import { formatSize } from './TransferProgress.js';

const MonacoTextEditor = lazyReady(loadMonacoTextEditor, (module) => module.default);
const GitDiffView = lazy(() => loadGitDiffView().then((module) => ({ default: module.GitDiffView })));

interface EditorDocument {
  content: string;
  savedContent: string;
  mtimeMs?: number;
  loading: boolean;
  saving: boolean;
  conflict: boolean;
  error?: string;
  /** The editor turned the file down for what it is; trying again changes nothing. */
  refusal?: EditorRefusal;
}

/** A file shown as itself rather than as text: its bytes, or how far fetching them is. */
interface FilePreviewState {
  loading: boolean;
  loaded: number;
  total?: number;
  blob?: Blob;
  /** The file's modification time when it was fetched. */
  mtimeMs?: number;
  /** What the viewer found worth saying, such as a picture's size. */
  detail?: string;
  /** It is not shown, and fetching it again would not change that. */
  failure?: Extract<FileFallbackReason, 'preview-too-large' | 'preview-failed'>;
  error?: string;
}

const DISCONNECTED = 'The SSH session is disconnected. Reconnect to load this file.';

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path;
}

/** What a strip entry is called and shows: a file's name, or a comparison's title. */
function entryName(path: string, diff: DiffTab | undefined): string {
  return diff ? diff.request.title : baseName(path);
}

function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const stripTabSx = (active: boolean) => (theme: Theme) => ({
  minWidth: 120,
  maxWidth: 220,
  px: 1.25,
  gap: 0.75,
  alignItems: 'center',
  cursor: 'pointer',
  borderRight: 1,
  borderColor: 'divider',
  bgcolor: active ? 'background.default' : 'transparent',
  boxShadow: active ? `inset 0 2px ${theme.palette.primary.main}` : 'none',
});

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
  const toggleTerminalChord = useChordLabel('terminal.toggle-editor');
  const available = sourceKind === 'local' || !!connId;
  const local = sourceKind === 'local';
  const [documents, setDocuments] = useState<Record<string, EditorDocument>>({});
  const [languageOverrides, setLanguageOverrides] = useState<Record<string, string>>({});
  const [previews, setPreviews] = useState<Record<string, FilePreviewState>>({});
  /** Files that would be shown as themselves, opened as text all the same. */
  const [asText, setAsText] = useState<ReadonlySet<string>>(() => new Set());
  /** The file being fetched for one of the user's programs. */
  const [opening, setOpening] = useState<string>();
  const previewLoads = useRef(new Map<string, AbortController>());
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

  const load = useCallback(
    async (path: string) => {
      if (!available) {
        setDocuments((current) => ({
          ...current,
          [path]: {
            content: current[path]?.content ?? '',
            savedContent: current[path]?.savedContent ?? '',
            loading: false,
            saving: false,
            conflict: false,
            error: DISCONNECTED,
          },
        }));
        return;
      }
      setDocuments((current) => ({
        ...current,
        [path]: {
          content: current[path]?.content ?? '',
          savedContent: current[path]?.savedContent ?? '',
          mtimeMs: current[path]?.mtimeMs,
          loading: true,
          saving: false,
          conflict: false,
        },
      }));
      try {
        const file = await readEditorFile(editorFileUrl(sourceKind, connId, path));
        setDocuments((current) => ({
          ...current,
          [path]: {
            content: file.content,
            savedContent: file.content,
            mtimeMs: file.mtimeMs,
            loading: false,
            saving: false,
            conflict: false,
          },
        }));
      } catch (error) {
        setDocuments((current) => ({
          ...current,
          [path]: {
            content: current[path]?.content ?? '',
            savedContent: current[path]?.savedContent ?? '',
            mtimeMs: current[path]?.mtimeMs,
            loading: false,
            saving: false,
            conflict: false,
            error: error instanceof Error ? error.message : String(error),
            refusal: error instanceof ApiError ? editorRefusal(error.body?.code) : undefined,
          },
        }));
      }
    },
    [available, connId, sourceKind],
  );

  /** Fetch a file to show it as itself. */
  const loadPreview = useCallback(
    async (path: string) => {
      const format = filePreviewFormat(path);
      const url = downloadUrl(path);
      previewLoads.current.get(path)?.abort();
      previewLoads.current.delete(path);
      if (!format || !url) {
        setPreviews((current) => ({
          ...current,
          [path]: { loading: false, loaded: 0, error: local ? 'This file cannot be read from here.' : DISCONNECTED },
        }));
        return;
      }
      const controller = new AbortController();
      previewLoads.current.set(path, controller);
      // Closed, or asked for again: what this fetch brings is no longer wanted.
      const superseded = () => previewLoads.current.get(path) !== controller;
      let tooLarge = false;
      const stopIfTooLarge = (bytes: number) => {
        if (bytes <= MAX_PREVIEW_BYTES) return;
        tooLarge = true;
        controller.abort();
      };
      let mtimeMs: number | undefined;
      setPreviews((current) => ({ ...current, [path]: { loading: true, loaded: 0 } }));
      try {
        const bytes = await downloadBlobWithProgress(
          url,
          ({ loaded, total }) => {
            stopIfTooLarge(loaded);
            if (superseded() || tooLarge) return;
            setPreviews((current) => ({ ...current, [path]: { loading: true, loaded, total } }));
          },
          controller.signal,
          (headers) => {
            stopIfTooLarge(Number(headers.get('content-length') ?? 0));
            const modified = Date.parse(headers.get('last-modified') ?? '');
            mtimeMs = Number.isNaN(modified) ? undefined : modified;
          },
        );
        if (superseded()) return;
        setPreviews((current) => ({
          ...current,
          [path]: {
            loading: false,
            loaded: bytes.size,
            total: bytes.size,
            // A download carries no type; the viewer is told what the name promises.
            blob: new Blob([bytes], { type: format.mime }),
            mtimeMs,
          },
        }));
      } catch (error) {
        if (superseded()) return;
        setPreviews((current) => ({
          ...current,
          [path]: tooLarge
            ? { loading: false, loaded: 0, failure: 'preview-too-large' }
            : { loading: false, loaded: 0, error: error instanceof Error ? error.message : String(error) },
        }));
      } finally {
        if (!superseded()) previewLoads.current.delete(path);
      }
    },
    [downloadUrl, local],
  );
  useEffect(() => {
    const loads = previewLoads.current;
    return () => {
      for (const controller of loads.values()) controller.abort();
      loads.clear();
    };
  }, []);

  const activeDiff = activePath ? parseDiffTabPath(activePath) : undefined;
  const activeFormat = activePath && !activeDiff ? filePreviewFormat(activePath) : undefined;
  /** The active file is shown as itself, not as text. */
  const previewing = !!activePath && !!activeFormat && !asText.has(activePath);

  // Typing rewrites `documents`; only whether the active file has been opened
  // at all decides whether it still needs loading.
  const activeOpened =
    !activePath || !!activeDiff || (previewing ? previews[activePath] : documents[activePath]) !== undefined;
  useEffect(() => {
    if (!activePath || activeOpened) return;
    void (previewing ? loadPreview(activePath) : load(activePath));
  }, [activeOpened, activePath, load, loadPreview, previewing]);

  const dirtyPaths = useMemo(
    () => new Set(Object.entries(documents).filter(([, doc]) => doc.content !== doc.savedContent).map(([path]) => path)),
    [documents],
  );
  const dirtyPathsRef = useRef(dirtyPaths);
  dirtyPathsRef.current = dirtyPaths;

  // A file with changes is no longer one that was only looked at.
  const previewChanged = previewPath !== undefined && dirtyPaths.has(previewPath);
  useEffect(() => {
    if (previewChanged && previewPath !== undefined) onKeep?.(previewPath);
  }, [onKeep, previewChanged, previewPath]);

  // A file whose tab another one took over is let go like one that was closed.
  useEffect(() => {
    const open = new Set(paths);
    const kept = <Value,>(current: Record<string, Value>): Record<string, Value> => {
      const gone = Object.keys(current).filter((path) => !open.has(path));
      if (gone.length === 0) return current;
      const next = { ...current };
      for (const path of gone) delete next[path];
      return next;
    };
    for (const [path, controller] of previewLoads.current) {
      if (open.has(path)) continue;
      controller.abort();
      previewLoads.current.delete(path);
    }
    setDocuments(kept);
    setPreviews(kept);
    setLanguageOverrides(kept);
    setAsText((current) => {
      const next = new Set([...current].filter((path) => open.has(path)));
      return next.size === current.size ? current : next;
    });
  }, [paths]);

  const save = async (path: string, force = false, notify = true): Promise<boolean> => {
    const document = documents[path];
    // A file that did not load has no text to save: saving it would empty it.
    if (!available || !document || document.loading || document.saving || document.error) return false;
    const contentToSave = document.content;
    setDocuments((current) => ({
      ...current,
      [path]: { ...current[path]!, saving: true, conflict: false },
    }));
    try {
      const result = await apiFetch<EditorFileSaveResponse>(
        editorFileUrl(sourceKind, connId, path),
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            content: contentToSave,
            expectedMtimeMs: document.mtimeMs,
            force,
          }),
        },
      );
      setDocuments((current) => ({
        ...current,
        [path]: {
          ...current[path]!,
          savedContent: contentToSave,
          mtimeMs: result.mtimeMs,
          saving: false,
          conflict: false,
          error: undefined,
        },
      }));
      if (notify) showToast('success', `Saved ${baseName(path)}`);
      return true;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        (error.body?.code === 'SFTP_FILE_CHANGED' || error.body?.code === 'LOCAL_FILE_CHANGED')
      ) {
        setDocuments((current) => ({
          ...current,
          [path]: { ...current[path]!, saving: false, conflict: true },
        }));
        return false;
      }
      setDocuments((current) => ({
        ...current,
        [path]: { ...current[path]!, saving: false },
      }));
      showErrorToast(error);
      return false;
    }
  };

  const saveAll = async () => {
    const pathsToSave = [...dirtyPaths].filter((path) => !documents[path]?.saving);
    if (pathsToSave.length === 0) return;
    const results = await Promise.all(pathsToSave.map((path) => save(path, false, false)));
    const saved = results.filter(Boolean).length;
    if (saved > 0) {
      showToast('success', saved === 1 ? `Saved ${baseName(pathsToSave[0]!)}` : `Saved ${saved} files`);
    }
  };

  const close = async (path: string) => {
    if (dirtyPaths.has(path)) {
      const discard = await confirmAction({
        title: `Discard changes to ${baseName(path)}?`,
        description: 'This file has unsaved changes. Closing it now loses those edits.',
        confirmLabel: 'Discard changes',
        destructive: true,
      });
      if (!discard) return;
    }
    setDocuments((current) => {
      const next = { ...current };
      delete next[path];
      return next;
    });
    setLanguageOverrides((current) => {
      if (!(path in current)) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
    previewLoads.current.get(path)?.abort();
    previewLoads.current.delete(path);
    setPreviews((current) => {
      if (!(path in current)) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
    setAsText((current) => {
      if (!current.has(path)) return current;
      const next = new Set(current);
      next.delete(path);
      return next;
    });
    onClose(path);
  };
  const closeActiveRef = useRef<() => boolean>(() => false);
  closeActiveRef.current = () => {
    if (!activePath || terminalShown) return false;
    void close(activePath);
    return true;
  };

  useEffect(
    () =>
      registerRemoteEditor(tabId, {
        hasDirty: () => dirtyPathsRef.current.size > 0,
        closeActive: () => closeActiveRef.current(),
      }),
    [tabId],
  );

  // What the text editor holds: files, and no comparison.
  const filePaths = useMemo(() => paths.filter((path) => !isDiffTabPath(path)), [paths]);
  const [inlineDiff, setInlineDiff] = useState(false);
  // One of the two stands for the active file: its text, or the file itself.
  const document = activePath && !previewing ? documents[activePath] : undefined;
  const preview = activePath && previewing ? previews[activePath] : undefined;
  const language = activePath
    ? languageOverrides[activePath] ?? languageForPath(activePath, document?.content)
    : 'plaintext';
  const savingCount = Object.values(documents).filter((candidate) => candidate.saving).length;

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

  const setShownAsText = (path: string, text: boolean) =>
    setAsText((current) => {
      if (current.has(path) === text) return current;
      const next = new Set(current);
      if (text) next.add(path);
      else next.delete(path);
      return next;
    });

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
        let blob = previews[path]?.blob;
        let remoteMtimeMs = previews[path]?.mtimeMs;
        if (!blob) {
          blob = await downloadBlobWithProgress(url, () => undefined, undefined, (headers) => {
            const modified = Date.parse(headers.get('last-modified') ?? '');
            remoteMtimeMs = Number.isNaN(modified) ? undefined : modified;
          });
        }
        const id = await openDownloadedFile(name, blob, target);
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
    void (held ? Promise.resolve(held) : apiFetchRaw(url).then((response) => response.blob()))
      .then((blob) => downloadBlob(baseName(path), blob))
      .catch(showErrorToast);
  };

  const activateRelative = (offset: number) => {
    if (!activePath || paths.length < 2) return;
    const currentIndex = paths.indexOf(activePath);
    const nextIndex = (currentIndex + offset + paths.length) % paths.length;
    onActivate(paths[nextIndex]!);
  };

  // The strip's arrow keys also reach the terminal entry ahead of the files.
  const stripEntries: (string | null)[] = onShowTerminal ? [null, ...paths] : paths;
  const selectedEntry = terminalShown ? null : activePath;
  const activateEntry = (entry: string | null | undefined) => {
    if (entry === null) onShowTerminal?.();
    else if (entry !== undefined) onActivate(entry);
  };
  const stripKeyDown = (event: KeyboardEvent) => {
    const currentIndex = stripEntries.indexOf(selectedEntry ?? null);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (stripEntries.length < 2) return;
      const offset = event.key === 'ArrowLeft' ? -1 : 1;
      activateEntry(stripEntries[(currentIndex + offset + stripEntries.length) % stripEntries.length]);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      activateEntry(stripEntries[event.key === 'Home' ? 0 : stripEntries.length - 1]);
    }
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
      <Stack
        direction="row"
        role="tablist"
        sx={{ height: 36, flexShrink: 0, bgcolor: 'sidebar', borderBottom: 1, borderColor: 'divider', overflowX: 'auto' }}
      >
        {onShowTerminal ? (
          <Stack
            direction="row"
            role="tab"
            aria-selected={terminalShown}
            tabIndex={terminalShown ? 0 : -1}
            title={withChord(paneLabel ?? 'Terminal', toggleTerminalChord)}
            onClick={onShowTerminal}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onShowTerminal();
              } else {
                stripKeyDown(event);
              }
            }}
            sx={stripTabSx(terminalShown)}
          >
            {paneLabel ? <FolderOpenOutlinedIcon sx={{ fontSize: 18, color: 'text.secondary' }} /> :
              <TerminalIcon sx={{ fontSize: 18, color: 'text.secondary' }} />}
            <Typography variant="body2" noWrap sx={{ flex: 1, fontSize: 12.5 }}>
              {paneLabel ?? 'Terminal'}
            </Typography>
          </Stack>
        ) : null}
        {paths.map((path) => {
          const active = path === selectedEntry;
          const dirty = dirtyPaths.has(path);
          const diff = parseDiffTabPath(path);
          const name = entryName(path, diff);
          return (
            <Stack
              key={path}
              direction="row"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={diff ? diff.request.modified?.label ?? diff.request.original?.label : path}
              onClick={() => onActivate(path)}
              onDoubleClick={() => onKeep?.(path)}
              onAuxClick={(event) => {
                if (event.button === 1) void close(path);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onActivate(path);
                } else {
                  stripKeyDown(event);
                }
              }}
              sx={stripTabSx(active)}
            >
              <FileTypeIcon name={baseName(diff ? diffTabFile(diff) : path)} />
              <Typography
                variant="body2"
                noWrap
                // Slanted while it is only being looked at, as editors mark such a tab.
                sx={{ flex: 1, fontSize: 12.5, fontStyle: path === previewPath ? 'italic' : 'normal' }}
              >
                {name}
              </Typography>
              <IconButton
                size="small"
                aria-label={`Close ${name}${dirty ? ', discard unsaved changes' : ''}`}
                onClick={(event) => {
                  event.stopPropagation();
                  void close(path);
                }}
                sx={{
                  p: 0.2,
                  width: 18,
                  height: 18,
                  // The dot marks unsaved work at rest and steps aside for the
                  // × on hover, so closing is never a control you cannot see.
                  '&:hover .muxus-dirty-dot': { display: 'none' },
                  '&:hover .muxus-close-glyph': { display: 'block' },
                }}
              >
                {dirty ? (
                  <Box
                    className="muxus-dirty-dot"
                    aria-hidden
                    sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'text.secondary' }}
                  />
                ) : null}
                <CloseIcon
                  className="muxus-close-glyph"
                  sx={{ fontSize: 14, display: dirty ? 'none' : 'block' }}
                />
              </IconButton>
            </Stack>
          );
        })}
      </Stack>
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
          <Suspense fallback={<LinearProgress />}>
            <GitDiffView
              key={activePath}
              diff={activeDiff}
              inline={inlineDiff}
              dark={theme.palette.mode === 'dark'}
              active={active && !terminalShown}
            />
          </Suspense>
        ) : null}
        {editorPath ? (
          // Behind a comparison, a picture or a file that is still loading for the same reason.
          <Box sx={{ height: '100%', display: textShown ? 'block' : 'none' }}>
            <Suspense fallback={<LinearProgress />}>
              <MonacoTextEditor
                workspaceId={tabId}
                openPaths={filePaths}
                path={editorPath}
                position={textShown ? position : undefined}
                active={active && !terminalShown && textShown}
                language={editorLanguage}
                value={documents[editorPath]?.content ?? ''}
                dark={theme.palette.mode === 'dark'}
                readOnly={!available}
                onChange={(content) =>
                  setDocuments((current) => ({
                    ...current,
                    [editorPath]: { ...current[editorPath]!, content, conflict: false },
                  }))
                }
                onLanguageChange={(nextLanguage) =>
                  setLanguageOverrides((current) => ({
                    ...current,
                    [editorPath]: nextLanguage,
                  }))
                }
                onSave={() => void save(editorPath)}
                onSaveAll={() => void saveAll()}
                onClose={() => void close(editorPath)}
                onNextTab={() => activateRelative(1)}
                onPreviousTab={() => activateRelative(-1)}
              />
            </Suspense>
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
            onFailed={() =>
              // The bytes stay: one of the user's programs may read what this one cannot.
              setPreviews((current) => ({
                ...current,
                [activePath]: { ...preview, detail: undefined, failure: 'preview-failed' },
              }))
            }
            onDetail={(detail) =>
              setPreviews((current) => {
                const shown = current[activePath];
                return shown && shown.detail !== detail ? { ...current, [activePath]: { ...shown, detail } } : current;
              })
            }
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
