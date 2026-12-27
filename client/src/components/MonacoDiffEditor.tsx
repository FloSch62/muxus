import { useEffect, useMemo, useRef } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import Box from '@mui/material/Box';
import { useTheme } from '@mui/material/styles';
import { monaco } from '../editor/monaco-setup.js';
import { EDITOR_OPTIONS } from './MonacoTextEditor.js';
import './MonacoTextEditor.css';

/** The read-only text comparison, loaded only when Git returns text. */
export function MonacoDiffEditor({
  original,
  modified,
  language,
  label,
  inline,
  active,
}: {
  original: string;
  modified: string;
  language: string;
  label: string;
  inline: boolean;
  active: boolean;
}) {
  const { palette } = useTheme();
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
    <Box className="muxus-monaco" sx={{ height: '100%' }}>
      <div className="muxus-monaco__editor">
        <DiffEditor
          height="100%"
          original={original}
          modified={modified}
          language={language}
          theme={palette.appThemeId}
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
