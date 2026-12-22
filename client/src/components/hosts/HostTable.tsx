import { memo, useRef, type DragEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import { alpha, type Theme } from '@mui/material/styles';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import CheckIcon from '@mui/icons-material/Check';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import {
  HOST_KIND_LABELS,
  formatLastUsed,
  type HostsTableColumn,
  type HostsTableRow,
  type HostsTableSort,
} from '../../hosts-table.js';
import { loadHostEditorDialog, loadTerminalViewImpl } from '../../lazy-features.js';
import type { ManagedHost } from '../../managed-hosts.js';
import type { RexListing } from '../../sidebar-sessions.js';
import type { EnvironmentHost } from '../../state/environments.js';
import { EnvironmentBadges } from '../environments/EnvironmentBadges.js';
import { managedHostIcon } from '../host-icon.js';
import { HostName } from '../HostName.js';
import { claimMiddleClick } from '../keep-focus.js';
import { NEW_PLAIN_SESSION, NEW_SESSION, onShiftEnter, type OpenGesture } from '../sidebar/open-host.js';
import { MarkLink, rexHostMarkSpeaks } from '../sidebar/RexHostMark.js';
import type { HostActivation } from '../sidebar/row-clicks.js';
import { revealRowActionsSx } from '../sidebar/session-row-parts.js';
import { SessionRows } from '../sidebar/SidebarPinnedRows.js';
import type { LiveCounts } from '../sidebar/useLiveHostCounts.js';
import {
  RunCard,
  runItemGestures,
  RunningActions,
  RunningLine,
  type CardRunning,
  type RunItemProps,
} from './HostCard.js';

export const TABLE_ROW_HEIGHT = 32;
/** Where a table lists what runs on a host: a step in from the host's icon, as the sidebar's tree does. */
const TABLE_RUNNING_INSET = 26;
export const TABLE_COLUMNS =
  '36px minmax(160px, 1.3fr) minmax(200px, 2fr) minmax(120px, 1fr) minmax(90px, 0.8fr) 84px 112px';
const COLUMN_LABELS: Record<HostsTableColumn, string> = {
  name: 'Name',
  address: 'Address',
  folder: 'Folder',
  via: 'Via',
  kind: 'Kind',
  lastUsed: 'Last used',
};
const COLUMNS = Object.keys(COLUMN_LABELS) as HostsTableColumn[];
function Checkbox({
  checked,
  partial = false,
  label,
  onToggle,
}: {
  checked: boolean;
  /** Some but not all are selected. */
  partial?: boolean;
  label: string;
  onToggle: () => void;
}) {
  const filled = checked || partial;
  return (
    <ButtonBase
      aria-label={label}
      aria-pressed={checked}
      tabIndex={-1}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      sx={{
        width: 16,
        height: 16,
        mx: 'auto',
        borderRadius: '4px',
        border: '1.5px solid',
        borderColor: filled ? 'primary.main' : 'text.disabled',
        bgcolor: filled ? 'primary.main' : 'transparent',
        color: 'primary.contrastText',
      }}
    >
      {checked ? (
        <CheckIcon sx={{ fontSize: 13 }} />
      ) : partial ? (
        <Box sx={{ width: 8, height: 2, borderRadius: 1, bgcolor: 'currentColor' }} />
      ) : null}
    </ButtonBase>
  );
}

export function TableHeader({
  sort,
  allSelected,
  someSelected,
  onSort,
  onToggleAll,
}: {
  sort: HostsTableSort;
  allSelected: boolean;
  someSelected: boolean;
  onSort: (column: HostsTableColumn) => void;
  onToggleAll: () => void;
}) {
  return (
    <Box
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 2,
        display: 'grid',
        gridTemplateColumns: TABLE_COLUMNS,
        alignItems: 'center',
        height: TABLE_ROW_HEIGHT,
        bgcolor: 'background.default',
        borderBottom: 1,
        borderColor: 'divider',
      }}
    >
      <Checkbox
        checked={allSelected}
        partial={someSelected && !allSelected}
        label="Select every host shown"
        onToggle={onToggleAll}
      />
      {COLUMNS.map((column) => {
        const active = sort.column === column;
        const Arrow = sort.descending ? ArrowDownwardIcon : ArrowUpwardIcon;
        return (
          <ButtonBase
            key={column}
            aria-label={`Sort by ${COLUMN_LABELS[column].toLowerCase()}`}
            onClick={() => onSort(column)}
            sx={{
              justifyContent: 'flex-start',
              gap: 0.5,
              height: '100%',
              pr: 1.5,
              fontSize: 12,
              fontWeight: 550,
              letterSpacing: -0.1,
              color: active ? 'text.primary' : 'text.secondary',
              '&:hover': { color: 'text.primary' },
              '&.Mui-focusVisible': { outline: 2, outlineColor: 'primary.main', outlineOffset: -2 },
            }}
          >
            {COLUMN_LABELS[column]}
            {active ? <Arrow sx={{ fontSize: 13 }} /> : null}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

const cellSx = {
  minWidth: 0,
  pr: 1.5,
  fontSize: 13,
  letterSpacing: -0.1,
  color: 'text.secondary',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

export interface HostTableRowProps {
  hostKey: string;
  host: ManagedHost;
  row: HostsTableRow;
  now: number;
  live?: LiveCounts;
  selected: boolean;
  focused: boolean;
  dragging: boolean;
  onActivate: (host: ManagedHost, anchor: HTMLElement | undefined, gesture: HostActivation) => void;
  onMenu: (host: ManagedHost, anchor: HTMLElement, position?: { top: number; left: number }) => void;
  onToggleSelected: (key: string) => void;
  onDragStart: (event: DragEvent<HTMLElement>, hostKey: string) => void;
  onDragEnd: () => void;
  registerRef: (element: HTMLElement | null) => void;
  /** What runs on the host, listed beneath its row. */
  running?: CardRunning;
}

/** A row of the table: a host's, or that of something else that opens like one. */
function tableRowSx(selected: boolean) {
  return [
    (theme: Theme) => ({
      display: 'grid',
      gridTemplateColumns: TABLE_COLUMNS,
      alignItems: 'center',
      justifyContent: 'stretch',
      justifyItems: 'stretch',
      textAlign: 'left',
      width: '100%',
      height: TABLE_ROW_HEIGHT,
      borderBottom: `1px solid ${theme.palette.divider}`,
      bgcolor: selected ? alpha(theme.palette.primary.main, 0.1) : 'transparent',
      cursor: 'pointer',
      userSelect: 'none',
      contentVisibility: 'auto',
      containIntrinsicSize: `auto ${TABLE_ROW_HEIGHT}px`,
      '&:hover': { bgcolor: selected ? alpha(theme.palette.primary.main, 0.14) : 'action.hover' },
      '&.Mui-focusVisible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: -2 },
      '&:hover .host-row-menu, & .host-row-menu:focus-visible': { opacity: 1 },
    }),
    revealRowActionsSx,
  ] as const;
}

/** What runs on the host of a table row, beneath the host's name. */
function TableRunningRows({ running }: { running: CardRunning | undefined }) {
  if (!running || running.rows.length === 0) return null;
  return (
    <List
      dense
      disablePadding
      data-running-rows
      aria-label="What runs on it"
      sx={(theme) => ({
        pl: `${TABLE_RUNNING_INSET}px`,
        pr: 0.5,
        py: 0.25,
        borderBottom: `1px solid ${theme.palette.divider}`,
      })}
    >
      <SessionRows rows={running.rows} openGesture={running.openGesture} handlers={running.handlers} />
    </List>
  );
}

/** The icon of a table row, with the dot of a host that tabs are open to. */
function TableIcon({ live, children }: { live?: 'connected' | 'connecting'; children: ReactNode }) {
  return (
    <Box sx={{ position: 'relative', display: 'flex', flexShrink: 0 }}>
      {children}
      {live ? (
        <Box
          sx={(theme) => ({
            position: 'absolute',
            right: -3,
            bottom: -2,
            width: 7,
            height: 7,
            borderRadius: '50%',
            bgcolor: live === 'connected' ? 'success.main' : 'warning.main',
            boxShadow: `0 0 0 2px ${theme.palette.background.default}`,
          })}
        />
      ) : null}
    </Box>
  );
}

/**
 * A table row for what is no saved host but has things running all the same:
 * this computer, and a Rex host that was only typed. It opens and lists like
 * a host's row; it is not selected, dragged or filed.
 */
export const RunTableRow = memo(function RunTableRow({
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
    <>
      <ButtonBase
        component="div"
        data-run-head
        aria-label={title}
        onMouseEnter={() => void loadTerminalViewImpl()}
        onFocus={() => void loadTerminalViewImpl()}
        {...runItemGestures(running, onActivate, true)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onMenu({ top: event.clientY, left: event.clientX });
        }}
        sx={tableRowSx(false)}
      >
        <span />
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, pr: 1.5 }}>
          <TableIcon live={liveTabs > 0 ? 'connected' : undefined}>{icon}</TableIcon>
          <HostName name={title} sx={{ ...cellSx, pr: 0, fontWeight: 450, color: 'sidebarInk' }} />
          <EnvironmentBadges hostKey={environmentKey} />
        </Box>
        <Box sx={{ ...cellSx, gridColumn: '3 / 7' }}>
          <RunningLine text={subtitle} rex={running.sessions?.rex}>
            {note}
          </RunningLine>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 0.75, minWidth: 0 }}>
          <RunningActions
            running={running}
            plainLabel={plainLabel}
            onNew={() => onActivate(undefined, NEW_SESSION)}
            onPlain={() => onActivate(undefined, NEW_PLAIN_SESSION)}
          />
          <IconButton
            className="host-row-menu"
            size="small"
            tabIndex={-1}
            aria-label={`Options for ${title}`}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              const box = event.currentTarget.getBoundingClientRect();
              onMenu({ top: box.bottom, left: box.left });
            }}
            sx={{ flexShrink: 0, p: 0.25, mr: 0.5, opacity: 0, transition: 'opacity 120ms ease' }}
          >
            <MoreVertIcon sx={{ fontSize: 15 }} />
          </IconButton>
        </Box>
      </ButtonBase>
      <TableRunningRows running={running} />
    </>
  );
});

