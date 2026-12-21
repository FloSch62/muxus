import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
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
