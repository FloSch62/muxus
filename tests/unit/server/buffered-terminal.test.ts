import { expect, it, onTestFinished, vi } from 'vitest';
import { RexTerminal } from '../../../server/src/rex/terminal.js';
import { TmuxHosts } from '../../../server/src/tmux/hosts.js';
import { FakeRex } from './rex-fake.js';
import { FakeTmux } from './tmux-fake.js';

async function openPane() {
  const tmux = new FakeTmux();
  const hosts = new TmuxHosts();
  onTestFinished(() => hosts.close());
  return hosts.attach(
    { key: 'connection', run: tmux.run, open: tmux.open },
    { create: true, sessionName: 'work', cols: 80, rows: 24 },
  );
}

it('replays each queued chunk once, even if another reader joins during replay', async () => {
  const pane = await openPane();
  pane.output(Buffer.from('a'));
  pane.output(Buffer.alloc(0));
  pane.output(Buffer.from('b'));
  const early: string[] = [];
  const late: string[] = [];
  let stopLate: (() => void) | undefined;
  const stopEarly = pane.onData((data) => {
    early.push(data.toString());
    stopLate ??= pane.onData((chunk) => late.push(chunk.toString()));
  });

  pane.output(Buffer.from('live'));
  expect(early).toEqual([expect.stringContaining('\x1bc'), 'a', 'b', 'live']);
  expect(late).toEqual(['live']);
  stopEarly();
  stopLate!();
  pane.output(Buffer.from('gap'));
  pane.onData((data) => late.push(data.toString()));
  expect(late).toEqual(['live', 'gap']);
});

it('preserves unread output through shutdown and lets a late reader cancel the close callback', async () => {
  const pane = await openPane();
  pane.output(Buffer.from('final'));
  pane.lost('disconnected');
  pane.output(Buffer.from('ignored'));
  pane.close();
  const events: string[] = [];
  pane.onClose(() => events.push('closed'));
  pane.onClose(() => events.push('cancelled'))();
  pane.onData((data) => events.push(data.toString()));
  expect(events).toEqual([expect.stringContaining('\x1bc'), 'final']);
  await Promise.resolve();
  expect(events.slice(1)).toEqual(['final', 'closed']);
  expect(pane.ending()).toEqual({ reason: 'disconnected', message: 'disconnected' });
});

it('reports a rejected Rex write only to active error listeners after releasing the session', async () => {
  const rex = await FakeRex.start();
  onTestFinished(() => rex.stop());
  const block = rex.addBlock('shell', 'screen');
  const session = rex.addSession('work', [{ blocks: [block] }]);
  const terminal = await RexTerminal.attach({
    dial: rex.dial,
    client: { name: 'Muxus', version: '0.0.0-test' },
    sessionId: session.id,
    blockId: block.id,
    cols: 80,
    rows: 24,
  });
  const closed = vi.fn();
  const cancelled = vi.fn();
  const failed = vi.fn();
  terminal.onClose(closed);
  terminal.onError(cancelled)();
  terminal.onError(failed);
  rex.refuse('write');
  terminal.write(Buffer.from('a'));
  await terminal.drain();
  expect(failed).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
  expect(cancelled).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  terminal.close();
  expect(closed).not.toHaveBeenCalled();
});
