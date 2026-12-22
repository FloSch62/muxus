import {
  createContext,
  Fragment,
  useContext,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';
import type { SvgIconProps } from '@mui/material/SvgIcon';
import type { Theme } from '@mui/material/styles';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import { statusTextColor } from '../../theme.js';

export const MONO = { fontFamily: '"JetBrains Mono", monospace' } as const;

/** Indent of one tree level, in px. */
const LEVEL = 12;
const COMPACT = '@container workloads (max-width: 560px)';
const NARROW_PANE = '@container workloads (max-width: 300px)';
const WIDE = '@container workloads (min-width: 800px)';

/** Label and value pairs shown when the pointer rests on a line; empty values are left out. */
export type LineHint = readonly (readonly [label: string, value: string | number | undefined | null | false])[];

function HintCard({ title, hint }: { title: string; hint: LineHint }) {
  const rows = hint.filter((row): row is readonly [string, string | number] => row[1] !== undefined && row[1] !== null && row[1] !== false && row[1] !== '');
  return (
    <Box sx={{ py: 0.25 }}>
      <Box sx={{ fontWeight: 600, fontSize: 12, wordBreak: 'break-all', mb: rows.length ? 0.5 : 0 }}>{title}</Box>
      {rows.length ? (
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1, rowGap: 0.25 }}>
          {rows.map(([label, value], index) => (
            <Box key={index} sx={{ display: 'contents' }}>
              {label ? (
                <Box component="dt" sx={{ opacity: 0.7 }}>
                  {label}
                </Box>
              ) : null}
              <Box
                component="dd"
                sx={{ m: 0, ...MONO, fontSize: 11, wordBreak: 'break-all', ...(label ? {} : { gridColumn: '1 / -1' }) }}
              >
                {value}
              </Box>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}

type OpenLineMenu = (position: { top: number; left: number }) => void;

/** Where the `LineMenu` of a line leaves what opens it at the pointer. */
export const LineMenuContext = createContext<RefObject<OpenLineMenu | null> | null>(null);

/** A right-click anywhere on a line opens the "…" menu it has, if it has one. */
export function useLineContextMenu() {
  const openMenu = useRef<OpenLineMenu>(null);
  const onContextMenu = (event: MouseEvent) => {
    if (!openMenu.current) return;
    event.preventDefault();
    openMenu.current({ top: event.clientY, left: event.clientX });
  };
  return { openMenu, onContextMenu };
}

/**
 * One line of the panel's tree: chevron, icon, name with a dim detail, a
 * status column, and the line's own actions. Hosts, providers, groups and
 * items all use it, so every level reads the same way.
 */
export function TreeLine({
  depth,
  open,
  onToggle,
  icon,
  title,
  count,
  detail,
  status,
  ports,
  actions,
  onOpen,
  emphasis = false,
  hostHeading = false,
  dim = false,
  selected = false,
  label,
  hint,
}: {
  depth: number;
  /** undefined: a leaf, no chevron. */
  open?: boolean;
  onToggle?: () => void;
  icon?: ReactNode;
  title: ReactNode;
  count?: number;
  detail?: ReactNode;
  status?: ReactNode;
  ports?: ReactNode;
  actions?: ReactNode;
  /** Double-click or Enter: the line's main action. */
  onOpen?: () => void;
  emphasis?: boolean;
  hostHeading?: boolean;
  dim?: boolean;
  selected?: boolean;
  /** Accessible name when the title is not plain text. */
  label?: string;
  /** Details shown on hover, under the full name. Plain-text detail and status are shown by default. */
  hint?: LineHint;
}) {
  const descriptionId = useId();
  const { openMenu, onContextMenu } = useLineContextMenu();
  const expandable = open !== undefined;
  const stacked = !expandable && typeof status === 'string';
  const name = label ?? (typeof title === 'string' ? title : undefined);
  const hintRows: LineHint = hint ?? [
    ['', typeof detail === 'string' ? detail : undefined],
    ['', typeof status === 'string' ? status : undefined],
  ];
  // Without details of its own, a line explains itself only when its text is cut off.
  const [clipped, setClipped] = useState(false);
  const measure = (event: MouseEvent<HTMLElement>) => {
    if (hint) return;
    const spans = event.currentTarget.querySelectorAll<HTMLElement>('[data-clip]');
    setClipped([...spans].some((span) => span.scrollWidth > span.clientWidth));
  };
  return (
    <Box
      role="treeitem"
      aria-expanded={expandable ? open : undefined}
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      aria-describedby={count !== undefined || typeof status === 'string' ? descriptionId : undefined}
      aria-level={depth + 1}
      tabIndex={0}
      onClick={expandable ? onToggle : undefined}
      onDoubleClick={onOpen}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' && onOpen) {
          event.preventDefault();
          onOpen();
        } else if (expandable && (event.key === 'Enter' || event.key === ' ' ||
          (event.key === 'ArrowRight' && !open) || (event.key === 'ArrowLeft' && open))) {
          event.preventDefault();
          onToggle?.();
        }
      }}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.75,
        minHeight: depth === 0 ? 39 : 32,
        pl: `${3 + depth * LEVEL}px`,
        pr: 0.5,
        borderRadius: depth === 0 && !hostHeading ? 0 : 0.75,
        ...(depth === 0 && !hostHeading && { borderTop: 1, borderColor: 'divider', mt: 0.5 }),
        cursor: expandable ? 'pointer' : 'default',
        bgcolor: selected ? 'action.selected' : 'transparent',
        ...(hostHeading && { mt: 0.75, pr: 1.25, minHeight: 36, bgcolor: 'action.hover' }),
        [NARROW_PANE]: {
          pl: `${2 + depth * 5}px`, gap: 0.5, flexWrap: 'wrap',
          ...(!expandable && { '& .line-actions': { ml: 'auto', justifyContent: 'flex-end', width: '100%' } }),
        },
        ...(dim && { color: 'text.secondary' }),
        outline: 'none',
        '&:hover': { bgcolor: hostHeading ? 'action.selected' : 'action.hover' },
        '&:focus-visible': { boxShadow: (theme: Theme) => `inset 0 0 0 2px ${theme.palette.primary.main}` },
        '&:hover .line-actions, &:focus-within .line-actions': { opacity: 1 },
      }}
    >
      <Box sx={{
        width: 16, display: 'flex', flexShrink: 0, color: 'text.secondary',
        ...(!expandable && { [NARROW_PANE]: { display: 'none' } }),
      }}>
        {expandable ? (
          open ? (
            <ExpandMoreIcon sx={{ fontSize: 16 }} />
          ) : (
            <ChevronRightIcon sx={{ fontSize: 16 }} />
          )
        ) : null}
      </Box>
      {icon ? <Box sx={{ display: 'flex', flexShrink: 0 }}>{icon}</Box> : null}
      <Box sx={{
        flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', columnGap: 1,
        ...(stacked && { [COMPACT]: { flexDirection: 'column', alignItems: 'stretch', py: 0.625 } }),
        [NARROW_PANE]: { flexDirection: 'column', alignItems: 'stretch', py: 0.375 },
      }}>
        <Tooltip
          title={name && (hint || clipped) ? <HintCard title={name} hint={hintRows} /> : ''}
          placement="bottom-start"
          enterDelay={500}
          enterNextDelay={300}
          disableInteractive
          slotProps={{ tooltip: { sx: { maxWidth: 420 } } }}
        >
          <Box
            onMouseEnter={measure}
            sx={{
              flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 0.75,
              ...(ports !== undefined && { [WIDE]: { display: 'grid', gridTemplateColumns: '1fr 1fr' } }),
            }}
          >
            <Box
              component="span"
              data-clip
              sx={{
                fontSize: depth === 0 ? 13.5 : 13,
                fontWeight: emphasis ? 600 : 500,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                flexShrink: 1,
                minWidth: 0,
                ...(!expandable && { [COMPACT]: { whiteSpace: 'normal', overflowWrap: 'anywhere' } }),
              }}
            >
              {title}
            </Box>
            {count !== undefined && (
              <Box id={descriptionId} component="span" sx={{ fontSize: 11, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
                ({count})
              </Box>
            )}
            {detail ? (
              <Box
                component="span"
                data-clip
                sx={{
                  fontSize: 11,
                  color: 'text.secondary',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  flexShrink: 100,
                  minWidth: 0,
                  ...((depth === 0 || (stacked && typeof detail !== 'string')) && { [COMPACT]: { display: 'none' } }),
                  ...(expandable && { [NARROW_PANE]: { display: 'none' } }),
                }}
              >
                {detail}
              </Box>
            ) : null}
          </Box>
        </Tooltip>
        {status || ports ? (
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 0.75,
              fontSize: 11.5,
              color: 'text.secondary',
              flexShrink: 0,
              maxWidth: '46%',
              ...(stacked && { [COMPACT]: { maxWidth: '100%' } }),
              [NARROW_PANE]: { maxWidth: '100%' },
              ...(ports !== undefined && { [WIDE]: { width: '34cqw', '& > :first-child': { minWidth: '11cqw' } } }),
            }}
          >
            <Box
              id={count === undefined && typeof status === 'string' ? descriptionId : undefined}
              sx={{ maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {status}
            </Box>
            {ports}
          </Box>
        ) : null}
      </Box>
      {actions ? (
        <Box
          className="line-actions"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          sx={{ display: 'flex', flexShrink: 0, opacity: { xs: 1, md: 0.55 }, transition: 'opacity 120ms ease' }}
        >
          <LineMenuContext value={openMenu}>{actions}</LineMenuContext>
        </Box>
      ) : null}
    </Box>
  );
}

/** A row action: an icon button with its name as tooltip and accessible label. */
export function LineAction({
  label,
  Icon,
  onClick,
  disabled,
  color,
}: {
  label: string;
  Icon: ComponentType<SvgIconProps>;
  onClick: (event: MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  color?: string;
}) {
  return (
    <Tooltip title={label} disableInteractive>
      <span>
        <IconButton size="small" aria-label={label} disabled={disabled} onClick={onClick} sx={{ p: 0.5 }}>
          <Icon sx={{ fontSize: 16, ...(color ? { color } : {}) }} />
        </IconButton>
      </span>
    </Tooltip>
  );
}

export interface MenuEntry {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  divider?: boolean;
}

/** The "…" button with the rest of a line's actions. */
export function LineMenu({ label, entries }: { label: string; entries: readonly MenuEntry[] }) {
  const [menu, setMenu] = useState<{ anchor?: HTMLElement; position?: { top: number; left: number } } | null>(null);
  const empty = entries.length === 0;
  useImperativeHandle<OpenLineMenu | null, OpenLineMenu | null>(
    useContext(LineMenuContext),
    () => (empty ? null : (position) => setMenu({ position })),
    [empty],
  );
  if (empty) return null;
  return (
    <>
      <LineAction label={label} Icon={MoreHorizIcon} onClick={(event) => setMenu({ anchor: event.currentTarget })} />
      <Menu
        anchorEl={menu?.anchor}
        anchorReference={menu?.position ? 'anchorPosition' : 'anchorEl'}
        anchorPosition={menu?.position}
        open={!!menu}
        onClose={() => setMenu(null)}
        // Drawn elsewhere, it still belongs to the line, which would open it once more.
        onContextMenu={(event) => event.stopPropagation()}
      >
        {entries.flatMap((entry) => [
          <MenuItem
            key={entry.label}
            disabled={entry.disabled}
            onClick={() => {
              setMenu(null);
              entry.onClick();
            }}
            sx={entry.destructive ? { color: statusTextColor('error') } : undefined}
          >
            {entry.label}
          </MenuItem>,
          ...(entry.divider ? [<Divider key={`${entry.label}-divider`} />] : []),
        ])}
      </Menu>
    </>
  );
}

export type Health = 'up' | 'warn' | 'down' | 'off';

export function StatusDot({ health }: { health: Health }) {
  return (
    <Box
      aria-hidden
      sx={(theme) => ({
        width: 8,
        height: 8,
        borderRadius: '50%',
        flexShrink: 0,
        ...(health === 'off'
          ? { border: `1.5px solid ${theme.palette.text.disabled}` }
          : {
              bgcolor:
                health === 'up'
                  ? theme.palette.success.main
                  : health === 'warn'
                    ? theme.palette.warning.main
                    : theme.palette.error.main,
            }),
      })}
    />
  );
}

/** A service a host serves, opened in the browser through a forward when needed. */
export function PortChip({ label, title, onClick, disabled }: { label: string; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip title={title} disableInteractive>
      <span onDoubleClick={(event) => event.stopPropagation()}>
        <ButtonBase
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onClick();
          }}
          sx={{
            ...(disabled ? { opacity: 0.5 } : {}),
            height: 20,
            whiteSpace: 'nowrap',
            px: 0.75,
            gap: 0.5,
            borderRadius: 10,
            border: 1,
            borderColor: 'divider',
            fontSize: 11,
            ...MONO,
            color: 'text.secondary',
            '&:hover': { borderColor: 'primary.main', color: 'primary.main' },
          }}
        >
          {label}
          <OpenInNewOutlinedIcon sx={{ fontSize: 11 }} />
        </ButtonBase>
      </span>
    </Tooltip>
  );
}

/** Port chips under an item, indented to its title. */
export function ChipRow({ depth, children }: { depth: number; children: ReactNode }) {
  return (
    <Box
      sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, pl: `${3 + depth * LEVEL + 16 + 6 + 14}px`, pr: 1, pb: 0.75 }}
    >
      {children}
    </Box>
  );
}

