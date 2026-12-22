import { memo, useId, type DragEvent } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import ListItemButton from '@mui/material/ListItemButton';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CloseIcon from '@mui/icons-material/Close';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { useSavedHostProfiles } from '../../api/queries.js';
import { wslStateLabel } from '../../local-shell-launchers.js';
import { keptServersLabel } from '../../rex-sessions.js';
import { useWslStore } from '../../wsl-hosts.js';
import { folderSegments, type VisibleNode } from '../../host-tree.js';
import {
  managedHostAddress,
  managedHostDisplayName,
  managedHostKey,
  type ManagedHost,
} from '../../managed-hosts.js';
import { EnvironmentBadges } from '../environments/EnvironmentBadges.js';
import { loadTerminalViewImpl } from '../../lazy-features.js';
import { managedHostIcon } from '../host-icon.js';
import { claimMiddleClick } from '../keep-focus.js';
import { requestCloseTabs } from '../../session-actions.js';
import type { HostSessions } from '../../sidebar-sessions.js';
import { hostDetailLines } from './host-details.js';
import { NewOnHost } from './NewOnHost.js';
import { onShiftEnter } from './open-host.js';
import { RexHostMark, RexHostNotes, rexListingStale } from './RexHostMark.js';
import type { HostActivation } from './row-clicks.js';
import {
  RowAction,
  RowChevron,
  RowFillingDetail,
  revealRowActionsSx,
  rowDetailSx,
  rowNoteTextSx,
} from './session-row-parts.js';
import {
  TREE_BASE_INSET,
  TREE_CHEVRON_SLOT,
  TREE_ROW_END,
  indentPx,
  treeLabelSx,
  treeRowSx,
} from './tree-row-style.js';
import type { LiveCounts } from './useLiveHostCounts.js';
import { WslRunAction } from './WslRunAction.js';

/** How far the button or mark at the row's end reaches past the padding of other rows. */
const ROW_END_REACH = 3;

export interface HostRowProps {
  row: VisibleNode;
  host: ManagedHost;
  live?: LiveCounts;
  focused: boolean;
  /** Part of the multi-selection that bulk actions apply to. */
  selected?: boolean;
  /** The row the search box's Enter would connect. */
  match?: boolean;
  /** Its open-sessions menu is showing. */
  sessionsOpen?: boolean;
  /** Click or Enter: jump to one of the host's sessions, or open a new one. */
  onActivate: (host: ManagedHost, anchor: HTMLElement | undefined, gesture: HostActivation) => void;
  onMenu: (host: ManagedHost, anchor: HTMLElement, position?: { top: number; left: number }) => void;
  onMove: (row: VisibleNode, delta: -1 | 1) => void;
  reorderEnabled: boolean;
  /** Side the hover card opens on, toward the panes. */
  hoverPlacement: 'left' | 'right';
  registerRef: (element: HTMLElement | null) => void;
  draggable?: boolean;
  onDragStart?: (event: DragEvent<HTMLElement>, row: VisibleNode) => void;
  onDragEnd?: () => void;
  dragging?: boolean;
  dropEdge?: 'before' | 'after';
  /** Listed outside the folder tree: no indent of its own, no guides. */
  flat?: boolean;
  /** Said quietly at the row's end, such as the folder a host of a flat list is in. */
  detail?: string;
  /** What runs on the host: the rows listed beneath it, and how its Rex server stands. */
  sessions?: HostSessions;
  /** Fold or unfold what the host lists beneath it. */
  onToggleSessions?: (row: VisibleNode) => void;
}

/**
 * One line per host. An expanded SSH host shows its address in the space
 * left by the name. The hover card holds the full connection details.
 *
 * Memoized, and every callback takes the row or host it acts on, so the tree
 * can pass the same functions to every row and an unrelated update (a tab
 * connecting, the focus moving) re-renders only the rows it touches.
 */
