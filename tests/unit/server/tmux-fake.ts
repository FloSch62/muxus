import { Duplex, PassThrough } from 'node:stream';
import type { Probe, ProbeResult, ProbeRunner } from '../../../server/src/environments/probe-runner.js';

/**
 * A tmux small enough to read in one sitting: sessions of windows of panes,
 * the command line Muxus lists and acts with, and control clients that answer
 * commands in blocks and send notifications, as `tmux -C` does.
 */

export interface FakePane {
  /** tmux's own id, such as `%0`. */
  id: string;
  cols: number;
  rows: number;
  /** The lines its screen shows. */
  screen: string[];
  command?: string;
  title?: string;
  cwd?: string;
  dead?: boolean;
  /** The screen of a full-screen program, while one has it. */
  alternate?: string[];
  cursor?: { x: number; y: number };
  /** `pane_program_state`, where a program reports one. */
  state?: string;
}

export interface FakeWindow {
  id: string;
  name: string;
  /** Named by a person: tmux no longer renames it after its program. */
  named?: boolean;
  /** Its panes are one above the other; side by side otherwise. */
  stacked?: boolean;
  panes: FakePane[];
}

export interface FakeSession {
  id: string;
  name: string;
  windows: FakeWindow[];
  startKey?: string;
}

const ran = (stdout: string, exitCode = 0, stderr = ''): ProbeResult => ({ status: 'ran', exitCode, stdout, stderr });

/** A line of tmux's command parser apart again: its commands, each a list of words. */
export function tmuxWords(line: string): string[][] {
  const commands: string[][] = [[]];
  let at = 0;
  while (at < line.length) {
    if (line[at] === ' ') {
      at += 1;
      continue;
    }
    let word = '';
    let quoted = false;
    while (at < line.length && line[at] !== ' ') {
      if (line[at] === "'") {
        const end = line.indexOf("'", at + 1);
        word += line.slice(at + 1, end);
        at = end + 1;
        quoted = true;
      } else if (line[at] === '\\') {
        word += line[at + 1] ?? '';
        at += 2;
      } else {
        word += line[at];
        at += 1;
      }
    }
    if (word === ';' && !quoted) commands.push([]);
    else commands.at(-1)!.push(word);
  }
  return commands;
}

/** What a pane prints, the way a notification carries it. */
function escapeOutput(data: Buffer): string {
  let out = '';
  for (const byte of data) {
    out += byte < 0x20 || byte === 0x5c ? `\\${byte.toString(8).padStart(3, '0')}` : String.fromCharCode(byte);
  }
  return out;
}

class Refused extends Error {}

export class FakeTmuxClient {
  readonly stream: Duplex;
  private readonly toClient = new PassThrough();
  private readonly fromClient = new PassThrough();
  private pending = '';
  private number = 0;
  /** The client detached or its stream was ended. */
  gone = false;
  /** What the client asked to be told of in every pane, by the name it gave it: the format. */
  readonly watched = new Map<string, string>();
  /** What it was last told, by name and pane. */
  readonly told = new Map<string, string>();

  constructor(
    private readonly tmux: FakeTmux,
    readonly session: FakeSession | undefined,
  ) {
    const fromClient = this.fromClient;
    // What the client writes is read here, and what is written here the client reads.
    this.stream = Duplex.from({ readable: this.toClient, writable: fromClient });
    fromClient.on('data', (chunk: Buffer) => this.read(chunk.toString('utf8')));
    fromClient.once('end', () => this.leave());
    // The block that answers the command the client was started with.
    queueMicrotask(() => {
      if (session) this.block([]);
      else this.block(["can't find session: gone"], true);
    });
  }

  private line(text: string): void {
    if (!this.toClient.destroyed && !this.toClient.writableEnded) this.toClient.push(`${text}\n`);
  }

  private block(lines: readonly string[], failed = false, own = true): void {
    this.number += 1;
    const guard = `1796800000 ${this.number} ${own ? 1 : 0}`;
    this.line(`%begin ${guard}`);
    for (const line of lines) this.line(line);
    this.line(`${failed ? '%error' : '%end'} ${guard}`);
  }

  private read(text: string): void {
    this.pending += text;
    for (;;) {
      const end = this.pending.indexOf('\n');
      if (end < 0) return;
      const line = this.pending.slice(0, end);
      this.pending = this.pending.slice(end + 1);
      if (line === '') {
        this.leave();
        return;
      }
      this.tmux.lines.push(line);
      for (const words of tmuxWords(line)) {
        try {
          this.block(this.tmux.command(words, this));
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          this.block([error.message], true);
          // tmux does not run what follows a command that failed.
          break;
        }
      }
    }
  }

