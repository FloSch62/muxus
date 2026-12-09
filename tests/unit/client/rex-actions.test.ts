import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexSession } from '@muxus/shared';

const rexAct = vi.hoisted(() => vi.fn());
const closeEndedRexTabs = vi.hoisted(() => vi.fn());

vi.mock('../../../client/src/rex-sessions.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../client/src/rex-sessions.js')>();
  return {
    rexAct,
    closeEndedRexTabs,
    newRexSession: vi.fn(),
    rexGivenName: actual.rexGivenName,
    rexTerminalName: actual.rexTerminalName,
    rexTerminals: actual.rexTerminals,
    rexWindowName: actual.rexWindowName,
    rexWindowOf: actual.rexWindowOf,
  };
});

import {
  askCloseRexTerminal,
  askCloseRexWindow,
  askEndRexSession,
  askRenameRexTerminal,
  askRenameRexWindow,
} from '../../../client/src/rex-actions.js';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import type { EnvironmentHost } from '../../../client/src/state/environments.js';
import { usePrefsStore } from '../../../client/src/state/prefs.js';

const HOST: EnvironmentHost = { key: 'local', label: 'This computer' };
const SESSION: RexSession = {
  id: 'session:work',
  label: 'work',
  windows: [
    {
      id: 'window:1',
      label: 'Window ddea9ec8',
      terminals: [
        { id: 'block:a', label: 'shell' },
        { id: 'block:b', label: 'logs' },
      ],
      layout: { terminal: 'block:a' },
    },
  ],
};
const WINDOW = SESSION.windows[0]!;
const TERMINAL = WINDOW.terminals[0]!;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const question = () => {
  const head = useDialogStore.getState().queue[0];
  if (head?.kind !== 'confirm') throw new Error('expected a confirmation');
  return head;
};
const answer = async (confirmed: boolean) => {
  useDialogStore.getState().resolveHead(confirmed);
  await settle();
};

beforeEach(() => {
  rexAct.mockReset().mockResolvedValue({ ok: true, output: '' });
  closeEndedRexTabs.mockReset().mockResolvedValue(undefined);
  useDialogStore.setState({ queue: [] });
  usePrefsStore.setState({ confirmRexEnd: true });
});

describe('ending something on a Rex server', () => {
  it('asks first, and says what ends', async () => {
    const asked = askEndRexSession(HOST, SESSION);
    await settle();
    expect(question()).toMatchObject({ title: 'End work?', confirmLabel: 'End session', destructive: true });
    expect(question().description).toContain('Its 2 terminals close');
    expect(question().checkbox?.label).toBe('Don’t ask again');
    expect(rexAct).not.toHaveBeenCalled();

    await answer(true);
    await asked;
    expect(rexAct).toHaveBeenCalledWith(HOST, { kind: 'rex', action: 'end-session', session: 'session:work' });
    expect(closeEndedRexTabs).toHaveBeenCalledWith(HOST, SESSION);
    // Agreeing once is not agreeing for good.
    expect(usePrefsStore.getState().confirmRexEnd).toBe(true);
  });

  it('ends nothing when the question is declined', async () => {
    const asked = askCloseRexTerminal(HOST, SESSION, TERMINAL);
    await settle();
    expect(question().title).toBe('Close shell?');
    await answer(false);
    await asked;
    expect(rexAct).not.toHaveBeenCalled();
    expect(closeEndedRexTabs).not.toHaveBeenCalled();
  });

  it('stops asking once the box is ticked, for sessions, windows and terminals alike', async () => {
    const asked = askCloseRexTerminal(HOST, SESSION, TERMINAL);
    await settle();
    question().checkbox?.onChecked();
    await answer(true);
    await asked;
    expect(usePrefsStore.getState().confirmRexEnd).toBe(false);
    expect(rexAct).toHaveBeenLastCalledWith(HOST, {
      kind: 'rex',
      action: 'close-terminal',
      session: 'session:work',
      block: 'block:a',
    });

    await askEndRexSession(HOST, SESSION);
    await askCloseRexWindow(HOST, SESSION, WINDOW);
    await askCloseRexTerminal(HOST, SESSION, WINDOW.terminals[1]!);
    expect(useDialogStore.getState().queue).toHaveLength(0);
    expect(rexAct).toHaveBeenCalledTimes(4);
  });

  it('asks again once the setting is back on', async () => {
    usePrefsStore.setState({ confirmRexEnd: false });
    await askEndRexSession(HOST, SESSION);
    expect(rexAct).toHaveBeenCalledTimes(1);

    usePrefsStore.setState({ confirmRexEnd: true });
    const asked = askEndRexSession(HOST, SESSION);
    await settle();
    expect(useDialogStore.getState().queue).toHaveLength(1);
    await answer(false);
    await asked;
    expect(rexAct).toHaveBeenCalledTimes(1);
  });

  it('leaves the tabs open when the server refused', async () => {
    usePrefsStore.setState({ confirmRexEnd: false });
    rexAct.mockResolvedValue(undefined);
    await askEndRexSession(HOST, SESSION);
    expect(closeEndedRexTabs).not.toHaveBeenCalled();
  });
});

