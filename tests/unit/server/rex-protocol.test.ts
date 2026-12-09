import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RexControl } from '../../../server/src/rex/control.js';
import { RexDataStream } from '../../../server/src/rex/data-stream.js';
import { RexError, isRexError, type RexStreamMessage } from '../../../server/src/rex/protocol.js';
import { SnapshotError, SnapshotSkipper, crc32c } from '../../../server/src/rex/snapshot.js';
import { RexStreamFilter } from '../../../server/src/rex/stream-filter.js';
import { FakeRex, snapshotBytes } from './rex-fake.js';

const CLIENT = { name: 'Muxus', version: '0.0.0-test' };

describe('crc32c', () => {
  it('matches the check value of the Castagnoli polynomial', () => {
    expect(crc32c(Buffer.from('123456789')).toString(16)).toBe('e3069283');
  });

  it('continues from an earlier part', () => {
    const whole = crc32c(Buffer.from('hello, snapshot'));
    expect(crc32c(Buffer.from(', snapshot'), crc32c(Buffer.from('hello')))).toBe(whole);
  });
});

describe('SnapshotSkipper', () => {
  const snapshot = snapshotBytes([Buffer.from('first record'), Buffer.alloc(3000, 7), Buffer.alloc(0)]);

  it('hands back what follows the snapshot', () => {
    const skipper = new SnapshotSkipper();
    const rest = skipper.push(Buffer.concat([snapshot, Buffer.from('prompt$ ')]));
    expect(skipper.done).toBe(true);
    expect(rest?.toString()).toBe('prompt$ ');
    expect(skipper.skipped).toBe(snapshot.length);
  });

  it('gives nothing back when the stream ends with the snapshot', () => {
    const skipper = new SnapshotSkipper();
    expect(skipper.push(snapshot)).toBeUndefined();
    expect(skipper.done).toBe(true);
  });

  it('reads a snapshot cut anywhere', () => {
    const stream = Buffer.concat([snapshot, Buffer.from('after')]);
    for (const size of [1, 2, 7, 10, 11, 64, 1000]) {
      const skipper = new SnapshotSkipper();
      const after: Buffer[] = [];
      for (let offset = 0; offset < stream.length; offset += size) {
        const rest = skipper.done ? stream.subarray(offset, offset + size) : skipper.push(stream.subarray(offset, offset + size));
        if (rest) after.push(rest);
      }
      expect(Buffer.concat(after).toString(), `chunks of ${size}`).toBe('after');
    }
  });

  it('refuses a stream that does not open with a snapshot', () => {
    expect(() => new SnapshotSkipper().push(Buffer.from('not a snapshot at all'))).toThrow(SnapshotError);
  });

  it('says so when the format is newer than it reads', () => {
    expect(() => new SnapshotSkipper().push(snapshotBytes([], { version: 2 }))).toThrow(/newer format \(version 2\)/);
  });

  it('notices a damaged record', () => {
    const damaged = Buffer.from(snapshot);
    damaged[25] = damaged[25]! ^ 0xff;
    expect(() => new SnapshotSkipper().push(damaged)).toThrow(/damaged/);
  });
});

