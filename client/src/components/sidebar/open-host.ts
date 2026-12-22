import type { KeyboardEvent } from 'react';
import { tabsToOpen } from '../../host-sessions.js';
import { managedHostDisplayName, managedHostKey, type ManagedHost } from '../../managed-hosts.js';
import { connectManagedHost, connectTarget } from '../../session-actions.js';
import { useTabsStore } from '../../state/tabs.js';
import { goToTab } from '../../tab-focus.js';
import type { HostSessionsMenuState } from './HostSessionsMenu.js';
import type { HostActivation } from './row-clicks.js';

/** A host as opening it takes it: a saved one, or a destination that was only typed. */
export interface OpenableHost {
  /** The key its tabs go by. */
  key: string;
  name: string;
  /** Start a session on it, an ordinary one if `plain`, whatever new terminals are. */
  connect: (plain?: boolean) => void;
}

export function savedHost(host: ManagedHost): OpenableHost {
  return {
    key: managedHostKey(host),
    name: managedHostDisplayName(host),
    connect: (plain) => void connectManagedHost(host, undefined, { plain }),
  };
}

export function typedHost(target: string): OpenableHost {
  return {
    key: `ssh:${target}`,
    name: target,
    connect: (plain) => void connectTarget(target, undefined, undefined, { plain }),
  };
}

export type OpenGesture = Pick<HostActivation, 'newSession' | 'repeat' | 'plain' | 'position'>;

/** What the + does. */
export const NEW_SESSION: OpenGesture = { newSession: true, repeat: false };
/** The same for the entry beside "New Rex session". */
export const NEW_PLAIN_SESSION: OpenGesture = { ...NEW_SESSION, plain: true };

/**
 * Open a host by a click or Enter, wherever hosts are listed or searched: one
 * with a single session in this window goes to its tab, one with several lists
 * them, and one with none connects. Middle-click, Shift+Enter and the +
 * always start another session. False when `list` was called instead.
 */
export function openHost(
  host: OpenableHost,
  gesture: OpenGesture,
  list: () => void,
): boolean {
  const [only, ...others] = gesture.newSession
    ? []
    : tabsToOpen(useTabsStore.getState().tabs, host.key);
  if (others.length > 0) {
    if (!gesture.repeat) list();
    return false;
  }
  // The second click of a double-click goes to the tab as well: the click has
  // just taken the keyboard from it.
  if (only) goToTab(only.id);
  else host.connect(gesture.plain);
  return true;
}

/** What Shift+Enter asks of a host that has the keyboard. */
const SHIFT_ENTER: HostActivation = { newSession: true, repeat: false, clicks: 0, extendSelection: true };

/**
 * For the keys of a host's row or card: `activate` on Shift+Enter. A button
 * of MUI's makes a click of every Enter, and that click has lost the Shift.
 */
export function onShiftEnter(
  event: KeyboardEvent<HTMLElement> & { defaultMuiPrevented?: boolean },
  activate: (gesture: HostActivation) => void,
): void {
  if (event.key !== 'Enter' || !event.shiftKey || event.target !== event.currentTarget) return;
  event.preventDefault();
  event.defaultMuiPrevented = true;
  activate(SHIFT_ENTER);
}

/** The list of a host's sessions, under the search field that found the host. */
export function sessionsUnderSearch(
  host: OpenableHost,
  field: HTMLElement,
  placement: 'left' | 'right',
  onChosen: () => void,
): HostSessionsMenuState {
  const box = field.getBoundingClientRect();
  return {
    anchor: field,
    position: { top: box.bottom + 4, left: placement === 'right' ? box.left : box.right },
    host,
    openedAt: performance.now(),
    onChosen,
  };
}
