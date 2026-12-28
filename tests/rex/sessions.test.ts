import { afterEach, describe, expect, inject, it, vi } from 'vitest';
import type { RexEnvironment, RexSession } from '@muxus/shared';
import { remoteProbeRunner } from '../../server/src/environments/probe-runner.js';
import { RexHosts, type RexHost } from '../../server/src/rex/hosts.js';
import { sshRexDial } from '../../server/src/rex/server.js';
import { RexGone, RexTerminal, type RexTerminalNotice } from '../../server/src/rex/terminal.js';
import { SshTransport } from '../../server/src/ssh/engine.js';

const server = inject('rex');
const CLIENT = { name: 'Muxus', version: '0.0.0-test' };

const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0).reverse()) close();
});

/** Log in as one of the container's users, the way a tab's connection does. */
async function login(user: string): Promise<{ rex: RexHosts; host: RexHost }> {
  const transport = new SshTransport({ host: '127.0.0.1', port: server.port, verifyHostKey: async () => true });
  closers.push(() => transport.close());
  await transport.connect();
  expect((await transport.authPassword(user, `${user}-pass`)).success).toBe(true);
  const rex = new RexHosts(CLIENT);
  closers.push(() => rex.close());
  return {
    rex,
    host: { key: user, run: remoteProbeRunner(transport), dial: (socket) => sshRexDial(transport, socket) },
  };
}

/** What a terminal printed without the sequences that colour it, title it or move the cursor. */
// oxlint-disable-next-line no-control-regex
const TITLE_SEQUENCE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
// oxlint-disable-next-line no-control-regex
const CONTROL_SEQUENCE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
// oxlint-disable-next-line no-control-regex
const ESCAPE_SEQUENCE = /\x1b[@-Z\\^_c]/g;

function plain(text: string): string {
  return text.replace(TITLE_SEQUENCE, '').replace(CONTROL_SEQUENCE, '').replace(ESCAPE_SEQUENCE, '');
}

/** Everything a terminal has sent, and a wait for something to show up in what it printed. */
function watch(terminal: RexTerminal) {
  let text = '';
  let closed = false;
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
  };
}

function type(terminal: RexTerminal, line: string): void {
  terminal.write(Buffer.from(`${line}\r`));
}

async function environment(rex: RexHosts, host: RexHost): Promise<RexEnvironment> {
  const reading = await rex.read(host);
  expect(reading.problem).toBeUndefined();
  return reading.environment!;
}

async function sessionNamed(rex: RexHosts, host: RexHost, name: string): Promise<RexSession> {
  const session = (await environment(rex, host)).sessions.find((candidate) => candidate.label === name);
  expect(session, `session ${name}`).toBeDefined();
  return session!;
}

