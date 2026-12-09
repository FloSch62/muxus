import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RexGone, RexTerminal, focusedTerminal, type RexTerminalNotice } from '../../../server/src/rex/terminal.js';
import type { RexView } from '../../../server/src/rex/protocol.js';
import { FakeRex, type FakeBlock, type FakeSession } from './rex-fake.js';

const CLIENT = { name: 'Muxus', version: '0.0.0-test' };
const RESET = '\x1bc';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let rex: FakeRex;
const open: RexTerminal[] = [];

beforeEach(async () => {
  rex = await FakeRex.start();
});
afterEach(async () => {
  for (const terminal of open.splice(0)) terminal.close();
  await rex.stop();
});

/** A terminal attached to `block`, with what it has drawn so far. */
async function attach(
  session: FakeSession | undefined,
  block: FakeBlock | undefined,
  options: Partial<Parameters<typeof RexTerminal.attach>[0]> = {},
) {
  const terminal = await RexTerminal.attach({
    dial: rex.dial,
    client: CLIENT,
    sessionId: session?.id,
    blockId: block?.id,
    cols: 100,
    rows: 30,
    ...options,
  });
  open.push(terminal);
  const chunks: Buffer[] = [];
  terminal.onData((data) => chunks.push(data));
  const ended: boolean[] = [];
  terminal.onClose(() => ended.push(true));
  const errors: Error[] = [];
  terminal.onError((error) => errors.push(error));
  return { terminal, chunks, ended, errors, text: () => Buffer.concat(chunks).toString('utf8') };
}

function one(screen = 'alice@box:~$ ') {
  const block = rex.addBlock('shell', screen);
  const session = rex.addSession('work', [{ blocks: [block] }]);
  return { block, session };
}

describe('attaching', () => {
  it('takes the terminal’s size, then draws its screen from a clean slate', async () => {
    const { block, session } = one('\x1b[1mhello\x1b[0m\r\nalice@box:~$ ');
    const { terminal, text } = await attach(session, block);
    expect(text()).toBe(`${RESET}\x1b[1mhello\x1b[0m\r\nalice@box:~$ `);
    expect(terminal.sessionId).toBe(session.id);
    expect(terminal.blockId).toBe(block.id);
    expect({ cols: block.cols, rows: block.rows }).toEqual({ cols: 100, rows: 30 });
    const order = rex.calls.map((call) => call.method.replace('com.superlogical.terminal.', ''));
    expect(order.indexOf('session.own_block')).toBeLessThan(order.indexOf('resize'));
    expect(order.indexOf('resize')).toBeLessThan(order.indexOf('data.connect'));
    expect(order.indexOf('data.connect')).toBeLessThan(order.indexOf('format'));
  });

  it('asks for the screen as xterm can draw it: unwrapped, untrimmed, without the palette', async () => {
    const { block, session } = one();
    await attach(session, block);
    const args = rex.callsOf('format')[0].args;
    expect(args).toMatchObject({ format: 'vt', unwrap: true, extra_modes: true, extra_scrolling_region: true });
    expect(args.trim).not.toBe(true);
    expect(args.extra_palette).toBeUndefined();
  });

  it('shows output that follows the reading after the screen', async () => {
    const { block, session } = one('screen');
    const { text } = await attach(session, block);
    rex.output(block, ' and more');
    await expect.poll(text).toBe(`${RESET}screen and more`);
  });

  it('does not repeat output that was on the screen it read', async () => {
    const { block, session } = one('prompt$ ');
    let readings = 0;
    rex.onFormat = async (target) => {
      readings += 1;
      if (readings > 1) return;
      // Arrives before the reading is answered, so the next reading holds it.
      rex.output(target, 'early');
      target.screen = 'prompt$ early';
      await wait(30);
    };
    const { text } = await attach(session, block);
    expect(readings).toBe(2);
    expect(text()).toBe(`${RESET}prompt$ early`);
    rex.output(block, '!');
    await expect.poll(text).toBe(`${RESET}prompt$ early!`);
  });

  it('settles for a few readings of a terminal that never rests', async () => {
    const { block, session } = one('busy');
    let readings = 0;
    rex.onFormat = async (target) => {
      readings += 1;
      rex.output(target, '.');
      await wait(10);
    };
    const { text } = await attach(session, block);
    expect(readings).toBe(4);
    expect(text().startsWith(`${RESET}busy`)).toBe(true);
  });

  it('reads a long screen page by page', async () => {
    const lines = Array.from({ length: 400 }, (_, index) => `line ${index} äöü`).join('\r\n');
    const { block, session } = one(lines);
    rex.pageBytes = 1000;
    const { text } = await attach(session, block);
    expect(text()).toBe(`${RESET}${lines}`);
    expect(rex.callsOf('blob_read').length).toBeGreaterThan(3);
  });

  it('keeps the newest end of a scrollback too long to carry', async () => {
    const count = 260_000;
    const lines = Array.from({ length: count }, (_, index) => `line ${index} of the log`).join('\r\n');
    const { block, session } = one(lines);
    rex.pageBytes = 512 * 1024;
    const { text } = await attach(session, block);
    const drawn = text();
    expect(drawn.length).toBeLessThan(lines.length);
    expect(drawn.length).toBeGreaterThan(3 * 1024 * 1024);
    expect(drawn.endsWith(`line ${count - 1} of the log`)).toBe(true);
    // The cut falls between whole lines, with colors reset across it.
    const [head, tail] = drawn.slice(RESET.length).split('\x1b[0m');
    expect(head!.endsWith('\r\n')).toBe(true);
    for (const part of [head!, tail!]) {
      for (const line of part.split('\r\n').filter(Boolean).slice(0, 50)) expect(line).toMatch(/^line \d+ of the log$/);
    }
  });

  it('draws again when a full-screen program it attached behind leaves', async () => {
    const { block, session } = one('\x1b[?1049h\x1b[2Jeditor');
    const { text, chunks } = await attach(session, block);
    expect(text()).toBe(`${RESET}\x1b[?1049h\x1b[2Jeditor`);
    chunks.length = 0;
    block.screen = 'history\r\nalice@box:~$ ';
    // The sequence that leaves the alternate screen, cut in two.
    rex.output(block, 'bye\x1b[?10');
    await wait(20);
    rex.output(block, '49l');
    await expect.poll(text).toContain(`${RESET}history\r\nalice@box:~$ `);
    expect(rex.callsOf('format')).toHaveLength(2);
  });

  it('does not draw again for a program that started after it attached', async () => {
    const { block, session } = one('alice@box:~$ ');
    const { text } = await attach(session, block);
    rex.output(block, '\x1b[?1049hvim\x1b[?1049l');
    await expect.poll(text).toContain('vim');
    await wait(120);
    expect(rex.callsOf('format')).toHaveLength(1);
  });
});

