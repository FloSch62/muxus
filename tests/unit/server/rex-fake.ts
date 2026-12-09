import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { crc32c } from '../../../server/src/rex/snapshot.js';

/**
 * A Rex server in miniature for tests: the control and data protocols as the
 * real server speaks them, over a Unix socket, with terminals whose screens
 * are whatever a test writes into them.
 */

const TERMINAL = 'com.superlogical.terminal';

export interface FakeBlock {
  id: string;
  label: string;
  /** What `format vt` answers with. */
  screen: string;
  title: string;
  /** The process that set the title, as the server tells it. */
  titleOwner?: { pid: number; name: string };
  /** The program in the foreground, as the server describes a process. */
  process: { name: string; cwd: string; pid?: number; argv0?: string; invoked_path?: string; script?: string };
  /** How the terminal's program ended, on a terminal the server kept listed after it. */
  exit?: number;
  status: Array<Record<string, unknown>>;
  cols: number;
  rows: number;
  owner?: string;
  /** Every `write`, in the order the server took them. */
  written: string[];
  theme?: Record<string, unknown>;
  streams: Set<{ socket: WebSocket; nonce: bigint }>;
}

export interface FakeWindow {
  id: string;
  label: string;
  focused?: string;
  blocks: FakeBlock[];
  /** The tiled layout; absent means the blocks side by side in order. */
  layout?: unknown;
}

export interface FakeSession {
  id: string;
  label: string;
  windows: FakeWindow[];
}

interface Client {
  id: string;
  socket: WebSocket;
  attached: Set<string>;
  all: boolean;
}

class Refusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** A snapshot as the server opens a stream with: an envelope and checked records, the last one FINISH. */
export function snapshotBytes(payloads: Buffer[] = [Buffer.from('screen state')], options: { version?: number } = {}): Buffer {
  const envelope = Buffer.alloc(10);
  envelope.write('GHOSTSNP', 'latin1');
  envelope.writeUInt16LE(options.version ?? 1, 8);
  const record = (tag: number, payload: Buffer) => {
    const header = Buffer.alloc(10);
    header.writeUInt16LE(tag, 0);
    header.writeUInt32LE(payload.length, 2);
    header.writeUInt32LE(crc32c(payload, crc32c(header.subarray(0, 6))), 6);
    return Buffer.concat([header, payload]);
  };
  return Buffer.concat([
    envelope,
    ...payloads.map((payload, index) => record(index + 1, payload)),
    record(6, Buffer.alloc(0)),
  ]);
}

export class FakeRex {
  readonly sessions: FakeSession[] = [];
  /** Every request in the order it arrived. */
  readonly calls: Array<{ method: string; payload: any }> = [];
  /** The hello of every control connection. */
  readonly hellos: any[] = [];
  /** Runs when a terminal is written to; the default echoes nothing. */
  onWrite: (block: FakeBlock, data: string) => void = () => undefined;
  /** Hold every `write` this long before answering, to show that they are not sent side by side. */
  writeDelayMs = 0;
  /** Runs before a `format` is answered, for output that arrives around a reading. */
  onFormat: (block: FakeBlock) => void | Promise<void> = () => undefined;
  /** Refuse the next data connections with this REJECT code. */
  rejectData: number | undefined;
  /** Open streams with these bytes in place of a well-formed snapshot. */
  snapshot: Buffer | undefined;
  /** Answer a hello with a close in place of a welcome. */
  refuseHello: string | undefined;
  /** Screens longer than this many bytes are answered in pages, as the server does past its own limit. */
  pageBytes = 0;
  /** Requests that get no answer at all, by method: a server that hangs. */
  private readonly stalled = new Set<string>();
  /** Terminal methods the server does not know, as an older one would not. */
  private readonly unknown = new Set<string>();
  writesInFlight = 0;
  maxWritesInFlight = 0;

