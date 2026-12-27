import type { Terminal } from '@xterm/xterm';
import type { SerializeAddon } from '@xterm/addon-serialize';
import {
  type PastePacing,
  isPacedPaste,
  MAX_PACED_PASTE_LENGTH,
  pastePacingFor,
  terminalPasteData,
  withEnterKey,
} from '@muxus/shared';
import { copyToClipboard } from '../../clipboard.js';
import { IS_MAC } from '../../platform.js';
import { showToast } from '../../state/toast.js';
import { broadcastTerminalInput } from '../../state/multi-exec.js';
import { usePasteProgressStore } from '../../state/paste-progress.js';
import { usePrefsStore } from '../../state/prefs.js';
import type { Find } from '../../terminal/find.js';
import { attachOsc52Clipboard } from '../../terminal/osc52-clipboard.js';
import { isGraphicsReply, isTerminalReply } from '../../terminal/rex-replies.js';
import { registerTerminal } from '../../terminal/terminal-registry.js';
import { typedInput } from '../../terminal/typed-input.js';
import { keyboardInputData, localEchoText, type TerminalInputModes } from '../../terminal/input-modes.js';
import { terminalSelectionText } from '../../terminal/selection-text.js';
import { bufferText } from '../../terminal/buffer-text.js';
import { normalizeTerminalKeyboardInput } from '../../terminal/keyboard-input.js';
import { putTerminalSnapshot, serializeScrollback } from '../../terminal/scrollback-snapshots.js';
import type { TerminalClipboardPayload } from '../../terminal/clipboard-paste.js';

/** Type-ahead held for a session that has not finished connecting. */
const PENDING_INPUT_LIMIT = 64 * 1024;
const TRANSFER_PREPARE_TIMEOUT_MS = 5_000;
const CTRL_C = '\x03';

/**
 * The last non-blank lines at or above the cursor — usually the prompt and
 * the output just before it. The scan stops one screen up, so a freshly
 * cleared terminal reads as empty instead of walking the whole scrollback.
 */
function recentLines(term: Terminal, count: number): string[] {
  const buffer = term.buffer.active;
  const cursorLine = buffer.baseY + buffer.cursorY;
  const lines: string[] = [];
  for (let y = cursorLine; y >= 0 && y > cursorLine - term.rows && lines.length < count; y--) {
    const text = buffer.getLine(y)?.translateToString(true) ?? '';
    if (text.trim()) lines.unshift(text);
  }
  return lines;
}

export interface SessionPasteOptions {
  /** The preview's line delay, in place of the host's. */
  lineDelayMs?: number;
  /** The paste was made in this terminal rather than mirrored into it. */
  source?: boolean;
}