/**
 * A Rex host that is no saved host, as a card or as a row of the table. It
 * has no folder to be listed in; saving it makes a host of it that has.
 */
export const UnsavedRexHost = memo(function UnsavedRexHost({
  rex,
  running,
  cards,
  onActivate,
  onSave,
  onMenu,
}: {
  rex: RexListing;
  running: CardRunning;
  cards: boolean;
  onActivate: (host: EnvironmentHost, anchor: HTMLElement | undefined, gesture: OpenGesture) => void;
  /** Save the destination as a host. */
  onSave: (host: EnvironmentHost) => void;
  onMenu: (host: EnvironmentHost, position: { top: number; left: number }) => void;
}) {
  const host = rex.host;
  const Item = cards ? RunCard : RunTableRow;
  return (
    <Item
      environmentKey={host.key}
      title={host.label}
      subtitle="Not saved"
      icon={<DnsOutlinedIcon sx={{ fontSize: cards ? 17 : 16, color: host.color ?? 'text.secondary' }} />}
      plainLabel="New session"
      onActivate={(anchor, gesture) => onActivate(host, anchor, gesture)}
      onMenu={(position) => onMenu(host, position)}
      running={running}
      note={
        // Beside a mark that is spelled out there is no room for a second one: the menu saves too.
        rexHostMarkSpeaks(rex) ? null : (
          <span style={{ display: 'flex', flexShrink: 0 }} onMouseEnter={() => void loadHostEditorDialog()}>
            <MarkLink
              label={`Save ${host.label} as a host`}
              tooltip="Save it as a host, so it can go in a folder"
              onClick={() => onSave(host)}
            >
              Save as host
            </MarkLink>
          </span>
        )
      }
    />
  );
});

