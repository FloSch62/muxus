import type { IDisposable, ILink, Terminal } from '@xterm/xterm';
import { wslWindowsPath } from '@muxus/shared';
import type { EditorPosition } from '../editor-tabs.js';
import type { TerminalFileLinkActivation } from '../state/prefs.js';
import { wslPath } from './drop-paths.js';
import { terminalLinkActivationMatches } from './file-link-activation.js';

const MAX_LOGICAL_LINE_LENGTH = 4_096;
const SHELL_TOKEN_BOUNDARY = /\s/;
const WRAPPER_PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
const TRAILING_PUNCTUATION = new Set([',', ';', '!', '?', '.']);
const UNSAFE_PATH_CHARACTERS = new Set(['*', '?', '[', ']', '{', '}', '<', '>', '|']);
// OCI image names overlap heavily with relative paths. Requiring a tag or
// digest keeps ordinary paths clickable while excluding the form users most
// commonly see in containerlab and Compose files.
const CONTAINER_IMAGE_REFERENCE =
  /^(?:(?:localhost|[a-z\d](?:[a-z\d.-]*[a-z\d])?)(?::\d+)?\/)?(?:[a-z\d._-]+\/)+[a-z\d._-]+(?::[a-z\d_][a-z\d._-]{0,127}|@sha256:[a-f\d]{32,})$/i;
const CONVENTIONAL_FILENAMES = new Set([
  'brewfile',
  'cmakelists.txt',
  'compose.yaml',
  'compose.yml',
  'containerfile',
  'dockerfile',
  'gemfile',
  'justfile',
  'license',
  'makefile',
  'procfile',
  'rakefile',
  'readme',
  'vagrantfile',
]);

export interface TerminalFileTarget {
  /** Decoded path passed to the remote-path resolver. */
  path: string;
  position?: EditorPosition;
}

export interface TerminalFileLinkCandidate extends TerminalFileTarget {
  /** UTF-16 offsets into the logical terminal line. */
  start: number;
  end: number;
  /** Includes an optional line and column in the clickable area. */
  locationEnd?: number;
}

function escapedAt(value: string, index: number): boolean {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === '\\'; cursor--) slashes++;
  return slashes % 2 === 1;
}

function decodeShellEscapes(value: string): string {
  // Backslashes are separators rather than shell escapes in native Windows
  // absolute paths. Preserve them so the local-file resolver receives the
  // path that was displayed in the terminal.
  if (windowsAbsolutePathRoot(value)) return value;
  return value.replace(/\\(.)/gs, '$1');
}

function windowsAbsolutePathRoot(
  value: string,
): { root: string; remainder: string } | undefined {
  const normalized = value.replaceAll('/', '\\');
  const drive = normalized.match(/^([a-z]:)\\(.*)$/i);
  if (drive) return { root: `${drive[1]}\\`, remainder: drive[2] ?? '' };

  const unc = normalized.match(/^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/);
  if (!unc?.[1] || !unc[2]) return undefined;
  return { root: `\\\\${unc[1]}\\${unc[2]}`, remainder: unc[3] ?? '' };
}

function containsUnsafePathCharacter(value: string): boolean {
  for (const character of value) {
    if (UNSAFE_PATH_CHARACTERS.has(character)) return true;
  }
  return false;
}

function safePathValue(value: string): boolean {
  if (
    !value ||
    value.length > 4_096 ||
    value === '.' ||
    value === '..' ||
    value === '/' ||
    value.includes('\0') ||
    value.includes('\r') ||
    value.includes('\n') ||
    containsUnsafePathCharacter(value) ||
    /^[a-z][a-z\d+.-]*:\/\//i.test(value)
  ) {
    return false;
  }
  return true;
}

function looksLikeContainerImageReference(value: string): boolean {
  if (CONTAINER_IMAGE_REFERENCE.test(value)) return true;

  // A registry-qualified image is still an image when the implicit `latest`
  // tag is omitted. Restrict this form to an unmistakable registry host so a
  // normal `directory/file` path remains clickable.
  const slash = value.indexOf('/');
  if (slash <= 0) return false;
  const registry = value.slice(0, slash).toLocaleLowerCase();
  const registryParts = registry.match(/^([a-z\d](?:[a-z\d.-]*[a-z\d])?)(?::\d+)?$/i);
  if (
    !registryParts?.[1] ||
    (registryParts[1] !== 'localhost' &&
      !registryParts[1].includes('.') &&
      !/:\d+$/.test(registry))
  ) {
    return false;
  }
  return /^(?:[a-z\d._-]+\/)*[a-z\d._-]+$/i.test(value.slice(slash + 1));
}