  private leave(): void {
    if (this.gone) return;
    this.gone = true;
    this.tmux.clients.splice(this.tmux.clients.indexOf(this), 1);
    this.toClient.push(null);
  }

  /** A pane printed something. */
  output(pane: string, text: string | Buffer): void {
    this.line(`%output ${pane} ${escapeOutput(typeof text === 'string' ? Buffer.from(text) : text)}`);
  }

  notify(line: string): void {
    this.line(line);
  }

  /** A block for a command another client ran: nothing this one asked for. */
  foreign(lines: readonly string[]): void {
    this.block(lines, false, false);
  }

  /** tmux ends the client, saying why where it has a reason. */
  exit(reason?: string): void {
    this.line(reason ? `%exit ${reason}` : '%exit');
    this.leave();
  }

  /** The stream breaks off without a word. */
  drop(): void {
    this.gone = true;
    this.tmux.clients.splice(this.tmux.clients.indexOf(this), 1);
    this.toClient.destroy();
  }
}

export class FakeTmux {
  version = 'tmux 3.4';
  /** The second its server started. */
  stamp = '1796800000';
  installed = true;
  sessions: FakeSession[] = [];
  /** Whether a window follows the size a control client asks for; false while another client decides. */
  follows = true;
  /** Commands that are refused, by their first word, with what tmux says. */
  refused = new Map<string, string>();
  readonly clients: FakeTmuxClient[] = [];
  /** How many control clients were started. */
  opened = 0;
  /** Every line a control client sent. */
  readonly lines: string[] = [];
  /** What was typed into panes. */
  readonly keys: Array<{ pane: string; bytes: Buffer }> = [];
  /** The command lines run on the host, as their words after `tmux`. */
  readonly ran: string[][] = [];
  /** How often each probe was run. */
  readonly probes = new Map<string, number>();
  private next = { session: 0, window: 0, pane: 0 };

  addSession(name: string, windows: Array<Array<Partial<FakePane>>> = [[{}]]): FakeSession {
    const session: FakeSession = { id: `$${this.next.session++}`, name, windows: [] };
    for (const panes of windows) this.addWindow(session, panes);
    this.sessions.push(session);
    return session;
  }

  addWindow(session: FakeSession, panes: Array<Partial<FakePane>> = [{}]): FakeWindow {
    const window: FakeWindow = {
      id: `@${this.next.window++}`,
      name: 'bash',
      panes: panes.map((pane) => ({
        id: `%${this.next.pane++}`,
        cols: 80,
        rows: 24,
        screen: ['$ '],
        command: 'bash',
        cwd: '/home/alice',
        ...pane,
      })),
    };
    session.windows.push(window);
    return window;
  }

  private find(own: string): { session: FakeSession; window?: FakeWindow; pane?: FakePane } | undefined {
    for (const session of this.sessions) {
      if (session.id === own || session.name === own) return { session };
      for (const window of session.windows) {
        if (window.id === own) return { session, window };
        const pane = window.panes.find((entry) => entry.id === own);
        if (pane) return { session, window, pane };
      }
    }
    return undefined;
  }

  /** A window's layout the way tmux writes it: its panes side by side, or one above the other. */
  layout(window: FakeWindow): string {
    if (window.stacked && window.panes.length > 1) {
      const width = Math.max(...window.panes.map((pane) => pane.cols));
      const height = window.panes.reduce((sum, pane) => sum + pane.rows, 0) + window.panes.length - 1;
      let top = 0;
      const stack = window.panes.map((pane) => {
        const box = `${width}x${pane.rows},0,${top},${pane.id.slice(1)}`;
        top += pane.rows + 1;
        return box;
      });
      return `c1a2,${width}x${height},0,0[${stack.join(',')}]`;
    }
    const rows = Math.max(...window.panes.map((pane) => pane.rows));
    const cols = window.panes.reduce((sum, pane) => sum + pane.cols, 0) + window.panes.length - 1;
    if (window.panes.length === 1) return `c1a2,${cols}x${rows},0,0,${window.panes[0]!.id.slice(1)}`;
    let left = 0;
    const boxes = window.panes.map((pane) => {
      const box = `${pane.cols}x${pane.rows},${left},0,${pane.id.slice(1)}`;
      left += pane.cols + 1;
      return box;
    });
    return `c1a2,${cols}x${rows},0,0{${boxes.join(',')}}`;
  }

