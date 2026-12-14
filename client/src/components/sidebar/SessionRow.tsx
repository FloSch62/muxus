import { memo, useRef, type DragEvent } from 'react';
import Box from '@mui/material/Box';
import ListItemButton from '@mui/material/ListItemButton';
import CloseIcon from '@mui/icons-material/Close';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { sessionServer, type SessionServer } from '@muxus/shared';
import { beginSessionDrag, endSessionDrag } from '../../canvas-drop.js';
import type { VisibleNode } from '../../host-tree.js';
import { loadTerminalViewImpl } from '../../lazy-features.js';
import { rexMostUrgent, rexStatusHint, rexStatusLabel, rexWhereabouts, serverName } from '../../rex-sessions.js';
import type { HostSessionRow, SessionNode } from '../../sidebar-sessions.js';
import type { SidebarOpenGesture } from '../../state/prefs.js';
import { useRexHostsStore } from '../../state/rex-hosts.js';
import { useSessionDragStore } from '../../state/session-drag.js';
import { isOnScreen, useTabsStore, type TabStatus } from '../../state/tabs.js';
import { statusTextColor } from '../../theme.js';
import { EnvironmentLogo, rowMarkSize } from '../environments/environment-icons.js';
import { RexStateIcon } from '../environments/RexStateIcon.js';
import { tabDragHandlers } from '../tab-drag-handlers.js';
import { clickOpensRow } from './row-clicks.js';
import {
  RowAction,
  RowChevron,
  RowFillingDetail,
  dropLineSx,
  revealRowActionsSx,
  rowLeadSx,
  rowNameSx,
  rowStatusSx,
  rowTextSx,
} from './session-row-parts.js';
import { TREE_BASE_INSET, indentPx, treeRowSx } from './tree-row-style.js';

export interface SessionRowProps {
  row: VisibleNode;
  node: SessionNode;
  /** Where the row is drawn: its place in the tree, less what a flat list drops. */
  depth: number;
  railColor?: string;
  /** The indent guide that carries the colour: that of the folder the host is in. */
  railLevel?: number;
  /**
   * Part of the host tree: the row takes the tree's roles and its roving tab
   * stop. Rows above the tree, such as this computer's, are tab stops of
   * their own like the rows around them.
   */
  inTree: boolean;
  focused?: boolean;
  registerRef?: (element: HTMLElement | null) => void;
  openGesture: SidebarOpenGesture;
  /** Click or Enter: show what the row stands for, attaching or reconnecting where it takes that. */
  onOpen: (node: SessionNode) => void;
  onToggle: (row: VisibleNode) => void;
  /** Close the tabs that show it. */
  onClose: (node: SessionNode) => void;
  onMenu: (node: SessionNode, position: { top: number; left: number }) => void;
  /**
   * Alt+Up and Alt+Down: move a Rex session among the sessions of its host.
   * With it the row can also be dragged there.
   */
  onMove?: (node: SessionNode, delta: -1 | 1) => void;
  /** A dragged host would land after the host this row is the last one of. */
  dropAfter?: boolean;
}

const TAB_STATUS_COLOR: Record<TabStatus, string> = {
  connected: 'success.main',
  connecting: 'warning.main',
  interrupted: 'warning.main',
  closed: 'text.disabled',
};

