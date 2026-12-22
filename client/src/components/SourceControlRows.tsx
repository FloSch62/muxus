import { memo, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import ListItemButton from '@mui/material/ListItemButton';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DifferenceOutlinedIcon from '@mui/icons-material/DifferenceOutlined';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import type { GitFileChange } from '@muxus/shared';
import {
  changeColor,
  changeDescription,
  changeLetter,
  lineTotals,
  repositoryFilePath,
  splitChangePath,
} from '../source-control.js';
import { FileTypeIcon } from './FileTypeIcon.js';
import type { PanelMenuItem } from './source-control-actions.js';
import { TREE_ROW_HEIGHT, treeLabelSx, treeRowSx } from './sidebar/tree-row-style.js';

export interface MenuState {
  anchor: { top: number; left: number };
  items: PanelMenuItem[];
}

/** A small button a row shows while the pointer is over it. */
export interface RowAction {
  label: string;
  icon: ReactNode;
  run: () => void;
}

const NO_ROW_ACTIONS: readonly RowAction[] = [];
const NO_MENU_ITEMS: readonly PanelMenuItem[] = [];
const NO_NOTICE_ACTIONS: readonly { label: string; run: () => void }[] = [];

/** A quiet line about a host, a folder or a repository, with what can be done about it. */
export function Notice({
  icon,
  text,
  detail,
  tone,
  depth = 0,
  actions = NO_NOTICE_ACTIONS,
}: {
  icon: ReactNode;
  text: string;
  detail?: string;
  tone?: 'warning' | 'error';
  depth?: number;
  actions?: readonly { label: string; run: () => void }[];
}) {
  return (
    <Box
      component="li"
      sx={[
        treeRowSx(depth, undefined),
        {
          display: 'flex',
          alignItems: 'center',
          // The buttons go below the text where a narrow panel has no room beside it.
          flexWrap: 'wrap',
          columnGap: 0.75,
          height: 'auto',
          minHeight: 26,
          listStyle: 'none',
          color: tone ? `${tone}.main` : 'text.secondary',
          fontSize: 16,
        },
      ]}
    >
      {icon}
      <Tooltip
        title={detail ? <Box sx={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: 11 }}>{detail}</Box> : ''}
        placement="right"
        disableInteractive={false}
      >
        <Typography
          variant="caption"
          sx={{
            flex: '1 1 120px',
            minWidth: 0,
            color: 'inherit',
            overflowWrap: 'anywhere',
          }}
        >
          {text}
        </Typography>
      </Tooltip>
      {actions.length > 0 && (
        <Box sx={{ display: 'flex', gap: 0.75, flexShrink: 0, ml: 'auto' }}>
          {actions.map((action) => (
            <Button
              key={action.label}
              size="small"
              sx={{ py: 0, px: 0.75, minWidth: 0, fontSize: 12 }}
              onClick={action.run}
            >
              {action.label}
            </Button>
          ))}
        </Box>
      )}
    </Box>
  );
}

/** On the row: its buttons leave their room to the name until they show. `gap` is the row's own. */
const roomForNameSx = (gap: number) => ({
  '&:not(:hover) .row-action:not(:focus-visible)': { width: 0, p: 0, ml: -gap },
});

