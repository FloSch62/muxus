import type { SshHostEntry } from '@muxus/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onShiftEnter, openHost } from '../../../client/src/components/sidebar/open-host.js';
import type { ManagedHost } from '../../../client/src/managed-hosts.js';
import { useTabsStore, type TerminalTab } from '../../../client/src/state/tabs.js';
import { resetTabs } from './reset-tabs.js';

const web = { kind: 'ssh', entry: { alias: 'web' } as SshHostEntry } as ManagedHost;
const click = { newSession: false, repeat: false };
const list = vi.fn();

const tabs = () => useTabsStore.getState().tabs;
const activeId = () => useTabsStore.getState().activeId;
const openTab = (target: string) => useTabsStore.getState().open({ kind: 'ssh', target }, target);

beforeEach(() => {
  resetTabs();
  list.mockClear();
  vi.stubGlobal('document', { getElementById: () => null });
  vi.stubGlobal('requestAnimationFrame', () => 0);
});

afterEach(() => vi.unstubAllGlobals());

describe('opening a host', () => {
  it('goes to the tab of its only session', () => {
    const only = openTab('web');
    openTab('db');
    expect(openHost(web, click, list)).toBe(true);
    expect(activeId()).toBe(only);
    expect(tabs()).toHaveLength(2);
    expect(list).not.toHaveBeenCalled();
  });

  it('connects a session that had ended again', () => {
    openTab('web');
    useTabsStore.setState({ tabs: tabs().map((tab) => ({ ...tab, status: 'closed' }) as TerminalTab) });
    openHost(web, click, list);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]!.status).toBe('connecting');
  });

  it('lists several sessions, once for a double-click', () => {
    openTab('web');
    openTab('web');
    const front = openTab('db');
    expect(openHost(web, click, list)).toBe(false);
    expect(openHost(web, { ...click, repeat: true }, list)).toBe(false);
    expect(list).toHaveBeenCalledTimes(1);
    expect(activeId()).toBe(front);
    expect(tabs()).toHaveLength(3);
  });

  it('starts another session when asked to', () => {
    openTab('web');
    expect(openHost(web, { newSession: true, repeat: false }, list)).toBe(true);
    expect(tabs()).toHaveLength(2);
    expect(list).not.toHaveBeenCalled();
  });

  it('connects a host that has no session, and a double-click goes to that one', () => {
    openHost(web, click, list);
    openHost(web, { ...click, repeat: true }, list);
    expect(tabs()).toHaveLength(1);
  });
});

describe('Shift+Enter on a host', () => {
  type RowKey = Parameters<typeof onShiftEnter>[0];
  const press = (init: { shiftKey?: boolean; target?: object }, activate: () => void) => {
    const row = {};
    const event = { key: 'Enter', shiftKey: true, target: row, currentTarget: row, preventDefault: vi.fn(), ...init };
    onShiftEnter(event as unknown as RowKey, activate);
    return event as typeof event & { defaultMuiPrevented?: boolean };
  };

  it('asks for another session, and keeps the row from being clicked as well', () => {
    const activate = vi.fn();
    const event = press({}, activate);
    expect(activate).toHaveBeenCalledWith(expect.objectContaining({ newSession: true }));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.defaultMuiPrevented).toBe(true);
  });

  it('leaves Enter alone, and the buttons inside the row', () => {
    const activate = vi.fn();
    press({ shiftKey: false }, activate);
    press({ target: {} }, activate);
    expect(activate).not.toHaveBeenCalled();
  });
});