describe('RexStreamFilter', () => {
  const NONCE = 1234567890123n;
  const mark = (message: object, nonce: bigint = NONCE) => `\x1b_rex1;${nonce};${JSON.stringify(message)}\x1b\\`;

  function run(chunks: Array<string | Buffer>) {
    const messages: RexStreamMessage[] = [];
    const filter = new RexStreamFilter(NONCE, (message) => messages.push(message));
    const output = Buffer.concat(chunks.map((chunk) => filter.push(Buffer.from(chunk))));
    return { messages, output: output.toString('latin1') };
  }

  it('takes the server’s messages out of the output', () => {
    const { messages, output } = run([`one${mark({ type: 'resize', cols: 90, rows: 30, owner: null })}two`]);
    expect(output).toBe('onetwo');
    expect(messages).toEqual([{ type: 'resize', cols: 90, rows: 30, owner: null }]);
  });

  it('finds a message however the stream is cut', () => {
    const text = `ab${mark({ type: 'child_exited', exit_code: 3 })}cd\x1b[1mef${mark({ type: 'theme' })}`;
    for (let size = 1; size <= 9; size++) {
      const chunks: string[] = [];
      for (let offset = 0; offset < text.length; offset += size) chunks.push(text.slice(offset, offset + size));
      const { messages, output } = run(chunks);
      expect(output, `chunks of ${size}`).toBe('abcd\x1b[1mef');
      expect(messages, `chunks of ${size}`).toEqual([{ type: 'child_exited', exit_code: 3 }, { type: 'theme' }]);
    }
  });

  it('leaves alone what a program printed: another nonce, another APC, a lone ESC', () => {
    const forged = mark({ type: 'child_exited', exit_code: 0 }, 42n);
    const kitty = '\x1b_Gi=31;OK\x1b\\';
    const { messages, output } = run([`x${forged}y${kitty}z\x1b`, '[0m']);
    expect(messages).toEqual([]);
    expect(output).toBe(`x${forged}y${kitty}z\x1b[0m`);
  });

  it('drops a message of the server’s that it cannot read', () => {
    const broken = `\x1b_rex1;${NONCE};{not json\x1b\\`;
    const { messages, output } = run([`a${broken}b`]);
    expect(messages).toEqual([]);
    expect(output).toBe('ab');
  });

  it('does not hold an endless message in memory', () => {
    const start = `\x1b_rex1;${NONCE};`;
    const body = 'x'.repeat(300 * 1024);
    const { messages, output } = run([start, body, 'tail']);
    expect(messages).toEqual([]);
    expect(output.length).toBe(start.length + body.length + 'tail'.length);
  });

  it('keeps bytes that are not text as they are', () => {
    const bytes = Buffer.from([0xff, 0xfe, 0x00, 0x1b, 0x41, 0x80]);
    const messages: RexStreamMessage[] = [];
    const filter = new RexStreamFilter(NONCE, (message) => messages.push(message));
    expect(filter.push(bytes).equals(bytes)).toBe(true);
  });
});

describe('RexControl', () => {
  let rex: FakeRex;
  beforeEach(async () => {
    rex = await FakeRex.start();
  });
  afterEach(async () => {
    await rex.stop();
  });

  it('introduces itself briefly and asks for the revision it speaks', async () => {
    const control = await RexControl.open(rex.dial, { ...CLIENT, name: 'M'.repeat(200), label: 'L'.repeat(200) });
    const hello = rex.hellos[0];
    expect(hello).toMatchObject({ type: 'hello', api_revision: 37, client: { kind: 'app', version: '0.0.0-test' } });
    expect(Buffer.byteLength(JSON.stringify(hello))).toBeLessThan(512);
    expect(control.revision).toBe(37);
    control.close();
  });

  it('matches answers to requests sent side by side', async () => {
    rex.addSession('one');
    const control = await RexControl.open(rex.dial, CLIENT);
    const [list, all, again] = await Promise.all([
      control.request<{ sessions: unknown[] }>('session.list'),
      control.request('session.attach_all', { event_scope: 'session' }),
      control.request<{ sessions: unknown[] }>('session.list'),
    ]);
    expect(list.sessions).toHaveLength(1);
    expect(all).toEqual({});
    expect(again.sessions).toHaveLength(1);
    control.close();
  });

  it('turns a refusal into an error with the server’s code', async () => {
    const control = await RexControl.open(rex.dial, CLIENT);
    const error = await control
      .request('session.attach', { session_id: 'session:gone' })
      .then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(RexError);
    expect(isRexError(error, 'session_not_found')).toBe(true);
    expect((error as Error).message).toContain('session:gone');
    control.close();
  });

  it('delivers the events of an attached session', async () => {
    const block = rex.addBlock();
    const session = rex.addSession('watched', [{ blocks: [block] }]);
    const control = await RexControl.open(rex.dial, CLIENT);
    await control.request('session.attach', { session_id: session.id });
    const events: unknown[] = [];
    control.onEvent((event) => events.push(event));
    rex.closeBlock(block);
    await expect.poll(() => events).toEqual([
      { sessionId: session.id, type: 'block_closed', payload: { block_id: block.id } },
    ]);
    control.close();
  });

  it('fails what waits and says so once when the server goes away', async () => {
    rex.writeDelayMs = 5_000;
    const block = rex.addBlock();
    const session = rex.addSession('s', [{ blocks: [block] }]);
    const control = await RexControl.open(rex.dial, CLIENT);
    await control.request('session.attach', { session_id: session.id });
    const reasons: string[] = [];
    control.onClose((reason) => reasons.push(reason));
    const waiting = control.terminal(session.id, block.id, 'write', { data: 'x' }).then(() => undefined, (reason: unknown) => reason);
    await expect.poll(() => rex.writesInFlight).toBe(1);
    rex.dropControls();
    expect(isRexError(await waiting, 'connection')).toBe(true);
    expect(reasons).toHaveLength(1);
    expect(control.closed).toBe(true);
    await expect(control.request('session.list')).rejects.toMatchObject({ code: 'connection' });
  });

  it('gives up on a request the server never answers', async () => {
    rex.writeDelayMs = 5_000;
    const block = rex.addBlock();
    const session = rex.addSession('s', [{ blocks: [block] }]);
    const control = await RexControl.open(rex.dial, CLIENT);
    await control.request('session.attach', { session_id: session.id });
    await expect(control.terminal(session.id, block.id, 'write', { data: 'x' }, 50)).rejects.toMatchObject({ code: 'timeout' });
    control.close();
  });

  it('explains a server that speaks no common revision', async () => {
    rex.refuseHello = 'no common api revision';
    await expect(RexControl.open(rex.dial, CLIENT)).rejects.toThrow(/Update Rex or Muxus/);
  });

  it('reports a socket nothing listens on as a connection failure', async () => {
    await rex.stop();
    const error = await RexControl.open(rex.dial, CLIENT).then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    rex = await FakeRex.start();
  });
});

