import type { SessionProfile, TerminalServerMessage } from '@muxus/shared';

export type ReattachMode = 'tmux' | 'screen';
export type TerminalExitMessage = Extract<TerminalServerMessage, { op: 'exit' }>;
export const CONNECTION_INTERRUPTION_GRACE_MS = 5_000;

/** Fast local-backend retries used before opening an entirely new session. */
export const RENDERER_REATTACH_DELAYS_MS: readonly number[] = [0, 250, 1_000, 2_000];

/** Delays before each automatic reconnect attempt after a lost connection. */
export const AUTO_RECONNECT_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000];

/** Uptime after which a drop is a fresh incident with a fresh attempt budget. */
export const AUTO_RECONNECT_STABLE_MS = 30_000;

/** Delay before retrying a stable terminal id, or undefined when exhausted. */
export function rendererReattachDelayMs(attempts: number): number | undefined {
  return RENDERER_REATTACH_DELAYS_MS[attempts];
}

export interface AutoReconnectInput {
  /** The auto-reconnect preference. */
  enabled: boolean;
  profileKind: SessionProfile['kind'];
  reason: 'completed' | 'failed' | 'disconnected';
  /** Automatic attempts already made since the last stable connection. */
  attempts: number;
  /** An interactive auth prompt was shown; redialling would only re-prompt. */
  sawAuthPrompt: boolean;
}

/** Delay before the next automatic redial, or undefined to wait for the user. */
export function autoReconnectDelayMs(input: AutoReconnectInput): number | undefined {
  if (!input.enabled || input.profileKind === 'local') return undefined;
  if (input.reason === 'completed') return undefined;
  // A failed dial may continue a chain that a real drop started, but never
  // start one — that would loop on hosts that refuse to connect at all — and
  // never talk over an auth prompt the user walked away from.
  if (input.reason === 'failed' && (input.attempts === 0 || input.sawAuthPrompt)) {
    return undefined;
  }
  return AUTO_RECONNECT_DELAYS_MS[input.attempts];
}

export interface CloseOnExitInput {
  /** The close-on-clean-exit preference. */
  enabled: boolean;
  profileKind: SessionProfile['kind'];
  /** Pinned tabs are kept, as "Close other tabs" keeps them. */
  pinned: boolean;
  exit: TerminalExitMessage | undefined;
}

/**
 * Whether an ended session closes its tab: the preference is on and the shell
 * exited by itself with status 0, as after `exit` or Ctrl+D. A failed or lost
 * connection keeps its tab for the reconnect prompt, and so does a serial
 * console, whose port only closes when the device or adapter goes away.
 */
export function closesTabOnExit(input: CloseOnExitInput): boolean {
  const { exit } = input;
  return (
    input.enabled &&
    !input.pinned &&
    input.profileKind !== 'serial' &&
    exit?.reason === 'completed' &&
    (exit.code === undefined || exit.code === 0)
  );
}

/**
 * Whether an ended session offers the diagnose key: a network session that
 * failed or dropped, not a shell that exited on its own.
 */
export function canDiagnoseConnection(
  profileKind: SessionProfile['kind'],
  reason: 'completed' | 'failed' | 'disconnected',
): boolean {
  return reason !== 'completed' && (profileKind === 'ssh' || profileKind === 'telnet');
}

/** The key that runs connection diagnostics instead of reconnecting. */
export function isDiagnoseKey(data: string): boolean {
  return data === 'd' || data === 'D';
}

/** What an ended session's notice calls the way it ended. */
export function sessionEndHeading(
  profileKind: SessionProfile['kind'],
  reason: 'completed' | 'failed' | 'disconnected',
  wasReady: boolean,
): string {
  if (reason === 'completed') return 'session ended';
  // A local shell connects to nothing.
  if (profileKind === 'local' && reason === 'failed') return 'could not start';
  return wasReady ? 'connection lost' : 'could not connect';
}

/** The line that tells an ended session's user what a key press does. */
export function reconnectPrompt(diagnose: boolean, profileKind?: SessionProfile['kind']): string {
  if (profileKind === 'local') return 'Press any key to start it again';
  return diagnose
    ? 'Press D to diagnose the connection, any other key to reconnect'
    : 'Press any key to reconnect';
}

/** The countdown line shown while an automatic reconnect is pending. */
export function autoReconnectNotice(
  delayMs: number,
  attempt: number,
  diagnose: boolean,
): string {
  const keys = `${diagnose ? 'D diagnoses, ' : ''}Ctrl+C stops, any other key reconnects now`;
  return `Reconnecting in ${Math.round(delayMs / 1000)}s (attempt ${attempt} of ${AUTO_RECONNECT_DELAYS_MS.length}) — ${keys}`;
}

