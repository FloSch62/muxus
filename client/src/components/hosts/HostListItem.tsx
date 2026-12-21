import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { managedHostAddress, managedHostDisplayName } from '../../managed-hosts.js';
import type { HostsTabView } from '../../state/prefs.js';
import { HOST_CARD_HEIGHT, HostCard, type HostCardProps } from './HostCard.js';
import {
  HostTableRow,
  TABLE_COLUMNS,
  TABLE_ROW_HEIGHT,
  lastUsedLabel,
  type HostTableRowProps,
} from './HostTable.js';
import { HOST_KIND_LABELS } from '../../hosts-table.js';

/** How far beyond the visible part of the list hosts are drawn ahead of the scrolling. */
const AHEAD = '600px 0px';

/** Calls `onNear` once, when the element comes near the visible part of the list. */
export type WatchNear = (element: Element, onNear: () => void) => () => void;

/** One observer for all hosts of a list. */
export function useWatchNear(scrollRef: RefObject<HTMLElement | null>): WatchNear {
  const observer = useRef<IntersectionObserver | undefined>(undefined);
  const waiting = useRef(new Map<Element, () => void>());
  useEffect(
    () => () => {
      observer.current?.disconnect();
      observer.current = undefined;
    },
    [],
  );
  return useCallback(
    (element, onNear) => {
      observer.current ??= new IntersectionObserver(
        (entries) => {
          for (const entry of entries) if (entry.isIntersecting) waiting.current.get(entry.target)?.();
        },
        { root: scrollRef.current, rootMargin: AHEAD },
      );
      const watching = observer.current;
      waiting.current.set(element, onNear);
      watching.observe(element);
      return () => {
        waiting.current.delete(element);
        watching.unobserve(element);
      };
    },
    [scrollRef],
  );
}

/** How many hosts from the top can be on screen before anything was scrolled. */
export function firstScreenful(mode: HostsTabView): number {
  return mode === 'table'
    ? Math.ceil(window.innerHeight / TABLE_ROW_HEIGHT)
    : Math.ceil(window.innerHeight / (HOST_CARD_HEIGHT + 8)) * Math.ceil(window.innerWidth / 220);
}

interface Placement {
  /** Drawn from the start: on the first screenful of the list. */
  first: boolean;
  watchNear: WatchNear;
}

/**
 * A host far outside the visible part of the list costs as much to draw as one
 * inside it, and with a few thousand of them opening the tab took seconds. Until
 * a host comes near, an outline takes its place: a box of the same size with the
 * same names, so that scrolling, drops, the arrow keys and assistive technology
 * find every host where it is.
 */
function useDrawn(
  { hostKey, host, focused, running }: Pick<HostCardProps, 'hostKey' | 'host' | 'focused' | 'running'>,
  { first, watchNear }: Placement,
) {
  // The tab stop has to be the real thing, or its focus would be lost with the
  // outline. What runs on a host makes it taller, and a distribution's line
  // follows its state: both are few, and drawn at once.
  const now = first || focused || host.kind === 'wsl' || (running?.rows.length ?? 0) > 0;
  const [drawn, setDrawn] = useState(now);
  // Once drawn it stays, so a menu keeps the element it hangs on.
  if (now && !drawn) setDrawn(true);
  const outline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (drawn || !outline.current) return undefined;
    return watchNear(outline.current, () => setDrawn(true));
  }, [drawn, watchNear, hostKey]);
  return { drawn: drawn || now, outline };
}

function Outline({
  outline,
  className,
  label,
  item: { hostKey, host, selected, onActivate, onMenu, registerRef },
  children,
}: {
  outline: RefObject<HTMLDivElement | null>;
  className: string;
  label: string;
  item: HostCardProps;
  children: ReactNode;
}) {
  return (
    <div ref={outline} data-host-key={hostKey} className={className}>
      {/* The element a card's ButtonBase renders. The keys belong to the list, and focusing it draws the card. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events */}
      <div
        ref={registerRef}
        data-host-outline
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="button"
        aria-label={label}
        aria-pressed={selected}
        tabIndex={-1}
        onClick={(event) =>
          onActivate(host, event.currentTarget, {
            newSession: event.shiftKey && event.detail === 0,
            repeat: event.detail > 1,
            clicks: event.detail,
            toggleSelection: event.ctrlKey || event.metaKey,
            extendSelection: event.shiftKey,
          })
        }
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu(host, event.currentTarget, { top: event.clientY, left: event.clientX });
        }}
      >
        {children}
      </div>
    </div>
  );
}

export const HostCardItem = memo(function HostCardItem({
  first,
  watchNear,
  ...card
}: HostCardProps & Placement) {
  const { drawn, outline } = useDrawn(card, { first, watchNear });
  if (drawn) return <HostCard {...card} />;
  const title = managedHostDisplayName(card.host);
  return (
    <Outline outline={outline} className="host-card-outline" label={title} item={card}>
      <span>{title}</span>
      <span>{managedHostAddress(card.host)}</span>
    </Outline>
  );
});

export const HostTableItem = memo(function HostTableItem({
  first,
  watchNear,
  ...item
}: HostTableRowProps & Placement) {
  const { drawn, outline } = useDrawn(item, { first, watchNear });
  if (drawn) return <HostTableRow {...item} />;
  const { row } = item;
  return (
    <Outline outline={outline} className="host-row-outline" label={row.name} item={item}>
      <span>{row.name}</span>
      <span>{row.address}</span>
      <span>{row.folder}</span>
      <span>{row.via}</span>
      <span>{HOST_KIND_LABELS[row.kind]}</span>
      <span>{lastUsedLabel(row, item.live, item.now)}</span>
    </Outline>
  );
});

const clipped = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

/** For the element around the hosts: one set of rules for every outline. */
export const outlinesSx = {
  '& .host-card-outline': {
    minWidth: 0,
    height: HOST_CARD_HEIGHT,
    boxSizing: 'border-box',
    borderRadius: '8px',
    border: '1px solid',
    borderColor: 'divider',
    bgcolor: 'background.paper',
    contentVisibility: 'auto',
    containIntrinsicSize: `auto ${HOST_CARD_HEIGHT - 2}px`,
    '& > div': {
      height: HOST_CARD_HEIGHT - 2,
      boxSizing: 'border-box',
      pt: '6px',
      // Where the name stands beside a card's icon.
      pl: '50px',
      pr: 1.25,
      cursor: 'pointer',
      userSelect: 'none',
    },
    '& span': { ...clipped, display: 'block', letterSpacing: -0.1 },
    '& span:first-of-type': { height: 20, lineHeight: '20px', fontSize: 13, fontWeight: 500 },
    '& span:last-of-type': { height: 18, lineHeight: '18px', fontSize: 11.5, color: 'text.secondary' },
  },
  '& .host-row-outline': {
    height: TABLE_ROW_HEIGHT,
    contentVisibility: 'auto',
    containIntrinsicSize: `auto ${TABLE_ROW_HEIGHT}px`,
    '& > div': {
      display: 'grid',
      gridTemplateColumns: TABLE_COLUMNS,
      alignItems: 'center',
      boxSizing: 'border-box',
      height: TABLE_ROW_HEIGHT,
      borderBottom: '1px solid',
      borderColor: 'divider',
      cursor: 'pointer',
      userSelect: 'none',
    },
    '& span': { ...clipped, pr: 1.5, fontSize: 13, letterSpacing: -0.1, color: 'text.secondary' },
    // The name stands after the checkbox and the icon.
    '& span:first-of-type': { gridColumn: 2, pl: 3, fontWeight: 450, color: 'sidebarInk' },
  },
} as const;