describe('finding the terminal', () => {
  it('takes the terminal in focus when none is named', () => {
    const view: RexView = {
      session_id: 'session:a',
      active_window_id: 'window:2',
      windows: [
        { window_id: 'window:1', layers: [{ blocks: [{ block_id: 'block:1' }] }] },
        {
          window_id: 'window:2',
          focused_block_id: 'block:3',
          layers: [{ blocks: [{ block_id: 'block:2' }, { block_id: 'block:3' }] }],
        },
      ],
    };
    expect(focusedTerminal(view)).toBe('block:3');
    expect(focusedTerminal({ ...view, active_window_id: 'window:1' })).toBe('block:1');
    expect(focusedTerminal({ session_id: 'session:a', windows: [] })).toBeUndefined();
  });

  it('gives a session without terminals its first one', async () => {
    const session = rex.addSession('empty');
    const { terminal } = await attach(session, undefined);
    expect(session.windows).toHaveLength(1);
    expect(terminal.blockId).toBe(session.windows[0]!.blocks[0]!.id);
  });

  it('finds a session by name, and starts it when there is none', async () => {
    const existing = one();
    const first = await attach(undefined, undefined, { sessionName: 'work' });
    expect(first.terminal.sessionId).toBe(existing.session.id);
    expect(first.terminal.blockId).toBe(existing.block.id);
    const second = await attach(undefined, undefined, { sessionName: 'new one' });
    expect(rex.sessions.map((session) => session.label)).toEqual(['work', 'new one']);
    expect(second.terminal.sessionId).toBe(rex.sessions[1]!.id);
    expect(rex.callsOf('session.create')[0]).toMatchObject({ label: 'new one' });
  });

  it('takes the first session when no name is given, or lets the server name a new one', async () => {
    const empty = await attach(undefined, undefined);
    expect(rex.sessions).toHaveLength(1);
    expect(rex.callsOf('session.create')[0].label).toBeUndefined();
    const again = await attach(undefined, undefined);
    expect(again.terminal.sessionId).toBe(empty.terminal.sessionId);
    expect(rex.sessions).toHaveLength(1);
  });

  it('starts a session of its own for a tab that asks for one, whatever is there', async () => {
    const existing = one();
    const first = await attach(undefined, undefined, { startKey: 'tab-1' });
    expect(rex.sessions).toHaveLength(2);
    expect(first.terminal.sessionId).toBe(rex.sessions[1]!.id);
    expect(first.terminal.sessionId).not.toBe(existing.session.id);
    expect(first.terminal.blockId).toBe(rex.sessions[1]!.windows[0]!.blocks[0]!.id);
    // The server names it, and the tab is told the name.
    expect(rex.callsOf('session.create')[0].label).toBeUndefined();
    expect(first.terminal.sessionName).toBe(rex.sessions[1]!.label);
    // Another tab gets another.
    const other = await attach(undefined, undefined, { startKey: 'tab-2' });
    expect(rex.sessions).toHaveLength(3);
    expect(other.terminal.sessionId).toBe(rex.sessions[2]!.id);
  });

  it('starts one session for a tab whose attach is tried twice', async () => {
    const first = await attach(undefined, undefined, { startKey: 'tab-1' });
    const again = await attach(undefined, undefined, { startKey: 'tab-1' });
    expect(again.terminal.sessionId).toBe(first.terminal.sessionId);
    expect(rex.sessions).toHaveLength(1);
  });

  it('goes back to the session it knows, not to a new one, once the tab has one', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block, { startKey: 'tab-1' });
    expect(terminal.sessionId).toBe(session.id);
    expect(terminal.blockId).toBe(block.id);
    expect(rex.callsOf('session.create')).toEqual([]);
  });

  it('opens a new terminal in the session in place of one that is gone', async () => {
    const { block, session } = one();
    const gone = rex.addBlock();
    const { terminal } = await attach(session, { ...gone });
    expect(terminal.sessionId).toBe(session.id);
    expect(terminal.blockId).not.toBe(block.id);
    expect(session.windows.flatMap((window) => window.blocks).map((candidate) => candidate.id)).toContain(terminal.blockId);
  });

  it('opens a new terminal in place of one the server kept after its program ended, and takes that one away', async () => {
    const { block, session } = one('alice@box:~$ exit\r\n');
    const other = rex.addBlock();
    session.windows[0]!.blocks.push(other);
    block.exit = 7;
    const { terminal, ended } = await attach(session, block);
    expect(terminal.sessionId).toBe(session.id);
    expect(terminal.blockId).not.toBe(block.id);
    // Not the terminal beside it either, which another tab may show.
    expect(terminal.blockId).not.toBe(other.id);
    const left = session.windows.flatMap((window) => window.blocks).map((candidate) => candidate.id);
    expect(left).toContain(terminal.blockId);
    expect(left).toContain(other.id);
    expect(left).not.toContain(block.id);
    // A shell that takes input, not a screen nothing will be typed into again.
    await wait(50);
    expect(ended).toEqual([]);
    expect(terminal.ending()).toBeUndefined();
  });

  it('does not take the terminal in focus when nothing runs in it any more', async () => {
    const { block, session } = one();
    block.exit = 0;
    const { terminal } = await attach(session, undefined);
    expect(terminal.blockId).not.toBe(block.id);
    expect(session.windows.flatMap((window) => window.blocks).map((candidate) => candidate.id)).toEqual([terminal.blockId]);
  });

  it('takes a terminal for running when the server does not say', async () => {
    const { block, session } = one();
    // An older server answers the question with a refusal.
    rex.refuse('process');
    const { terminal } = await attach(session, block);
    expect(terminal.blockId).toBe(block.id);
  });

  it('starts the session again by its name when it has ended', async () => {
    const { terminal } = await attach({ id: 'session:ended', label: 'deploys', windows: [] }, rex.addBlock(), {
      sessionName: 'deploys',
    });
    expect(rex.sessions.map((session) => session.label)).toEqual(['deploys']);
    expect(terminal.sessionId).toBe(rex.sessions[0]!.id);
    expect(terminal.blockId).toBe(rex.sessions[0]!.windows[0]!.blocks[0]!.id);
  });

  it('gives tabs that come back together one session and a terminal each', async () => {
    let queue: Promise<unknown> = Promise.resolve();
    const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
      const run = queue.then(work);
      queue = run.catch(() => undefined);
      return run;
    };
    const lost = { id: 'session:ended', label: 'deploys', windows: [] };
    const tabs = await Promise.all(
      [1, 2, 3].map(() => attach(lost, rex.addBlock(), { sessionName: 'deploys', exclusive })),
    );
    expect(rex.sessions).toHaveLength(1);
    expect(new Set(tabs.map((tab) => tab.terminal.sessionId)).size).toBe(1);
    expect(new Set(tabs.map((tab) => tab.terminal.blockId)).size).toBe(3);
  });

  it('says so when a session named by id alone cannot be attached', async () => {
    rex.sessions.length = 0;
    const error = await RexTerminal.attach({
      dial: async () => {
        throw new Error('nothing listens');
      },
      client: CLIENT,
      sessionId: 'session:x',
      cols: 80,
      rows: 24,
    }).then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
  });

  it('lets go of the server when attaching fails', async () => {
    const { block, session } = one();
    rex.rejectData = 2;
    await expect(attach(session, block)).rejects.toThrow(/refused the terminal stream/);
    await expect.poll(() => rex.controlCount).toBe(0);
  });
});

