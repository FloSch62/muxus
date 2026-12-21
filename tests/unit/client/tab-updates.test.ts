import './tab-fixtures.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabUpdates } from '../../../client/src/components/terminal/tab-updates.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { resetTabs } from './reset-tabs.js';

let id: string;
const changes = vi.fn<() => void>();
let unsubscribe: () => void;
const tab = () => useTabsStore.getState().tabs.find((entry) => entry.id === id)!;

beforeEach(() => {
  vi.useFakeTimers();
  resetTabs();
  id = useTabsStore.getState().open({ kind: 'local' }, 'Shell');
  changes.mockClear();
  unsubscribe = useTabsStore.subscribe(() => changes());
});

afterEach(() => {
  unsubscribe();
  vi.useRealTimers();
});

describe('updates of a terminal tab', () => {
  it('leaves the store alone when nothing changes or the tab is gone', () => {
    const { update } = useTabsStore.getState();
    update(id, { loginSequence: undefined, title: 'Shell' });
    update('closed long ago', { status: 'connected' });
    expect(changes).not.toHaveBeenCalled();

    update(id, { loginSequence: undefined, status: 'connected' });
    expect(changes).toHaveBeenCalledTimes(1);
    expect(tab().status).toBe('connected');
  });

  it('puts what is announced into the update that follows', () => {
    const updates = tabUpdates(id);
    updates.announce({ terminalId: 'terminal-1' });
    updates.announce({ loggingEnabled: true });
    expect(changes).not.toHaveBeenCalled();

    updates.apply({ status: 'connected' });
    expect(changes).toHaveBeenCalledTimes(1);
    expect(tab()).toMatchObject({ terminalId: 'terminal-1', loggingEnabled: true, status: 'connected' });

    vi.runAllTimers();
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it('lets a later update win over one announced before', () => {
    const updates = tabUpdates(id);
    updates.announce({ terminalId: 'terminal-1' });
    updates.apply({ status: 'closed', terminalId: undefined });
    vi.runAllTimers();
    expect(tab().terminalId).toBeUndefined();
  });

  it('applies what is announced a moment later without another update', () => {
    tabUpdates(id).announce({ terminalId: 'terminal-1' });
    vi.runAllTimers();
    expect(tab().terminalId).toBe('terminal-1');
  });

  it('applies what is announced when the terminal goes', () => {
    const updates = tabUpdates(id);
    updates.announce({ terminalId: 'terminal-1' });
    updates.dispose();
    expect(tab().terminalId).toBe('terminal-1');
    vi.runAllTimers();
    expect(changes).toHaveBeenCalledTimes(1);
  });
});
