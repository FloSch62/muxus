import { useEffect, useMemo, useRef } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import { useQueries } from '@tanstack/react-query';
import type { SourceControlFileResponse } from '@muxus/shared';
import { fetchSourceControlFile } from '../api/source-control.js';
import { languageForPath } from '../editor/language-detection.js';
import { monaco } from '../editor/monaco-setup.js';
import { diffTabFile, type DiffSide, type DiffTab } from '../source-control.js';
import { EDITOR_OPTIONS } from './MonacoTextEditor.js';
import './MonacoTextEditor.css';

function sideText(response: SourceControlFileResponse | undefined): string {
  return response?.status === 'ok' ? response.text : '';
}

/** Why a side cannot be shown as text, or undefined when it can. */
function sideProblem(response: SourceControlFileResponse | undefined, label: string): string | undefined {
  if (response?.status === 'binary') return `${label} is a binary file.`;
  if (response?.status === 'too-large') {
    return `${label} is ${(response.bytes / 1024 / 1024).toFixed(1)} MiB, larger than can be compared.`;
  }
  return undefined;
}

/**
 * A changed file's two versions in the session's editor, read from the
 * repository on the host it is on: the editor's own Monaco, as VS Code opens
 * a change, read-only.
 */
export function GitDiffView({
  diff,
  inline,
  dark,
  active,
}: {
  diff: DiffTab;
  inline: boolean;
  dark: boolean;
  /** In front of the focused pane, so it takes focus. */
  active: boolean;
}) {
  const { target, root, request } = diff;
  const sides: (DiffSide | undefined)[] = [request.original, request.modified];
  const results = useQueries({
    queries: sides.map((side) => ({
      queryKey: ['source-control-file', target, root, side?.path, side?.version],
      queryFn: () =>
        side
          ? fetchSourceControlFile(target, root, side.path, side.version)
          : Promise.resolve<SourceControlFileResponse>({ status: 'missing' }),
      // A working tree file and the index change under the view; commits never do.
      staleTime:
        side?.version.kind === 'worktree' || (side?.version.kind === 'rev' && side.version.rev === '')
          ? 0
          : Infinity,
      retry: false,
    })),
  });
  const [original, modified] = results;
  const loading = results.some((result) => result.isPending);
  const error = results.find((result) => result.error)?.error;
  const problems = [
    sideProblem(original?.data, request.original?.label ?? 'The original'),
    sideProblem(modified?.data, request.modified?.label ?? 'The changed file'),
  ].filter((problem) => !!problem);
  const file = diffTabFile(diff);
  const language = languageForPath(file, sideText(modified?.data));

  if (loading) {
    return (
      <Stack sx={{ height: '100%', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress size={22} />
      </Stack>
    );
  }
  if (error || problems.length > 0) {
    return (
      <Stack spacing={1} sx={{ p: 2 }}>
        {error ? <Alert severity="error">{error instanceof Error ? error.message : String(error)}</Alert> : null}
        {problems.map((problem) => (
          <Alert key={problem} severity="info">
            {problem}
          </Alert>
        ))}
      </Stack>
    );
  }
  return (
    <DiffPane
      original={sideText(original?.data)}
      modified={sideText(modified?.data)}
      language={language}
      label={request.title}
      inline={inline}
      dark={dark}
      active={active}
    />
  );
}

function DiffPane({
  original,
  modified,
  language,
  label,
  inline,
  dark,
  active,
}: {
  original: string;
  modified: string;
  language: string;
  label: string;
  inline: boolean;
  dark: boolean;
  active: boolean;
}) {
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  // The wrapper disposes its models before the diff widget lets go of them,
  // which Monaco reports as an error. Detach first, then dispose them here.
  useEffect(
    () => () => {
      const editor = editorRef.current;
      if (!editor) return;
      const model = editor.getModel();
      editor.setModel(null);
      model?.original.dispose();
      model?.modified.dispose();
    },
    [],
  );
  useEffect(() => {
    if (active) editorRef.current?.getModifiedEditor().focus();
  }, [active]);

  const options = useMemo<monaco.editor.IDiffEditorConstructionOptions>(
    () => ({
      ...EDITOR_OPTIONS,
      ariaLabel: `Changes in ${label}`,
      readOnly: true,
      domReadOnly: true,
      originalEditable: false,
      renderSideBySide: !inline,
      useInlineViewWhenSpaceIsLimited: true,
      renderSideBySideInlineBreakpoint: 700,
      hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 5, revealLineCount: 20 },
      glyphMargin: false,
      // The gutter marks the changes. The overview ruler's slider fills the edge
      // grey for any file that fits the view, and a minimap would only crowd it.
      renderOverviewRuler: false,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
    }),
    [inline, label],
  );

  return (
    <Box className="muxus-monaco" data-theme={dark ? 'dark' : 'light'} sx={{ height: '100%' }}>
      <div className="muxus-monaco__editor">
        <DiffEditor
          height="100%"
          original={original}
          modified={modified}
          language={language}
          theme={dark ? 'vs-dark' : 'light'}
          loading=""
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          options={options}
          onMount={(editor) => {
            editorRef.current = editor;
            if (active) editor.getModifiedEditor().focus();
          }}
        />
      </div>
    </Box>
  );
}