describe('a tab that comes back by itself', () => {
  const made = () => rex.calls.filter((call) => /session\.create|session\.new_window/.test(call.method));

  it('attaches to its terminal as before', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block, { create: false });
    expect(terminal.blockId).toBe(block.id);
    expect(terminal.sessionName).toBe('work');
    expect(made()).toEqual([]);
  });

  it('says that its session has ended, and starts nothing under its name', async () => {
    one();
    const lost = { id: 'session:ended', label: 'deploys', windows: [] };
    const error = await attach(lost, rex.addBlock(), { sessionName: 'deploys', create: false }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(RexGone);
    expect((error as RexGone).what).toBe('session');
    expect((error as RexGone).message).toBe(
      'The Rex session deploys has ended. Reconnecting starts it again.',
    );
    expect(rex.sessions.map((session) => session.label)).toEqual(['work']);
    expect(made()).toEqual([]);
    await expect.poll(() => rex.controlCount).toBe(0);
  });

  it('starts no session of its own', async () => {
    one();
    const error = await attach(undefined, undefined, { startKey: 'tab-1', create: false }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(RexGone);
    expect((error as RexGone).what).toBe('session');
    expect(rex.sessions.map((session) => session.label)).toEqual(['work']);
    expect(made()).toEqual([]);
  });

  it('does not take another session for one it was not told the name of', async () => {
    one();
    const lost = { id: 'session:ended', label: '', windows: [] };
    // Without a name the first session does for a tab somebody asks for; a tab back by itself wants its own.
    const error = await attach(lost, undefined, { create: false }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(RexGone);
    expect((error as RexGone).message).toBe('The Rex session has ended. Reconnecting starts it again.');
    expect(made()).toEqual([]);
  });

  it('says that its terminal was closed, and opens none in its place', async () => {
    const { block, session } = one();
    const error = await attach(session, { ...rex.addBlock() }, { create: false }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(RexGone);
    expect((error as RexGone).what).toBe('terminal');
    expect(session.windows.flatMap((window) => window.blocks)).toEqual([block]);
    expect(made()).toEqual([]);
  });

  it('counts a terminal whose program has ended as closed', async () => {
    const { block, session } = one();
    block.exit = 0;
    await expect(attach(session, block, { create: false })).rejects.toBeInstanceOf(RexGone);
    expect(made()).toEqual([]);
  });

  it('finds a session started again under its name, but not a terminal in it', async () => {
    const { session } = one();
    const lost = { id: 'session:ended', label: 'work', windows: [] };
    const error = await attach(lost, { ...rex.addBlock() }, { sessionName: 'work', create: false }).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect((error as RexGone).what).toBe('terminal');
    expect(rex.sessions).toEqual([session]);
  });

  it('is started again for the person who asks', async () => {
    const lost = { id: 'session:ended', label: 'deploys', windows: [] };
    await expect(attach(lost, rex.addBlock(), { sessionName: 'deploys', create: false })).rejects.toBeInstanceOf(RexGone);
    const { terminal } = await attach(lost, rex.addBlock(), { sessionName: 'deploys' });
    expect(rex.sessions.map((session) => session.label)).toEqual(['deploys']);
    expect(terminal.sessionName).toBe('deploys');
  });
});

describe('input', () => {
  it('sends what is typed one request at a time, in order', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    rex.writeDelayMs = 15;
    for (const key of ['l', 's', ' ', '-', 'l', '\r']) terminal.write(Buffer.from(key));
    await terminal.drain();
    expect(block.written.join('')).toBe('ls -l\r');
    expect(rex.maxWritesInFlight).toBe(1);
    // What piled up behind the first request went out together.
    expect(block.written.length).toBeLessThan(6);
  });

  it('joins a character that arrives in two pieces', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    const euro = Buffer.from('€uro 😀');
    terminal.write(euro.subarray(0, 1));
    terminal.write(euro.subarray(1, 9));
    terminal.write(euro.subarray(9));
    await terminal.drain();
    expect(block.written.join('')).toBe('€uro 😀');
  });

  it('cuts a large paste into requests without splitting a character', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    const paste = '😀'.repeat(70_000) + 'x' + '😀'.repeat(10);
    terminal.write(Buffer.from(paste));
    await terminal.drain();
    expect(block.written.length).toBeGreaterThan(2);
    expect(block.written.join('')).toBe(paste);
    for (const part of block.written) {
      expect(part.length).toBeLessThanOrEqual(64 * 1024);
      expect(part.isWellFormed()).toBe(true);
    }
  });

  it('settles drain at once when nothing waits', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    await expect(terminal.drain()).resolves.toBeUndefined();
  });

  it('has no BREAK to send', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    await expect(terminal.sendBreak()).rejects.toThrow(/BREAK/);
  });
});