  private row(session: FakeSession, window: FakeWindow, pane: FakePane): Record<string, string> {
    const cursor = pane.cursor ?? { x: 2, y: 0 };
    return {
      start_time: this.stamp,
      session_id: session.id,
      session_name: session.name,
      '@muxus-start': session.startKey ?? '',
      window_id: window.id,
      window_name: window.name,
      'automatic-rename': window.named ? '0' : '1',
      window_active: session.windows[0] === window ? '1' : '0',
      window_layout: this.layout(window),
      pane_id: pane.id,
      pane_active: window.panes[0] === pane ? '1' : '0',
      pane_dead: pane.dead ? '1' : '0',
      pane_width: String(pane.cols),
      pane_height: String(pane.rows),
      pane_current_command: pane.command ?? '',
      pane_program_state: pane.state ?? '',
      host: 'build-01.example.test',
      host_short: 'build-01',
      pane_title: pane.title ?? 'build-01',
      pane_current_path: pane.cwd ?? '',
      cursor_x: String(cursor.x),
      cursor_y: String(cursor.y),
      alternate_on: pane.alternate ? '1' : '0',
      alternate_saved_x: '0',
      alternate_saved_y: '0',
      history_size: '0',
      cursor_flag: '1',
      wrap_flag: '1',
      scroll_region_upper: '0',
      scroll_region_lower: String(pane.rows - 1),
    };
  }

  private rows(sessions: readonly FakeSession[] = this.sessions): Array<Record<string, string>> {
    return sessions.flatMap((session) =>
      session.windows.flatMap((window) => window.panes.map((pane) => this.row(session, window, pane))),
    );
  }