describe('a user’s Rex server', () => {
  it('is found on the host without being started', async () => {
    const { rex, host } = await login('alice');
    const found = await environment(rex, host);
    expect(found).toMatchObject({ kind: 'rex', running: false, sessions: [] });
    // A server that is not running does not say which version it is.
    expect(found.version).toBeUndefined();
    // Looking again starts nothing either.
    expect((await environment(rex, host)).running).toBe(false);
  });

  it('starts when asked, and stays up after the connection that started it', async () => {
    const first = await login('alice');
    expect(await first.rex.act(first.host, { kind: 'rex', action: 'start-server' })).toEqual({ ok: true, output: '' });
    const started = await environment(first.rex, first.host);
    expect(started.running).toBe(true);
    expect(started.version).toBeTruthy();
    expect(server.version).toContain(started.version);
    const second = await login('alice');
    expect((await environment(second.rex, second.host)).running).toBe(true);
  });

  it('starts a session whose terminal takes input and follows the window’s size', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'work' });
    expect(made).toMatchObject({ ok: true, made: { session: expect.any(String), block: expect.any(String) } });

    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: made.made!.session,
      blockId: made.made!.block,
      cols: 90,
      rows: 20,
    });
    expect(terminal).toMatchObject({ sessionId: made.made!.session, blockId: made.made!.block });
    const output = watch(terminal);
    type(terminal, 'echo hello-$((40+2)) size-$(tput cols)x$(tput lines)');
    await output.seen(/hello-42 size-90x20/);

    terminal.resize(100, 30);
    type(terminal, 'echo now-$(tput cols)x$(tput lines)');
    await output.seen(/now-100x30/);

    // Characters of several bytes arrive whole, however the input was cut.
    const line = Buffer.from('echo "ünï-日本-😀"\r');
    terminal.write(line.subarray(0, 8));
    terminal.write(line.subarray(8, 13));
    terminal.write(line.subarray(13));
    // On a line of its own: the shell's echo of the command spells the bytes out instead.
    await output.seen(/[\r\n]ünï-日本-😀/);

    const session = await sessionNamed(rex, host, 'work');
    expect(session.id).toBe(made.made!.session);
    expect(session.windows.flatMap((window) => window.terminals.map((entry) => entry.id))).toEqual([made.made!.block]);
  });

  it('shows a tab that attaches later what the terminal already printed', async () => {
    const { rex, host } = await login('alice');
    const session = await sessionNamed(rex, host, 'work');
    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: session.id,
      blockId: session.windows[0]!.terminals[0]!.id,
      cols: 100,
      rows: 30,
    });
    const output = watch(terminal);
    await output.seen(/hello-42 size-90x20[\s\S]*now-100x30[\s\S]*ünï-日本-😀/);
  });

  it('says what a program reports about itself', async () => {
    const { rex, host } = await login('alice');
    const session = await sessionNamed(rex, host, 'work');
    const block = session.windows[0]!.terminals[0]!.id;
    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: session.id,
      blockId: block,
      cols: 100,
      rows: 30,
    });
    watch(terminal);
    type(terminal, "printf '\\033]7501;state=blocked:kind=question:app=deploy\\033\\\\'; sleep 30");
    await vi.waitFor(
      async () => {
        const now = await sessionNamed(rex, host, 'work');
        expect(now.windows[0]!.terminals[0]!.status).toMatchObject({ state: 'blocked', app: 'deploy' });
      },
      { timeout: 15_000, interval: 250 },
    );
    // What a program said stands until it says something else: ending it changes nothing by itself.
    terminal.write(Buffer.from('\x03'));
    type(terminal, "printf '\\033]7501;state=idle\\033\\\\'");
    await vi.waitFor(
      async () => {
        const now = await sessionNamed(rex, host, 'work');
        expect(now.windows[0]!.terminals[0]!.status?.state ?? 'idle').toBe('idle');
      },
      { timeout: 15_000, interval: 250 },
    );
  });

  it('splits a terminal on the side asked for', async () => {
    const { rex, host } = await login('alice');
    const session = await sessionNamed(rex, host, 'work');
    const first = session.windows[0]!.terminals[0]!.id;
    const split = await rex.act(host, { kind: 'rex', action: 'split', session: session.id, block: first, direction: 'left' });
    expect(split).toMatchObject({ ok: true, made: { session: session.id } });
    const added = split.made!.block!;
    expect(added).not.toBe(first);

    const window = (await sessionNamed(rex, host, 'work')).windows[0]!;
    expect(window.terminals.map((entry) => entry.id).sort()).toEqual([first, added].sort());
    // Side by side, the new terminal first.
    expect(window.layout).toMatchObject({
      direction: 'horizontal',
      first: { terminal: added },
      second: { terminal: first },
    });
  });

  it('starts what is split from a terminal in the folder the terminal is in', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'places' });
    const { session, block } = made.made as { session: string; block: string };
    /** Where the server says a terminal's program is. */
    const folderOf = async (terminal: string) =>
      (await sessionNamed(rex, host, 'places')).windows
        .flatMap((window) => window.terminals)
        .find((entry) => entry.id === terminal)?.cwd;
    const startsIn = (terminal: string, folder: string) =>
      vi.waitFor(async () => expect(await folderOf(terminal)).toBe(folder), { timeout: 15_000, interval: 250 });
    try {
      const terminal = await RexTerminal.attach({
        dial: await rex.dial(host),
        client: rex.client,
        sessionId: session,
        blockId: block,
        cols: 80,
        rows: 24,
      });
      const output = watch(terminal);
      type(terminal, 'mkdir -p "/tmp/c#Sharp dir" && cd "/tmp/c#Sharp dir" && echo there-$?');
      await output.seen(/there-0/);
      await startsIn(block, '/tmp/c#Sharp dir');

      const split = await rex.act(host, { kind: 'rex', action: 'split', session, block, direction: 'right' });
      expect(split).toMatchObject({ ok: true });
      await startsIn(split.made!.block!, '/tmp/c#Sharp dir');

      // A window of its own starts in the home folder, unless it is asked to start where a terminal is.
      const window = await rex.act(host, { kind: 'rex', action: 'new-window', session });
      await startsIn(window.made!.block!, '/home/alice');
      const placed = await rex.act(host, { kind: 'rex', action: 'new-window', session, folderOf: block });
      await startsIn(placed.made!.block!, '/tmp/c#Sharp dir');
    } finally {
      expect(await rex.act(host, { kind: 'rex', action: 'end-session', session })).toMatchObject({ ok: true });
    }
  });

  it('tells how a program ended, and gives the tab a new shell in the same session', async () => {
    const { rex, host } = await login('alice');
    const session = await sessionNamed(rex, host, 'work');
    const window = session.windows[0]!;
    const block = window.layout && 'first' in window.layout && 'terminal' in window.layout.first ? window.layout.first.terminal : '';
    expect(block).not.toBe('');
    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: session.id,
      blockId: block,
      cols: 80,
      rows: 24,
    });
    const output = watch(terminal);
    type(terminal, 'exit 7');
    await output.ended();
    expect(terminal.ending()).toMatchObject({ code: 7 });

    // The tab remembers a terminal that is gone now.
    const again = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: session.id,
      blockId: block,
      cols: 80,
      rows: 24,
    });
    expect(again.sessionId).toBe(session.id);
    expect(again.blockId).not.toBe(block);
    const fresh = watch(again);
    type(again, 'echo again-$((1+1))');
    await fresh.seen(/again-2/);
  });

  it('ends a session under the tab that shows it', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'short-lived' });
    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: made.made!.session,
      blockId: made.made!.block,
      cols: 80,
      rows: 24,
    });
    const output = watch(terminal);
    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session: made.made!.session })).toMatchObject({ ok: true });
    await output.ended();
    expect(terminal.ending()?.message).toMatch(/closed on the Rex server/);
    const left = (await environment(rex, host)).sessions.map((session) => session.label);
    expect(left).toContain('work');
    expect(left).not.toContain('short-lived');
  });

  it('leaves an ended session ended for a tab that comes back by itself, and starts it for one that is asked for', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'comes-back' });
    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session: made.made!.session })).toMatchObject({ ok: true });
    const tab = { client: rex.client, sessionId: made.made!.session, sessionName: 'comes-back', blockId: made.made!.block, cols: 80, rows: 24 };

    const gone = await RexTerminal.attach({ ...tab, dial: await rex.dial(host), create: false }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(gone).toBeInstanceOf(RexGone);
    expect((gone as RexGone).message).toMatch(/comes-back has ended/);
    expect((await environment(rex, host)).sessions.map((session) => session.label)).not.toContain('comes-back');

    const terminal = await RexTerminal.attach({ ...tab, dial: await rex.dial(host) });
    const output = watch(terminal);
    expect(terminal.sessionName).toBe('comes-back');
    type(terminal, 'echo back-$((20 + 3))');
    await output.seen(/back-23/);
    const again = await sessionNamed(rex, host, 'comes-back');
    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session: again.id })).toMatchObject({ ok: true });
  });

  it('starts a session of its own for a tab that asks for one, and one only when its attach is tried twice', async () => {
    const { rex, host } = await login('alice');
    const before = (await environment(rex, host)).sessions.map((session) => session.id);
    const tab = { client: rex.client, startKey: `tab-${Date.now()}`, cols: 80, rows: 24 };

    const terminal = await RexTerminal.attach({ ...tab, dial: await rex.dial(host) });
    const output = watch(terminal);
    expect(before).not.toContain(terminal.sessionId);
    // The server named it, and the tab is told the name.
    expect(terminal.sessionName).toBeTruthy();
    type(terminal, 'echo own-$((30 + 4))');
    await output.seen(/own-34/);

    const again = await RexTerminal.attach({ ...tab, dial: await rex.dial(host) });
    closers.push(() => again.close());
    expect(again.sessionId).toBe(terminal.sessionId);
    const other = await RexTerminal.attach({ ...tab, startKey: `${tab.startKey}-other`, dial: await rex.dial(host) });
    closers.push(() => other.close());
    expect(other.sessionId).not.toBe(terminal.sessionId);

    const after = (await environment(rex, host)).sessions;
    expect(after.map((session) => session.id).filter((id) => !before.includes(id)).sort()).toEqual(
      [terminal.sessionId, other.sessionId].sort(),
    );
    expect(after.find((session) => session.id === terminal.sessionId)?.label).toBe(terminal.sessionName);
    for (const session of [terminal.sessionId, other.sessionId]) {
      expect(await rex.act(host, { kind: 'rex', action: 'end-session', session })).toMatchObject({ ok: true });
    }
  });

  it('tells a tab at once when a program renames its session, and reads the names windows and terminals were given', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'naming' });
    const { session, block } = made.made as { session: string; block: string };
    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: session,
      sessionName: 'naming',
      blockId: block,
      cols: 100,
      rows: 30,
    });
    const output = watch(terminal);
    const notices: RexTerminalNotice[] = [];
    terminal.onNotice((notice) => notices.push(notice));
    const current = async () => (await environment(rex, host)).sessions.find((candidate) => candidate.id === session)!;

    // Nobody named anything yet: what Rex calls a window and a terminal is no name.
    const fresh = await current();
    expect(fresh.windows).toHaveLength(1);
    expect(fresh.windows[0]!.named).toBeUndefined();
    expect(fresh.windows[0]!.terminals[0]!.named).toBeUndefined();

    // A program in the terminal names the session after what it is doing.
    type(terminal, "rex session rename 'fix-login-redirect'; echo renamed-$?");
    await output.seen(/renamed-0/);
    await vi.waitFor(() => expect(notices).toContainEqual({ type: 'renamed', name: 'fix-login-redirect' }), { timeout: 15_000 });
    expect(terminal.sessionName).toBe('fix-login-redirect');
    // Changes that come together are told together, a moment later at most.
    await vi.waitFor(() => expect(notices).toContainEqual({ type: 'changed' }), { timeout: 5_000 });
    expect((await current()).label).toBe('fix-login-redirect');

    // Reading the host is no news to the tab, or every reading would ask for the next.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const heard = notices.length;
    for (let reading = 0; reading < 3; reading += 1) await current();
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(notices.slice(heard)).toEqual([]);

    // A window made with a name, and a terminal split off with one.
    type(terminal, 'rex window new Tests; rex split --label Logs; echo made-$?');
    await output.seen(/made-0/);
    await vi.waitFor(
      async () => {
        const now = await current();
        expect(now.windows.find((window) => window.named)?.label).toBe('Tests');
        expect(now.windows.flatMap((window) => window.terminals).find((entry) => entry.named)?.label).toBe('Logs');
      },
      { timeout: 15_000, interval: 250 },
    );
    const named = await current();
    const first = named.windows.find((window) => window.terminals.some((entry) => entry.id === block))!;
    expect(first.named).toBeUndefined();
    expect(first.terminals.find((entry) => entry.id === block)!.named).toBeUndefined();

    // Named from here, and the names taken away again: both read as Rex's own afterwards.
    expect(
      await rex.act(host, { kind: 'rex', action: 'rename-window', session, window: first.id, name: 'api' }),
    ).toMatchObject({ ok: true });
    expect(await rex.act(host, { kind: 'rex', action: 'rename-terminal', session, block, name: 'server' })).toMatchObject({
      ok: true,
    });
    const renamed = (await current()).windows.find((window) => window.id === first.id)!;
    expect(renamed).toMatchObject({ label: 'api', named: true });
    expect(renamed.terminals.find((entry) => entry.id === block)).toMatchObject({ label: 'server', named: true });
    await rex.act(host, { kind: 'rex', action: 'rename-window', session, window: first.id, name: '' });
    await rex.act(host, { kind: 'rex', action: 'rename-terminal', session, block, name: '' });
    const cleared = (await current()).windows.find((window) => window.id === first.id)!;
    expect(cleared.named, cleared.label).toBeUndefined();
    const plainTerminal = cleared.terminals.find((entry) => entry.id === block)!;
    expect(plainTerminal.named, plainTerminal.label).toBeUndefined();

    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session })).toMatchObject({ ok: true });
  });

  it('calls a program by the name it was started by, and shows the title it set, not its shell’s', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'titles' });
    const { session, block } = made.made as { session: string; block: string };
    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: session,
      blockId: block,
      cols: 100,
      rows: 30,
    });
    const output = watch(terminal);
    const notices: RexTerminalNotice[] = [];
    terminal.onNotice((notice) => notices.push(notice));
    const only = async () =>
      (await environment(rex, host)).sessions.find((candidate) => candidate.id === session)!.windows[0]!.terminals[0]!;

    // At its prompt the shell is the program, and its title says only where it is.
    await vi.waitFor(async () => expect(await only()).toMatchObject({ process: 'bash' }), { timeout: 15_000, interval: 250 });
    expect((await only()).titled).toBeUndefined();

    // A tool kept under its version number and started through a link: by the file's name it
    // would be called 2.1.340. It titles the terminal after its work, with a star ahead that
    // turns into a spinner while it is busy.
    type(
      terminal,
      'mkdir -p ~/tool/versions ~/tool/bin && cp /usr/bin/perl ~/tool/versions/2.1.340 && ' +
        'ln -sf ~/tool/versions/2.1.340 ~/tool/bin/deployer && echo made-$?',
    );
    await output.seen(/made-0/);
    type(
      terminal,
      String.raw`~/tool/bin/deployer -e '$|=1; print "\e]2;\xe2\x9c\xb3 Roll out the edge\a"; my @f=("\xe2\xa0\x82","\xe2\xa0\x90"); for my $i (1..3000) { select(undef,undef,undef,0.2); print "\e]2;", $f[$i % 2], " Roll out the edge\a" }'`,
    );
    await vi.waitFor(
      async () =>
        expect(await only()).toMatchObject({ process: 'deployer', title: 'Roll out the edge', titled: true }),
      { timeout: 15_000, interval: 250 },
    );
    // The list can already reflect the title while its notification is still queued.
    await vi.waitFor(() => expect(notices).toContainEqual({ type: 'changed' }), { timeout: 5_000 });

    // The spinner turns five times a second: the same title, and no news for the window.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const heard = notices.length;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(notices.slice(heard)).toEqual([]);
    expect(await only()).toMatchObject({ title: 'Roll out the edge', titled: true });

    // It ends, the shell writes its prompt's title again, and the list goes back to the shell.
    terminal.write(Buffer.from('\x03'));
    await vi.waitFor(async () => expect(await only()).toMatchObject({ process: 'bash' }), { timeout: 15_000, interval: 250 });
    const after = await only();
    expect(after.titled).toBeUndefined();
    expect(after.title).toMatch(/^alice@/);

    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session })).toMatchObject({ ok: true });
  });

  it('opens a link a program asks for where the window is, and tells the program how that went', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'links' });
    const { session, block } = made.made as { session: string; block: string };
    const attach = async () =>
      RexTerminal.attach({ dial: await rex.dial(host), client: rex.client, sessionId: session, blockId: block, cols: 100, rows: 30 });
    const terminal = await attach();
    const output = watch(terminal);
    const links: Array<Extract<RexTerminalNotice, { type: 'open' }>> = [];
    terminal.onNotice((notice) => {
      if (notice.type === 'open') links.push(notice);
    });

    type(terminal, 'rex open "https://example.test/device?code=ABCD"; echo opened-$?');
    await vi.waitFor(() => expect(links).toHaveLength(1), { timeout: 15_000 });
    expect(links[0]!.url).toBe('https://example.test/device?code=ABCD');
    terminal.answerOpen(links[0]!.id, { ok: true });
    await output.seen(/opened-0/);

    // What a command-line tool starts as its browser ends up here too.
    type(terminal, '"$BROWSER" "http://localhost:8976/callback"; echo browser-$?');
    await vi.waitFor(() => expect(links).toHaveLength(2), { timeout: 15_000 });
    expect(links[1]!.url).toBe('http://localhost:8976/callback');
    terminal.answerOpen(links[1]!.id, { ok: false, message: 'Opening links is turned off here.' });
    await output.seen(/browser-[1-9]/);
    expect(plain(output.text())).toContain('Opening links is turned off here.');

    // A window that attaches while a program waits for the person hears of it with the screen.
    type(terminal, "printf '\\033]7501;state=blocked:id=job:kind=permission:app=deploy\\033\\\\'; sleep 30");
    await vi.waitFor(
      async () => {
        const now = (await environment(rex, host)).sessions.find((candidate) => candidate.id === session)!;
        expect(now.windows[0]!.terminals[0]!.status).toMatchObject({ state: 'blocked', kind: 'permission', app: 'deploy' });
      },
      { timeout: 15_000, interval: 250 },
    );
    const late = await attach();
    const drawn = watch(late);
    await vi.waitFor(
      () => expect(drawn.text()).toContain('\x1b]7501;state=blocked:id=job:kind=permission:app=deploy\x1b\\'),
      { timeout: 15_000, interval: 50 },
    );
    // After the screen, which starts from a reset: a window forgets what it knew at a reset.
    expect(drawn.text().indexOf('\x1b]7501;state=blocked')).toBeGreaterThan(drawn.text().indexOf('\x1bc'));

    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session })).toMatchObject({ ok: true });
  });
});