export const HostRow = memo(function HostRow({
  row,
  host,
  live,
  focused,
  selected = false,
  match,
  sessionsOpen,
  onActivate,
  onMenu,
  onMove,
  reorderEnabled,
  hoverPlacement,
  registerRef,
  draggable,
  onDragStart,
  onDragEnd,
  dragging,
  dropEdge,
  flat = false,
  detail,
  sessions,
  onToggleSessions,
}: HostRowProps) {
  const depth = flat ? 0 : row.depth;
  const title = managedHostDisplayName(host);
  const address = managedHostAddress(host);
  const color = host.entry.metadata?.color;
  const Icon = managedHostIcon(host);
  // Saved jump hosts read by name in the hover card.
  const { data: savedData } = useSavedHostProfiles();
  // A distribution has no login: what its row says is whether it runs.
  const wslName = host.kind === 'wsl' ? host.entry.name.toLowerCase() : undefined;
  const distribution = useWslStore((state) =>
    wslName === undefined
      ? undefined
      : state.distributions.find((candidate) => candidate.name.toLowerCase() === wslName),
  );
  const stopped = host.kind === 'wsl' && !distribution?.running;
  const wslState = distribution && wslStateLabel(distribution);
  const details = wslState ? [wslState] : hostDetailLines(host, savedData?.profiles);
  const connected = host.kind === 'wsl' ? 0 : (live?.connected ?? 0);
  const connectedId = useId();
  const connecting = host.kind === 'wsl' ? 0 : (live?.connecting ?? 0);
  // What a stopped distribution kept is gone: only one that runs says something of its servers.
  const rex = stopped ? undefined : sessions?.rex;
  // Folds only what is listed beneath it: a host nothing runs on has no chevron.
  const foldable = row.expanded !== undefined && !!onToggleSessions;
  const openTabs = sessions?.tabIds.length ?? 0;
  // Where the row has nothing else to say there: why its sessions are not read, and how old they are.
  const notedRex = !detail && rexListingStale(rex) ? rex : undefined;
  const showAddress =
    row.expanded &&
    !detail &&
    !notedRex &&
    title !== address &&
    (host.kind === 'ssh' || (host.kind === 'profile' && host.entry.kind === 'ssh'));
  const folderPath = folderSegments(host.entry.metadata?.group);
  const hoverCard = (
    <Stack spacing={0.25} sx={{ py: 0.25 }}>
      {folderPath.length > 0 && (
        <Box sx={{ opacity: 0.6, fontSize: 11 }}>{folderPath.join(' / ')}</Box>
      )}
      <Box sx={{ fontWeight: 600 }}>{title}</Box>
      {address !== title && <Box sx={{ opacity: 0.7 }}>{address}</Box>}
      {details.length > 0 && (
        <Stack spacing={0.25} sx={{ pt: 0.5, opacity: 0.7 }}>
          {details.map((line) => (
            <Box key={line}>{line}</Box>
          ))}
        </Stack>
      )}
    </Stack>
  );

  return (
    <Tooltip
      placement={hoverPlacement}
      enterDelay={400}
      enterNextDelay={200}
      disableInteractive
      // The sessions menu opens on the same side and the card would cover it.
      title={sessionsOpen ? '' : hoverCard}
    >
      <ListItemButton
        component="li"
        role="treeitem"
        dense
        ref={registerRef}
        data-node-key={row.key}
        aria-label={title}
        aria-describedby={connected > 0 ? connectedId : undefined}
        aria-level={row.level}
        aria-setsize={row.setSize}
        aria-posinset={row.posInSet}
        aria-selected={selected}
        aria-expanded={foldable ? row.expanded : undefined}
        selected={selected}
        tabIndex={focused ? 0 : -1}
        aria-keyshortcuts={
          reorderEnabled ? 'Shift+Space Alt+ArrowUp Alt+ArrowDown' : 'Shift+Space'
        }
        draggable={draggable}
        onDragStart={onDragStart ? (event) => onDragStart(event, row) : undefined}
        onDragEnd={onDragEnd}
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        onClick={(event) =>
          onActivate(host, event.currentTarget, {
            newSession: event.shiftKey,
            repeat: event.detail > 1,
            clicks: event.detail,
            toggleSelection: event.ctrlKey || event.metaKey,
            extendSelection: event.shiftKey,
          })
        }
        onMouseDown={claimMiddleClick}
        onMouseUp={claimMiddleClick}
        onAuxClick={(event) => {
          if (event.button !== 1) return;
          event.preventDefault();
          onActivate(host, event.currentTarget, { newSession: true, repeat: false });
        }}
        onKeyUp={(event) => {
          // Shift+Space toggles the selection (Ctrl+Space opens the saved
          // command menu). The row's own Space click is synthesized without
          // modifiers and would connect, so claim the key before it fires.
          if (event.key !== ' ' || !event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
            return;
          }
          event.preventDefault();
          onActivate(host, event.currentTarget, {
            newSession: false,
            repeat: false,
            toggleSelection: true,
          });
        }}
        onKeyDown={(event) => {
          onShiftEnter(event, (gesture) => onActivate(host, event.currentTarget, gesture));
          if (!reorderEnabled || !event.altKey) return;
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          event.stopPropagation();
          onMove(row, event.key === 'ArrowUp' ? -1 : 1);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          // The panel offers its own menu on empty space; this row has one.
          event.stopPropagation();
          onMenu(host, event.currentTarget, { top: event.clientY, left: event.clientX });
        }}
        sx={[
          treeRowSx(depth, flat ? undefined : row.railColor),
          {
            gap: 0.75,
            pr: `${TREE_ROW_END - ROW_END_REACH}px`,
            opacity: dragging ? 0.45 : 1,
            cursor: draggable ? 'grab' : 'pointer',
            ...((match || sessionsOpen) && { bgcolor: 'action.selected' }),
            '&:hover .host-row-menu, & .host-row-menu:focus-visible': {
              opacity: 1,
              width: 'auto',
              p: 0.125,
              ml: 0,
            },
            ...revealRowActionsSx,
            ...(dropEdge && {
              [`&::${dropEdge === 'before' ? 'before' : 'after'}`]: {
                content: '""',
                position: 'absolute',
                left: indentPx(depth),
                right: TREE_BASE_INSET,
                [dropEdge === 'before' ? 'top' : 'bottom']: -1,
                height: 2,
                borderRadius: 2,
                bgcolor: 'primary.main',
                zIndex: 2,
              },
            }),
          },
        ]}
      >
        {foldable ? (
          <RowChevron
            open={row.expanded ?? false}
            label={row.expanded ? `Hide what runs on ${title}` : `Show what runs on ${title}`}
            onToggle={() => onToggleSessions(row)}
          />
        ) : null}
        <Box
          sx={{
            position: 'relative',
            display: 'flex',
            flexShrink: 0,
            // The chevron and the row's gap take the slot a host without one leaves empty.
            ml: foldable ? 0 : `${TREE_CHEVRON_SLOT}px`,
          }}
        >
          <Icon sx={{ fontSize: 16, color: color ?? 'text.secondary' }} />
          {connected > 0 ? <span id={connectedId} hidden>Connected</span> : null}
          {(connected > 0 || distribution?.running) && (
            <Box
              aria-hidden
              sx={{
                position: 'absolute',
                right: -3,
                bottom: -2,
                width: 7,
                height: 7,
                borderRadius: '50%',
                bgcolor: 'success.main',
                boxShadow: (theme) => `0 0 0 2px ${theme.palette.sidebar}`,
              }}
            />
          )}
        </Box>
        {/*
          Beside a detail the name keeps its width: the detail gives way first.
          The notes on its Rex server only take the room the name leaves.
        */}
        <Box sx={{ flex: notedRex || showAddress ? '0 1 auto' : detail ? '1 1 auto' : 1, minWidth: 0 }}>
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', minWidth: 0 }}>
            <Box component="span" sx={{ ...treeLabelSx, minWidth: 0 }}>
              {title}
            </Box>
            {!row.expanded && (connected > 0 || connecting > 0) && (
              <Typography component="span" sx={{ ...rowNoteTextSx, flexShrink: 0 }}>
                {connected ? `${connected} open` : 'Connecting…'}
              </Typography>
            )}
          </Stack>
        </Box>
        {detail ? (
          <Box component="span" sx={rowDetailSx}>
            {detail}
          </Box>
        ) : showAddress ? (
          <RowFillingDetail>{address}</RowFillingDetail>
        ) : notedRex ? (
          <RexHostNotes rex={notedRex} />
        ) : null}
        {match ? (
          <Typography
            component="span"
            aria-hidden
            sx={{ fontSize: 11, flexShrink: 0, color: 'text.secondary' }}
          >
            ⏎
          </Typography>
        ) : null}
        {rex || openTabs > 0 ? (
          <NewOnHost
            plainLabel={host.kind === 'wsl' ? 'New terminal' : 'New session'}
            onNew={() => onActivate(host, undefined, { newSession: true, repeat: false })}
            onPlain={() => onActivate(host, undefined, { newSession: true, repeat: false, plain: true })}
            hostKey={managedHostKey(host)}
          />
        ) : null}
        {openTabs > 0 ? (
          <RowAction
            label={
              rex
                ? `Close ${openTabs === 1 ? 'its tab' : `its ${openTabs} tabs`}. ${keptServersLabel(rex.record)} sessions keep running.`
                : `Close ${openTabs === 1 ? 'its tab' : `its ${openTabs} tabs`}`
            }
            onClick={() => void requestCloseTabs(sessions!.tabIds)}
          >
            <CloseIcon sx={{ fontSize: 15 }} />
          </RowAction>
        ) : null}
        {host.kind === 'wsl' && distribution ? <WslRunAction distribution={distribution} /> : null}
        <IconButton
          className="host-row-menu"
          size="small"
          tabIndex={-1}
          aria-label={`Options for ${title}`}
          // Until the row is hovered it takes no width (nor the row's gap), which
          // goes to the name. Collapsed rather than hidden, so it stays a valid
          // anchor for the menu it opens.
          sx={{
            flexShrink: 0,
            overflow: 'hidden',
            p: { xs: 0.125, md: 0 },
            width: { md: 0 },
            ml: { md: -0.75 },
            opacity: { xs: 1, md: 0 },
            transition: 'opacity 120ms ease',
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onMenu(host, event.currentTarget);
          }}
        >
          <MoreVertIcon sx={{ fontSize: 15 }} />
        </IconButton>
        {/* The buttons unfold ahead of the marks, which stay where the pointer went for them. */}
        {stopped ? null : <EnvironmentBadges hostKey={managedHostKey(host)} />}
        {rex ? <RexHostMark rex={rex} terse={!!notedRex} endInset={ROW_END_REACH} /> : null}
      </ListItemButton>
    </Tooltip>
  );
});
