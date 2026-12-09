import { sessionServer } from '@muxus/shared';
import { isRunning, plainContainers, showHostEnvironments, type EnvironmentBadgeKind } from './environments.js';
import { openContainerlabNode, openEnvironmentTarget, nodeUsesSsh } from './environment-sessions.js';
import {
  openListedRexSession,
  openRexTerminal,
  rexStatusLabel,
  rexTabTitle,
  rexTerminals,
  serverName,
} from './rex-sessions.js';
import type { HostEnvironmentsEntry } from './state/environments.js';
import { rexRecordHost, type RexHostRecord } from './state/rex-hosts.js';

/** One container, lab node, guest, VM or cluster the launcher can open. */
export interface EnvironmentLaunchItem {
  id: string;
  kind: EnvironmentBadgeKind;
  label: string;
  detail: string;
  keywords: string[];
  open: () => void;
}

/**
 * Everything running on the hosts read so far, ready to open from the quick
 * launcher: a container's shell, a lab node, a guest's console. Only what is
 * running is offered; clusters and labs open their host in the panel.
 */
export function environmentLaunchItems(entries: readonly HostEnvironmentsEntry[]): EnvironmentLaunchItem[] {
  const items: EnvironmentLaunchItem[] = [];
  for (const host of entries) {
    const where = host.label;
    for (const environment of host.environments) {
      switch (environment.kind) {
        case 'containers':
          for (const container of plainContainers(environment.containers)) {
            if (!isRunning(container.state)) continue;
            items.push({
              id: `environment:${host.key}:${environment.runtime}:${container.name}`,
              kind: environment.runtime,
              label: container.name,
              detail: `${where} › ${environment.runtime === 'docker' ? 'Docker' : 'Podman'}${container.composeProject ? ` · ${container.composeProject}` : ''} · ${container.image}`,
              keywords: ['container', environment.runtime, container.image, container.composeProject ?? '', where],
              open: () =>
                void openEnvironmentTarget(host, {
                  kind: 'container',
                  runtime: environment.runtime,
                  container: container.name,
                }),
            });
          }
          break;
        case 'containerlab':
          for (const lab of environment.labs) {
            items.push({
              id: `environment:${host.key}:lab:${lab.name}`,
              kind: 'containerlab',
              label: lab.name,
              detail: `${where} › Containerlab lab · ${lab.nodes.length} nodes`,
              keywords: ['containerlab', 'lab', 'topology', where],
              open: () => showHostEnvironments(host),
            });
            for (const node of lab.nodes) {
              if (!isRunning(node.state)) continue;
              items.push({
                id: `environment:${host.key}:lab:${lab.name}:${node.name}`,
                kind: 'containerlab',
                label: node.name,
                detail: `${where} › ${lab.name} · ${node.kind}${node.ipv4 ? ` · ${node.ipv4}` : ''}${nodeUsesSsh(node) ? ' · SSH' : ''}`,
                keywords: ['containerlab', 'node', lab.name, node.kind, node.ipv4 ?? '', where],
                open: () => openContainerlabNode(host, lab, node),
              });
            }
          }
          break;
        case 'kubernetes':
          for (const context of environment.contexts) {
            items.push({
              id: `environment:${host.key}:kubernetes:${context}`,
              kind: 'kubernetes',
              label: context,
              detail: `${where} › Kubernetes context${context === environment.currentContext ? ' · current' : ''}`,
              keywords: ['kubernetes', 'k8s', 'kubectl', 'cluster', 'pods', where],
              open: () => showHostEnvironments(host),
            });
          }
          break;
        case 'proxmox':
          for (const guest of environment.guests) {
            if (guest.status !== 'running') continue;
            items.push({
              id: `environment:${host.key}:proxmox:${guest.vmid}`,
              kind: 'proxmox',
              label: guest.name,
              detail: `${where} › Proxmox ${guest.type === 'qemu' ? 'VM' : 'CT'} ${guest.vmid} · ${guest.type === 'qemu' ? 'serial console' : 'pct enter'}`,
              keywords: ['proxmox', 'vm', 'lxc', String(guest.vmid), where],
              open: () =>
                void openEnvironmentTarget(
                  host,
                  guest.type === 'lxc'
                    ? { kind: 'proxmox-lxc', vmid: guest.vmid }
                    : { kind: 'proxmox-serial', vmid: guest.vmid },
                ),
            });
          }
          break;
        case 'libvirt':
          for (const domain of environment.domains) {
            if (domain.state !== 'running') continue;
            items.push({
              id: `environment:${host.key}:libvirt:${domain.uri ?? ''}:${domain.name}`,
              kind: 'libvirt',
              label: domain.name,
              detail: `${where} › libvirt VM${domain.uri === 'qemu:///session' ? ' (user session)' : ''} · serial console`,
              keywords: ['libvirt', 'virsh', 'kvm', 'qemu', 'vm', where],
              open: () =>
                void openEnvironmentTarget(host, {
                  kind: 'libvirt-console',
                  domain: domain.name,
                  uri: domain.uri,
                }),
            });
          }
          break;
        case 'rex':
        case 'tmux':
          for (const session of environment.sessions) {
            for (const terminal of rexTerminals(session)) {
              const status = rexStatusLabel(terminal.status);
              items.push({
                id: `environment:${host.key}:${environment.kind}:${session.id}:${terminal.id}`,
                kind: environment.kind,
                // As its tab would be titled.
                label: rexTabTitle(session, terminal),
                detail: `${where} › ${serverName(environment.kind)} session${terminal.process ? ` · ${terminal.process}` : ''}${terminal.cwd ? ` · ${terminal.cwd}` : ''}${status ? ` · ${status}` : ''}`,
                keywords: [
                  environment.kind,
                  'session',
                  'terminal',
                  session.label,
                  terminal.process ?? '',
                  terminal.title ?? '',
                  terminal.named ? terminal.label : '',
                  where,
                ],
                open: () => void openRexTerminal(host, session, terminal),
              });
            }
          }
          break;
      }
    }
  }
  return items;
}

