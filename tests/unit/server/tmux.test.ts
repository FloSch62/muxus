import { Duplex, PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TmuxControl,
  isTmuxError,
  tmuxCommand,
  tmuxQuote,
  unescapeOutput,
} from '../../../server/src/tmux/control.js';
import { TmuxHosts, type TmuxHost } from '../../../server/src/tmux/hosts.js';
import { fitLayout, layoutPanes, parseTmuxLayout, toSessionLayout } from '../../../server/src/tmux/layout.js';
import { TmuxGone, type TmuxTerminal, type TmuxTerminalNotice } from '../../../server/src/tmux/link.js';
import {
  TMUX_LIST_FORMAT,
  parseTmuxList,
  parseTmuxListing,
  parseTmuxVersion,
  readTmux,
  runTmuxAction,
  splitTmuxId,
  tmuxAtLeast,
  tmuxId,
  tmuxReading,
  tmuxUnsupported,
} from '../../../server/src/tmux/listing.js';
import { captureCommands, drawPane, parsePaneState, type PaneState } from '../../../server/src/tmux/screen.js';
import { FakeTmux, tmuxWords } from './tmux-fake.js';

const STAMP = '1796800000';
const id = (own: string) => `${STAMP}${own}`;

describe('a tmux command line', () => {
  it('leaves plain words as they are and quotes the rest', () => {
    expect(tmuxCommand('list-panes', '-a', '-F', 'x')).toBe('list-panes -a -F x');
    expect(tmuxCommand('send-keys', '-H', '-t', '%1', '6c')).toBe("send-keys -H -t '%1' 6c");
    expect(tmuxQuote('')).toBe("''");
    expect(tmuxQuote("it's #{x}; $HOME")).toBe(`'it'\\''s #{x}; $HOME'`);
  });

  it('has no place for a line break, which would start another command', () => {
    expect(() => tmuxQuote('a\nkill-server')).toThrow(/line break/);
  });

  it('is read back as the words it was made of', () => {
    const words = ['rename-session', '-t', '$1', '--', "a 'b' ; #{c}"];
    expect(tmuxWords(tmuxCommand(...words))).toEqual([words]);
    expect(tmuxWords(`${tmuxCommand('a', '')} ; ${tmuxCommand('b', ';')}`)).toEqual([
      ['a', ''],
      ['b', ';'],
    ]);
  });
});

describe('what a pane printed', () => {
  it('comes back from the octal a notification carries it in', () => {
    expect(unescapeOutput(Buffer.from('a\\033[1mb\\134c\\015\\012')).toString()).toBe('a\x1b[1mb\\c\r\n');
  });

  it('keeps bytes that were never escaped, such as the pieces of a letter', () => {
    const text = Buffer.from('café ☃');
    expect(unescapeOutput(text)).toBe(text);
    expect(unescapeOutput(Buffer.from('\\9 \\12')).toString()).toBe('\\9 \\12');
  });
});

function wire() {
  const toClient = new PassThrough();
  const fromClient = new PassThrough();
  const sent: string[] = [];
  fromClient.on('data', (chunk: Buffer) => sent.push(chunk.toString()));
  const events: string[] = [];
  const control = new TmuxControl(Duplex.from({ readable: toClient, writable: fromClient }), {
    output: (pane, data) => events.push(`output ${pane} ${JSON.stringify(data.toString())}`),
    notification: (name, rest) => events.push(`${name} ${rest}`),
    closed: (exited, reason) => events.push(`closed ${exited} ${reason ?? ''}`.trim()),
  });
  const say = (text: string) => void toClient.write(text);
  const greet = async () => {
    say('%begin 1 1 0\n%end 1 1 0\n');
    await control.ready;
  };
  const asked = (line: string) => vi.waitFor(() => expect(sent.join('')).toContain(line));
  return { control, say, greet, asked, sent, events, toClient };
}

describe('a control client', () => {
  it('is ready once tmux has answered the command it was started with', async () => {
    const { control, greet } = wire();
    await greet();
    expect(control.closed).toBe(false);
  });

  it('says that the session is not there when tmux refuses to attach', async () => {
    const { control, say } = wire();
    say("%begin 1 1 0\ncan't find session: $9\n%error 1 1 0\n");
    await expect(control.ready).rejects.toSatisfy((error) => isTmuxError(error, 'not_found'));
  });

  it('answers a command with the lines of its block', async () => {
    const { control, say, greet, asked } = wire();
    await greet();
    const answer = control.command('list-panes');
    await asked('list-panes\n');
    say('%begin 2 2 1\none\ntwo\n%end 2 2 1\n');
    expect(await answer).toEqual(['one', 'two']);
  });

  it('takes a line of a block for what it is, whatever it looks like', async () => {
    const { control, say, greet, asked, events } = wire();
    await greet();
    const answer = control.command('capture-pane');
    await asked('capture-pane\n');
    // A screen that shows a control client's own lines, and an end with other words than the beginning.
    say('%begin 5 7 1\n%output %1 x\n%end 9 9 1\n%exit\n%end 5 7 1\n');
    expect(await answer).toEqual(['%output %1 x', '%end 9 9 1', '%exit']);
    expect(events).toEqual([]);
    expect(control.closed).toBe(false);
  });

  it('passes on what panes print between blocks, also when a line arrives in pieces', async () => {
    const { say, greet, events } = wire();
    await greet();
    say('%output %3 he');
    say('llo\\015\\012\n%extended-output %4 120 : late\n');
    await vi.waitFor(() =>
      expect(events).toEqual(['output %3 "hello\\r\\n"', 'output %4 "late"']),
    );
  });

  it('runs several commands as one line and tells of the last answer before what follows it', async () => {
    const { control, say, greet, asked, events } = wire();
    await greet();
    const answers = control.commands(['a', 'b'], (blocks) => events.push(`answered ${JSON.stringify(blocks)}`));
    await asked('a ; b\n');
    say('%begin 2 2 1\nfirst\n%end 2 2 1\n%begin 2 3 1\nsecond\n%end 2 3 1\n%output %1 after\n');
    expect(await answers).toEqual([['first'], ['second']]);
    await vi.waitFor(() => expect(events).toEqual(['answered [["first"],["second"]]', 'output %1 "after"']));
  });

  it('answers commands in the order they were sent', async () => {
    const { control, say, greet, asked } = wire();
    await greet();
    const first = control.command('one');
    const second = control.command('two');
    await asked('two\n');
    say('%begin 2 2 1\n1\n%end 2 2 1\n%begin 2 3 1\n2\n%end 2 3 1\n');
    expect(await Promise.all([first, second])).toEqual([['1'], ['2']]);
  });

  it('fails a command tmux refuses, and knows when what it named is gone', async () => {
    const { control, say, greet, asked } = wire();
    await greet();
    const refused = control.command('resize-pane');
    await asked('resize-pane\n');
    say('%begin 2 2 1\nsize too small\n%error 2 2 1\n');
    await expect(refused).rejects.toSatisfy((error) => isTmuxError(error, 'command') && /size too small/.test(error.message));
    const gone = control.command('send-keys');
    await asked('send-keys\n');
    say("%begin 2 3 1\ncan't find pane: %9\n%error 2 3 1\n");
    await expect(gone).rejects.toSatisfy((error) => isTmuxError(error, 'not_found'));
  });

  it('does not take a block for another client’s command as its own answer', async () => {
    const { control, say, greet, asked } = wire();
    await greet();
    const answer = control.command('list-panes');
    await asked('list-panes\n');
    say('%begin 2 2 0\nsomebody else\n%end 2 2 0\n%begin 2 3 1\nmine\n%end 2 3 1\n');
    expect(await answer).toEqual(['mine']);
  });

  it('passes on what else tmux tells of, by name', async () => {
    const { say, greet, events } = wire();
    await greet();
    say('%session-renamed $1 deploys\n%window-add @4\n');
    await vi.waitFor(() => expect(events).toEqual(['session-renamed $1 deploys', 'window-add @4']));
  });

  it('ends when tmux ends it, with the reason, and fails what was still asked', async () => {
    const { control, say, greet, asked, events } = wire();
    await greet();
    const waiting = control.command('list-panes');
    await asked('list-panes\n');
    say('%exit server exited\n');
    await expect(waiting).rejects.toSatisfy((error) => isTmuxError(error, 'connection'));
    expect(events).toEqual(['closed true server exited']);
    expect(control.closed).toBe(true);
    await expect(control.command('list-panes')).rejects.toSatisfy((error) => isTmuxError(error, 'connection'));
  });

  it('says that the stream broke off when nothing was said', async () => {
    const { greet, events, toClient } = wire();
    await greet();
    toClient.end();
    await vi.waitFor(() => expect(events).toEqual(['closed false']));
  });

  it('detaches with an empty line, which leaves the session running', async () => {
    const { control, greet, sent, events } = wire();
    await greet();
    control.close();
    await vi.waitFor(() => expect(sent.join('')).toBe('\n'));
    expect(events).toEqual(['closed false']);
  });
});

