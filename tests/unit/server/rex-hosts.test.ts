import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { EnvironmentsResponse, RexEnvironment, KeptSessionsResponse } from '@muxus/shared';
import {
  TERMINAL_SESSION_CLOSE_REASON,
  terminalWebSocketProtocols,
  type TerminalServerMessage,
} from '@muxus/shared/ws-protocol';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';
import { discoverEnvironments } from '../../../server/src/environments/discovery.js';
import * as probes from '../../../server/src/environments/probe-runner.js';
import type { ProbeResult, ProbeRunner } from '../../../server/src/environments/probe-runner.js';
import { RexControl } from '../../../server/src/rex/control.js';
import { RexHosts, type RexHost } from '../../../server/src/rex/hosts.js';
import type { RexView } from '../../../server/src/rex/protocol.js';
import {
  REX_STATUS_PROBE,
  RexObservers,
  mostUrgentStatus,
  parseRexStatus,
  readRexSessions,
  runRexAction,
  sessionFromView,
  sshRexDial,
} from '../../../server/src/rex/server.js';
import { FakeRex } from './rex-fake.js';

const CLIENT = { name: 'Muxus', version: '0.0.0-test' };
const TERMINAL = 'com.superlogical.terminal';

const ran = (stdout: string, exitCode = 0, stderr = ''): ProbeResult => ({ status: 'ran', exitCode, stdout, stderr });
const statusOf = (socket: string) =>
  ran(JSON.stringify({ endpoint: `unix://${socket}`, rex_version: '1.0.2-preview.2', session_count: 1 }));
const NOT_RUNNING = ran('', 1, 'Error: rex server is not running\nconnecting to Rex server unix:///run/rex.sock: no such file');

describe('parseRexStatus', () => {
  it('knows a host without rex', () => {
    expect(parseRexStatus(undefined)).toEqual({ installed: false, running: false });
    expect(parseRexStatus({ status: 'missing' })).toEqual({ installed: false, running: false });
  });

  it('reads where a running server listens', () => {
    expect(parseRexStatus(statusOf('/home/alice/.local/state/rex/run/server.sock'))).toEqual({
      installed: true,
      running: true,
      socket: '/home/alice/.local/state/rex/run/server.sock',
      version: '1.0.2-preview.2',
    });
  });

  it('unescapes a socket path Rex writes as a URL', () => {
    // The macOS app's server listens under ~/Library/Application Support.
    const status = parseRexStatus(
      ran(JSON.stringify({ endpoint: 'unix:///Users/alice/Library/Application%20Support/rex/server.sock', rex_version: '1.0.1' })),
    );
    expect(status.socket).toBe('/Users/alice/Library/Application Support/rex/server.sock');
    expect(status.problem).toBeUndefined();
  });

  it('tells a server that is not running from rex failing', () => {
    expect(parseRexStatus(NOT_RUNNING)).toEqual({ installed: true, running: false });
    expect(parseRexStatus(ran('', 2, 'rex: permission denied'))).toMatchObject({
      installed: true,
      running: false,
      problem: 'rex: permission denied',
    });
  });

  it('says so when the server listens where Muxus cannot reach it', () => {
    const status = parseRexStatus(ran(JSON.stringify({ endpoint: 'https://box.tailnet.ts.net', rex_version: '1.0.2' })));
    expect(status).toMatchObject({ installed: true, running: true, version: '1.0.2' });
    expect(status.socket).toBeUndefined();
    expect(status.problem).toContain('https://box.tailnet.ts.net');
  });

  it('does not trust an answer that is not JSON', () => {
    expect(parseRexStatus(ran('Rex server running'))).toMatchObject({ installed: true, running: false });
    expect(parseRexStatus(ran('Rex server running')).problem).toBeTruthy();
  });

  it('asks without starting a server', () => {
    expect(REX_STATUS_PROBE.argv).toEqual(['rex', '--autostart=false', '--color', 'never', 'server', 'status', '--json']);
  });
});

describe('mostUrgentStatus', () => {
  it('picks the report that needs the user most', () => {
    expect(
      mostUrgentStatus([
        { state: 'working', app: 'make', progress: 40 },
        { state: 'blocked', app: 'terraform', effective_app: 'tofu', msg: ' Apply 3 to add? ', title: 'plan' },
        { state: 'done', app: 'tests' },
      ]),
    ).toEqual({ state: 'blocked', app: 'tofu', title: 'plan', message: 'Apply 3 to add?' });
    expect(mostUrgentStatus([{ state: 'idle' }, { state: 'error', app: 'cargo' }])).toEqual({ state: 'error', app: 'cargo' });
    expect(mostUrgentStatus([{ state: 'working', progress: 12.5 }])).toEqual({ state: 'working', progress: 12.5 });
  });

  it('keeps a state it does not know behind those it does', () => {
    expect(mostUrgentStatus([{ state: 'napping' }, { state: 'idle' }])).toEqual({ state: 'idle' });
    expect(mostUrgentStatus([{ state: 'napping' }])).toEqual({ state: 'napping' });
  });

  it('has nothing to say without a report', () => {
    expect(mostUrgentStatus(undefined)).toBeUndefined();
    expect(mostUrgentStatus(null)).toBeUndefined();
    expect(mostUrgentStatus([{ app: 'x' }, { state: 7 }, { state: '  ' }])).toBeUndefined();
  });
});