function looksLikePath(value: string): boolean {
  if (
    !safePathValue(value) ||
    looksLikeContainerImageReference(value) ||
    /^v?\d+(?:\.\d+){1,3}(?:[-+][\w.-]+)?$/i.test(value)
  ) {
    return false;
  }
  if (
    windowsAbsolutePathRoot(value) ||
    /^(?:\/|\.\.?\/|~\/)/.test(value) ||
    value.includes('/')
  ) {
    return true;
  }
  const lower = value.toLocaleLowerCase();
  if (CONVENTIONAL_FILENAMES.has(lower)) return true;
  if (value.startsWith('.') && value.length > 1) return true;
  return /\.[a-z\d][a-z\d+_-]{0,15}$/i.test(value);
}

/** Keep the location out of the filename, including in file: URI fragments. */
function fileLocation(value: string): TerminalFileTarget {
  const match =
    /:(\d+)(?::(\d+))?:?$/.exec(value) ??
    /#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/.exec(value) ??
    /\((\d+)(?:,(\d+))?\)$/.exec(value);
  if (!match) return { path: value };
  const lineNumber = Number(match[1]);
  const column = Number(match[2] ?? 1);
  const path = value.slice(0, match.index);
  return Number.isSafeInteger(lineNumber) && lineNumber > 0 && Number.isSafeInteger(column) && column > 0
    ? { path, position: { lineNumber, column } }
    : { path };
}

