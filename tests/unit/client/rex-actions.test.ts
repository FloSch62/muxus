import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RexSession } from '@muxus/shared';

const rexAct = vi.hoisted(() => vi.fn());
const closeEndedRexTabs = vi.hoisted(() => vi.fn());

vi.mock('../../../client/src/rex-sessions.js', () => ({
  rexAct,
  closeEndedRexTabs,
  newRexSession: vi.fn(),
  rexTerminalName: (terminal: { label: string }) => terminal.label,
  rexTerminals: (session: RexSession) => session.windows.flatMap((window) => window.terminals),
}));

import { askCloseRexTerminal, askCloseRexWindow, askEndRexSession } from '../../../client/src/rex-actions.js';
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
      label: 'Window 1',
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