/**
 * Makes room below the cursor for what is said about an ended session. A
 * program that was cut off leaves its screen there, and maybe a region it
 * scrolled: that screen moves down, behind a blank row.
 */
export const ENDED_SESSION_ROOM = '\x1b7\x1b[r\x1b8\r\n\x1b[0m\x1b[L';

/** A line in that room, which moves the rest down by the rows it takes. */
export function endedSessionLine(text: string, color: string, cols: number): string {
  return `\x1b[0m\x1b[${Math.ceil(text.length / cols)}L\x1b[${color}m${text}\x1b[0m\r\n`;
}

export interface RecoveryWords {
  action: 'reconnect' | 'diagnose';
  /** What a click on them does. */
  hint: string;
  start: number;
  end: number;
}

/** The phrases of a reconnect line, each with the key it names and what that key does. */
export function recoveryWords(line: string): RecoveryWords[] {
  const words: RecoveryWords[] = [];
  const reconnect = /(?:Press )?any (?:other )?key (?:to reconnect|reconnects now|to start it again)$/.exec(line);
  if (!reconnect) return words;
  const diagnose = /(?:Press )?D (?:to diagnose the connection|diagnoses)/.exec(line);
  if (diagnose) {
    const { 0: text, index: start } = diagnose;
    words.push({ action: 'diagnose', hint: 'Click to diagnose the connection', start, end: start + text.length });
  }
  const { 0: text, index: start } = reconnect;
  const hint = text.endsWith('start it again') ? 'Click to start it again' : 'Click to reconnect';
  words.push({ action: 'reconnect', hint, start, end: line.length });
  return words;
}

/** Whole escape sequences, with the payload of those that carry one (OSC, DCS and the like). */
const ESCAPE_SEQUENCE =
  // oxlint-disable-next-line no-control-regex
  /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b[\]PX^_]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x80-\x9f]*(?:\x07|\x1b\\|\x9c)|\x1b[ -/]*[0-~]/g;

/** Controls but tab and line breaks. C1 is among them: xterm takes U+009B for CSI and U+009D for OSC. */
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

function withoutControls(message: string): string {
  return message.replace(ESCAPE_SEQUENCE, '').replace(CONTROL, '');
}

/** Turn protocol and WebSocket close information into one user-facing explanation. */
export function connectionFailureReason(
  exit: TerminalExitMessage | undefined,
  close: { code: number; reason?: string; wasClean?: boolean },
): string {
  const message = exit?.message?.trim();
  if (message) return message;
  if (exit?.reason === 'completed') {
    return exit.code === undefined || exit.code === 0
      ? 'The shell exited normally.'
      : `The shell exited with status ${exit.code}.`;
  }
  if (exit?.reason === 'failed') return 'The connection attempt failed.';
  if (exit?.reason === 'disconnected') return 'The remote connection closed unexpectedly.';

  const socketReason = close.reason?.trim();
  if (socketReason) return socketReason;
  if (close.code === 1006) return 'The connection to the Muxus backend was interrupted.';
  if (close.wasClean) return 'The connection was closed.';
  return `The connection closed unexpectedly (WebSocket code ${close.code}).`;
}

/** Delay the final lost state only for a session that had reached ready. */
export function shouldDelayConnectionLost(
  exit: TerminalExitMessage | undefined,
  wasReady: boolean,
): boolean {
  return wasReady && exit?.reason !== 'completed';
}

/** SSH is only visibly responsive once its terminal channel produces output. */
export function shouldWaitForTerminalOutput(
  profileKind: SessionProfile['kind'],
  receivedTerminalOutput: boolean,
): boolean {
  return profileKind === 'ssh' && !receivedTerminalOutput;
}

/** Shell input sent once a replacement SSH transport is ready. */
export function reattachCommand(mode: ReattachMode): string {
  if (mode === 'tmux') {
    return "if command -v tmux >/dev/null 2>&1; then tmux attach-session 2>/dev/null || tmux new-session; else printf '\\r\\nMuxus: tmux is not installed.\\r\\n'; fi\r";
  }
  return "if command -v screen >/dev/null 2>&1; then screen -xRR; else printf '\\r\\nMuxus: screen is not installed.\\r\\n'; fi\r";
}

/** Keep server-provided failure text from becoming terminal control input. */
export function terminalNotice(message: string): string {
  return withoutControls(message).replace(/^[\r\n]+/, '').replace(/ ?[\r\n]+/g, ' ');
}

/** The same for text of several lines, such as an SSH banner. */
export function terminalText(message: string): string {
  return withoutControls(message).replace(/\r/g, '').replace(/\n/g, '\r\n');
}