  private format(format: string, row: Record<string, string>): string {
    // What this tmux does not know it leaves empty, as a real one does.
    return format.replace(/#\{([^}]+)\}/g, (_all, name: string) => row[name] ?? (name.endsWith('_flag') ? '0' : ''));
  }

  private option(words: readonly string[], flag: string): string | undefined {
    const at = words.indexOf(flag);
    return at >= 0 ? words[at + 1] : undefined;
  }

  /** Something changed that clients are told of: a window's size or its panes. */
  changed(window: FakeWindow): void {
    for (const client of this.clients) {
      client.notify(`%layout-change ${window.id} ${this.layout(window)} ${this.layout(window)} *`);
    }
  }

  /**
   * Tell the clients what changed of what they watch in their session's
   * panes. tmux looks once a second; here a test says when.
   */
  look(): void {
    for (const client of this.clients) {
      const session = client.session;
      if (!session) continue;
      for (const [name, format] of client.watched) {
        for (const [index, window] of session.windows.entries()) {
          for (const pane of window.panes) {
            const value = this.format(format, this.row(session, window, pane));
            const key = `${name} ${pane.id}`;
            if (client.told.get(key) === value) continue;
            client.told.set(key, value);
            client.notify(`%subscription-changed ${name} ${session.id} ${window.id} ${index} ${pane.id} : ${value}`);
          }
        }
      }
    }
  }

  /** A pane's program ended and tmux closed the pane. */
  closePane(own: string): void {
    const found = this.find(own);
    if (!found?.window || !found.pane) return;
    found.window.panes.splice(found.window.panes.indexOf(found.pane), 1);
    if (found.window.panes.length > 0) {
      this.changed(found.window);
      return;
    }
    found.session.windows.splice(found.session.windows.indexOf(found.window), 1);
    for (const client of this.clients) client.notify(`%window-close ${found.window.id}`);
    if (found.session.windows.length === 0) this.endSession(found.session);
  }

  endSession(session: FakeSession): void {
    this.sessions.splice(this.sessions.indexOf(session), 1);
    // A client that exits leaves the list it is read from: a copy is gone through.
    for (const client of Array.from(this.clients)) if (client.session === session) client.exit();
  }

  /** One command, from a control client or from the command line. Returns what it prints. */
  command(words: readonly string[], client?: FakeTmuxClient): string[] {
    const name = words[0] ?? '';
    const refusal = this.refused.get(name);
    if (refusal) throw new Refused(refusal);
    const target = this.option(words, '-t');
    const format = this.option(words, '-F');
    switch (name) {
      case 'list-panes': {
        if (words.includes('-a')) return this.rows().map((row) => this.format(format ?? '', row));
        if (!client?.session) throw new Refused('no current session');
        return this.rows([client.session]).map((row) => this.format(format ?? '', row));
      }
      case 'display-message': {
        const text = words.at(-1) ?? '';
        if (!target) {
          const session = client?.session ?? this.sessions[0];
          const window = session?.windows[0];
          const pane = window?.panes[0];
          return [session && window && pane ? this.format(text, this.row(session, window, pane)) : this.format(text, { start_time: this.stamp })];
        }
        const found = this.find(target);
        if (!found?.window || !found.pane) throw new Refused(`can't find pane: ${target}`);
        return [this.format(text, this.row(found.session, found.window, found.pane))];
      }
      case 'capture-pane': {
        const found = target ? this.find(target) : undefined;
        if (!found?.pane) throw new Refused(`can't find pane: ${target ?? ''}`);
        // What arrived of a sequence that is not complete: nothing here.
        if (words.includes('-P')) return [];
        // `-a` reads the screen a full-screen program covers.
        if (words.includes('-a') || !found.pane.alternate) return found.pane.screen;
        return found.pane.alternate;
      }
      case 'send-keys': {
        const at = words.indexOf('-t');
        const pane = words[at + 1] ?? '';
        if (!this.find(pane)?.pane) throw new Refused(`can't find pane: ${pane}`);
        this.keys.push({ pane, bytes: Buffer.from(words.slice(at + 2).map((byte) => Number.parseInt(byte, 16))) });
        return [];
      }
      case 'refresh-client': {
        // `name:%*:format`: every pane of the session, and a format that may hold a colon.
        const watch = /^([^:]+):%\*:(.*)$/.exec(this.option(words, '-B') ?? '');
        if (watch) {
          client?.watched.set(watch[1]!, watch[2]!);
          return [];
        }
        const size = this.option(words, '-C');
        const sized = /^(?:(@\d+):)?(\d+)x(\d+)$/.exec(size ?? '');
        if (!sized || !this.follows) return [];
        const windows = sized[1]
          ? [this.find(sized[1])?.window].filter((window): window is FakeWindow => !!window)
          : (client?.session?.windows ?? []);
        for (const window of windows) {
          if (window.panes.length !== 1) continue;
          const pane = window.panes[0]!;
          if (pane.cols === Number(sized[2]) && pane.rows === Number(sized[3])) continue;
          pane.cols = Number(sized[2]);
          pane.rows = Number(sized[3]);
          this.changed(window);
        }
        return [];
      }
      case 'resize-pane': {
        const found = target ? this.find(target) : undefined;
        if (!found?.window || !found.pane) throw new Refused(`can't find pane: ${target ?? ''}`);
        const cols = this.option(words, '-x');
        const rows = this.option(words, '-y');
        // Across the split every pane is as large as its neighbours.
        if (cols) for (const pane of found.window.stacked ? found.window.panes : [found.pane]) pane.cols = Number(cols);
        if (rows) for (const pane of found.window.stacked ? [found.pane] : found.window.panes) pane.rows = Number(rows);
        this.changed(found.window);
        return [];
      }
      case 'split-window': {
        const found = target ? this.find(target) : undefined;
        if (!found?.window || !found.pane) throw new Refused(`can't find pane: ${target ?? ''}`);
        const stacked = words.includes('-v');
        if (found.window.panes.length > 1 && !!found.window.stacked !== stacked) {
          throw new Refused('this tmux splits a window one way');
        }
        const room = stacked ? found.pane.rows : found.pane.cols;
        if (room < 3) throw new Refused('no space for new pane');
        // Half of the pane's room each, and a cell for the border between them.
        const half = Math.floor((room - 1) / 2);
        const pane: FakePane = {
          ...found.pane,
          id: `%${this.next.pane++}`,
          screen: ['$ '],
          command: 'bash',
          ...(stacked ? { rows: half } : { cols: half }),
        };
        delete pane.alternate;
        if (stacked) found.pane.rows = room - 1 - half;
        else found.pane.cols = room - 1 - half;
        found.window.stacked = stacked;
        const at = found.window.panes.indexOf(found.pane) + (words.includes('-b') ? 0 : 1);
        found.window.panes.splice(at, 0, pane);
        this.changed(found.window);
        return format ? [this.format(format, this.row(found.session, found.window, pane))] : [];
      }
      case 'new-session': {
        const wanted = this.option(words, '-s');
        if (wanted && this.sessions.some((session) => session.name === wanted)) {
          throw new Refused(`duplicate session: ${wanted}`);
        }
        const session = this.addSession(wanted ?? String(this.sessions.length));
        const pane = session.windows[0]!.panes[0]!;
        const cols = this.option(words, '-x');
        const rows = this.option(words, '-y');
        if (cols && rows) Object.assign(pane, { cols: Number(cols), rows: Number(rows) });
        return format ? [this.format(format, this.row(session, session.windows[0]!, pane))] : [];
      }
      case 'new-window': {
        const found = target ? this.find(target.replace(/:$/, '')) : undefined;
        if (!found) throw new Refused(`can't find session: ${target ?? ''}`);
        const window = this.addWindow(found.session);
        for (const attached of this.clients) attached.notify(`%window-add ${window.id}`);
        return format ? [this.format(format, this.row(found.session, window, window.panes[0]!))] : [];
      }
      case 'set-option': {
        const found = target ? this.find(target) : undefined;
        if (!found) throw new Refused(`can't find session: ${target ?? ''}`);
        if (words.includes('automatic-rename') && found.window) found.window.named = false;
        const key = words.indexOf('@muxus-start');
        if (key >= 0) found.session.startKey = words[key + 1];
        return [];
      }
      case 'rename-session': {
        const found = target ? this.find(target) : undefined;
        if (!found) throw new Refused(`can't find session: ${target ?? ''}`);
        found.session.name = words.at(-1) ?? '';
        for (const attached of this.clients) attached.notify(`%session-renamed ${found.session.id} ${found.session.name}`);
        return [];
      }
      case 'rename-window': {
        const found = target ? this.find(target) : undefined;
        if (!found?.window) throw new Refused(`can't find window: ${target ?? ''}`);
        Object.assign(found.window, { name: words.at(-1) ?? '', named: true });
        return [];
      }
      case 'kill-pane':
        if (!target || !this.find(target)?.pane) throw new Refused(`can't find pane: ${target ?? ''}`);
        this.closePane(target);
        return [];
      case 'kill-window': {
        const found = target ? this.find(target) : undefined;
        if (!found?.window) throw new Refused(`can't find window: ${target ?? ''}`);
        for (const pane of found.window.panes.slice()) this.closePane(pane.id);
        return [];
      }
      case 'kill-session': {
        const found = target ? this.find(target) : undefined;
        if (!found) throw new Refused(`can't find session: ${target ?? ''}`);
        this.endSession(found.session);
        return [];
      }
      default:
        return [];
    }
  }

  /** Start a control client, as `tmux -C attach-session -t <id>` over a channel would. */
  open = (argv: readonly string[]): Promise<Duplex> => {
    this.opened += 1;
    const wanted = argv[argv.indexOf('-t') + 1];
    const client = new FakeTmuxClient(this, this.sessions.find((session) => session.id === wanted));
    if (client.session) this.clients.push(client);
    return Promise.resolve(client.stream);
  };

  /** Run tmux from the command line, as the probes of a host do. */
  run: ProbeRunner = (probes: readonly Probe[]) => {
    const results = new Map<string, ProbeResult>();
    for (const probe of probes) {
      this.probes.set(probe.id, (this.probes.get(probe.id) ?? 0) + 1);
      results.set(probe.id, this.probe(probe));
    }
    return Promise.resolve(results);
  };

  private probe(probe: Probe): ProbeResult {
    if (!this.installed) return { status: 'missing' };
    const argv = [...probe.argv];
    if (argv[0] === 'tmux' && argv[1] === '-V') return ran(`${this.version}\n`);
    // `sh -c <script> muxus [stamp] -u <command…>`
    const script = argv[2] ?? '';
    let words = argv.slice(4);
    if (script.includes('exit 77')) {
      if (words[0] !== this.stamp || this.sessions.length === 0) return ran('', 77);
      words = words.slice(1);
    }
    if (words[0] === '-u') words = words.slice(1);
    this.ran.push(words);
    if (this.sessions.length === 0 && words[0] === 'list-panes') {
      return ran('', 1, 'no server running on /tmp/tmux-1000/default');
    }
    try {
      const lines = this.command(words);
      return ran(lines.length > 0 ? `${lines.join('\n')}\n` : '');
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return ran('', 1, error.message);
    }
  }
}