describe('sessionFromView', () => {
  const view: RexView = {
    session_id: 'session:1',
    label: 'work',
    active_window_id: 'window:1',
    windows: [
      {
        window_id: 'window:1',
        label: 'main',
        focused_block_id: 'block:b',
        layers: [
          {
            kind: 'tiled',
            layout: {
              split: {
                direction: 'horizontal',
                ratio: 0.3,
                before: { block_id: 'block:a' },
                after: {
                  split: {
                    direction: 'vertical',
                    ratio: 7,
                    before: { block_id: 'block:b' },
                    after: { block_id: 'block:web' },
                  },
                },
              },
            },
            blocks: [
              { block_id: 'block:a', label: 'shell', creator_name: TERMINAL },
              { block_id: 'block:b', label: 'logs', creator_name: TERMINAL },
              { block_id: 'block:web', label: 'browser', creator_name: 'com.example.browser' },
            ],
          },
          { kind: 'floating', blocks: [{ block_id: 'block:f', label: 'scratch', creator_name: TERMINAL }] },
        ],
      },
      { window_id: 'window:2', layers: [] },
    ],
  };

  it('lists terminals only, with the layout the window gives them', () => {
    const session = sessionFromView(view, new Map([['block:a', { title: 'vim', process: 'vim', cwd: '/src' }]]));
    expect(session).toEqual({
      id: 'session:1',
      label: 'work',
      activeWindow: 'window:1',
      windows: [
        {
          id: 'window:1',
          label: 'main',
          named: true,
          focused: 'block:b',
          terminals: [
            { id: 'block:a', label: 'shell', title: 'vim', process: 'vim', cwd: '/src' },
            { id: 'block:b', label: 'logs', named: true },
            { id: 'block:f', label: 'scratch', named: true },
          ],
          // The pane that is no terminal leaves its half to the one beside it.
          layout: { direction: 'horizontal', ratio: 0.3, first: { terminal: 'block:a' }, second: { terminal: 'block:b' } },
        },
        { id: 'window:2', label: 'window', terminals: [] },
      ],
    });
  });

  it('tells a name somebody gave from the one Rex makes up', () => {
    const labelled: RexView = {
      session_id: 'session:3',
      windows: [
        {
          window_id: 'window:0f8e2a17-93c4-4d0b-8a52-6c1fddea9ec8',
          label: 'Window ddea9ec8',
          layers: [
            {
              blocks: [
                { block_id: 'block:1', label: 'shell', flavor: 'com.superlogical.terminal.shell' },
                { block_id: 'block:2', label: 'Logs', flavor: 'com.superlogical.terminal.shell' },
                // A terminal whose name was taken away again is called after its id.
                { block_id: 'block:77aa00ff-1b2c-4d3e-9f80-a1b2c3d4e5f6', label: 'Block c3d4e5f6' },
                { block_id: 'block:4' },
              ],
            },
          ],
        },
        { window_id: 'window:2', label: 'Tests', layers: [{ blocks: [{ block_id: 'block:5', label: 'shell' }] }] },
      ],
    };
    const [first, second] = sessionFromView(labelled).windows;
    expect(first!.named).toBeUndefined();
    expect(first!.terminals.map((terminal) => terminal.named ?? false)).toEqual([false, true, false, false]);
    expect(second).toMatchObject({ label: 'Tests', named: true });
    expect(second!.terminals[0]!.named).toBeUndefined();
  });

  it('falls back to an even split for a ratio that is none', () => {
    const odd: RexView = {
      session_id: 'session:2',
      windows: [
        {
          window_id: 'window:1',
          layers: [
            {
              layout: { split: { direction: 'vertical', ratio: 7, before: { block_id: 'block:a' }, after: { block_id: 'block:b' } } },
              blocks: [{ block_id: 'block:a' }, { block_id: 'block:b' }],
            },
          ],
        },
      ],
    };
    expect(sessionFromView(odd).windows[0]!.layout).toEqual({
      direction: 'vertical',
      ratio: 0.5,
      first: { terminal: 'block:a' },
      second: { terminal: 'block:b' },
    });
    expect(sessionFromView(odd).label).toBe('session:2');
  });
});