  private readonly clients = new Set<Client>();
  /** Requests passed on to a client that it has not answered yet. */
  private readonly passedOn = new Map<string, (reply: { result?: unknown; error?: { code: string; message: string } }) => void>();
  private readonly tickets = new Map<string, FakeBlock>();
  private readonly blobs = new Map<number, Buffer>();
  private nextBlob = 1;
  private readonly sockets = new Set<Duplex>();

  private constructor(
    private readonly server: http.Server,
    private readonly directory: string,
    readonly socketPath: string,
  ) {}

  static async start(): Promise<FakeRex> {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'muxus-rex-'));
    const socketPath = path.join(directory, 'server.sock');
    const server = http.createServer((_request, response) => {
      response.statusCode = 404;
      response.end();
    });
    const rex = new FakeRex(server, directory, socketPath);
    const control = new WebSocketServer({ noServer: true, handleProtocols: () => 'rex.control.v1' });
    const data = new WebSocketServer({ noServer: true, handleProtocols: () => 'rex.data.terminal.v1' });
    server.on('connection', (socket) => {
      rex.sockets.add(socket);
      socket.on('close', () => rex.sockets.delete(socket));
    });
    server.on('upgrade', (request, socket, head) => {
      if (request.url === '/api/control') {
        control.handleUpgrade(request, socket, head, (ws) => rex.control(ws));
      } else if (request.url === '/api/data') {
        data.handleUpgrade(request, socket, head, (ws) => rex.data(ws));
      } else {
        socket.destroy();
      }
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    return rex;
  }

  /** How Muxus reaches this server: a new stream to its socket each time. */
  readonly dial = (): Promise<Duplex> =>
    new Promise<Duplex>((resolve, reject) => {
      const socket = net.connect(this.socketPath);
      socket.once('connect', () => resolve(socket));
      socket.once('error', reject);
    });

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
    rmSync(this.directory, { recursive: true, force: true });
  }

  // --- What a test arranges ---------------------------------------------------

  addBlock(label = 'shell', screen = ''): FakeBlock {
    return {
      id: `block:${randomUUID()}`,
      label,
      screen,
      title: '',
      process: { name: 'bash', cwd: '/home/alice' },
      status: [],
      cols: 80,
      rows: 24,
      written: [],
      streams: new Set(),
    };
  }

  addSession(label: string, windows: Array<{ label?: string; blocks: FakeBlock[]; layout?: unknown }> = []): FakeSession {
    const session: FakeSession = {
      id: `session:${randomUUID()}`,
      label,
      windows: windows.map((window) => {
        const id = `window:${randomUUID()}`;
        return {
          id,
          label: window.label ?? defaultWindowLabel(id),
          focused: window.blocks[0]?.id,
          blocks: window.blocks,
          ...(window.layout ? { layout: window.layout } : {}),
        };
      }),
    };
    this.sessions.push(session);
    return session;
  }

  /** Rename a session the way a program in it does with `rex session rename`. */
  rename(session: FakeSession, label: string): void {
    session.label = label;
    this.event(session.id, 'session_label_changed', { label });
    this.event(session.id, 'session_view_changed', { revision: 1 });
  }

  /** A terminal says something of itself: its title, its program, what the program reports. */
  blockEvent(block: FakeBlock, name: string, payload: Record<string, unknown>): void {
    const session = this.sessions.find((candidate) => candidate.windows.some((window) => window.blocks.includes(block)));
    if (!session) return;
    // Only the clients attached to the session hear of its terminals; one that watches all sessions does not.
    this.event(session.id, 'block_event', { block_id: block.id, creator_name: TERMINAL, name, payload }, true);
  }

  /**
   * Pass a request on to the client that owns a terminal, as `rex open` does
   * for a link, and resolve to what the client answers.
   */
  perform(
    block: FakeBlock,
    action: string,
    args: Record<string, unknown>,
    type = 'client_perform_requested',
  ): Promise<{ result?: unknown; error?: { code: string; message: string } }> {
    const session = this.sessions.find((candidate) => candidate.windows.some((window) => window.blocks.includes(block)));
    const client = [...this.clients].find((candidate) => candidate.id === block.owner);
    if (!session || !client) return Promise.reject(new Error('no client owns the terminal'));
    const callId = `call:${randomUUID()}`;
    return new Promise((resolve) => {
      this.passedOn.set(callId, resolve);
      client.socket.send(
        JSON.stringify({
          type: 'event',
          payload: {
            type,
            payload: { call_id: callId, action, args, origin: 'cli', session_id: session.id, block_id: block.id },
          },
        }),
      );
    });
  }

  /** The program in a terminal prints something. */
  output(block: FakeBlock, data: string | Buffer): void {
    for (const stream of block.streams) stream.socket.send(typeof data === 'string' ? Buffer.from(data) : data);
  }

  /** The server says something of its own in a terminal's stream. */
  message(block: FakeBlock, message: Record<string, unknown>): void {
    for (const stream of block.streams) {
      stream.socket.send(Buffer.from(`\x1b_rex1;${stream.nonce};${JSON.stringify(message)}\x1b\\`));
    }
  }

  /**
   * The program in a terminal ends. The server tells the streams and takes
   * the terminal out of its session, unless `kept`: then it stays listed with
   * nothing running in it, as a real server leaves one whose program ends in
   * the moment a client attaches.
   */
  exit(block: FakeBlock, code: number, kept = false): void {
    block.exit = code;
    this.message(block, { type: 'child_exited', exit_code: code });
    if (!kept) this.closeBlock(block);
  }

  /** Leave every request of this method without an answer. */
  stall(method: string): void {
    this.stalled.add(method);
  }

  /** Answer this terminal method the way a server that does not have it would. */
  refuse(method: string): void {
    this.unknown.add(method);
  }

  /** Close a terminal the way another client would. */
  closeBlock(block: FakeBlock): void {
    for (const session of this.sessions) {
      for (const window of session.windows) {
        if (!window.blocks.includes(block)) continue;
        window.blocks = window.blocks.filter((candidate) => candidate !== block);
        this.event(session.id, 'block_closed', { block_id: block.id });
      }
      session.windows = session.windows.filter((window) => window.blocks.length > 0);
    }
    this.dropStreams(block, 4000, 'block closed');
  }

  dropStreams(block: FakeBlock, code: number, reason = ''): void {
    for (const stream of block.streams) stream.socket.close(code, reason);
    block.streams.clear();
  }

  /** Cut every control connection, as a server that stops does. */
  dropControls(): void {
    for (const client of this.clients) client.socket.terminate();
  }

  get controlCount(): number {
    return this.clients.size;
  }

  callsOf(method: string): any[] {
    return this.calls.filter((call) => call.method === method || call.method === `${TERMINAL}.${method}`).map((call) => call.payload);
  }

  // --- Control ------------------------------------------------------------------

  private control(socket: WebSocket): void {
    const client: Client = { id: `client:${randomUUID()}`, socket, attached: new Set(), all: false };
    let greeted = false;
    socket.on('message', (raw: Buffer) => {
      const message = JSON.parse(raw.toString('utf8'));
      if (!greeted) {
        greeted = true;
        this.hellos.push(message);
        if (this.refuseHello) {
          socket.close(4400, this.refuseHello);
          return;
        }
        this.clients.add(client);
        socket.send(JSON.stringify({ type: 'welcome', api_revision: 37, server: { name: 'rex', version: '1.0.2-test' } }));
        return;
      }
      if (message.type !== 'request') return;
      this.calls.push({ method: message.method, payload: message.payload });
      if (this.stalled.has(message.method)) return;
      void Promise.resolve()
        .then(() => this.handle(client, message.method, message.payload ?? {}))
        .then(
          (payload) => socket.send(JSON.stringify({ type: 'response', id: message.id, payload })),
          (error: unknown) => {
            const refusal = error instanceof Refusal ? error : new Refusal('internal', String(error), 500);
            socket.send(
              JSON.stringify({
                type: 'response',
                id: message.id,
                error: { code: refusal.code, message: refusal.message, status: refusal.status },
              }),
            );
          },
        );
    });
    socket.on('close', () => this.clients.delete(client));
    socket.on('error', () => undefined);
  }

  private event(sessionId: string, type: string, payload: Record<string, unknown>, attachedOnly = false): void {
    for (const client of this.clients) {
      if (!client.attached.has(sessionId) && (attachedOnly || !client.all)) continue;
      client.socket.send(
        JSON.stringify({
          type: 'event',
          payload: { type: 'session_event', payload: { session_id: sessionId, event: { type, payload } } },
        }),
      );
    }
  }

  private session(id: string): FakeSession {
    const session = this.sessions.find((candidate) => candidate.id === id);
    if (!session) throw new Refusal('session_not_found', `session ${id} not found`, 404);
    return session;
  }

  private usable(client: Client, id: string): FakeSession {
    const session = this.session(id);
    if (!client.all && !client.attached.has(id)) {
      throw new Refusal('conflict', `stream is not attached to session ${id}`, 409);
    }
    return session;
  }

  private block(session: FakeSession, id: string): FakeBlock {
    for (const window of session.windows) {
      const block = window.blocks.find((candidate) => candidate.id === id);
      if (block) return block;
    }
    throw new Refusal('not_found', `block not found: ${id}`, 404);
  }

  view(session: FakeSession): Record<string, unknown> {
    return {
      session_id: session.id,
      label: session.label,
      active_window_id: session.windows[0]?.id,
      windows: session.windows.map((window) => ({
        window_id: window.id,
        label: window.label,
        focused_block_id: window.focused,
        layers: [
          {
            layer_id: `layer:${window.id.slice(7)}`,
            kind: 'tiled',
            layout: window.layout ?? sideBySide(window.blocks),
            blocks: window.blocks.map((block) => ({
              block_id: block.id,
              label: block.label,
              creator_name: TERMINAL,
              flavor: `${TERMINAL}.shell`,
            })),
          },
        ],
      })),
    };
  }

  private async handle(client: Client, method: string, payload: any): Promise<unknown> {
    if (method.startsWith(`${TERMINAL}.`)) {
      const session = this.usable(client, payload.session_id);
      return this.terminal(client, this.block(session, payload.block_id), method.slice(TERMINAL.length + 1), payload.args ?? {});
    }
    switch (method) {
      case 'session.list':
        return { sessions: this.sessions.map((session) => ({ session_id: session.id, label: session.label })) };
      case 'session.attach_all':
        client.all = true;
        return {};
      case 'session.attach': {
        const session = this.session(payload.session_id);
        client.attached.add(session.id);
        return { client_id: client.id, view: this.view(session) };
      }
      case 'session.view':
        return this.view(this.usable(client, payload.session_id));
      case 'session.create': {
        const key = payload.idempotency_key as string | undefined;
        const before = key ? this.created.get(key) : undefined;
        if (before && this.sessions.includes(before)) return this.createdAnswer(before);
        const block = this.addBlock();
        const session = this.addSession(payload.label ?? `session-${this.sessions.length + 1}`, [{ blocks: [block] }]);
        if (key) this.created.set(key, session);
        return this.createdAnswer(session);
      }
      case 'session.new_window': {
        const session = this.usable(client, payload.session_id);
        const block = this.addBlock();
        const id = `window:${randomUUID()}`;
        const window: FakeWindow = { id, label: defaultWindowLabel(id), focused: block.id, blocks: [block] };
        session.windows.push(window);
        return { window_id: window.id, block_ids: [block.id] };
      }
      case 'session.new_split': {
        const session = this.usable(client, payload.session_id);
        const window = session.windows.find((candidate) => candidate.blocks.some((block) => block.id === payload.anchor_id));
        if (!window) throw new Refusal('not_found', `block not found: ${payload.anchor_id}`, 404);
        const block = this.addBlock();
        window.blocks.push(block);
        return { block_ids: [block.id], split_ids: [`split:${randomUUID()}`] };
      }
      case 'session.set_label':
        this.rename(this.usable(client, payload.session_id), payload.label);
        return {};
      case 'session.set_window_label': {
        const session = this.usable(client, payload.session_id);
        const window = session.windows.find((candidate) => candidate.id === payload.window_id);
        if (!window) throw new Refusal('not_found', `window not found: ${payload.window_id}`, 404);
        // An empty label gives the window its own name back.
        window.label = payload.label || defaultWindowLabel(window.id);
        this.event(session.id, 'window_label_changed', { window_id: window.id, label: window.label });
        return {};
      }
      case 'session.set_block_label': {
        const session = this.usable(client, payload.session_id);
        const block = this.block(session, payload.block_id);
        block.label = payload.label || `Block ${block.id.slice(-8)}`;
        this.event(session.id, 'session_view_changed', { revision: 1 });
        return {};
      }
      case 'client.reply': {
        const waiting = this.passedOn.get(payload.call_id);
        if (!waiting) throw new Refusal('not_found', `no such call: ${payload.call_id}`, 404);
        this.passedOn.delete(payload.call_id);
        waiting({ ...('result' in payload ? { result: payload.result } : {}), ...(payload.error ? { error: payload.error } : {}) });
        return {};
      }
      case 'block.close': {
        const session = this.usable(client, payload.session_id);
        this.closeBlock(this.block(session, payload.block_id));
        return {};
      }
      case 'session.close_window': {
        const session = this.usable(client, payload.session_id);
        const window = session.windows.find((candidate) => candidate.id === payload.window_id);
        if (!window) throw new Refusal('not_found', `window not found: ${payload.window_id}`, 404);
        for (const block of window.blocks) this.closeBlock(block);
        return {};
      }
      case 'session.destroy': {
        const session = this.usable(client, payload.session_id);
        for (const window of session.windows) for (const block of window.blocks) this.closeBlock(block);
        this.sessions.splice(this.sessions.indexOf(session), 1);
        return {};
      }
      case 'session.own_block': {
        const session = this.usable(client, payload.session_id);
        if (!client.attached.has(session.id)) throw new Refusal('conflict', 'client is not attached', 409);
        for (const id of payload.block_ids as string[]) {
          const found = session.windows.flatMap((window) => window.blocks).find((block) => block.id === id);
          if (!found) throw new Refusal('bad_request', `block ${id} is not in the session`);
          found.owner = client.id;
        }
        return {};
      }
      case 'data.connect': {
        const session = this.usable(client, payload.session_id);
        if (!client.attached.has(session.id)) throw new Refusal('conflict', 'client is not attached', 409);
        const block = this.block(session, payload.block_id);
        const ticket = randomBytes(16);
        this.tickets.set(ticket.toString('hex'), block);
        return { ticket: ticket.toString('base64url') };
      }
      default:
        throw new Refusal('method_not_found', `unknown method ${method}`, 404);
    }
  }

  private readonly created = new Map<string, FakeSession>();

  private createdAnswer(session: FakeSession): Record<string, unknown> {
    return {
      session_id: session.id,
      initial_windows: session.windows.map((window) => ({
        window_id: window.id,
        block_ids: window.blocks.map((block) => block.id),
      })),
    };
  }

  private async terminal(client: Client, block: FakeBlock, method: string, args: any): Promise<unknown> {
    if (this.unknown.has(method)) throw new Refusal('method_not_found', `unknown method ${method}`, 404);
    switch (method) {
      case 'write': {
        this.writesInFlight += 1;
        this.maxWritesInFlight = Math.max(this.maxWritesInFlight, this.writesInFlight);
        try {
          if (this.writeDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.writeDelayMs));
          block.written.push(args.data);
          this.onWrite(block, args.data);
        } finally {
          this.writesInFlight -= 1;
        }
        return {};
      }
      case 'resize':
        if (block.owner === undefined || block.owner === client.id) {
          block.cols = args.columns;
          block.rows = args.rows;
          this.message(block, { type: 'resize', cols: block.cols, rows: block.rows, owner: block.owner ?? null });
        }
        return {};
      case 'set_theme':
        block.theme = args;
        return {};
      case 'format': {
        await this.onFormat(block);
        const all = Buffer.from(block.screen, 'utf8');
        if (this.pageBytes <= 0 || all.length <= this.pageBytes) return { content: block.screen };
        const id = this.nextBlob++;
        this.blobs.set(id, all);
        return { content: all.subarray(0, wholeCharacters(all, this.pageBytes)).toString('utf8'), id, total: all.length, eof: false };
      }
      case 'blob_read': {
        const all = this.blobs.get(args.id);
        if (!all) throw new Refusal('not_found', `blob not found: ${args.id}`, 404);
        const end = wholeCharacters(all, args.offset + Math.min(args.max_bytes ?? this.pageBytes, this.pageBytes));
        return { id: args.id, data: all.subarray(args.offset, end).toString('utf8'), total: all.length, eof: end >= all.length };
      }
      case 'title':
        return { title: block.title, ...(block.title && block.titleOwner ? { owner: block.titleOwner } : {}) };
      case 'process':
        return block.exit === undefined
          ? { last_exit: null, foreground: block.process, child: block.process }
          : { last_exit: { exit_code: block.exit, error: `exit status ${block.exit}` }, home: '/home/alice' };
      case 'program_status':
        return { records: block.status };
      default:
        throw new Refusal('method_not_found', `unknown method ${method}`, 404);
    }
  }

  // --- Data ---------------------------------------------------------------------

  private data(socket: WebSocket): void {
    socket.once('message', (hello: Buffer) => {
      const block = hello[0] === 0x01 ? this.tickets.get(hello.subarray(1).toString('hex')) : undefined;
      if (this.rejectData !== undefined || !block) {
        socket.send(Buffer.from([0x82, this.rejectData ?? 1]));
        socket.close(1008, 'rejected');
        return;
      }
      this.tickets.delete(hello.subarray(1).toString('hex'));
      const nonce = randomBytes(8).readBigUInt64LE();
      const welcome = Buffer.alloc(32);
      welcome[0] = 0x81;
      hello.copy(welcome, 1, 1, 17);
      welcome.writeBigUInt64LE(nonce, 24);
      socket.send(welcome);
      const stream = { socket, nonce };
      // The snapshot in two pieces, cut inside a record, then the size as the server says it.
      const snapshot = this.snapshot ?? snapshotBytes();
      const cut = Math.min(snapshot.length, 17);
      socket.send(snapshot.subarray(0, cut));
      socket.send(
        Buffer.concat([
          snapshot.subarray(cut),
          Buffer.from(`\x1b_rex1;${nonce};${JSON.stringify({ type: 'resize', cols: block.cols, rows: block.rows, owner: block.owner ?? null })}\x1b\\`),
        ]),
      );
      block.streams.add(stream);
      socket.on('close', () => block.streams.delete(stream));
      socket.on('error', () => undefined);
    });
  }
}

/** What the server calls a window nobody named: `Window` and the end of its id. */
function defaultWindowLabel(id: string): string {
  return `Window ${id.slice(-8)}`;
}

/** The end of a page of at most `end` bytes that, like the server's, never splits a character. */
function wholeCharacters(all: Buffer, end: number): number {
  let cut = Math.min(all.length, end);
  while (cut > 0 && cut < all.length && (all[cut]! & 0xc0) === 0x80) cut -= 1;
  return cut;
}

/** The blocks of a window in a row: the layout the server gives a window nobody arranged. */
function sideBySide(blocks: FakeBlock[]): unknown {
  if (blocks.length === 0) return undefined;
  const [first, ...rest] = blocks;
  if (rest.length === 0) return { block_id: first!.id };
  return { split: { direction: 'horizontal', ratio: 0.5, before: { block_id: first!.id }, after: sideBySide(rest) } };
}