describe('size and colors', () => {
  it('follows the window, the last size winning', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    terminal.resize(120, 40);
    terminal.resize(132, 43);
    terminal.resize(90, 20);
    await expect.poll(() => ({ cols: block.cols, rows: block.rows })).toEqual({ cols: 90, rows: 20 });
    await wait(50);
    expect({ cols: block.cols, rows: block.rows }).toEqual({ cols: 90, rows: 20 });
  });

  it('takes the terminal back by typing after another client resized it', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    // Another client takes the terminal and makes it smaller.
    block.owner = 'client:other';
    block.cols = 60;
    block.rows = 15;
    rex.message(block, { type: 'resize', cols: 60, rows: 15, owner: 'client:other' });
    await wait(40);
    rex.calls.length = 0;
    terminal.write(Buffer.from('x'));
    await terminal.drain();
    const order = rex.calls.map((call) => call.method.replace('com.superlogical.terminal.', ''));
    expect(order).toEqual(['session.own_block', 'resize', 'write']);
    expect({ cols: block.cols, rows: block.rows }).toEqual({ cols: 100, rows: 30 });
  });

  it('does not claim the size again for every key', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    await wait(40);
    rex.calls.length = 0;
    terminal.write(Buffer.from('a'));
    await terminal.drain();
    expect(rex.calls.map((call) => call.method)).toEqual(['com.superlogical.terminal.write']);
  });

  it('tells the server the window’s colors, the newest winning', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    terminal.setColors({ foreground: '#111111', background: '#fdf6e3' });
    terminal.setColors({
      foreground: '#d6deeb',
      background: '#011627',
      cursor: '#80a4c2',
      palette: [
        { index: 1, color: '#ef5350' },
        { index: 12, color: '#82aaff' },
      ],
    });
    await expect.poll(() => block.theme).toEqual({
      foreground: '#d6deeb',
      background: '#011627',
      cursor: '#80a4c2',
      palette: ['1=#ef5350', '12=#82aaff'],
    });
  });
});

