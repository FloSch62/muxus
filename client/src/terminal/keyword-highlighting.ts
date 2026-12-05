import type { HostKeywordHighlightConfig, KeywordHighlightRule } from '@muxus/shared';
import type { IBufferLine, IDecoration, IDisposable, IMarker, Terminal } from '@xterm/xterm';
import { KeywordMatchRetry, keywordMatchClient, type KeywordMatchClient } from './keyword-match-client.js';
import {
  MAX_KEYWORD_DECORATIONS,
  completeKeywordLines,
  findKeywordMatches,
  groupKeywordMatches,
  isSlowKeywordPattern,
  type KeywordMatch,
  type KeywordMatcher,
} from './keyword-matching.js';

/** Resolve the effective rules for a local/ad-hoc terminal or one saved host. */
export function resolveKeywordHighlights(
  globalRules: readonly KeywordHighlightRule[],
  hostConfig?: HostKeywordHighlightConfig,
  profileRules: readonly KeywordHighlightRule[] = [],
): KeywordHighlightRule[] {
  if (!hostConfig) return [...globalRules];
  return hostConfig.inheritGlobal
    ? [...globalRules, ...profileRules, ...hostConfig.rules]
    : [...profileRules, ...hostConfig.rules];
}

interface CellSegment {
  textStart: number;
  textEnd: number;
  cellStart: number;
  cellEnd: number;
}

function lineTextAndCells(
  line: IBufferLine,
  maxColumns: number,
): { text: string; segments: CellSegment[] } {
  let text = '';
  const segments: CellSegment[] = [];
  for (let column = 0; column < Math.min(line.length, maxColumns); column++) {
    const cell = line.getCell(column);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    const textStart = text.length;
    text += chars;
    segments.push({
      textStart,
      textEnd: text.length,
      cellStart: column,
      cellEnd: column + Math.max(1, cell.getWidth()),
    });
  }
  return { text: text.trimEnd(), segments };
}

function cellsForMatch(
  segments: readonly CellSegment[],
  start: number,
  end: number,
): { x: number; width: number } | undefined {
  const first = segments.find((segment) => start < segment.textEnd);
  let last: CellSegment | undefined;
  for (const segment of segments) {
    if (segment.textStart >= end) break;
    last = segment;
  }
  if (!first || !last) return undefined;
  return { x: first.cellStart, width: last.cellEnd - first.cellStart };
}

export interface KeywordHighlighter extends IDisposable {
  setRules(rules: readonly KeywordHighlightRule[]): void;
}

/** Line texts whose matches a terminal keeps; cleared when full, like compiled patterns. */
const MAX_CACHED_LINES = 1000;

interface LineSnapshot {
  lineIndex: number;
  text: string;
}

interface LineDecorations {
  marker: IMarker;
  text: string;
  /** The match cache they came from; changed rules start a new one. */
  source: Map<string, KeywordMatch[]>;
  /** Matches decorated, which the decoration limit can cut short. */
  shown: number;
  decorations: IDecoration[];
}

function matcherFields(rule: KeywordHighlightRule): KeywordMatcher {
  return {
    keyword: rule.keyword,
    caseSensitive: rule.caseSensitive,
    wholeWord: rule.wholeWord,
    regex: rule.regex,
  };
}

/**
 * Highlight the visible viewport with tracked xterm decorations. The viewport
 * is checked as soon as xterm has parsed a write, and again on scroll, so
 * scrollback remains correct without doing O(scrollback) work for every chunk
 * of PTY output. Matches are cached per line text: a line that moves or comes
 * back is decorated at once, and only new text is matched.
 *
 * Literal keywords are matched here, synchronously. Once a rule is a regex the
 * whole set is matched by the shared worker instead, because a pattern that
 * backtracks catastrophically would otherwise freeze the UI thread; a line
 * keeps its old decorations until the worker answers, so nothing flickers.
 */
