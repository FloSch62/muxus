import { afterEach, describe, expect, inject, it, vi } from 'vitest';
import type { RexEnvironment, RexSession } from '@muxus/shared';
import { remoteProbeRunner } from '../../server/src/environments/probe-runner.js';
import { RexHosts, type RexHost } from '../../server/src/rex/hosts.js';
import { sshRexDial } from '../../server/src/rex/server.js';
import { RexGone, RexTerminal } from '../../server/src/rex/terminal.js';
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
    expect(made).toMatchObject({ ok: true, rex: { session: expect.any(String), block: expect.any(String) } });

    const terminal = await RexTerminal.attach({
      dial: await rex.dial(host),
      client: rex.client,
      sessionId: made.rex!.session,
      blockId: made.rex!.block,
      cols: 90,
      rows: 20,
    });
    expect(terminal).toMatchObject({ sessionId: made.rex!.session, blockId: made.rex!.block });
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
    expect(session.id).toBe(made.rex!.session);
    expect(session.windows.flatMap((window) => window.terminals.map((entry) => entry.id))).toEqual([made.rex!.block]);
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
    expect(split).toMatchObject({ ok: true, rex: { session: session.id } });
    const added = split.rex!.block!;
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
      sessionId: made.rex!.session,
      blockId: made.rex!.block,
      cols: 80,
      rows: 24,
    });
    const output = watch(terminal);
    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session: made.rex!.session })).toMatchObject({ ok: true });
    await output.ended();
    expect(terminal.ending()?.message).toMatch(/closed on the Rex server/);
    const left = (await environment(rex, host)).sessions.map((session) => session.label);
    expect(left).toContain('work');
    expect(left).not.toContain('short-lived');
  });

  it('leaves an ended session ended for a tab that comes back by itself, and starts it for one that is asked for', async () => {
    const { rex, host } = await login('alice');
    const made = await rex.act(host, { kind: 'rex', action: 'new-session', name: 'comes-back' });
    expect(await rex.act(host, { kind: 'rex', action: 'end-session', session: made.rex!.session })).toMatchObject({ ok: true });
    const tab = { client: rex.client, sessionId: made.rex!.session, sessionName: 'comes-back', blockId: made.rex!.block, cols: 80, rows: 24 };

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