describe('RexDataStream', () => {
  let rex: FakeRex;
  beforeEach(async () => {
    rex = await FakeRex.start();
  });
  afterEach(async () => {
    await rex.stop();
  });

  async function ticketFor(rex: FakeRex) {
    const block = rex.addBlock();
    const session = rex.addSession('s', [{ blocks: [block] }]);
    const control = await RexControl.open(rex.dial, CLIENT);
    await control.request('session.attach', { session_id: session.id });
    const { ticket } = await control.request<{ ticket: string }>('data.connect', {
      session_id: session.id,
      block_id: block.id,
      data_ref_id: 'terminal',
      subprotocol: 'rex.data.terminal.v1',
    });
    return { block, control, ticket };
  }

  function collect() {
    const output: Buffer[] = [];
    const messages: RexStreamMessage[] = [];
    const closed: Array<{ code: number; reason: string }> = [];
    return {
      output,
      messages,
      closed,
      text: () => Buffer.concat(output).toString(),
      handlers: {
        output: (data: Buffer) => output.push(data),
        message: (message: RexStreamMessage) => messages.push(message),
        closed: (code: number, reason: string) => closed.push({ code, reason }),
      },
    };
  }

  it('skips the snapshot, reads the size and then carries the output', async () => {
    const { block, control, ticket } = await ticketFor(rex);
    const seen = collect();
    const stream = await RexDataStream.open(rex.dial, ticket, seen.handlers);
    await stream.live;
    await expect.poll(() => seen.messages).toEqual([{ type: 'resize', cols: 80, rows: 24, owner: null }]);
    rex.output(block, 'hello ');
    rex.message(block, { type: 'theme', background: '#000000' });
    rex.output(block, 'world');
    await expect.poll(() => seen.text()).toBe('hello world');
    expect(seen.messages.at(-1)).toEqual({ type: 'theme', background: '#000000' });
    stream.close();
    control.close();
  });

  it('reports how the server ended the stream', async () => {
    const { block, control, ticket } = await ticketFor(rex);
    const seen = collect();
    const stream = await RexDataStream.open(rex.dial, ticket, seen.handlers);
    await stream.live;
    rex.dropStreams(block, 4000, 'block closed');
    await expect.poll(() => seen.closed).toEqual([{ code: 4000, reason: 'block closed' }]);
    control.close();
  });

  it('does not report an end it asked for', async () => {
    const { control, ticket } = await ticketFor(rex);
    const seen = collect();
    const stream = await RexDataStream.open(rex.dial, ticket, seen.handlers);
    stream.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(seen.closed).toEqual([]);
    control.close();
  });

  it('explains a refused ticket', async () => {
    const { control, ticket } = await ticketFor(rex);
    rex.rejectData = 1;
    await expect(RexDataStream.open(rex.dial, ticket, collect().handlers)).rejects.toThrow(/refused the terminal stream/);
    control.close();
  });

  it('refuses a ticket of the wrong size before dialing', async () => {
    await expect(RexDataStream.open(rex.dial, 'c2hvcnQ', collect().handlers)).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('ends the stream when the snapshot is in a format it does not read', async () => {
    const { control, ticket } = await ticketFor(rex);
    rex.snapshot = snapshotBytes([], { version: 9 });
    const seen = collect();
    const stream = await RexDataStream.open(rex.dial, ticket, seen.handlers);
    await stream.live;
    await expect.poll(() => seen.closed.length).toBe(1);
    expect(seen.closed[0]).toMatchObject({ code: 1002 });
    expect(seen.closed[0]!.reason).toMatch(/newer format/);
    control.close();
  });
});
