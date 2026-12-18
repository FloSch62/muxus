/**
 * Host environments: the containers, clusters, labs and virtual machines a
 * host runs, found and entered through the host's own command-line tools
 * (docker, podman, kubectl, pvesh, virsh). Nothing is installed on the host.
 *
 * A session into one of them is an ordinary local or SSH session whose
 * profile carries an {@link EnvironmentTarget}. The server, never the client,
 * turns the target into a command, from the fields validated here.
 */

export const CONTAINER_RUNTIMES = ['docker', 'podman'] as const;
export type ContainerRuntime = (typeof CONTAINER_RUNTIMES)[number];

/** Which shell a container session starts; `auto` prefers bash, then ash, then sh. */
export const CONTAINER_SHELLS = ['auto', 'bash', 'sh'] as const;
export type ContainerShell = (typeof CONTAINER_SHELLS)[number];

/** The libvirt connections Muxus looks at: the system daemon and the user's own. */
export const LIBVIRT_URIS = ['qemu:///system', 'qemu:///session'] as const;
export type LibvirtUri = (typeof LIBVIRT_URIS)[number];

/** Docker and Podman container names and IDs. */
export const CONTAINER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
/** Kubernetes object names (DNS-1123 subdomain): pods and namespaces. */
export const KUBE_NAME_PATTERN = /^(?=.{1,253}$)[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;
/** Kubernetes container names (DNS-1123 label). */
export const KUBE_CONTAINER_PATTERN = /^(?=.{1,63}$)[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
/**
 * kubeconfig context names are free-form ("arn:aws:eks:…/prod", "admin@kind").
 * They travel quoted as `--context=<name>`; only control characters and a
 * leading dash are refused.
 */
// oxlint-disable-next-line no-control-regex
export const KUBE_CONTEXT_PATTERN = /^(?!-)[^\u0000-\u001f\u007f]{1,253}$/;
/** libvirt domain names: anything printable that cannot read as an option. */
// oxlint-disable-next-line no-control-regex
export const LIBVIRT_DOMAIN_PATTERN = /^(?![-\s])[^\u0000-\u001f\u007f]{1,200}$/;
/** Proxmox guest IDs. */
export const PROXMOX_MIN_VMID = 100;
export const PROXMOX_MAX_VMID = 999_999_999;
/** The ids a Rex server gives its sessions, windows and terminals, such as `session:01a2…`. */
export const REX_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}:[A-Za-z0-9._-]{1,96}$/;
/** Names of Rex sessions, windows and terminals: one printable line. */
// oxlint-disable-next-line no-control-regex
export const REX_LABEL_PATTERN = /^[^\u0000-\u001f\u007f]{1,120}$/;
/**
 * The ids Muxus gives a tmux server's sessions, windows and panes: the second
 * the server started, then tmux's own id (`$3`, `@5`, `%7`). tmux counts from
 * zero again whenever its server starts, so its own id alone would name
 * something else after a restart of the host.
 */
export const TMUX_ID_PATTERN = /^\d{1,12}[$@%]\d{1,9}$/;
/**
 * Names Muxus gives tmux sessions and windows: one printable line. tmux reads
 * `#` as the start of a format, so a name it is asked to set has none.
 */
// oxlint-disable-next-line no-control-regex
export const TMUX_NAME_PATTERN = /^[^\u0000-\u001f\u007f#]{1,120}$/;

/** The servers that keep terminals running on a host, whether or not anything shows them. */
export const SESSION_SERVERS = ['rex', 'tmux'] as const;
export type SessionServer = (typeof SESSION_SERVERS)[number];

/**
 * A terminal a server on the host keeps running, which a tab attaches to in
 * place of a shell started for it.
 */
interface KeptTerminal {
  /**
   * The session's id on the server. Absent: the session named `name`, or
   * without a name the server's first session; either is started when
   * there is none, and the server with it.
   */
  session?: string;
  /** The terminal to attach to. Absent: the one the session last had in focus. */
  block?: string;
  /** The session's name: what a target without an id looks for, and what its tab is called. */
  name?: string;
  /**
   * A target without an id starts a session of its own instead of looking
   * for one: a new terminal that the server keeps. It is named `name`, or as
   * the server picks. The tab drops this once it has attached, so that coming
   * back returns to the session it made.
   */
  startNew?: boolean;
}

/** Something inside a host that a terminal session can enter or watch. */
export type EnvironmentTarget =
  | { kind: 'container'; runtime: ContainerRuntime; container: string; shell?: ContainerShell }
  | { kind: 'container-logs'; runtime: ContainerRuntime; container: string }
  | { kind: 'pod'; context?: string; namespace: string; pod: string; container?: string }
  | {
      kind: 'pod-logs';
      context?: string;
      namespace: string;
      pod: string;
      container?: string;
      /** The log of the container's previous run, after a crash. */
      previous?: boolean;
    }
  | { kind: 'proxmox-lxc'; vmid: number }
  | { kind: 'proxmox-serial'; vmid: number }
  | { kind: 'libvirt-console'; domain: string; uri?: LibvirtUri }
  /** A terminal a Rex server keeps running on the host. */
  | ({ kind: 'rex' } & KeptTerminal)
  /** A pane a tmux server keeps running on the host. */
  | ({ kind: 'tmux' } & KeptTerminal);

/** A terminal on a Rex server. */
export type RexTarget = Extract<EnvironmentTarget, { kind: 'rex' }>;
/** A pane on a tmux server. */
export type TmuxTarget = Extract<EnvironmentTarget, { kind: 'tmux' }>;
/** A terminal a server keeps running: Rex's, or tmux's. */
export type KeptTarget = RexTarget | TmuxTarget;
/** A target entered by running a command on its host. */
export type CommandEnvironmentTarget = Exclude<EnvironmentTarget, KeptTarget>;

/**
 * Whether a target is a terminal on a Rex server. It is attached over the
 * server's own protocol, where every other target runs a command.
 */
export function isRexTarget(target: EnvironmentTarget | undefined): target is RexTarget {
  return target?.kind === 'rex';
}

/**
 * Whether a target is a terminal a server keeps running, Rex's or tmux's. A
 * tab attaches to it and closing the tab leaves it running, where every other
 * target is a command that ends with its tab.
 */
export function isKeptTarget(target: EnvironmentTarget | undefined): target is KeptTarget {
  return target?.kind === 'rex' || target?.kind === 'tmux';
}

/** How many log lines a log session starts with before following. */
export const LOG_TAIL_LINES = 1000;

/** Prefer bash, then ash (Alpine, BusyBox), then plain sh — whatever the image has. */
const AUTO_SHELL =
  'if command -v bash >/dev/null 2>&1; then exec bash; elif command -v ash >/dev/null 2>&1; then exec ash; else exec sh; fi';

function shellArgv(shell: ContainerShell | undefined): string[] {
  if (shell === 'bash') return ['bash'];
  if (shell === 'sh') return ['sh'];
  return ['sh', '-c', AUTO_SHELL];
}

function kubeContextArgs(context: string | undefined): string[] {
  return context ? [`--context=${context}`] : [];
}

/** Whether a target's names and IDs are all ones the commands below accept. */
export function isValidEnvironmentTarget(target: EnvironmentTarget): boolean {
  switch (target.kind) {
    case 'container':
    case 'container-logs':
      return CONTAINER_NAME_PATTERN.test(target.container);
    case 'pod':
    case 'pod-logs':
      return (
        KUBE_NAME_PATTERN.test(target.namespace) &&
        KUBE_NAME_PATTERN.test(target.pod) &&
        (target.container === undefined || KUBE_CONTAINER_PATTERN.test(target.container)) &&
        (target.context === undefined || KUBE_CONTEXT_PATTERN.test(target.context))
      );
    case 'proxmox-lxc':
    case 'proxmox-serial':
      return (
        Number.isInteger(target.vmid) &&
        target.vmid >= PROXMOX_MIN_VMID &&
        target.vmid <= PROXMOX_MAX_VMID
      );
    case 'libvirt-console':
      return (
        LIBVIRT_DOMAIN_PATTERN.test(target.domain) &&
        (target.uri === undefined || (LIBVIRT_URIS as readonly string[]).includes(target.uri))
      );
    case 'rex':
    case 'tmux': {
      const id = target.kind === 'rex' ? REX_ID_PATTERN : TMUX_ID_PATTERN;
      return (
        (target.session === undefined || id.test(target.session)) &&
        (target.block === undefined || (target.session !== undefined && id.test(target.block))) &&
        (target.name === undefined || REX_LABEL_PATTERN.test(target.name))
      );
    }
  }
}

/**
 * The program and arguments that enter a target, run on the host that owns
 * it. Local sessions spawn this argv directly; SSH sessions send it as the
 * channel's command, each argument quoted by {@link environmentCommandLine}.
 */
export function environmentArgv(target: EnvironmentTarget): string[] {
  if (!isValidEnvironmentTarget(target)) throw new Error('invalid environment target');
  switch (target.kind) {
    case 'container':
      return [
        target.runtime,
        'exec',
        '-it',
        '-e',
        'TERM=xterm-256color',
        target.container,
        ...shellArgv(target.shell),
      ];
    case 'container-logs':
      return [target.runtime, 'logs', '--follow', '--tail', String(LOG_TAIL_LINES), target.container];
    case 'pod':
      return [
        'kubectl',
        ...kubeContextArgs(target.context),
        `--namespace=${target.namespace}`,
        'exec',
        '-it',
        target.pod,
        ...(target.container ? [`--container=${target.container}`] : []),
        '--',
        ...shellArgv('auto'),
      ];
    case 'pod-logs':
      return [
        'kubectl',
        ...kubeContextArgs(target.context),
        `--namespace=${target.namespace}`,
        'logs',
        target.pod,
        ...(target.container ? [`--container=${target.container}`] : []),
        `--tail=${LOG_TAIL_LINES}`,
        ...(target.previous ? ['--previous'] : ['--follow']),
      ];
    case 'proxmox-lxc':
      return ['pct', 'enter', String(target.vmid)];
    case 'proxmox-serial':
      return ['qm', 'terminal', String(target.vmid)];
    case 'libvirt-console':
      // --force takes over a console another client still holds (an earlier tab,
      // virt-manager); without it virsh refuses and the tab closes at once.
      return ['virsh', ...(target.uri ? ['-c', target.uri] : []), 'console', '--force', target.domain];
    case 'rex':
      throw new Error('a Rex terminal is attached over the server\'s protocol, not entered with a command');
    case 'tmux':
      throw new Error('a tmux pane is attached through a control client, not entered with a command');
  }
}

/** Quote one argument for a POSIX shell. Plain words stay readable. */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** {@link environmentArgv} as one POSIX command line, for SSH and for copying. */
export function environmentCommandLine(target: EnvironmentTarget): string {
  return environmentArgv(target).map(shellQuote).join(' ');
}

/** Read-only targets: what they show is output, not a shell to type into. */
export function isLogEnvironment(target: EnvironmentTarget): boolean {
  return target.kind === 'container-logs' || target.kind === 'pod-logs';
}

/** Tab title for a session into a target. */
export function environmentTitle(target: EnvironmentTarget): string {
  switch (target.kind) {
    case 'container':
      return target.container;
    case 'container-logs':
      return `logs · ${target.container}`;
    case 'pod':
      return target.container ? `${target.pod}/${target.container}` : target.pod;
    case 'pod-logs':
      return `logs · ${target.pod}`;
    case 'proxmox-lxc':
      return `CT ${target.vmid}`;
    case 'proxmox-serial':
      return `VM ${target.vmid} · serial`;
    case 'libvirt-console':
      return `${target.domain} · console`;
    case 'rex':
      return target.name ?? 'Rex';
    case 'tmux':
      return target.name ?? 'tmux';
  }
}

// ---------------------------------------------------------------------------
// Discovery results
// ---------------------------------------------------------------------------

export interface ContainerPort {
  /** Address the port is published on; absent for an unpublished container port. */
  hostIp?: string;
  hostPort?: number;
  containerPort: number;
  protocol: string;
}

/** Containerlab's labels on one lab node's container. */
export interface ContainerlabLabels {
  lab: string;
  node: string;
  kind: string;
  topologyFile?: string;
  owner?: string;
  /**
   * One of containerlab's own helper containers, such as the one that holds a
   * node's network namespace: part of the lab, not a node of its topology.
   */
  internal?: boolean;
  /** Full container name of the node whose network namespace this helper holds. */
  rootContainer?: string;
}

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  /** running, exited, restarting, paused, created, dead … as the engine says. */
  state: string;
  /** The engine's human status, such as "Up 3 days" or "Exited (0) 2 weeks ago". */
  status: string;
  ports: ContainerPort[];
  composeProject?: string;
  containerlab?: ContainerlabLabels;
}

export interface ContainerRuntimeEnvironment {
  kind: 'containers';
  runtime: ContainerRuntime;
  version?: string;
  containers: ContainerInfo[];
}

export interface ContainerlabNode {
  /** Node name in the topology. */
  name: string;
  /** Container name, `clab-<lab>-<node>` unless the topology changes the prefix. */
  container: string;
  kind: string;
  image: string;
  state: string;
  /** Management addresses without prefix length. */
  ipv4?: string;
  ipv6?: string;
}

export interface ContainerlabLab {
  name: string;
  runtime: ContainerRuntime;
  topologyFile?: string;
  owner?: string;
  nodes: ContainerlabNode[];
  /** How many helper containers of containerlab's own the lab has; they are not listed. */
  helpers?: number;
}

export interface ContainerlabEnvironment {
  kind: 'containerlab';
  labs: ContainerlabLab[];
}

export interface KubernetesEnvironment {
  kind: 'kubernetes';
  version?: string;
  contexts: string[];
  currentContext?: string;
}

export interface ProxmoxGuest {
  vmid: number;
  name: string;
  type: 'qemu' | 'lxc';
  /** running, stopped, paused … */
  status: string;
  node?: string;
  /** CPU use as a fraction of `maxcpu` cores. */
  cpu?: number;
  maxcpu?: number;
  mem?: number;
  maxmem?: number;
  uptime?: number;
  template?: boolean;
}

export interface ProxmoxEnvironment {
  kind: 'proxmox';
  version?: string;
  guests: ProxmoxGuest[];
}

export interface LibvirtDomain {
  name: string;
  /** running, shut off, paused … as virsh says. */
  state: string;
  id?: number;
  /** The connection that holds it; virsh's default when absent. */
  uri?: LibvirtUri;
}

/** One hypervisor: the system daemon's domains, then the user session's. */
export interface LibvirtEnvironment {
  kind: 'libvirt';
  version?: string;
  domains: LibvirtDomain[];
}

/** What a program in a Rex terminal reports about itself, such as a build that is still running. */
export interface RexProgramStatus {
  /** idle, working, done, blocked, error. */
  state: string;
  /** What a blocked program waits for, when it said: permission, question or auth. */
  kind?: string;
  /** The program that reported it, when it said. */
  app?: string;
  title?: string;
  message?: string;
  /** 0 to 100, when the program reports progress. */
  progress?: number;
}

export interface RexTerminal {
  id: string;
  /** The name Rex has for it: one it was given, such as "Logs", or Rex's own, such as "shell". */
  label: string;
  /** The label was given by a person or a program. Rex's own says nothing about the terminal. */
  named?: boolean;
  /** The title a program set, without a mark ahead of it that only says how the program stands. */
  title?: string;
  /**
   * A program run in the terminal set the title, not a shell at its prompt:
   * it says what the program is doing, where a shell's says where the shell is.
   */
  titled?: boolean;
  /** The program in the foreground by the name it was started by, such as "vim". */
  process?: string;
  cwd?: string;
  columns?: number;
  rows?: number;
  /** The most urgent thing a program in it reports. */
  status?: RexProgramStatus;
}

/** How a Rex window divides its space: one terminal, or two parts side by side or stacked. */
export type RexLayout =
  | { terminal: string }
  | {
      /** horizontal: the parts sit left and right; vertical: top and bottom. */
      direction: 'horizontal' | 'vertical';
      /** The first part's share, between 0 and 1. */
      ratio: number;
      first: RexLayout;
      second: RexLayout;
    };

export interface RexWindow {
  id: string;
  /** The name it was given, such as "Tests", or Rex's own, made from its id. */
  label: string;
  /** The label was given by a person or a program. */
  named?: boolean;
  /** The terminal that had the focus last. */
  focused?: string;
  terminals: RexTerminal[];
  /** Absent for a window without terminals. */
  layout?: RexLayout;
}

export interface RexSession {
  id: string;
  label: string;
  /** The server that keeps it. Absent: Rex. */
  server?: SessionServer;
  /** The window shown last. */
  activeWindow?: string;
  windows: RexWindow[];
}

/** A Rex server: the sessions it keeps running, each with windows of terminals. */
export interface RexEnvironment {
  kind: 'rex';
  version?: string;
  /** False when Rex is installed but no server is running for this user. */
  running: boolean;
  sessions: RexSession[];
}

/** What reading only a host's Rex server gives. */
export interface RexReadingResponse {
  /** Absent when the host has no Rex. */
  environment?: RexEnvironment;
  /** Why a server that is there could not be read. */
  problem?: string;
}

/**
 * A host's tmux: the sessions its server keeps running, described the way
 * Rex's are. A tmux window is a window, and a pane is a terminal. tmux starts
 * its server with the first session, so a host without sessions has none
 * running and needs none started.
 */
export interface TmuxEnvironment {
  kind: 'tmux';
  version?: string;
  sessions: RexSession[];
  /**
   * Why Muxus cannot attach to the sessions, such as a tmux older than it
   * needs. They are listed all the same.
   */
  unsupported?: string;
}

/** What reading only a host's tmux gives. */
export interface TmuxReadingResponse {
  /** Absent when the host has no tmux. */
  environment?: TmuxEnvironment;
  /** Why a tmux that is there could not be read. */
  problem?: string;
}

/** The session servers of a host, read without the rest of what it runs. */
export interface KeptSessionsResponse {
  rex: RexReadingResponse;
  tmux: TmuxReadingResponse;
}

/** The server that keeps a session: Rex unless it says otherwise. */
export function sessionServer(session: Pick<RexSession, 'server'>): SessionServer {
  return session.server ?? 'rex';
}

export type HostEnvironment =
  | ContainerRuntimeEnvironment
  | ContainerlabEnvironment
  | KubernetesEnvironment
  | ProxmoxEnvironment
  | LibvirtEnvironment
  | RexEnvironment
  | TmuxEnvironment;

export type EnvironmentProvider = 'docker' | 'podman' | 'kubernetes' | 'proxmox' | 'libvirt' | 'rex' | 'tmux';

/** A tool that is installed but did not answer, such as docker without access to its socket. */
export interface EnvironmentProblem {
  provider: EnvironmentProvider;
  message: string;
}

export type EnvironmentsResponse =
  | {
      status: 'ok';
      sampledAt: number;
      environments: HostEnvironment[];
      problems: EnvironmentProblem[];
    }
  /** The host was not asked, e.g. a router CLI that cannot run commands. */
  | { status: 'unsupported'; message: string };

export interface KubernetesPod {
  name: string;
  namespace: string;
  /** Pending, Running, Succeeded, Failed, Unknown. */
  phase: string;
  /** Ready containers over all containers, such as "1/2". */
  ready: string;
  restarts: number;
  /** Why the pod is not running normally, such as CrashLoopBackOff. */
  reason?: string;
  owner?: { kind: string; name: string };
  containers: string[];
  node?: string;
  createdAt?: string;
}

export interface KubernetesPodsResponse {
  pods: KubernetesPod[];
}

export interface KubernetesNamespacesResponse {
  namespaces: string[];
}

export interface ContainerlabTopologyResponse {
  path: string;
  yaml: string;
  /** Saved positions and annotations beside the topology, when there are any. */
  annotations?: string;
}

export interface EnvironmentAddressesResponse {
  /** Reachable addresses from the host, IPv4 first. */
  addresses: string[];
}

export interface LibvirtDisplayResponse {
  /** VNC endpoint as seen from the hypervisor; absent when the domain has none. */
  vnc?: { host: string; port: number };
}

/** Power and lifecycle actions offered on discovered things. */
export type EnvironmentAction =
  | {
      kind: 'container';
      runtime: ContainerRuntime;
      container: string;
      /** remove deletes the container, stopping it first if it runs. */
      action: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove';
    }
  | {
      kind: 'compose';
      runtime: ContainerRuntime;
      project: string;
      action: 'start' | 'stop' | 'restart';
    }
  | {
      kind: 'proxmox';
      type: 'qemu' | 'lxc';
      vmid: number;
      action: 'start' | 'shutdown' | 'reboot' | 'stop';
    }
  | {
      kind: 'libvirt';
      uri?: LibvirtUri;
      domain: string;
      action: 'start' | 'shutdown' | 'reboot' | 'destroy';
    }
  | RexAction
  | TmuxAction;

/** What Muxus can ask of a Rex server besides attaching to a terminal. */
export type RexAction =
  /** Start the user's server; it keeps running after Muxus disconnects. */
  | { kind: 'rex'; action: 'start-server' }
  | { kind: 'rex'; action: 'new-session'; name?: string }
  | { kind: 'rex'; action: 'new-window'; session: string }
  /** A new terminal on that side of an existing one, in a split of the existing one's space. */
  | { kind: 'rex'; action: 'split'; session: string; block: string; direction: 'left' | 'right' | 'up' | 'down' }
  | { kind: 'rex'; action: 'rename-session'; session: string; name: string }
  /** An empty name gives the window, or the terminal, Rex's own name back. */
  | { kind: 'rex'; action: 'rename-window'; session: string; window: string; name: string }
  | { kind: 'rex'; action: 'rename-terminal'; session: string; block: string; name: string }
  /** Ends the terminal's program. */
  | { kind: 'rex'; action: 'close-terminal'; session: string; block: string }
  | { kind: 'rex'; action: 'close-window'; session: string; window: string }
  /** Ends every program in the session. */
  | { kind: 'rex'; action: 'end-session'; session: string };

/**
 * What Muxus can ask of a host's tmux besides attaching to a pane. Each is one
 * tmux command, run on the host.
 */
export type TmuxAction =
  /** Starts the server too when none runs. */
  | { kind: 'tmux'; action: 'new-session'; name?: string }
  /** A new terminal in a window of its own. */
  | { kind: 'tmux'; action: 'new-window'; session: string }
  /**
   * A new pane on that side of an existing one, in half of the existing
   * one's space: tmux keeps the split, so the window is split again wherever
   * it is opened next.
   */
  | { kind: 'tmux'; action: 'split'; session: string; block: string; direction: 'left' | 'right' | 'up' | 'down' }
  | { kind: 'tmux'; action: 'rename-session'; session: string; name: string }
  /** An empty name lets tmux name the window after its program again. */
  | { kind: 'tmux'; action: 'rename-window'; session: string; window: string; name: string }
  /** Ends the pane's program. */
  | { kind: 'tmux'; action: 'close-terminal'; session: string; block: string }
  | { kind: 'tmux'; action: 'close-window'; session: string; window: string }
  /** Ends every program in the session. */
  | { kind: 'tmux'; action: 'end-session'; session: string };

/** Something asked of the server that keeps a session. */
export type KeptAction = RexAction | TmuxAction;

export interface EnvironmentActionResponse {
  ok: boolean;
  /** What the tool printed, trimmed; shown when it failed. */
  output: string;
  /** The terminal an action on a Rex or tmux server made, ready to open. */
  made?: { session: string; block?: string; name?: string };
}

/** A port on the far side of an SSH host, opened as a local listener. */
export interface EnvironmentPortResponse {
  forwardId: string;
  localPort: number;
}

// ---------------------------------------------------------------------------
// Listening ports
// ---------------------------------------------------------------------------

/** A TCP port a host listens on. */
export interface ListeningPort {
  port: number;
  /**
   * Addresses it is bound to, without brackets or zone names. `*`, `0.0.0.0`
   * and `::` mean every address of their family and come first.
   */
  addresses: string[];
  /** The program behind it, when the host tells: other users' programs need root. */
  process?: string;
  pid?: number;
}

export type ListeningPortsResponse =
  | { status: 'ok'; tool: 'ss' | 'netstat' | 'lsof'; ports: ListeningPort[] }
  /** The host has none of the tools, or none of them answered. */
  | { status: 'unavailable'; message: string };

const ANY_IPV4 = new Set(['*', '0.0.0.0']);

/** Whether only the host itself can reach the port: every address it is bound to is loopback. */
export function isLoopbackOnlyPort(port: ListeningPort): boolean {
  return port.addresses.every((address) => address === '::1' || address.startsWith('127.'));
}

/**
 * The address to reach a listening port at from the host itself, which is
 * where an SSH forward connects from: loopback when the port accepts it,
 * else the one address it is bound to.
 */
export function listeningPortTarget(port: ListeningPort): string {
  const { addresses } = port;
  if (addresses.some((address) => ANY_IPV4.has(address))) return '127.0.0.1';
  const loopback = addresses.find((address) => address.startsWith('127.'));
  if (loopback) return loopback;
  if (addresses.includes('::') || addresses.includes('::1')) return '::1';
  return addresses[0] ?? '127.0.0.1';
}
