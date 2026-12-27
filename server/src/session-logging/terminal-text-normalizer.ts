import type { SessionLineTimestamp } from '@muxus/shared';

/**
 * Small streaming terminal-line reconciler used only for search and readable
 * transcripts. It applies the cursor/erase operations used by shells and
 * progress displays, retaining a few editable rows so prompt redraws replace
 * their earlier state instead of becoming duplicate transcript lines. The
 * original byte events remain untouched for exact export.
 */
export class TerminalTextNormalizer {
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });
  private state:
    | 'text'
    | 'escape'
    | 'escape-intermediate'
    | 'csi'
    | 'string'
    | 'string-escape' = 'text';
  private csi = '';
  private rows: Row[] = [''];
  private cursorRow = 0;
  private cursorCol = 0;
  private savedCursor: [number, number] = [0, 0];
  /** The first row goes on with a line whose start is handed on already. */
  private continuesLine = false;
  private committed = '';
  private rowTimes: (string | undefined)[] = [];
  private currentTime = '';
  private committedTimes: SessionLineTimestamp[] = [];
  private emittedTimes: SessionLineTimestamp[] = [];

  takeLineTimestamps(): SessionLineTimestamp[] {
    const timestamps = this.emittedTimes;
    this.emittedTimes = [];
    return timestamps;
  }

  constructor(private readonly editableRows = 4) {}

  write(data: Uint8Array, recordedAt = new Date().toISOString()): string {
    this.currentTime = recordedAt;
    this.process(this.decoder.decode(data, { stream: true }));
    this.commitReadyRows();
    return this.takeCommitted();
  }

  /** Flush the currently visible rows and start a fresh transcript screen. */
  drain(): string {
    this.commitAllRows();
    this.resetRows();
    return this.takeCommitted();
  }

  /** Final decoder flush plus all still-editable rows at session end. */
  finish(): string {
    this.process(this.decoder.decode());
    return this.drain();
  }

  private process(decoded: string): void {
    for (let index = 0; index < decoded.length; index += 1) {
      let code = decoded.charCodeAt(index);
      if (this.state === 'text' && isSingleCell(code)) {
        let end = index + 1;
        while (end < decoded.length && isSingleCell(decoded.charCodeAt(end))) end += 1;
        this.putRun(decoded.slice(index, end));
        index = end - 1;
        continue;
      }
      let char = decoded[index]!;
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < decoded.length) {
        const low = decoded.charCodeAt(index + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          char = decoded.slice(index, index + 2);
          code = decoded.codePointAt(index)!;
          index += 1;
        }
      }
      if (this.state === 'text') {
        if (code === 0x1b) {
          this.state = 'escape';
          continue;
        }
        if (char === '\r') {
          this.cursorCol = 0;
          continue;
        }
        if (char === '\n') {
          this.rowTimes[this.cursorRow] ??= this.currentTime;
          this.cursorRow += 1;
          this.ensureRow(this.cursorRow);
          continue;
        }
        if (char === '\b') {
          this.cursorCol = Math.max(0, this.cursorCol - 1);
          continue;
        }
        if (char === '\t') {
          this.putRun(TAB_SPACES.slice(this.cursorCol % 8));
          continue;
        }
        if (code >= 0x20 && code !== 0x7f) this.put(char);
        continue;
      }

      if (this.state === 'escape') {
        if (char === '[') {
          this.csi = '';
          this.state = 'csi';
        }
        else if (char === ']' || char === 'P' || char === '_' || char === '^') {
          this.state = 'string';
        } else if (code >= 0x20 && code <= 0x2f) {
          this.state = 'escape-intermediate';
        } else {
          this.handleEscape(char);
          this.state = 'text';
        }
        continue;
      }
      if (this.state === 'escape-intermediate') {
        if (code >= 0x30 && code <= 0x7e) this.state = 'text';
        continue;
      }
      if (this.state === 'csi') {
        if (code >= 0x40 && code <= 0x7e) {
          this.handleCsi(char);
          this.csi = '';
          this.state = 'text';
        } else if (this.csi.length < MAX_CSI_LENGTH) {
          this.csi += char;
        }
        continue;
      }
      if (this.state === 'string') {
        if (code === 0x07) this.state = 'text';
        else if (code === 0x1b) this.state = 'string-escape';
        continue;
      }
      if (this.state === 'string-escape') {
        this.state = char === '\\' ? 'text' : char === '\x1b' ? 'string-escape' : 'string';
      }
    }
  }

  /** One cell, also for a character outside the BMP that takes two code units. */
  private put(char: string): void {
    const row = this.cells(this.cursorRow);
    while (row.length < this.cursorCol) row.push(' ');
    row[this.cursorCol] = char;
    this.rowTimes[this.cursorRow] = this.currentTime;
    this.cursorCol += 1;
    if (this.cursorCol > MAX_LINE_LENGTH) this.commitLongRow();
  }

  /** Characters of one code unit each, from the cursor on. */
  private putRun(run: string): void {
    const row = this.ensureRow(this.cursorRow);
    const start = this.cursorCol;
    this.cursorCol += run.length;
    this.rowTimes[this.cursorRow] = this.currentTime;
    if (typeof row === 'string' && start >= row.length) {
      this.rows[this.cursorRow] = row + ' '.repeat(start - row.length) + run;
    } else if (typeof row === 'string' && this.cursorCol >= row.length && row.length <= MAX_CURSOR) {
      this.rows[this.cursorRow] = row.slice(0, start) + run;
    } else {
      const cells = this.cells(this.cursorRow);
      while (cells.length < start) cells.push(' ');
      for (let index = 0; index < run.length; index += 1) cells[start + index] = run[index]!;
    }
    if (this.cursorCol > MAX_LINE_LENGTH) this.commitLongRow();
  }

  private handleEscape(final: string): void {
    if (final === '7') {
      this.savedCursor = [this.cursorRow, this.cursorCol];
      return;
    }
    if (final === '8') {
      [this.cursorRow, this.cursorCol] = this.savedCursor;
      this.ensureRow(this.cursorRow);
      return;
    }
    if (final === 'D') {
      this.cursorRow += 1;
      this.ensureRow(this.cursorRow);
      return;
    }
    if (final === 'E') {
      this.cursorRow += 1;
      this.cursorCol = 0;
      this.ensureRow(this.cursorRow);
      return;
    }
    if (final === 'M') {
      this.cursorRow = Math.max(0, this.cursorRow - 1);
      this.ensureRow(this.cursorRow);
      return;
    }
    if (final === 'c') this.resetRows();
  }

  private handleCsi(final: string): void {
    // SGR and the other sequences that move nothing skip parameter parsing.
    if (!CURSOR_CSI_FINALS.has(final)) return;
    const privateMode = /^[?>]/.test(this.csi);
    const raw = this.csi.replace(/^[?>]/, '');
    const params = raw
      .split(';')
      .map((value) => (value === '' ? 0 : Number.parseInt(value, 10)))
      .map((value) => (Number.isFinite(value) ? value : 0));
    const first = Math.min(params[0] ?? 0, MAX_CURSOR);
    const amount = Math.max(1, first);

    if (privateMode && (final === 'h' || final === 'l')) return;
    switch (final) {
      case 'A':
        this.cursorRow = Math.max(0, this.cursorRow - amount);
        break;
      case 'B':
        this.cursorRow = Math.max(this.cursorRow, Math.min(this.cursorRow + amount, MAX_CURSOR));
        break;
      case 'C':
        this.cursorCol = Math.max(this.cursorCol, Math.min(this.cursorCol + amount, MAX_CURSOR));
        break;
      case 'D':
        this.cursorCol = Math.max(0, this.cursorCol - amount);
        break;
      case 'E':
        this.cursorRow = Math.max(this.cursorRow, Math.min(this.cursorRow + amount, MAX_CURSOR));
        this.cursorCol = 0;
        break;
      case 'F':
        this.cursorRow = Math.max(0, this.cursorRow - amount);
        this.cursorCol = 0;
        break;
      case 'G':
      case '`':
        this.cursorCol = Math.max(0, amount - 1);
        break;
      case 'H':
      case 'f':
        this.cursorRow = Math.max(0, Math.min(params[0] || 1, MAX_CURSOR) - 1);
        this.cursorCol = Math.max(0, Math.min(params[1] || 1, MAX_CURSOR) - 1);
        break;
      case 'd':
        this.cursorRow = Math.max(0, amount - 1);
        break;
      case 'J':
        this.eraseDisplay(first);
        break;
      case 'K':
        this.eraseLine(first);
        break;
      case 'P':
        this.rowTimes[this.cursorRow] = this.currentTime;
        this.cells(this.cursorRow).splice(this.cursorCol, amount);
        break;
      case '@': {
        this.rowTimes[this.cursorRow] = this.currentTime;
        const row = this.cells(this.cursorRow);
        const length = row.length;
        row.splice(this.cursorCol, 0, ...Array.from({ length: amount }, () => ' '));
        // Cells pushed past the right margin fall off, as on a screen.
        if (row.length > MAX_CURSOR) row.length = Math.max(MAX_CURSOR, length);
        break;
      }
      case 'X': {
        this.rowTimes[this.cursorRow] = this.currentTime;
        const row = this.cells(this.cursorRow);
        for (let index = 0; index < amount; index += 1) {
          if (this.cursorCol + index < row.length) row[this.cursorCol + index] = ' ';
        }
        break;
      }
      case 's':
        this.savedCursor = [this.cursorRow, this.cursorCol];
        break;
      case 'u':
        [this.cursorRow, this.cursorCol] = this.savedCursor;
        break;
    }
    this.ensureRow(this.cursorRow);
  }

  private eraseDisplay(mode: number): void {
    if (mode === 2 || mode === 3) {
      // A deliberate clear still belongs to searchable history, while the
      // following screen starts without stale editable prompt fragments.
      this.commitAllRows();
      this.resetRows();
      return;
    }
    if (mode === 0) {
      this.eraseLine(0);
      this.rows.splice(this.cursorRow + 1);
      this.rowTimes.splice(this.cursorRow + 1);
      return;
    }
    if (mode === 1) {
      for (let row = 0; row < this.cursorRow; row += 1) {
        this.rows[row] = '';
        this.rowTimes[row] = this.currentTime;
      }
      this.eraseLine(1);
    }
  }

  private eraseLine(mode: number): void {
    const row = this.ensureRow(this.cursorRow);
    this.rowTimes[this.cursorRow] = this.currentTime;
    if (mode === 2) {
      this.rows[this.cursorRow] = '';
      return;
    }
    if (mode === 1) {
      const cells = this.cells(this.cursorRow);
      const end = Math.min(this.cursorCol, cells.length - 1);
      for (let index = 0; index <= end; index += 1) cells[index] = ' ';
      return;
    }
    if (this.cursorCol >= row.length) return;
    if (typeof row === 'string' && row.length <= MAX_CURSOR) {
      this.rows[this.cursorRow] = row.slice(0, this.cursorCol);
    } else this.cells(this.cursorRow).splice(this.cursorCol);
  }

  private ensureRow(index: number): Row {
    while (this.rows.length <= index) this.rows.push('');
    return this.rows[index]!;
  }

  /** The row as one entry per cell, for an edit inside it. */
  private cells(index: number): string[] {
    const row = this.ensureRow(index);
    if (typeof row !== 'string') return row;
    return (this.rows[index] = row.split(''));
  }

  private commitReadyRows(): void {
    const count = Math.max(0, this.cursorRow - this.editableRows);
    for (let index = 0; index < count; index += 1) {
      this.recordLineTime(index);
      this.committed += `${lineText(this.rows[index]!)}\n`;
    }
    if (count === 0) return;
    this.rows.splice(0, count);
    this.rowTimes.splice(0, count);
    this.cursorRow -= count;
    this.savedCursor = [
      Math.max(0, this.savedCursor[0] - count),
      this.savedCursor[1],
    ];
  }

  /**
   * Hands on the start of the row at the cursor, blanks included, while the line goes on.
   * The cut is made as the text passes the limit, and at the limit: the same output is cut
   * at the same place however it is split into writes. No later edit reaches behind it.
   */
  private commitLongRow(): void {
    for (let index = 0; index < this.cursorRow; index += 1) {
      this.recordLineTime(index);
      this.committed += `${lineText(this.rows[index]!)}\n`;
    }
    this.recordLineTime(this.cursorRow);
    // Whole pieces, of which a run of text may have passed several.
    const end = Math.floor((this.cursorCol - 1) / MAX_LINE_LENGTH) * MAX_LINE_LENGTH;
    const row = this.rows[this.cursorRow]!;
    this.committed += typeof row === 'string' ? row.slice(0, end) : row.slice(0, end).join('');
    this.rows.splice(0, this.cursorRow + 1, row.slice(end));
    this.rowTimes.splice(0, this.cursorRow);
    this.cursorRow = 0;
    this.cursorCol -= end;
    this.savedCursor = [0, 0];
    this.continuesLine = true;
  }

  private commitAllRows(): void {
    let last = this.rows.length - 1;
    while (last >= 0 && lineText(this.rows[last]!) === '') last -= 1;
    if (last < 0 && this.continuesLine && this.rows.length > 1) last = 0;
    if (last < 0) return;
    for (let index = 0; index <= last; index += 1) {
      this.recordLineTime(index);
      this.committed += lineText(this.rows[index]!);
      if (index < last || last < this.rows.length - 1) this.committed += '\n';
    }
  }

  private recordLineTime(index: number): void {
    if (index === 0 && this.continuesLine) {
      this.continuesLine = false;
      return;
    }
    this.committedTimes.push({
      offset: this.committed.length,
      recordedAt: this.rowTimes[index] ?? this.currentTime,
    });
  }

  private resetRows(): void {
    this.rowTimes = [];
    this.rows = [''];
    this.cursorRow = 0;
    this.cursorCol = 0;
    this.savedCursor = [0, 0];
    this.continuesLine = false;
  }

  private takeCommitted(): string {
    const output = this.committed;
    this.committed = '';
    this.emittedTimes = this.committedTimes;
    this.committedTimes = [];
    return output;
  }
}

