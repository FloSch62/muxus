import type { TerminalColors } from '@muxus/shared';

/** How a session ended, where a transport knows more than that it closed. */
export interface TerminalEnding {
  reason: 'completed' | 'failed' | 'disconnected';
  /** The exit status of the program the session ran. */
  code?: number;
  message?: string;
}

/**
 * Byte-oriented terminal transport shared by Telnet, serial and Rex sessions.
 * SSH and local PTYs have richer native APIs and remain attached directly.
 */
export interface TerminalTransport {
  write(data: Buffer): void;
  /** Settle once everything written so far has left for the remote end. */
  drain(): Promise<void>;
  resize(cols: number, rows: number): void;
  /** Signal BREAK: a held break condition on a serial line, IAC BRK on Telnet. */
  sendBreak(): Promise<void>;
  pause(): void;
  resume(): void;
  close(): void;
  onData(listener: (data: Buffer) => void): () => void;
  onClose(listener: () => void): () => void;
  onError(listener: (error: Error) => void): () => void;
  /** Why the transport closed, asked once it has. Absent: the session completed. */
  ending?(): TerminalEnding | undefined;
  /**
   * The colors the window draws this terminal in, for a host that answers
   * programs' color questions itself. Most transports have no use for them.
   */
  setColors?(colors: TerminalColors): void;
}