/** Resolve file links on the session's own host. Reject other schemes and network shares. */
export function terminalFileTarget(uri: string): TerminalFileTarget | undefined {
  if (uri.length > MAX_LOGICAL_LINE_LENGTH) return undefined;
  const { path: raw, position } = fileLocation(uri);
  let path = raw;
  if (/^file:/i.test(raw)) {
    if (!/^file:\/\/(?:localhost)?\/(?!\/)/i.test(raw) || /[?#\\]/.test(raw)) return undefined;
    path = raw.replace(/^file:\/\/(?:localhost)?/i, '');
  } else if (
    !/^(?:\/(?!\/)|\.{1,2}\/|~\/|[a-z]:[\\/])/i.test(raw) &&
    (raw.includes(':') || !looksLikePath(raw))
  ) {
    return undefined;
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    return undefined;
  }
  // oxlint-disable-next-line no-control-regex
  if (/^[\\/]{2}|[\x00-\x1f\x7f-\x9f]/.test(path) || !safePathValue(path)) return undefined;
  path = path.replace(/^\/([a-z]:\/)/i, '$1');
  return { path, position };
}

function candidateFromRange(
  line: string,
  initialStart: number,
  initialEnd: number,
): TerminalFileLinkCandidate | undefined {
  let start = initialStart;
  let end = initialEnd;
  const closingWrappers: string[] = [];
  while (start < end && WRAPPER_PAIRS[line[start]!]) {
    closingWrappers.push(WRAPPER_PAIRS[line[start]!]!);
    start++;
  }
  while (end > start && TRAILING_PUNCTUATION.has(line[end - 1]!)) end--;
  while (closingWrappers.length > 0 && line[end - 1] === closingWrappers.pop()) end--;
  if (start >= end) return undefined;

  const displayed = line.slice(start, end);
  if (/^file:/i.test(displayed)) {
    const target = terminalFileTarget(displayed);
    return target && { ...target, start, end };
  }
  // Diagnostics can run directly after the location, as in main.ts:2:7:error.
  const reference = displayed.replace(/(:\d+(?::\d+)?):(?:\D.*)?$/, '$1');
  const location = fileLocation(reference);
  const name = location.path.replace(/:$/, '');
  const path = decodeShellEscapes(name);
  // A numeric image tag can look like a line number. An extension or a
  // conventional filename distinguishes src/main.ts:42 from team/image:42.
  if (
    looksLikeContainerImageReference(displayed) &&
    !(location.position && looksLikePath(path.slice(path.lastIndexOf('/') + 1)))
  ) return undefined;
  if (!looksLikePath(path)) return undefined;
  return {
    path,
    start,
    end: start + name.length,
    ...(location.position && { position: location.position, locationEnd: start + reference.length }),
  };
}

/**
 * Recognize the date/time fields in GNU/BSD `ls -l` output and treat what
 * follows as authoritative. This keeps extensionless files clickable without
 * mistaking values such as the `3.8K` size column for filenames; finding the
 * date also tolerates SELinux contexts and device major/minor columns.
 */
function longListingFileCandidate(line: string): TerminalFileLinkCandidate[] | undefined {
  const fields = Array.from(line.matchAll(/\S+/g));
  const mode = fields[0]?.[0];
  if (!mode || !/^[bcdlps-][rwxStTs-]{9}[.@+]?$/u.test(mode)) return undefined;
  if (!mode.startsWith('-')) return [];

  let filenameField = -1;
  for (let index = 2; index < fields.length - 1; index++) {
    const value = fields[index]![0];
    const previous = fields[index - 1]![0];
    const monthDayTime = /^\d{1,2}$/u.test(previous) && /^(?:\d{1,2}:\d{2}(?::\d{2})?|\d{4})$/u.test(value);
    const isoTime = /^\d{4}-\d{2}-\d{2}$/u.test(previous) && /^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/u.test(value);
    if (!monthDayTime && !isoTime) continue;
    filenameField = index + 1;
    if (/^[+-]\d{4}$/u.test(fields[filenameField]?.[0] ?? '')) filenameField++;
    break;
  }
  if (filenameField < 0 || filenameField >= fields.length) return [];

  let start = fields[filenameField]!.index!;
  let end = line.length;
  while (end > start && /\s/u.test(line[end - 1]!)) end--;
  const quote = line[start];
  if ((quote === "'" || quote === '"') && line[end - 1] === quote) {
    start++;
    end--;
  }
  if (start >= end) return [];

  const path = decodeShellEscapes(line.slice(start, end));
  return safePathValue(path) ? [{ path, start, end }] : [];
}

/** Find path-shaped tokens without turning ordinary terminal prose into links. */
export function terminalFileLinkCandidates(line: string): TerminalFileLinkCandidate[] {
  const longListing = longListingFileCandidate(line);
  if (longListing) return longListing;

  const candidates: TerminalFileLinkCandidate[] = [];
  let cursor = 0;
  while (cursor < line.length) {
    while (cursor < line.length && SHELL_TOKEN_BOUNDARY.test(line[cursor]!)) cursor++;
    if (cursor >= line.length) break;

    const tokenStart = cursor;
    // A transcript or a log may preserve the literal Markdown. Link the
    // visible destination and leave any web URL to the web link provider.
    if (line[cursor] === '[' || line.startsWith('![', cursor)) {
      const markdown = /^!?\[[^\]]*\]\(([^)]+)\)/.exec(line.slice(cursor));
      if (markdown) {
        cursor += markdown[0].length;
        const target = terminalFileTarget(markdown[1]!);
        const end = cursor - 1;
        if (target) candidates.push({ ...target, start: end - markdown[1]!.length, end });
        continue;
      }
    }

    const quote = /['"\x60]/.test(line[cursor]!) ? line[cursor] : undefined;
    if (quote) {
      cursor++;
      const contentStart = cursor;
      while (cursor < line.length && (line[cursor] !== quote || escapedAt(line, cursor))) cursor++;
      const candidate = candidateFromRange(line, contentStart, cursor);
      if (candidate) candidates.push(candidate);
      while (cursor < line.length && !SHELL_TOKEN_BOUNDARY.test(line[cursor]!)) cursor++;
      continue;
    }

    // TUIs often print "label (/path with spaces/file.ts:42)." with the
    // path already decoded. Only join words inside an explicit path wrapper.
    if (line[cursor] === '(' && /^(?:\/|\.{1,2}\/|~\/|[a-z]:[\\/])/i.test(line.slice(cursor + 1))) {
      const close = line.indexOf(')', cursor + 1);
      if (close !== -1) cursor = close + 1;
    }
    while (cursor < line.length) {
      if (SHELL_TOKEN_BOUNDARY.test(line[cursor]!) && !escapedAt(line, cursor)) break;
      cursor++;
    }
    const candidate = candidateFromRange(line, tokenStart, cursor);
    if (candidate) candidates.push(candidate);
  }
  return candidates;
}

function normalizeAbsolutePath(value: string): string {
  const segments: string[] = [];
  for (const segment of value.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join('/')}`;
}

function normalizeWindowsAbsolutePath(value: string): string | undefined {
  const parsed = windowsAbsolutePathRoot(value);
  if (!parsed) return undefined;
  const segments: string[] = [];
  for (const segment of parsed.remainder.split('\\')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  if (segments.length === 0) return parsed.root;
  return `${parsed.root}${parsed.root.endsWith('\\') ? '' : '\\'}${segments.join('\\')}`;
}

/** Resolve a terminal path before handing it to the local editor or SFTP. */
export function resolveTerminalFilePath(
  candidate: string,
  cwd?: string,
  home?: string,
  source: 'posix' | 'local' = 'posix',
): string | undefined {
  if (
    !candidate ||
    candidate.includes('\0') ||
    candidate.includes('\r') ||
    candidate.includes('\n')
  ) {
    return undefined;
  }
  if (candidate === '~' || candidate.startsWith('~/')) {
    if (source === 'local' && home && windowsAbsolutePathRoot(home)) {
      return normalizeWindowsAbsolutePath(`${home}\\${candidate.slice(2)}`);
    }
    if (!home?.startsWith('/')) return undefined;
    return normalizeAbsolutePath(`${home}/${candidate.slice(2)}`);
  }
  if (candidate.startsWith('~')) return undefined;
  if (windowsAbsolutePathRoot(candidate)) {
    return source === 'local' ? normalizeWindowsAbsolutePath(candidate) : undefined;
  }
  if (candidate.startsWith('/')) return normalizeAbsolutePath(candidate);
  if (source === 'local' && cwd && windowsAbsolutePathRoot(cwd)) {
    return normalizeWindowsAbsolutePath(`${cwd}\\${candidate}`);
  }
  if (!cwd?.startsWith('/')) return undefined;
  return normalizeAbsolutePath(`${cwd}/${candidate}`);
}

/**
 * The Windows path of a file a program in a WSL distribution names. `cwd` is
 * the Windows path of the folder its shell is in.
 */
export function wslTerminalFilePath(
  candidate: string,
  cwd: string | undefined,
  { distribution, home }: { distribution: string; home: string },
): string | undefined {
  if (windowsAbsolutePathRoot(candidate)) {
    return resolveTerminalFilePath(candidate, undefined, undefined, 'local');
  }
  const file = resolveTerminalFilePath(candidate, cwd && wslPath(cwd, distribution), home);
  return file && wslWindowsPath(file, distribution);
}

export function logicalLineAt(term: Terminal, bufferLineNumber: number): { text: string; startLine: number } | undefined {
  const buffer = term.buffer.active;
  let startLine = bufferLineNumber - 1;
  let line = buffer.getLine(startLine);
  if (!line) return undefined;

  let scanned = 0;
  while (line.isWrapped && scanned < MAX_LOGICAL_LINE_LENGTH) {
    const previous = buffer.getLine(startLine - 1);
    if (!previous) break;
    scanned += previous.length;
    startLine--;
    line = previous;
  }

  const parts: string[] = [];
  let lineIndex = startLine;
  scanned = 0;
  do {
    const content = line.translateToString(true, 0, line.length);
    parts.push(content);
    scanned += line.length;
    lineIndex++;
    line = buffer.getLine(lineIndex)!;
  } while (line?.isWrapped && scanned < MAX_LOGICAL_LINE_LENGTH);

  return { text: parts.join(''), startLine };
}

/** Map a UTF-16 string offset back to xterm's zero-based buffer coordinates. */
export function bufferPosition(
  term: Terminal,
  initialLine: number,
  stringOffset: number,
): [number, number] | undefined {
  const buffer = term.buffer.active;
  const cell = buffer.getNullCell();
  let lineIndex = initialLine;
  let column = 0;
  let remaining = stringOffset;
  while (remaining > 0) {
    const line = buffer.getLine(lineIndex);
    if (!line) return undefined;
    for (let index = column; index < line.length; index++) {
      line.getCell(index, cell);
      const chars = cell.getChars();
      if (cell.getWidth()) {
        remaining -= chars.length || 1;
        // A wide character split at the right edge is represented by a blank
        // cell followed by its width-two cell on the wrapped line.
        if (index === line.length - 1 && chars === '') {
          const next = buffer.getLine(lineIndex + 1);
          if (next?.isWrapped) {
            next.getCell(0, cell);
            if (cell.getWidth() === 2) remaining++;
          }
        }
      }
      if (remaining < 0) return [lineIndex, index];
    }
    lineIndex++;
    column = 0;
  }
  return [lineIndex, column];
}

interface MappedTerminalFileLink {
  candidate: TerminalFileLinkCandidate;
  range: ILink['range'];
  text: string;
}

function mappedFileLinks(term: Terminal, bufferLineNumber: number): MappedTerminalFileLink[] {
  const logicalLine = logicalLineAt(term, bufferLineNumber);
  if (!logicalLine) return [];

  const links: MappedTerminalFileLink[] = [];
  for (const candidate of terminalFileLinkCandidates(logicalLine.text)) {
    const start = bufferPosition(term, logicalLine.startLine, candidate.start);
    // xterm link ranges are inclusive and 1-based. Mapping the candidate's
    // exclusive end offset can roll over to column zero on the next row when
    // the path ends in the last cell, so map its final character instead.
    const last = candidate.locationEnd ?? candidate.end;
    const end = bufferPosition(term, logicalLine.startLine, last - 1);
    if (!start || !end) continue;
    // A mouse-driven application may show only an underlined filename for a
    // different, hidden destination. Let it handle that label itself.
    if (
      term.modes.mouseTrackingMode !== 'none' &&
      term.buffer.active.getLine(start[0])?.getCell(start[1])?.isUnderline()
    ) continue;
    links.push({
      candidate,
      range: {
        start: { x: start[1] + 1, y: start[0] + 1 },
        end: { x: end[1] + 1, y: end[0] + 1 },
      },
      text: logicalLine.text.slice(candidate.start, last),
    });
  }
  return links;
}

type OpenFile = (candidate: string, position?: EditorPosition) => void | Promise<void>;

/** Apply the same gesture and selection rules to explicit and detected file links. */
export function activateTerminalFileLink(
  term: Terminal,
  event: MouseEvent,
  target: TerminalFileTarget,
  onOpen: OpenFile,
  activation: TerminalFileLinkActivation,
): void {
  if (!terminalLinkActivationMatches(event, activation)) return;
  event.preventDefault();
  event.stopPropagation();
  term.clearSelection();
  if (target.position) void onOpen(target.path, target.position);
  else void onOpen(target.path);
}

/** Register file links while leaving non-activating clicks available for terminal selection. */
export function attachTerminalFileLinks(
  term: Terminal,
  onOpen: OpenFile,
  activation: TerminalFileLinkActivation | (() => TerminalFileLinkActivation) = 'direct',
  enabled: boolean | (() => boolean) = true,
  callbacks: Pick<ILink, 'hover' | 'leave'> = {},
): IDisposable {
  return term.registerLinkProvider({
    provideLinks: (bufferLineNumber, callback) => {
      const currentEnabled = typeof enabled === 'function' ? enabled() : enabled;
      if (!currentEnabled) {
        callback(undefined);
        return;
      }
      const links = mappedFileLinks(term, bufferLineNumber).map(({ candidate, range, text }) => {
        const link: ILink = {
          ...callbacks,
          range,
          text,
          // xterm applies these only while the link is hovered and removes
          // them on leave, matching a normal browser-link affordance.
          decorations: { pointerCursor: true, underline: true },
          activate: (event) => {
            const currentActivation =
              typeof activation === 'function' ? activation() : activation;
            if (typeof enabled === 'function' && !enabled()) return;
            activateTerminalFileLink(term, event, candidate, onOpen, currentActivation);
          },
        };
        return link;
      });
      callback(links.length > 0 ? links : undefined);
    },
  });
}