describe('a window’s layout', () => {
  it('is read in the form tmux has always written', () => {
    expect(parseTmuxLayout('c1a2,80x24,0,0,3')).toEqual({ cols: 80, rows: 24, pane: '%3' });
    expect(parseTmuxLayout('eb8b,100x30,0,0{50x30,0,0,0,49x30,51,0[49x15,51,0,1,49x14,51,16,2]}')).toEqual({
      cols: 100,
      rows: 30,
      split: 'row',
      children: [
        { cols: 50, rows: 30, pane: '%0' },
        {
          cols: 49,
          rows: 30,
          split: 'column',
          children: [
            { cols: 49, rows: 15, pane: '%1' },
            { cols: 49, rows: 14, pane: '%2' },
          ],
        },
      ],
    });
  });

  it('is read in the form tmux writes since 3.8', () => {
    const text = JSON.stringify({
      V: 2,
      L: { t: 'h', w: 100, h: 30, c: [{ t: 'p', w: 50, h: 30, I: '%0' }, { t: 'p', w: 49, h: 30, I: '%2' }] },
    });
    expect(layoutPanes(parseTmuxLayout(text))).toEqual([
      { pane: '%0', cols: 50, rows: 30 },
      { pane: '%2', cols: 49, rows: 30 },
    ]);
  });

  it('is nothing when the text is no layout', () => {
    for (const text of ['', 'abc', 'c1a2,80x24,0,0,3junk', 'c1a2,80x24,0,0{', '{"V":2}', '{not json']) {
      expect(parseTmuxLayout(text)).toBeUndefined();
    }
    expect(layoutPanes(undefined)).toEqual([]);
  });

  it('becomes splits in two, a row of three being the first beside the other two', () => {
    const three = parseTmuxLayout('a,100x30,0,0{33x30,0,0,0,33x30,34,0,1,32x30,68,0,2}');
    expect(toSessionLayout(three, id)).toEqual({
      direction: 'horizontal',
      ratio: 33 / 99,
      first: { terminal: id('%0') },
      second: {
        direction: 'horizontal',
        ratio: 33 / 65,
        first: { terminal: id('%1') },
        second: { terminal: id('%2') },
      },
    });
    expect(toSessionLayout(parseTmuxLayout('a,80x24,0,0[80x12,0,0,4,80x11,0,13,5]'), id)).toMatchObject({
      direction: 'vertical',
      first: { terminal: id('%4') },
      second: { terminal: id('%5') },
    });
    expect(toSessionLayout(parseTmuxLayout('a,80x24,0,0,7'), id)).toEqual({ terminal: id('%7') });
  });

  it('fits the panes of a window to the tabs that show them', () => {
    const sizes = (entries: Array<[string, number, number]>) =>
      new Map(entries.map(([pane, cols, rows]) => [pane, { cols, rows }]));
    const fit = (layout: string, wanted: Array<[string, number, number]>) => {
      const fitted = fitLayout(parseTmuxLayout(layout)!, sizes(wanted));
      return {
        window: `${fitted.cols}x${fitted.rows}`,
        panes: Object.fromEntries([...fitted.panes].map(([pane, size]) => [pane, `${size.cols}x${size.rows}`])),
      };
    };
    expect(fit('a,80x24,0,0,0', [['%0', 90, 25]])).toEqual({ window: '90x25', panes: { '%0': '90x25' } });
    const row = 'a,100x30,0,0{50x30,0,0,0,49x30,51,0,2}';
    // Nobody asked: as it is.
    expect(fit(row, [])).toEqual({ window: '100x30', panes: { '%0': '50x30', '%2': '49x30' } });
    // One pane asked: its width beside its neighbour's, and its height for both.
    expect(fit(row, [['%0', 60, 20]])).toEqual({ window: '110x20', panes: { '%0': '60x20', '%2': '49x20' } });
    // Both asked: side by side, and no taller than the one with the least room.
    expect(
      fit(row, [
        ['%0', 60, 20],
        ['%2', 40, 28],
      ]),
    ).toEqual({ window: '101x20', panes: { '%0': '60x20', '%2': '40x20' } });
    // A pane beside two that are stacked: each of those has a tab strip of its own, so
    // together they have fewer lines than their neighbour, which leaves the rest empty.
    const nested = 'a,135x43,0,0{67x43,0,0,0,67x43,68,0[67x21,68,0,1,67x21,68,22,2]}';
    expect(
      fit(nested, [
        ['%0', 67, 43],
        ['%1', 67, 20],
        ['%2', 67, 19],
      ]),
    ).toEqual({ window: '135x40', panes: { '%0': '67x40', '%1': '67x20', '%2': '67x19' } });
    // Stacked panes that have to give way share what there is the way they asked for it.
    expect(
      fit(nested, [
        ['%0', 67, 20],
        ['%1', 60, 30],
        ['%2', 60, 9],
      ]),
    ).toEqual({ window: '128x20', panes: { '%0': '67x20', '%1': '60x15', '%2': '60x4' } });
    // However little there is, every pane has a cell.
    expect(
      fit(nested, [
        ['%0', 67, 2],
        ['%1', 60, 30],
        ['%2', 60, 9],
      ]).panes,
    ).toMatchObject({ '%1': '60x1', '%2': '60x1' });
  });
});

