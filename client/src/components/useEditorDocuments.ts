import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LOCAL_FILES_CONNECTION, type EditorFileSaveResponse } from '@muxus/shared';
import { ApiError, apiFetch } from '../api/http.js';
import { downloadBlobWithProgress, downloadMtimeMs } from '../api/transfers.js';
import {
  confirmUnsavedFile,
  noteUnsavedFiles,
  registerRemoteEditor,
  saveBeforeClosing,
  type UnsavedFile,
} from '../editor/remote-editor-registry.js';
import { editorFileUrl, readEditorFile, type EditorSourceKind } from '../editor-files.js';
import {
  editorRefusal,
  filePreviewFormat,
  MAX_PREVIEW_BYTES,
  type EditorRefusal,
  type FileFallbackReason,
} from '../file-preview.js';
import { parseDiffTabPath } from '../source-control.js';
import { showErrorToast, showToast } from '../state/toast.js';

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

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path;
}

function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

interface EditorFiles {
  tabId: string;
  sourceKind: EditorSourceKind;
  connId?: string;
  paths: readonly string[];
  activePath?: string;
  previewPath?: string;
  terminalShown: boolean;
  onActivate: (path: string) => void;
  onKeep?: (path: string) => void;
  onClose: (path: string) => void;
  downloadUrl: (path: string) => string | undefined;
}

/** File buffers, request lifetimes and unsaved changes for one terminal. */
export function useEditorDocuments({
  tabId, sourceKind, connId, paths, activePath, previewPath, terminalShown, onActivate, onKeep, onClose, downloadUrl,
}: EditorFiles) {
  const available = sourceKind === 'local' || !!connId;
  const local = sourceKind === 'local';
  const queryClient = useQueryClient();
  const [documents, setDocuments] = useState<Record<string, EditorDocument>>({});
  const [languageOverrides, setLanguageOverrides] = useState<Record<string, string>>({});
  const [previews, setPreviews] = useState<Record<string, FilePreviewState>>({});
  /** Files that would be shown as themselves, opened as text all the same. */
  const [asText, setAsText] = useState<ReadonlySet<string>>(() => new Set());
  const previewLoads = useRef(new Map<string, AbortController>());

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
        const bytes = await downloadBlobWithProgress(url, {
          signal: controller.signal,
          onProgress: ({ loaded, total }) => {
            stopIfTooLarge(loaded);
            if (superseded() || tooLarge) return;
            setPreviews((current) => ({ ...current, [path]: { loading: true, loaded, total } }));
          },
          onHeaders: (headers) => {
            stopIfTooLarge(Number(headers.get('content-length') ?? 0));
            mtimeMs = downloadMtimeMs(headers);
          },
        });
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

  const { dirtyPaths, savingCount } = useMemo(() => {
    const dirtyPaths = new Set<string>();
    let savingCount = 0;
    for (const [path, document] of Object.entries(documents)) {
      if (document.content !== document.savedContent) dirtyPaths.add(path);
      if (document.saving) savingCount++;
    }
    return { dirtyPaths, savingCount };
  }, [documents]);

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
      // The size and the time beside the file are no longer what the browser listed.
      void queryClient.invalidateQueries({ queryKey: ['sftp-list', local ? LOCAL_FILES_CONNECTION : connId] });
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

  // The question stays open for a while; what is saved is the file as it is by then.
  const saveRef = useRef(save);
  saveRef.current = save;
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const documentsWaits = useRef<Array<() => void>>([]);
  useEffect(() => {
    for (const goOn of documentsWaits.current.splice(0)) goOn();
  }, [documents]);
  /** Once no save of the file is on its way, whether it has changes left. */
  const settledDirty = async (path: string): Promise<boolean> => {
    while (documentsRef.current[path]?.saving) {
      await new Promise<void>((goOn) => documentsWaits.current.push(goOn));
    }
    const document = documentsRef.current[path];
    return !!document && document.content !== document.savedContent;
  };
  const unsavedFile = (path: string): UnsavedFile => ({
    name: baseName(path),
    folder: folderOf(path),
    ...(available && !documents[path]?.loading && !documents[path]?.error
      ? {
          save: async () => {
            if (!(await settledDirty(path))) return true;
            const saved = await saveBeforeClosing(
              () => documentsRef.current[path]?.content,
              () => saveRef.current(path),
            );
            if (!saved) onActivate(path);
            return saved;
          },
        }
      : {}),
  });
  const unsavedRef = useRef<() => UnsavedFile[]>(() => []);
  unsavedRef.current = () => [...dirtyPaths].map(unsavedFile);

  const close = async (path: string) => {
    if (dirtyPaths.has(path) && !(await confirmUnsavedFile(unsavedFile(path)))) return;
    const withoutClosed = <T>(current: Record<string, T>) => {
      if (!(path in current)) return current;
      const next = { ...current };
      delete next[path];
      return next;
    };
    setDocuments(withoutClosed);
    setLanguageOverrides(withoutClosed);
    setPreviews(withoutClosed);
    previewLoads.current.get(path)?.abort();
    previewLoads.current.delete(path);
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

  const unsaved = dirtyPaths.size > 0;
  useEffect(() => {
    noteUnsavedFiles(tabId, unsaved);
    return () => noteUnsavedFiles(tabId, false);
  }, [tabId, unsaved]);

  useEffect(
    () =>
      registerRemoteEditor(tabId, {
        unsaved: () => unsavedRef.current(),
        closeActive: () => closeActiveRef.current(),
      }),
    [tabId],
  );

  const setShownAsText = (path: string, text: boolean) =>
    setAsText((current) => {
      if (current.has(path) === text) return current;
      const next = new Set(current);
      if (text) next.add(path);
      else next.delete(path);
      return next;
    });

  function updateContent(path: string, content: string) {
    setDocuments((current) => ({
      ...current,
      [path]: { ...current[path]!, content, conflict: false },
    }));
  }

  function setLanguage(path: string, language: string) {
    setLanguageOverrides((current) => ({ ...current, [path]: language }));
  }

  function markPreviewFailed(path: string) {
    // The bytes stay: one of the user's programs may read what this one cannot.
    setPreviews((current) => {
      const shown = current[path];
      return shown ? { ...current, [path]: { ...shown, detail: undefined, failure: 'preview-failed' } } : current;
    });
  }

  function setPreviewDetail(path: string, detail: string | undefined) {
    setPreviews((current) => {
      const shown = current[path];
      return shown && shown.detail !== detail ? { ...current, [path]: { ...shown, detail } } : current;
    });
  }

  return {
    activeDiff, activeFormat, available, close, dirtyPaths, documents, languageOverrides, load, loadPreview,
    previewing, previews, save, saveAll, savingCount, setShownAsText, setLanguage, updateContent,
    markPreviewFailed, setPreviewDetail,
  };
}
