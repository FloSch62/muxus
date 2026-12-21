import type { TerminalEnding } from './terminal-transport.js';

/**
 * Rex and tmux can draw a screen and even exit before a tab attaches.
 * Deliver queued bytes to the first reader, then broadcast live output.
 */
export abstract class BufferedTerminal {
  private readonly dataListeners = new Set<(data: Buffer) => void>();
  protected readonly closeListeners = new Set<() => void>();
  protected readonly errorListeners = new Set<(error: Error) => void>();
  private outbox: Buffer[] = [];
  protected closed = false;
  protected end: TerminalEnding | undefined;

  protected emit(data: Buffer): void {
    if (this.closed || data.length === 0) return;
    if (this.dataListeners.size === 0) {
      this.outbox.push(data);
      return;
    }
    for (const listener of this.dataListeners) listener(data);
  }

  onData(listener: (data: Buffer) => void): () => void {
    this.dataListeners.add(listener);
    if (this.outbox.length > 0) {
      // Detach the queue before invoking a reader that may register another one.
      const waiting = this.outbox;
      this.outbox = [];
      for (const chunk of waiting) listener(chunk);
    }
    return () => this.dataListeners.delete(listener);
  }

  onClose(listener: () => void): () => void {
    if (this.closed) {
      // Leave the caller time to consume the screen and cancel the subscription.
      let wanted = true;
      queueMicrotask(() => {
        if (wanted) listener();
      });
      return () => {
        wanted = false;
      };
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  ending(): TerminalEnding | undefined {
    return this.end;
  }

  /** Detach the tab while the program keeps running on the server. */
  close(): void {
    this.finish(undefined);
  }

  lost(message: string): void {
    this.finish({ reason: 'disconnected', message });
  }

  protected abstract finish(end: TerminalEnding | undefined): void;

  /** Preserve unread output for a reader that arrives after the program exits. */
  protected clearListeners(): void {
    this.dataListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
  }
}
