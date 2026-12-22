import { memo, type DragEvent, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import { alpha } from '@mui/material/styles';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import type { VisibleNode } from '../../host-tree.js';
import { keptServersLabel } from '../../rex-sessions.js';
import { loadTerminalViewImpl } from '../../lazy-features.js';
import { useWslHostState } from '../../local-shell-launchers.js';
import { managedHostAddress, managedHostDisplayName, type ManagedHost } from '../../managed-hosts.js';
import { requestCloseTabs } from '../../session-actions.js';
import type { HostSessions, RexListing } from '../../sidebar-sessions.js';
import type { SidebarOpenGesture } from '../../state/prefs.js';
import { EnvironmentBadges } from '../environments/EnvironmentBadges.js';
import { managedHostIcon } from '../host-icon.js';
import { HostName } from '../HostName.js';
import { claimMiddleClick } from '../keep-focus.js';
import { NewOnHost } from '../sidebar/NewOnHost.js';
import { NEW_PLAIN_SESSION, NEW_SESSION, onShiftEnter, type OpenGesture } from '../sidebar/open-host.js';
import { RexHostMark, RexHostNotes, rexListingStale } from '../sidebar/RexHostMark.js';
import { clickOpensRow, type HostActivation } from '../sidebar/row-clicks.js';
import { RowAction, revealRowActionsSx } from '../sidebar/session-row-parts.js';
import { SessionRows, type SessionRowHandlers } from '../sidebar/SidebarPinnedRows.js';
import type { LiveCounts } from '../sidebar/useLiveHostCounts.js';

export const HOST_CARD_HEIGHT = 52;

/** What a card lists of its host beneath the host's own line. */
export interface CardRunning {
  /** The key of the host's row, which its sessions are kept under. */
  hostKey?: string;
  /** What runs on the host: the sessions Rex or tmux keeps, and the tabs of this window open to it. */
  sessions?: HostSessions;
  /** Its rows as they show, the terminals of an unfolded session among them. */
  rows: readonly VisibleNode[];
  openGesture: SidebarOpenGesture;
  handlers: SessionRowHandlers;
}

const NO_ROWS: readonly VisibleNode[] = [];

/**
 * The frame of a card: one host, and beneath its line what runs on it. A card
 * that lists nothing is as tall as its line, so the grid stays even where
 * nothing runs.
 */
function CardShell({
  hostKey,
  selected = false,
  dragging = false,
  children,
}: {
  /** Marks the card as a saved host's, which can be dragged and walked to with the arrow keys. */
  hostKey?: string;
  selected?: boolean;
  dragging?: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      data-host-key={hostKey}
      sx={(theme) => ({
        minWidth: 0,
        alignSelf: 'start',
        borderRadius: '8px',
        border: '1px solid',
        borderColor: selected ? 'primary.main' : 'divider',
        bgcolor: selected ? alpha(theme.palette.primary.main, 0.1) : 'background.paper',
        opacity: dragging ? 0.4 : 1,
        contentVisibility: 'auto',
        // What is inside the border: a card that was never on screen is as tall as the others.
        containIntrinsicSize: `auto ${HOST_CARD_HEIGHT - 2}px`,
        transition: 'border-color 120ms ease, background-color 120ms ease, opacity 120ms ease',
        '&:hover': { borderColor: selected ? 'primary.main' : alpha(theme.palette.primary.main, 0.6) },
        '&:has(> .host-card-head.Mui-focusVisible)': {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: 1,
        },
      })}
    >
      {children}
    </Box>
  );
}

/** The line of a card that is its host: the frame's border takes two pixels of the card's height. */
const cardHeadSx = [
  {
    width: '100%',
    minWidth: 0,
    height: HOST_CARD_HEIGHT - 2,
    px: 1.25,
    gap: 1.25,
    justifyContent: 'flex-start',
    textAlign: 'left',
    borderRadius: '7px',
    cursor: 'pointer',
    userSelect: 'none',
    '&:hover .host-card-menu, & .host-card-menu:focus-visible': { opacity: 1 },
  },
  revealRowActionsSx,
] as const;

/**
 * What ends a card's line: what it offers while hovered, its badges, and its
 * menu. They keep the gap of the sidebar's rows, which an action that is
 * folded away takes back. Unfolding ahead of the badges, the actions do not
 * push them away from the pointer.
 */
function CardEnd({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0, gap: 0.75 }}>{children}</Box>;
}

