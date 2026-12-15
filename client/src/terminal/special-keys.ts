import { isTerminalProfile } from '@muxus/shared';
import type { SessionTab, TerminalTab } from '../state/tabs.js';
import { sessionAttached } from './send-break.js';
import { terminalHandle } from './terminal-registry.js';

/** The key names describe the bytes sent, independently of the user's shortcuts. */
export interface SpecialKey {
  id: string;
  label: string;
  description: string;
  data: string;
  keywords: string[];
}

export const CONSOLE_ESCAPE: SpecialKey = {
  id: 'terminal.send-ctrl-bracket-right',
  label: 'Ctrl+]',
  description: 'Console escape',
  data: '\x1d',
  keywords: ['Ctrl+5', '^]', 'virsh', 'libvirt', 'detach console', 'telnet', 'group separator'],
};

export const SPECIAL_KEYS: readonly SpecialKey[] = [
  {
    id: 'terminal.send-ctrl-c',
    label: 'Ctrl+C',
    description: 'Interrupt',
    data: '\x03',
    keywords: ['^C', 'cancel', 'SIGINT'],
  },
  {
    id: 'terminal.send-ctrl-d',
    label: 'Ctrl+D',
    description: 'End of input',
    data: '\x04',
    keywords: ['^D', 'EOF', 'logout'],
  },
  {
    id: 'terminal.send-ctrl-z',
    label: 'Ctrl+Z',
    description: 'Suspend',
    data: '\x1a',
    keywords: ['^Z', 'SIGTSTP'],
  },
  CONSOLE_ESCAPE,
  {
    id: 'terminal.send-ctrl-caret',
    label: 'Ctrl+^',
    description: 'Router escape',
    data: '\x1e',
    keywords: ['Ctrl+6', 'Ctrl+Shift+6', 'Cisco', 'record separator'],
  },
  {
    id: 'terminal.send-escape',
    label: 'Escape',
    description: 'Escape',
    data: '\x1b',
    keywords: ['Esc', 'Ctrl+[', 'Ctrl+3'],
  },
];

export function specialKeyDescription(key: SpecialKey, libvirt: boolean): string {
  return key === CONSOLE_ESCAPE && libvirt ? 'Detach console' : key.description;
}

export function supportsSpecialKeys(tab: TerminalTab | undefined): tab is SessionTab {
  return !!tab?.profile && !tab.tool && isTerminalProfile(tab.profile) &&
    (!tab.activeEditorPath || !!tab.terminalShown);
}

export function canSendSpecialKey(tab: TerminalTab | undefined): tab is SessionTab {
  // An attached SSH console may still be waiting for its first byte of output.
  return supportsSpecialKeys(tab) && (tab.status === 'connected' || sessionAttached(tab));
}

export function isLibvirtConsole(tab: TerminalTab | undefined): boolean {
  const profile = tab?.profile;
  return (profile?.kind === 'local' || profile?.kind === 'ssh') &&
    profile.environment?.kind === 'libvirt-console';
}

/** A deliberate send targets just this session, like BREAK, even during multi-execution. */
export function sendSpecialKey(tab: TerminalTab | undefined, key: SpecialKey): boolean {
  if (!canSendSpecialKey(tab)) return false;
  return terminalHandle(tab.id)?.sendKeyboardInput(key.data) ?? false;
}