const ran = (stdout: string, exitCode = 0, stderr = '') => ({ status: 'ran' as const, exitCode, stdout, stderr });

describe('reading what a host’s tmux keeps', () => {
  it('reads the version tmux names, where it names a number', () => {
    expect(parseTmuxVersion('tmux 3.4\n')).toEqual({ text: '3.4', version: { major: 3, minor: 4 } });
    expect(parseTmuxVersion('tmux 3.3a')).toEqual({ text: '3.3a', version: { major: 3, minor: 3 } });
    expect(parseTmuxVersion('tmux next-3.5')).toEqual({ text: 'next-3.5', version: { major: 3, minor: 5 } });
    expect(parseTmuxVersion('tmux master')).toEqual({ text: 'master' });
    expect(parseTmuxVersion(undefined)).toEqual({});
    expect(tmuxAtLeast({ major: 3, minor: 2 }, 3, 2)).toBe(true);
    expect(tmuxAtLeast({ major: 3, minor: 1 }, 3, 2)).toBe(false);
    expect(tmuxAtLeast({ major: 4, minor: 0 }, 3, 5)).toBe(true);
    // A build that names no number is one from the sources.
    expect(tmuxAtLeast(undefined, 3, 5)).toBe(true);
  });

  it('names what tmux numbers after the server that numbered it', () => {
    expect(tmuxId(STAMP, '$3')).toBe('1796800000$3');
    expect(splitTmuxId('1796800000%12')).toEqual({ stamp: STAMP, own: '%12' });
    expect(splitTmuxId('1796800000@4')).toEqual({ stamp: STAMP, own: '@4' });
    for (const other of ['session:abc', '$3', '1796800000', '1796800000$', '1796800000$3;kill-server']) {
      expect(splitTmuxId(other)).toBeUndefined();
    }
  });

  it('lists sessions, their windows and the panes in them', () => {
    const tmux = new FakeTmux();
    const work = tmux.addSession('work', [
      [{ command: 'vim', title: 'notes.md', cwd: '/srv/app' }, { command: 'bash', state: 'blocked' }],
      [{ command: 'htop', dead: true }, { command: 'bash' }],
    ]);
    work.windows[1]!.name = 'monitor';
    work.windows[1]!.named = true;
    work.startKey = 'tab-7';
    tmux.addSession('logs');
    const listed = parseTmuxList(tmux.command(['list-panes', '-a', '-F', TMUX_LIST_FORMAT]).join('\n'));
    expect(listed.stamp).toBe(STAMP);
    expect(listed.sessions.map((session) => [session.id, session.label, session.server])).toEqual([
      [id('$0'), 'work', 'tmux'],
      [id('$1'), 'logs', 'tmux'],
    ]);
    const [first, second] = listed.sessions[0]!.windows;
    expect(listed.sessions[0]).toMatchObject({ startKey: 'tab-7', activeWindow: id('@0') });
    expect(first).toMatchObject({
      id: id('@0'),
      label: 'bash',
      focused: id('%0'),
      layout: { direction: 'horizontal', first: { terminal: id('%0') }, second: { terminal: id('%1') } },
    });
    expect(first!.named).toBeUndefined();
    expect(first!.terminals).toEqual([
      { id: id('%0'), label: 'vim', title: 'notes.md', process: 'vim', cwd: '/srv/app', columns: 80, rows: 24 },
      // A pane is titled after its host until a program says otherwise.
      { id: id('%1'), label: 'bash', process: 'bash', cwd: '/home/alice', columns: 80, rows: 24, status: { state: 'blocked' } },
    ]);
    // A pane kept after its program ended is nothing to attach to, and has no place in the layout.
    expect(second).toMatchObject({ id: id('@1'), label: 'monitor', named: true, layout: { terminal: id('%3') } });
    expect(second!.terminals.map((terminal) => terminal.id)).toEqual([id('%3')]);
  });

  it('skips lines that are not the list’s', () => {
    expect(parseTmuxList('warning: something\n\nnot\ta\tlist\n')).toEqual({ sessions: [] });
  });

  it('knows a host without tmux, one that keeps nothing, and one that could not be read', () => {
    expect(parseTmuxListing(undefined, undefined)).toEqual({ installed: false, sessions: [] });
    expect(parseTmuxListing({ status: 'missing' }, { status: 'missing' })).toEqual({ installed: false, sessions: [] });
    expect(parseTmuxListing(ran('tmux 3.4'), ran('', 1, 'no server running on /tmp/tmux-1000/default'))).toEqual({
      installed: true,
      versionText: '3.4',
      version: { major: 3, minor: 4 },
      sessions: [],
    });
    expect(
      parseTmuxListing(ran('tmux 3.4'), ran('', 1, 'error connecting to /tmp/tmux-1000/default (No such file or directory)')),
    ).toMatchObject({ installed: true, sessions: [] });
    expect(parseTmuxListing(ran('tmux 3.4'), ran('', 1, 'permission denied')).problem).toMatch(/permission denied/);
  });

  it('says which tmux is too old to attach to', () => {
    expect(tmuxUnsupported({ version: { major: 3, minor: 1 }, versionText: '3.1c' })).toBe(
      'tmux 3.1c is older than Muxus attaches to; it needs tmux 3.2 or newer.',
    );
    expect(tmuxUnsupported({ version: { major: 3, minor: 2 }, versionText: '3.2a' })).toBeUndefined();
    expect(tmuxUnsupported({ versionText: 'master' })).toBeUndefined();
  });

  it('tells the lists what it found, without what only the server needs', async () => {
    const tmux = new FakeTmux();
    tmux.addSession('work').startKey = 'tab-1';
    const reading = tmuxReading(await readTmux(tmux.run));
    expect(reading.environment).toMatchObject({ kind: 'tmux', version: '3.4', sessions: [{ label: 'work', server: 'tmux' }] });
    expect(reading.environment!.sessions[0]).not.toHaveProperty('startKey');
    expect(reading.environment).not.toHaveProperty('unsupported');

    tmux.version = 'tmux 2.9';
    expect(tmuxReading(await readTmux(tmux.run)).environment?.unsupported).toMatch(/needs tmux 3\.2/);
    tmux.installed = false;
    expect(tmuxReading(await readTmux(tmux.run))).toEqual({});
  });
});