/** The buttons a row shows while the pointer is over it, or while one of them has focus. */
function RowActions({ actions }: { actions: readonly RowAction[] }) {
  return (
    <>
      {actions.map((action) => (
        <Tooltip key={action.label} title={action.label} disableInteractive>
          <IconButton
            className="row-action"
            size="small"
            aria-label={action.label}
            sx={{ p: '2px', opacity: 0, '& .MuiSvgIcon-root': { fontSize: 16 } }}
            onClick={(event) => {
              event.stopPropagation();
              action.run();
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {action.icon}
          </IconButton>
        </Tooltip>
      ))}
    </>
  );
}

/** A row that folds what is under it. */
export function FoldRow({
  depth,
  open,
  onToggle,
  icon,
  label,
  secondary,
  count,
  totals,
  tooltip,
  onMenu,
  bold,
  actions = NO_ROW_ACTIONS,
}: {
  depth: number;
  open: boolean;
  onToggle: () => void;
  icon?: ReactNode;
  label: ReactNode;
  secondary?: ReactNode;
  count?: number;
  totals?: ReturnType<typeof lineTotals>;
  tooltip?: ReactNode;
  onMenu?: (event: MouseEvent) => void;
  bold?: boolean;
  actions?: readonly RowAction[];
}) {
  const row = (
    <ListItemButton
      component="li"
      role="treeitem"
      aria-expanded={open}
      dense
      onClick={onToggle}
      onContextMenu={onMenu}
      sx={[
        treeRowSx(depth, undefined),
        {
          gap: 0.5,
          // The totals wrap beneath the name when room is short: buttons that made
          // room for themselves on hover would change the height of the row.
          ...(totals ? { height: 'auto', minHeight: TREE_ROW_HEIGHT } : roomForNameSx(0.5)),
          '&:hover .row-action, & .row-action:focus-visible': { opacity: 1 },
        },
      ]}
    >
      <ChevronRightIcon
        sx={{
          fontSize: 16,
          color: 'text.secondary',
          flexShrink: 0,
          transform: open ? 'rotate(90deg)' : 'none',
          transition: 'transform 120ms ease',
        }}
      />
      {icon ? (
        <Box
          sx={{
            display: 'flex',
            color: 'text.secondary',
            fontSize: 16,
            flexShrink: 0,
          }}
        >
          {icon}
        </Box>
      ) : null}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.5 }}>
        <Box sx={{ flex: '1 1 108px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Typography
            component="span"
            sx={{
              ...treeLabelSx,
              ...(bold ? { fontWeight: 550 } : { color: 'text.secondary', fontSize: 12 }),
              minWidth: 0,
            }}
          >
            {label}
          </Typography>
          {secondary ? (
            <Typography
              component="span"
              variant="caption"
              color="textSecondary"
              noWrap
              sx={{ minWidth: 0, flexShrink: 1 }}
            >
              {secondary}
            </Typography>
          ) : null}
        </Box>
        {totals ? <LineCounts change={totals} total /> : null}
      </Box>
      <RowActions actions={actions} />
      {onMenu ? (
        <IconButton
          className="row-action"
          size="small"
          aria-label="More actions"
          sx={{ p: '2px', opacity: 0, '& .MuiSvgIcon-root': { fontSize: 16 } }}
          onClick={(event) => onMenu(event)}
        >
          <MoreVertIcon />
        </IconButton>
      ) : null}
      {count !== undefined ? <CountBadge count={count} /> : null}
    </ListItemButton>
  );
  return tooltip ? (
    <Tooltip title={tooltip} placement="right" enterDelay={600} disableInteractive>
      {row}
    </Tooltip>
  ) : (
    row
  );
}

function CountBadge({ count }: { count: number }) {
  return (
    <Box
      component="span"
      sx={{
        flexShrink: 0,
        minWidth: 18,
        height: 18,
        px: 0.75,
        boxSizing: 'border-box',
        borderRadius: 9,
        bgcolor: 'action.selected',
        color: 'text.secondary',
        fontSize: 11,
        lineHeight: '18px',
        textAlign: 'center',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {count}
    </Box>
  );
}

export const ChangeRow = memo(function ChangeRow({
  change,
  depth,
  root,
  windows,
  onOpen,
  onKeep,
  onOpenFile,
  onMenu,
  onCopy,
  actions = NO_ROW_ACTIONS,
  menuItems = NO_MENU_ITEMS,
}: {
  change: GitFileChange;
  depth: number;
  root: string;
  windows: boolean;
  onOpen?: () => void;
  /** Keep the comparison a click opened: its tab is otherwise the next one's. */
  onKeep?: () => void;
  onOpenFile?: () => void;
  onMenu: (event: MouseEvent, items: MenuState['items']) => void;
  onCopy: (text: string, what: string) => void;
  /** Stage, unstage, discard: beside the name on hover. */
  actions?: readonly RowAction[];
  /** The same in the context menu, after opening. */
  menuItems?: readonly PanelMenuItem[];
}) {
  const { name, dir } = splitChangePath(change.path);
  const color = changeColor(change.kind);
  const deleted = change.kind === 'deleted';
  const menu = (event: MouseEvent) =>
    onMenu(event, [
      ...(onOpen
        ? [
            {
              label: 'Open changes',
              icon: <DifferenceOutlinedIcon fontSize="small" />,
              run: onOpen,
            },
          ]
        : []),
      ...(onOpenFile
        ? [
            {
              label: 'Open file',
              icon: <InsertDriveFileOutlinedIcon fontSize="small" />,
              run: onOpenFile,
            },
          ]
        : []),
      ...menuItems.map((item, index) => (index === 0 ? { ...item, divider: true } : item)),
      {
        label: 'Copy path',
        icon: <ContentCopyOutlinedIcon fontSize="small" />,
        divider: true,
        run: () => onCopy(repositoryFilePath(root, change.path, windows), 'path'),
      },
      {
        label: 'Copy relative path',
        run: () => onCopy(change.path, 'relative path'),
      },
    ]);
  return (
    <Tooltip
      title={<Box sx={{ whiteSpace: 'pre-line' }}>{`${change.path}\n${changeDescription(change)}`}</Box>}
      placement="right"
      enterDelay={700}
      disableInteractive
    >
      <ListItemButton
        component="li"
        role="treeitem"
        dense
        onClick={onOpen ?? onOpenFile}
        onDoubleClick={onKeep}
        onContextMenu={menu}
        sx={[
          treeRowSx(depth, undefined),
          {
            gap: 0.75,
            ...roomForNameSx(0.75),
            '&:hover .row-action, & .row-action:focus-visible': { opacity: 1 },
          },
        ]}
      >
        <Box sx={{ display: 'flex', flexShrink: 0, '& svg': { fontSize: 16 } }}>
          <FileTypeIcon name={name.replace(/\/$/, '')} type={change.path.endsWith('/') ? 'dir' : 'file'} />
        </Box>
        <Typography
          component="span"
          sx={{
            ...treeLabelSx,
            flexShrink: 1,
            minWidth: 24,
            textDecoration: deleted ? 'line-through' : undefined,
          }}
        >
          {name}
        </Typography>
        <Typography
          component="span"
          variant="caption"
          color="textSecondary"
          noWrap
          sx={{ flex: 1, minWidth: 0, fontSize: 11.5 }}
        >
          {change.origPath ? `${change.origPath} → ` : ''}
          {dir}
        </Typography>
        {onOpenFile ? (
          <Tooltip title="Open file">
            <IconButton
              className="row-action"
              size="small"
              aria-label="Open file"
              sx={{
                p: '2px',
                opacity: 0,
                '& .MuiSvgIcon-root': { fontSize: 15 },
              }}
              onClick={(event) => {
                event.stopPropagation();
                onOpenFile();
              }}
            >
              <InsertDriveFileOutlinedIcon />
            </IconButton>
          </Tooltip>
        ) : null}
        <RowActions actions={actions} />
        <LineCounts change={change} />
        <Typography
          component="span"
          aria-label={changeDescription(change)}
          sx={{
            flexShrink: 0,
            width: 12,
            textAlign: 'center',
            fontSize: 12,
            fontWeight: 600,
            fontFamily: '"JetBrains Mono", monospace',
            color: `${color}.main`,
          }}
        >
          {changeLetter(change)}
        </Typography>
      </ListItemButton>
    </Tooltip>
  );
});

function LineCounts({
  change,
  total,
}: {
  change: Pick<GitFileChange, 'additions' | 'deletions' | 'binary'>;
  total?: boolean;
}) {
  if (change.binary) {
    return (
      <Typography
        component="span"
        variant="caption"
        color="textSecondary"
        sx={{ flexShrink: 0, fontSize: 11 }}
      >
        binary
      </Typography>
    );
  }
  if (change.additions === undefined && change.deletions === undefined) return null;
  return (
    <Box
      component="span"
      role={total ? 'img' : undefined}
      aria-label={total ? `Lines added ${change.additions}, lines deleted ${change.deletions}` : undefined}
      sx={{
        flexShrink: 0,
        display: 'flex',
        gap: 0.5,
        fontSize: total ? 12 : 11,
        fontWeight: total ? 600 : undefined,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {total || change.additions ? (
        <Box component="span" sx={{ color: 'success.main' }}>
          +{change.additions}
        </Box>
      ) : null}
      {total || change.deletions ? (
        <Box component="span" sx={{ color: 'error.main' }}>
          −{change.deletions}
        </Box>
      ) : null}
    </Box>
  );
}