describe('endings', () => {
  it('reports the exit status of the terminal’s program', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    rex.exit(block, 7);
    await expect.poll(() => ended.length).toBe(1);
    // How the program ended, not that the server closed the terminal after it.
    expect(terminal.ending()).toEqual({ reason: 'completed', code: 7 });
    await expect.poll(() => rex.controlCount).toBe(0);
  });

  it('takes a terminal the server left behind after its program ended out of the session', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    rex.exit(block, 7, true);
    await expect.poll(() => ended.length).toBe(1);
    expect(terminal.ending()).toEqual({ reason: 'completed', code: 7 });
    // Nothing is left for the sidebar to list, or for the tab to come back to.
    expect(rex.sessions.flatMap((entry) => entry.windows.flatMap((window) => window.blocks))).not.toContain(block);
    await expect.poll(() => rex.controlCount).toBe(0);
  });

  it('tells of the exit even when the server does not answer the tidying up', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    rex.stall('block.close');
    rex.message(block, { type: 'child_exited', exit_code: 3 });
    await expect.poll(() => ended.length, { timeout: 3000 }).toBe(1);
    expect(terminal.ending()).toEqual({ reason: 'completed', code: 3 });
  });

  it('tells a listener that comes after the end', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    rex.exit(block, 0);
    await expect.poll(() => ended.length).toBe(1);
    const late: boolean[] = [];
    terminal.onClose(() => late.push(true));
    const never: boolean[] = [];
    terminal.onClose(() => never.push(true))();
    await wait(10);
    expect(late).toEqual([true]);
    expect(never).toEqual([]);
  });

  it('reports a terminal another client closed', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    rex.closeBlock(block);
    await expect.poll(() => ended.length).toBe(1);
    expect(terminal.ending()).toEqual({ reason: 'completed', message: 'The terminal was closed on the Rex server.' });
  });

  it('reports a terminal that is gone when typed into', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    // Gone without a word: no event, and the stream still open.
    session.windows[0]!.blocks = [];
    terminal.write(Buffer.from('x'));
    await expect.poll(() => ended.length).toBe(1);
    expect(terminal.ending()?.reason).toBe('completed');
  });

  it('reports a lost server as a lost connection', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    rex.dropControls();
    await expect.poll(() => ended.length).toBe(1);
    expect(terminal.ending()?.reason).toBe('disconnected');
  });

  it('opens the stream again and draws anew when only the stream broke', async () => {
    const { block, session } = one('before');
    const { terminal, ended, text, chunks } = await attach(session, block);
    chunks.length = 0;
    block.screen = 'after';
    rex.dropStreams(block, 1011, 'restart');
    await expect.poll(text).toBe(`${RESET}after`);
    expect(ended).toEqual([]);
    expect(rex.callsOf('data.connect')).toHaveLength(2);
    rex.output(block, '!');
    await expect.poll(text).toBe(`${RESET}after!`);
    expect(terminal.ending()).toBeUndefined();
  });

  it('gives up on a stream that keeps breaking', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    for (let round = 0; round < 4 && ended.length === 0; round++) {
      const connects = rex.callsOf('data.connect').length;
      rex.dropStreams(block, 1011);
      await expect.poll(() => ended.length > 0 || rex.callsOf('data.connect').length > connects).toBe(true);
      await expect.poll(() => ended.length > 0 || block.streams.size > 0).toBe(true);
      await wait(120);
    }
    expect(ended).toHaveLength(1);
    expect(terminal.ending()?.reason).toBe('disconnected');
  });

  it('detaches without a word and leaves the terminal running', async () => {
    const { block, session } = one();
    const { terminal, ended } = await attach(session, block);
    terminal.close();
    expect(ended).toHaveLength(1);
    expect(terminal.ending()).toBeUndefined();
    await expect.poll(() => rex.controlCount).toBe(0);
    expect(session.windows[0]!.blocks).toContain(block);
    expect(rex.callsOf('block.close')).toEqual([]);
    // Nothing more is sent after it.
    terminal.write(Buffer.from('late'));
    terminal.resize(10, 10);
    await wait(30);
    expect(block.written).toEqual([]);
  });

  it('takes the caller’s word for a connection lost underneath', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    terminal.lost('The SSH transport closed unexpectedly.');
    expect(terminal.ending()).toEqual({ reason: 'disconnected', message: 'The SSH transport closed unexpectedly.' });
  });

  it('holds output back while the window is paused', async () => {
    const { block, session } = one('s');
    const { terminal, text } = await attach(session, block);
    terminal.pause();
    rex.output(block, 'held');
    await wait(60);
    expect(text()).toBe(`${RESET}s`);
    terminal.resume();
    await expect.poll(text).toBe(`${RESET}sheld`);
  });
});

