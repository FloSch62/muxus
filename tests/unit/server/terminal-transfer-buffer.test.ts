import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterGathering, OutputBurst } from '../../../server/src/transports/output-burst.js';
import { BACKPRESSURE_HIGH } from '../../../server/src/ws/terminal-channel.js';
import { TransferableTerminalSocket } from '../../../server/src/ws/terminal-socket.js';

it('replays only the retained tail of an oversized detached terminal write', () => {
  const source = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 3, bufferedAmount: 0 });
  const send = vi.fn<(data: Buffer, options: { binary: boolean }) => void>();
  const destination = Object.assign(new EventEmitter(), {
    OPEN: 1, readyState: 1, bufferedAmount: 0, send, close: vi.fn(),
  });
  const terminal = new TransferableTerminalSocket('terminal-1', source as never);
  source.emit('close', 1006, Buffer.alloc(0));

  terminal.send(Buffer.from('older bytes'), { binary: true });
  const frame = Buffer.alloc(BACKPRESSURE_HIGH + 31, '0123456789');
  const expected = Buffer.from(frame.subarray(31));
  terminal.send(frame, { binary: true });
  frame.fill(0); // The producer can reuse its write buffer.
  expect(terminal.bufferedAmount).toBe(BACKPRESSURE_HIGH);

  expect(terminal.attach(destination as never, 80, 24)).toBe(true);
  expect(send).toHaveBeenCalledOnce();
  const [replay, options] = send.mock.calls[0]!;
  expect(replay.equals(expected)).toBe(true);
  expect(options.binary).toBe(true);
  expect(terminal.bufferedAmount).toBe(0);
  terminal.close();
});

describe('gathered output', () => {
  afterEach(() => vi.useRealTimers());

  function window() {
    const sent: string[] = [];
    const socket = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      bufferedAmount: 0,
      send: (data: Buffer | string) => sent.push(data.toString()),
      close: vi.fn(),
    });
    const control = (op: string) => socket.emit('message', Buffer.from(JSON.stringify({ op })), false);
    return { sent, socket, control };
  }

  function terminal() {
    vi.useFakeTimers();
    const source = window();
    const facade = new TransferableTerminalSocket('terminal-1', source.socket as never);
    const output = (...chunks: string[]) => {
      for (const chunk of chunks) facade.send(Buffer.from(chunk), { binary: true });
    };
    return { ...source, facade, output };
  }

  it('sends the first pieces at once and what keeps following closely as one frame', () => {
    const { sent, facade, output } = terminal();
    output('1', '2', '3', 'a', 'b', 'c');
    expect(sent).toEqual(['1', '2', '3']);
    expect(facade.bufferedAmount).toBe(3);
    vi.runOnlyPendingTimers();
    expect(sent).toEqual(['1', '2', '3', 'abc']);
    expect(facade.bufferedAmount).toBe(0);

    // Close behind the frame the flood goes on; after a pause it is over.
    output('d', 'e');
    expect(sent).toHaveLength(4);
    vi.advanceTimersByTime(2);
    output('f', 'g', 'h', 'i');
    expect(sent.slice(4)).toEqual(['de', 'f', 'g', 'h']);
    facade.close();
  });

  it('waits for no timer on Windows, where the shortest takes 15 ms', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const [then, never] = [vi.fn(), vi.fn()];
    afterGathering(then, false, 'win32');
    afterGathering(never, false, 'win32')();
    expect(then).not.toHaveBeenCalled();
    await new Promise((resolve) => setImmediate(resolve));
    expect(then).toHaveBeenCalledOnce();
    expect(never).not.toHaveBeenCalled();
  });

  it('gathers a flood by timer there too, once it is longer than a screen', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const burst = new OutputBurst();
    for (let piece = 0; piece < 200; piece++) burst.add();
    expect(burst.flood).toBe(false);
    burst.add();
    expect(burst.flood).toBe(true);

    const then = vi.fn();
    afterGathering(then, burst.flood, 'win32');
    await new Promise((resolve) => setImmediate(resolve));
    expect(then).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(then).toHaveBeenCalledOnce();

    burst.add();
    expect(burst.flood).toBe(false);
  });

  it('never slows the program down while no window is there', () => {
    const { socket, facade, output } = terminal();
    output('1', '2', '3', 'a');
    socket.readyState = 3;
    const piece = 'x'.repeat(64 * 1024);
    for (let sent = 0; sent < BACKPRESSURE_HIGH * 2; sent += piece.length) output(piece);
    expect(facade.bufferedAmount).toBeLessThanOrEqual(BACKPRESSURE_HIGH);
    facade.close();
  });

  it('does not hold back large output', () => {
    const { sent, facade, output } = terminal();
    const large = 'x'.repeat(128 * 1024);
    output('1', '2', '3', 'a', large, large);
    expect(sent).toEqual(['1', '2', '3', `a${large}`, large]);
    facade.close();
  });

  it('sends output before the control message or the close that follows it', () => {
    const { sent, socket, facade, output } = terminal();
    output('1', '2', '3', 'a', 'b');
    facade.send('{"op":"exit"}');
    output('c');
    facade.close();
    expect(sent).toEqual(['1', '2', '3', 'ab', '{"op":"exit"}', 'c']);
    expect(socket.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('loses and reorders nothing when the terminal moves to another window', () => {
    const { sent, facade, control, output } = terminal();
    output('1', '2', '3', 'a', 'b');
    control('prepare-transfer');
    expect(sent).toEqual(['1', '2', '3', 'ab', '{"op":"transfer-ready"}']);
    output('c', 'd');
    const next = window();
    facade.attach(next.socket as never, 80, 24);
    output('e');
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(5);
    expect(next.sent.join('')).toBe('cde');
    facade.close();
  });

  it('keeps gathered output for the window that returns, and through a cancelled move', () => {
    const { sent, socket, facade, control, output } = terminal();
    control('prepare-transfer');
    output('1', '2', '3', 'a', 'b');
    control('cancel-transfer');
    output('c', 'd');
    vi.advanceTimersByTime(1);
    expect(sent.slice(1).join('')).toBe('123abcd');

    output('e', 'f');
    socket.readyState = 3;
    socket.emit('close', 1006, Buffer.alloc(0));
    const next = window();
    facade.attach(next.socket as never, 80, 24);
    expect(sent.concat(next.sent).slice(1).join('')).toBe('123abcdef');
    facade.close();
  });
});