describe('naming a window or a terminal', () => {
  const prompt = () => {
    const head = useDialogStore.getState().queue[0];
    if (head?.kind !== 'prompt') throw new Error('expected a question for a name');
    return head;
  };
  const type = async (value: string | null) => {
    useDialogStore.getState().resolveHead(value);
    await settle();
  };
  /** The session with a second window that holds one terminal. */
  const withTests = (named: boolean): RexSession => ({
    ...SESSION,
    windows: [
      ...SESSION.windows,
      {
        id: 'window:2',
        label: named ? 'Tests' : 'Window 0a1b2c3d',
        ...(named ? { named: true } : {}),
        terminals: [{ id: 'block:t', label: 'shell', process: 'vitest' }],
        layout: { terminal: 'block:t' },
      },
    ],
  });

  it('calls a window nobody named by its place, and names it', async () => {
    const asked = askRenameRexWindow(HOST, SESSION, WINDOW);
    await settle();
    // Rex's own name for the window is no name to start from.
    expect(prompt()).toMatchObject({ title: 'Rename Window 1', initialValue: '', allowEmpty: true });
    await type(' Tests ');
    await asked;
    expect(rexAct).toHaveBeenCalledWith(HOST, {
      kind: 'rex',
      action: 'rename-window',
      session: 'session:work',
      window: 'window:1',
      name: 'Tests',
    });
  });

  it('takes a window’s name away with an empty one, and changes nothing without a change', async () => {
    const session = withTests(true);
    const window = session.windows[1]!;
    let asked = askRenameRexWindow(HOST, session, window);
    await settle();
    expect(prompt()).toMatchObject({ title: 'Rename Tests', initialValue: 'Tests' });
    await type('Tests');
    await asked;
    expect(rexAct).not.toHaveBeenCalled();

    asked = askRenameRexWindow(HOST, session, window);
    await settle();
    await type(null);
    await asked;
    expect(rexAct).not.toHaveBeenCalled();

    asked = askRenameRexWindow(HOST, session, window);
    await settle();
    await type('');
    await asked;
    expect(rexAct).toHaveBeenCalledWith(HOST, {
      kind: 'rex',
      action: 'rename-window',
      session: 'session:work',
      window: 'window:2',
      name: '',
    });
  });

  it('names a terminal that shares its window itself', async () => {
    const asked = askRenameRexTerminal(HOST, SESSION, TERMINAL);
    await settle();
    expect(prompt()).toMatchObject({ title: 'Rename shell', initialValue: '' });
    await type('Server');
    await asked;
    expect(rexAct).toHaveBeenCalledWith(HOST, {
      kind: 'rex',
      action: 'rename-terminal',
      session: 'session:work',
      block: 'block:a',
      name: 'Server',
    });
  });

  it('names a terminal that has its window to itself through the window, as Rex’s own tabs are named', async () => {
    const session = withTests(true);
    const asked = askRenameRexTerminal(HOST, session, session.windows[1]!.terminals[0]!);
    await settle();
    expect(prompt()).toMatchObject({ title: 'Rename Tests', initialValue: 'Tests' });
    await type('Unit tests');
    await asked;
    expect(rexAct).toHaveBeenCalledWith(HOST, {
      kind: 'rex',
      action: 'rename-window',
      session: 'session:work',
      window: 'window:2',
      name: 'Unit tests',
    });
  });

  it('renames a terminal that has a name of its own, whatever its window is called', async () => {
    const session = withTests(true);
    session.windows[1]!.terminals[0] = { id: 'block:t', label: 'Watcher', named: true };
    const asked = askRenameRexTerminal(HOST, session, session.windows[1]!.terminals[0]!);
    await settle();
    expect(prompt()).toMatchObject({ title: 'Rename Watcher', initialValue: 'Watcher' });
    await type('');
    await asked;
    expect(rexAct).toHaveBeenCalledWith(HOST, {
      kind: 'rex',
      action: 'rename-terminal',
      session: 'session:work',
      block: 'block:t',
      name: '',
    });
  });

  it('asks before closing a window by the name the list shows', async () => {
    const asked = askCloseRexWindow(HOST, SESSION, WINDOW);
    await settle();
    expect(question().title).toBe('Close Window 1?');
    await answer(false);
    await asked;
  });
});