const cardMenuSx = { flexShrink: 0, p: 0.25, mr: -0.5, opacity: 0, transition: 'opacity 120ms ease' } as const;

function CardIcon({ live, children }: { live?: 'connected' | 'connecting'; children: ReactNode }) {
  return (
    <Box
      sx={{
        position: 'relative',
        width: 30,
        height: 30,
        flexShrink: 0,
        display: 'grid',
        placeItems: 'center',
        borderRadius: '7px',
        bgcolor: 'action.hover',
      }}
    >
      {children}
      {live ? (
        <Box
          sx={(theme) => ({
            position: 'absolute',
            right: -2,
            bottom: -2,
            width: 8,
            height: 8,
            borderRadius: '50%',
            bgcolor: live === 'connected' ? 'success.main' : 'warning.main',
            boxShadow: `0 0 0 2px ${theme.palette.background.paper}`,
          })}
        />
      ) : null}
    </Box>
  );
}

/**
 * Where a host lives, and after it what its Rex server has to say: that the
 * sessions listed are what was last read, and the way out of that. The
 * address keeps its room; a narrow line drops how old the listing is, then
 * that it is, and keeps the way out.
 */
export function RunningLine({
  text,
  rex,
  children,
}: {
  text: string;
  rex?: RexListing;
  /** Said ahead of the Rex server's mark, such as the way to save the host. */
  children?: ReactNode;
}) {
  const stale = rexListingStale(rex) ? rex : undefined;
  return (
    <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
      <Box
        component="span"
        sx={{
          flex: stale ? '0 1 auto' : 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {text}
      </Box>
      {stale ? <RexHostNotes rex={stale} /> : null}
      {children}
      {rex ? <RexHostMark rex={rex} terse={!!stale} /> : null}
    </Box>
  );
}

function CardText({
  title,
  subtitle,
  count = 0,
  rex,
  note,
}: {
  title: string;
  subtitle: string;
  count?: number;
  rex?: RexListing;
  /** See `RunningLine`. */
  note?: ReactNode;
}) {
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0, height: 20 }}>
        <HostName
          name={title}
          sx={{ fontSize: 13, fontWeight: 500, letterSpacing: -0.1, color: 'text.primary' }}
        />
        {count > 1 ? (
          <Box component="span" sx={{ fontSize: 10, flexShrink: 0, color: 'success.main' }}>
            ×{count}
          </Box>
        ) : null}
      </Box>
      <Box
        sx={{
          height: 18,
          fontSize: 11.5,
          lineHeight: '18px',
          letterSpacing: -0.1,
          color: 'text.secondary',
        }}
      >
        <RunningLine text={subtitle} rex={rex}>
          {note}
        </RunningLine>
      </Box>
    </Box>
  );
}

/** What a host's line offers of what runs on it, ahead of the line's own menu. */
export function RunningActions({
  running,
  plainLabel,
  onNew,
  onPlain,
}: {
  running: CardRunning | undefined;
  plainLabel: string;
  /** One more terminal of the kind new terminals are set to be. */
  onNew: () => void;
  /** An ordinary one, whatever new terminals are set to be. */
  onPlain: () => void;
}) {
  const sessions = running?.sessions;
  const rex = sessions?.rex;
  const openTabs = sessions?.tabIds.length ?? 0;
  if (!running?.hostKey || (!rex && openTabs === 0)) return null;
  return (
    <>
      <NewOnHost plainLabel={plainLabel} onNew={onNew} onPlain={onPlain} hostKey={running.hostKey} />
      {openTabs > 0 ? (
        <RowAction
          label={`Close ${openTabs === 1 ? 'its tab' : `its ${openTabs} tabs`}${rex ? `. ${keptServersLabel(rex.record)} sessions keep running.` : ''}`}
          onClick={() => void requestCloseTabs(sessions!.tabIds)}
        >
          <CloseIcon sx={{ fontSize: 15 }} />
        </RowAction>
      ) : null}
    </>
  );
}