describe('acting on a host’s tmux', () => {
  it('starts a session and says where it is', async () => {
    const tmux = new FakeTmux();
    expect(await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-session', name: 'deploys' })).toEqual({
      ok: true,
      output: '',
      made: { session: id('$0'), block: id('%0'), name: 'deploys' },
    });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['new-session', '-d', '-P', '-s', 'deploys']));
    // Unnamed, tmux numbers it.
    const unnamed = await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-session' });
    expect(unnamed.made).toMatchObject({ session: id('$1'), name: '1' });
    expect(tmux.ran.at(-1)).not.toContain('-s');
  });

  it('tells every shell it starts that 24-bit color is drawn', async () => {
    // A pane has tmux's `TERM`, and the environment of a server started from
    // anywhere: nothing there says that the tab draws every color. One
    // variable says it to programs at large, one to a program that does not
    // take the first one's word inside tmux.
    const tmux = new FakeTmux();
    const color = ['-e', 'COLORTERM=truecolor', '-e', 'CLAUDE_CODE_TMUX_TRUECOLOR=1'];
    const made = await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-session', name: 'work' });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(color));
    const session = made.made!.session;

    await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-window', session });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['new-window', ...color]));
    await runTmuxAction(tmux.run, { kind: 'tmux', action: 'split', session, block: id('%0'), direction: 'down' });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['split-window', ...color]));
  });

  it('does not pass the color on to a tmux too old to take it', async () => {
    // Before 3.2 `new-session` knows no `-e`, and would start nothing.
    const tmux = new FakeTmux();
    const old = { major: 3, minor: 1 };
    const made = await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-session' }, old);
    expect(made.ok).toBe(true);
    expect(tmux.ran.at(-1)).not.toContain('-e');
    await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-window', session: made.made!.session }, old);
    expect(tmux.ran.at(-1)).not.toContain('-e');
  });

  it('passes on what tmux says when it refuses', async () => {
    const tmux = new FakeTmux();
    tmux.addSession('deploys');
    expect(await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-session', name: 'deploys' })).toEqual({
      ok: false,
      output: 'duplicate session: deploys',
    });
  });

  it('opens a window without moving the other clients of the session', async () => {
    const tmux = new FakeTmux();
    const session = tmux.addSession('work');
    const made = await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-window', session: id(session.id) });
    expect(made).toEqual({ ok: true, output: '', made: { session: id('$0'), block: id('%1') } });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['new-window', '-d', '-t', '$0:']));
    expect(session.windows).toHaveLength(2);
  });

  it('splits a pane in two, on the side that was asked for', async () => {
    const tmux = new FakeTmux();
    const session = tmux.addSession('work');
    const split = (block: string, direction: 'left' | 'right' | 'up' | 'down') =>
      runTmuxAction(tmux.run, { kind: 'tmux', action: 'split', session: id(session.id), block: id(block), direction });
    expect(await split('%0', 'right')).toEqual({ ok: true, output: '', made: { session: id('$0'), block: id('%1') } });
    // The pane other clients type into stays the one they chose.
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['split-window', '-d', '-P', '-h', '-t', '%0']));
    expect(tmux.ran.at(-1)).not.toContain('-b');
    expect(await split('%0', 'left')).toMatchObject({ ok: true, made: { block: id('%2') } });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['-h', '-b']));
    expect(session.windows[0]!.panes.map((pane) => pane.id)).toEqual(['%2', '%0', '%1']);
    // tmux keeps the split: the next reading has the window divided that way.
    const window = parseTmuxList(tmux.command(['list-panes', '-a', '-F', TMUX_LIST_FORMAT]).join('\n')).sessions[0]!.windows[0]!;
    expect(window.layout).toMatchObject({
      direction: 'horizontal',
      first: { terminal: id('%2') },
      second: { direction: 'horizontal', first: { terminal: id('%0') }, second: { terminal: id('%1') } },
    });

    const stacked = tmux.addSession('logs');
    const below = await runTmuxAction(tmux.run, {
      kind: 'tmux',
      action: 'split',
      session: id(stacked.id),
      block: id('%3'),
      direction: 'down',
    });
    expect(below).toMatchObject({ ok: true, made: { session: id('$1'), block: id('%4') } });
    expect(tmux.ran.at(-1)).toContain('-v');
    expect(parseTmuxLayout(tmux.layout(stacked.windows[0]!))).toMatchObject({
      split: 'column',
      children: [{ pane: '%3' }, { pane: '%4' }],
    });
  });

  it('says so when a pane is too small to split, or is not the session’s', async () => {
    const tmux = new FakeTmux();
    const session = tmux.addSession('work', [[{ cols: 2 }]]);
    const split = (block: string) =>
      runTmuxAction(tmux.run, { kind: 'tmux', action: 'split', session: id(session.id), block, direction: 'right' });
    expect(await split(id('%0'))).toEqual({ ok: false, output: 'no space for new pane' });
    expect(await split(id('%9'))).toEqual({ ok: false, output: "can't find pane: %9" });
    expect(await split('1796700000%0')).toEqual({ ok: false, output: expect.stringMatching(/restarted since it was listed/) });
    expect(await split(id('@0'))).toEqual({ ok: false, output: 'Not a tmux pane.' });
    expect(session.windows[0]!.panes).toHaveLength(1);
  });

  it('renames, closes and ends', async () => {
    const tmux = new FakeTmux();
    const session = tmux.addSession('work', [[{}], [{}]]);
    const act = (action: object) => runTmuxAction(tmux.run, { kind: 'tmux', session: id(session.id), ...action } as never);
    expect(await act({ action: 'rename-session', name: 'ops; #{x}' })).toEqual({ ok: true, output: '' });
    expect(session.name).toBe('ops; #{x}');
    expect(await act({ action: 'rename-window', window: id('@1'), name: 'monitor' })).toMatchObject({ ok: true });
    expect(session.windows[1]).toMatchObject({ name: 'monitor', named: true });
    // Without a name the window is tmux's to name after its program again.
    expect(await act({ action: 'rename-window', window: id('@1'), name: '' })).toMatchObject({ ok: true });
    expect(session.windows[1]!.named).toBe(false);
    expect(await act({ action: 'close-terminal', block: id('%1') })).toMatchObject({ ok: true });
    expect(session.windows.map((window) => window.id)).toEqual(['@0']);
    expect(await act({ action: 'close-window', window: id('@9') })).toEqual({ ok: false, output: "can't find window: @9" });
    expect(await act({ action: 'end-session' })).toMatchObject({ ok: true });
    expect(tmux.sessions).toEqual([]);
  });

  it('touches nothing when tmux was restarted since the session was listed', async () => {
    const tmux = new FakeTmux();
    const session = tmux.addSession('work');
    const listed = id(session.id);
    // The server numbers from zero again: `$0` is another session now.
    tmux.stamp = '1796899999';
    const before = tmux.ran.length;
    const ended = await runTmuxAction(tmux.run, { kind: 'tmux', action: 'end-session', session: listed });
    expect(ended).toEqual({ ok: false, output: expect.stringMatching(/restarted since it was listed/) });
    expect(tmux.sessions).toHaveLength(1);
    expect(tmux.ran).toHaveLength(before);
    // An id that is not of the session's server is not acted on at all.
    expect(
      await runTmuxAction(tmux.run, { kind: 'tmux', action: 'close-terminal', session: `${tmux.stamp}$0`, block: `${STAMP}%0` }),
    ).toMatchObject({ ok: false });
    expect(tmux.sessions[0]!.windows[0]!.panes).toHaveLength(1);
  });

  it('says that a host has no tmux', async () => {
    const tmux = new FakeTmux();
    tmux.installed = false;
    expect(await runTmuxAction(tmux.run, { kind: 'tmux', action: 'new-session' })).toEqual({
      ok: false,
      output: 'tmux is not installed on this host.',
    });
  });
});