function tabDetail(row: Extract<HostSessionRow, { kind: 'tab' }>): string {
  switch (row.status) {
    case 'connected':
      return row.cwd ?? '';
    case 'connecting':
      return 'Connecting…';
    case 'interrupted':
      return row.failure ?? 'Connection interrupted';
    case 'closed':
      return 'Disconnected';
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function ariaLabel(node: SessionNode): string {
  const row = node.row;
  if (row.kind === 'rex-session') return `${row.session.label} on ${row.host.label}`;
  if (row.kind === 'rex-terminal') return `${node.label} in ${row.session.label}`;
  // A tab is often titled after its host: the row is told from the host's own.
  return `${node.label}, open tab`;
}

/** The mark that says a row is a session Rex or tmux keeps: it goes on running when its tab closes. */
function RexMark({ server }: { server: SessionServer }) {
  return (
    // A pixel out, where the badges of the host rows end.
    <Box
      component="span"
      title={`${serverName(server)} session: it keeps running when its tab closes`}
      sx={{ display: 'flex', flexShrink: 0, mr: '-1px' }}
    >
      <EnvironmentLogo kind={server} size={rowMarkSize(server)} />
    </Box>
  );
}

/**
 * One thing that runs on a host, on a row beneath it: a session Rex or tmux keeps, one of
 * its terminals, or a tab open to the host. They share one design. The mark
 * says how it stands (open here, running without a tab, last seen a while
 * ago, waiting for the person), the name follows, then what tells it from
 * its neighbours, and the row closes its tabs from a button of its own.
 */
export const SessionRow = memo(function SessionRow({
  row,
  node,
  depth,
  railColor,
  railLevel,
  inTree,
  focused = false,
  registerRef,
  openGesture,
  onOpen,
  onToggle,
  onClose,
  onMenu,
  onMove,
  dropAfter = false,
}: SessionRowProps) {
  const data = node.row;
  const foldable = row.expanded !== undefined;
  const expanded = row.expanded ?? false;
  const element = useRef<HTMLElement | null>(null);

  // A session is dragged among the sessions of its host. Its terminals stand
  // for it: over one of them the session would land after the whole of it.
  const rexHost = data.kind === 'tab' ? undefined : data.host.key;
  const sessionId = data.kind === 'tab' ? undefined : data.session.id;
  const movable = !!onMove && data.kind === 'rex-session';
  const transfer = useRef<ReturnType<typeof tabDragHandlers> | null>(null);
  const openTab = data.kind === 'rex-session' ? data.tabIds[0] : data.tabId;
  const lastOfSession =
    data.kind === 'rex-session' ? !expanded : data.kind === 'rex-terminal' && row.posInSet === row.setSize;
  const dragged = useSessionDragStore(
    (state) => !!sessionId && state.source?.host === rexHost && state.source?.session === sessionId,
  );
  const sessionDrop = useSessionDragStore((state) => {
    const target = state.target;
    if (!target || !sessionId || target.session !== sessionId || state.source?.host !== rexHost) return undefined;
    if (target.edge === 'before') return data.kind === 'rex-session' ? 'before' : undefined;
    return lastOfSession ? 'after' : undefined;
  });
  const dragOver = (event: DragEvent<HTMLElement>) => {
    const { source, aim } = useSessionDragStore.getState();
    if (!source || !sessionId || source.host !== rexHost) return;
    // Over itself there is nowhere to go, but the drag is still the list's own.
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (source.session === sessionId) {
      aim(null);
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const upper = event.clientY < box.top + box.height / 2;
    aim({ session: sessionId, edge: data.kind === 'rex-session' && upper ? 'before' : 'after' });
  };
  const stale = data.kind !== 'tab' && !data.live;
  // Unfolded, the terminal in front is marked on its own row.
  const current = data.current && !(data.kind === 'rex-session' && expanded);

  let mark;
  let detail = '';
  let status: string | undefined;
  let statusHint: string | undefined;
  let waiting = false;
  let open = 0;
  let closeLabel: string | undefined;
  if (data.kind === 'rex-session') {
    const urgent = data.live ? rexMostUrgent(data.terminals) : undefined;
    open = data.tabIds.length;
    status = rexStatusLabel(urgent);
    statusHint = rexStatusHint(urgent);
    waiting = urgent?.state === 'blocked';
    mark = <RexStateIcon terminals={data.terminals} stale={stale} detached={open === 0} />;
    detail =
      data.terminals.length > 1
        ? status
          ? ''
          : plural(data.terminals.length, 'terminal')
        : rexWhereabouts(data.session, data.terminals[0]);
    if (open > 0) closeLabel = `Close ${open === 1 ? 'its tab' : `its ${open} tabs`}. The session keeps running.`;
  } else if (data.kind === 'rex-terminal') {
    status = data.live ? rexStatusLabel(data.terminal.status) : undefined;
    statusHint = data.live ? rexStatusHint(data.terminal.status) : undefined;
    waiting = data.live && data.terminal.status?.state === 'blocked';
    mark = <RexStateIcon terminals={[data.terminal]} stale={stale} detached={!data.tabId} />;
    detail = data.terminal.cwd ?? '';
    if (data.tabId) closeLabel = 'Close its tab. The terminal keeps running.';
  } else {
    mark = (
      <Box
        aria-hidden
        sx={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          flexShrink: 0,
          bgcolor: TAB_STATUS_COLOR[data.status],
          ...(data.status === 'connecting' && {
            animation: 'muxus-pulse 1.2s ease-in-out infinite',
            '@keyframes muxus-pulse': { '50%': { opacity: 0.3 } },
          }),
        }}
      />
    );
    detail = tabDetail(data);
    closeLabel = data.detaches ? 'Close the tab. Its terminal keeps running.' : 'Close the tab';
  }

  return (
    <ListItemButton
      component="li"
      dense
      ref={(node: HTMLElement | null) => {
        element.current = node;
        registerRef?.(node);
      }}
      data-node-key={inTree ? row.key : undefined}
      aria-label={ariaLabel(node)}
      aria-current={data.current ? 'true' : undefined}
      aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
      draggable
      onDragStart={(event: DragEvent<HTMLElement>) => {
        // Keep the session list's own reordering, and let an open row act as
        // its tab when it leaves the list for the strip or a pane.
        event.stopPropagation();
        event.dataTransfer.effectAllowed = 'move';
        if (movable) useSessionDragStore.getState().start({ host: rexHost!, session: sessionId! });
        if (openTab) {
          const state = useTabsStore.getState();
          const group = data.kind === 'rex-session';
          const tabId = group
            ? data.tabIds.find((id) => id === state.activeId) ?? data.tabIds.find((id) => isOnScreen(state, id)) ?? openTab
            : openTab;
          const tab = state.tabs.find((item) => item.id === tabId);
          if (!tab) return;
          transfer.current = tabDragHandlers(tab);
          transfer.current.onDragStart(event);
        } else if (data.kind !== 'tab') beginSessionDrag(event.dataTransfer, data);
      }}
      onDragEnd={(event) => {
        transfer.current?.onDragEnd(event);
        transfer.current = null;
        endSessionDrag();
      }}
      onDragOver={sessionId ? dragOver : undefined}
      onDragLeave={
        sessionId
          ? (event: DragEvent<HTMLElement>) => {
              // Crossing the row's own children is not leaving it.
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              const { target, aim } = useSessionDragStore.getState();
              if (target?.session === sessionId) aim(null);
            }
          : undefined
      }
      onDrop={
        sessionId
          ? (event: DragEvent<HTMLElement>) => {
              const { source, target, end } = useSessionDragStore.getState();
              if (!source || source.host !== rexHost) return;
              event.preventDefault();
              event.stopPropagation();
              if (target) useRexHostsStore.getState().placeSession(source.host, source.session, target.session, target.edge);
              end();
            }
          : undefined
      }
      onKeyDown={
        movable
          ? (event) => {
              if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
              event.preventDefault();
              event.stopPropagation();
              onMove(node, event.key === 'ArrowUp' ? -1 : 1);
              // The row is the same element in its new place, which a move takes the focus from.
              requestAnimationFrame(() => element.current?.focus());
            }
          : undefined
      }
      {...(inTree
        ? {
            role: 'treeitem',
            'aria-level': row.level,
            'aria-setsize': row.setSize,
            'aria-posinset': row.posInSet,
            tabIndex: focused ? 0 : -1,
          }
        : {})}
      aria-expanded={foldable ? expanded : undefined}
      onMouseEnter={() => void loadTerminalViewImpl()}
      onFocus={() => void loadTerminalViewImpl()}
      onClick={(event) => {
        if (clickOpensRow(event.detail, openGesture)) onOpen(node);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        // The panel offers its own menu on empty space; this row has one.
        event.stopPropagation();
        onMenu(node, { top: event.clientY, left: event.clientX });
      }}
      sx={[
        treeRowSx(depth, railColor, railLevel),
        { gap: 0.75, ...(current && { bgcolor: 'action.selected' }), ...(dragged && { opacity: 0.4 }) },
        revealRowActionsSx,
        sessionDrop
          ? dropLineSx(sessionDrop, indentPx(Math.max(depth - (data.kind === 'rex-terminal' ? 1 : 0), 0)), TREE_BASE_INSET)
          : dropAfter
            ? dropLineSx('after', indentPx(Math.max(depth - 1, 0)), TREE_BASE_INSET)
            : {},
      ]}
    >
      <RowChevron
        open={expanded}
        hidden={!foldable}
        label={expanded ? 'Hide its terminals' : 'Show its terminals'}
        onToggle={() => onToggle(row)}
      />
      {mark}
      <Box component="span" sx={rowTextSx}>
        <Box component="span" sx={rowLeadSx}>
          <Box
            component="span"
            sx={{
              ...rowNameSx,
              ...(stale && { opacity: 0.72 }),
              ...(open > 0 && { color: 'text.primary' }),
            }}
          >
            {node.label}
          </Box>
          {open > 1 ? (
            <Box
              component="span"
              aria-label={`${open} tabs open`}
              sx={{ fontSize: 10, flexShrink: 0, ml: -0.25, color: 'success.main' }}
            >
              ×{open}
            </Box>
          ) : null}
          <RowFillingDetail faded={stale}>{detail}</RowFillingDetail>
        </Box>
        {status ? (
          <Box
            component="span"
            title={statusHint}
            sx={{ ...rowStatusSx, ...(waiting && { color: statusTextColor('warning') }) }}
          >
            {status}
          </Box>
        ) : null}
      </Box>
      {data.kind === 'rex-session' ? <RexMark server={sessionServer(data.session)} /> : null}
      {closeLabel ? (
        <RowAction label={closeLabel} onClick={() => onClose(node)}>
          <CloseIcon sx={{ fontSize: 15 }} />
        </RowAction>
      ) : null}
      {data.kind !== 'tab' ? (
        <RowAction
          label={`Options for ${node.label}`}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onMenu(node, { top: box.bottom, left: box.left });
          }}
        >
          <MoreVertIcon sx={{ fontSize: 15 }} />
        </RowAction>
      ) : null}
    </ListItemButton>
  );
});