/** The rows of a card, their names in the column of the card's own. */
function CardRows({ running }: { running: CardRunning | undefined }) {
  const rows = running?.rows ?? NO_ROWS;
  if (!running || rows.length === 0) return null;
  return (
    <List
      dense
      disablePadding
      data-running-rows
      aria-label="What runs on it"
      sx={{ pl: 0.25, pr: 0.5, pt: 0.25, pb: 0.5, borderTop: 1, borderColor: 'divider' }}
    >
      <SessionRows rows={rows} openGesture={running.openGesture} handlers={running.handlers} />
    </List>
  );
}

export interface HostCardProps {
  hostKey: string;
  host: ManagedHost;
  live?: LiveCounts;
  selected: boolean;
  /** The roving tab stop of the list. */
  focused: boolean;
  dragging: boolean;
  onActivate: (host: ManagedHost, anchor: HTMLElement | undefined, gesture: HostActivation) => void;
  onMenu: (host: ManagedHost, anchor: HTMLElement, position?: { top: number; left: number }) => void;
  onDragStart: (event: DragEvent<HTMLElement>, hostKey: string) => void;
  onDragEnd: () => void;
  registerRef: (element: HTMLElement | null) => void;
  /** What runs on the host, listed beneath its line. */
  running?: CardRunning;
}

/**
 * One host as a card: what it is, what it is called and where it lives, and
 * beneath that what runs on it, as the sidebar lists it. A click follows the
 * sidebar's rules — it connects, or selects where hosts open on a
 * double-click — and the card can be dragged to another folder, to the
 * sidebar, or onto a pane.
 *
 * Memoized, and every callback takes the host it acts on, so the list hands
 * the same functions to every card.
 */
export const HostCard = memo(function HostCard({
  hostKey,
  host,
  live,
  selected,
  focused,
  dragging,
  onActivate,
  onMenu,
  onDragStart,
  onDragEnd,
  registerRef,
  running,
}: HostCardProps) {
  const title = managedHostDisplayName(host);
  // A distribution has no address: its card says whether it runs.
  const address = useWslHostState(host) ?? managedHostAddress(host);
  const color = host.entry.metadata?.color;
  const Icon = managedHostIcon(host);
  const connected = live?.connected ?? 0;
  const connecting = live?.connecting ?? 0;

  return (
    <CardShell hostKey={hostKey} selected={selected} dragging={dragging}>
      <ButtonBase
        component="div"
        className="host-card-head"
        ref={registerRef}
        aria-label={title}
        aria-pressed={selected}
        tabIndex={focused ? 0 : -1}
        draggable
        onDragStart={(event: DragEvent<HTMLElement>) => onDragStart(event, hostKey)}
        onDragEnd={onDragEnd}
        onClick={(event) =>
          onActivate(host, event.currentTarget, {
            newSession: event.shiftKey && event.detail === 0,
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
        onKeyDown={(event) => onShiftEnter(event, (gesture) => onActivate(host, event.currentTarget, gesture))}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu(host, event.currentTarget, { top: event.clientY, left: event.clientX });
        }}
        sx={cardHeadSx}
      >
        <CardIcon live={connected > 0 ? 'connected' : connecting > 0 ? 'connecting' : undefined}>
          {selected ? (
            <CheckIcon sx={{ fontSize: 17, color: 'primary.main' }} />
          ) : (
            <Icon sx={{ fontSize: 17, color: color ?? 'text.secondary' }} />
          )}
        </CardIcon>
        <CardText title={title} subtitle={address} count={connected} rex={running?.sessions?.rex} />
        <CardEnd>
          <RunningActions
            running={running}
            plainLabel="New session"
            onNew={() => onActivate(host, undefined, { newSession: true, repeat: false })}
            onPlain={() => onActivate(host, undefined, { newSession: true, repeat: false, plain: true })}
          />
          <EnvironmentBadges hostKey={hostKey} />
          <IconButton
            className="host-card-menu"
            size="small"
            tabIndex={-1}
            aria-label={`Options for ${title}`}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onMenu(host, event.currentTarget);
            }}
            sx={cardMenuSx}
          >
            <MoreVertIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </CardEnd>
      </ButtonBase>
      <CardRows running={running} />
    </CardShell>
  );
});

