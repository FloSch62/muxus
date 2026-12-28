import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, inject, it, vi } from 'vitest';
import type { RexSession, TmuxEnvironment } from '@muxus/shared';
import { remoteProbeRunner } from '../../server/src/environments/probe-runner.js';
import { SshTransport } from '../../server/src/ssh/engine.js';
import { TmuxHosts, sshTmuxOpen, type TmuxAttachOptions, type TmuxHost } from '../../server/src/tmux/hosts.js';
import { TmuxGone, type TmuxTerminal, type TmuxTerminalNotice } from '../../server/src/tmux/link.js';
import { parseTmuxVersion, splitTmuxId, tmuxAtLeast } from '../../server/src/tmux/listing.js';

const server = inject('tmux');
/** Since tmux 3.3 a client says how large each of its windows is; before, how large all of them are. */
const sizesPerWindow = tmuxAtLeast(parseTmuxVersion(server.version).version, 3, 3);

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close();
});

/** Run a command in the container as one of its users, the way they would at a prompt of their own. */
function asUser(user: string, command: string): string {
  return execFileSync('docker', ['exec', '-u', user, server.container, 'sh', '-c', command], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20_000,
  }).trim();
}

/** Log in as one of the container's users, the way a tab's connection does. */
async function login(user: string): Promise<{ tmux: TmuxHosts; host: TmuxHost; transport: SshTransport }> {
  const transport = new SshTransport({ host: '127.0.0.1', port: server.port, verifyHostKey: async () => true });
  closers.push(() => transport.close());
  await transport.connect();
  expect((await transport.authPassword(user, `${user}-pass`)).success).toBe(true);
  const tmux = new TmuxHosts();
  closers.push(() => tmux.close());
  return { tmux, host: { key: user, run: remoteProbeRunner(transport), open: sshTmuxOpen(transport) }, transport };
}

/** What a terminal printed without the sequences that colour it, title it or move the cursor. */
// oxlint-disable-next-line no-control-regex
const TITLE_SEQUENCE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// oxlint-disable-next-line no-control-regex
const CONTROL_SEQUENCE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
// oxlint-disable-next-line no-control-regex
const ESCAPE_SEQUENCE = /\x1b(?:[@-Z\\^_c=>]|[()][0-9A-B])/g;

function plain(text: string): string {
  return text.replace(TITLE_SEQUENCE, '').replace(CONTROL_SEQUENCE, '').replace(ESCAPE_SEQUENCE, '');
}

/** Everything a terminal has sent and was told, and a wait for something to show up in what it printed. */
function watch(terminal: TmuxTerminal) {
  let text = '';
  let closed = false;
  const notices: TmuxTerminalNotice[] = [];
  terminal.onNotice((notice) => notices.push(notice));
  terminal.onData((data) => {
    text += data.toString('utf8');
  });
  terminal.onClose(() => {
    closed = true;
  });
  closers.push(() => terminal.close());
  return {
    seen: (pattern: RegExp) => vi.waitFor(() => expect(plain(text)).toMatch(pattern), { timeout: 15_000, interval: 50 }),
    ended: () => vi.waitFor(() => expect(closed).toBe(true), { timeout: 15_000, interval: 50 }),
    text: () => text,
    notices,
    /** The size tmux last said the pane has. */
    size: () => notices.filter((notice) => notice.type === 'size').at(-1),
    told: (notice: Partial<TmuxTerminalNotice>) =>
      vi.waitFor(() => expect(notices).toContainEqual(expect.objectContaining(notice)), { timeout: 15_000, interval: 50 }),
  };
}

/**
 * tmux gives a pane its new size at once and tells the program inside a
 * moment later, so that dragging a window's edge is one change to it.
 */
const ptyResized = () => new Promise((resolve) => setTimeout(resolve, 500));

function type(terminal: TmuxTerminal, line: string): void {
  terminal.write(Buffer.from(`${line}\r`));
}

const attachTo = (tmux: TmuxHosts, host: TmuxHost, options: Partial<TmuxAttachOptions>) =>
  tmux.attach(host, { create: true, cols: 100, rows: 30, ...options });

