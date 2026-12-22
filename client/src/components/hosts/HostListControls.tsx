import { memo, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import type { HostSection } from '../../host-sections.js';
import { loadHostEditorDialog } from '../../lazy-features.js';
import type { HostsTabView } from '../../state/prefs.js';
import { folderIcon } from '../sidebar/folder-icons.js';
import { TABLE_ROW_HEIGHT } from './HostTable.js';

export function KindChip({
  label,
  count,
  checked,
  onClick,
}: {
  label: string;
  count: number;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <ButtonBase
      aria-pressed={checked}
      onClick={onClick}
      sx={{
        height: 24,
        px: 1.125,
        gap: 0.625,
        borderRadius: '12px',
        border: 1,
        borderColor: 'divider',
        fontSize: 12,
        fontWeight: 500,
        letterSpacing: -0.1,
        color: checked ? 'text.primary' : 'text.secondary',
        bgcolor: checked ? 'action.selected' : 'transparent',
        '&:hover': { color: 'text.primary' },
        '&.Mui-focusVisible': { outline: 2, outlineColor: 'primary.main', outlineOffset: 1 },
      }}
    >
      {label}
      <Box component="span" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
        {count}
      </Box>
    </ButtonBase>
  );
}

export function LayoutToggle({
  mode,
  current,
  label,
  onChange,
  children,
}: {
  mode: HostsTabView;
  current: HostsTabView;
  label: string;
  onChange: (mode: HostsTabView) => void;
  children: ReactNode;
}) {
  const checked = mode === current;
  return (
    <Tooltip title={label}>
      <ButtonBase
        aria-label={label}
        aria-pressed={checked}
        onClick={() => onChange(mode)}
        sx={{
          width: 30,
          height: 26,
          color: checked ? 'text.primary' : 'text.secondary',
          bgcolor: checked ? 'action.selected' : 'transparent',
          '&:hover': { color: 'text.primary' },
          '&.Mui-focusVisible': { outline: 2, outlineColor: 'primary.main', outlineOffset: -2 },
        }}
      >
        {children}
      </ButtonBase>
    </Tooltip>
  );
}

/** A folder's heading: its icon in its color, its path, and how many hosts it shows. */
export const SectionHeading = memo(function SectionHeading({
  section,
  count,
  color,
  iconId,
  accepting,
  table,
  onMenu,
}: {
  section: HostSection;
  count: number;
  color?: string;
  iconId?: string;
  /** Dragged hosts are over this folder and would be filed in it. */
  accepting: boolean;
  table: boolean;
  /** The menu of a folder; what is no folder has none. */
  onMenu: (section: HostSection, anchor: HTMLElement, position: { top: number; left: number }) => void;
}) {
  return (
    <Heading
      icon={section.kind === 'folder' ? folderIcon(iconId, true) : DnsOutlinedIcon}
      label={section.label}
      count={count}
      tooltip={section.tooltip}
      color={color}
      accepting={accepting}
      table={table}
      onContextMenu={
        section.kind === 'folder'
          ? (event) => {
              event.preventDefault();
              onMenu(section, event.currentTarget, { top: event.clientY, left: event.clientX });
            }
          : undefined
      }
    />
  );
});

/** What heads a group of the list: an icon, a name, and how many it shows. */
export function Heading({
  icon: Icon,
  label,
  count,
  tooltip,
  color,
  accepting = false,
  table,
  onContextMenu,
}: {
  icon: typeof DnsOutlinedIcon;
  label: string;
  count?: number;
  tooltip?: string;
  color?: string;
  accepting?: boolean;
  table: boolean;
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
}) {
  const heading = (
    <Box
      onContextMenu={onContextMenu}
      sx={(theme) => ({
        display: 'flex',
        alignItems: 'center',
        gap: 0.875,
        height: table ? TABLE_ROW_HEIGHT : 28,
        px: table ? 1.25 : 0.25,
        mb: table ? 0 : 0.5,
        borderRadius: table ? 0 : '6px',
        ...(table ? { borderBottom: `1px solid ${theme.palette.divider}`, mt: 0.75 } : {}),
        bgcolor: accepting ? alpha(theme.palette.primary.main, 0.12) : 'transparent',
        transition: 'background-color 120ms ease',
      })}
    >
      <Icon sx={{ fontSize: 16, flexShrink: 0, color: color ?? 'text.secondary' }} />
      <Box
        component="span"
        sx={{
          fontSize: 13,
          fontWeight: 550,
          letterSpacing: -0.1,
          color: 'sidebarInk',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </Box>
      {count === undefined ? null : (
        <Box component="span" sx={{ fontSize: 11, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
          {count}
        </Box>
      )}
    </Box>
  );
  // Folders say it all themselves, and there can be hundreds of them.
  if (!tooltip) return heading;
  return (
    <Tooltip title={tooltip} placement="top-start" enterDelay={600} disableInteractive>
      {heading}
    </Tooltip>
  );
}

/** What an empty folder holds: where to drop hosts while some are in the air, and a way to add one otherwise. */
export function EmptyFolder({
  dragging,
  accepting,
  table,
  onAdd,
}: {
  dragging: boolean;
  accepting: boolean;
  table: boolean;
  onAdd: () => void;
}) {
  if (!dragging) {
    return (
      <ButtonBase
        onClick={onAdd}
        onMouseEnter={() => void loadHostEditorDialog()}
        sx={{
          justifySelf: 'start',
          height: table ? TABLE_ROW_HEIGHT : 36,
          ml: table ? 4 : 0,
          px: 1,
          gap: 0.75,
          borderRadius: '6px',
          fontSize: 12,
          color: 'text.secondary',
          '&:hover, &.Mui-focusVisible': { bgcolor: 'action.hover', color: 'text.primary' },
        }}
      >
        <AddIcon sx={{ fontSize: 15 }} />
        Add host…
      </ButtonBase>
    );
  }
  return (
    <Box
      aria-hidden
      sx={(theme) => ({
        gridColumn: '1 / -1',
        height: 36,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: '8px',
        border: '1px dashed',
        borderColor: accepting ? 'primary.main' : 'divider',
        bgcolor: accepting ? alpha(theme.palette.primary.main, 0.08) : 'transparent',
        color: accepting ? 'primary.main' : 'text.secondary',
        fontSize: 12,
      })}
    >
      Drop here
    </Box>
  );
}

export function EmptyState({
  title,
  action,
  onAction,
  children,
}: {
  title: string;
  action?: string;
  onAction: () => void;
  /** Offered below the action. */
  children?: ReactNode;
}) {
  return (
    <Stack spacing={1.5} sx={{ alignItems: 'center', py: 6, textAlign: 'center' }}>
      <DnsOutlinedIcon sx={{ fontSize: 36, color: 'text.disabled' }} />
      <Typography variant="body2" color="textSecondary">
        {title}
      </Typography>
      {action ? (
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddIcon />}
          onMouseEnter={() => void loadHostEditorDialog()}
          onFocus={() => void loadHostEditorDialog()}
          onClick={onAction}
          sx={{ maxWidth: '100%' }}
        >
          {action}
        </Button>
      ) : null}
      {children}
    </Stack>
  );
}
