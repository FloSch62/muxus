import type {
  ContainerlabTopologyResponse,
  ContainerRuntime,
  EnvironmentAction,
  EnvironmentActionResponse,
  EnvironmentAddressesResponse,
  EnvironmentPortResponse,
  EnvironmentsResponse,
  KubernetesNamespacesResponse,
  KubernetesPodsResponse,
  LibvirtDisplayResponse,
  LibvirtUri,
  KeptSessionsResponse,
  ListeningPortsResponse,
} from '@muxus/shared';
import { apiFetch } from './http.js';

/** Where a host's tools run: this computer, one of its WSL distributions, or the far end of a live SSH connection. */
export type EnvironmentSource =
  | { kind: 'local' }
  | { kind: 'wsl'; distribution: string }
  | { kind: 'ssh'; connId: string };

function base(source: EnvironmentSource): string {
  if (source.kind === 'local') return '/api/environments/local';
  return source.kind === 'wsl'
    ? `/api/environments/wsl/${encodeURIComponent(source.distribution)}`
    : `/api/environments/ssh/${encodeURIComponent(source.connId)}`;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const JSON_HEADERS = { 'content-type': 'application/json' };

export function fetchEnvironments(source: EnvironmentSource, auto: boolean): Promise<EnvironmentsResponse> {
  return apiFetch<EnvironmentsResponse>(`${base(source)}${auto ? '?auto=1' : ''}`);
}

export function fetchKubernetesNamespaces(
  source: EnvironmentSource,
  context: string | undefined,
): Promise<KubernetesNamespacesResponse> {
  return apiFetch(`${base(source)}/kubernetes/namespaces${query({ context })}`);
}

/** `namespace` undefined lists every namespace. */
export function fetchKubernetesPods(
  source: EnvironmentSource,
  context: string | undefined,
  namespace: string | undefined,
): Promise<KubernetesPodsResponse> {
  return apiFetch(`${base(source)}/kubernetes/pods${query({ context, namespace })}`);
}

export function fetchContainerlabTopology(
  source: EnvironmentSource,
  runtime: ContainerRuntime,
  lab: string,
): Promise<ContainerlabTopologyResponse> {
  return apiFetch(`${base(source)}/containerlab/topology${query({ runtime, lab })}`);
}

export function fetchLibvirtAddresses(
  source: EnvironmentSource,
  uri: LibvirtUri | undefined,
  domain: string,
): Promise<EnvironmentAddressesResponse> {
  return apiFetch(`${base(source)}/libvirt/addresses${query({ uri, domain })}`);
}

export function fetchLibvirtDisplay(
  source: EnvironmentSource,
  uri: LibvirtUri | undefined,
  domain: string,
): Promise<LibvirtDisplayResponse> {
  return apiFetch(`${base(source)}/libvirt/display${query({ uri, domain })}`);
}

export function fetchProxmoxAddresses(
  source: EnvironmentSource,
  type: 'qemu' | 'lxc',
  vmid: number,
): Promise<EnvironmentAddressesResponse> {
  return apiFetch(`${base(source)}/proxmox/addresses${query({ type, vmid })}`);
}

export function runEnvironmentAction(
  source: EnvironmentSource,
  action: EnvironmentAction,
): Promise<EnvironmentActionResponse> {
  return apiFetch(`${base(source)}/actions`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(action),
  });
}

/**
 * Only what the host keeps running, in Rex and in tmux: cheap enough to ask
 * every few seconds while its sessions are on screen. `fresh` asks for a
 * reading taken now, after something was changed there.
 */
export function fetchKeptSessions(source: EnvironmentSource, fresh = false): Promise<KeptSessionsResponse> {
  return apiFetch(`${base(source)}/sessions${fresh ? '?fresh=1' : ''}`);
}

/** The TCP ports the host listens on, with the program behind each where the host tells. */
export function fetchListeningPorts(source: EnvironmentSource): Promise<ListeningPortsResponse> {
  return apiFetch(`${base(source)}/ports`);
}

/**
 * Forward a port on the far side of an SSH connection to a free local port.
 * `samePort` asks for the same number here when nothing listens on it yet.
 */
export function openRemotePort(
  connId: string,
  host: string,
  port: number,
  samePort = false,
): Promise<EnvironmentPortResponse> {
  return apiFetch(`/api/environments/ssh/${encodeURIComponent(connId)}/ports`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ host, port, ...(samePort ? { samePort } : {}) }),
  });
}
