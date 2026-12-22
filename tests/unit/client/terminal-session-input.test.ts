import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachTerminalInput } from '../../../client/src/components/terminal/terminal-input.js';
import { hostTerminalInputModes } from '../../../client/src/terminal/input-modes.js';
import { terminalHandle } from '../../../client/src/terminal/terminal-registry.js';

// The browser addon needs a real window. Its OSC handlers have a dedicated suite.
vi.mock('../../../client/src/terminal/osc52-clipboard.js', () => ({ attachOsc52Clipboard: vi.fn() }));

type Options = Parameters<typeof attachTerminalInput>[0];

function setup(term: object = {}) {
  const sent: (string | Uint8Array)[] = [];
  const socket = {
    readyState: WebSocket.OPEN,
    send: (frame: string | Uint8Array) => sent.push(frame),
  } as unknown as WebSocket;
  const drained: Array<() => void> = [];
  const wsRef = { current: socket as WebSocket | null };
  let ready = false;
  let starting = false;
  let delay = 0;
  const sessionPasteRef: Options['clipboard']['sessionPasteRef'] = { current: null };
  const input = attachTerminalInput({
    tabId: 'live',
    term: {
      modes: { bracketedPasteMode: false },
      loadAddon() {},
      write: (_: string, done?: () => void) => { if (done) drained.push(done); },
      ...term,
    } as unknown as Options['term'],
    serialize: {} as Options['serialize'],
    display: {
      wsRef, zoomRef: { current: 0 }, findHighlightsRef: { current: null }, applyZoom: vi.fn(),
      currentPastePacing: () => ({ lineDelayMs: delay, charDelayMs: 0 }),
      currentInputModes: () => hostTerminalInputModes({ enterKey: 'lf' }),
    },
    clipboard: { pasteFromClipboard: vi.fn(), sessionPasteRef },
    isReady: () => ready,
    isStarting: () => starting,
    reconnect: () => false,
    announceLogFileRef: { current: false },
    cancelLoginSequence: () => true,
  });
  return {
    input, sent, drained, sessionPasteRef, wsRef, handle: terminalHandle('live')!,
    ready: () => { ready = true; input.flushPendingInput(); },
    setStarting: (value: boolean) => { starting = value; },
    setDelay: (value: number) => { delay = value; },
  };
}

afterEach(() => vi.useRealTimers());

describe('Ctrl+C while a terminal connects', () => {
  it('ends the attempt instead of waiting for the shell, and goes to the shell once there is one', () => {
    let type: (data: string) => void = () => undefined;
    const { input, sent, ready } = setup({
      onKey: () => ({ dispose() {} }),
      onData: (listener: (data: string) => void) => {
        type = listener;
        return { dispose() {} };
      },
      onBinary: () => ({ dispose() {} }),
    });
    let connecting = true;
    const cancel = vi.fn(() => connecting);
    const stop = input.listen(false, vi.fn(), cancel);
    try {
      type('l');
      type('\x03');
      expect(cancel).toHaveBeenCalledOnce();
      connecting = false;
      ready();
      type('\x03');
      expect(sent).toEqual([new TextEncoder().encode('l'), Uint8Array.of(3)]);
    } finally {
      stop();
      input.dispose();
    }
  });
});

describe('terminal session input', () => {
  it('queues keys and paced paste frames in arrival order, then reads host preferences live', () => {
    const { handle, sent, ready, input, setDelay } = setup();
    try {
      expect(handle.sendKeyboardInput('\r')).toBe(true);
      setDelay(80);
      expect(handle.sendPaste('one\ntwo')).toBe(true);
      setDelay(0);
      expect(handle.typeText('queued')).toBe(true);
      expect(sent).toEqual([]);
      ready();
      expect(sent[0]).toEqual(Uint8Array.of(10));
      expect(JSON.parse(sent[1] as string)).toMatchObject({ op: 'paste', lineDelayMs: 80, enterKey: 'lf' });
      expect(JSON.parse(sent[2] as string)).toMatchObject({ text: 'queued', lineDelayMs: 0 });
      input.finishPaste();
      expect(handle.typeText('direct')).toBe(true);
      expect(sent[3]).toEqual(new TextEncoder().encode('direct'));
    } finally {
      input.dispose();
    }
  });

  it('keeps what is typed before the socket has asked for its session', () => {
    const { handle, input, sent, ready, wsRef, setStarting } = setup();
    try {
      const socket = wsRef.current;
      wsRef.current = null;
      setStarting(true);
      expect(handle.typeText('early')).toBe(true);
      expect(sent).toEqual([]);
      wsRef.current = socket;
      setStarting(false);
      ready();
      expect(sent).toEqual([new TextEncoder().encode('early')]);
    } finally {
      input.dispose();
    }
  });

  it('limits type-ahead to 64 KiB, flushes only once and rejects detached input', () => {
    const { handle, input, sent, ready, wsRef } = setup();
    try {
      handle.sendInput('x'.repeat(65536));
      handle.sendInput('overflow');
      ready();
      ready();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toHaveLength(65536);
      wsRef.current = null;
      expect(handle.sendInput('no socket')).toBe(false);
      expect(handle.sendBreak()).toBe(false);
    } finally {
      input.dispose();
    }
  });

  it('waits for xterm to drain and ignores stale acknowledgements after a cancellation', async () => {
    const { handle, input, drained, sessionPasteRef } = setup();
    const first = handle.prepareTransfer();
    input.transferReady();
    handle.cancelTransfer();
    const second = handle.prepareTransfer();
    drained.shift()!();
    input.transferReady();
    drained.shift()!();
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    const last = handle.prepareTransfer();
    input.dispose();
    expect(await last).toBe(false);
    expect(terminalHandle('live')).toBeUndefined();
    expect(sessionPasteRef.current).toBeNull();
  });

  it('resumes output on transfer timeout', async () => {
    vi.useFakeTimers();
    const { handle, input, sent } = setup();
    try {
      const transfer = handle.prepareTransfer();
      vi.advanceTimersByTime(5000);
      expect(await transfer).toBe(false);
      expect(sent).toEqual(['{"op":"prepare-transfer"}', '{"op":"cancel-transfer"}']);
    } finally {
      input.dispose();
    }
  });
});
