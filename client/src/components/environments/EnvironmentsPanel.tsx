import { useEffect, useId, useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ClearIcon from '@mui/icons-material/Clear';
import RefreshOutlinedIcon from '@mui/icons-material/RefreshOutlined';
import SearchIcon from '@mui/icons-material/Search';
import ViewInArOutlinedIcon from '@mui/icons-material/ViewInArOutlined';
import WarningAmberOutlinedIcon from '@mui/icons-material/WarningAmberOutlined';
import type { ContainerlabLab, EnvironmentAction, HostEnvironment } from '@muxus/shared';
import { runEnvironmentAction } from '../../api/environments.js';
import {
  discoverHost,
  environmentSource,
  listableEnvironments,
  LOCAL_ENVIRONMENT_HOST,
  refreshHost,
  releaseEnvironmentDials,
  setEnvironmentDialHandlers,
} from '../../environments.js';
import { ENVIRONMENTS_PANEL_LABEL } from '../../panel-names.js';
import { confirmAction } from '../../state/dialogs.js';
import {
  LOCAL_ENVIRONMENT_KEY,
  useEnvironmentsStore,
  type HostEnvironmentsEntry,
} from '../../state/environments.js';
import { usePrefsStore, type WorkloadGrouping } from '../../state/prefs.js';
import { useTabsStore } from '../../state/tabs.js';
import { showToast } from '../../state/toast.js';
import { useUiStore } from '../../state/ui.js';
import { statusTextColor } from '../../theme.js';
import {
  hasPorts,
  hostsForTool,
  idleTool,
  workloadHost,
  workloadTool,
  workloadTools,
  workloadToolView,
  type ToolView,
  type WorkloadTool,
} from '../../workload-groups.js';
import { AuthPromptDialog, type AuthPromptRequest, type AuthPromptResult } from '../AuthPromptDialog.js';
import { HostKeyDialog, type HostKeyRequest } from '../HostKeyDialog.js';
import { ClabTopologyDialog } from './ClabTopologyDialog.js';
import { ENVIRONMENT_KINDS, EnvironmentLogo } from './environment-icons.js';
import {
  ContainerlabSection,
  ContainersSection,
  LibvirtSection,
  ProxmoxSection,
  type SectionProps,
} from './EnvironmentSections.js';
import { LineAction, LineMenu, NoteLine, TreeLine, useExpansion, type Expansion } from './EnvironmentTree.js';
import { KubernetesSection } from './KubernetesSection.js';
import { PortsSection } from './PortsSection.js';
import { RexSection } from './RexSection.js';
import { GroupingMenu, HostPicker, HostStatus, TOOL_SEARCH, ToolGroup, ToolTabs, WorkloadHostIcon } from './WorkloadNavigation.js';
import { PanelFillButton, PanelHeader } from '../sidebar/PanelHeader.js';

/**
 * The same sections serve both views. By host shows a host's tools, and
 * by tool shows a tool across the hosts that have it.
 */
export function EnvironmentsPanel({
  fixedHostKey,
  full = false,
  onFullChange,
}: {
  /** A pane belongs to its own host, independently of the sidebar selection. */
  fixedHostKey?: string;
  full?: boolean;
  onFullChange?: (full: boolean) => void;
}) {
  const panel = useUiStore((state) => state.environmentsPanel);
  const setPanel = useUiStore((state) => state.setEnvironmentsPanel);
  const entries = useEnvironmentsStore((state) => state.entries);
  const order = useEnvironmentsStore((state) => state.order);
  const scopeKey = fixedHostKey ?? (panel ? panel.hostKey : undefined);
  const preferredGrouping = usePrefsStore((state) => state.workloadGrouping);
  const setPrefs = usePrefsStore((state) => state.set);
  // A host badge always opens its host. A pane stays bound to its session.
  const byTool = !scopeKey && preferredGrouping === 'tool';
  const [pickedTool, setPickedTool] = useState<ToolView>();
  const toolPanelId = useId();
  // null means the explicit "All hosts" choice. An unmade choice follows discovery.
  const [pickedHost, setPickedHost] = useState<string | null>();
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const [topology, setTopology] = useState<{ host: HostEnvironmentsEntry; lab: ContainerlabLab } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const expansion = useExpansion(query);

  const [dialAuth, setDialAuth] = useState<{
    request: AuthPromptRequest;
    resolve: (result: AuthPromptResult | null) => void;
  } | null>(null);
  const [dialHostKey, setDialHostKey] = useState<{
    request: HostKeyRequest;
    resolve: (accept: boolean) => void;
  } | null>(null);

  // A shell, log or console opened from the overlay must be visible immediately.
  useEffect(() => {
    if (!full || !onFullChange) return;
    return useTabsStore.subscribe((next, previous) => {
      if (next.activeId !== previous.activeId) onFullChange(false);
    });
  }, [full, onFullChange]);

  // While the panel is open it answers the prompts of hosts it dials; closing
  // it lets go of those connections.
  useEffect(() => {
    if (fixedHostKey) return;
    setEnvironmentDialHandlers({
      onAuthPrompt: (request) => new Promise((resolve) => setDialAuth({ request, resolve })),
      onHostKey: (request) => new Promise((resolve) => setDialHostKey({ request, resolve })),
    });
    return () => {
      setEnvironmentDialHandlers(undefined);
      releaseEnvironmentDials();
    };
  }, [fixedHostKey]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // A host opened from the sidebar is read now if nothing is known about it yet;
  // the overview always includes this computer.
  const scoped = scopeKey ? entries[scopeKey] : undefined;
  useEffect(() => {
    const store = useEnvironmentsStore.getState();
    if (!scopeKey) {
      if (!store.entries[LOCAL_ENVIRONMENT_KEY]) {
        void discoverHost(LOCAL_ENVIRONMENT_HOST, { automatic: false, interactive: false });
      }
      return;
    }
    const entry = store.entries[scopeKey];
    if (entry && (entry.status === 'offline' || (entry.status !== 'loading' && entry.environments.length === 0))) {
      void discoverHost(entry, { automatic: false, interactive: true });
    }
  }, [scopeKey]);

  const hosts = useMemo(() => {
    if (fixedHostKey) return scoped ? [scoped] : [];
    return order
      .map((key) => entries[key])
      .filter(
        (entry): entry is HostEnvironmentsEntry =>
          !!entry &&
          // Hosts found on connect that run nothing listable stay out of the overview.
          (entry.key === LOCAL_ENVIRONMENT_KEY ||
            entry.key === scopeKey ||
            !entry.automatic ||
            entry.problems.length > 0 ||
            listableEnvironments(entry.environments).length > 0),
      );
  }, [fixedHostKey, scopeKey, scoped, order, entries]);

  const tools = useMemo(() => workloadTools(hosts), [hosts]);
  const showTools = byTool && tools.length > 0;
  const view = workloadToolView(tools, hosts, pickedTool);
  const selectedTool = showTools && view !== 'all' ? view : undefined;
  const allTools = showTools && view === 'all';
  const selectedHost = byTool || (!scopeKey && pickedHost === null)
    ? undefined
    : workloadHost(hosts, scopeKey ?? pickedHost ?? undefined);
  const showHost = !showTools && !selectedHost;
  const nested = showHost || allTools;
  const visibleHosts = selectedTool ? hostsForTool(hosts, selectedTool) : selectedHost ? [selectedHost] : hosts;

  const groupBy = (grouping: WorkloadGrouping) => {
    if (grouping === 'tool' && scopeKey) {
      setPickedHost(scopeKey);
      setPanel({});
    }
    setPrefs({ workloadGrouping: grouping });
  };
  const forget = (host: HostEnvironmentsEntry) => {
    useEnvironmentsStore.getState().remove(host.key);
    if (host.key === scopeKey) setPanel({});
    if (host.key === pickedHost) setPickedHost(undefined);
  };

  const act = async (
    host: HostEnvironmentsEntry,
    action: EnvironmentAction,
    confirm?: { title: string; description: string },
  ) => {
    if (confirm && !(await confirmAction({ ...confirm, confirmLabel: 'Continue', destructive: true }))) return;
    try {
      const source = await environmentSource(host, true);
      if (!source) throw new Error(`${host.label} is not connected`);
      const result = await runEnvironmentAction(source, action);
      if (!result.ok) showToast('error', result.output || 'The action failed.');
    } catch (error) {
      showToast('error', error instanceof Error ? error.message : String(error));
    }
    void refreshHost(host);
  };

  const hostCard = (host: HostEnvironmentsEntry, tool?: WorkloadTool) => (
    <HostCard
      key={tool ? `${tool}:${host.key}` : host.key}
      host={host}
      tool={tool}
      showHost={showHost}
      depth={nested ? 1 : 0}
      filter={query}
      expansion={expansion}
      now={now}
      act={(action, confirm) => void act(host, action, confirm)}
      onTopology={(lab) => setTopology({ host, lab })}
      onForget={() => forget(host)}
    />
  );

  return (
    <Box
      component="section"
      aria-label={ENVIRONMENTS_PANEL_LABEL}
      sx={{
        position: 'relative',
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'sidebarSheet',
        containerType: 'inline-size',
        containerName: 'workloads',
      }}
    >
      <PanelHeader
        icon={<ViewInArOutlinedIcon />}
        title={fixedHostKey && scoped ? `${ENVIRONMENTS_PANEL_LABEL} · ${scoped.label}` : ENVIRONMENTS_PANEL_LABEL}
      >
        {!fixedHostKey && <GroupingMenu value={byTool ? 'tool' : 'host'} onChange={groupBy} />}
        <Tooltip title={selectedHost ? `Read ${selectedHost.label} again` : selectedTool ? 'Read hosts with this tool again' : 'Read every host again'}>
          <IconButton
            size="small"
            aria-label="Read again"
            onClick={() => {
              for (const host of visibleHosts) void refreshHost(host);
            }}
          >
            <RefreshOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {onFullChange && (
          <PanelFillButton
            label={full ? 'Shrink Workloads back to the sidebar' : 'Fill the window with Workloads'}
            full={full}
            onFullChange={onFullChange}
          />
        )}
      </PanelHeader>

      <Stack sx={{
        flexShrink: 0,
        ...(showTools && {
          '@container workloads (min-width: 1050px)': {
            flexDirection: 'row', alignItems: 'center', borderBottom: 1, borderColor: 'divider', mb: 0.5,
          },
        }),
      }}>
        {showTools && <ToolTabs tools={tools} value={view} onChange={setPickedTool} panelId={toolPanelId} />}

        <Stack sx={{
          px: 1.5, py: 1.25, gap: 1, flexShrink: 0,
          ...(showTools && { '@container workloads (min-width: 1050px)': { width: '28%', maxWidth: 400, py: 0.5 } }),
          '@container workloads (min-width: 700px)': { flexDirection: 'row', alignItems: 'center', gap: 2 },
        }}>
          {!byTool && !fixedHostKey && hosts.length > 0 && (
            <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5, '@container workloads (min-width: 700px)': { width: '32%' } }}>
              <HostPicker
                hosts={hosts}
                selected={selectedHost}
                now={now}
                onSelect={(hostKey) => {
                  setPickedHost(hostKey ?? null);
                  setPanel(hostKey ? { hostKey } : {});
                }}
              />
              {selectedHost && selectedHost.key !== LOCAL_ENVIRONMENT_KEY && (
                <LineMenu
                  label={`More actions for ${selectedHost.label}`}
                  entries={[{ label: 'Remove from this list', onClick: () => forget(selectedHost) }]}
                />
              )}
            </Stack>
          )}
          <TextField
            size="small"
            sx={{ flex: 1, minWidth: 0 }}
            placeholder={selectedTool ? TOOL_SEARCH[selectedTool] : 'Search workloads'}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && filter) {
                event.stopPropagation();
                setFilter('');
              }
            }}
            slotProps={{
              htmlInput: { 'aria-label': 'Filter workloads' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ fontSize: 16 }} />
                  </InputAdornment>
                ),
                endAdornment: filter ? (
                  <InputAdornment position="end">
                    <IconButton size="small" edge="end" aria-label="Clear search" onClick={() => setFilter('')}>
                      <ClearIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </InputAdornment>
                ) : null,
                sx: { fontSize: 13 },
              },
            }}
          />
        </Stack>
      </Stack>

      <Box
        id={showTools ? toolPanelId : undefined}
        role={showTools ? 'tabpanel' : undefined}
        aria-labelledby={showTools ? `${toolPanelId}-${view}` : undefined}
        sx={{ display: 'flex', flex: 1, minHeight: 0 }}
      >
        <Box
          key={selectedHost?.key ?? (showTools ? `tool:${view}` : 'hosts')}
          role="tree"
          aria-label="Hosts and what they run"
          sx={{
            flex: 1, minWidth: 0, overflowY: 'auto', px: 1.5, pb: 2,
            // With outer group headings, search results start at the second level.
            [`&:has([role="treeitem"][aria-level="${nested ? 2 : 1}"]) > output`]: { display: 'none' },
          }}
        >
          {hosts.length === 0 ? (
            <Typography variant="body2" color="textSecondary" sx={{ px: 1.5, py: 2 }}>
              Nothing found yet. Hosts appear here once Muxus connects to them and finds Docker, Podman,
              Containerlab, Kubernetes, Proxmox, libvirt or Rex. To look at a host now, right-click it in the
              sidebar and choose {ENVIRONMENTS_PANEL_LABEL}.
            </Typography>
          ) : null}
          {allTools ? tools.map((tool) => {
            const group = hostsForTool(hosts, tool);
            return (
              <ToolGroup key={tool} tool={tool} count={group.length} expansion={expansion}>
                {group.map((host) => hostCard(host, tool))}
              </ToolGroup>
            );
          }) : visibleHosts.map((host) => hostCard(host, selectedTool))}
          {query && hosts.length > 0 && (
            <Typography component="output" variant="body2" color="textSecondary" sx={{ display: 'block', p: 1.5 }}>
              No matching workloads.
            </Typography>
          )}
        </Box>
      </Box>

      <AuthPromptDialog
        request={dialAuth?.request ?? null}
        onSubmit={(result) => {
          dialAuth?.resolve(result);
          setDialAuth(null);
        }}
      />
      <HostKeyDialog
        request={dialHostKey?.request ?? null}
        onAnswer={(accept) => {
          dialHostKey?.resolve(accept);
          setDialHostKey(null);
        }}
      />
      {topology ? (
        <ClabTopologyDialog
          host={entries[topology.host.key] ?? topology.host}
          lab={topology.lab}
          onClose={() => setTopology(null)}
        />
      ) : null}
    </Box>
  );
}