describe('a host whose Rex server is not running', () => {
  it('gets a server and a first session from the tab that wants a terminal there', async () => {
    const { rex, host } = await login('bob');
    expect((await environment(rex, host)).running).toBe(false);
    // Without the tab's say-so nothing is started.
    await expect(rex.dial(host)).rejects.toThrow(/No Rex server is running/);

    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host, { start: true }),
      client: rex.client,
      cols: 80,
      rows: 24,
    });
    const output = watch(terminal);
    type(terminal, 'echo first-$((2+3)) as $(whoami)');
    await output.seen(/first-5 as bob/);

    const found = await environment(rex, host);
    expect(found.running).toBe(true);
    expect(found.sessions.map((session) => session.id)).toEqual([terminal.sessionId]);

    // A second tab of the same kind joins that session's terminal and starts nothing.
    const second = await RexTerminal.attach({ dial: await rex.dial(host), client: rex.client, cols: 80, rows: 24 });
    watch(second);
    expect(second).toMatchObject({ sessionId: terminal.sessionId, blockId: terminal.blockId });
    expect((await environment(rex, host)).sessions).toHaveLength(1);
  });
});

describe('an SSH server that allows no connections to Unix sockets', () => {
  it('is named as the reason Rex cannot be reached', async () => {
    const { rex, host } = await login('nosock');
    expect(await rex.act(host, { kind: 'rex', action: 'start-server' })).toMatchObject({ ok: true });
    const reading = await rex.read(host);
    expect(reading.problem).toMatch(/AllowStreamLocalForwarding/);
    expect(reading.environment).toMatchObject({ kind: 'rex', running: true, sessions: [] });
    await expect(
      RexTerminal.attach({ dial: await rex.dial(host), client: rex.client, cols: 80, rows: 24 }),
    ).rejects.toThrow(/AllowStreamLocalForwarding/);
  });
});
