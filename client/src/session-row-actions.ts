import { openListedRexSession } from './rex-sessions.js';
import { requestCloseTabs } from './session-actions.js';
import { rexSessionNeighbour, type SessionNode, type SidebarSessions } from './sidebar-sessions.js';
import { useRexHostsStore } from './state/rex-hosts.js';
import { useTabsStore } from './state/tabs.js';
import { terminalHandle } from './terminal/terminal-registry.js';

/**
 * What the rows beneath a host do, wherever the host is listed: in the
 * sidebar and in the hosts tab.
 */

/** Click or Enter: show what the row stands for, attaching or reconnecting where it takes that. */
export function openSessionRow(node: SessionNode): void {
  const row = node.row;
  if (row.kind === 'rex-session') {
    void openListedRexSession(row.host, row.session);
    return;
  }
  if (row.kind === 'rex-terminal') {
    void openListedRexSession(row.host, row.session, row.terminal);
    return;
  }
  const state = useTabsStore.getState();
  state.activate(row.tabId);
  if (row.status === 'closed') state.reconnect([row.tabId]);
  requestAnimationFrame(() => terminalHandle(row.tabId)?.focus());
}

/** Close the tabs that show a row. Whatever a Rex server keeps goes on running. */
export function closeSessionRow(node: SessionNode): void {
  const row = node.row;
  const ids = row.kind === 'rex-session' ? row.tabIds : [row.tabId];
  void requestCloseTabs(ids.filter((id): id is string => !!id));
}

/** Whether a Rex session has another one to trade places with on that side. */
export function canMoveSessionRow(sessions: SidebarSessions, node: SessionNode, delta: -1 | 1): boolean {
  return !!rexSessionNeighbour(sessions.byKey.get(node.hostKey), node, delta);
}

/** Move a Rex session one place up or down among the sessions listed with it. */
export function moveSessionRow(sessions: SidebarSessions, node: SessionNode, delta: -1 | 1): void {
  const neighbour = rexSessionNeighbour(sessions.byKey.get(node.hostKey), node, delta);
  if (node.row.kind !== 'rex-session' || neighbour?.row.kind !== 'rex-session') return;
  useRexHostsStore
    .getState()
    .placeSession(node.row.host.key, node.row.session.id, neighbour.row.session.id, delta < 0 ? 'before' : 'after');
}