const state = (patch: Partial<PaneState> = {}): PaneState => ({
  pane_width: 80,
  pane_height: 24,
  cursor_x: 2,
  cursor_y: 1,
  alternate_on: 0,
  alternate_saved_x: 0,
  alternate_saved_y: 0,
  history_size: 0,
  cursor_flag: 1,
  insert_flag: 0,
  keypad_cursor_flag: 0,
  keypad_flag: 0,
  wrap_flag: 1,
  origin_flag: 0,
  mouse_standard_flag: 0,
  mouse_button_flag: 0,
  mouse_all_flag: 0,
  mouse_sgr_flag: 0,
  mouse_utf8_flag: 0,
  bracket_paste_flag: 0,
  scroll_region_upper: 0,
  scroll_region_lower: 23,
  ...patch,
});

describe('drawing a pane’s screen for a window that has not seen it', () => {
  it('reads what tmux says of the pane’s terminal', () => {
    expect(parsePaneState(['80,24,2,1,0,0,0,120,1,0,0,0,1,0,0,0,0,1,0,1,0,23'])).toEqual(
      state({ history_size: 120, mouse_sgr_flag: 1, bracket_paste_flag: 1 }),
    );
    // A tmux that does not know a name leaves its place empty: lines wrap and the cursor shows.
    expect(parsePaneState(['80,24,2,1,0,,,0,,0,0,0,,0,0,0,0,0,0,0,0,23'])).toMatchObject({ cursor_flag: 1, wrap_flag: 1 });
    expect(parsePaneState(['80,24'])).toBeUndefined();
    expect(parsePaneState(['0,0,0,0,0,0,0,0,1,0,0,0,1,0,0,0,0,0,0,0,0,0'])).toBeUndefined();
    expect(parsePaneState([])).toBeUndefined();
  });

  it('asks for the scrollback and the screen, and for both screens under a full-screen program', () => {
    expect(captureCommands('%1', { alternate_on: 0, history_size: 0 })).toEqual([
      "capture-pane -p -e -J -S - -t '%1'",
      "capture-pane -p -P -C -t '%1'",
    ]);
    const covered = captureCommands('%1', { alternate_on: 1, history_size: 40 });
    expect(covered).toEqual([
      "capture-pane -p -e -J -S - -E -1 -t '%1'",
      "capture-pane -p -e -J -a -q -t '%1'",
      "capture-pane -p -e -N -t '%1'",
      "capture-pane -p -P -C -t '%1'",
    ]);
    // Without scrollback tmux would answer with a line of the screen: nothing is asked.
    expect(captureCommands('%1', { alternate_on: 1, history_size: 0 })[0]).toBe("display-message -p ''");
  });

  it('writes a reset, the lines, the modes and the cursor', () => {
    const drawn = drawPane(state({ bracket_paste_flag: 1, keypad_cursor_flag: 1 }), [['$ ls', 'a  b', '$ '], []]).toString();
    expect(drawn).toBe('\x1bc\x1b(B\x1b)0$ ls\r\na  b\r\n$ \x1b[0m\x0f\x1b[?1h\x1b[?2004h\x1b[2;3H');
  });

  it('hides the cursor and sets the scrolling region where the program did', () => {
    const drawn = drawPane(state({ cursor_flag: 0, scroll_region_upper: 1, scroll_region_lower: 20, wrap_flag: 0 }), [['x'], []]).toString();
    expect(drawn.endsWith('\x1b[2;21r\x1b[?7l\x1b[2;3H\x1b[?25l')).toBe(true);
  });

  it('puts the shell’s screen under the program’s, as it happened', () => {
    const drawn = drawPane(state({ alternate_on: 1, history_size: 3, alternate_saved_x: 4, alternate_saved_y: 2 }), [
      ['old 1', 'old 2'],
      ['$ less notes'],
      ['NOTES', '(END)'],
      [],
    ]).toString();
    expect(drawn).toBe(
      '\x1bc\x1b(B\x1b)0old 1\r\nold 2\r\n$ less notes\x1b[0m\x0f\x1b[3;5H\x1b[?1049h\x1b[HNOTES\r\n(END)\x1b[0m\x0f\x1b[2;3H',
    );
  });

  it('ends with the start of an escape sequence the pane has not finished', () => {
    const drawn = drawPane(state(), [['$ '], ['\\033[3']]);
    expect(drawn.subarray(-3)).toEqual(Buffer.from('\x1b[3'));
  });
});