/** What is listed like a host without being a saved one: see `RunCard`. */
export interface RunItemProps {
  /** The key its badges are read under. */
  environmentKey: string;
  title: string;
  subtitle: string;
  icon: ReactNode;
  /** What an ordinary tab to it is called. */
  plainLabel: string;
  /** The clicks of a saved host, but for those that select. */
  onActivate: (anchor: HTMLElement | undefined, gesture: OpenGesture) => void;
  onMenu: (position: { top: number; left: number }) => void;
  running: CardRunning;
  /** Said after where it lives, ahead of the Rex server's mark, such as the way to save it. */
  note?: ReactNode;
}

/** The clicks and keys of such a card or row. `wide` is a row with no room beside it to list sessions in. */
export function runItemGestures(
  { openGesture }: CardRunning,
  onActivate: RunItemProps['onActivate'],
  wide = false,
): Pick<HTMLAttributes<HTMLElement>, 'onClick' | 'onMouseDown' | 'onMouseUp' | 'onAuxClick' | 'onKeyDown'> {
  return {
    onClick: (event) => {
      if (!clickOpensRow(event.detail, openGesture)) return;
      const box = event.currentTarget.getBoundingClientRect();
      // From the keyboard there is no pointer.
      const pointer = event.detail > 0 ? { top: event.clientY, left: event.clientX } : { top: box.bottom, left: box.left };
      onActivate(event.currentTarget, {
        newSession: false,
        repeat: openGesture === 'click' && event.detail > 1,
        ...(wide ? { position: pointer } : {}),
      });
    },
    onMouseDown: claimMiddleClick,
    onMouseUp: claimMiddleClick,
    onAuxClick: (event) => {
      if (event.button === 1) onActivate(event.currentTarget, NEW_SESSION);
    },
    onKeyDown: (event) => onShiftEnter(event, (gesture) => onActivate(event.currentTarget, gesture)),
  };
}

/**
 * A card for what is no saved host but has things running all the same: this
 * computer, and a Rex host that was only typed. It opens and lists like a
 * host's card; it is not selected, dragged or filed.
 */
export const RunCard = memo(function RunCard({
  environmentKey,
  title,
  subtitle,
  icon,
  plainLabel,
  onActivate,
  onMenu,
  running,
  note,
}: RunItemProps) {
  const liveTabs = running.sessions?.liveTabs ?? 0;
  return (
    <CardShell>
      <ButtonBase
        component="div"
        className="host-card-head"
        data-run-head
        aria-label={title}
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        {...runItemGestures(running, onActivate)}
        onContextMenu={(event: MouseEvent) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu({ top: event.clientY, left: event.clientX });
        }}
        sx={cardHeadSx}
      >
        <CardIcon live={liveTabs > 0 ? 'connected' : undefined}>{icon}</CardIcon>
        <CardText title={title} subtitle={subtitle} rex={running.sessions?.rex} note={note} />
        <CardEnd>
          <RunningActions
            running={running}
            plainLabel={plainLabel}
            onNew={() => onActivate(undefined, NEW_SESSION)}
            onPlain={() => onActivate(undefined, NEW_PLAIN_SESSION)}
          />
          <EnvironmentBadges hostKey={environmentKey} />
          <IconButton
            className="host-card-menu"
            size="small"
            tabIndex={-1}
            aria-label={`Options for ${title}`}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              const box = event.currentTarget.getBoundingClientRect();
              onMenu({ top: box.bottom, left: box.left });
            }}
            sx={cardMenuSx}
          >
            <MoreVertIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </CardEnd>
      </ButtonBase>
      <CardRows running={running} />
    </CardShell>
  );
});
