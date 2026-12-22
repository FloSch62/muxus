/**
 * Imperative handles for mounted terminals, keyed by tab id. UI outside the
 * terminal component (TopBar menu, tab context menus) acts on the active
 * terminal through its handle; the component registers on mount and
 * unregisters on dispose.
 */
export interface TerminalAnchorPosition {
  top: number;
  left: number;
}

export interface TerminalHandle {
  focus(): void;
  /** Viewport position immediately below the terminal cursor. */
  cursorAnchorPosition(): TerminalAnchorPosition | undefined;
  /** Write raw input directly to this terminal's PTY transport. */
  sendInput(data: string | Uint8Array<ArrayBuffer>): boolean;
  /** Keystrokes as xterm.js encodes them, sent with this host's keys and echoed if it asks. */
  sendKeyboardInput(data: string | Uint8Array<ArrayBuffer>): boolean;
  /** Type text as keyboard input (never bracketed), paced like the host's pastes. */
  typeText(text: string): boolean;
  /** Clear screen + scrollback. */
  clear(): void;
  selectAll(): void;
  hasSelection(): boolean;
  getSelection(): string;
  /** Drop the selection; one that Find made stays for the next search to go on from. */
  clearSelection(): void;
  /** Plain-text scrollback + screen contents. */
  bufferText(): string;
  /** Up to `count` of the latest non-blank lines, ending at the cursor. */
  recentLines(count: number): string[];
  /** Standalone HTML document of the buffer with colors preserved. */
  bufferHtml(): string;
  /** Persist the latest screen + scrollback before handing this tab to another window. */
  persistSnapshot(): Promise<void>;
  /** Freeze server output and drain xterm's write queue before taking that snapshot. */
  prepareTransfer(): Promise<boolean>;
  /** Resume server output when a prepared transfer is abandoned. */
  cancelTransfer(): void;
  zoomIn(): void;
  zoomOut(): void;
  zoomReset(): void;
  /** Current zoom as a percentage (100 = preference font size). */
  zoomPercent(): number;
  paste(text: string): void;
  /** Read and paste the current clipboard, including images in SSH and local terminals. */
  pasteClipboard(): void;
  /** Paste without a preview, paced by this session's host settings. */
  sendPaste(text: string): boolean;
  /** Stop this session's paced paste, if one is running. */
  cancelPaste(): void;
  /**
   * Start/stop/pause persistence, change input capture, or start/stop the
   * log file (`logFilePath` is appended to; absent uses a generated name).
   */
  setLogging(patch: {
    enabled?: boolean;
    paused?: boolean;
    captureInput?: boolean;
    logToFile?: boolean;
    logFilePath?: string;
  }): boolean;
  /** Send BREAK to this session alone; false while it is not attached. */
  sendBreak(): boolean;
  /** Stop the host's running login sequence; the session stays open. */
  cancelLoginSequence(): boolean;
}

const handles = new Map<string, TerminalHandle>();

export function registerTerminal(tabId: string, handle: TerminalHandle): () => void {
  handles.set(tabId, handle);
  return () => {
    if (handles.get(tabId) === handle) handles.delete(tabId);
  };
}

export function terminalHandle(tabId: string | null | undefined): TerminalHandle | undefined {
  return tabId ? handles.get(tabId) : undefined;
}
