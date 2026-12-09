import type { Duplex } from 'node:stream';

/**
 * Rex keeps terminals running on a host and lets clients attach to them. Its
 * server describes its own protocol at `/llms.txt` and `/api/help`; this is
 * the part Muxus speaks.
 *
 * Two WebSockets on one address, by default a Unix socket of the user's:
 * `/api/control` carries JSON requests, responses and events, and `/api/data`
 * carries one terminal's output as bytes. Input travels as control requests.
 */

export const REX_CONTROL_PATH = '/api/control';
export const REX_DATA_PATH = '/api/data';
export const REX_CONTROL_PROTOCOL = 'rex.control.v1';
export const REX_DATA_PROTOCOL = 'rex.data.terminal.v1';
/** The revision of the control API this client was written for. The server picks the newest both speak. */
export const REX_API_REVISION = 37;

/** The creator of terminal blocks; its methods are called as `<creator>.<method>`. */
export const REX_TERMINAL = 'com.superlogical.terminal';
/** A terminal that runs the user's shell. */
export const REX_SHELL_FLAVOR = `${REX_TERMINAL}.shell`;

/** Opens a new byte stream to the server's address: a Unix socket here, or one behind an SSH connection. */
export type RexDial = () => Promise<Duplex>;

/** How this client names itself to the server, which lists its clients to the others. */
export interface RexClientInfo {
  name: string;
  version: string;
  /** Shown beside the name, such as the computer Muxus runs on. */
  label?: string;
}

export interface RexErrorBody {
  code: string;
  message: string;
  status?: number;
}

/** The server refused a request, or the connection to it failed. */
export class RexError extends Error {
  constructor(
    message: string,
    /** The server's own code, such as `session_not_found`; `connection` when the link itself failed. */
    readonly code: string,
  ) {
    super(message);
    this.name = 'RexError';
  }
}

export function isRexError(error: unknown, ...codes: string[]): error is RexError {
  return error instanceof RexError && (codes.length === 0 || codes.includes(error.code));
}

export interface RexWelcome {
  type: 'welcome';
  protocol?: string;
  limits?: { max_message_bytes?: number };
  client?: { id?: string; reconnect_token?: string; resumed?: boolean };
  api_revision?: number;
  api_server_revision?: number;
}

/** One event of a session, unwrapped from its envelope. */
export interface RexSessionEvent {
  sessionId: string;
  /** `block_event`, `block_created`, `block_closed`, `session_view_changed` … */
  type: string;
  payload: Record<string, unknown>;
}

/**
 * Something the server asks this client to do and waits for: one of the
 * client's own actions, for another client's request (`rex open` asks for
 * `client.url.open`), a call on another server, or a question to the person.
 */
export interface RexClientRequest {
  kind: 'perform' | 'call' | 'prompt';
  /** Names the request in the answer. */
  callId: string;
  /** The action to perform, such as `client.url.open`. */
  action?: string;
  args: Record<string, unknown>;
  /** The session and the terminal the action is about, as whoever asked named them. */
  sessionId?: string;
  blockId?: string;
}

/** How a request the server passed on ended: what the action gave back, or why it was not done. */
export type RexClientReply = { result: unknown } | { error: { code: string; message: string } };

/** The action behind `rex open`: open a link on the computer the client runs on. */
export const REX_OPEN_URL_ACTION = 'client.url.open';

// --- session.view -----------------------------------------------------------

export interface RexViewBlock {
  block_id: string;
  label?: string;
  creator_name?: string;
  flavor?: string;
}

export interface RexViewLayout {
  rect?: number[];
  block_id?: string;
  split?: {
    direction?: string;
    ratio?: number;
    before?: RexViewLayout;
    after?: RexViewLayout;
  };
}

export interface RexViewLayer {
  kind?: string;
  layout?: RexViewLayout;
  blocks?: RexViewBlock[];
}

export interface RexViewWindow {
  window_id: string;
  label?: string;
  focused_block_id?: string;
  layers?: RexViewLayer[];
}

export interface RexView {
  session_id: string;
  label?: string;
  active_window_id?: string;
  windows?: RexViewWindow[];
}

/** Every terminal of a view, window by window. Blocks of other kinds are not terminals Muxus can show. */
export function viewTerminals(view: RexView): Array<{ window: RexViewWindow; block: RexViewBlock }> {
  const found: Array<{ window: RexViewWindow; block: RexViewBlock }> = [];
  for (const window of view.windows ?? []) {
    for (const layer of window.layers ?? []) {
      for (const block of layer.blocks ?? []) {
        if (block.creator_name === undefined || block.creator_name === REX_TERMINAL) found.push({ window, block });
      }
    }
  }
  return found;
}

// --- /api/data --------------------------------------------------------------

export const DATA_HELLO = 0x01;
export const DATA_WELCOME = 0x81;
export const DATA_REJECT = 0x82;
/** A ticket and a reconnect token are both this long. */
export const DATA_TOKEN_BYTES = 16;
export const DATA_WELCOME_BYTES = 32;
/** The server closes a data connection with this code when its terminal was closed. */
export const DATA_CLOSE_BLOCK_CLOSED = 4000;

const REJECT_REASONS: Record<number, string> = {
  0x01: 'the ticket was unknown or had expired',
  0x02: 'the stream is already connected',
  0x03: 'the terminal has no output stream',
  0x04: 'the server has too many streams open',
  0x05: 'the server could not read the request',
  0x06: 'the server failed',
  0x07: 'the server speaks another stream protocol',
};

export function dataRejectReason(code: number | undefined): string {
  return (code !== undefined && REJECT_REASONS[code]) || `reason ${code ?? 'unknown'}`;
}

/** A message the server puts into a terminal's output for its clients, apart from the program's own output. */
export type RexStreamMessage =
  | { type: 'resize'; cols: number; rows: number; owner?: string | null }
  | { type: 'child_exited'; exit_code?: number }
  | { type: string; [key: string]: unknown };
