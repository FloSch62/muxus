import type * as Monaco from 'monaco-editor/editor/editor.api';
import { isSrLanguage, type SrLanguageId, type SrPosition, type SrRange } from '@muxus/shared';
import { usePrefsStore } from '../../state/prefs.js';
import { srLanguageConnection, useSrLanguageStore } from './connection.js';

/**
 * Monaco's side of srpls: every model in SR OS or SR Linux mode is mirrored
 * to the language server, and its completions, hovers, outline, folding,
 * formatting, highlighting and problems come back through the providers
 * here. All of it is skipped while the setting is off.
 */

const MARKER_OWNER = 'srpls';
/** Changes reach the server in bursts: typing a word sends the text once. */
const CHANGE_DELAY_MS = 120;
/** The token types srpls 0.1.8 declares, used until a running server names its own. */
const DEFAULT_TOKEN_TYPES = ['keyword', 'type', 'property', 'string', 'number', 'string', 'comment'];

interface LspRange {
  start: SrPosition;
  end: SrPosition;
}
interface LspTextEdit {
  range: LspRange;
  newText: string;
}
interface LspMarkup {
  kind?: string;
  value: string;
}
interface LspCompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string | LspMarkup;
  sortText?: string;
  filterText?: string;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: LspTextEdit;
}
interface LspDocumentSymbol {
  name: string;
  detail?: string;
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
  children?: LspDocumentSymbol[];
}
interface LspFoldingRange {
  startLine: number;
  endLine: number;
  kind?: string;
}

const pendingChanges = new Map<string, number>();

export function srDocumentId(model: Monaco.editor.ITextModel): string {
  return model.uri.toString();
}

function enabled(): boolean {
  return usePrefsStore.getState().srLanguageServer;
}

/** Send a model's text now, if a change is waiting: before every question about it. */
function flush(model: Monaco.editor.ITextModel): void {
  const doc = srDocumentId(model);
  const timer = pendingChanges.get(doc);
  if (timer === undefined) return;
  window.clearTimeout(timer);
  pendingChanges.delete(doc);
  srLanguageConnection.change(doc, model.getValue());
}

function toRange(monaco: typeof Monaco, range: SrRange): Monaco.IRange {
  return new monaco.Range(range.start.line + 1, range.start.character + 1, range.end.line + 1, range.end.character + 1);
}

function position(monacoPosition: Monaco.Position): SrPosition {
  return { line: monacoPosition.lineNumber - 1, character: monacoPosition.column - 1 };
}

function markdown(value: string | LspMarkup | undefined): Monaco.IMarkdownString | string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  return value.kind === 'markdown' ? { value: value.value, supportHtml: false } : value.value;
}

function completionKind(monaco: typeof Monaco, kind: number | undefined): Monaco.languages.CompletionItemKind {
  const kinds = monaco.languages.CompletionItemKind;
  // LSP's numbering, 1-based: Text, Method, Function, Constructor, Field, Variable, Class, Interface,
  // Module, Property, Unit, Value, Enum, Keyword, Snippet, Color, File, Reference, Folder,
  // EnumMember, Constant, Struct, Event, Operator, TypeParameter.
  const byLspKind = [
    kinds.Text, kinds.Method, kinds.Function, kinds.Constructor, kinds.Field, kinds.Variable, kinds.Class,
    kinds.Interface, kinds.Module, kinds.Property, kinds.Unit, kinds.Value, kinds.Enum, kinds.Keyword,
    kinds.Snippet, kinds.Color, kinds.File, kinds.Reference, kinds.Folder, kinds.EnumMember, kinds.Constant,
    kinds.Struct, kinds.Event, kinds.Operator, kinds.TypeParameter,
  ];
  return (kind && byLspKind[kind - 1]) ?? kinds.Property;
}

function symbolOf(monaco: typeof Monaco, symbol: LspDocumentSymbol): Monaco.languages.DocumentSymbol {
  return {
    name: symbol.name,
    detail: symbol.detail ?? '',
    // LSP counts symbol kinds from 1, Monaco from 0.
    kind: Math.max(0, symbol.kind - 1) as Monaco.languages.SymbolKind,
    tags: [],
    range: toRange(monaco, symbol.range),
    selectionRange: toRange(monaco, symbol.selectionRange),
    children: (symbol.children ?? []).map((child) => symbolOf(monaco, child)),
  };
}