const CURSOR_CSI_FINALS = new Set('ABCDEFG`HfdJKP@Xsu');

/**
 * Cursor positions and counts are clamped well beyond any real screen, so a
 * corrupt or hostile sequence cannot make the reconciler allocate gigabytes.
 */
const MAX_CURSOR = 4096;
/** Longer than the parameters of any sequence that is acted on. */
const MAX_CSI_LENGTH = 256;
/**
 * A line that does not end is handed on in pieces of this length. Whole tab stops, so that
 * a tab after a cut is as wide as before it.
 */
const MAX_LINE_LENGTH = 1024 * 1024;

/**
 * A row of cells. Most output is only ever appended, so a row stays one string,
 * a cell per code unit, until something is changed inside it. Cutting a string
 * copies it, so a line longer than any screen is edited as cells as well.
 */
type Row = string | string[];

const TAB_SPACES = ' '.repeat(8);

/** Printable, and one code unit. */
function isSingleCell(code: number): boolean {
  return code >= 0x20 && code !== 0x7f && (code < 0xd800 || code > 0xdfff);
}

function lineText(row: Row): string {
  let end = row.length;
  while (end > 0 && row[end - 1] === ' ') end -= 1;
  if (typeof row === 'string') return row.slice(0, end);
  return (end === row.length ? row : row.slice(0, end)).join('');
}