/**
 * The Rex and tmux sessions remembered for hosts nothing has read in this run. A
 * session keeps running without a connection to its host, so it can be opened
 * from the launcher without one: opening it connects. Hosts read in this run
 * are left to `environmentLaunchItems`, which knows their terminals as they are now.
 */
export function rememberedRexLaunchItems(
  records: readonly RexHostRecord[],
  entries: readonly HostEnvironmentsEntry[],
): EnvironmentLaunchItem[] {
  const read = new Set(
    entries
      .filter((entry) => entry.environments.some((environment) => environment.kind === 'rex' || environment.kind === 'tmux'))
      .map((entry) => entry.key),
  );
  const items: EnvironmentLaunchItem[] = [];
  for (const record of records) {
    if (record.hidden || read.has(record.key)) continue;
    const host = rexRecordHost(record);
    for (const session of record.sessions) {
      const terminals = rexTerminals(session);
      const only = terminals.length === 1 ? terminals[0] : undefined;
      const what = only
        ? `${only.process ? ` · ${only.process}` : ''}${only.cwd ? ` · ${only.cwd}` : ''}`
        : ` · ${terminals.length} terminals`;
      const server = sessionServer(session);
      items.push({
        id: `environment:${record.key}:${server}:${session.id}`,
        kind: server,
        label: session.label,
        detail: `${record.label} › ${serverName(server)} session${what}`,
        keywords: [
          server,
          'session',
          'terminal',
          session.label,
          record.label,
          ...terminals.flatMap((terminal) => [terminal.process ?? '', terminal.title ?? '']),
        ],
        open: () => void openListedRexSession(host, session),
      });
    }
  }
  return items;
}