/** A short note under an item, such as why a pod is not running. */
export function NoteLine({
  depth,
  tone = 'secondary',
  children,
}: {
  depth: number;
  tone?: 'secondary' | 'error' | 'warning';
  children: ReactNode;
}) {
  return (
    <Box
      sx={(theme) => ({
        pl: `${8 + depth * LEVEL + 22}px`,
        pr: 1,
        pb: 0.5,
        fontSize: 11,
        color: tone === 'secondary' ? theme.palette.text.secondary : statusTextColor(tone)(theme),
      })}
    >
      {children}
    </Box>
  );
}

/** Search reveals matches without disturbing the user's normal tree. */
export function useExpansion(query: string) {
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [search, setSearch] = useState({ query, closed: new Set<string>() });
  if (search.query !== query) setSearch({ query, closed: new Set<string>() });

  const stored = (key: string, fallback: boolean) => overrides.get(key) ?? fallback;
  const setOpen = (key: string, open: boolean) =>
    setOverrides((current) => new Map(current).set(key, open));
  const isOpen = (key: string, fallback: boolean) =>
    query ? search.query !== query || !search.closed.has(key) : stored(key, fallback);
  const toggle = (key: string, fallback: boolean) => {
    if (!query) return setOpen(key, !stored(key, fallback));
    setSearch((current) => {
      const closed = new Set(current.closed);
      if (!closed.delete(key)) closed.add(key);
      return { query, closed };
    });
  };
  return { isOpen, toggle, stored, setOpen, searching: !!query };
}

