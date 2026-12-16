import { useState, type ComponentProps, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import CircularProgress from '@mui/material/CircularProgress';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Typography from '@mui/material/Typography';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import CheckIcon from '@mui/icons-material/Check';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ComputerOutlinedIcon from '@mui/icons-material/ComputerOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import LanOutlinedIcon from '@mui/icons-material/LanOutlined';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import UnfoldMoreOutlinedIcon from '@mui/icons-material/UnfoldMoreOutlined';
import WidgetsOutlinedIcon from '@mui/icons-material/WidgetsOutlined';
import { LOCAL_ENVIRONMENT_KEY, type HostEnvironmentsEntry } from '../../state/environments.js';
import type { WorkloadGrouping } from '../../state/prefs.js';
import type { ToolView, WorkloadTool } from '../../workload-groups.js';
import { useSessionHostIcon } from '../host-icon.js';
import { LocalShellIcon } from '../LocalShellIcon.js';
import { ENVIRONMENT_KINDS, EnvironmentLogo } from './environment-icons.js';
import type { SectionProps } from './EnvironmentSections.js';
import { TreeLine, type Expansion } from './EnvironmentTree.js';

const GROUPINGS = [
  { value: 'host', label: 'By host', Icon: DnsOutlinedIcon },
  { value: 'tool', label: 'By tool', Icon: WidgetsOutlinedIcon },
] as const;

export function GroupingMenu({
  value, onChange,
}: {
  value: WorkloadGrouping;
  onChange: (grouping: WorkloadGrouping) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const current = GROUPINGS.find((group) => group.value === value)!;
  return (
    <>
      <ButtonBase
        aria-label={`Group workloads, ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{
          height: 28, gap: 0.625, mr: 0.5, px: 0.75, borderRadius: '6px',
          color: 'text.secondary', fontSize: 12, fontWeight: 500,
          '&:hover, &.Mui-focusVisible, &[aria-expanded=true]': { bgcolor: 'action.hover', color: 'text.primary' },
        }}
      >
        <current.Icon sx={{ fontSize: 15 }} />
        {current.label}
        <ExpandMoreIcon sx={{ fontSize: 16 }} />
      </ButtonBase>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        slotProps={{ list: { 'aria-label': 'Group workloads' } }}
      >
        {GROUPINGS.map(({ value: grouping, label, Icon }) => (
          <MenuItem
            key={grouping}
            dense
            selected={value === grouping}
            onClick={() => {
              setAnchor(null);
              onChange(grouping);
            }}
            sx={{ gap: 1.25, minWidth: 148 }}
          >
            <Icon sx={{ fontSize: 17, color: 'text.secondary' }} />
            {label}
            {value === grouping && <CheckIcon sx={{ fontSize: 16, ml: 'auto', color: 'primary.main' }} />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function age(sampledAt: number | undefined, now: number): string | undefined {
  if (!sampledAt) return undefined;
  const seconds = Math.max(0, Math.round((now - sampledAt) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

export function HostStatus({ host, now }: { host: HostEnvironmentsEntry; now: number }) {
  switch (host.status) {
    case 'loading': return <CircularProgress size={12} sx={{ display: 'block' }} />;
    case 'ready': return age(host.sampledAt, now);
    case 'offline': return 'not connected';
    case 'unsupported': return 'runs no commands';
    case 'error': return 'failed';
  }
}

export function WorkloadHostIcon({ host }: { host?: HostEnvironmentsEntry }) {
  const sessionHostIcon = useSessionHostIcon();
  if (host?.wsl) {
    // The distribution's own icon where it ships one.
    return (
      <LocalShellIcon
        launch={{ shell: 'wsl.exe', args: ['-d', host.wsl] }}
        size={17}
        fallback={<TerminalOutlinedIcon sx={{ fontSize: 17, color: 'text.secondary' }} />}
      />
    );
  }
  const Icon = host?.key === LOCAL_ENVIRONMENT_KEY
    ? ComputerOutlinedIcon
    : host?.profile ? sessionHostIcon(host.profile) : DnsOutlinedIcon;
  return <Icon sx={{ fontSize: 17, color: host?.color ?? 'text.secondary' }} />;
}

function ToolIcon({ tool }: { tool: WorkloadTool }) {
  return tool === 'ports'
    ? <LanOutlinedIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
    : <EnvironmentLogo kind={tool} size={18} />;
}

function toolLabel(tool: WorkloadTool) {
  return tool === 'ports' ? 'Listening ports' : ENVIRONMENT_KINDS[tool].label;
}

/** The All tab is an index. Opening a tool here leaves the other groups in place. */
export function ToolGroup({
  tool, count, expansion, children,
}: {
  tool: WorkloadTool;
  count: number;
  expansion: Expansion;
  children: ReactNode;
}) {
  const key = `tool:${tool}`;
  const open = expansion.isOpen(key, false);
  return (
    <Box sx={open ? { '&:not(:has(> .tool-hosts > :not(:empty)))': { display: 'none' } } : undefined}>
      <TreeLine
        depth={0}
        open={open}
        onToggle={() => expansion.toggle(key, false)}
        icon={<ToolIcon tool={tool} />}
        title={toolLabel(tool)}
        status={`${count} ${count === 1 ? 'host' : 'hosts'}`}
        emphasis
      />
      {open && <Box className="tool-hosts">{children}</Box>}
    </Box>
  );
}

/** The selected dimension is already above the list. Only name the other one here. */
export function ToolHeading({
  tool,
  section,
  version,
  ...line
}: Pick<ComponentProps<typeof TreeLine>, 'open' | 'onToggle' | 'status' | 'actions'> & {
  tool: WorkloadTool;
  section: Pick<SectionProps, 'host' | 'byTool' | 'depth'>;
  version?: string;
}) {
  const { host, byTool, depth } = section;
  const label = toolLabel(tool);
  return (
    <TreeLine
      {...line}
      emphasis
      depth={depth}
      hostHeading={byTool}
      icon={byTool ? <WorkloadHostIcon host={host} /> : <ToolIcon tool={tool} />}
      title={byTool ? host.label : label}
      detail={version}
      hint={version ? [[label, version]] : undefined}
    />
  );
}

function HostChoice({ host, now }: { host?: HostEnvironmentsEntry; now: number }) {
  return (
    <>
      <WorkloadHostIcon host={host} />
      <Typography noWrap sx={{ flex: 1, fontSize: 13, fontWeight: 550, textAlign: 'left' }}>
        {host?.label ?? 'All hosts'}
      </Typography>
      {host && (
        <Box sx={{ fontSize: 11, color: 'text.secondary', flexShrink: 0 }}>
          <HostStatus host={host} now={now} />
        </Box>
      )}
    </>
  );
}

export function HostPicker({
  hosts, selected, now, onSelect,
}: {
  hosts: readonly HostEnvironmentsEntry[];
  selected?: HostEnvironmentsEntry;
  now: number;
  onSelect: (key?: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <ButtonBase
        aria-label={`Choose host, ${selected?.label ?? 'All hosts'}`}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{
          flex: 1, minWidth: 0, minHeight: 34, px: 1.25, gap: 1, borderRadius: 1,
          border: 1, borderColor: 'sidebarEdge', '&:hover': { bgcolor: 'action.hover' },
          '&.Mui-focusVisible': { borderColor: 'primary.main' },
        }}
      >
        <HostChoice host={selected} now={now} />
        <UnfoldMoreOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
      </ButtonBase>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        slotProps={{ paper: { sx: { minWidth: anchor?.clientWidth } } }}
      >
        {[undefined, ...hosts].map((host) => (
          <MenuItem
            key={host?.key ?? 'all'}
            selected={selected === host}
            dense
            onClick={() => {
              setAnchor(null);
              onSelect(host?.key);
            }}
            sx={{ gap: 1.25, py: 1 }}
          >
            <HostChoice host={host} now={now} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export const TOOL_SEARCH: Record<WorkloadTool, string> = {
  docker: 'Search containers and projects',
  podman: 'Search containers and projects',
  containerlab: 'Search labs, nodes and addresses',
  kubernetes: 'Search contexts and loaded pods',
  proxmox: 'Search guests by name or ID',
  libvirt: 'Search VMs',
  rex: 'Search sessions and terminals',
  tmux: 'Search sessions and panes',
  ports: 'Search loaded ports',
};

export function ToolTabs({
  tools, value, onChange, panelId,
}: {
  tools: readonly WorkloadTool[];
  value: ToolView;
  onChange: (view: ToolView) => void;
  panelId: string;
}) {
  return (
    <Tabs
      aria-label="Workload tools"
      value={value}
      onChange={(_, view: ToolView) => onChange(view)}
      variant="scrollable"
      scrollButtons="auto"
      allowScrollButtonsMobile
      sx={{
        flexShrink: 0, minHeight: 0, borderBottom: 1, borderColor: 'divider', px: 0.75,
        '@container workloads (min-width: 1050px)': { flex: 1, minWidth: 0, borderBottom: 0 },
        '& .MuiTabs-indicator': { bgcolor: 'primary.main' },
        '& .MuiTabs-scrollButtons': { width: 21 },
        '& .MuiTab-root': {
          minWidth: 34, minHeight: 50, flex: '1 0 auto', p: 0.5, gap: 0.5,
          textTransform: 'none', fontSize: 11, fontWeight: 500, borderRadius: '6px 6px 0 0',
          '&:hover, &.Mui-focusVisible': { bgcolor: 'action.hover' },
          '&.Mui-selected': { color: 'primary.main', fontWeight: 600 },
          '@container workloads (min-width: 700px)': {
            flex: '0 0 auto', minHeight: 38, flexDirection: 'row', gap: 0.875, px: 1.5, fontSize: 13,
          },
        },
      }}
    >
      {(['all', ...tools] as const).map((tool) => (
        <Tab
          key={tool}
          disableRipple
          id={`${panelId}-${tool}`}
          aria-controls={panelId}
          value={tool}
          label={
            <>
              {tool === 'all' ? <WidgetsOutlinedIcon sx={{ fontSize: 18 }} /> : <ToolIcon tool={tool} />}
              {tool === 'all' ? 'All' : tool === 'ports' ? 'Ports' : toolLabel(tool)}
            </>
          }
        />
      ))}
    </Tabs>
  );
}