async function environment(tmux: TmuxHosts, host: TmuxHost): Promise<TmuxEnvironment> {
  const reading = await tmux.read(host);
  expect(reading.problem).toBeUndefined();
  return reading.environment!;
}

async function sessionNamed(tmux: TmuxHosts, host: TmuxHost, name: string): Promise<RexSession> {
  const session = (await environment(tmux, host)).sessions.find((candidate) => candidate.label === name);
  expect(session, `session ${name}`).toBeDefined();
  return session!;
}

const panes = (session: RexSession) => session.windows.flatMap((window) => window.terminals.map((entry) => entry.id));

describe('a user’s tmux', () => {
  it('is found on the host without a server being started', async () => {
    const { tmux, host } = await login('alice');
    const found = await environment(tmux, host);
    expect(found).toMatchObject({ kind: 'tmux', sessions: [] });
    expect(found.unsupported).toBeUndefined();
    expect(server.version).toBe(`tmux ${found.version}`);
    // Looking started nothing.
    expect(() => asUser('alice', 'tmux list-sessions')).toThrow(/no server running|error connecting/);
  });

  it('starts a session whose pane takes input and follows the window’s size', async () => {
    const { tmux, host } = await login('alice');
    const made = await tmux.act(host, { kind: 'tmux', action: 'new-session', name: 'work' });
    expect(made).toMatchObject({ ok: true, made: { session: expect.any(String), block: expect.any(String), name: 'work' } });

    const terminal = await attachTo(tmux, host, { sessionId: made.made!.session, blockId: made.made!.block, cols: 90, rows: 20 });
    expect(terminal).toMatchObject({ sessionId: made.made!.session, blockId: made.made!.block, sessionName: 'work' });
    const output = watch(terminal);
    expect(output.size()).toEqual({ type: 'size', cols: 90, rows: 20 });
    type(terminal, 'echo hello-$((40+2)) size-$(tput cols)x$(tput lines)');
    await output.seen(/hello-42 size-90x20/);

    terminal.resize(100, 30);
    await output.told({ type: 'size', cols: 100, rows: 30 });
    await ptyResized();
    type(terminal, 'echo now-$(tput cols)x$(tput lines)');
    await output.seen(/now-100x30/);

    // Characters of several bytes arrive whole, however the input was cut.
    const line = Buffer.from('echo "ünï-日本-😀"\r');
    terminal.write(line.subarray(0, 8));
    terminal.write(line.subarray(8, 13));
    terminal.write(line.subarray(13));
    // On a line of its own: the shell's echo of the command is another line.
    await output.seen(/[\r\n]ünï-日本-😀/);

    const session = await sessionNamed(tmux, host, 'work');
    expect(session).toMatchObject({ id: made.made!.session, server: 'tmux' });
    expect(panes(session)).toEqual([made.made!.block]);
    // The shells of a server Muxus started are the user's own, in the user's own language.
    type(terminal, 'echo "lc=[${LC_ALL-unset}] lang=[$LANG]"');
    await output.seen(/lc=\[unset\] lang=\[C\.UTF-8\]/);
    type(terminal, 'echo "caps=$TERM_PROGRAM/$PI_IMAGE_PROTOCOL/$PI_HYPERLINKS/$COLORTERM"');
    await output.seen(/caps=tmux\/kitty\/1\/truecolor/);
    type(terminal, 'test -n "$TMUX" && echo "pane=$TMUX_PANE"');
    await output.seen(/pane=%\d+/);
  });

  it('shows a tab that attaches later what the pane already printed', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const terminal = await attachTo(tmux, host, { sessionId: session.id, blockId: panes(session)[0]! });
    const output = watch(terminal);
    await output.seen(/hello-42 size-90x20[\s\S]*now-100x30[\s\S]*ünï-日本-😀/);
    // And what it prints from here on.
    type(terminal, 'echo later-$((1+1))');
    await output.seen(/later-2/);
  });

  it('lists what runs in a pane and where, and follows the names given to a window and a session', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const terminal = await attachTo(tmux, host, { sessionId: session.id, blockId: panes(session)[0]! });
    const output = watch(terminal);
    type(terminal, 'cd /tmp && sleep 300');
    await vi.waitFor(
      async () => {
        const [window] = (await sessionNamed(tmux, host, 'work')).windows;
        expect(window!.terminals[0]).toMatchObject({ process: 'sleep', cwd: '/tmp', columns: 100, rows: 30 });
        // Named after its program by tmux, which is not a name somebody gave it.
        expect(window).toMatchObject({ label: 'sleep' });
        expect(window!.named).toBeUndefined();
      },
      { timeout: 10_000, interval: 200 },
    );

    const window = session.windows[0]!.id;
    const rename = (name: string) =>
      tmux.act(host, { kind: 'tmux', action: 'rename-window', session: session.id, window, name });
    expect(await rename('build')).toEqual({ ok: true, output: '' });
    expect((await sessionNamed(tmux, host, 'work')).windows[0]).toMatchObject({ label: 'build', named: true });
    // The tab hears that its session's lists changed.
    await output.told({ type: 'changed' });
    // Without a name tmux names the window after its program again.
    expect(await rename('')).toEqual({ ok: true, output: '' });
    await vi.waitFor(async () => expect((await sessionNamed(tmux, host, 'work')).windows[0]!.named).toBeUndefined());

    const named = (name: string) => tmux.act(host, { kind: 'tmux', action: 'rename-session', session: session.id, name });
    expect(await named('jobs')).toEqual({ ok: true, output: '' });
    await output.told({ type: 'renamed', name: 'jobs' });
    expect(terminal.sessionName).toBe('jobs');
    expect((await sessionNamed(tmux, host, 'jobs')).id).toBe(session.id);
    expect(await named('work')).toEqual({ ok: true, output: '' });
    await output.told({ type: 'renamed', name: 'work' });
    terminal.write(Buffer.from('\x03'));
    type(terminal, 'cd');
  });

  it('tells a tab the folder its pane is in, with no shell reporting one', async () => {
    const { tmux, host } = await login('alice');
    const made = await tmux.act(host, { kind: 'tmux', action: 'new-session', name: 'folders' });
    const ended = () => tmux.act(host, { kind: 'tmux', action: 'end-session', session: made.made!.session });
    try {
      const terminal = await attachTo(tmux, host, { sessionId: made.made!.session, blockId: made.made!.block });
      const output = watch(terminal);
      const folder = () => output.notices.filter((notice) => notice.type === 'folder').at(-1);
      const inFolder = (path: string) =>
        vi.waitFor(() => expect(folder()).toEqual({ type: 'folder', path }), { timeout: 15_000, interval: 50 });
      // Where the pane is as the tab attaches.
      await inFolder('/home/alice');
      // A name that holds what tmux divides its own words by arrives whole.
      type(terminal, 'mkdir -p "/tmp/a : b|c" && cd "/tmp/a : b|c"');
      await inFolder('/tmp/a : b|c');
      // The folder of the program in front, which is where its files are.
      type(terminal, '(cd /usr/share && sleep 300)');
      await inFolder('/usr/share');
      terminal.write(Buffer.from('\x03'));
      await inFolder('/tmp/a : b|c');
      type(terminal, 'cd');
      await inFolder('/home/alice');
      // The shell said nothing of it: what the tab was told came from tmux.
      for (const report of ['\x1b]7;', '\x1b]133;', '\x1b]633;']) expect(output.text()).not.toContain(report);
    } finally {
      await ended();
    }
    expect((await environment(tmux, host)).sessions.map((session) => session.label)).toEqual(['work']);
  });

  it('shows two windows of a session through one client, each at its own size', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const made = await tmux.act(host, { kind: 'tmux', action: 'new-window', session: session.id });
    expect(made).toMatchObject({ ok: true, made: { session: session.id, block: expect.any(String) } });
    expect(panes(await sessionNamed(tmux, host, 'work'))).toEqual([panes(session)[0], made.made!.block]);

    const first = await attachTo(tmux, host, { sessionId: session.id, blockId: panes(session)[0]! });
    const second = await attachTo(tmux, host, { sessionId: session.id, blockId: made.made!.block, cols: 120, rows: 40 });
    const [firstOutput, secondOutput] = [watch(first), watch(second)];
    await ptyResized();
    type(second, 'echo second-$(tput cols)x$(tput lines)');
    type(first, 'echo first-$(tput cols)x$(tput lines)');
    await firstOutput.seen(/first-100x30/);
    if (sizesPerWindow) {
      await secondOutput.seen(/second-120x40/);
    } else {
      // Both windows are as large as the smaller tab, and the larger tab is told.
      await secondOutput.seen(/second-100x30/);
      expect(secondOutput.size()).toEqual({ type: 'size', cols: 100, rows: 30 });
    }
    // Each tab gets what its own pane prints.
    expect(plain(secondOutput.text())).not.toMatch(/first-/);
    expect(plain(firstOutput.text())).not.toMatch(/second-/);
    expect(asUser('alice', 'tmux list-clients -F "#{client_control_mode}"')).toBe('1');

    // One tab leaving does not take the other's client away, and the last one does.
    first.close();
    type(second, 'echo still-$((2+3))');
    await secondOutput.seen(/still-5/);
    second.close();
    await vi.waitFor(() => expect(asUser('alice', 'tmux list-clients')).toBe(''), { timeout: 5_000, interval: 100 });
    // Everything is still there.
    expect(panes(await sessionNamed(tmux, host, 'work'))).toHaveLength(2);
  });

  it('gives the panes of a split window the sizes their tabs ask for, as far as they fit together', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const window = session.windows[1]!;
    asUser('alice', `tmux split-window -d -h -t '${splitTmuxId(window.id)!.own}'`);
    const split = (await sessionNamed(tmux, host, 'work')).windows[1]!;
    const [left, right] = split.terminals.map((terminal) => terminal.id);
    expect(split.layout).toMatchObject({ direction: 'horizontal', first: { terminal: left }, second: { terminal: right } });

    const first = await attachTo(tmux, host, { sessionId: session.id, blockId: left!, cols: 60, rows: 20 });
    const firstOutput = watch(first);
    // Its neighbour keeps its width, and no longer decides how tall the window is.
    expect(firstOutput.size()).toEqual({ type: 'size', cols: 60, rows: 20 });
    const second = await attachTo(tmux, host, { sessionId: session.id, blockId: right!, cols: 50, rows: 20 });
    const secondOutput = watch(second);
    expect(secondOutput.size()).toEqual({ type: 'size', cols: 50, rows: 20 });
    await vi.waitFor(() => expect(firstOutput.size()).toEqual({ type: 'size', cols: 60, rows: 20 }));
    await ptyResized();
    type(first, 'echo left-$(tput cols)x$(tput lines)');
    await firstOutput.seen(/left-60x20/);
    type(second, 'echo right-$(tput cols)x$(tput lines)');
    await secondOutput.seen(/right-50x20/);

    // Panes side by side are as tall as each other, and no taller than the tab with the least room.
    first.resize(80, 24);
    await firstOutput.told({ type: 'size', cols: 80, rows: 20 });
    expect(secondOutput.size()).toEqual({ type: 'size', cols: 50, rows: 20 });
    second.resize(50, 24);
    await firstOutput.told({ type: 'size', cols: 80, rows: 24 });
    await secondOutput.told({ type: 'size', cols: 50, rows: 24 });
  });

  it('splits a pane where a tab asks for it, and keeps the split for the next time the window is opened', async () => {
    const { tmux, host } = await login('alice');
    const made = await tmux.act(host, { kind: 'tmux', action: 'new-session', name: 'tiles' });
    const { session, block } = made.made as { session: string; block: string };
    const first = await attachTo(tmux, host, { sessionId: session, blockId: block, cols: 101, rows: 30 });
    const firstOutput = watch(first);

    const right = await tmux.act(host, { kind: 'tmux', action: 'split', session, block, direction: 'right' });
    expect(right).toMatchObject({ ok: true, made: { session } });
    const beside = right.made!.block!;
    // Each tab has half of the room the first one had.
    first.resize(50, 30);
    const second = await attachTo(tmux, host, { sessionId: session, blockId: beside, cols: 50, rows: 30 });
    const secondOutput = watch(second);
    await firstOutput.told({ type: 'size', cols: 50, rows: 30 });
    expect(secondOutput.size()).toEqual({ type: 'size', cols: 50, rows: 30 });
    await ptyResized();
    type(second, 'echo beside-$(tput cols)x$(tput lines)');
    await secondOutput.seen(/beside-50x30/);

    const below = await tmux.act(host, { kind: 'tmux', action: 'split', session, block: beside, direction: 'down' });
    expect(below).toMatchObject({ ok: true });
    // Two tabs one above the other have less room together than the tab beside them:
    // no pane gets more lines than its tab has, and the tall one leaves the rest empty.
    second.resize(50, 13);
    const third = await attachTo(tmux, host, { sessionId: session, blockId: below.made!.block!, cols: 50, rows: 12 });
    const thirdOutput = watch(third);
    await firstOutput.told({ type: 'size', cols: 50, rows: 26 });
    await secondOutput.told({ type: 'size', cols: 50, rows: 13 });
    expect(thirdOutput.size()).toEqual({ type: 'size', cols: 50, rows: 12 });
    third.close();
    const above = await tmux.act(host, { kind: 'tmux', action: 'split', session, block, direction: 'up' });
    expect(above).toMatchObject({ ok: true });

    // tmux keeps the arrangement: closing the tabs loses nothing of it.
    first.close();
    second.close();
    const window = (await sessionNamed(tmux, host, 'tiles')).windows[0]!;
    expect(window.terminals).toHaveLength(4);
    expect(window.layout).toMatchObject({
      direction: 'horizontal',
      first: { direction: 'vertical', first: { terminal: above.made!.block }, second: { terminal: block } },
      second: { direction: 'vertical', first: { terminal: beside }, second: { terminal: below.made!.block } },
    });
    expect(await tmux.act(host, { kind: 'tmux', action: 'end-session', session })).toMatchObject({ ok: true });
  });

  it('starts what is split from a pane in the folder the pane is in', async () => {
    const { tmux, host } = await login('alice');
    const made = await tmux.act(host, { kind: 'tmux', action: 'new-session', name: 'places' });
    const { session, block } = made.made as { session: string; block: string };
    const ended = () => tmux.act(host, { kind: 'tmux', action: 'end-session', session });
    /** Where tmux says a pane's program is. */
    const folderOf = async (pane: string) =>
      (await sessionNamed(tmux, host, 'places')).windows
        .flatMap((window) => window.terminals)
        .find((terminal) => terminal.id === pane)?.cwd;
    const startsIn = (pane: string, folder: string) =>
      vi.waitFor(async () => expect(await folderOf(pane)).toBe(folder), { timeout: 15_000, interval: 100 });
    try {
      const first = await attachTo(tmux, host, { sessionId: session, blockId: block });
      const firstOutput = watch(first);
      // A name tmux would read its own words in: `#S` is the session's name to it.
      type(first, 'mkdir -p "/tmp/c#Sharp dir" && cd "/tmp/c#Sharp dir" && echo there-$?');
      await firstOutput.seen(/there-0/);
      const right = await tmux.act(host, { kind: 'tmux', action: 'split', session, block, direction: 'right' });
      expect(right).toMatchObject({ ok: true });
      const beside = right.made!.block!;
      await startsIn(beside, '/tmp/c#Sharp dir');

      // The pane beside is not the one tmux has in focus: its own folder counts, not that one's.
      const second = await attachTo(tmux, host, { sessionId: session, blockId: beside });
      const secondOutput = watch(second);
      type(second, 'cd /usr/share && echo moved-$?');
      await secondOutput.seen(/moved-0/);
      const below = await tmux.act(host, { kind: 'tmux', action: 'split', session, block: beside, direction: 'down' });
      expect(below).toMatchObject({ ok: true });
      await startsIn(below.made!.block!, '/usr/share');

      // A window of its own starts in the home folder, unless it is asked to start where a pane is.
      const window = await tmux.act(host, { kind: 'tmux', action: 'new-window', session });
      await startsIn(window.made!.block!, '/home/alice');
      const placed = await tmux.act(host, { kind: 'tmux', action: 'new-window', session, folderOf: beside });
      await startsIn(placed.made!.block!, '/usr/share');

      // A folder that is gone: the new half starts as any shell does.
      type(second, 'mkdir /tmp/short-lived && cd /tmp/short-lived && rmdir /tmp/short-lived && echo gone-$?');
      await secondOutput.seen(/gone-0/);
      const after = await tmux.act(host, { kind: 'tmux', action: 'split', session, block: beside, direction: 'down' });
      expect(after).toMatchObject({ ok: true });
      await startsIn(after.made!.block!, '/home/alice');
    } finally {
      await ended();
    }
  });

  it('draws a pane at the size tmux gives it while a terminal elsewhere decides', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const pane = panes(session)[0]!;
    const terminal = await attachTo(tmux, host, { sessionId: session.id, blockId: pane });
    const output = watch(terminal);
    expect(output.size()).toEqual({ type: 'size', cols: 100, rows: 30 });
    // Somebody attaches from a terminal of 70 columns and 16 rows, one of which is tmux's status line, and
    // types: a window is as large as the terminal that was typed in last.
    asUser(
      'alice',
      `rm -f /tmp/keys; mkfifo /tmp/keys; (sleep 300 >/tmp/keys 2>/dev/null &); ` +
        `(TERM=xterm script -qfc 'stty rows 16 cols 70; exec tmux attach -t work \\; select-window -t :0' /dev/null </tmp/keys >/dev/null 2>&1 &); ` +
        `sleep 1; printf ' ' >/tmp/keys; sleep 0.5`,
    );
    await output.told({ type: 'size', cols: 70, rows: 15 });
    await ptyResized();
    type(terminal, 'echo theirs-$(tput cols)x$(tput lines)');
    await output.seen(/theirs-70x15/);

    // Once they leave, the window is the tab's own again.
    asUser(
      'alice',
      `for client in $(tmux list-clients -F '#{?client_control_mode,,#{client_name}}'); do tmux detach-client -t "$client"; done`,
    );
    await output.told({ type: 'size', cols: 100, rows: 30 });
  });

  it('draws the screen of a full-screen program, and the shell’s screen beneath it', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const pane = panes(session)[0]!;
    const first = await attachTo(tmux, host, { sessionId: session.id, blockId: pane });
    const firstOutput = watch(first);
    type(first, 'clear; echo before-$((10+1)); less /etc/passwd');
    await firstOutput.seen(/root:x:0:0/);

    const second = await attachTo(tmux, host, { sessionId: session.id, blockId: pane });
    const secondOutput = watch(second);
    const drawn = secondOutput.text();
    // The shell's screen, the switch to the program's, and what the program shows.
    // oxlint-disable-next-line no-control-regex
    expect(drawn).toMatch(/before-11[\s\S]*\x1b\[\?1049h[\s\S]*root:x:0:0/);
    second.write(Buffer.from('q'));
    await secondOutput.seen(/\$ $/);
    expect(secondOutput.text().slice(drawn.length)).toContain('\x1b[?1049l');
    type(second, 'echo after-$((20+2))');
    await secondOutput.seen(/after-22/);
    await firstOutput.seen(/after-22/);
  });

  it('ends a tab when its pane is closed, and every tab when the session ends', async () => {
    const { tmux, host } = await login('alice');
    const made = await tmux.act(host, { kind: 'tmux', action: 'new-session', name: 'short' });
    const more = await tmux.act(host, { kind: 'tmux', action: 'new-window', session: made.made!.session });
    const first = await attachTo(tmux, host, { sessionId: made.made!.session, blockId: made.made!.block });
    const second = await attachTo(tmux, host, { sessionId: made.made!.session, blockId: more.made!.block });
    const [firstOutput, secondOutput] = [watch(first), watch(second)];

    type(second, 'exit');
    await secondOutput.ended();
    expect(second.ending()).toEqual({ reason: 'completed' });
    type(first, 'echo alive-$((3+4))');
    await firstOutput.seen(/alive-7/);

    expect(await tmux.act(host, { kind: 'tmux', action: 'end-session', session: made.made!.session })).toEqual({
      ok: true,
      output: '',
    });
    await firstOutput.ended();
    expect(first.ending()).toEqual({ reason: 'completed', message: 'The tmux session has ended.' });
    expect((await environment(tmux, host)).sessions.map((session) => session.label)).toEqual(['work']);
  });

  it('comes back with a new shell where the pane is gone, unless nobody asked for the tab', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const { stamp } = splitTmuxId(session.id)!;
    const gonePane = `${stamp}%999`;
    const goneSession = `${stamp}$999`;

    // A tab that is restored on its own starts nothing.
    await expect(
      attachTo(tmux, host, { sessionId: session.id, blockId: gonePane, create: false }),
    ).rejects.toBeInstanceOf(TmuxGone);
    await expect(attachTo(tmux, host, { sessionId: goneSession, create: false })).rejects.toThrow(/has ended/);
    await expect(
      attachTo(tmux, host, { sessionId: goneSession, sessionName: 'nowhere', create: false }),
    ).rejects.toThrow(/tmux session nowhere has ended/);
    expect(panes(await sessionNamed(tmux, host, 'work'))).toEqual(panes(session));

    // One somebody asked for gets a new window in its session, never a pane another tab may show.
    const fresh = await attachTo(tmux, host, { sessionId: session.id, blockId: gonePane });
    watch(fresh);
    expect(fresh.sessionId).toBe(session.id);
    expect(panes(session)).not.toContain(fresh.blockId);
    expect(panes(await sessionNamed(tmux, host, 'work'))).toContain(fresh.blockId);

    // A session that is gone is found by its name, and started when it has to be.
    const byName = await attachTo(tmux, host, { sessionId: goneSession, sessionName: 'work', blockId: gonePane });
    watch(byName);
    expect(byName.sessionId).toBe(session.id);
    const started = await attachTo(tmux, host, { sessionId: goneSession, sessionName: 'again', blockId: gonePane });
    const output = watch(started);
    expect(started.sessionName).toBe('again');
    type(started, 'echo started-$((5+5))');
    await output.seen(/started-10/);
  });

  it('starts one session for a tab that asks for its own, however often it asks', async () => {
    const { tmux, host } = await login('alice');
    const before = (await environment(tmux, host)).sessions.length;
    const [first, second] = await Promise.all([
      attachTo(tmux, host, { startKey: 'tab-1' }),
      attachTo(tmux, host, { startKey: 'tab-1' }),
    ]);
    watch(first);
    watch(second);
    expect(second).toMatchObject({ sessionId: first.sessionId, blockId: first.blockId });
    // Another tab gets another, and a name that is taken is left to the session that has it.
    const other = await attachTo(tmux, host, { startKey: 'tab-2', sessionName: 'work' });
    watch(other);
    expect(other.sessionId).not.toBe(first.sessionId);
    expect(other.sessionName).not.toBe('work');
    expect((await environment(tmux, host)).sessions).toHaveLength(before + 2);
  });

  it('leaves no client behind when the connection closes while a pane is printing', async () => {
    const { tmux, host, transport } = await login('alice');
    // A pane that never stops printing, so tmux always has something left to write to its client.
    asUser('alice', "tmux new-session -d -s busy 'while :; do echo busy-line; done'");
    try {
      const session = await sessionNamed(tmux, host, 'busy');
      const terminal = await attachTo(tmux, host, { sessionId: session.id, blockId: panes(session)[0]! });
      await watch(terminal).seen(/busy-line/);
      expect(asUser('alice', 'tmux list-clients -t busy')).not.toBe('');
      // The connection goes, and nobody reads what the client prints any more. tmux lets a
      // client go only once it has written everything it had for it.
      transport.close();
      await vi.waitFor(() => expect(asUser('alice', 'tmux list-clients -t busy')).toBe(''), { timeout: 5_000, interval: 100 });
    } finally {
      asUser('alice', 'tmux kill-session -t busy');
    }
  });

  it('defaults images and links in an existing session and respects its settings when splitting', async () => {
    const { tmux, host } = await login('alice');
    asUser('alice', 'tmux new-session -d -s preferences');
    try {
      const { id: session } = await sessionNamed(tmux, host, 'preferences');
      const made = await tmux.act(host, { kind: 'tmux', action: 'new-window', session });
      const block = made.made!.block!;
      const first = await attachTo(tmux, host, { sessionId: session, blockId: block });
      const output = watch(first);
      type(first, 'echo "caps=$PI_IMAGE_PROTOCOL/$PI_HYPERLINKS"');
      await output.seen(/caps=kitty\/1/);

      asUser('alice', 'tmux set-environment -t preferences PI_IMAGE_PROTOCOL none && tmux set-environment -t preferences PI_HYPERLINKS 0');
      const split = await tmux.act(host, { kind: 'tmux', action: 'split', session, block, direction: 'down' });
      const second = await attachTo(tmux, host, { sessionId: session, blockId: split.made!.block! });
      const splitOutput = watch(second);
      type(second, 'echo "caps=$PI_IMAGE_PROTOCOL/$PI_HYPERLINKS"');
      await splitOutput.seen(/caps=none\/0/);
    } finally {
      asUser('alice', 'tmux kill-session -t preferences');
    }
  });

  it('does not take a new server’s sessions for the ones it knew', async () => {
    const { tmux, host } = await login('alice');
    const session = await sessionNamed(tmux, host, 'work');
    const terminal = await attachTo(tmux, host, { sessionId: session.id, blockId: panes(session)[0]! });
    const output = watch(terminal);
    asUser('alice', 'tmux kill-server');
    await output.ended();
    expect(terminal.ending()).toMatchObject({ reason: 'completed' });
    // A server started later numbers its sessions from the start again.
    asUser('alice', 'sleep 1.2; tmux new-session -d -s other; tmux new-session -d -s work');
    const now = await sessionNamed(tmux, host, 'work');
    expect(now.id).not.toBe(session.id);
    expect(await tmux.act(host, { kind: 'tmux', action: 'end-session', session: session.id })).toMatchObject({
      ok: false,
      output: expect.stringMatching(/restarted/),
    });
    expect((await environment(tmux, host)).sessions.map((listed) => listed.label).sort()).toEqual(['other', 'work']);
    // The tab finds its session by name.
    const again = await attachTo(tmux, host, { sessionId: session.id, sessionName: 'work', blockId: panes(session)[0]! });
    watch(again);
    expect(again.sessionId).toBe(now.id);
  });
});

