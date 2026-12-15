import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionProfile } from '@muxus/shared';
import { commandsForChord } from '../../../client/src/keymap/bindings.js';
import { formatChordString } from '../../../client/src/keymap/chords.js';
import { keyCommand } from '../../../client/src/keymap/commands.js';
import { consoleEscapeLabels } from '../../../client/src/keymap/hints.js';
import { useMultiExecStore } from '../../../client/src/state/multi-exec.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import {
  canSendSpecialKey,
  CONSOLE_ESCAPE,
  isLibvirtConsole,
  sendSpecialKey,
} from '../../../client/src/terminal/special-keys.js';
import {
  registerTerminal,
  type TerminalHandle,
} from '../../../client/src/terminal/terminal-registry.js';

const consoleTarget = { kind: 'libvirt-console', domain: 'router' } as const;
const unregister: Array<() => void> = [];

beforeEach(() => {
  useTabsStore.setState({
    tabs: [],
    root: { id: 'pane-keys', type: 'pane', activeTabId: null },
    activePaneId: 'pane-keys',
    activeId: null,
    zoomedPaneId: null,
  });
  useMultiExecStore.setState({ selectedIds: [], lastMirroredIds: [], groups: [] });
});

afterEach(() => {
  for (const remove of unregister.splice(0)) remove();
});

function openTab(profile: SessionProfile) {
  const state = useTabsStore.getState();
  const id = state.open(profile, profile.kind);
  state.update(id, { status: 'connected' });
  const send = vi.fn(() => true);
  unregister.push(registerTerminal(id, { sendKeyboardInput: send } as unknown as TerminalHandle));
  const tab = useTabsStore.getState().tabs.find((item) => item.id === id)!;
  return { tab, send };
}

describe('special keys', () => {
  it.each([
    ['terminal.send-ctrl-c', '\x03'],
    ['terminal.send-ctrl-d', '\x04'],
    ['terminal.send-ctrl-z', '\x1a'],
    ['terminal.send-ctrl-bracket-right', '\x1d'],
    ['terminal.send-ctrl-caret', '\x1e'],
    ['terminal.send-escape', '\x1b'],
  ])('offers %s in the launcher and sends exactly one byte to the active terminal', (id, byte) => {
    const other = openTab({ kind: 'local' });
    const active = openTab({ kind: 'ssh', target: 'lab' });
    useMultiExecStore.getState().setSelection([other.tab.id, active.tab.id]);
    const command = keyCommand(id)!;
    expect(command.defaultChords).toEqual([]);
    expect(command.typesIntoSession).toBe(true);
    expect(command.palette).not.toBe(false);
    expect(command.keywords).toContain('send special key');
    expect(command.run()).toBe(true);
    expect(active.send).toHaveBeenCalledExactlyOnceWith(byte);
    expect(other.send).not.toHaveBeenCalled();
  });

  it('keeps both ways to type ^] free and accepts a custom shortcut', () => {
    expect(commandsForChord('Ctrl+Digit5')).toEqual([]);
    expect(commandsForChord('Ctrl+BracketRight')).toEqual([]);
    const [bound] = commandsForChord('F8', { [CONSOLE_ESCAPE.id]: ['F8'] });
    expect(bound?.specialKey).toBe(CONSOLE_ESCAPE);
    expect(bound?.keywords).toEqual(expect.arrayContaining(['virsh', 'Ctrl+5']));
  });

  it('targets the menu tab even when a different terminal has focus', () => {
    const target = openTab({ kind: 'local', environment: consoleTarget });
    const active = openTab({ kind: 'telnet', host: 'switch', port: 23 });
    expect(sendSpecialKey(target.tab, CONSOLE_ESCAPE)).toBe(true);
    expect(target.send).toHaveBeenCalledExactlyOnceWith('\x1d');
    expect(active.send).not.toHaveBeenCalled();
  });

  it('allows a silent attached SSH console, but never queues input for a disconnected session', () => {
    const { tab, send } = openTab({ kind: 'ssh', target: 'lab', environment: consoleTarget });
    for (const status of ['connecting', 'interrupted', 'closed'] as const) {
      useTabsStore.getState().update(tab.id, { status });
      expect(keyCommand(CONSOLE_ESCAPE.id)!.run()).toBe(false);
    }
    expect(send).not.toHaveBeenCalled();
    useTabsStore.getState().update(tab.id, { status: 'connecting', connId: 'ready' });
    expect(keyCommand(CONSOLE_ESCAPE.id)!.run()).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith('\x1d');
  });

  it('does not send to a desktop, a tool or a terminal covered by an editor', () => {
    expect(canSendSpecialKey(undefined)).toBe(false);
    expect(canSendSpecialKey(openTab({ kind: 'vnc', host: 'guest', port: 5900 }).tab)).toBe(false);
    const { tab } = openTab({ kind: 'local' });
    expect(canSendSpecialKey({ ...tab, tool: 'files' })).toBe(false);
    const editor = { ...tab, activeEditorPath: '/foo' };
    expect(canSendSpecialKey(editor)).toBe(false);
    expect(canSendSpecialKey({ ...editor, terminalShown: true })).toBe(true);
  });
});

describe('libvirt console hint', () => {
  it('shows both native shortcuts unless a binding takes precedence', () => {
    const bracket = formatChordString('Ctrl+BracketRight');
    const five = formatChordString('Ctrl+Digit5');
    expect(consoleEscapeLabels({})).toEqual([bracket, five]);
    expect(consoleEscapeLabels({ [CONSOLE_ESCAPE.id]: ['F8'] })).toEqual(['F8', bracket]);
    expect(consoleEscapeLabels({ 'terminal.send-ctrl-c': ['Ctrl+5'] })).toEqual([bracket]);
    expect(consoleEscapeLabels({ [CONSOLE_ESCAPE.id]: ['Ctrl+5'] })).toEqual([five, bracket]);
  });

  it('recognises only explicit local and SSH libvirt targets', () => {
    expect(isLibvirtConsole(openTab({ kind: 'local', environment: consoleTarget }).tab)).toBe(true);
    expect(isLibvirtConsole(openTab({ kind: 'ssh', target: 'lab', environment: consoleTarget }).tab)).toBe(true);
    expect(isLibvirtConsole(openTab({ kind: 'ssh', target: 'virsh' }).tab)).toBe(false);
    expect(isLibvirtConsole(openTab({ kind: 'local', environment: { kind: 'proxmox-serial', vmid: 42 } }).tab)).toBe(false);
  });
});
