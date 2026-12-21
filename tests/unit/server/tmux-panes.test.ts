import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTmuxError } from '../../../server/src/tmux/control.js';
import { TmuxHosts, type TmuxHost } from '../../../server/src/tmux/hosts.js';
import { TmuxGone, type TmuxTerminal, type TmuxTerminalNotice } from '../../../server/src/tmux/link.js';
import { captureCommands, drawPane, parsePaneState, type PaneState } from '../../../server/src/tmux/screen.js';
import { FakeTmux } from './tmux-fake.js';

const STAMP = '1796800000';
const id = (own: string) => `${STAMP}${own}`;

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