describe('a host that has tmux and no server', () => {
  it('gets one when a tab asks for a session', async () => {
    const { tmux, host } = await login('bob');
    expect((await environment(tmux, host)).sessions).toEqual([]);
    await expect(attachTo(tmux, host, { sessionName: 'main', create: false })).rejects.toBeInstanceOf(TmuxGone);
    const terminal = await attachTo(tmux, host, { sessionName: 'main', cols: 132, rows: 43 });
    const output = watch(terminal);
    expect(terminal.sessionName).toBe('main');
    expect(output.size()).toEqual({ type: 'size', cols: 132, rows: 43 });
    type(terminal, 'echo first-$(tput cols)x$(tput lines)');
    await output.seen(/first-132x43/);
    // It outlives the connection that started it.
    terminal.close();
    const later = await login('bob');
    expect((await environment(later.tmux, later.host)).sessions.map((session) => session.label)).toEqual(['main']);
  });
});

describe('a host that opens few channels', () => {
  it('says so when a session’s client cannot be started, and still lists through the ones it has', async () => {
    asUser('narrow', 'tmux new-session -d -s one; tmux new-session -d -s two; tmux new-session -d -s three');
    const { tmux, host } = await login('narrow');
    const sessions = (await environment(tmux, host)).sessions;
    const first = await attachTo(tmux, host, { sessionId: sessions[0]!.id });
    const second = await attachTo(tmux, host, { sessionId: sessions[1]!.id });
    watch(first);
    watch(second);
    await expect(attachTo(tmux, host, { sessionId: sessions[2]!.id })).rejects.toThrow(/MaxSessions/);
    // tmux lists its sessions by name.
    expect((await environment(tmux, host)).sessions.map((session) => session.label)).toEqual(['one', 'three', 'two']);
  });
});