export function attachKeywordHighlighter(
  terminal: Terminal,
  initialRules: readonly KeywordHighlightRule[],
  matcher: () => KeywordMatchClient = keywordMatchClient,
): KeywordHighlighter {
  let rules = [...initialRules];
  // Matches per line text, for the active rules in `cachedRules`.
  let cache = new Map<string, KeywordMatch[]>();
  let cachedRules: KeywordHighlightRule[] = [];
  let decorated: LineDecorations[] = [];
  let disposed = false;
  let queued = false;
  // One worker request per terminal at a time; text that arrives meanwhile is
  // matched once it answers.
  let waiting = false;
  // Lines matched since the last frame. Up to a viewport of new lines a frame
  // is matched as soon as it is parsed, so that frame paints it highlighted;
  // more waits for the next frame, so a flood costs no more than matching the
  // whole viewport once a frame did.
  let matchedLines = 0;
  let frame: number | undefined;

  const clearLine = (line: LineDecorations) => {
    for (const decoration of line.decorations) decoration.dispose();
    line.marker.dispose();
  };

  const clear = () => {
    decorated.forEach(clearLine);
    decorated = [];
  };

  const visibleLines = (): LineSnapshot[] | undefined => {
    const buffer = terminal.buffer.active;
    // xterm cannot anchor decorations in the alternate buffer used by full-screen apps.
    if (buffer.type === 'alternate') return undefined;
    const lines: LineSnapshot[] = [];
    const viewportEnd = Math.min(buffer.length, buffer.viewportY + terminal.rows);
    for (let lineIndex = buffer.viewportY; lineIndex < viewportEnd; lineIndex++) {
      // The text lineTextAndCells builds, without reading each cell.
      const text = buffer.getLine(lineIndex)?.translateToString(true, 0, terminal.cols).trimEnd();
      if (text !== undefined) lines.push({ lineIndex, text });
    }
    return lines;
  };

  const remember = (texts: readonly string[], matches: readonly KeywordMatch[][]) => {
    if (cache.size + texts.length > MAX_CACHED_LINES) cache.clear();
    texts.forEach((text, index) => cache.set(text, matches[index] ?? []));
  };

  const decorateLine = (
    { lineIndex, text }: LineSnapshot,
    matches: readonly KeywordMatch[],
  ): LineDecorations | undefined => {
    const buffer = terminal.buffer.active;
    const line = buffer.getLine(lineIndex);
    if (!line) return undefined;
    const { segments } = lineTextAndCells(line, terminal.cols);
    const marker = terminal.registerMarker(lineIndex - (buffer.baseY + buffer.cursorY));
    const decorations: IDecoration[] = [];
    for (const match of matches) {
      const range = cellsForMatch(segments, match.start, match.end);
      if (!range) continue;
      const decoration = terminal.registerDecoration({
        marker,
        x: range.x,
        width: range.width,
        foregroundColor: match.rule.foreground,
        backgroundColor: match.rule.background,
        layer: 'bottom',
      });
      if (decoration) decorations.push(decoration);
    }
    return { marker, text, source: cache, shown: matches.length, decorations };
  };

  /** Decorate the viewport from the cache; a line still being matched keeps what it has. */
  const apply = (lines: readonly LineSnapshot[]) => {
    const current = new Map<number, LineDecorations>();
    for (const line of decorated) {
      if (line.marker.isDisposed || current.has(line.marker.line)) clearLine(line);
      else current.set(line.marker.line, line);
    }
    const next: LineDecorations[] = [];
    let remaining = MAX_KEYWORD_DECORATIONS;
    for (const snapshot of lines) {
      const existing = current.get(snapshot.lineIndex);
      current.delete(snapshot.lineIndex);
      const matches = cache.get(snapshot.text);
      if (!matches) {
        if (existing) {
          next.push(existing);
          remaining -= existing.shown;
        }
        continue;
      }
      const shown = matches.slice(0, Math.max(0, remaining));
      remaining -= shown.length;
      if (
        existing?.source === cache &&
        existing.text === snapshot.text &&
        existing.shown === shown.length
      ) {
        next.push(existing);
        continue;
      }
      if (existing) clearLine(existing);
      const line = shown.length > 0 ? decorateLine(snapshot, shown) : undefined;
      if (line) next.push(line);
    }
    // Whatever is left scrolled out of view.
    current.forEach(clearLine);
    decorated = next;
  };

  // Ends the frame's matching and picks up text held back for it. While the
  // worker matches, the next frame stays requested: an answer that misses the
  // frame showing the text then lands in the next one, not a frame later.
  const onFrame = () => {
    frame = undefined;
    matchedLines = 0;
    if (disposed) return;
    if (waiting) frame = requestAnimationFrame(onFrame);
    else schedule();
  };

  const request = (
    client: KeywordMatchClient,
    active: KeywordHighlightRule[],
    texts: string[],
  ) => {
    waiting = true;
    const requested = cache;
    client
      .match(active.map(matcherFields), texts)
      .then(
        (flat) => {
          if (disposed || requested !== cache) return;
          // Lines a capped rule may have cut short are asked for again.
          const complete = completeKeywordLines(flat, texts.length);
          remember(texts.slice(0, complete), groupKeywordMatches(flat, active, complete, Infinity));
        },
        (error: unknown) => {
          // A retry follows a paused slow pattern or a replaced worker; any
          // other failure means the worker is unavailable and regex rules drop.
          if (!(error instanceof KeywordMatchRetry) && client.available) {
            console.warn('Keyword highlighting failed', error);
          }
        },
      )
      .finally(() => {
        waiting = false;
        schedule();
      });
  };

  const update = () => {
    queued = false;
    if (disposed) return;
    const client = matcher();
    const active = rules.filter(
      (rule) => rule.keyword && !(rule.regex && (!client.available || isSlowKeywordPattern(rule))),
    );
    const lines = active.length > 0 ? visibleLines() : undefined;
    if (!lines) {
      clear();
      return;
    }
    if (
      active.length !== cachedRules.length ||
      active.some((rule, index) => rule !== cachedRules[index])
    ) {
      cache = new Map();
      cachedRules = active;
    }
    const unknown = [...new Set(lines.map((line) => line.text))].filter((text) => !cache.has(text));
    const fits = matchedLines === 0 || matchedLines + unknown.length <= terminal.rows;
    if (unknown.length > 0 && !waiting && fits) {
      frame ??= requestAnimationFrame(onFrame);
      matchedLines += unknown.length;
      if (!active.some((rule) => rule.regex)) {
        // Literal matching is linear, so it stays on this thread.
        remember(unknown, unknown.map((text) => findKeywordMatches(text, active)));
      } else {
        request(client, active, unknown);
      }
    }
    apply(lines);
  };

  const schedule = () => {
    if (queued || disposed) return;
    queued = true;
    // xterm paints parsed output in its next animation frame; decorations
    // registered before then are painted with it.
    queueMicrotask(update);
  };

  const writeListener = terminal.onWriteParsed(schedule);
  const scrollListener = terminal.onScroll(schedule);
  const bufferListener = terminal.buffer.onBufferChange(schedule);
  schedule();

  return {
    setRules(nextRules) {
      rules = [...nextRules];
      schedule();
    },
    dispose() {
      disposed = true;
      writeListener.dispose();
      scrollListener.dispose();
      bufferListener.dispose();
      clear();
    },
  };
}