// ---------------------------------------------------------------------------
// Tabs attached to panes
// ---------------------------------------------------------------------------

function watch(terminal: TmuxTerminal) {
  const chunks: Buffer[] = [];
  const notices: TmuxTerminalNotice[] = [];
  let closed = false;
  terminal.onData((data) => chunks.push(data));
  terminal.onNotice((notice) => notices.push(notice));
  terminal.onClose(() => {
    closed = true;
  });
  return {
    text: () => Buffer.concat(chunks).toString(),
    notices,
    sizes: () => notices.filter((notice) => notice.type === 'size'),
    closed: () => closed,
  };
}

describe('tabs attached to a host’s tmux', () => {
  let hosts: TmuxHosts;
  const setup = () => {
    const tmux = new FakeTmux();
    hosts = new TmuxHosts();
    const host: TmuxHost = { key: 'conn-1', run: tmux.run, open: tmux.open };
    const attach = (options: Partial<Parameters<TmuxHosts['attach']>[1]> = {}) =>
      hosts.attach(host, { create: true, cols: 90, rows: 25, ...options });
    return { tmux, host, attach };
  };

  afterEach(() => hosts?.close());

  it('reads a host once for the lists that ask every few seconds, and again after acting', async () => {
    const { tmux, host } = setup();
    tmux.addSession('work');
    expect((await hosts.read(host, { maxAgeMs: 10_000 })).environment?.sessions).toHaveLength(1);
    await hosts.read(host, { maxAgeMs: 10_000 });
    expect(tmux.probes.get('tmux-list')).toBe(1);
    // Asked for as it is now.
    await hosts.read(host);
    expect(tmux.probes.get('tmux-list')).toBe(2);
    await hosts.act(host, { kind: 'tmux', action: 'new-session', name: 'logs' });
    expect((await hosts.read(host, { maxAgeMs: 10_000 })).environment?.sessions).toHaveLength(2);
    expect(tmux.probes.get('tmux-list')).toBe(3);
  });

  it('acts with the version the host listed its tmux as', async () => {
    const { tmux, host } = setup();
    tmux.version = 'tmux 3.1';
    await hosts.act(host, { kind: 'tmux', action: 'new-session', name: 'old' });
    expect(tmux.ran.at(-1)).toEqual(expect.arrayContaining(['new-session', '-s', 'old']));
    expect(tmux.ran.at(-1)).not.toContain('-e');

    const current = setup();
    await hosts.act(current.host, { kind: 'tmux', action: 'new-session', name: 'new' });
    expect(current.tmux.ran.at(-1)).toEqual(expect.arrayContaining(['-e', 'COLORTERM=truecolor']));
  });

  it('starts the session a tab asks for with the color it draws', async () => {
    const { tmux, attach } = setup();
    await attach({ sessionName: 'work' });
    const started = tmux.ran.find((words) => words.includes('new-session'));
    expect(started).toEqual(expect.arrayContaining(['-e', 'COLORTERM=truecolor', '-s', 'work']));
  });

  it('draws the pane as it is, at the size the tab has room for, and follows what it prints', async () => {
    const { tmux, attach } = setup();
    const session = tmux.addSession('work', [[{ screen: ['$ make', 'done', '$ '], cursor: { x: 2, y: 2 } }]]);
    const terminal = await attach({ sessionId: id(session.id), blockId: id('%0') });
    expect(terminal).toMatchObject({ sessionId: id('$0'), blockId: id('%0'), sessionName: 'work', pane: '%0' });
    const tab = watch(terminal);
    expect(tab.text()).toBe('\x1bc\x1b(B\x1b)0$ make\r\ndone\r\n$ \x1b[0m\x0f\x1b[3;3H');
    expect(tab.sizes().at(-1)).toEqual({ type: 'size', cols: 90, rows: 25 });
    expect(session.windows[0]!.panes[0]).toMatchObject({ cols: 90, rows: 25 });

    tmux.clients[0]!.output('%0', 'hello\r\n');
    await vi.waitFor(() => expect(tab.text().endsWith('hello\r\n')).toBe(true));
    // What another pane of the session prints is not this tab's.
    tmux.clients[0]!.output('%9', 'elsewhere');
    tmux.clients[0]!.output('%0', '!');
    await vi.waitFor(() => expect(tab.text().endsWith('hello\r\n!')).toBe(true));
  });

  it('types into the pane byte for byte, a few hundred to a command', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('work');
    const terminal = await attach();
    terminal.write(Buffer.from('ls -l\r'));
    terminal.write(Buffer.from('café \x1b[A'));
    const pasted = Buffer.alloc(600, 0x61);
    terminal.write(pasted);
    await terminal.drain();
    expect(tmux.keys.every((typed) => typed.pane === '%0')).toBe(true);
    expect(Buffer.concat(tmux.keys.map((typed) => typed.bytes)).toString()).toBe(`ls -l\rcafé \x1b[A${pasted.toString()}`);
    expect(tmux.keys.slice(2).map((typed) => typed.bytes.length)).toEqual([256, 256, 88]);
    expect(tmux.lines).toContain("send-keys -H -t '%0' 6c 73 20 2d 6c 0d");
  });

  it('tells the tab the size tmux gives the pane when another client decides it', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('work');
    tmux.follows = false;
    const terminal = await attach({ cols: 120, rows: 40 });
    const tab = watch(terminal);
    expect(tab.sizes().at(-1)).toEqual({ type: 'size', cols: 80, rows: 24 });
    // The other client lets go: the pane takes the size the tab asked for, and the tab hears of it.
    tmux.follows = true;
    terminal.resize(100, 30);
    await vi.waitFor(() => expect(tab.sizes().at(-1)).toEqual({ type: 'size', cols: 100, rows: 30 }));
    // A size it is refused again is answered with the size the pane keeps.
    tmux.follows = false;
    const told = tab.sizes().length;
    terminal.resize(140, 50);
    await vi.waitFor(() => expect(tab.sizes().length).toBeGreaterThan(told));
    expect(tab.sizes().at(-1)).toEqual({ type: 'size', cols: 100, rows: 30 });
  });

  it('shares one client among the tabs of a session and detaches with the last of them', async () => {
    const { tmux, host, attach } = setup();
    const session = tmux.addSession('work', [[{}], [{}]]);
    const first = await attach({ sessionId: id(session.id), blockId: id('%0') });
    const second = await attach({ sessionId: id(session.id), blockId: id('%1') });
    expect(tmux.opened).toBe(1);
    // While a client is attached it is asked for the list: no command is started on the host.
    const probes = tmux.probes.get('tmux-list');
    expect((await hosts.read(host)).environment?.sessions[0]?.windows).toHaveLength(2);
    expect(tmux.probes.get('tmux-list')).toBe(probes);

    first.close();
    expect(tmux.clients).toHaveLength(1);
    tmux.clients[0]!.output('%1', 'still here');
    const tab = watch(second);
    await vi.waitFor(() => expect(tab.text()).toContain('still here'));
    second.close();
    await vi.waitFor(() => expect(tmux.clients).toHaveLength(0));
    // The session runs on, and the next tab starts a client of its own.
    expect(tmux.sessions).toHaveLength(1);
    await attach({ sessionId: id(session.id), blockId: id('%0') });
    expect(tmux.opened).toBe(2);
  });

  it('gives the panes of one window the sizes their tabs have, side by side', async () => {
    const { tmux, attach } = setup();
    const session = tmux.addSession('work', [[{ cols: 40 }, { cols: 39 }]]);
    const left = watch(await attach({ sessionId: id(session.id), blockId: id('%0'), cols: 60, rows: 30 }));
    const right = watch(await attach({ sessionId: id(session.id), blockId: id('%1'), cols: 50, rows: 30 }));
    await vi.waitFor(() => {
      expect(left.sizes().at(-1)).toEqual({ type: 'size', cols: 60, rows: 30 });
      expect(right.sizes().at(-1)).toEqual({ type: 'size', cols: 50, rows: 30 });
    });
    expect(tmux.lines).toContain("refresh-client -C '@0:111x30'");
  });

  it('ends the tab of a pane that was closed on the server, and leaves the others', async () => {
    const { tmux, attach } = setup();
    const session = tmux.addSession('work', [[{}], [{}]]);
    const kept = await attach({ sessionId: id(session.id), blockId: id('%0') });
    const closed = await attach({ sessionId: id(session.id), blockId: id('%1') });
    const tab = watch(closed);
    tmux.closePane('%1');
    await vi.waitFor(() => expect(tab.closed()).toBe(true));
    expect(closed.ending()).toEqual({ reason: 'completed' });
    expect(watch(kept).closed()).toBe(false);
    expect(tmux.clients).toHaveLength(1);
  });

  it('says that the session has ended when tmux ends the client with it', async () => {
    const { tmux, attach } = setup();
    const session = tmux.addSession('work');
    const terminal = await attach();
    const tab = watch(terminal);
    tmux.endSession(session);
    await vi.waitFor(() => expect(tab.closed()).toBe(true));
    expect(terminal.ending()).toMatchObject({ reason: 'completed', message: expect.stringMatching(/session has ended/i) });
  });

  it('tells a session that ended from a client that another one detached', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('work');
    const terminal = await attach();
    const tab = watch(terminal);
    tmux.clients[0]!.exit('detached (from session work)');
    await vi.waitFor(() => expect(tab.closed()).toBe(true));
    expect(terminal.ending()).toMatchObject({ reason: 'disconnected', message: expect.stringMatching(/detached/) });
  });

  it('says that the connection is gone when the client breaks off or its host is forgotten', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('work');
    const dropped = await attach();
    const tab = watch(dropped);
    tmux.clients[0]!.drop();
    await vi.waitFor(() => expect(tab.closed()).toBe(true));
    expect(dropped.ending()).toMatchObject({ reason: 'disconnected' });

    const forgotten = await attach();
    const other = watch(forgotten);
    hosts.forget('conn-1', 'The connection to the host closed.');
    await vi.waitFor(() => expect(other.closed()).toBe(true));
    expect(forgotten.ending()).toEqual({ reason: 'disconnected', message: 'The connection to the host closed.' });
  });

  it('follows a session that is renamed while a tab shows it', async () => {
    const { tmux, host, attach } = setup();
    const session = tmux.addSession('work');
    const terminal = await attach();
    const tab = watch(terminal);
    await hosts.act(host, { kind: 'tmux', action: 'rename-session', session: id(session.id), name: 'deploys' });
    await vi.waitFor(() => expect(tab.notices).toContainEqual({ type: 'renamed', name: 'deploys' }));
    expect(terminal.sessionName).toBe('deploys');
  });

  it('tells a tab the folder its pane is in, and follows the pane from one to the next', async () => {
    const { tmux, attach } = setup();
    const session = tmux.addSession('work', [[{ cwd: '/home/alice' }, { cwd: '/var/log' }]]);
    const [first, second] = session.windows[0]!.panes;
    const terminal = await attach({ sessionId: id(session.id), blockId: id(first!.id) });
    const tab = watch(terminal);
    const folders = () => tab.notices.filter((notice) => notice.type === 'folder');
    // Where the pane is when the tab attaches: no shell has to report it.
    await vi.waitFor(() => expect(folders()).toEqual([{ type: 'folder', path: '/home/alice' }]));
    expect(tmux.lines).toContain("refresh-client -B 'muxus-folder:%*:#{pane_current_path}'");

    // tmux tells every pane's folder at its first look: nothing new to this tab.
    tmux.look();
    // A name may hold what tmux divides its own words by.
    first!.cwd = '/srv/app : a|b';
    second!.cwd = '/etc';
    tmux.look();
    await vi.waitFor(() => expect(folders().at(-1)).toEqual({ type: 'folder', path: '/srv/app : a|b' }));
    expect(folders()).toHaveLength(2);

    // tmux cannot always tell, as with a program of another user: the folder it last named stands.
    first!.cwd = '';
    tmux.look();
    first!.cwd = '/srv/app : a|b';
    tmux.look();
    first!.cwd = '/tmp';
    tmux.look();
    await vi.waitFor(() => expect(folders().at(-1)).toEqual({ type: 'folder', path: '/tmp' }));
    expect(folders()).toHaveLength(3);
  });

  it('keeps the newest folder for a tab that listens later, and each tab of a pane hears its own', async () => {
    const { tmux, attach } = setup();
    const session = tmux.addSession('work', [[{ cwd: '/home/alice' }]]);
    const pane = session.windows[0]!.panes[0]!;
    const target = { sessionId: id(session.id), blockId: id(pane.id) };
    const early = await attach(target);
    await vi.waitFor(() => expect(tmux.lines.some((line) => line.includes('muxus-folder'))).toBe(true));
    pane.cwd = '/srv/app';
    tmux.look();
    pane.cwd = '/srv/app/src';
    tmux.look();
    // Read by the link before anything listens to the tab.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const late = await attach(target);
    const heard = (terminal: TmuxTerminal) => watch(terminal).notices.filter((notice) => notice.type === 'folder');
    expect(heard(early)).toEqual([{ type: 'folder', path: '/srv/app/src' }]);
    const second = heard(late);
    await vi.waitFor(() => expect(second).toEqual([{ type: 'folder', path: '/srv/app/src' }]));
  });

  it('starts the session a tab asks for, once however often the tab asks', async () => {
    const { tmux, attach } = setup();
    const first = await attach({ startKey: 'tab-1', sessionName: 'deploys' });
    expect(first).toMatchObject({ sessionName: 'deploys', sessionId: id('$0') });
    expect(tmux.sessions[0]).toMatchObject({ name: 'deploys', startKey: 'tab-1' });
    // The size of the tab, from its first line on.
    expect(tmux.sessions[0]!.windows[0]!.panes[0]).toMatchObject({ cols: 90, rows: 25 });
    // The tab's socket was lost before it heard which session it got: it asks again.
    const again = await attach({ startKey: 'tab-1', sessionName: 'deploys' });
    expect(again.sessionId).toBe(first.sessionId);
    expect(tmux.sessions).toHaveLength(1);
    // Another tab that wants a session of its own gets one, which tmux names itself.
    const other = await attach({ startKey: 'tab-2', sessionName: 'deploys' });
    expect(other.sessionId).toBe(id('$1'));
    expect(tmux.sessions).toHaveLength(2);
  });

  it('attaches to the first session there is, at the pane in focus', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('first', [[{}, {}]]);
    tmux.addSession('second');
    expect(await attach()).toMatchObject({ sessionId: id('$0'), blockId: id('%0'), sessionName: 'first' });
  });

  it('finds a session by its name when its id is from before a restart', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('scratch');
    tmux.addSession('work');
    const before = { sessionId: '1796700000$0', blockId: '1796700000%0', sessionName: 'work' };
    // Not `$0` of the server that runs now. Its pane is not the one the tab showed, and nobody asked for a new one.
    await expect(attach({ ...before, create: false })).rejects.toMatchObject({ what: 'terminal' });
    const terminal = await attach(before);
    // Never a pane somebody else may have open: a new window in the session of that name.
    expect(terminal).toMatchObject({ sessionId: id('$1'), blockId: id('%2') });
    expect(tmux.sessions[1]!.windows).toHaveLength(2);
    expect(tmux.sessions[0]!.windows).toHaveLength(1);
  });

  it('gives a pane that was split off, and the one it was split from, the sizes of their tabs', async () => {
    const { tmux, host, attach } = setup();
    const session = tmux.addSession('work');
    const left = watch(await attach({ sessionId: id(session.id), blockId: id('%0'), cols: 121, rows: 30 }));
    const made = await hosts.act(host, {
      kind: 'tmux',
      action: 'split',
      session: id(session.id),
      block: id('%0'),
      direction: 'right',
    });
    expect(made.made).toEqual({ session: id('$0'), block: id('%1') });
    // The tab of the pane that was halved hears of it.
    await vi.waitFor(() => expect(left.sizes().at(-1)).toEqual({ type: 'size', cols: 60, rows: 30 }));
    // The split is the session's: a list read through the attached client shows it.
    const window = (await hosts.read(host)).environment!.sessions[0]!.windows[0]!;
    expect(window.layout).toMatchObject({ direction: 'horizontal', first: { terminal: id('%0') }, second: { terminal: id('%1') } });
    const right = watch(await attach({ sessionId: id(session.id), blockId: made.made!.block, cols: 60, rows: 30 }));
    expect(right.sizes().at(-1)).toEqual({ type: 'size', cols: 60, rows: 30 });
    expect(tmux.opened).toBe(1);
  });

  it('starts nothing for a tab nobody asked for, and says what is gone', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('scratch');
    await expect(attach({ sessionId: '1796700000$4', create: false })).rejects.toBeInstanceOf(TmuxGone);
    await expect(attach({ sessionId: '1796700000$4', sessionName: 'work', create: false })).rejects.toMatchObject({
      what: 'session',
      message: expect.stringMatching(/session work has ended/),
    });
    await expect(attach({ sessionId: id('$0'), blockId: id('%7'), create: false })).rejects.toMatchObject({ what: 'terminal' });
    expect(tmux.sessions).toHaveLength(1);
    expect(tmux.sessions[0]!.windows).toHaveLength(1);
  });

  it('opens a new window in place of a pane that is gone, and a new session under the name of one that ended', async () => {
    const { tmux, attach } = setup();
    tmux.addSession('scratch');
    const window = await attach({ sessionId: id('$0'), blockId: id('%7') });
    expect(window.blockId).toBe(id('%1'));
    expect(tmux.sessions[0]!.windows).toHaveLength(2);
    const session = await attach({ sessionId: '1796700000$4', sessionName: 'work' });
    expect(session).toMatchObject({ sessionId: id('$1'), sessionName: 'work' });
  });

  it('attaches nowhere without a way to start a client, or to a tmux that is too old', async () => {
    const { tmux, host, attach } = setup();
    tmux.addSession('work');
    await expect(hosts.attach({ key: host.key, run: host.run }, { create: true, cols: 80, rows: 24 })).rejects.toSatisfy((error) =>
      isTmuxError(error, 'not_supported'),
    );
    tmux.version = 'tmux 3.1c';
    await expect(attach()).rejects.toSatisfy((error) => isTmuxError(error, 'not_supported') && /3\.2 or newer/.test((error as Error).message));
    tmux.installed = false;
    await expect(attach()).rejects.toSatisfy((error) => isTmuxError(error, 'not_found'));
  });
});
