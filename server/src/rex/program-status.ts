/**
 * What the programs in a Rex terminal report about themselves with OSC 7501,
 * as the server keeps it: one record per report id.
 */
export interface RexStatusRecord {
  id?: unknown;
  state?: unknown;
  kind?: unknown;
  app?: unknown;
  effective_app?: unknown;
  title?: unknown;
  msg?: unknown;
  progress?: unknown;
  updated_at?: unknown;
}

/** The states that say what a program is doing now. Done and failed say what it did. */
const LIVE_STATES = new Set(['working', 'blocked']);
const KINDS = new Set(['permission', 'question', 'auth']);
/** What a window takes for an id and for a program's name. */
const ID_PATTERN = /^[A-Za-z0-9_.+-]{1,32}(?:\/[A-Za-z0-9_.+-]{1,32}){0,7}$/;
const APP_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/;
/** A window drops a report whose text is longer than this. */
const MAX_TITLE_BYTES = 192;
const MAX_MSG_BYTES = 2048;
const MAX_ID_CHARS = 128;
// oxlint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;

const word = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** Text without control characters, cut between characters to at most `maxBytes` of UTF-8, as base64. */
function encoded(value: unknown, maxBytes: number): string | undefined {
  const text = word(value)?.replace(CONTROLS, ' ').trim();
  if (!text) return undefined;
  let kept = '';
  let bytes = 0;
  for (const character of text) {
    bytes += Buffer.byteLength(character);
    if (bytes > maxBytes) break;
    kept += character;
  }
  return kept ? Buffer.from(kept, 'utf8').toString('base64') : undefined;
}

function report(record: RexStatusRecord): string | undefined {
  const id = word(record.id);
  // A window drops a report whose id it cannot read, so such a record is not sent.
  if (id && (id.length > MAX_ID_CHARS || !ID_PATTERN.test(id))) return undefined;
  const pairs = [`state=${record.state as string}`];
  if (id) pairs.push(`id=${id}`);
  const kind = word(record.kind);
  if (record.state === 'blocked' && kind && KINDS.has(kind)) pairs.push(`kind=${kind}`);
  const progress = record.progress;
  if (typeof progress === 'number' && Number.isInteger(progress) && progress >= 0 && progress <= 100) {
    pairs.push(`progress=${progress}`);
  }
  const app = word(record.effective_app) ?? word(record.app);
  if (app && APP_PATTERN.test(app)) pairs.push(`app=${app}`);
  const title = encoded(record.title, MAX_TITLE_BYTES);
  if (title) pairs.push(`title=${title}`);
  const msg = encoded(record.msg, MAX_MSG_BYTES);
  if (msg) pairs.push(`msg=${msg}`);
  return `\x1b]7501;${pairs.join(':')}\x1b\\`;
}

/**
 * The reports that tell a window what the programs in a terminal are doing
 * right now: those that work, and those that wait for the person. A window
 * learns of them from the terminal's output, and a window that attaches after
 * a program reported would not know of it until the program reports again.
 * These are the server's records written as the programs wrote them, oldest
 * first, to follow the screen a window is drawn.
 */
export function liveStatusReports(records: readonly RexStatusRecord[] | null | undefined): string {
  return (records ?? [])
    .filter((record) => typeof record.state === 'string' && LIVE_STATES.has(record.state))
    .sort((a, b) => (word(a.updated_at) ?? '').localeCompare(word(b.updated_at) ?? ''))
    .map(report)
    .join('');
}