describe('a running server', () => {
  let rex: FakeRex;
  beforeEach(async () => {
    rex = await FakeRex.start();
  });
  afterEach(async () => {
    await rex.stop();
  });

  it('is read without attaching to its sessions', async () => {
    const shell = rex.addBlock('shell');
    shell.title = 'alice@box: ~/src';
    shell.process = { name: 'vim', cwd: '/home/alice/src' };
    shell.status = [{ state: 'blocked', kind: 'permission', app: 'deployer', msg: 'Continue?' }];
    const logs = rex.addBlock('logs');
    rex.addSession('work', [{ blocks: [shell, logs] }]);
    rex.addSession('empty');
    const observers = new RexObservers(CLIENT);
    const sessions = await observers.use('box', rex.dial, readRexSessions);
    expect(sessions.map((session) => session.label)).toEqual(['work', 'empty']);
    expect(sessions[0]!.windows[0]!.terminals).toEqual([
      {
        id: shell.id,
        label: 'shell',
        title: 'alice@box: ~/src',
        process: 'vim',
        cwd: '/home/alice/src',
        status: { state: 'blocked', kind: 'permission', app: 'deployer', message: 'Continue?' },
      },
      { id: logs.id, label: 'logs', named: true, process: 'bash', cwd: '/home/alice' },
    ]);
    expect(sessions[0]!.windows[0]!.layout).toEqual({
      direction: 'horizontal',
      ratio: 0.5,
      first: { terminal: shell.id },
      second: { terminal: logs.id },
    });
    expect(rex.callsOf('session.attach')).toEqual([]);
    expect(rex.callsOf('session.attach_all')).toEqual([{ event_scope: 'session' }]);
    observers.close();
  });

  it('calls a program by the name it was started by, and tells its title from a shell’s', async () => {
    // Kept under its version number, started through a link in a bin directory.
    const tool = rex.addBlock('shell');
    tool.process = {
      pid: 323,
      name: '2.1.340',
      argv0: 'deployer',
      invoked_path: '/home/alice/.local/bin/deployer',
      cwd: '/home/alice/src',
    };
    tool.title = '\u2733 Roll out the new edge';
    tool.titleOwner = { pid: 323, name: '2.1.340' };
    const shell = rex.addBlock('shell');
    shell.process = { pid: 127, name: 'bash', argv0: '-bash', invoked_path: '/bin/bash', cwd: '/home/alice' };
    shell.title = 'alice@box: ~';
    shell.titleOwner = { pid: 127, name: 'bash' };
    const remote = rex.addBlock('shell');
    remote.process = { pid: 400, name: 'ssh', argv0: 'ssh', cwd: '/home/alice' };
    remote.title = 'alice@db-01: ~';
    remote.titleOwner = { pid: 400, name: 'ssh' };
    rex.addSession('work', [{ blocks: [tool, shell, remote] }]);
    const observers = new RexObservers(CLIENT);
    const sessions = await observers.use('box', rex.dial, readRexSessions);
    expect(sessions[0]!.windows[0]!.terminals).toEqual([
      { id: tool.id, label: 'shell', title: 'Roll out the new edge', titled: true, process: 'deployer', cwd: '/home/alice/src' },
      { id: shell.id, label: 'shell', title: 'alice@box: ~', process: 'bash', cwd: '/home/alice' },
      { id: remote.id, label: 'shell', title: 'alice@db-01: ~', titled: true, process: 'ssh', cwd: '/home/alice' },
    ]);
    observers.close();
  });

  it('keeps one connection for reading again and again', async () => {
    rex.addSession('work', [{ blocks: [rex.addBlock()] }]);
    const observers = new RexObservers(CLIENT);
    await observers.use('box', rex.dial, readRexSessions);
    await observers.use('box', rex.dial, readRexSessions);
    await Promise.all([observers.use('box', rex.dial, readRexSessions), observers.use('box', rex.dial, readRexSessions)]);
    expect(rex.hellos).toHaveLength(1);
    observers.close();
    await expect.poll(() => rex.controlCount).toBe(0);
  });

  it('opens a new connection when the kept one died', async () => {
    rex.addSession('work', [{ blocks: [rex.addBlock()] }]);
    const observers = new RexObservers(CLIENT);
    await observers.use('box', rex.dial, readRexSessions);
    rex.dropControls();
    const sessions = await observers.use('box', rex.dial, readRexSessions);
    expect(sessions).toHaveLength(1);
    expect(rex.hellos).toHaveLength(2);
    observers.close();
  });

  it('tells a program that asks it for something that it does not do that, instead of leaving it waiting', async () => {
    const block = rex.addBlock('shell');
    rex.addSession('work', [{ blocks: [block] }]);
    const observers = new RexObservers(CLIENT);
    await observers.use('box', rex.dial, readRexSessions);
    // The connection that only reads is asked, as the one a request happens to be passed on to.
    block.owner = [...(rex as unknown as { clients: Set<{ id: string }> }).clients][0]!.id;
    for (const type of ['client_perform_requested', 'client_call_requested', 'client_prompt_requested']) {
      const reply = await rex.perform(block, 'client.url.open', { url: 'https://example.test/' }, type);
      expect(reply.error?.code, type).toBe('not_supported');
      expect(reply.error?.message, type).toMatch(/^Muxus does not /);
    }
    observers.close();
  });

  it('carries out what the panel asks for', async () => {
    const control = await RexControl.open(rex.dial, CLIENT);
    await control.request('session.attach_all', { event_scope: 'session' });

    const made = await runRexAction(control, { kind: 'rex', action: 'new-session', name: 'deploys' });
    const session = rex.sessions[0]!;
    const first = session.windows[0]!.blocks[0]!;
    expect(made).toEqual({ ok: true, output: '', made: { session: session.id, block: first.id, name: 'deploys' } });

    const unnamed = await runRexAction(control, { kind: 'rex', action: 'new-session' });
    expect(unnamed.made?.name).toBe(rex.sessions[1]!.label);

    first.process = { name: 'vim', cwd: '/srv/my app' };
    const split = await runRexAction(control, {
      kind: 'rex',
      action: 'split',
      session: session.id,
      block: first.id,
      direction: 'down',
    });
    // The new half starts in the folder of the terminal it was split from.
    expect(rex.callsOf('session.new_split')[0]).toMatchObject({
      anchor_id: first.id,
      direction: 'vertical',
      side: 'after',
      layout: { block: { flavor: 'com.superlogical.terminal.shell', options: { cwd: '/srv/my app' } } },
    });
    expect(split.made).toEqual({ session: session.id, block: session.windows[0]!.blocks[1]!.id });
    expect(rex.callsOf('session.new_split')[0]).toMatchObject({ side: 'after' });

    // Rex calls a split horizontal when its halves sit side by side; left and up put the new one first.
    for (const [direction, expected] of [
      ['right', { direction: 'horizontal', side: 'after' }],
      ['left', { direction: 'horizontal', side: 'before' }],
      ['up', { direction: 'vertical', side: 'before' }],
    ] as const) {
      await runRexAction(control, { kind: 'rex', action: 'split', session: session.id, block: first.id, direction });
      expect(rex.callsOf('session.new_split').at(-1), direction).toMatchObject(expected);
    }

    // A terminal that does not tell where its program is: the new half starts as any shell does.
    first.process = { name: 'bash', cwd: '' };
    await runRexAction(control, { kind: 'rex', action: 'split', session: session.id, block: first.id, direction: 'right' });
    expect(rex.callsOf('session.new_split').at(-1)!.layout).toEqual({ block: { flavor: 'com.superlogical.terminal.shell' } });
    first.process = { name: 'bash', cwd: '/srv/my app' };

    const window = await runRexAction(control, { kind: 'rex', action: 'new-window', session: session.id });
    expect(session.windows).toHaveLength(2);
    expect(window.made).toEqual({ session: session.id, block: session.windows[1]!.blocks[0]!.id });
    // A window of its own starts in the home folder, unless it is asked to start where a terminal is.
    expect(rex.callsOf('session.new_window').at(-1)!.layout).toEqual({ block: { flavor: 'com.superlogical.terminal.shell' } });
    await runRexAction(control, { kind: 'rex', action: 'new-window', session: session.id, folderOf: first.id });
    expect(rex.callsOf('session.new_window').at(-1)!.layout).toEqual({
      block: { flavor: 'com.superlogical.terminal.shell', options: { cwd: '/srv/my app' } },
    });
    await runRexAction(control, { kind: 'rex', action: 'close-window', session: session.id, window: session.windows[2]!.id });
    expect(session.windows).toHaveLength(2);

    await runRexAction(control, { kind: 'rex', action: 'rename-session', session: session.id, name: 'releases' });
    expect(session.label).toBe('releases');

    const second = session.windows[1]!;
    await runRexAction(control, { kind: 'rex', action: 'rename-window', session: session.id, window: second.id, name: 'Tests' });
    expect(second.label).toBe('Tests');
    expect(rex.callsOf('session.set_window_label').at(-1)).toEqual({ session_id: session.id, window_id: second.id, label: 'Tests' });
    // An empty name takes the name away: the window is called what Rex calls it again.
    await runRexAction(control, { kind: 'rex', action: 'rename-window', session: session.id, window: second.id, name: '' });
    expect(second.label).toBe(`Window ${second.id.slice(-8)}`);

    await runRexAction(control, { kind: 'rex', action: 'rename-terminal', session: session.id, block: first.id, name: 'Logs' });
    expect(first.label).toBe('Logs');
    expect(rex.callsOf('session.set_block_label').at(-1)).toEqual({ session_id: session.id, block_id: first.id, label: 'Logs' });

    await runRexAction(control, { kind: 'rex', action: 'close-terminal', session: session.id, block: first.id });
    expect(session.windows[0]!.blocks.map((block) => block.id)).not.toContain(first.id);

    await runRexAction(control, { kind: 'rex', action: 'close-window', session: session.id, window: session.windows[1]!.id });
    expect(session.windows).toHaveLength(1);

    expect(await runRexAction(control, { kind: 'rex', action: 'end-session', session: session.id })).toEqual({ ok: true, output: '' });
    expect(rex.sessions.map((candidate) => candidate.label)).toEqual([rex.sessions[0]!.label]);
    expect(rex.sessions).toHaveLength(1);
    control.close();
  });

  it('reports a refusal as the action’s outcome and a dead link as an error', async () => {
    const control = await RexControl.open(rex.dial, CLIENT);
    await control.request('session.attach_all', { event_scope: 'session' });
    const refused = await runRexAction(control, { kind: 'rex', action: 'end-session', session: 'session:nope' });
    expect(refused.ok).toBe(false);
    expect(refused.output).toContain('session:nope');
    rex.dropControls();
    await expect.poll(() => control.closed).toBe(true);
    await expect(runRexAction(control, { kind: 'rex', action: 'end-session', session: 'session:nope' })).rejects.toMatchObject({
      code: 'connection',
    });
  });
});