/** Bind input and terminal actions to a single xterm instance, across socket reattachments. */
export function attachTerminalInput({
  tabId,
  term,
  serialize,
  display,
  clipboard,
  isReady,
  isStarting,
  reconnect,
  announceLogFileRef,
  cancelLoginSequence,
}: {
  tabId: string;
  term: Terminal;
  serialize: SerializeAddon;
  display: {
    wsRef: React.RefObject<WebSocket | null>;
    zoomRef: React.RefObject<number>;
    findRef: React.RefObject<Find | null>;
    applyZoom: (action: 'in' | 'out' | 'reset') => void;
    currentPastePacing: () => PastePacing;
    currentInputModes: () => TerminalInputModes;
  };
  clipboard: {
    sessionPasteRef: React.RefObject<((text: string, options?: SessionPasteOptions) => boolean) | null>;
    pasteFromClipboard: (capture?: (signal: AbortSignal) => Promise<TerminalClipboardPayload>) => void;
  };
  isReady: () => boolean;
  /** Whether a socket is open or opening that has not asked for its session yet. */
  isStarting: () => boolean;
  reconnect: () => boolean;
  announceLogFileRef: React.RefObject<boolean>;
  cancelLoginSequence: () => boolean;
}) {
  const { wsRef, zoomRef, applyZoom, currentPastePacing, currentInputModes } = display;
  const { pasteFromClipboard, sessionPasteRef } = clipboard;
  let suppressNextInputBroadcast = false;
  const encoder = new TextEncoder();
  // A paced paste went out and the backend has not reported it finished.
  let pacedPastePending = false;
  // The server ignores input until the session exists, so keystrokes typed
  // into a pane that is still connecting wait here and go out the moment it
  // is ready — the type-ahead every real terminal gives you, which matters
  // most right after a split.
  // Paced pastes wait here as their JSON frames, in order with the keystrokes.
  let pendingInput: Array<string | Uint8Array<ArrayBuffer>> = [];
  let pendingInputBytes = 0;
  const flushPendingInput = () => {
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    for (const chunk of pendingInput) socket.send(chunk);
    pendingInput = [];
    pendingInputBytes = 0;
  };
  /** Whether there is a session to type into, or one that still starts. */
  const hasSession = (): boolean => {
    const socket = wsRef.current;
    return isStarting() || (!!socket && socket.readyState <= WebSocket.OPEN);
  };
  const sendFrame = (frame: string | Uint8Array<ArrayBuffer>): boolean => {
    if (!hasSession()) return false;
    const socket = wsRef.current;
    if (isReady() && socket?.readyState === WebSocket.OPEN) {
      socket.send(frame);
      return true;
    }
    if (pendingInputBytes + frame.length <= PENDING_INPUT_LIMIT) {
      pendingInput.push(frame);
      pendingInputBytes += frame.length;
    }
    return true;
  };
  const sendInput = (data: string | Uint8Array<ArrayBuffer>): boolean =>
    sendFrame(typeof data === 'string' ? encoder.encode(data) : data);

  // Shows what was sent when the host does not echo it; nothing extra is sent.
  const echoInput = (text: string) => {
    if (!currentInputModes().localEcho) return;
    const shown = localEchoText(text);
    if (shown) term.write(shown);
  };

  // Keystrokes typed here or mirrored from another terminal, with this host's keys.
  const sendKeyboardInput = (data: string | Uint8Array<ArrayBuffer>): boolean => {
    if (typeof data !== 'string') return sendInput(data);
    if (!sendInput(keyboardInputData(data, currentInputModes()))) return false;
    echoInput(data);
    return true;
  };

  // A paste typed in at the host's pace is paced by the backend, whose
  // timers keep running while this window is hidden. Bracketed paste mode
  // is this terminal's own, so the markers fit the program reading it.
  const pasteIntoSession = (
    text: string,
    { lineDelayMs, source = false }: SessionPasteOptions = {},
  ): boolean => {
    if (!text) return true;
    const pacing = pastePacingFor(currentPastePacing(), term.modes.bracketedPasteMode);
    if (lineDelayMs !== undefined) pacing.lineDelayMs = lineDelayMs;
    const bracketed = term.modes.bracketedPasteMode;
    const { enterKey } = currentInputModes();
    if (!isPacedPaste(pacing)) {
      if (!source) {
        if (!sendInput(terminalPasteData(text, bracketed, enterKey))) return false;
        echoInput(text);
        return true;
      }
      // xterm's own paste, as without pacing; an ended session takes it as
      // the key that reconnects.
      const live = hasSession();
      suppressNextInputBroadcast = true;
      term.paste(text);
      if (live) echoInput(text);
      return live;
    }
    if (text.length > MAX_PACED_PASTE_LENGTH) {
      if (source) showToast('error', 'This paste is too long to send with a delay. Paste it in parts.');
      return false;
    }
    const message = {
      op: 'paste',
      text,
      bracketed,
      ...pacing,
      ...(enterKey === 'cr' ? {} : { enterKey }),
    };
    if (!sendFrame(JSON.stringify(message))) {
      if (source) reconnect();
      return false;
    }
    pacedPastePending = true;
    echoInput(text);
    if (source) term.scrollToBottom();
    return true;
  };
  sessionPasteRef.current = pasteIntoSession;

  // Saved commands are typed, never bracketed, at the host's paste pace.
  const typeIntoSession = (text: string): boolean => {
    const behindPaste = pacedPastePending || tabId in usePasteProgressStore.getState().byTab;
    const input = typedInput(text, currentPastePacing(), behindPaste, currentInputModes().enterKey);
    if (input.kind === 'direct') {
      if (!input.data) return true;
      if (!sendInput(input.data)) return false;
    } else {
      if (!sendFrame(JSON.stringify(input.message))) return false;
      if (isPacedPaste(input.message)) pacedPastePending = true;
    }
    echoInput(text);
    return true;
  };

  attachOsc52Clipboard(
    term,
    (text) => {
      void copyToClipboard(text);
    },
    () => usePrefsStore.getState().allowOsc52ClipboardWrite,
    (data) => {
      sendInput(data);
    },
  );

  let transferPreparation: {
    resolve: (prepared: boolean) => void;
    timer: ReturnType<typeof setTimeout>;
  } | undefined;
  const settleTransferPreparation = (prepared: boolean) => {
    const pending = transferPreparation;
    if (!pending) return;
    transferPreparation = undefined;
    clearTimeout(pending.timer);
    pending.resolve(prepared);
  };

  const unregister = registerTerminal(tabId, {
    focus: () => term.focus(),
    cursorAnchorPosition: () => {
      const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
      if (!screen || term.cols <= 0 || term.rows <= 0) return undefined;
      const bounds = screen.getBoundingClientRect();
      const cursor = term.buffer.active;
      const column = Math.min(Math.max(cursor.cursorX, 0), term.cols - 1);
      const row = Math.min(Math.max(cursor.cursorY, 0), term.rows - 1);
      return {
        left: Math.round(bounds.left + ((column + 0.5) * bounds.width) / term.cols),
        top: Math.round(bounds.top + ((row + 1) * bounds.height) / term.rows),
      };
    },
    sendInput,
    sendKeyboardInput,
    typeText: typeIntoSession,
    clear: () => term.clear(),
    selectAll: () => term.selectAll(),
    hasSelection: () => term.hasSelection(),
    getSelection: () => terminalSelectionText(term),
    clearSelection: () => {
      if (!display.findRef.current?.selected()) term.clearSelection();
    },
    bufferText: () => bufferText(term.buffer.active),
    recentLines: (count) => recentLines(term, count),
    bufferHtml: () => serialize.serializeAsHTML({ includeGlobalBackground: true }),
    persistSnapshot: async () => {
      if (!usePrefsStore.getState().restoreScrollback) return;
      const data = serializeScrollback(serialize);
      if (data !== undefined) await putTerminalSnapshot(tabId, data);
    },
    prepareTransfer: () => {
      const socket = wsRef.current;
      if (
        transferPreparation ||
        !socket ||
        socket.readyState !== WebSocket.OPEN
      ) {
        return Promise.resolve(false);
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (transferPreparation?.resolve !== resolve) return;
          transferPreparation = undefined;
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ op: 'cancel-transfer' }));
          }
          resolve(false);
        }, TRANSFER_PREPARE_TIMEOUT_MS);
        transferPreparation = { resolve, timer };
        socket.send(JSON.stringify({ op: 'prepare-transfer' }));
      });
    },
    cancelTransfer: () => {
      settleTransferPreparation(false);
      const socket = wsRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ op: 'cancel-transfer' }));
      }
    },
    zoomIn: () => applyZoom('in'),
    zoomOut: () => applyZoom('out'),
    zoomReset: () => applyZoom('reset'),
    zoomPercent: () => {
      const base = usePrefsStore.getState().monoFontSize;
      return Math.round(((base + zoomRef.current) / base) * 100);
    },
    paste: (text) =>
      pasteFromClipboard(() => Promise.resolve({ kind: 'text', text })),
    pasteClipboard: pasteFromClipboard,
    sendPaste: (text) => pasteIntoSession(text),
    cancelPaste: () => {
      const socket = wsRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ op: 'paste-cancel' }));
      }
    },
    setLogging: (patch) => {
      const socket = wsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      if (patch.logToFile) announceLogFileRef.current = true;
      socket.send(JSON.stringify({ op: 'set-logging', ...patch }));
      return true;
    },
    sendBreak: () => {
      const socket = wsRef.current;
      if (!isReady() || !socket || socket.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify({ op: 'send-break' }));
      return true;
    },
    cancelLoginSequence,
  });

  function transferReady() {
    const pending = transferPreparation;
    if (pending) {
      // WebSocket frames are ordered, but xterm applies writes
      // asynchronously. Drain all pre-freeze output before snapshotting.
      term.write('', () => {
        if (transferPreparation === pending) settleTransferPreparation(true);
      });
    }
  }

  function listen(
    mutedReplies: boolean,
    handleEndedSessionInput: (data: string) => void,
    cancelConnecting: () => boolean,
  ) {
    // onKey fires synchronously before onData and carries the DOM event that
    // produced the encoded bytes. Keep it only long enough to normalize that
    // one emission; protocol replies and programmatic input have no key event.
    let inputKeyEvent: KeyboardEvent | undefined;
    const onKey = term.onKey(({ domEvent }) => {
      inputKeyEvent = domEvent;
    });
    const onData = term.onData((data) => {
      // The server has answered the picture already.
      if (mutedReplies && isGraphicsReply(data)) return;
      const normalized = normalizeTerminalKeyboardInput(data, inputKeyEvent, IS_MAC);
      const keyed = inputKeyEvent !== undefined;
      inputKeyEvent = undefined;
      // xterm's own paste of an unpaced paste, which mirrored terminals paste themselves.
      const pasted = suppressNextInputBroadcast;
      suppressNextInputBroadcast = false;
      if (data === CTRL_C && !pasted && cancelConnecting()) return;
      const sent = pasted
        ? sendInput(
            term.modes.bracketedPasteMode
              ? normalized
              : withEnterKey(normalized, currentInputModes().enterKey),
          )
        : sendKeyboardInput(normalized);
      if (sent) {
        // An answer is for the session that asked.
        if (!pasted && (keyed || !isTerminalReply(normalized))) broadcastTerminalInput(tabId, normalized);
      } else if (keyed || pasted || !normalized.startsWith('\x1b')) {
        // On the alternate screen a program left, the wheel sends arrows, which are no key press.
        handleEndedSessionInput(normalized);
      }
    });
    const onBinary = term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i) & 0xff;
      if (sendInput(bytes)) broadcastTerminalInput(tabId, bytes);
      else reconnect();
    });
    return () => {
      onKey.dispose();
      onData.dispose();
      onBinary.dispose();
    };
  }

  return {
    sendInput,
    flushPendingInput,
    listen,
    transferReady,
    finishPaste() {
      pacedPastePending = false;
    },
    dispose() {
      settleTransferPreparation(false);
      unregister();
      if (sessionPasteRef.current === pasteIntoSession) sessionPasteRef.current = null;
    },
  };
}
