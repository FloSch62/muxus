import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachTerminalInput } from '../../../client/src/components/terminal/terminal-input.js';
import { hostTerminalInputModes } from '../../../client/src/terminal/input-modes.js';
import { registerTerminal, terminalHandle } from '../../../client/src/terminal/terminal-registry.js';
import { useMultiExecStore } from '../../../client/src/state/multi-exec.js';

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
      wsRef, zoomRef: { current: 0 }, findRef: { current: null }, applyZoom: vi.fn(),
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

describe('input that no key made', () => {
  function listening() {
    let key: (event: object) => void = () => undefined;
    let data: (text: string) => void = () => undefined;
    let binary: (text: string) => void = () => undefined;
    const none = { dispose() {} };
    const session = setup({
      onKey: (listener: typeof key) => { key = listener; return none; },
      onData: (listener: typeof data) => { data = listener; return none; },
      onBinary: (listener: typeof binary) => { binary = listener; return none; },
      paste: (text: string) => data(text),
    });
    const ended = vi.fn();
    const stop = session.input.listen(false, ended, () => false);
    return {
      ...session,
      ended,
      emit: (text: string) => data(text),
      emitBinary: (text: string) => binary(text),
      press: (text: string) => {
        key({ domEvent: {} });
        data(text);
      },
      stop: () => {
        stop();
        session.input.dispose();
      },
    };
  }

  it('keeps answers with the session that asked and mirrors everything else', () => {
    const mirrored: unknown[] = [];
    const unregister = registerTerminal('other', {
      sendKeyboardInput: (text: string) => mirrored.push(text) > 0,
    } as unknown as Parameters<typeof registerTerminal>[1]);
    useMultiExecStore.getState().setSelection(['live', 'other']);
    const { ready, sent, emit, emitBinary, press, stop } = listening();
    try {
      ready();
      const answers = ['\x1b[1;2R', '\x1b[?62;4;9;22c', '\x1b[I'];
      answers.forEach(emit);
      expect(sent).toEqual(answers.map((answer) => new TextEncoder().encode(answer)));
      expect(mirrored).toEqual([]);

      // Shift+F3 and Ctrl+F3 look like a cursor position.
      const keys = ['a', '\x1b[A', '\x1bOR', '\x1b[1;2R', '\x1b[1;5R', '\x1b[H', '\x1b[3~'];
      keys.forEach(press);
      const others = ['日本', '\x1b[<0;10;5M', '\x1b[A'];
      others.forEach(emit);
      emitBinary('\x1b[M !!');
      expect(mirrored).toEqual([...keys, ...others, new TextEncoder().encode('\x1b[M !!')]);
    } finally {
      stop();
      unregister();
      useMultiExecStore.getState().setSelection([]);
    }
  });

  it('does not count the wheel as a key in an ended session', () => {
    const { wsRef, ended, emit, press, sessionPasteRef, stop } = listening();
    try {
      wsRef.current = null;
      // On the alternate screen, in both cursor key modes.
      emit('\x1b[A');
      emit('\x1bOB');
      expect(ended).not.toHaveBeenCalled();

      press('\x1b[A');
      press('\x1b[1;2R');
      emit('日本');
      sessionPasteRef.current!('\x1b[31m', { source: true });
      expect(ended.mock.calls).toEqual([['\x1b[A'], ['\x1b[1;2R'], ['日本'], ['\x1b[31m']]);
    } finally {
      stop();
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