function editorOf(monaco: typeof Monaco, model: Monaco.editor.ITextModel): Monaco.editor.ICodeEditor | undefined {
  const editors = monaco.editor.getEditors().filter((editor) => editor.getModel() === model);
  return editors.find((editor) => editor.hasTextFocus()) ?? editors[0];
}

/**
 * Enter inside a block is where the next keyword goes: suggestions open
 * there as they do in VS Code's extension. A space is a trigger character.
 */
function opensSuggestions(change: Monaco.editor.IModelContentChange): boolean {
  const text = change.text.replaceAll('\r\n', '\n');
  if (!text || text.includes('\r')) return false;
  if (change.rangeLength !== 0) return false;
  const newlines = text.split('\n').length - 1;
  return newlines === 1 && text.replace(/[\n \t]/g, '') === '';
}

let installed = false;

/** Register the providers and start following models; once per window. */
export function installSrLanguageSupport(monaco: typeof Monaco): void {
  if (installed) return;
  installed = true;

  const tokenRefresh = new monaco.Emitter<void>();
  srLanguageConnection.setListener({
    diagnostics: (doc, diagnostics) => {
      const model = monaco.editor.getModel(monaco.Uri.parse(doc));
      if (!model) return;
      monaco.editor.setModelMarkers(
        model,
        MARKER_OWNER,
        diagnostics.map((diagnostic) => ({
          ...toRange(monaco, diagnostic.range),
          message: diagnostic.message,
          source: 'srpls',
          severity:
            diagnostic.severity === 1
              ? monaco.MarkerSeverity.Error
              : diagnostic.severity === 2
                ? monaco.MarkerSeverity.Warning
                : diagnostic.severity === 4
                  ? monaco.MarkerSeverity.Hint
                  : monaco.MarkerSeverity.Info,
        })),
      );
    },
    refresh: () => tokenRefresh.fire(),
  });

  const ask = async <T,>(model: Monaco.editor.ITextModel, build: (doc: string) => Parameters<typeof srLanguageConnection.call>[0]): Promise<T | undefined> => {
    const doc = srDocumentId(model);
    if (!srLanguageConnection.isOpen(doc)) return undefined;
    flush(model);
    try {
      return await srLanguageConnection.call<T>(build(doc));
    } catch {
      return undefined;
    }
  };

  for (const language of ['sros', 'srlinux'] as const) {
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: [' ', '/', '"'],
      provideCompletionItems: async (model, monacoPosition) => {
        const result = await ask<LspCompletionItem[] | { items: LspCompletionItem[] } | null>(model, (doc) => ({
          method: 'completion',
          doc,
          position: position(monacoPosition),
        }));
        const items = Array.isArray(result) ? result : (result?.items ?? []);
        const word = model.getWordUntilPosition(monacoPosition);
        const fallbackRange = new monaco.Range(monacoPosition.lineNumber, word.startColumn, monacoPosition.lineNumber, word.endColumn);
        return {
          suggestions: items.map((item) => ({
            label: item.label,
            kind: completionKind(monaco, item.kind),
            detail: item.detail,
            documentation: markdown(item.documentation),
            sortText: item.sortText,
            filterText: item.filterText,
            insertText: item.textEdit?.newText ?? item.insertText ?? item.label,
            insertTextRules:
              item.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            range: item.textEdit ? toRange(monaco, item.textEdit.range) : fallbackRange,
          })),
        };
      },
    });

    monaco.languages.registerHoverProvider(language, {
      provideHover: async (model, monacoPosition) => {
        const result = await ask<{ contents: string | LspMarkup | Array<string | LspMarkup>; range?: LspRange } | null>(
          model,
          (doc) => ({ method: 'hover', doc, position: position(monacoPosition) }),
        );
        if (!result) return null;
        const contents = (Array.isArray(result.contents) ? result.contents : [result.contents])
          .map((content) => (typeof content === 'string' ? { value: content } : { value: content.value }))
          .filter((content) => content.value);
        if (contents.length === 0) return null;
        return { contents, ...(result.range ? { range: toRange(monaco, result.range) } : {}) };
      },
    });

    monaco.languages.registerDocumentSymbolProvider(language, {
      displayName: 'srpls',
      provideDocumentSymbols: async (model) => {
        const result = await ask<LspDocumentSymbol[] | null>(model, (doc) => ({ method: 'symbols', doc }));
        return (result ?? []).filter((symbol) => symbol.range).map((symbol) => symbolOf(monaco, symbol));
      },
    });

    monaco.languages.registerFoldingRangeProvider(language, {
      provideFoldingRanges: async (model) => {
        const result = await ask<LspFoldingRange[] | null>(model, (doc) => ({ method: 'folding', doc }));
        return (result ?? []).map((range) => ({
          start: range.startLine + 1,
          end: range.endLine + 1,
          ...(range.kind === 'comment' ? { kind: monaco.languages.FoldingRangeKind.Comment } : {}),
        }));
      },
    });

    monaco.languages.registerDocumentFormattingEditProvider(language, {
      displayName: 'srpls',
      provideDocumentFormattingEdits: async (model, options) => {
        const result = await ask<LspTextEdit[] | null>(model, (doc) => ({
          method: 'format',
          doc,
          tabSize: options.tabSize,
          insertSpaces: options.insertSpaces,
        }));
        return (result ?? []).map((edit) => ({ range: toRange(monaco, edit.range), text: edit.newText }));
      },
    });

    monaco.languages.registerDocumentSemanticTokensProvider(language, {
      onDidChange: tokenRefresh.event,
      getLegend: () => ({
        tokenTypes: useSrLanguageStore.getState().servers[language]?.tokenTypes ?? DEFAULT_TOKEN_TYPES,
        tokenModifiers: [],
      }),
      provideDocumentSemanticTokens: async (model) => {
        const result = await ask<{ data?: number[] } | null>(model, (doc) => ({ method: 'semanticTokens', doc }));
        return result?.data ? { data: Uint32Array.from(result.data) } : null;
      },
      releaseDocumentSemanticTokens: () => undefined,
    });
  }

  const follow = (model: Monaco.editor.ITextModel) => {
    const doc = srDocumentId(model);
    const sync = () => {
      const language = model.getLanguageId();
      if (isSrLanguage(language) && enabled() && !model.isDisposed()) {
        if (!srLanguageConnection.isOpen(doc)) {
          srLanguageConnection.open(doc, language as SrLanguageId, () => model.getValue());
        }
      } else if (srLanguageConnection.isOpen(doc)) {
        srLanguageConnection.close(doc);
        monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
      }
    };
    const subscriptions = [
      model.onDidChangeLanguage(sync),
      model.onDidChangeContent((event) => {
        if (!srLanguageConnection.isOpen(doc)) return;
        const waiting = pendingChanges.get(doc);
        if (waiting !== undefined) window.clearTimeout(waiting);
        pendingChanges.set(
          doc,
          window.setTimeout(() => {
            pendingChanges.delete(doc);
            if (!model.isDisposed()) srLanguageConnection.change(doc, model.getValue());
          }, CHANGE_DELAY_MS),
        );
        if (!event.isFlush && !event.isUndoing && !event.isRedoing && event.changes.length === 1 && opensSuggestions(event.changes[0]!)) {
          const editor = editorOf(monaco, model);
          if (editor?.hasTextFocus()) {
            window.setTimeout(() => editor.trigger('srpls', 'editor.action.triggerSuggest', {}), 0);
          }
        }
      }),
    ];
    model.onWillDispose(() => {
      for (const subscription of subscriptions) subscription.dispose();
      const waiting = pendingChanges.get(doc);
      if (waiting !== undefined) window.clearTimeout(waiting);
      pendingChanges.delete(doc);
      srLanguageConnection.close(doc);
    });
    sync();
    return sync;
  };

  const syncs = new Map<Monaco.editor.ITextModel, () => void>();
  for (const model of monaco.editor.getModels()) syncs.set(model, follow(model));
  monaco.editor.onDidCreateModel((model) => syncs.set(model, follow(model)));
  monaco.editor.onWillDisposeModel((model) => syncs.delete(model));

  // The setting applies at once to every file already open.
  let wasEnabled = enabled();
  usePrefsStore.subscribe((state) => {
    if (state.srLanguageServer === wasEnabled) return;
    wasEnabled = state.srLanguageServer;
    for (const sync of syncs.values()) sync();
  });
}