describe('RexHosts', () => {
  let rex: FakeRex;
  let hosts: RexHosts;
  let commands: string[][];
  /** What the host's `rex` answers, by its sub-command. */
  let answers: { status: ProbeResult | undefined; start: ProbeResult | undefined };

  const run: ProbeRunner = async (probes) => {
    const results = new Map<string, ProbeResult>();
    for (const probe of probes) {
      commands.push(probe.argv);
      const starting = probe.argv.includes('start');
      if (starting && answers.start?.status === 'ran' && answers.start.exitCode === 0) answers.status = statusOf(rex.socketPath);
      results.set(probe.id, (starting ? answers.start : answers.status) ?? { status: 'missing' });
    }
    return results;
  };
  const host = (overrides: Partial<RexHost> = {}): RexHost => ({ key: 'conn-1', run, dial: () => rex.dial, ...overrides });

  beforeEach(async () => {
    rex = await FakeRex.start();
    hosts = new RexHosts(CLIENT);
    commands = [];
    answers = { status: statusOf(rex.socketPath), start: ran('Rex server running at unix://… (pid 1)') };
  });
  afterEach(async () => {
    hosts.close();
    await rex.stop();
  });

  it('reads a host’s sessions and remembers where its server is', async () => {
    rex.addSession('work', [{ blocks: [rex.addBlock()] }]);
    const first = await hosts.read(host());
    expect(first.problem).toBeUndefined();
    expect(first.environment).toMatchObject({ kind: 'rex', version: '1.0.2-preview.2', running: true });
    expect(first.environment?.sessions.map((session) => session.label)).toEqual(['work']);
    await hosts.read(host());
    await hosts.read(host());
    expect(commands).toHaveLength(1);
    expect(rex.hellos).toHaveLength(1);
  });

  it('takes the status a discovery already ran', async () => {
    const reading = await hosts.read(host(), statusOf(rex.socketPath));
    expect(reading.environment?.running).toBe(true);
    expect(commands).toEqual([]);
  });

  it('has nothing to show for a host without rex', async () => {
    answers.status = undefined;
    expect(await hosts.read(host())).toEqual({});
  });

  it('shows a server that is not running, and starts it when asked', async () => {
    answers.status = NOT_RUNNING;
    expect(await hosts.read(host())).toEqual({ environment: { kind: 'rex', running: false, sessions: [] } });
    expect(await hosts.act(host(), { kind: 'rex', action: 'start-server' })).toEqual({ ok: true, output: '' });
    expect(commands.at(-2)).toEqual(['rex', '--color', 'never', 'server', 'start']);
    const reading = await hosts.read(host());
    expect(reading.environment).toMatchObject({ running: true, sessions: [] });
  });

  it('says why a server would not start', async () => {
    answers.status = NOT_RUNNING;
    answers.start = ran('', 1, 'Error: address already in use');
    expect(await hosts.act(host(), { kind: 'rex', action: 'start-server' })).toEqual({
      ok: false,
      output: 'address already in use',
    });
  });

  it('asks the host again when the server it remembered is gone', async () => {
    const reading = await hosts.read(host());
    expect(reading.environment?.running).toBe(true);
    // The server stopped: its socket is gone, and rex says so.
    const stopped = rex;
    await stopped.stop();
    answers.status = NOT_RUNNING;
    expect(await hosts.read(host())).toEqual({ environment: { kind: 'rex', running: false, sessions: [] } });
    rex = await FakeRex.start();
  });

  it('reports a server it cannot reach instead of hiding it', async () => {
    const reading = await hosts.read(
      host({
        dial: () => async () => {
          throw new Error('nope');
        },
      }),
    );
    expect(reading.environment).toMatchObject({ kind: 'rex', running: true, sessions: [] });
    expect(reading.problem).toBeTruthy();
  });

  it('explains a host whose connection cannot carry it', async () => {
    const reading = await hosts.read(host({ dial: undefined }));
    expect(reading.problem).toMatch(/system OpenSSH/i);
    await expect(hosts.dial(host({ dial: undefined }))).rejects.toMatchObject({ code: 'not_supported' });
  });

  it('acts on the server over the connection it reads with', async () => {
    await hosts.read(host());
    const made = await hosts.act(host(), { kind: 'rex', action: 'new-session', name: 'ops' });
    expect(made.ok).toBe(true);
    expect(rex.sessions.map((session) => session.label)).toEqual(['ops']);
    expect(rex.hellos).toHaveLength(1);
  });

  it('dials for a terminal, starting the server only when told to', async () => {
    answers.status = NOT_RUNNING;
    await expect(hosts.dial(host())).rejects.toThrow(/No Rex server is running/);
    const dial = await hosts.dial(host(), { start: true });
    const stream = await dial();
    stream.destroy();
    expect(commands.some((argv) => argv.includes('start'))).toBe(true);
  });

  it('says when rex is not there to dial', async () => {
    answers.status = undefined;
    await expect(hosts.dial(host(), { start: true })).rejects.toThrow(/not installed/);
  });

  it('runs a host’s work one piece after another, whatever fails', async () => {
    const order: string[] = [];
    const slow = hosts.exclusive(host(), async () => {
      order.push('first starts');
      await new Promise((resolve) => setTimeout(resolve, 30));
      order.push('first ends');
      throw new Error('first failed');
    });
    const next = hosts.exclusive(host(), async () => {
      order.push('second');
      return 2;
    });
    const elsewhere = hosts.exclusive(host({ key: 'conn-2' }), async () => {
      order.push('other host');
      return 3;
    });
    await expect(slow).rejects.toThrow('first failed');
    expect(await next).toBe(2);
    expect(await elsewhere).toBe(3);
    expect(order).toEqual(['first starts', 'other host', 'first ends', 'second']);
  });

  it('forgets a host whose connection closed', async () => {
    await hosts.read(host());
    hosts.forget('conn-1');
    await expect.poll(() => rex.controlCount).toBe(0);
    await hosts.read(host());
    expect(commands).toHaveLength(2);
  });

  it('is part of what discovery finds on a host', async () => {
    rex.addSession('work', [{ blocks: [rex.addBlock()] }]);
    const found = await discoverEnvironments(
      async (probes) => new Map(probes.map((probe) => [probe.id, probe.id === REX_STATUS_PROBE.id ? statusOf(rex.socketPath) : { status: 'missing' }])),
      (status) => hosts.read(host(), status),
    );
    expect(found.environments.map((environment) => environment.kind)).toEqual(['rex']);
    expect(found.problems).toEqual([]);

    const unreachable = await discoverEnvironments(
      async (probes) => new Map(probes.map((probe) => [probe.id, probe.id === REX_STATUS_PROBE.id ? statusOf(rex.socketPath) : { status: 'missing' }])),
      (status) => hosts.read(host({ key: 'conn-3', dial: undefined }), status),
    );
    expect(unreachable.problems).toEqual([{ provider: 'rex', message: expect.stringMatching(/system OpenSSH/i) }]);
  });

  it('finds nothing where discovery is not given a way to read Rex', async () => {
    const found = await discoverEnvironments(async (probes) => new Map(probes.map((probe) => [probe.id, { status: 'missing' }])));
    expect(found.environments).toEqual([]);
  });
});

