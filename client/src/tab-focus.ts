import type { FocusEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTabsStore } from './state/tabs.js';
import { terminalHandle } from './terminal/terminal-registry.js';
import { typingTarget } from './typing-target.js';

/** What had the keyboard last in each tab, by the element the tab is shown in. */
const lastFocused = new WeakMap<Element, HTMLElement>();

/** For the element a tab is shown in: note what has the keyboard there. */
export function noteTabFocus({ currentTarget, target }: FocusEvent<HTMLElement>): void {
  // A menu or dialog opened from the tab reports here as well.
  if (currentTarget.contains(target)) lastFocused.set(currentTarget, target);
}

/** Give the keyboard to what a tab shows: its terminal, whatever had it there last, or its list of files. */
export function focusTab(tabId: string): void {
  const panel = document.getElementById(`tab-panel-${tabId}`);
  if (!panel || panel.contains(document.activeElement)) return;
  terminalHandle(tabId)?.focus();
  // A terminal behind an open file is hidden and takes nothing.
  if (panel.contains(document.activeElement)) return;
  const last = lastFocused.get(panel);
  // In a plain text field no shortcut works, not even the one to the next tab.
  const taker = last && typingTarget(last) !== 'text' ? last : panel.querySelector<HTMLElement>('[data-file-listing]');
  taker?.focus({ preventScroll: true });
}

/** Bring a tab to the front, connect it again if it had ended, and give it the keyboard. */
export function goToTab(tabId: string): void {
  const state = useTabsStore.getState();
  state.activate(tabId);
  if (state.tabs.find((tab) => tab.id === tabId)?.status === 'closed') state.reconnect([tabId]);
  // Once the change is on screen, and a menu it was picked in has let go of the focus.
  requestAnimationFrame(() => focusTab(tabId));
}

/** Give the keyboard to the focused tab once the change just made is on screen. */
export function focusActiveTab(): void {
  const { activeId } = useTabsStore.getState();
  requestAnimationFrame(() => {
    if (activeId && useTabsStore.getState().activeId === activeId) focusTab(activeId);
  });
}

/** The same once a dialog has closed, unless it gave the keyboard back to where it came from. */
export function focusActiveTabIfLost(): void {
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) focusActiveTab();
  });
}

/**
 * How a tab comes to the front when that is no request for the keyboard: by a
 * press on something in it, which gives the keyboard to that, or because the
 * tab in front closed by itself.
 */
type Arrival = 'pressed' | 'unattended';

let arrival: Arrival | undefined;

/** Bring a tab to the front that does not take the keyboard for it. */
export function comeToFront(how: Arrival, change: () => void): void {
  arrival = how;
  try {
    // Together with the effects, which ask how the tab came.
    flushSync(change);
  } finally {
    arrival = undefined;
  }
}

/** For an effect of a tab that comes to the front. */
export function tabArrival(): Arrival | undefined {
  return arrival;
}

/** For an effect that gives a tab the keyboard: whether someone goes on typing elsewhere. */
export function leavesKeyboard(): boolean {
  return arrival === 'unattended' && document.activeElement !== document.body;
}

/**
 * For a press on what stands around a tab: its row of tabs or its pane's
 * heading. The tab has the keyboard at once, so that a menu or a question the
 * press opens gives it back there, and not to the tab that was in front.
 */
export function bringToFront(change: () => void): void {
  const before = useTabsStore.getState().activeId;
  comeToFront('pressed', change);
  const { activeId } = useTabsStore.getState();
  if (activeId && activeId !== before) focusTab(activeId);
}