describe('what the programs report', () => {
  it('follows the screen it draws, so a window that attaches late knows who waits for the person', async () => {
    const { block, session } = one('Run the tests? [y/n] ');
    block.status = [
      { id: 'build', state: 'done', app: 'make', title: 'Built', updated_at: '2026-01-01T10:00:00Z' },
      {
        id: 'tests',
        state: 'blocked',
        kind: 'permission',
        app: 'make',
        effective_app: 'runner',
        title: 'Tests',
        msg: 'Run the tests?',
        updated_at: '2026-01-01T10:00:05Z',
      },
      { id: 'lint', state: 'working', progress: 40, app: 'make', updated_at: '2026-01-01T10:00:02Z' },
    ];
    const { text } = await attach(session, block);
    const title = Buffer.from('Tests').toString('base64');
    const msg = Buffer.from('Run the tests?').toString('base64');
    // What is over is not told again: a window would announce it as news. The rest comes oldest first.
    expect(text()).toBe(
      `${RESET}Run the tests? [y/n] ` +
        '\x1b]7501;state=working:id=lint:progress=40:app=make\x1b\\' +
        `\x1b]7501;state=blocked:id=tests:kind=permission:app=runner:title=${title}:msg=${msg}\x1b\\`,
    );
  });

  it('is left out where the server does not keep it', async () => {
    const { block, session } = one('alice@box:~$ ');
    rex.refuse('program_status');
    const { text } = await attach(session, block);
    expect(text()).toBe(`${RESET}alice@box:~$ `);
  });

  it('never carries a control character or an id a window cannot read into the output', async () => {
    const { block, session } = one('');
    block.status = [
      { id: 'a b', state: 'working', app: 'make' },
      { state: 'blocked', app: 'bad app', title: 'one\x1b]0;two\x07', msg: 'x'.repeat(5000) },
    ];
    const { text } = await attach(session, block);
    const reports = text().slice(RESET.length);
    expect(reports.split('\x1b\\').filter(Boolean)).toHaveLength(1);
    expect(reports.startsWith('\x1b]7501;state=blocked:title=')).toBe(true);
    const fields = Object.fromEntries(
      reports.slice('\x1b]7501;'.length, -2).split(':').map((pair) => pair.split(/=(.*)/s).slice(0, 2)),
    );
    expect(Buffer.from(fields.title, 'base64').toString('utf8')).toBe('one ]0;two');
    expect(Buffer.from(fields.msg, 'base64').length).toBe(2048);
    expect(fields.app).toBeUndefined();
  });
});