describe('sshRexDial', () => {
  it('opens a stream to the socket and explains a refusal', async () => {
    const opened: string[] = [];
    const stream = { destroy: () => undefined };
    const transport = {
      openUnix: async (socket: string) => {
        opened.push(socket);
        return stream;
      },
    };
    expect(await sshRexDial(transport as never, '/run/rex.sock')()).toBe(stream);
    expect(opened).toEqual(['/run/rex.sock']);

    const refusing = (message: string) => ({
      openUnix: async () => {
        throw new Error(message);
      },
    });
    await expect(sshRexDial(refusing('Channel open failure: administratively prohibited') as never, '/s')()).rejects.toThrow(
      /AllowStreamLocalForwarding/,
    );
    await expect(sshRexDial(refusing('Channel open failure: connect failed') as never, '/s')()).rejects.toMatchObject({
      code: 'connection',
      message: expect.stringContaining('/s'),
    });
  });
});

// A `rex` that answers like the real one, for the server reading this computer.
const FAKE_REX_CLI = `#!/bin/sh
case "$*" in
  *"server status"*)
    if [ -f "$HOME/rex-running" ]; then
      printf '{"endpoint":"unix://%s","rex_version":"1.0.2-test","session_count":0}\\n' "$(cat "$HOME/rex-socket")"
    else
      echo "Error: rex server is not running" >&2
      exit 1
    fi
    ;;
  *"server start"*)
    : > "$HOME/rex-running"
    echo "Rex server running"
    ;;
  *) exit 2 ;;
esac
`;

