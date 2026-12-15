import type { ContainerInfo, HostEnvironment, KubernetesPod, LibvirtDomain, ProxmoxGuest } from '@muxus/shared';
import { podWorkload, type EnvironmentBadgeKind } from './environments.js';
import type { HostEnvironmentsEntry } from './state/environments.js';

export type WorkloadTool = EnvironmentBadgeKind | 'ports';
export type ToolView = WorkloadTool | 'all';

const TOOL_ORDER: readonly WorkloadTool[] = [
  'docker', 'podman', 'containerlab', 'kubernetes', 'proxmox', 'libvirt', 'rex', 'tmux', 'ports',
];

export function workloadTool(environment: HostEnvironment): EnvironmentBadgeKind {
  return environment.kind === 'containers' ? environment.runtime : environment.kind;
}

/** A tool with folded items still has workloads. */
export function idleTool(environment: HostEnvironment): boolean {
  switch (environment.kind) {
    case 'containers': return !environment.containers.some((container) => !container.containerlab);
    case 'containerlab': return environment.labs.length === 0;
    case 'kubernetes': return environment.contexts.length === 0;
    case 'proxmox': return environment.guests.length === 0;
    case 'libvirt': return environment.domains.length === 0;
    case 'rex':
    case 'tmux': return environment.sessions.length === 0;
  }
}

/** Keep ports available during a refresh, including on hosts with no other tools. */
export function hasPorts(host: HostEnvironmentsEntry): boolean {
  return host.status === 'ready' || (host.status === 'loading' && host.sampledAt !== undefined);
}

/** One entry per installed tool, independent of host order and the text filter. */
export function workloadTools(hosts: readonly HostEnvironmentsEntry[]): WorkloadTool[] {
  const found = new Set<WorkloadTool>();
  for (const host of hosts) {
    for (const environment of host.environments) found.add(workloadTool(environment));
    for (const problem of host.problems) found.add(problem.provider);
    if (hasPorts(host)) found.add('ports');
  }
  return TOOL_ORDER.filter((tool) => found.has(tool));
}

/** Prefer a populated tool until the user picks a tab. */
export function workloadToolView(
  tools: readonly WorkloadTool[],
  hosts: readonly HostEnvironmentsEntry[],
  picked?: ToolView,
): ToolView {
  if (picked === 'all' || (picked && tools.includes(picked))) return picked;
  return tools.find((tool) => hosts.some((host) =>
    host.environments.some((environment) => workloadTool(environment) === tool && !idleTool(environment)),
  )) ?? tools[0] ?? 'all';
}

/** Prefer a host with workloads when this computer has none. */
export function workloadHost(hosts: readonly HostEnvironmentsEntry[], key?: string): HostEnvironmentsEntry | undefined {
  return hosts.find((host) => host.key === key)
    ?? hosts.find((host) => host.environments.some((environment) => !idleTool(environment)))
    ?? hosts[0];
}

export function hostsForTool(hosts: readonly HostEnvironmentsEntry[], tool: WorkloadTool): HostEnvironmentsEntry[] {
  return hosts.filter((host) => tool === 'ports'
    ? hasPorts(host)
    : host.environments.some((environment) => workloadTool(environment) === tool)
      || host.problems.some((problem) => problem.provider === tool));
}

/** A failed exit is actionable. Only ordinary stops belong in the folded list. */
export function containerFailed(container: ContainerInfo): boolean {
  return container.state === 'dead' || /^exited \([1-9]\d*\)/i.test(container.status);
}

export function containerGroup(container: ContainerInfo) {
  if ((container.state === 'exited' || container.state === 'stopped') && !containerFailed(container)) {
    return 'Stopped containers';
  }
  return undefined;
}

export function guestGroup(guest: ProxmoxGuest) {
  if (guest.template) return 'Templates';
  return guest.status === 'stopped' ? 'Stopped guests' : undefined;
}

export function domainGroup(domain: LibvirtDomain) {
  return domain.state === 'shut off' ? 'Shut off VMs' : undefined;
}

export interface PodGroup {
  label: string;
  kind?: string;
  namespace: string;
  completed: boolean;
  pods: KubernetesPod[];
}

/** Successful jobs have finished. Count readiness only for the remaining pods,
 * keeping failed runs with their workload and namespaces separate. */
export function podGroups(pods: readonly KubernetesPod[]): Map<string, PodGroup> {
  const active = new Map<string, PodGroup>();
  const finished = new Map<string, PodGroup>();
  for (const pod of pods) {
    const completed = pod.phase === 'Succeeded';
    const workload = completed ? undefined : podWorkload(pod);
    const id = completed
      ? `${pod.namespace}/completed`
      : `${pod.namespace}/${workload?.kind ?? ''}/${workload?.name ?? ''}`;
    const groups = completed ? finished : active;
    const group = groups.get(id) ?? {
      label: completed ? 'Completed pods' : workload?.name ?? 'Standalone pods',
      kind: workload?.kind,
      namespace: pod.namespace,
      completed,
      pods: [],
    };
    group.pods.push(pod);
    groups.set(id, group);
  }
  return new Map([...active, ...finished]);
}