describe('what the server says meanwhile', () => {
  const heard = (terminal: RexTerminal) => {
    const notices: RexTerminalNotice[] = [];
    terminal.onNotice((notice) => notices.push(notice));
    return notices;
  };

  it('tells of a session a program renamed, and asks for it by that name from then on', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block, { sessionName: 'work' });
    const notices = heard(terminal);
    rex.rename(session, 'fix-login-redirect');
    await expect.poll(() => notices).toContainEqual({ type: 'renamed', name: 'fix-login-redirect' });
    expect(terminal.sessionName).toBe('fix-login-redirect');
    // The same name again is no news.
    rex.rename(session, 'fix-login-redirect');
    await wait(50);
    expect(notices.filter((notice) => notice.type === 'renamed')).toHaveLength(1);
  });

  it('tells once of changes that come together, and once more for what follows', async () => {
    const { block, session } = one();
    const other = rex.addBlock('shell');
    session.windows.push({ id: 'window:2', label: 'Tests', focused: other.id, blocks: [other] });
    const { terminal } = await attach(session, block);
    const notices = heard(terminal);
    for (const state of ['working', 'blocked', 'working', 'done', 'idle']) {
      rex.blockEvent(other, 'program_status_changed', { id: 'x', record: { state } });
    }
    await wait(60);
    expect(notices).toEqual([{ type: 'changed' }]);
    await expect.poll(() => notices, { timeout: 1500 }).toEqual([{ type: 'changed' }, { type: 'changed' }]);
    await wait(350);
    expect(notices).toHaveLength(2);
  });

  it('takes a program that only counts its progress up for no news', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    const notices = heard(terminal);
    rex.blockEvent(block, 'program_status_changed', { id: 'build', record: { state: 'working', app: 'make', progress: 1 } });
    await expect.poll(() => notices).toHaveLength(1);
    await wait(300);
    for (let progress = 2; progress <= 40; progress += 1) {
      rex.blockEvent(block, 'program_status_changed', { id: 'build', record: { state: 'working', app: 'make', progress } });
    }
    await wait(350);
    expect(notices).toHaveLength(1);
    // What it says changes, or it is done, or the report is taken back: that is news again.
    rex.blockEvent(block, 'program_status_changed', { id: 'build', record: { state: 'working', app: 'make', msg: 'Linking', progress: 41 } });
    await expect.poll(() => notices).toHaveLength(2);
    await wait(300);
    rex.blockEvent(block, 'program_status_removed', { ids: ['build'], reason: 'cleared' });
    await expect.poll(() => notices).toHaveLength(3);
    await wait(300);
    rex.blockEvent(block, 'program_status_changed', { id: 'build', record: { state: 'working', app: 'make', msg: 'Linking', progress: 42 } });
    await expect.poll(() => notices).toHaveLength(4);
  });

  it('takes a title a shell sets again at every prompt for no news', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    const notices = heard(terminal);
    rex.blockEvent(block, 'title_changed', { title: 'alice@box: ~', owner: { pid: 127, name: 'bash' } });
    await expect.poll(() => notices).toHaveLength(1);
    await wait(300);
    rex.blockEvent(block, 'title_changed', { title: 'alice@box: ~', owner: { pid: 127, name: 'bash' } });
    rex.blockEvent(block, 'bell', {});
    rex.blockEvent(block, 'clipboard_written', { bytes: 12 });
    await wait(80);
    expect(notices).toHaveLength(1);
    rex.blockEvent(block, 'title_changed', { title: 'vim notes.md', owner: { pid: 300, name: 'vim.basic' } });
    rex.blockEvent(block, 'process_changed', { generation: 2, foreground: { name: 'vim', cwd: '/home/alice' } });
    await expect.poll(() => notices.length, { timeout: 1500 }).toBeGreaterThan(1);
  });

  it('takes a spinner that turns ahead of a title for no news, and a link’s other name for none', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    const notices = heard(terminal);
    const owner = { pid: 323, name: '2.1.340' };
    rex.blockEvent(block, 'title_changed', { title: '\u2733 Fix the login redirect', owner });
    await expect.poll(() => notices).toHaveLength(1);
    await wait(300);
    for (const frame of ['\u2802', '\u2810', '\u2802', '\u2810', '\u2733']) {
      rex.blockEvent(block, 'title_changed', { title: `${frame} Fix the login redirect`, owner });
    }
    await wait(350);
    expect(notices).toHaveLength(1);
    // The program by the name it was started by: the file behind the link changing is nothing a list shows.
    rex.blockEvent(block, 'process_changed', { generation: 2, foreground: { pid: 323, name: '2.1.340', argv0: 'tool', cwd: '/src' } });
    await expect.poll(() => notices).toHaveLength(2);
    await wait(300);
    rex.blockEvent(block, 'process_changed', { generation: 3, foreground: { pid: 323, name: '2.1.341', argv0: 'tool', cwd: '/src' } });
    await wait(350);
    expect(notices).toHaveLength(2);
    // What the title says changing is news, and so is who says it.
    rex.blockEvent(block, 'title_changed', { title: '\u2802 Write the tests', owner });
    await expect.poll(() => notices).toHaveLength(3);
    await wait(300);
    rex.blockEvent(block, 'title_changed', { title: 'Write the tests', owner: { pid: 127, name: 'bash' } });
    await expect.poll(() => notices).toHaveLength(4);
  });

  it('hears nothing of another session, and nothing after it closed', async () => {
    const { block, session } = one();
    const elsewhere = rex.addSession('other', [{ blocks: [rex.addBlock('shell')] }]);
    const { terminal } = await attach(session, block);
    const notices = heard(terminal);
    rex.rename(elsewhere, 'renamed');
    await wait(60);
    expect(notices).toEqual([]);
    terminal.close();
    rex.rename(session, 'late');
    await wait(60);
    expect(notices).toEqual([]);
  });

  it('passes a link a program wants opened to the window, and the window’s answer back', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    const notices = heard(terminal);
    const opened = rex.perform(block, 'client.url.open', { url: 'https://example.test/login?code=1' });
    await expect.poll(() => notices).toHaveLength(1);
    const asked = notices[0] as Extract<RexTerminalNotice, { type: 'open' }>;
    expect(asked).toMatchObject({ type: 'open', url: 'https://example.test/login?code=1' });
    terminal.answerOpen(asked.id, { ok: true });
    expect(await opened).toEqual({ result: null });
    // One answer per link: a second one goes nowhere.
    terminal.answerOpen(asked.id, { ok: false, message: 'late' });

    const refused = rex.perform(block, 'client.url.open', { url: 'http://localhost:3000/' });
    await expect.poll(() => notices).toHaveLength(2);
    terminal.answerOpen((notices[1] as { id: string }).id, { ok: false, message: 'Opening links is turned off.' });
    expect(await refused).toEqual({ error: { code: 'refused', message: 'Opening links is turned off.' } });
  });

  it('answers what no window can do right away', async () => {
    const { block, session } = one();
    const { terminal } = await attach(session, block);
    // Nothing listens yet: there is no window to open a link in.
    expect((await rex.perform(block, 'client.url.open', { url: 'https://example.test/' })).error?.code).toBe('not_supported');
    const notices = heard(terminal);
    expect((await rex.perform(block, 'client.clipboard.read', {})).error?.code).toBe('not_supported');
    expect((await rex.perform(block, 'client.url.open', {})).error?.code).toBe('refused');
    expect((await rex.perform(block, 'client.url.open', { url: `https://example.test/${'a'.repeat(3000)}` })).error?.code).toBe(
      'refused',
    );
    expect(notices).toEqual([]);
  });
});