describe.skipIf(process.platform === 'win32')('Rex on this computer, through the routes and the terminal socket', () => {
  const TOKEN = 'rex-route-test-token';
  const headers = { authorization: `Bearer ${TOKEN}` };
  let rex: FakeRex;
  let scratch: string;
  let built: Awaited<ReturnType<typeof buildApp>>;
  let base: string;
  const sockets: WebSocket[] = [];

  beforeEach(async () => {
    rex = await FakeRex.start();
    scratch = mkdtempSync(path.join(os.tmpdir(), 'muxus-rex-home-'));
    mkdirSync(path.join(scratch, '.local', 'bin'), { recursive: true });
    const executable = path.join(scratch, '.local', 'bin', 'rex');
    writeFileSync(executable, FAKE_REX_CLI);
    chmodSync(executable, 0o755);
    writeFileSync(path.join(scratch, 'rex-socket'), rex.socketPath);
    writeFileSync(path.join(scratch, 'rex-running'), '');
    vi.stubEnv('HOME', scratch);
    // Probes search the system PATH before ~/.local/bin. Always target the
    // fixture, including when a test removes it to simulate a missing Rex.
    const run = probes.localProbeRunner();
    vi.spyOn(probes, 'localProbeRunner').mockReturnValue((batch) =>
      run(batch.map((probe) => probe.argv[0] === 'rex'
        ? { ...probe, argv: [executable, ...probe.argv.slice(1)] }
        : probe)),
    );
    built = await buildApp(
      resolveConfig({
        token: TOKEN,
        databasePath: ':memory:',
        openBrowser: false,
        prettyLogs: false,
        staticRoot: '/path/that/does/not/exist',
      }),
    );
    await built.app.listen({ host: '127.0.0.1', port: 0 });
    base = `127.0.0.1:${(built.app.server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close(1000, TERMINAL_SESSION_CLOSE_REASON);
    await built.app.close();
    await rex.stop();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(scratch, { recursive: true, force: true });
  });

  const act = async (payload: object) => {
    const response = await built.app.inject({ method: 'POST', url: '/api/environments/local/actions', headers, payload });
    return { status: response.statusCode, body: response.json() };
  };
  const read = async () =>
    ((await built.app.inject({ method: 'GET', url: '/api/environments/local/sessions', headers })).json() as KeptSessionsResponse)
      .rex;

  async function terminal(environment: object, size = { cols: 90, rows: 25 }, extra: object = {}) {
    const socket = new WebSocket(`ws://${base}/ws/terminal`, terminalWebSocketProtocols(TOKEN));
    sockets.push(socket);
    const messages: TerminalServerMessage[] = [];
    let output = '';
    socket.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) output += data.toString('utf8');
      else messages.push(JSON.parse(data.toString('utf8')) as TerminalServerMessage);
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    socket.send(
      JSON.stringify({ op: 'connect', profile: { kind: 'local', environment }, title: 'rex', ...size, ...extra }),
    );
    const find = <Op extends TerminalServerMessage['op']>(op: Op) =>
      messages.find((message): message is Extract<TerminalServerMessage, { op: Op }> => message.op === op);
    return { socket, messages, output: () => output, find };
  }

  it('lists Rex with the other tools and reads it alone', async () => {
    const block = rex.addBlock('shell');
    block.status = [{ state: 'working', app: 'make', progress: 60 }];
    rex.addSession('work', [{ blocks: [block] }]);
    const all = (await built.app.inject({ method: 'GET', url: '/api/environments/local', headers })).json() as Extract<
      EnvironmentsResponse,
      { status: 'ok' }
    >;
    const found = all.environments.find((environment): environment is RexEnvironment => environment.kind === 'rex');
    expect(found).toMatchObject({ kind: 'rex', version: '1.0.2-test', running: true });
    const alone = await read();
    expect(alone.environment?.sessions[0]).toMatchObject({
      label: 'work',
      windows: [{ terminals: [{ id: block.id, status: { state: 'working', app: 'make', progress: 60 } }] }],
    });
    // The first reading asks every tool the machine has. Where container tools are
    // installed and nothing answers them, as on a build runner, that takes seconds.
  }, 30_000);

  it('starts a stopped server and makes a session in it', async () => {
    rmSync(path.join(scratch, 'rex-running'));
    expect(await read()).toEqual({ environment: { kind: 'rex', running: false, sessions: [] } });
    expect(await act({ kind: 'rex', action: 'start-server' })).toEqual({ status: 200, body: { ok: true, output: '' } });
    const made = await act({ kind: 'rex', action: 'new-session', name: 'deploys' });
    expect(made.body).toMatchObject({ ok: true, made: { session: rex.sessions[0]!.id, name: 'deploys' } });
    expect((await read()).environment?.sessions.map((session) => session.label)).toEqual(['deploys']);
  });

  it('answers a refusal with its reason and rejects what is no request', async () => {
    const refused = await act({ kind: 'rex', action: 'end-session', session: 'session:nope' });
    expect(refused.status).toBe(200);
    expect(refused.body.ok).toBe(false);
    for (const payload of [
      { kind: 'rex', action: 'end-session', session: 'no id; rm -rf /' },
      { kind: 'rex', action: 'rename-session', session: 'session:a', name: 'two\nlines' },
      { kind: 'rex', action: 'rename-session', session: 'session:a', name: '' },
      { kind: 'rex', action: 'rename-window', session: 'session:a', window: 'no id', name: 'Tests' },
      { kind: 'rex', action: 'rename-terminal', session: 'session:a', block: 'block:b', name: 'two\nlines' },
      { kind: 'rex', action: 'split', session: 'session:a', block: 'block:b', direction: 'sideways' },
      { kind: 'rex', action: 'self-destruct' },
    ]) {
      expect((await act(payload)).status, JSON.stringify(payload)).toBe(400);
    }
    expect(rex.calls.filter((call) => call.method !== 'session.attach_all')).toHaveLength(1);
  });

  it('attaches a tab to a terminal and carries it both ways', async () => {
    const block = rex.addBlock('shell', 'alice@box:~$ ');
    const session = rex.addSession('work', [{ blocks: [block] }]);
    const tab = await terminal({ kind: 'rex', session: session.id, block: block.id, name: 'work' });
    await vi.waitFor(() => expect(tab.find('ready')).toBeTruthy());
    expect(tab.find('ready')).toMatchObject({ kept: { session: session.id, block: block.id } });
    await vi.waitFor(() => expect(tab.output()).toContain('\x1bcalice@box:~$ '));
    expect({ cols: block.cols, rows: block.rows }).toEqual({ cols: 90, rows: 25 });

    tab.socket.send(Buffer.from('ls\r'));
    await vi.waitFor(() => expect(block.written.join('')).toBe('ls\r'));
    rex.output(block, 'ls\r\nfile.txt\r\n');
    await vi.waitFor(() => expect(tab.output()).toContain('file.txt'));

    tab.socket.send(JSON.stringify({ op: 'resize', cols: 120, rows: 40 }));
    await vi.waitFor(() => expect({ cols: block.cols, rows: block.rows }).toEqual({ cols: 120, rows: 40 }));

    tab.socket.send(
      JSON.stringify({ op: 'colors', foreground: '#1f2328', background: '#ffffff', palette: [{ index: 4, color: '#0969da' }] }),
    );
    await vi.waitFor(() =>
      expect(block.theme).toEqual({ foreground: '#1f2328', background: '#ffffff', cursor: '', palette: ['4=#0969da'] }),
    );

    // Closing the tab detaches: the terminal stays.
    tab.socket.close(1000, TERMINAL_SESSION_CLOSE_REASON);
    await vi.waitFor(() => expect(block.streams.size).toBe(0));
    expect(session.windows[0]!.blocks).toContain(block);
    expect(rex.callsOf('block.close')).toEqual([]);
  });

  it('tells the tab what the server says of its session, and opens a link a program asks for', async () => {
    const block = rex.addBlock('shell', 'alice@box:~$ ');
    block.status = [{ id: 'job', state: 'blocked', kind: 'question', app: 'make', msg: 'Continue?' }];
    const session = rex.addSession('work', [{ blocks: [block] }]);
    const tab = await terminal({ kind: 'rex', session: session.id, block: block.id, name: 'work' });
    await vi.waitFor(() => expect(tab.find('ready')).toBeTruthy());
    // The screen is followed by what its programs report right now.
    await vi.waitFor(() => expect(tab.output()).toContain('\x1b]7501;state=blocked:id=job:kind=question:app=make:msg='));

    // A program in the session renames it: `rex session rename`.
    rex.rename(session, 'fix-login-redirect');
    await vi.waitFor(() =>
      expect(tab.messages).toContainEqual({ op: 'kept-session', name: 'fix-login-redirect' }),
    );
    expect(tab.messages).toContainEqual({ op: 'kept-session' });

    // A program asks for a link: `rex open`, or anything that starts `$BROWSER`.
    const opened = rex.perform(block, 'client.url.open', { url: 'https://example.test/device?code=ABCD' });
    await vi.waitFor(() => expect(tab.find('rex-open')).toBeTruthy());
    const asked = tab.find('rex-open')!;
    expect(asked.url).toBe('https://example.test/device?code=ABCD');
    tab.socket.send(JSON.stringify({ op: 'rex-open-result', id: asked.id, ok: true }));
    expect(await opened).toEqual({ result: null });

    const refused = rex.perform(block, 'client.url.open', { url: 'file:///etc/passwd' });
    await vi.waitFor(() => expect(tab.messages.filter((message) => message.op === 'rex-open')).toHaveLength(2));
    const second = tab.messages.filter((message) => message.op === 'rex-open')[1] as { id: string };
    tab.socket.send(JSON.stringify({ op: 'rex-open-result', id: second.id, ok: false, message: 'Muxus opens web links, not files of the host.' }));
    expect(await refused).toEqual({ error: { code: 'refused', message: 'Muxus opens web links, not files of the host.' } });
  });

  it('connects straight into Rex, starting the server and a session', async () => {
    rmSync(path.join(scratch, 'rex-running'));
    const tab = await terminal({ kind: 'rex' });
    await vi.waitFor(() => expect(tab.find('ready')).toBeTruthy());
    expect(rex.sessions).toHaveLength(1);
    // The name comes back too: it is what the tab asks by once the session's id is gone.
    expect(tab.find('ready')?.kept).toEqual({
      session: rex.sessions[0]!.id,
      block: rex.sessions[0]!.windows[0]!.blocks[0]!.id,
      name: rex.sessions[0]!.label,
    });
  });

  it('ends a tab that comes back by itself to an ended session, and starts nothing', async () => {
    const kept = rex.addSession('other', [{ blocks: [rex.addBlock()] }]);
    const lost = { kind: 'rex', session: 'session:ended', block: 'block:ended', name: 'work' };
    const tab = await terminal(lost, undefined, { unattended: true });
    await vi.waitFor(() => expect(tab.find('exit')).toBeTruthy());
    // An ending, not a failure: nothing redials by itself, and nothing asks to be diagnosed.
    expect(tab.find('exit')).toMatchObject({
      reason: 'completed',
      message: 'The Rex session work has ended. Reconnecting starts it again.',
    });
    expect(tab.find('ready')).toBeUndefined();
    expect(rex.sessions).toEqual([kept]);

    // The person who then asks for the tab gets the session started.
    const asked = await terminal(lost);
    await vi.waitFor(() => expect(asked.find('ready')).toBeTruthy());
    expect(rex.sessions.map((session) => session.label)).toEqual(['other', 'work']);
    expect(asked.find('ready')?.kept).toMatchObject({ session: rex.sessions[1]!.id, name: 'work' });
  });

  it('ends a tab that comes back by itself to a closed terminal of a session that still runs', async () => {
    const block = rex.addBlock();
    const session = rex.addSession('work', [{ blocks: [block] }]);
    const tab = await terminal(
      { kind: 'rex', session: session.id, block: 'block:closed', name: 'work' },
      undefined,
      { unattended: true },
    );
    await vi.waitFor(() => expect(tab.find('exit')).toBeTruthy());
    expect(tab.find('exit')).toMatchObject({
      reason: 'completed',
      message: 'This terminal was closed on the Rex server. Reconnecting opens a new one.',
    });
    expect(session.windows.flatMap((window) => window.blocks)).toEqual([block]);
  });

  it('ends the tab with the program’s exit status', async () => {
    const block = rex.addBlock();
    const session = rex.addSession('work', [{ blocks: [block] }]);
    const tab = await terminal({ kind: 'rex', session: session.id, block: block.id });
    await vi.waitFor(() => expect(tab.find('ready')).toBeTruthy());
    rex.message(block, { type: 'child_exited', exit_code: 3 });
    await vi.waitFor(() => expect(tab.find('exit')).toBeTruthy());
    expect(tab.find('exit')).toMatchObject({ reason: 'completed', code: 3 });
  });

  it('tells a tab whose terminal was closed on the server', async () => {
    const block = rex.addBlock();
    const session = rex.addSession('work', [{ blocks: [block, rex.addBlock()] }]);
    const tab = await terminal({ kind: 'rex', session: session.id, block: block.id });
    await vi.waitFor(() => expect(tab.find('ready')).toBeTruthy());
    expect((await act({ kind: 'rex', action: 'close-terminal', session: session.id, block: block.id })).body.ok).toBe(true);
    await vi.waitFor(() => expect(tab.find('exit')).toBeTruthy());
    expect(tab.find('exit')).toMatchObject({ reason: 'completed', message: 'The terminal was closed on the Rex server.' });
  });

  it('says so when this computer has no rex', async () => {
    rmSync(path.join(scratch, '.local', 'bin', 'rex'));
    const tab = await terminal({ kind: 'rex', name: 'work' });
    await vi.waitFor(() => expect(tab.find('exit')).toBeTruthy());
    expect(JSON.stringify(tab.messages)).toMatch(/Rex is not installed/);
    expect(tab.find('ready')).toBeUndefined();
  });

  it('refuses a target that names a terminal without its session', async () => {
    const tab = await terminal({ kind: 'rex', block: 'block:a' });
    const closed = await new Promise<number>((resolve) => tab.socket.once('close', (code: number) => resolve(code)));
    expect(closed).toBe(1008);
    expect(tab.find('ready')).toBeUndefined();
    expect(rex.hellos).toEqual([]);
  });
});
