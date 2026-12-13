import type * as Monaco from 'monaco-editor/editor/editor.api';

/**
 * Put text the language server rewrote into the editor as one edit, so
 * Ctrl+Z takes it back, and move to `line` (zero-based) when given.
 */
export function replaceEditorText(editor: Monaco.editor.ICodeEditor, text: string, line?: number): void {
  const model = editor.getModel();
  if (!model) return;
  if (model.getValue() !== text) {
    editor.pushUndoStop();
    editor.executeEdits('srpls', [{ range: model.getFullModelRange(), text, forceMoveMarkers: true }]);
    editor.pushUndoStop();
  }
  if (line !== undefined && line >= 0) revealEditorLine(editor, line);
  editor.focus();
}

/** Put the cursor at the start of a zero-based line's text and bring it to the middle. */
export function revealEditorLine(editor: Monaco.editor.ICodeEditor, line: number): void {
  const model = editor.getModel();
  if (!model) return;
  const lineNumber = Math.min(Math.max(line + 1, 1), model.getLineCount());
  const column = model.getLineFirstNonWhitespaceColumn(lineNumber) || 1;
  editor.setPosition({ lineNumber, column });
  editor.revealLineInCenter(lineNumber);
  editor.focus();
}