/** What the last column says of a host: that it is open, or when it was used. */
export function lastUsedLabel(row: HostsTableRow, live: LiveCounts | undefined, now: number): string {
  return live && live.connected + live.connecting > 0 ? 'Open' : formatLastUsed(row.lastUsed, now);
}

/** One host as a table row; the same clicks, menu and drag as a card. */
export const HostTableRow = memo(function HostTableRow({
  hostKey,
  host,
  row,
  now,
  live,
  selected,
  focused,
  dragging,
  onActivate,
  onMenu,
  onToggleSelected,
  onDragStart,
  onDragEnd,
  registerRef,
  running,
}: HostTableRowProps) {
  const nameRef = useRef<HTMLElement>(null);
  const Icon = managedHostIcon(host);
  const color = host.entry.metadata?.color;
  const connected = live?.connected ?? 0;
  const connecting = live?.connecting ?? 0;
  const open = connected + connecting > 0;
  const rex = running?.sessions?.rex;
  return (
    <Box data-host-key={hostKey} sx={{ opacity: dragging ? 0.4 : 1 }}>
      <ButtonBase
        component="div"
        ref={registerRef}
        aria-label={row.name}
        aria-pressed={selected}
        tabIndex={focused ? 0 : -1}
        draggable
        onDragStart={(event: DragEvent<HTMLElement>) => onDragStart(event, hostKey)}
        onDragEnd={onDragEnd}
        onClick={(event) =>
          onActivate(host, nameRef.current ?? undefined, {
            newSession: event.shiftKey && event.detail === 0,
            repeat: event.detail > 1,
            clicks: event.detail,
            toggleSelection: event.ctrlKey || event.metaKey,
            extendSelection: event.shiftKey,
            // From the keyboard there is no pointer: the sessions are listed at the name.
            position: event.detail > 0 ? { top: event.clientY, left: event.clientX } : undefined,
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
        sx={tableRowSx(selected)}
      >
        <Checkbox checked={selected} label={`Select ${row.name}`} onToggle={() => onToggleSelected(hostKey)} />
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, pr: 1.5 }}>
          <TableIcon live={connected > 0 ? 'connected' : open ? 'connecting' : undefined}>
            <Icon sx={{ fontSize: 16, color: color ?? 'text.secondary' }} />
          </TableIcon>
          <HostName
            name={row.name}
            ref={nameRef}
            sx={{ ...cellSx, pr: 0, fontWeight: 450, color: 'sidebarInk' }}
          />
          <EnvironmentBadges hostKey={hostKey} />
        </Box>
        {rex ? (
          <Box sx={cellSx}>
            <RunningLine text={row.address} rex={rex} />
          </Box>
        ) : (
          <Box component="span" sx={cellSx}>{row.address}</Box>
        )}
        <Box component="span" sx={cellSx}>{row.folder}</Box>
        <Box component="span" sx={cellSx}>{row.via}</Box>
        <Box component="span" sx={cellSx}>{HOST_KIND_LABELS[row.kind]}</Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          <Box
            component="span"
            sx={(theme) => ({
              ...cellSx,
              flex: 1,
              pr: 0,
              ...(open
                ? { color: theme.palette.mode === 'dark' ? theme.palette.success.main : theme.palette.success.dark }
                : {}),
            })}
          >
            {lastUsedLabel(row, live, now)}
          </Box>
          <RunningActions
            running={running}
            plainLabel="New session"
            onNew={() => onActivate(host, undefined, { newSession: true, repeat: false })}
            onPlain={() => onActivate(host, undefined, { newSession: true, repeat: false, plain: true })}
          />
          <IconButton
            className="host-row-menu"
            size="small"
            tabIndex={-1}
            aria-label={`Options for ${row.name}`}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onMenu(host, event.currentTarget);
            }}
            sx={{ flexShrink: 0, p: 0.25, mr: 0.5, opacity: 0, transition: 'opacity 120ms ease' }}
          >
            <MoreVertIcon sx={{ fontSize: 15 }} />
          </IconButton>
        </Box>
      </ButtonBase>
      <TableRunningRows running={running} />
    </Box>
  );
});