function HostCard({
  host,
  tool,
  showHost,
  depth,
  filter,
  expansion,
  now,
  act,
  onTopology,
  onForget,
}: {
  host: HostEnvironmentsEntry;
  tool?: WorkloadTool;
  showHost: boolean;
  depth: number;
  filter: string;
  expansion: Expansion;
  now: number;
  act: SectionProps['act'];
  onTopology: (lab: ContainerlabLab) => void;
  onForget: () => void;
}) {
  const key = `host:${host.key}`;
  const idleKey = `${key}/idle`;
  const open = !showHost || expansion.isOpen(key, true);
  const local = host.key === LOCAL_ENVIRONMENT_KEY;
  const idleOpen = expansion.isOpen(idleKey, false);
  const idle: HostEnvironment[] = [];
  const visible: HostEnvironment[] = [];
  for (const environment of host.environments) {
    if (tool && workloadTool(environment) !== tool) continue;
    if (!tool && !filter && idleTool(environment)) idle.push(environment);
    else visible.push(environment);
  }
  const sectionProps: SectionProps = {
    host, byTool: !!tool, depth, filter, expansion, act,
  };
  const section = (environment: HostEnvironment, depth: number) => (
    <WorkloadSection
      key={workloadTool(environment)}
      {...sectionProps}
      depth={depth}
      environment={environment}
      onTopology={onTopology}
    />
  );

  return (
    <Box sx={{
      '&:empty': { display: 'none' },
      // Hide a host heading left on its own when every section filtered itself out.
      ...(showHost && open && filter && { '&:has(> :only-child)': { display: 'none' } }),
    }}>
      {showHost && (
        <TreeLine
          depth={0}
          open={open}
          onToggle={() => expansion.toggle(key, true)}
          icon={<WorkloadHostIcon host={host} />}
          title={host.label}
          status={<HostStatus host={host} now={now} />}
          emphasis
          hostHeading
          actions={
            <>
              <LineAction label={`Read ${host.label} again`} Icon={RefreshOutlinedIcon} onClick={() => void refreshHost(host)} />
              {!local && (
                <LineMenu label={`More actions for ${host.label}`} entries={[{ label: 'Remove from this list', onClick: onForget }]} />
              )}
            </>
          }
        />
      )}
      {open && (
        <>
          {host.problems.filter((problem) => !tool || problem.provider === tool).map((problem) => (
            <Stack
              key={problem.provider}
              direction="row"
              spacing={0.75}
              sx={(theme) => ({
                px: 1, py: 0.75, alignItems: 'flex-start', fontSize: 12, color: statusTextColor('warning')(theme),
              })}
            >
              <WarningAmberOutlinedIcon sx={{ fontSize: 15, mt: '1px' }} />
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {tool ? host.label : ENVIRONMENT_KINDS[problem.provider].label}: {problem.message}
              </Box>
            </Stack>
          ))}
          {host.status === 'offline' && (
            <Stack direction="row" spacing={1} sx={{ px: 1, py: 0.5, alignItems: 'center' }}>
              <Typography variant="caption" color="textSecondary" sx={{ flex: 1 }}>
                {tool && `${host.label} · `}{host.message ?? 'Not connected.'}
              </Typography>
              <Button size="small" onClick={() => void refreshHost(host)}>
                Connect
              </Button>
            </Stack>
          )}
          {(host.status === 'error' || host.status === 'unsupported') && (
            <NoteLine depth={0} tone={host.status === 'error' ? 'error' : 'secondary'}>
              {tool && `${host.label} · `}{host.message}
            </NoteLine>
          )}
          {!tool && host.status === 'ready' && host.environments.length === 0 && (
            <NoteLine depth={0}>No workload tools found{local ? ' on this computer' : ''}.</NoteLine>
          )}
          {visible.map((environment) => section(environment, sectionProps.depth))}
          {(!tool || tool === 'ports') && hasPorts(host) && <PortsSection {...sectionProps} />}
          {idle.length > 0 && (
            <>
              <TreeLine
                depth={sectionProps.depth}
                title="Idle tools"
                open={idleOpen}
                onToggle={() => expansion.toggle(idleKey, false)}
                status={
                  <Stack direction="row" spacing={1}>
                    {idle.map((environment) => (
                      <EnvironmentLogo key={workloadTool(environment)} kind={workloadTool(environment)} />
                    ))}
                  </Stack>
                }
              />
              {idleOpen && idle.map((environment) => section(environment, sectionProps.depth + 1))}
            </>
          )}
        </>
      )}
    </Box>
  );
}

function WorkloadSection({
  environment, onTopology, ...props
}: SectionProps & { environment: HostEnvironment; onTopology: (lab: ContainerlabLab) => void }) {
  switch (environment.kind) {
    case 'containers':
      return <ContainersSection {...props} environment={environment} />;
    case 'containerlab':
      return <ContainerlabSection {...props} environment={environment} onTopology={onTopology} />;
    case 'kubernetes':
      return <KubernetesSection {...props} environment={environment} />;
    case 'proxmox':
      return <ProxmoxSection {...props} environment={environment} />;
    case 'libvirt':
      return <LibvirtSection {...props} environment={environment} />;
    case 'rex':
    case 'tmux':
      return <RexSection {...props} environment={environment} />;
  }
}