export type Expansion = ReturnType<typeof useExpansion>;

/** Mounting a search result must not start a new cluster or ports request. */
export function useLazyLine(expansion: Expansion, key: string, fallback: boolean) {
  const [deferred, setDeferred] = useState(expansion.searching);
  if (deferred && !expansion.searching) setDeferred(false);
  const open = !deferred && expansion.stored(key, fallback);
  const onToggle = () => {
    setDeferred(false);
    expansion.setOpen(key, !open);
  };
  return { open, onToggle };
}

/** Keep routine inactive items within their owning host, project or context.
 * Only render a disclosure when this specific list has something to fold. */
export function WorkloadList<T>({
  items, groupOf, scope, depth, expansion, children,
}: {
  items: readonly T[];
  groupOf: (item: T) => string | undefined;
  scope: string;
  depth: number;
  expansion: Expansion;
  children: (item: T, depth: number) => ReactNode;
}) {
  const visible: T[] = [];
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const label = groupOf(item);
    if (!label) visible.push(item);
    else {
      const group = groups.get(label) ?? [];
      group.push(item);
      groups.set(label, group);
    }
  }
  return (
    <>
      {visible.map((item) => children(item, depth))}
      {[...groups].map(([label, group]) => {
        const key = `${scope}/group/${label}`;
        const open = expansion.isOpen(key, false);
        return (
          <Fragment key={key}>
            <TreeLine
              depth={depth}
              title={label}
              count={group.length}
              open={open}
              onToggle={() => expansion.toggle(key, false)}
            />
            {open && group.map((item) => children(item, depth + 1))}
          </Fragment>
        );
      })}
    </>
  );
}
